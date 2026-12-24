"""Device tier detection, persistence, precedence and per-tier budgets (RES-01, RES-02).
Nhận diện mức cấu hình, lưu kết quả, thứ tự ưu tiên và ngân sách theo mức (RES-01, RES-02)."""
import ast
from contextlib import contextmanager
import json
from pathlib import Path
import subprocess
import sys
import threading

import httpx
import pytest

from runtime_support import device_tier as dt
from runtime_support.rag_policy import hardware

ROOT = Path(__file__).resolve().parents[1]
PRO_MACHINE = dict(physical_cores=8, logical_cpus=16, ram_gb=15.42,
                   gpus=[dict(name="NVIDIA GeForce RTX 3050 Ti Laptop GPU", vram_mib=4096, driver="591.44")])


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    """Undo the environment and caches the module publishes. / Hoàn tác biến môi trường và cache module công bố."""
    for name in ("RAG_PROFILE", dt.ENV_TIER, dt.ENV_PROFILE, "CUDA_VISIBLE_DEVICES"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(dt, "_LOCAL", None)
    hardware.cache_clear()
    yield
    hardware.cache_clear()


class Store:
    """settings()/write_settings()/LOCK like app_state. / Giống app_state."""

    def __init__(self, path, broken_write=False):
        self.path, self.broken_write, self.writes, self.LOCK = path, broken_write, 0, threading.RLock()

    def settings(self):
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}

    def write_settings(self, values):
        if self.broken_write:
            raise PermissionError("read-only")
        self.writes += 1
        self.path.write_text(json.dumps(values), encoding="utf-8")


def specs(cores, threads, ram, *vram):
    return dict(physical_cores=cores, logical_cpus=threads, ram_gb=ram,
                gpus=[dict(name="NVIDIA %d" % i, vram_mib=v, driver="591.44") for i, v in enumerate(vram)])


@pytest.mark.parametrize("machine, tier, warning", [
    (specs(6, 8, 16), "light", None),                        # Light minimum / tối thiểu Light
    (PRO_MACHINE, "pro", None),                              # the user's machine / máy người dùng
    (specs(16, 32, 32, 8192), "pro_max", None),              # Pro Max minimum / tối thiểu Pro Max
    (specs(16, 32, 64, 24576), "pro_max", None),
    (specs(8, 16, 16, 8192), "pro", None),                   # 8 GB VRAM, 16 GB RAM → Pro
    (specs(16, 32, 32, 6144), "pro", None),                  # VRAM short of Pro Max / thiếu VRAM Pro Max
    (specs(12, 24, 32, 8192), "pro", None),                  # CPU short of Pro Max / thiếu CPU Pro Max
    (specs(16, 32, 28.8, 8192), "pro_max", None),            # 32 GB within 10% tolerance / trong dung sai 10%
    (specs(16, 32, 28.5, 8192), "pro", None),                # beyond tolerance / ngoài dung sai
    (specs(16, 32, 64), "light", None),                      # no driver / không có driver
    (specs(8, 16, 16, 2048), "light", "gpu_below_4gb"),      # small NVIDIA = no GPU / GPU nhỏ coi như không có
    (specs(16, 32, 32, 2048, 8192), "pro_max", "multiple_gpus"),
    (specs(4, 8, 16, 4096), "light", "below_minimum"),       # 4 cores fails Pro too / 4 nhân không đạt Pro
    (specs(6, 6, 16), "light", "below_minimum"),
    (specs(8, 16, 8, 4096), "light", "below_minimum"),
])
def test_classify_tiers_and_between_cases(machine, tier, warning):
    found, warnings = dt.classify(machine)
    assert found == tier
    assert warning in warnings if warning else "below_minimum" not in warnings


def test_profiles_and_budgets_per_tier():
    assert [dt.PROFILE[t] for t in dt.TIERS] == ["cpu", "light", "balanced"]
    assert [dt.BUDGETS[t].vision_reread_seconds_per_page for t in dt.TIERS] == [18.0, 12.0, 24.0]
    # Thread ceilings keep today's behaviour until measured. / Trần luồng giữ hành vi hiện tại tới khi đo.
    assert {(b.llama_threads_max, b.query_threads_max) for b in dt.BUDGETS.values()} == {(4, 2)}


def probe_result(monkeypatch, outcome):
    """Make nvidia-smi return text or raise. / Cho nvidia-smi trả văn bản hoặc ném lỗi."""
    monkeypatch.setattr(dt.shutil, "which", lambda name: "nvidia-smi.exe")

    def run(command, timeout):
        if isinstance(outcome, BaseException):
            raise outcome
        return subprocess.CompletedProcess(command, 0, outcome, "")
    monkeypatch.setattr(dt, "_run", run)


def test_gpu_probe_parses_several_gpus(monkeypatch):
    probe_result(monkeypatch, "0, NVIDIA RTX A, B, 8192, 591.44\n1, NVIDIA T400, 2048, 591.44\n2, X, [N/A], 1\n")
    assert dt.gpus() == ([dict(name="NVIDIA RTX A, B", vram_mib=8192, driver="591.44"),
                          dict(name="NVIDIA T400", vram_mib=2048, driver="591.44")], None)


@pytest.mark.parametrize("error, reason", [
    (subprocess.TimeoutExpired("nvidia-smi", 1.5), "gpu_probe_timeout"),
    (subprocess.CalledProcessError(9, "nvidia-smi"), "gpu_driver_error"),
    (OSError("missing dll"), "gpu_driver_error"),
])
def test_hung_or_broken_driver_falls_back_to_light(monkeypatch, error, reason):
    probe_result(monkeypatch, error)
    monkeypatch.setattr(dt, "cpu_ram", lambda: {k: v for k, v in specs(16, 32, 64).items() if k != "gpus"})
    record = dt.detect()
    assert (record["tier"], record["status"], record["reason"]) == ("light", "degraded", reason)


def test_no_driver_and_hidden_gpu_mean_no_gpu(monkeypatch):
    monkeypatch.setattr(dt.shutil, "which", lambda name: None)
    assert dt.gpus() == ([], None)
    probe_result(monkeypatch, "0, NVIDIA RTX, 8192, 591.44\n")
    monkeypatch.setenv("CUDA_VISIBLE_DEVICES", "-1")
    assert dt.gpus() == ([], None)


def test_probe_crash_never_stops_startup(monkeypatch):
    monkeypatch.setattr(dt, "cpu_ram", lambda: 1 / 0)
    record = dt.detect()
    assert record["tier"] == "light" and record["status"] == "degraded" and record["reason"].startswith("detect_error")


def test_affinity_limits_counts_for_light_emulation(monkeypatch):
    import psutil
    from types import SimpleNamespace
    monkeypatch.setattr(psutil, "cpu_count", lambda logical=True: 16 if logical else 8)
    monkeypatch.setattr(psutil, "Process", lambda: SimpleNamespace(cpu_affinity=lambda: list(range(8))))
    found = dt.cpu_ram()
    assert (found["physical_cores"], found["logical_cpus"]) == (4, 8)


@pytest.fixture
def counted(monkeypatch):
    """Count GPU probes on a Pro machine with a fixed fingerprint. / Đếm số lần đo GPU trên máy Pro, vân tay cố định."""
    calls = []
    monkeypatch.setattr(dt, "cpu_ram", lambda: {k: v for k, v in PRO_MACHINE.items() if k != "gpus"})
    monkeypatch.setattr(dt, "gpus", lambda timeout=dt.PROBE_TIMEOUT: calls.append(1) or (PRO_MACHINE["gpus"], None))
    monkeypatch.setattr(dt, "fingerprint", lambda: "fp-1")
    return calls


def test_first_run_persists_then_reuses_without_probe(tmp_path, counted):
    store = Store(tmp_path / "settings.json")
    store.write_settings({"llama_model": "qwen3.5/4b", "pipeline_models": {"ocr": "x"}})
    record = dt.ensure(store, "4.0.9")
    saved = store.settings()
    assert saved["llama_model"] == "qwen3.5/4b" and saved["pipeline_models"] == {"ocr": "x"}
    assert saved["device"]["tier"] == "pro" and saved["device"]["fingerprint"] == "fp-1"
    assert {"detected_at", "app_version", "specs", "rules"} <= set(saved["device"])
    assert record["status"] == "ok" and len(counted) == 1
    assert hardware() == "light"
    dt.ensure(store, "4.0.9")
    assert len(counted) == 1 and store.writes == 2


@pytest.mark.parametrize("change", ["fingerprint", "degraded", "version", "rules"])
def test_redetects_when_hardware_or_state_changes(tmp_path, counted, monkeypatch, change):
    store = Store(tmp_path / "settings.json")
    dt.ensure(store, "4.0.9")
    dt.select(store, "pro_max")
    version = "4.1.0" if change == "version" else "4.0.9"
    if change == "fingerprint":
        monkeypatch.setattr(dt, "fingerprint", lambda: "fp-2")
    elif change in ("degraded", "rules"):
        values = store.settings()
        values["device"].update(status="degraded") if change == "degraded" else values["device"].update(rules=0)
        store.write_settings(values)
    record = dt.ensure(store, version)
    assert len(counted) == 2 and record["status"] == "ok"
    # The manual choice survives a re-detection. / Lựa chọn tay vẫn giữ sau khi nhận diện lại.
    assert record["manual_tier"] == "pro_max" and hardware() == "balanced"


def test_unreadable_or_unwritable_settings_degrade_but_start(tmp_path, counted):
    path = tmp_path / "settings.json"
    path.write_text("{broken", encoding="utf-8")
    record = dt.ensure(Store(path), "4.0.9")
    assert record["status"] == "degraded" and record["reason"] == "settings_unreadable"
    assert path.read_text(encoding="utf-8") == "{broken"
    record = dt.ensure(Store(tmp_path / "other.json", broken_write=True), "4.0.9")
    assert (record["tier"], record["status"], record["reason"]) == ("pro", "degraded", "settings_write_failed")
    assert hardware() == "light"


def test_fingerprint_survives_registry_failure(monkeypatch):
    def broken():
        raise OSError("denied")
    monkeypatch.setattr(dt, "_adapters", broken)
    assert len(dt.fingerprint()) == 16
    monkeypatch.setattr(dt.os, "name", "posix")
    assert len(dt.fingerprint()) == 16


def test_precedence_env_then_manual_then_detection(tmp_path, counted, monkeypatch):
    store = Store(tmp_path / "settings.json")
    dt.ensure(store, "4.0.9")
    assert dt.view(store)["source"] == "auto" and dt.current_tier() == "pro"
    state = dt.select(store, "pro_max")
    assert state["source"] == "manual" and state["tier"] == "pro_max" and "above_detected" in state["warnings"]
    # Applies to the next question without restart: env for workers, cleared cache here.
    # Áp dụng từ câu hỏi kế tiếp không cần khởi động lại: biến môi trường cho worker, xóa cache ở đây.
    assert dt.os.environ[dt.ENV_PROFILE] == "balanced" and hardware() == "balanced"
    monkeypatch.setenv("RAG_PROFILE", "cpu")
    hardware.cache_clear()
    state = dt.select(store, "pro")
    assert state["source"] == "env" and state["tier"] == "light" and "manual_not_effective" in state["warnings"]
    assert store.settings()["device"]["manual_tier"] == "pro" and hardware() == "cpu"
    monkeypatch.delenv("RAG_PROFILE")
    state = dt.select(store, None)
    assert state["source"] == "auto" and state["manual_tier"] is None and hardware() == "light"
    assert state["budget"]["vision_reread_seconds_per_page"] == 12.0 and len(state["tiers"]) == 3
    with pytest.raises(ValueError):
        dt.select(store, "ultra")


def test_worker_reads_tier_from_environment_without_probe(monkeypatch):
    monkeypatch.setattr(dt, "gpus", lambda timeout=0: pytest.fail("nvidia-smi called in a worker"))
    monkeypatch.setenv(dt.ENV_TIER, "light")
    assert hardware() == "cpu" and dt.tier_budget().vision_reread_seconds_per_page == 18.0


def test_real_detection_is_fast_and_windowless():
    record = dt.detect()
    assert record["seconds"] <= 2 and record["tier"] in dt.TIERS


def test_ensure_runs_before_models_in_app():
    tree = ast.parse((ROOT / "app.py").read_text(encoding="utf-8"))
    lines = {}
    for node in ast.walk(tree):
        text = ast.unparse(node) if isinstance(node, (ast.Assign, ast.Expr)) else ""
        for key, marker in (("root", "s.data_root ="), ("ensure", "ensure_device(s)"), ("models", "start_models(")):
            if marker in text:
                lines.setdefault(key, node.lineno)
    assert lines["root"] < lines["ensure"] < lines["models"]


def test_app_imports_do_not_fix_the_profile_early():
    code = ("import app_server.app_state, app_server.app_http, app_server.app_access, runtime_support.http_lifecycle, "
            "Luong1_Nap_Tai_Lieu.index\nfrom runtime_support.rag_policy import hardware\n"
            "print(hardware.cache_info().currsize)")
    output = subprocess.run([sys.executable, "-B", "-c", code], cwd=ROOT, capture_output=True, text=True, timeout=120)
    assert output.returncode == 0, output.stderr[-800:]
    assert output.stdout.strip().splitlines()[-1] == "0"


def test_settings_api_uses_app_state_and_post_guards(tmp_path, counted, monkeypatch):
    from http.server import ThreadingHTTPServer
    from app_server import app_http, app_state
    monkeypatch.setattr(app_state, "data_root", tmp_path, raising=False)
    app_state.write_settings({"llama_model": "qwen3.5/4b"})
    dt.ensure(app_state, "4.0.9")
    with ThreadingHTTPServer(("127.0.0.1", 0), app_http.Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = "http://127.0.0.1:%d" % server.server_address[1]
        guard = {"Origin": base, "X-RAG": "1"}
        try:
            with httpx.Client(base_url=base, trust_env=False) as client:
                state = client.get("/api/settings/device").json()
                assert (state["tier"], state["source"], state["detected_tier"]) == ("pro", "auto", "pro")
                assert client.post("/api/settings/device", json={"manual_tier": "light"}).status_code == 403
                assert client.post("/api/settings/device", json={"manual_tier": "x"}, headers=guard).status_code == 400
                assert client.post("/api/settings/device", json=["light"], headers=guard).status_code == 400
                state = client.post("/api/settings/device", json={"manual_tier": "light"}, headers=guard).json()
                assert (state["tier"], state["source"], state["profile"]) == ("light", "manual", "cpu")
                assert client.get("/ui-device.js").status_code in (200, 404)
                assert client.post("/api/settings/device/redetect", json={}).status_code == 403
                assert client.post("/api/settings/device/notice", json={}).status_code == 403
                assert client.get("/api/settings/device").json()["notice_pending"] is True
                assert client.post("/api/settings/device/notice", json={}, headers=guard).json()["notice_pending"] is False
                state = client.post("/api/settings/device/redetect", json={}, headers=guard).json()
                assert state["manual_tier"] == "light" and state["notice_pending"] is False and len(counted) == 2
        finally:
            server.shutdown()
    saved = app_state.settings()
    assert saved["llama_model"] == "qwen3.5/4b" and saved["device"]["manual_tier"] == "light"


def test_redetect_runs_probe_outside_lock_and_notice_follows_tier(tmp_path, counted, monkeypatch):
    store = Store(tmp_path / "settings.json")
    dt.ensure(store, "4.0.9")
    assert dt.acknowledge_notice(store)["notice_pending"] is False
    owned = []
    monkeypatch.setattr(dt, "gpus", lambda timeout=0: owned.append(store.LOCK._is_owned()) or ([], None))
    state = dt.redetect(store)
    # Lost GPU: tier drops to Light, so the notice comes back. / Mất GPU: mức về Light nên thông báo bật lại.
    assert owned == [False] and state["detected_tier"] == "light" and state["notice_pending"] is True
    # A new app version with the same tier keeps the notice acknowledged. / Cập nhật app mà mức giữ nguyên thì thông báo vẫn là đã xem.
    dt.acknowledge_notice(store)
    assert dt.ensure(store, "4.1.0")["tier"] == "light" and dt.view(store)["notice_pending"] is False


def test_resource_probe_reports_tree_peaks_and_leftovers(tmp_path):
    sys.path.insert(0, str(ROOT / "tests" / "scan_benchmark"))
    try:
        import resource_probe
    finally:
        sys.path.pop(0)
    # A child that holds ~80 MB and leaves a grandchild running. / Tiến trình con giữ ~80 MB và để lại một tiến trình cháu.
    code = ("import subprocess,sys,time; x=bytearray(80_000_000); "
            "subprocess.Popen([sys.executable,'-c','import time; time.sleep(4)']); time.sleep(1.5)")
    out = tmp_path / "probe.json"
    assert resource_probe.main(["--out", str(out), "--settle", "1", "--", sys.executable, "-c", code]) == 0
    report = json.loads(out.read_text(encoding="utf-8"))
    assert report["exit_code"] == 0 and report["samples"] >= 2 and report["ram_tree_peak_mib"] >= 75
    assert report["tier"] in dt.TIERS and report["cpu_tree_peak_pct"] is not None
    # A venv python.exe is a launcher, so one orphan may appear as two processes. / python.exe của venv là trình khởi chạy nên một tiến trình mồ côi có thể thành hai.
    leftovers = report["leftover_processes"]
    assert leftovers and all(p["name"].lower().startswith("python") for p in leftovers)


@pytest.fixture
def healthy(monkeypatch):
    """Pretend every launched server answers /health. / Giả lập mọi server đã khởi động đều trả lời /health."""
    real = httpx.Client
    factory = lambda **kw: real(transport=httpx.MockTransport(lambda request: httpx.Response(200)), **kw)
    from model_services import llama_embedding, llama_runtime
    monkeypatch.setattr(llama_embedding.httpx, "Client", factory)
    commands = []

    @contextmanager
    def fake_launch(command, url, client, stderr, env=None):
        commands.append(command)
        yield url
    monkeypatch.setattr(llama_runtime, "launch_process", fake_launch)
    monkeypatch.setattr(llama_runtime, "help_output", lambda exe, rev: "")
    monkeypatch.setattr(llama_runtime, "free_vram_mib", lambda: 0)
    return commands


def test_tier_change_restarts_encoder_exactly_once(tmp_path, monkeypatch, healthy):
    from model_services import llama_embedding, llama_runtime
    server = tmp_path / "llama.cpp" / "llama-server.exe"
    model = tmp_path / llama_embedding.GGUF_FILES["qwen3-embedding:0.6b"]
    for path in (server, model):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"GGUF" + b"\0" * 64)
    monkeypatch.setattr(llama_runtime, "server_executable", lambda root: server)
    encoder = llama_embedding.ResidentEncoder(tmp_path, "query")
    monkeypatch.setenv(dt.ENV_TIER, "pro")
    encoder.endpoint("qwen3-embedding:0.6b")
    encoder.endpoint("qwen3-embedding:0.6b")
    assert len(healthy) == 1
    dt._publish({"tier": "pro", "manual_tier": "light"})
    encoder.endpoint("qwen3-embedding:0.6b")
    encoder.endpoint("qwen3-embedding:0.6b")
    assert len(healthy) == 2
    encoder.close()


def test_tier_change_restarts_generator_exactly_once(tmp_path, monkeypatch):
    from model_services import llama_runtime
    model = tmp_path / "model.gguf"
    model.write_bytes(b"GGUF")
    launches = []

    @contextmanager
    def fake_launch(root, name, budget, client, token=None):
        launches.append(budget.profile)
        yield "http://127.0.0.1:9"
    real = httpx.Client
    monkeypatch.setattr(llama_runtime.httpx, "Client",
                        lambda **kw: real(transport=httpx.MockTransport(lambda request: httpx.Response(200)), **kw))
    monkeypatch.setattr(llama_runtime, "launch", fake_launch)
    monkeypatch.setattr(llama_runtime, "model_path", lambda root, name: model)
    generator = llama_runtime.ResidentGenerator(tmp_path)
    for profile in ("light", "light", "balanced", "balanced"):
        generator.endpoint("qwen3.5/4b", 4096, profile)
    assert launches == ["light", "balanced"]
