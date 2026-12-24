"""Resource probe wrapped around one measured command. / Bộ đo tài nguyên bọc quanh một lệnh cần đo.

Usage / Cách dùng:
    python tests/scan_benchmark/resource_probe.py --out probe.json [--label hoi-lanh] -- <command> [args...]
    python tests/scan_benchmark/resource_probe.py --out probe.json --attach <pid> --duration 120

Every 0.5 s it samples the process tree: peak RAM, mean/peak CPU, peak VRAM (nvidia-smi) and, after the command
ends, the llama/python processes of the tree still alive and the seconds until the system CPU returns to idle.
Mỗi 0,5 giây lấy mẫu cây tiến trình: RAM đỉnh, CPU trung bình/đỉnh, VRAM đỉnh (nvidia-smi); sau khi lệnh kết thúc
ghi các tiến trình llama/python của cây còn sống và số giây tới khi CPU hệ thống về mức nghỉ.
"""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time

import psutil

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

LEFTOVER_NAMES = ("llama", "python")


class VramSampler:
    """Poll nvidia-smi on its own thread so a slow call never delays CPU/RAM samples. / Gọi nvidia-smi ở luồng riêng để lệnh chậm không làm trễ mẫu CPU/RAM."""

    def __init__(self, interval):
        """Prepare sampler state. / Chuẩn bị trạng thái bộ lấy mẫu."""
        self.binary = shutil.which("nvidia-smi")
        self.interval = interval
        self.peak_used = self.total = None
        self.samples = 0
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._loop, daemon=True)

    def read(self):
        """Used and total MiB of the busiest GPU, or None. / MiB đang dùng và tổng của GPU dùng nhiều nhất, hoặc None."""
        try:
            output = subprocess.check_output(
                [self.binary, "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"], text=True,
                timeout=2, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            rows = [tuple(float(value) for value in line.split(",")) for line in output.splitlines() if line.strip()]
            return max(rows) if rows else None
        except (OSError, ValueError, subprocess.SubprocessError):
            return None

    def _loop(self):
        """Sample until stopped. / Lấy mẫu tới khi dừng."""
        while not self.stop.is_set():
            row = self.read()
            if row:
                self.samples += 1
                self.peak_used = max(self.peak_used or 0, row[0])
                self.total = row[1]
            self.stop.wait(self.interval)

    def start(self):
        """Start polling when nvidia-smi exists. / Bắt đầu lấy mẫu khi có nvidia-smi."""
        if self.binary:
            self.thread.start()

    def close(self):
        """Stop polling and wait for the thread. / Dừng lấy mẫu và chờ luồng kết thúc."""
        self.stop.set()
        if self.thread.is_alive():
            self.thread.join(timeout=3)


class TreeSampler:
    """Track CPU and RSS of a root process and every descendant seen. / Theo dõi CPU và RSS của tiến trình gốc cùng mọi tiến trình con đã thấy."""

    def __init__(self, root):
        """Prepare sampler state. / Chuẩn bị trạng thái bộ lấy mẫu."""
        self.root = root
        self.known = {}
        self.seen = {}

    def sample(self):
        """Return (tree RSS MiB, tree CPU % of one core). / Trả (RSS cây theo MiB, CPU cây theo % một lõi)."""
        try:
            members = [self.root, *self.root.children(recursive=True)]
        except psutil.Error:
            members = []
        rss = cpu = 0.0
        for process in members:
            tracked = self.known.setdefault(process.pid, process)
            try:
                with tracked.oneshot():
                    rss += tracked.memory_info().rss
                    # The first cpu_percent call only primes the counter. / Lần gọi cpu_percent đầu chỉ khởi tạo bộ đếm.
                    if process.pid in self.seen:
                        cpu += tracked.cpu_percent()
                    else:
                        self.seen[process.pid] = (tracked.name(), tracked.create_time())
                        tracked.cpu_percent()
            except psutil.Error:
                continue
        return rss / 1048576, cpu

    def leftovers(self):
        """Tree members still alive whose name looks like llama or python. / Tiến trình của cây còn sống có tên llama hoặc python."""
        alive = []
        for pid, (name, created) in self.seen.items():
            try:
                process = psutil.Process(pid)
                if process.create_time() == created and process.is_running() and any(
                        part in name.lower() for part in LEFTOVER_NAMES):
                    alive.append(dict(pid=pid, name=name))
            except psutil.Error:
                continue
        return alive


def settle(baseline, limit, interval):
    """Seconds until system CPU returns near its pre-run idle level; None if it never does. / Số giây tới khi CPU hệ thống về gần mức nghỉ trước lúc chạy; None nếu không về."""
    threshold = max(baseline + 10, 15)
    started = time.perf_counter()
    while time.perf_counter() - started <= limit:
        if psutil.cpu_percent(interval=interval) <= threshold:
            return round(time.perf_counter() - started, 2)
    return None


def percentile(values, share):
    """Nearest-rank percentile. / Phân vị theo hạng gần nhất."""
    ordered = sorted(values)
    return ordered[max(0, min(len(ordered) - 1, round(share * len(ordered) + .5) - 1))] if ordered else None


def measure(command=None, pid=None, duration=None, interval=.5, settle_limit=15.0, label=None):
    """Run or attach, sample until the end, and return the report dict. / Chạy hoặc gắn vào tiến trình, lấy mẫu tới khi xong và trả báo cáo."""
    baseline = psutil.cpu_percent(interval=1)
    logical = psutil.cpu_count() or 1
    total_ram = psutil.virtual_memory().total
    vram = VramSampler(interval)
    started = time.perf_counter()
    child = subprocess.Popen(command, cwd=ROOT) if command else None
    root = psutil.Process(child.pid if child else pid)
    tree = TreeSampler(root)
    vram.start()
    ram_peak = system_peak = 0.0
    cpu_values = []
    while True:
        rss, cpu = tree.sample()
        ram_peak = max(ram_peak, rss)
        system_peak = max(system_peak, psutil.virtual_memory().percent)
        cpu_values.append(cpu)
        done = child.poll() is not None if child else not root.is_running()
        if done or (duration and time.perf_counter() - started >= duration):
            break
        time.sleep(interval)
    elapsed = time.perf_counter() - started
    vram.close()
    exit_code = child.wait() if child else None
    from runtime_support.device_tier import current_tier, PROFILE
    tier = current_tier()
    return dict(
        label=label, command=command, attached_pid=pid, tier=tier, profile=PROFILE[tier], exit_code=exit_code,
        seconds=round(elapsed, 2), interval_s=interval, samples=len(cpu_values), logical_cpus=logical,
        ram_total_mib=round(total_ram / 1048576), ram_tree_peak_mib=round(ram_peak, 1),
        ram_system_peak_pct=system_peak,
        cpu_tree_mean_pct=round(sum(cpu_values) / len(cpu_values), 1) if cpu_values else None,
        cpu_tree_p95_pct=percentile(cpu_values, .95), cpu_tree_peak_pct=max(cpu_values, default=None),
        cpu_machine_peak_pct=round(max(cpu_values, default=0) / logical, 1),
        vram_peak_mib=vram.peak_used, vram_total_mib=vram.total, vram_samples=vram.samples,
        cpu_baseline_pct=baseline, cpu_settle_s=settle(baseline, settle_limit, interval) if child else None,
        leftover_processes=tree.leftovers() if child else None)


def main(argv=None):
    """Command-line entry point. / Điểm vào dòng lệnh."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--label")
    parser.add_argument("--interval", type=float, default=.5)
    parser.add_argument("--settle", type=float, default=15.0, help="max seconds to wait for idle CPU / giây chờ CPU nghỉ tối đa")
    parser.add_argument("--attach", type=int, help="pid of a running app / pid của app đang chạy")
    parser.add_argument("--duration", type=float)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if bool(command) == bool(args.attach):
        parser.error("give either a command after -- or --attach / dùng lệnh sau -- hoặc --attach")
    report = measure(command or None, args.attach, args.duration, max(.1, args.interval), args.settle, args.label)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("seconds", "ram_tree_peak_mib", "cpu_tree_peak_pct",
                                                    "vram_peak_mib", "cpu_settle_s", "exit_code")}))
    return report["exit_code"] or 0


if __name__ == "__main__":
    sys.exit(main())
