"""v4.1.0 UI: read-content view, turn figures and public report sending.
Giao diện v4.1.0: xem nội dung đã đọc, số đo lượt và gửi báo cáo công khai.
"""
from test_web_ui_fixes import node, read, WEB

# Load one top-level declaration from a script into a tiny fake DOM.
# Nạp một khai báo cấp ngoài cùng của tệp JavaScript vào DOM giả tối giản.
SCRIPT = r"""
const fs=require('fs');
// Git may check files out with CRLF. / Git có thể xuất tệp với CRLF.
 const source=fs.readFileSync(process.argv[1],'utf8').replace(/\r\n/g,'\n');
const element=(tag,text)=>({tag,text,children:[],append(...n){this.children.push(...n);},replaceChildren(...n){this.children=n;}});
const flat=n=>[n.tag+(n.text?':'+n.text:''),...n.children.flatMap(flat)];
const cut=(start)=>{const a=source.indexOf(start);return source.slice(a,source.indexOf('\n}\n',a)+2);};
"""


def test_read_text_keeps_the_extracted_characters():
    script = SCRIPT + r"""
eval(cut('function renderReadText'));
const box=element('div');
renderReadText(box,'# Tiêu đề\n\na) <img src=x> ______\n\n| x \\| y | z |\n| --- | --- |');
process.stdout.write(JSON.stringify(flat(box.children[0])));
"""
    assert node(script, str(WEB / "ui-reads.js")) == [
        "article", "h3:Tiêu đề", "p:a) <img src=x> ______", "table", "tr", "td:x | y", "td:z"]
    assert "innerHTML" not in read("ui-reads.js")


def test_missing_turn_figures_are_not_shown_as_zero():
    script = SCRIPT + r"""
const a=source.indexOf('const turnFields=');
eval(source.slice(a,source.indexOf('function drawPanel'))+
 "process.stdout.write(JSON.stringify(flat(turnMetrics({verify_s:null,output_tokens:0,outcome:'cancelled'}))));");
"""
    shown = node(script, str(WEB / "dev" / "ui-dev-metrics.js"))
    assert shown[shown.index("dt:Kiểm chứng câu trả lời") + 1] == "dd:không đo được"
    assert shown[shown.index("dt:Số token đầu ra") + 1] == "dd:0"
    assert shown[shown.index("dt:Kết quả lượt") + 1] == "dd:Đã hủy"


def test_report_sending_is_open_to_users_and_asks_first():
    page, script = read("index.html"), read("ui-feedback.js")
    assert '<details id="feedbackSettings">' in page and "công khai" in page
    assert script.index("window.confirm(question)") < script.index('"/api/feedback/export"')
    assert "CÔNG KHAI" in script and "ghi chú và trích đoạn" in script
    assert "[data-readonly] :is(#feedbackSettings," in read("ui.css")
