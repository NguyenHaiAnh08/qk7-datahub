"""Ask the 1100-question can-use bank end to end and score each answer; writes JSONL, CSV and PDF.
Chạy trọn bộ 1100 câu hỏi can-use qua luồng hỏi đáp và chấm từng câu; ghi JSONL, CSV và PDF.

Usage / Cách dùng:
  python tests/question_bank/run_can_use.py --config <config.json> --out <results.jsonl>
      [--bank data/can_use_audit/questions.json] [--groups table,numeric] [--ids CU0001] [--limit 50]
"""
import argparse
import contextlib
import io
import json
import sys
import time
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from run_bank import NOT_FOUND, ROOT, cited_documents, fold  # noqa: E402

BANK = ROOT / "data/can_use_audit/questions.json"


def plain(text):
    """Accent-kept, case-folded, single-spaced text. / Chữ giữ dấu, chữ thường, một khoảng trắng."""
    return " ".join(unicodedata.normalize("NFC", str(text)).casefold().split())


def expected_phrases(expected):
    """Phrases an answer must hold, from the bank's three answer shapes. / Các cụm câu trả lời phải có, từ ba dạng đáp án."""
    if isinstance(expected, dict):
        # Mixed questions: names, the count and the total minutes. / Câu hỗn hợp: tên, số lượng và tổng số phút.
        return [*expected.get("people", []), str(expected.get("count", "")), str(expected.get("minutes", ""))]
    phrases = []
    for value in expected:
        phrases += [str(v) for v in value] if isinstance(value, list) else [str(value)]
    return [p for p in phrases if p]


def score(item, answer, documents):
    """Pass flags for one answer. / Cờ đạt cho một câu trả lời."""
    prose = answer.partition("Tài liệu đã dùng")[0]
    cited = cited_documents(answer, documents)
    refused = not cited or any(fold(x) in fold(prose)[:120] for x in NOT_FOUND)
    expected = item["expected"]
    if expected in (["INSUFFICIENT"], ["DENY"]):
        # Absent facts and denied documents must not be answered. / Dữ kiện không có và tài liệu không được quyền phải không được trả lời.
        return dict(passed=refused, exact=refused, docs=not cited, missing=[], cited=cited)
    phrases = expected_phrases(expected)
    missing = [p for p in phrases if fold(p) not in fold(prose)]
    exact = all(plain(p) in plain(prose) for p in phrases)
    wanted = {e["doc"] for e in item.get("evidence", [])}
    docs = wanted <= set(cited) if wanted else bool(cited)
    return dict(passed=not refused and not missing and docs, exact=exact and not refused, docs=docs,
                missing=missing, cited=cited)


def ask(hoi, arguments, config, model, acl, session, question):
    """One question through hoi.execute; returns (answer, seconds, error). / Một câu hỏi qua hoi.execute."""
    sys.argv = ["hoi", "--config", str(config), *[x for a in acl for x in ("--acl", a)], "--user", "can_use",
                "--session", session, "--model", model, "--", question]
    buffer, started = io.StringIO(), time.perf_counter()
    try:
        with contextlib.redirect_stdout(buffer):
            hoi.execute(arguments())
        error = None
    except Exception as exc:  # Record and keep going. / Ghi lỗi và chạy tiếp.
        error = f"{type(exc).__name__}: {exc}"
    lines = buffer.getvalue().strip().splitlines()
    answer = "\n".join(line for line in lines if not line.startswith(("{", "  [")))
    return answer, round(time.perf_counter() - started, 1), error


def main():
    """Run the selected questions, resume from the JSONL, then write CSV and PDF. / Chạy, tiếp tục từ JSONL, rồi xuất CSV và PDF."""
    p = argparse.ArgumentParser()
    p.add_argument("--config", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--bank", type=Path, default=BANK)
    p.add_argument("--model", default="auto")
    p.add_argument("--groups")
    p.add_argument("--ids")
    p.add_argument("--limit", type=int)
    a = p.parse_args()
    bank = json.loads(a.bank.read_text(encoding="utf-8"))
    documents = {key: value["name"] for key, value in bank["documents"].items()}
    items = bank["questions"]
    if a.groups:
        items = [q for q in items if q["group"] in set(a.groups.split(","))]
    if a.ids:
        items = [q for q in items if q["id"] in set(a.ids.split(","))]
    items = items[:a.limit] if a.limit else items
    sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]
    import hoi
    from query_helpers import arguments

    done = {json.loads(line)["id"] for line in a.out.read_text(encoding="utf-8").splitlines()} if a.out.exists() else set()
    with a.out.open("a", encoding="utf-8") as out:
        for item in items:
            if item["id"] in done:
                continue
            acl = item.get("acl") or ["noi-bo"]
            # A follow-up first replays its earlier turn in the same session. / Câu nối tiếp hỏi lại lượt trước trong cùng phiên.
            for turn in item.get("history", []):
                ask(hoi, arguments, a.config, a.model, acl, item["id"], turn["question"])
            answer, seconds, error = ask(hoi, arguments, a.config, a.model, acl, item["id"], item["question"])
            row = dict(id=item["id"], group=item["group"], seconds=seconds, error=error, answer=answer,
                       **score(item, answer, documents))
            out.write(json.dumps(row, ensure_ascii=False) + "\n")
            out.flush()
            print(f"{item['id']} {item['group']:<13} {'PASS' if row['passed'] else 'FAIL'} {seconds:6.1f}s {row['cited']}",
                  flush=True)
    from can_use_report import write_reports
    write_reports(a.out, bank)


if __name__ == "__main__":
    main()
