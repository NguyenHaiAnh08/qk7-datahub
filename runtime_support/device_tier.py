"""Device tier detection, persistence and per-tier budgets. / Nhận diện, lưu mức cấu hình máy và ngân sách theo mức.

Product tiers ("light", "pro", "pro_max") map onto the internal profiles used by rag_policy ("cpu", "light",
"balanced"). Detection runs once per install or hardware change in the app process; flow workers inherit the
result through environment variables and never call nvidia-smi.
Mức sản phẩm ("light", "pro", "pro_max") ánh xạ sang hồ sơ nội bộ của rag_policy ("cpu", "light", "balanced").
Tiến trình app nhận diện một lần cho mỗi lần cài hoặc khi phần cứng đổi; flow_worker kế thừa kết quả qua biến
môi trường và không gọi nvidia-smi.
"""
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import hashlib
import os
import platform
import shutil
import subprocess
import time

TIERS = ("light", "pro", "pro_max")
LABELS = {"light": "Light", "pro": "Pro", "pro_max": "Pro Max"}
# Product tier → internal profile; "Light" (tier) is not `light` (profile). / Mức sản phẩm → hồ sơ nội bộ; "Light" (mức) khác `light` (hồ sơ).
PROFILE = {"light": "cpu", "pro": "light", "pro_max": "balanced"}
TIER_OF_PROFILE = {profile: tier for tier, profile in PROFILE.items()}
# Minimum hardware per tier, as fixed by the user. / Cấu hình tối thiểu từng mức do người dùng chốt.
MINIMUM = {
    "light": dict(physical_cores=6, logical_cpus=8, ram_gb=16, vram_mib=0),
    "pro": dict(physical_cores=6, logical_cpus=8, ram_gb=16, vram_mib=4096),
    "pro_max": dict(physical_cores=16, logical_cpus=32, ram_gb=32, vram_mib=8192),
}
# Usable RAM sits below the nominal size (16 GB → 15.4 GB). / RAM dùng được thấp hơn danh định (16 GB → 15,4 GB).
RAM_TOLERANCE = 0.10
# NVIDIA cards below this count as no GPU. / Card NVIDIA dưới mức này coi như không có GPU.
GPU_MIN_MIB = 4096
# Keeps the first detection within the 2-second startup budget. / Giữ lần nhận diện đầu trong 2 giây khởi động.
PROBE_TIMEOUT = 1.5
# Bump when the classification rules change so stored results are re-detected. / Tăng khi đổi luật xếp mức để nhận diện lại.
RULES = 1
ENV_TIER = "RAG_DEVICE_TIER"
ENV_PROFILE = "RAG_DEVICE_PROFILE"
DISPLAY_CLASS = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"


@dataclass(frozen=True)
class TierBudget:
    """Resource budget of one tier. / Ngân sách tài nguyên của một mức."""
    tier: str
    profile: str
    # Ceiling of CPU threads per llama-server. / Trần số luồng CPU mỗi llama-server.
    llama_threads_max: int
    # Threads of the small query-embedding server. / Số luồng server embedding câu hỏi.
    query_threads_max: int
    # D3 vision re-read time budget (PaddleOCR-VL), seconds per page; 0 or less turns D3 off (DEVICE_LIMIT).
    # Ngân sách đọc lại bằng model ảnh (D3), giây/trang; 0 hoặc âm là tắt D3 (DEVICE_LIMIT).
    vision_reread_seconds_per_page: float


# Thread values keep today's behaviour until measured (Đợt 1). / Số luồng giữ hành vi hiện tại tới khi đo (Đợt 1).
BUDGETS = {
    "light": TierBudget("light", "cpu", 4, 2, 18.0),
    "pro": TierBudget("pro", "light", 4, 2, 12.0),
    "pro_max": TierBudget("pro_max", "balanced", 4, 2, 24.0),
}


def _run(command, timeout):
    """Run a probe without a console window. / Chạy lệnh đo không bật cửa sổ console."""
    return subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=timeout, check=True,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def gpus(timeout=PROBE_TIMEOUT):
    """List NVIDIA GPUs with a CUDA driver: (gpus, failure reason or None). / Liệt kê GPU NVIDIA có driver CUDA: (gpus, lý do lỗi hoặc None)."""
    # A hidden CUDA device set (Light emulation) means no usable GPU. / Ẩn thiết bị CUDA (giả lập Light) nghĩa là không có GPU dùng được.
    if os.getenv("CUDA_VISIBLE_DEVICES") in ("-1", ""):
        return [], None
    executable = shutil.which("nvidia-smi")
    if not executable:
        return [], None
    try:
        result = _run([executable, "--query-gpu=index,name,memory.total,driver_version",
                       "--format=csv,noheader,nounits"], timeout)
    except subprocess.TimeoutExpired:
        return [], "gpu_probe_timeout"
    except (OSError, subprocess.SubprocessError):
        return [], "gpu_driver_error"
    found = []
    for line in result.stdout.splitlines():
        parts = [part.strip() for part in line.split(",")]
        if len(parts) >= 4 and parts[-2].isdigit():
            found.append(dict(name=", ".join(parts[1:-2]), vram_mib=int(parts[-2]), driver=parts[-1]))
    return found, None


def cpu_ram():
    """Physical cores, logical CPUs (bounded by affinity) and total RAM. / Số nhân vật lý, luồng logic (theo affinity) và RAM tổng."""
    import psutil
    logical = psutil.cpu_count() or 1
    physical = psutil.cpu_count(logical=False) or logical
    try:
        allowed = len(psutil.Process().cpu_affinity()) or logical
    except (AttributeError, OSError, psutil.Error):
        allowed = logical
    # Affinity limits (e.g. Light emulation) shrink both counts proportionally. / Giới hạn affinity (vd. giả lập Light) giảm cả hai số theo tỉ lệ.
    usable = min(logical, allowed)
    return dict(physical_cores=max(1, min(physical, -(-usable * physical // logical))), logical_cpus=usable,
                ram_gb=round(psutil.virtual_memory().total / 1024**3, 2))


def classify(specs):
    """Pick the highest tier whose every minimum is met. / Chọn mức cao nhất đạt đủ mọi điều kiện tối thiểu."""
    warnings = []
    cards = specs.get("gpus") or []
    vram = max((card["vram_mib"] for card in cards if card["vram_mib"] >= GPU_MIN_MIB), default=0)
    if cards and not vram:
        warnings.append("gpu_below_4gb")
    if len(cards) > 1:
        warnings.append("multiple_gpus")

    def meets(minimum):
        return (specs["physical_cores"] >= minimum["physical_cores"] and specs["logical_cpus"] >= minimum["logical_cpus"]
                and specs["ram_gb"] >= minimum["ram_gb"] * (1 - RAM_TOLERANCE) and vram >= minimum["vram_mib"])

    tier = next((name for name in reversed(TIERS) if meets(MINIMUM[name])), None)
    if tier is None:
        tier = "light"
        warnings.append("below_minimum")
    return tier, warnings


def _adapters():
    """Display adapters and driver versions from the registry, without a subprocess. / Card màn hình và phiên bản driver trong registry, không mở tiến trình."""
    import winreg
    found = []
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, DISPLAY_CLASS) as root:
        index = 0
        while True:
            try:
                name = winreg.EnumKey(root, index)
            except OSError:
                break
            index += 1
            if not name.isdigit():
                continue
            try:
                with winreg.OpenKey(root, name) as key:
                    found.append("%s|%s" % (winreg.QueryValueEx(key, "DriverDesc")[0], winreg.QueryValueEx(key, "DriverVersion")[0]))
            except OSError:
                continue
    return sorted(found)


def fingerprint():
    """Identify the CPU/RAM/GPU/driver combination without nvidia-smi. / Định danh tổ hợp CPU/RAM/GPU/driver mà không gọi nvidia-smi."""
    import psutil
    # PROCESSOR_IDENTIFIER avoids the ~0.15 s WMI query of platform.processor() on Windows. / Tránh truy vấn WMI ~0,15 giây của platform.processor() trên Windows.
    cpu = os.getenv("PROCESSOR_IDENTIFIER") or platform.processor()
    parts = [platform.machine(), cpu, str(psutil.cpu_count(logical=False)), str(psutil.cpu_count()),
             # 256 MiB steps absorb firmware-reserved memory drift. / Bước 256 MiB bỏ qua dao động vùng nhớ firmware giữ.
             str(round(psutil.virtual_memory().total / 268435456))]
    try:
        parts += _adapters() if os.name == "nt" else []
    except (ImportError, OSError):
        parts.append("adapters-unreadable")
    if os.name != "nt" or parts[-1] == "adapters-unreadable":
        # Fallback: the driver tool's identity changes with driver updates. / Dự phòng: định danh công cụ driver đổi khi cập nhật driver.
        executable = shutil.which("nvidia-smi")
        try:
            stat = os.stat(executable) if executable else None
        except OSError:
            stat = None
        parts.append("%s|%s" % (executable, (stat.st_size, stat.st_mtime_ns) if stat else ""))
    return hashlib.sha256("\n".join(parts).encode("utf-8")).hexdigest()[:16]


def detect(timeout=PROBE_TIMEOUT):
    """Measure this machine and classify it; never raises. / Đo máy này và xếp mức; không ném lỗi."""
    started = time.perf_counter()
    try:
        specs = cpu_ram()
        specs["gpus"], failure = gpus(timeout)
        tier, warnings = classify(specs)
    except Exception as exc:  # Startup must survive any probe failure. / Khởi động không được dừng vì lỗi đo.
        specs, failure, tier, warnings = {}, "detect_error:" + type(exc).__name__, "light", []
    if failure:
        # Unknown GPU state falls back to Light, the safe tier. / Không rõ GPU thì rơi về Light, mức an toàn.
        tier = "light"
    return dict(tier=tier, profile=PROFILE[tier], status="degraded" if failure else "ok", reason=failure,
                warnings=warnings, specs=specs, seconds=round(time.perf_counter() - started, 3))


def _app_version():
    """Installed app version; '0.0.0' when unknown. / Phiên bản app đang chạy; '0.0.0' khi không rõ."""
    try:
        from runtime_support.resource_paths import APP_ROOT
        from update_service.updater import current_version
        return current_version(APP_ROOT)
    except (ImportError, OSError, UnicodeError):
        return "0.0.0"


def _publish(record):
    """Expose the effective tier to this process and its flow workers. / Công bố mức hiệu lực cho tiến trình này và các flow_worker."""
    manual = record.get("manual_tier")
    tier = manual if manual in TIERS else record.get("tier") if record.get("tier") in TIERS else "light"
    # Keys always exist after startup, so later updates never resize os.environ while a worker copies it.
    # Khóa luôn có sau khởi động, nên lần cập nhật sau không đổi kích thước os.environ khi worker đang sao chép.
    os.environ[ENV_TIER] = tier
    os.environ[ENV_PROFILE] = PROFILE[tier]
    from runtime_support.rag_policy import hardware
    hardware.cache_clear()
    return tier


def _stale(record, current, version):
    """Whether a stored detection must be redone. / Kết quả đã lưu có cần nhận diện lại không."""
    return (not isinstance(record, dict) or record.get("tier") not in TIERS or record.get("status") != "ok"
            or record.get("rules") != RULES or record.get("fingerprint") != current or record.get("app_version") != version)


def ensure(store, app_version=None):
    """Detect on first run or hardware change, persist and publish; never raises. / Nhận diện ở lần đầu hoặc khi phần cứng đổi, lưu và công bố; không ném lỗi.

    `store` exposes settings(), write_settings(values) and LOCK (app_server.app_state).
    `store` có settings(), write_settings(values) và LOCK (app_server.app_state).
    """
    version = app_version or _app_version()
    current = _fingerprint()
    with store.LOCK:
        values, stored = _stored(store)
        if values is not None and current and not _stale(stored, current, version):
            _publish(stored)
            return stored
    return _save(store, detect(), current, version)


def redetect(store):
    """Detect again on request, keeping the manual tier; nvidia-smi runs outside LOCK. / Nhận diện lại theo yêu cầu, giữ mức chọn tay; nvidia-smi chạy ngoài LOCK."""
    _save(store, detect(), _fingerprint(), _app_version())
    return view(store)


def _fingerprint():
    """Fingerprint, or None so the next start re-detects. / Vân tay, hoặc None để lần mở sau nhận diện lại."""
    try:
        return fingerprint()
    except Exception:  # Fingerprint failure only forces a re-detection. / Lỗi vân tay chỉ buộc nhận diện lại.
        return None


def _stored(store):
    """(settings, device record); settings None when unreadable. / (thiết lập, bản ghi device); thiết lập None khi không đọc được."""
    try:
        values = store.settings()
    except (OSError, ValueError):
        return None, None
    return values, values.get("device") if isinstance(values, dict) else None


def _save(store, record, current, version):
    """Merge a detection into settings under LOCK, keeping user choices; never raises. / Ghép kết quả nhận diện vào thiết lập trong LOCK, giữ lựa chọn của người dùng; không ném lỗi."""
    with store.LOCK:
        values, stored = _stored(store)
        stored = stored if isinstance(stored, dict) else {}
        # The tier notice stays acknowledged until the detected tier changes. / Thông báo mức giữ trạng thái đã xem tới khi mức nhận diện đổi.
        record.update(manual_tier=stored.get("manual_tier") if stored.get("manual_tier") in TIERS else None,
                      notice_seen_tier=stored.get("notice_seen_tier"), fingerprint=current, rules=RULES,
                      app_version=version, detected_at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
        if values is None:
            # Unreadable settings must not be overwritten. / Không ghi đè tệp thiết lập không đọc được.
            record.update(status="degraded", reason=record["reason"] or "settings_unreadable")
        else:
            try:
                store.write_settings({**values, "device": record})
            except (OSError, TypeError, ValueError):
                record.update(status="degraded", reason=record["reason"] or "settings_write_failed")
        _publish(record)
        return record


def current_tier():
    """Effective tier: RAG_PROFILE → manual choice → detection. / Mức hiệu lực: RAG_PROFILE → chọn tay → tự nhận diện."""
    requested = os.getenv("RAG_PROFILE", "auto").strip().lower()
    if requested in TIER_OF_PROFILE:
        return TIER_OF_PROFILE[requested]
    tier = os.getenv(ENV_TIER, "").strip().lower()
    if tier in TIERS:
        return tier
    # Outside the app (scripts, tests): detect once for this process. / Ngoài app (script, test): nhận diện một lần cho tiến trình.
    global _LOCAL
    if _LOCAL is None:
        _LOCAL = detect()["tier"]
    return _LOCAL


_LOCAL = None


def tier_budget(tier=None):
    """Budget of a tier, the effective one by default. / Ngân sách của một mức, mặc định là mức hiệu lực."""
    return BUDGETS[tier if tier in TIERS else current_tier()]


def view(store):
    """Device state for the settings API. / Trạng thái thiết bị cho API thiết lập."""
    try:
        record = store.settings().get("device")
    except (OSError, ValueError, AttributeError):
        record = None
    record = record if isinstance(record, dict) else {}
    detected = record.get("tier") if record.get("tier") in TIERS else None
    manual = record.get("manual_tier") if record.get("manual_tier") in TIERS else None
    tier = current_tier()
    env = os.getenv("RAG_PROFILE", "auto").strip().lower() in TIER_OF_PROFILE
    warnings = list(record.get("warnings") or [])
    if manual and detected and TIERS.index(manual) > TIERS.index(detected):
        warnings.append("above_detected")
    if env and manual:
        # The developer override wins; the saved choice applies once it is removed. / Biến ghi đè thắng; lựa chọn đã lưu áp dụng khi gỡ biến.
        warnings.append("manual_not_effective")
    return dict(tier=tier, profile=PROFILE[tier], source="env" if env else "manual" if manual else "auto",
                detected_tier=detected, manual_tier=manual, specs=record.get("specs") or {}, warnings=warnings,
                status=record.get("status"), reason=record.get("reason"), detected_at=record.get("detected_at"),
                app_version=record.get("app_version"), budget=asdict(BUDGETS[tier]),
                notice_pending=bool(detected) and record.get("notice_seen_tier") != detected,
                tiers=[dict(id=name, label=LABELS[name], minimum=MINIMUM[name]) for name in TIERS])


def _update(store, change):
    """Apply change(record) to the stored device record and publish it. / Áp change(record) vào bản ghi device đã lưu rồi công bố."""
    with store.LOCK:
        values = store.settings()
        record = values.get("device")
        if not isinstance(record, dict) or record.get("tier") not in TIERS:
            record = ensure(store)
            values = store.settings()
        record = {**record, **change(record)}
        store.write_settings({**values, "device": record})
        _publish(record)
    return view(store)


def select(store, tier):
    """Persist a manual tier (None returns to detection); applies from the next question. / Lưu mức chọn tay (None là về tự nhận diện); áp dụng từ câu hỏi kế tiếp."""
    if tier is not None and tier not in TIERS:
        raise ValueError("Mức cấu hình không hợp lệ.")
    return _update(store, lambda record: {"manual_tier": tier})


def acknowledge_notice(store):
    """Mark the detected-tier notice as seen. / Ghi nhận đã xem thông báo mức nhận diện."""
    return _update(store, lambda record: {"notice_seen_tier": record.get("tier")})
