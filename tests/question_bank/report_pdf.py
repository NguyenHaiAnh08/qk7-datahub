"""Render a question-bank run as a PDF report for tracking.
Xuất kết quả một lượt chạy bộ câu hỏi thành báo cáo PDF để theo dõi.

Usage / Cách dùng:
  python tests/question_bank/report_pdf.py --results <results.jsonl> --out docs/<name>.pdf [--title "..."] [--note "..."]
"""
import argparse
import html
import json
import subprocess
import time
from pathlib import Path

import pymupdf

from run_bank import BANK, fold

FONT_DIR = Path("C:/Windows/Fonts")
CSS = """
* { font-family: arial; }
body { font-size: 9pt; color: #1b1b1b; }
h1 { font-size: 16pt; margin: 0 0 4pt 0; }
h2 { font-size: 12pt; margin: 12pt 0 4pt 0; border-bottom: 1px solid #888; }
h3 { font-size: 10pt; margin: 8pt 0 2pt 0; }
p { margin: 2pt 0; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #999; padding: 2pt 3pt; vertical-align: top; }
th { background-color: #e4e8e4; font-weight: bold; }
.pass { color: #1d6b2a; font-weight: bold; }
.fail { color: #a11d1d; font-weight: bold; }
.muted { color: #555; }
.answer { font-size: 8pt; color: #333; }
"""


def esc(text):
    """HTML-escape with line breaks kept. / Thoát ký tự HTML, giữ xuống dòng."""
    return html.escape(str(text)).replace("\n", "<br/>")


def commit():
    """Current short commit id, or ''. / Mã commit ngắn hiện tại, hoặc ''."""
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True,
                              cwd=Path(__file__).parent, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return ""


def missing(item, answer):
    """Required phrases absent from the answer prose. / Các cụm bắt buộc không có trong câu trả lời."""
    prose = fold(answer.partition("Tài liệu đã dùng")[0])
    return [phrase for phrase in item.get("must", []) if fold(phrase) not in prose]


def verdict(row, item):
    """Đạt / Không đạt with the reasons. / Đạt / Không đạt kèm lý do."""
    if row["pass"]:
        return "<span class='pass'>Đạt</span>"
    reasons = []
    if not row.get("must", True):
        reasons.append("Thiếu cụm: " + ", ".join(missing(item, row["answer"])))
    if not row.get("docs", True):
        reasons.append(f"Nguồn trích {', '.join(row.get('cited') or []) or 'không có'}; nguồn đúng {', '.join(item.get('docs', []))}")
    if row.get("error"):
        reasons.append("Lỗi: " + row["error"])
    return "<span class='fail'>Không đạt</span><br/>" + "<br/>".join(esc(reason) for reason in reasons)


def summary_rows(rows, kinds):
    """Pass count and mean seconds per kind, in bank kind order. / Số đạt và thời gian TB theo dạng, theo thứ tự bộ câu hỏi."""
    out = []
    for kind in list(kinds) + sorted({r["kind"] for r in rows} - set(kinds)):
        group = [r for r in rows if r["kind"] == kind]
        if group:
            out.append((kind, kinds.get(kind, ""), sum(r["pass"] for r in group), len(group),
                        sum(r["seconds"] for r in group) / len(group)))
    return out


def build_html(rows, bank, title, note):
    """The report body. / Nội dung báo cáo."""
    items = {q["id"]: q for q in bank["questions"]}
    kinds = bank["kinds"]
    passed = sum(r["pass"] for r in rows)
    parts = [f"<h1>{esc(title)}</h1>",
             f"<p class='muted'>Ngày xuất: {time.strftime('%d/%m/%Y %H:%M')} · commit {esc(commit())} · "
             f"{len(rows)} câu · đạt {passed}/{len(rows)} ({100 * passed / max(1, len(rows)):.0f}%)</p>"]
    if note:
        parts.append(f"<p>{esc(note)}</p>")
    # Per-kind summary. / Tổng hợp theo dạng.
    parts.append("<h2>Tổng hợp theo dạng câu hỏi</h2><table><tr><th>Dạng</th><th>Mô tả</th><th>Đạt</th><th>Giây TB</th></tr>")
    for kind, label, ok, total, seconds in summary_rows(rows, kinds):
        css = "pass" if ok == total else "fail" if ok == 0 else ""
        parts.append(f"<tr><td>{esc(kind)}</td><td>{esc(label)}</td><td class='{css}'>{ok}/{total}</td>"
                     f"<td>{seconds:.1f}</td></tr>")
    parts.append("</table>")
    # Each question with the real answer beside its verdict. / Từng câu hỏi với câu trả lời thực tế cạnh kết quả đánh giá.
    parts.append("<h2>Kết quả từng câu</h2><table><tr><th width='9%'>Mã · dạng</th><th width='22%'>Câu hỏi</th>"
                 "<th width='51%'>Câu trả lời thực tế</th><th width='18%'>Đánh giá</th></tr>")
    for r in rows:
        item = items.get(r["id"], {})
        kind = r["kind"] + (" (" + "+".join(item["mix"]) + ")" if item.get("mix") else "")
        parts.append(f"<tr><td>{r['id']}<br/><span class='muted'>{esc(kind)}<br/>{r['seconds']:.0f} giây</span></td>"
                     f"<td>{esc(item.get('question', ''))}<br/><span class='muted'>Cần có: "
                     f"{esc(', '.join(item.get('must', [])) or '—')} · {esc(', '.join(item.get('docs', [])) or '—')}"
                     f"</span></td><td class='answer'>{esc(r['answer'])}</td><td>{verdict(r, item)}</td></tr>")
    parts.append("</table>")
    return "".join(parts)


def write_pdf(body, out):
    """Lay the HTML out on A4 pages with Arial for Vietnamese. / Dàn HTML lên trang A4 với Arial cho tiếng Việt."""
    archive = pymupdf.Archive(str(FONT_DIR))
    fonts = "".join(f"@font-face {{font-family: arial; src: url({name}); {style}}}" for name, style in (
        ("arial.ttf", ""), ("arialbd.ttf", "font-weight: bold;"), ("ariali.ttf", "font-style: italic;")))
    story = pymupdf.Story(html=body, user_css=fonts + CSS, archive=archive)
    writer = pymupdf.DocumentWriter(str(out))
    page, frame = pymupdf.paper_rect("a4"), pymupdf.paper_rect("a4") + (36, 36, -36, -40)
    more = True
    while more:
        device = writer.begin_page(page)
        more, _ = story.place(frame)
        story.draw(device)
        writer.end_page()
    writer.close()
    # Page numbers. / Số trang.
    doc = pymupdf.open(str(out))
    for number, sheet in enumerate(doc, 1):
        sheet.insert_text((sheet.rect.width - 90, sheet.rect.height - 20), f"Trang {number}/{doc.page_count}",
                          fontsize=8, fontname="helv")
    doc.saveIncr()


def main():
    """Read results and write the PDF. / Đọc kết quả và ghi PDF."""
    p = argparse.ArgumentParser()
    p.add_argument("--results", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--title", default="Báo cáo kiểm thử bộ câu hỏi RAG")
    p.add_argument("--note", default="")
    a = p.parse_args()
    bank = json.loads(BANK.read_text(encoding="utf-8"))
    rows = [json.loads(line) for line in a.results.read_text(encoding="utf-8").splitlines() if line.strip()]
    a.out.parent.mkdir(parents=True, exist_ok=True)
    write_pdf(build_html(rows, bank, a.title, a.note), a.out)
    print(a.out)


if __name__ == "__main__":
    main()
