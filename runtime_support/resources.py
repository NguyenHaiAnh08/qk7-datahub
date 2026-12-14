"""Sample model-process and device resources / Đo tài nguyên tiến trình model và thiết bị."""
from collections import deque
import shutil
import subprocess
from threading import Event, Lock, Thread
import time

import psutil


class ResourceSampler:
    """Keep bounded real samples / Lưu mẫu thực trong bộ đệm có giới hạn."""
    def __init__(self, interval=1):
        self.process = psutil.Process()
        self.interval = max(.5, float(interval))
        self.lock = Lock()
        self.samples = deque(maxlen=3600)
        self.stop_event = Event()
        self.gpu_binary = shutil.which("nvidia-smi")
        self.physical = psutil.cpu_count(logical=False) or 1
        self.logical = psutil.cpu_count() or 1
        self.process.cpu_percent()
        psutil.cpu_percent(percpu=True)
        self.thread = Thread(target=self._loop, daemon=True, name="model-resource-sampler")
        self.thread.start()

    def _gpu(self):
        """Use device metrics with explicit units / Đo thiết bị với đơn vị rõ ràng."""
        if not self.gpu_binary:
            return None
        try:
            result = subprocess.check_output(
                [self.gpu_binary, "--query-gpu=index,name,utilization.gpu,memory.used,memory.total",
                 "--format=csv,noheader,nounits"], timeout=2, encoding="utf-8",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), stderr=subprocess.DEVNULL)
            devices = []
            for line in result.splitlines():
                index, name, utilization, used, total = [v.strip() for v in line.split(",")]
                devices.append(dict(index=int(index), name=name, utilization_pct=float(utilization),
                                    vram_used_mib=float(used), vram_total_mib=float(total),
                                    vram_pct=100 * float(used) / float(total)))
            return devices
        except (OSError, ValueError, subprocess.SubprocessError):
            return None

    def _loop(self):
        """Sample outside inference threads / Lấy mẫu ngoài luồng suy luận."""
        while not self.stop_event.wait(self.interval):
            try:
                memory = psutil.virtual_memory()
                cpu = self.process.cpu_percent()
                sample = dict(at=time.time(), pid=self.process.pid, physical_cores=self.physical,
                              logical_cpus=self.logical, cpu_process_pct=cpu,
                              cpu_core_equivalents=cpu / 100,
                              cpu_physical_capacity_pct=cpu / self.physical,
                              cpu_logical_capacity_pct=cpu / self.logical,
                              cpu_system_logical_pct=psutil.cpu_percent(percpu=True),
                              process_threads=self.process.num_threads(),
                              process_rss_mib=self.process.memory_info().rss / 1048576,
                              process_ram_pct=self.process.memory_percent(),
                              ram_used_mib=memory.used / 1048576, ram_total_mib=memory.total / 1048576,
                              ram_available_mib=memory.available / 1048576, ram_pct=memory.percent,
                              context_switches=self.process.num_ctx_switches()._asdict(),
                              gpu=self._gpu())
                with self.lock:
                    self.samples.append(sample)
            except (psutil.Error, OSError):
                continue

    def between(self, start, end):
        """Return samples in the request interval / Trả mẫu trong khoảng yêu cầu."""
        with self.lock:
            return [s for s in self.samples if start <= s["at"] <= end]

    def close(self):
        """Stop this sampler / Dừng bộ lấy mẫu."""
        self.stop_event.set()
        self.thread.join(timeout=3)
