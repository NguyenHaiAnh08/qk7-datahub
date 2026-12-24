"""Answer model load mode: mmap or copied once. / Cách nạp model trả lời: mmap hoặc sao chép một lần."""
from contextlib import contextmanager
from types import SimpleNamespace

import httpx
import pytest

from model_services import llama_load_mode, llama_runtime

MIB = 1024**2
# Real numbers from the user's Pro machine: RTX 3050 Ti 3796 MiB, model file 2525 MiB, usually ~3300 MiB free.
# Số thật của máy Pro người dùng: RTX 3050 Ti 3796 MiB, tệp model 2525 MiB, thường trống ~3300 MiB.
MODEL_MIB = 2525
LOAD_HELP = "-lm, --load-mode {auto,none,mmap,mlock,mmap+mlock,dio}"
REAL_COMMIT_FREE = llama_load_mode.commit_free_bytes


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    """Reset the per-process memory of a failed copy. / Đặt lại ghi nhớ lần sao chép thất bại trong tiến trình."""
    monkeypatch.setattr(llama_load_mode, "_copy_failed", False)
    monkeypatch.setattr(llama_load_mode, "commit_free_bytes", lambda: 40 * 1024**3)
    llama_load_mode.last.clear()


@pytest.fixture
def model(tmp_path, monkeypatch):
    """A stand-in reported as large as the bundled qwen3.5-4b Q4_K_M (2525 MiB). / Tệp thay, báo cỡ như qwen3.5-4b Q4_K_M."""
    path = tmp_path / "model.gguf"
    path.write_bytes(b"GGUF")
    monkeypatch.setattr(llama_load_mode, "model_bytes", lambda model: MODEL_MIB * MIB)
    return path


def flags(model, profile="light", help_text=LOAD_HELP, gpu=True, free=8192):
    """Call load_flags with a fixed free-VRAM reading. / Gọi load_flags với VRAM trống cố định."""
    return llama_load_mode.load_flags(model, profile, help_text, gpu, lambda: free, 512)


# 1. Light (profile cpu) keeps mmap even beside a large free GPU. / Light giữ mmap kể cả khi GPU còn trống nhiều.
def test_cpu_profile_never_turns_mmap_off(model):
    def unread():
        raise AssertionError("VRAM must not be read on the cpu profile")
    assert llama_load_mode.load_flags(model, "cpu", LOAD_HELP + " --no-mmap", True, unread, 512) == []
    assert llama_load_mode.last["reason"] == "cpu_profile" and llama_load_mode.last["mode"] == "mmap"


# 2. Most weights fit free VRAM: copy once, with whichever flag the build offers.
# Phần lớn trọng số vừa VRAM trống: sao chép một lần, dùng cờ bản build hỗ trợ.
def test_offload_uses_the_supported_flag(model):
    assert flags(model, free=3796) == ["--load-mode", "none"]
    assert llama_load_mode.last == {"mode": "copy", "reason": "offload", "model_mib": MODEL_MIB, "free_vram_mib": 3796,
                                    "gpu_share_pct": 90}
    assert flags(model, help_text="--no-mmap  do not memory-map model") == ["--no-mmap"]
    assert flags(model, help_text="--mlock") == [] and llama_load_mode.last["reason"] == "unsupported_build"


# The user's card at its usual ~3300 MiB free: --fit puts 31/33 layers on the GPU and a copy saved ~2 GB of RAM.
# df8d2fd1 kept mmap here because it demanded the whole model plus 1 GiB. / Card người dùng ở mức trống thường gặp:
# --fit đưa 31/33 lớp lên GPU và sao chép tiết kiệm ~2 GB RAM; df8d2fd1 giữ mmap vì đòi cả model cộng 1 GiB.
def test_users_4gb_card_at_usual_free_vram_copies(model):
    assert flags(model, free=3326) == ["--load-mode", "none"]
    assert llama_load_mode.last["reason"] == "offload" and llama_load_mode.last["gpu_share_pct"] == 71


# 3. Mostly on CPU, no GPU backend, no GPU reading or short commit: keep mmap.
# Phần lớn ở CPU, không có backend GPU, không đọc được GPU hoặc thiếu commit: giữ mmap.
def test_mostly_cpu_or_missing_gpu_keeps_mmap(model, monkeypatch):
    # Half of 2525 MiB plus 1 GiB beside the weights and the 512 MiB --fit margin: 2798.5 MiB.
    # Nửa của 2525 MiB cộng 1 GiB ngoài trọng số và lề --fit 512 MiB: 2798,5 MiB.
    assert flags(model, free=2798) == [] and llama_load_mode.last["reason"] == "mostly_cpu"
    assert flags(model, free=2799) == ["--load-mode", "none"]
    # Another application holding the card (free 463 MiB, as with a second server loaded). / Ứng dụng khác chiếm card.
    assert flags(model, free=463) == [] and llama_load_mode.last["gpu_share_pct"] == 0
    assert flags(model, free=None) == [] and llama_load_mode.last["reason"] == "no_gpu"
    assert flags(model, gpu=False) == [] and llama_load_mode.last["reason"] == "no_gpu"
    monkeypatch.setattr(llama_load_mode, "commit_free_bytes", lambda: 1024**3)
    assert flags(model) == [] and llama_load_mode.last["reason"] == "commit_short"


def test_commit_free_bytes_reads_this_machine():
    assert 0 < REAL_COMMIT_FREE() < 1024**5


@pytest.fixture
def gpu_launch(tmp_path, model, monkeypatch):
    """Point launch() at a fake GPU server; returns the recorded commands. / Cho launch() dùng server GPU giả; trả về các lệnh đã ghi."""
    server = tmp_path / "llama-server.exe"
    server.write_bytes(b"exe")
    monkeypatch.setattr(llama_runtime, "server_executable", lambda root: server)
    monkeypatch.setattr(llama_runtime, "model_path", lambda root, name: model)
    monkeypatch.setattr(llama_runtime, "help_output", lambda exe, rev: LOAD_HELP)
    monkeypatch.setattr(llama_runtime, "gpu_environment", lambda exe, profile: {"GGML_BACKEND_PATH": "cuda"})
    monkeypatch.setattr(llama_runtime, "free_vram_mib", lambda: 8192)
    monkeypatch.setattr(llama_runtime, "ram_needed", lambda model, profile: 0)
    return []


# 4. A copy that runs out of memory retries once with mmap, and later launches keep mmap.
# Sao chép hết bộ nhớ thì thử lại một lần với mmap, các lần sau giữ mmap.
def test_copy_failure_retries_with_mmap(tmp_path, model, monkeypatch, gpu_launch):
    commands = gpu_launch

    @contextmanager
    def fake_launch(command, url, client, stderr, env=None):
        commands.append(command)
        if "--load-mode" in command:
            raise RuntimeError("GENERATOR_RAM_INSUFFICIENT")
        yield url

    monkeypatch.setattr(llama_runtime, "launch_process", fake_launch)
    budget = SimpleNamespace(context=4096, profile="light")
    with httpx.Client() as client:
        with llama_runtime.launch(tmp_path, "auto", budget, client) as url:
            assert url == "http://127.0.0.1:" + commands[1][commands[1].index("--port") + 1]
    assert len(commands) == 2 and "--load-mode" in commands[0] and "--load-mode" not in commands[1]
    assert llama_load_mode._copy_failed
    assert flags(model) == [] and llama_load_mode.last["reason"] == "earlier_copy_failed"


def test_other_startup_errors_are_not_retried(tmp_path, monkeypatch, gpu_launch):
    commands = gpu_launch

    @contextmanager
    def fake_launch(command, url, client, stderr, env=None):
        commands.append(command)
        raise RuntimeError("GENERATOR_GGUF_LOAD_FAILED")
        yield url

    monkeypatch.setattr(llama_runtime, "launch_process", fake_launch)
    with httpx.Client() as client, pytest.raises(RuntimeError, match="GENERATOR_GGUF_LOAD_FAILED"):
        with llama_runtime.launch(tmp_path, "auto", SimpleNamespace(context=4096, profile="light"), client):
            pass
    assert len(commands) == 1 and not llama_load_mode._copy_failed
