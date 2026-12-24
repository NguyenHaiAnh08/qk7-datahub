"""The approved UI fixes: saved preferences, stage wording, waiting time, Esc, favicon and contrast.
Các lỗi giao diện đã duyệt: lưu tùy chọn, chữ mô tả bước, thời gian chờ, Esc, favicon và tương phản.
"""
import json
import re
import shutil
import subprocess
import threading
from pathlib import Path

import pytest

from app_server import ui_prefs

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
NODE = shutil.which("node")


def read(name):
    return (WEB / name).read_text(encoding="utf-8")


def node(script, *args):
    """Run a JavaScript snippet and return the JSON it prints. / Chạy đoạn JavaScript và lấy JSON in ra."""
    if not NODE:
        pytest.skip("Node.js is not available")
    run = subprocess.run([NODE, "-e", script, *args], capture_output=True, encoding="utf-8", timeout=60)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


class Store:
    """The parts of app_state that preferences use. / Phần app_state mà tùy chọn dùng tới."""

    def __init__(self, path):
        self.path, self.LOCK = path, threading.Lock()

    def settings(self):
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}

    def write_settings(self, values):
        self.path.write_text(json.dumps(values, ensure_ascii=False), encoding="utf-8")


def test_saving_preferences_keeps_every_other_setting(tmp_path):
    store = Store(tmp_path / "settings.json")
    others = {"llama_model": "m.gguf", "pipeline_models": {"ocr": "x"}, "device": {"manual_tier": "pro"}}
    store.write_settings(others)
    ui_prefs.save(store, {"theme": "dark"})
    ui_prefs.save(store, {"dev": True})
    ui_prefs.save(store, {"pane_split": 0.62})
    assert store.settings() == {**others, "ui": {"theme": "dark", "dev": True, "pane_split": 0.62}}
    assert ui_prefs.load(store) == {"theme": "dark", "dev": True, "pane_split": 0.62}


@pytest.mark.parametrize("changes", [
    {}, [], None, {"device": {}}, {"llama_model": "x"}, {"theme": "blue"}, {"theme": None}, {"dev": 1},
    {"dev": "true"}, {"pane_split": 0.1}, {"pane_split": 0.9}, {"pane_split": True},
    {"pane_split": "0.5"}, {"pane_split": float("nan")}, {"theme": "dark", "extra": 1},
])
def test_invalid_preferences_are_rejected_without_writing(tmp_path, changes):
    store = Store(tmp_path / "settings.json")
    with pytest.raises(ValueError):
        ui_prefs.save(store, changes)
    assert not store.path.exists()


@pytest.mark.parametrize("content", [
    None, "{broken", "[]", '{"ui": 3}', '{"ui": {"theme": 1, "dev": "yes", "pane_split": 5}}',
])
def test_missing_or_damaged_settings_mean_defaults(tmp_path, content):
    store = Store(tmp_path / "settings.json")
    if content is not None:
        store.path.write_text(content, encoding="utf-8")
    assert ui_prefs.load(store) == {}


def test_a_damaged_file_is_never_overwritten(tmp_path):
    store = Store(tmp_path / "settings.json")
    store.path.write_text("{broken", encoding="utf-8")
    with pytest.raises(ValueError):
        ui_prefs.save(store, {"theme": "dark"})
    assert store.path.read_text(encoding="utf-8") == "{broken"


def test_saved_preferences_travel_in_the_page():
    assert ui_prefs.html_tag({}) == b'<html lang="vi">'
    assert ui_prefs.html_tag({"theme": "dark", "dev": False, "pane_split": 0.6}) == (
        b'<html lang="vi" data-pref-theme="dark" data-pref-dev="false" data-pref-pane-split="0.6">')
    server = (ROOT / "app_server" / "app_http.py").read_text(encoding="utf-8")
    assert '"/ui-prefs.js"' in server and '"/api/settings/ui"' in server
    assert '<html lang="vi">' in read("index.html")


PREFS_SCRIPT = r"""
const data=JSON.parse(process.argv[2]),posts=[],status={textContent:""};
global.document={documentElement:{dataset:data.dataset,hasAttribute:()=>data.readOnly},getElementById:()=>status};
global.localStorage={getItem:k=>data.local[k]??null,setItem:(k,v)=>{data.local[k]=v;}};
global.matchMedia=()=>({matches:data.systemDark});
global.fetch=async(url,options)=>{posts.push(JSON.parse(options.body));return {ok:data.ok};};
const prefs=require(process.argv[1]);
const before=data.dataset.theme;
prefs.set("dev",true).then(()=>console.log(JSON.stringify({before,posts,status:status.textContent,dev:prefs.get("dev")})));
"""


def run_prefs(**values):
    data = {"dataset": {}, "local": {}, "readOnly": False, "systemDark": False, "ok": True, **values}
    return node(PREFS_SCRIPT, str(WEB / "ui-prefs.js"), json.dumps(data))


def test_theme_is_set_before_paint_from_server_then_browser_then_system():
    assert run_prefs(dataset={"prefTheme": "dark"}, local={"rag-theme": "light"})["before"] == "dark"
    assert run_prefs(local={"rag-theme": "dark"})["before"] == "dark"
    assert run_prefs(systemDark=True)["before"] == "dark"
    assert run_prefs()["before"] == "light"
    head = read("index.html").split("</head>")[0]
    assert '<script src="/ui-prefs.js"></script>' in head


def test_a_choice_is_sent_alone_and_a_failure_is_shown():
    sent = run_prefs()
    assert sent["posts"] == [{"dev": True}] and sent["status"] == "" and sent["dev"] == "true"
    failed = run_prefs(ok=False)
    assert len(failed["posts"]) == 2 and "Không lưu được" in failed["status"]
    assert run_prefs(readOnly=True)["posts"] == []


SPLIT_SCRIPT = r"""
const fs=require("fs"),source=fs.readFileSync(process.argv[1],"utf8");
const block=source.slice(source.indexOf("const splitter="),source.indexOf("intakeToggle.onclick="));
const saved=[],values={};
const style={setProperty:(k,v)=>values[k]=String(v),getPropertyValue:k=>values[k]||""};
const splitter={setAttribute(){},setPointerCapture(){},classList:{add(){},remove(){}}};
const workspace={style,getBoundingClientRect:()=>({left:0,width:1018})};
const $=id=>id==="paneSplitter"?splitter:workspace;
const document={body:{classList:{add(){},remove(){}}}};
const uiPrefs={get:()=>"0.3",set:(k,v)=>saved.push(v)};
eval(block);
const counts=[saved.length],key=name=>({key:name,preventDefault(){}});
splitter.onpointerdown({button:0,preventDefault(){},pointerId:1});
[400,500,600].forEach(x=>splitter.onpointermove({clientX:x}));
counts.push(saved.length);splitter.onlostpointercapture();counts.push(saved.length);
splitter.onkeydown(key("ArrowRight"));splitter.onkeydown(key("ArrowRight"));counts.push(saved.length);
splitter.onkeyup(key("ArrowRight"));counts.push(saved.length);
console.log(JSON.stringify({counts,start:0.3,last:saved.at(-1)}));
"""


def test_pane_width_is_saved_only_on_release():
    result = node(SPLIT_SCRIPT, str(WEB / "ui-intake.js"))
    assert result["counts"] == [0, 0, 1, 1, 2]
    assert 0.2 <= result["last"] <= 0.8


def query_stages():
    """Every stage name the question pipeline reports. / Mọi tên bước mà luồng hỏi đáp báo."""
    names = set()
    for path in (ROOT / "Luong2_Truy_Van").glob("*.py"):
        source = path.read_text(encoding="utf-8")
        names.update(re.findall(r'\b(?:stage|_each)\(\s*"([^"]+)"', source))
    return sorted(names)


STAGE_SCRIPT = r"""
const fs=require("fs"),source=fs.readFileSync(process.argv[1],"utf8");
eval(source.slice(source.indexOf("function taskMessage"),source.indexOf("function movable")));
console.log(JSON.stringify(JSON.parse(process.argv[2]).map(stage=>{const job={status:"running",stage};
 return [taskMessage(job),job.stage];})));
"""


def test_every_question_stage_has_plain_wording_and_keeps_its_id():
    stages = query_stages()
    assert len(stages) > 15
    for stage, (message, kept) in zip(stages, node(STAGE_SCRIPT, str(WEB / "ui.js"), json.dumps(stages))):
        assert stage not in message and message.endswith("…"), stage
        assert kept == stage


ELAPSED_SCRIPT = r"""
let tick,cleared=false,time=1000;
global.setInterval=fn=>{tick=fn;return 7;};global.clearInterval=id=>{cleared=id===7;};
const {startElapsed}=require(process.argv[1]),node={hidden:true,textContent:""};
const stop=startElapsed(node,()=>time),seen=[node.textContent,node.hidden];
time+=5000;tick();seen.push(node.textContent);time+=60000;tick();seen.push(node.textContent);
stop();seen.push(node.textContent,node.hidden,cleared);
console.log(JSON.stringify(seen));
"""


def test_waiting_time_counts_and_stops():
    assert node(ELAPSED_SCRIPT, str(WEB / "ui-progress.js")) == [
        "Đã chờ 0 giây", False, "Đã chờ 5 giây", "Đã chờ 1 phút 5 giây", "", True, True]
    chat = read("ui-chat.js")
    assert "finally{stopElapsed();" in chat
    # Screen readers must not read each second. / Trình đọc màn hình không được đọc từng giây.
    assert re.search(r'id="chatElapsed" aria-hidden="true"', read("index.html"))


ESC_SCRIPT = r"""
const fs=require("fs"),source=fs.readFileSync(process.argv[1],"utf8");
const start=source.indexOf('document.addEventListener("keydown"'),end=source.indexOf("\n});",start)+4;
let handler,dialog=null,viewerHidden=true;const closed=[];
const panel=(name,z)=>({box:{hidden:false,style:{zIndex:z},contains:x=>x===name},close(){closed.push(name);this.box.hidden=true;}});
const panels={docs:panel("docs",6),chat:panel("chat",9)};
const document={activeElement:null,addEventListener:(t,fn)=>handler=fn,querySelector:()=>dialog};
const $=()=>({hidden:viewerHidden});
eval(source.slice(start,end));
const press=()=>handler({key:"Escape",preventDefault(){}});
dialog={};press();dialog=null;viewerHidden=false;press();viewerHidden=true;
const blocked=closed.length;
document.activeElement="docs";press();document.activeElement=null;press();press();
console.log(JSON.stringify({blocked,closed}));
"""


def test_escape_closes_one_dev_panel_after_dialogs():
    assert node(ESC_SCRIPT, str(WEB / "dev" / "ui-dev-metrics.js")) == {"blocked": 0, "closed": ["docs", "chat"]}
    assert "toggle(false);button.focus();" in read("dev/ui-dev-metrics.js")


def test_tab_icon_uses_the_project_logo():
    assert '<link rel="icon" type="image/svg+xml" href="/branding/logo_ban.svg" />' in read("index.html")


def contrast(first, second):
    """WCAG contrast of two #rrggbb colours. / Tỉ lệ tương phản WCAG của hai màu."""
    def luminance(colour):
        parts = [int(colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        parts = [p / 12.92 if p <= 0.04045 else ((p + 0.055) / 1.055) ** 2.4 for p in parts]
        return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]
    low, high = sorted((luminance(first), luminance(second)))
    return (high + 0.05) / (low + 0.05)


def colour(css, pattern):
    return re.search(pattern + r"(#[0-9a-f]{6})", css).group(1)


def test_focus_footer_and_caption_contrast():
    css, review = read("ui.css"), read("ui-review.css")
    ring = colour(css, r"focus-visible\{outline:3px solid ")
    footer = colour(css, r"\.release-credit\{margin-top:8px;color:")
    caption = colour(review, r"\.source-crop small\{font-size:12px;color:")
    for background in ("#ffffff", "#f5f5f2", "#eeeef0"):
        assert contrast(ring, background) >= 3
    for background in ("#ffffff", "#f5f5f2"):
        assert contrast(footer, background) >= 4.5
    # The header is dark in the light theme as well. / Header cũng tối ở chế độ sáng.
    header = colour(css, r"\.top\{height:62px;background:")
    assert ".top button:focus-visible{outline-color:#ad9ae7}" in css and contrast("#ad9ae7", header) >= 3
    # The crop frame stays white in dark mode, so its caption keeps the dark ink.
    # Khung ảnh cắt vẫn trắng ở chế độ tối nên chú thích giữ mực đậm.
    assert contrast(caption, "#ffffff") >= 4.5
    assert ".source-crop small){color:var(--dark-muted)" not in review
    assert '[data-theme="dark"] :is(button,textarea,select):focus-visible{outline-color:#ad9ae7}' in css
