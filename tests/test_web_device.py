"""Device-tier UI logic on sample payloads, before the real API exists.
Logic giao diện mức cấu hình chạy trên dữ liệu mẫu, trước khi có API thật."""
import json
from pathlib import Path
import re
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
NODE = shutil.which("node")

# Sample payloads in the approved GET /api/settings/device shape. / Dữ liệu mẫu theo chữ ký GET /api/settings/device đã duyệt.
TIERS = [{"id": "light", "label": "Light", "minimum": {"physical_cores": 6, "logical_cpus": 8, "ram_gb": 16, "vram_mib": 0}},
         {"id": "pro", "label": "Pro", "minimum": {"physical_cores": 6, "logical_cpus": 8, "ram_gb": 16, "vram_mib": 4096}},
         {"id": "pro_max", "label": "Pro Max", "minimum": {"physical_cores": 16, "logical_cpus": 32, "ram_gb": 32, "vram_mib": 8192}}]
PRO = {"tier": "pro", "profile": "light", "source": "auto", "detected_tier": "pro", "manual_tier": None,
       "specs": {"physical_cores": 8, "logical_cpus": 16, "ram_gb": 15.7,
                 "gpus": [{"name": "NVIDIA GeForce RTX 3050 Laptop GPU", "vram_mib": 4096, "driver": "566.03"}]},
       "warnings": [], "status": "ok", "reason": "", "detected_at": "2026-12-23T09:00:00",
       "app_version": "4.0.9", "budget": {}, "tiers": TIERS, "notice_pending": True}
LIGHT_LOW = {**PRO, "tier": "light", "profile": "cpu", "detected_tier": "light",
             "specs": {"physical_cores": 4, "logical_cpus": 4, "ram_gb": 7.8, "gpus": []},
             "warnings": ["below_minimum"]}
MANUAL_HIGH = {**PRO, "tier": "pro_max", "profile": "balanced", "source": "manual",
               "manual_tier": "pro_max", "warnings": ["above_detected"]}
ENV = {**PRO, "tier": "light", "profile": "cpu", "source": "env", "manual_tier": "pro_max",
       "warnings": ["above_detected", "manual_not_effective"]}
DEGRADED = {**PRO, "tier": "light", "detected_tier": "light", "status": "degraded",
            "reason": "gpu_probe_timeout", "warnings": ["gpu_below_4gb", "multiple_gpus", "ma_la"]}
BROKEN = {"detected_tier": "turbo", "specs": {"ram_gb": "?", "gpus": [None, {"name": "RTX"}]},
          "warnings": [3, ""], "tiers": [{"id": "pro", "label": "Pro+"}, None]}

SCRIPT = """
const tier=require(process.argv[1]);
const cases=JSON.parse(process.argv[2]);
const out={};
for(const [name,raw] of Object.entries(cases)){
 const d=tier.normalize(raw);
 out[name]={device:d,lines:tier.specLines(d),title:tier.title(d),source:tier.sourceText(d),
  notes:tier.notes(d,true),notice:tier.notes(d,false),meaning:tier.MEANING[d.detected]};
}
out.above=[tier.above("pro_max","pro"),tier.above("light","pro"),tier.above("pro","pro"),tier.above(null,"pro")];
console.log(JSON.stringify(out));
"""


@pytest.fixture(scope="module")
def result():
    if NODE is None:
        pytest.skip("Node.js chưa cài: bỏ qua kiểm thử logic JavaScript.")
    cases = {"pro": PRO, "light_low": LIGHT_LOW, "manual_high": MANUAL_HIGH, "env": ENV,
             "degraded": DEGRADED, "broken": BROKEN, "empty": None}
    run = subprocess.run([NODE, "-e", SCRIPT, str(WEB / "ui-device.js"), json.dumps(cases)],
                         capture_output=True, text=True, encoding="utf-8", timeout=30, check=True)
    return json.loads(run.stdout)


def test_detected_pro_notice(result):
    case = result["pro"]
    assert case["title"] == "Máy của bạn: mức Pro"
    assert case["device"]["noticePending"] is True
    assert case["lines"] == ["CPU: 8 nhân / 16 luồng", "RAM: 15,7 GB",
                             "GPU: NVIDIA GeForce RTX 3050 Laptop GPU · 4 GB VRAM"]
    assert case["notes"] == [] and case["source"] == "Đang dùng mức Pro (tự nhận diện)."


def test_light_states_slowdown_and_minimum(result):
    case = result["light_low"]
    assert "lâu hơn khoảng 50%" in case["meaning"]
    assert case["device"]["belowMinimum"] is True
    assert case["lines"][-1] == "GPU: không có GPU NVIDIA dùng được"
    assert len(case["notice"]) == 1 and "dưới cấu hình tối thiểu (CPU 6 nhân / 8 luồng, RAM 16 GB)" in case["notice"][0]


def test_manual_above_detected_warns_memory(result):
    case = result["manual_high"]
    assert case["device"]["manual"] == "pro_max" and case["device"]["tier"] == "pro_max"
    assert len(case["notes"]) == 1 and "thiếu bộ nhớ" in case["notes"][0] and "(Pro)" in case["notes"][0]
    assert case["notice"] == []
    assert "(chọn tay)" in case["source"]
    assert result["above"] == [True, False, False, False]


def test_env_override_is_explained(result):
    case = result["env"]
    assert "RAG_PROFILE" in case["source"] and "chưa có hiệu lực" in case["source"]
    assert case["notes"] == []


def test_degraded_shows_reason_and_light(result):
    case = result["degraded"]
    assert case["device"]["detected"] == "light" and case["title"] == "Máy của bạn: mức Light"
    assert case["notes"][0] == ("Không nhận diện được phần cứng (kiểm tra GPU quá thời gian chờ). "
                                "Ứng dụng tạm dùng mức Light.")
    assert case["notes"][1:] == ["GPU NVIDIA dưới 4 GB VRAM nên không được dùng.", "Máy có nhiều GPU NVIDIA."]
    assert case["source"] == "Đang dùng mức Light (tạm thời, chưa nhận diện được)."


def test_invalid_payload_falls_back_safely(result):
    for name in ("broken", "empty"):
        device = result[name]["device"]
        assert device["detected"] == "light" and device["tier"] == "light"
        assert device["messages"] == [] and device["ramGb"] is None
    assert result["broken"]["device"]["labels"]["pro"] == "Pro+"
    assert result["broken"]["lines"] == ["CPU: không đọc được", "RAM: không đọc được", "GPU: RTX"]
    assert result["empty"]["device"]["noticePending"] is False


def test_markup_wired_and_safe():
    html = (WEB / "index.html").read_text(encoding="utf-8")
    script = (WEB / "ui-device.js").read_text(encoding="utf-8")
    for node in ("deviceSettings", "deviceSummary", "deviceSpecs", "deviceTier", "redetectDevice",
                 "deviceStatus", "deviceRisk", "deviceNotice", "deviceNoticeTitle",
                 "deviceNoticeSpecs", "deviceNoticeMeaning", "deviceNoticeWarning"):
        assert f'id="{node}"' in html, node
    assert re.search(r'<dialog id="deviceNotice" aria-labelledby="deviceNoticeTitle"', html)
    assert '<script src="/ui-device.js" defer></script>' in html
    assert html.index("/ui.js") < html.index("/ui-device.js")
    # Server text goes through textContent only. / Chữ từ máy chủ chỉ đi qua textContent.
    assert "innerHTML" not in script


def test_web_files_within_line_limit():
    for path in [*WEB.glob("*.js"), *WEB.glob("*.css"), *WEB.glob("*.html"), *WEB.glob("dev/*.js")]:
        assert len(path.read_text(encoding="utf-8").splitlines()) <= 500, path.name
