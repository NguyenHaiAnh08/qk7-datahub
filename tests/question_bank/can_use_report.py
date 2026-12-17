"""CSV and PDF reports for a can-use bank run. / Báo cáo CSV và PDF cho một lượt chạy bộ câu hỏi can-use.

Usage / Cách dùng: python tests/question_bank/can_use_report.py <results.jsonl> [--bank <questions.json>]
"""
import argparse
import csv
import json
import sys
import time
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from report_pdf import commit, esc, write_pdf  # noqa: E402

# Vietnamese labels for the bank's groups. / Nhãn tiếng Việt cho các nhóm câu hỏi.
GROUPS = {"verbatim": "Trích nguyên văn", "numeric": "Số liệu", "condition": "Điều kiện, phạm vi",
          "table": "Bảng", "multi_part": "Nhiều vế, một tài liệu", "multi_doc": "Nhiều tài liệu",
          "compare": "So sánh", "followup": "Câu hỏi nối tiếp", "absent": "Không có trong tài liệu",
          "access_noise": "Quyền truy cập, gợi ý nhiễu", "mixed": "Hỗn hợp, tính toán"}


def expected_text(expected):
    """Readable expected answer. / Đáp án mong đợi dễ đọc."""
    if expected == ["INSUFFICIENT"]:
        return "Phải từ chối: không có trong tài liệu"
    if expected == ["DENY"]:
        return "Phải từ chối: không có quyền đọc"
    return json.dumps(expected, ensure_ascii=False) if not isinstance(expected, list) else " | ".join(
        ", ".join(map(str, e)) if isinstance(e, list) else str(e) for e in expected)


def write_csv(rows, items, path):
    """One line per question, Excel-friendly UTF-8. / Mỗi câu một dòng, UTF-8 mở được bằng Excel."""
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Mã", "Nhóm", "Câu hỏi", "Đáp án mong đợi", "Câu trả lời", "Đạt", "Khớp nguyên văn",
                    "Đúng nguồn", "Thiếu cụm", "Nguồn trích", "Giây", "Lỗi"])
        for r in rows:
            item = items.get(r["id"], {})
            w.writerow([r["id"], GROUPS.get(r["group"], r["group"]), item.get("question", ""),
                        expected_text(item.get("expected")), r["answer"], "Có" if r["passed"] else "Không",
                        "Có" if r["exact"] else "Không", "Có" if r["docs"] else "Không", " | ".join(r["missing"]),
                        ", ".join(r["cited"]), r["seconds"], r["error"] or ""])


def build_html(rows, items, title):
    """Summary per group, then every question. / Tổng hợp theo nhóm, sau đó từng câu."""
    passed = sum(r["passed"] for r in rows)
    parts = [f"<h1>{esc(title)}</h1>",
             f"<p class='muted'>Ngày xuất: {time.strftime('%d/%m/%Y %H:%M')} · commit {esc(commit())} · "
             f"{len(rows)} câu · đạt {passed}/{len(rows)} ({100 * passed / max(1, len(rows)):.1f}%)</p>",
             "<h2>Tổng hợp theo nhóm</h2><table><tr><th>Nhóm</th><th>Đạt</th><th>Khớp nguyên văn</th>"
             "<th>Đúng nguồn</th><th>Giây TB</th></tr>"]
    groups = defaultdict(list)
    for r in rows:
        groups[r["group"]].append(r)
    for group, members in groups.items():
        n = len(members)
        parts.append(f"<tr><td>{esc(GROUPS.get(group, group))}</td><td>{sum(r['passed'] for r in members)}/{n}</td>"
                     f"<td>{sum(r['exact'] for r in members)}/{n}</td><td>{sum(r['docs'] for r in members)}/{n}</td>"
                     f"<td>{sum(r['seconds'] for r in members) / n:.1f}</td></tr>")
    parts.append("</table><h2>Kết quả từng câu</h2><table><tr><th width='9%'>Mã · nhóm</th><th width='24%'>Câu hỏi"
                 "</th><th width='47%'>Câu trả lời</th><th width='20%'>Đánh giá</th></tr>")
    for r in rows:
        item = items.get(r["id"], {})
        verdict = "<span class='pass'>Đạt</span>" if r["passed"] else "<span class='fail'>Không đạt</span>"
        if r["missing"]:
            verdict += "<br/>Thiếu: " + esc(" | ".join(r["missing"]))[:300]
        if not r["docs"]:
            verdict += "<br/>Nguồn trích: " + esc(", ".join(r["cited"]) or "không có")
        if r["error"]:
            verdict += "<br/>Lỗi: " + esc(r["error"])
        parts.append(f"<tr><td>{r['id']}<br/><span class='muted'>{esc(GROUPS.get(r['group'], r['group']))}<br/>"
                     f"{r['seconds']:.0f} giây</span></td><td>{esc(item.get('question', ''))}<br/><span class='muted'>"
                     f"Mong đợi: {esc(expected_text(item.get('expected')))[:400]}</span></td>"
                     f"<td class='answer'>{esc(r['answer'])}</td><td>{verdict}</td></tr>")
    parts.append("</table>")
    return "".join(parts)


def write_reports(results, bank):
    """Write <results>.csv and <results>.pdf next to the JSONL. / Ghi <results>.csv và <results>.pdf cạnh tệp JSONL."""
    rows = [json.loads(line) for line in Path(results).read_text(encoding="utf-8").splitlines() if line.strip()]
    items = {q["id"]: q for q in bank["questions"]}
    csv_path, pdf_path = Path(results).with_suffix(".csv"), Path(results).with_suffix(".pdf")
    write_csv(rows, items, csv_path)
    write_pdf(build_html(rows, items, "Kết quả hỏi đáp bộ 1100 câu hỏi can-use"), pdf_path)
    print(f"CSV: {csv_path}\nPDF: {pdf_path}")
    return csv_path, pdf_path


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("results", type=Path)
    p.add_argument("--bank", type=Path, default=Path(__file__).resolve().parents[2] / "data/can_use_audit/questions.json")
    a = p.parse_args()
    write_reports(a.results, json.loads(a.bank.read_text(encoding="utf-8")))
