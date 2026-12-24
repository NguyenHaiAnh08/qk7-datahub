"""Ask the question bank against a library and score each answer.
Chạy bộ câu hỏi trên một thư viện và chấm từng câu trả lời.

Usage / Cách dùng:
  python tests/question_bank/run_bank.py --config <config.json> --out <results.jsonl> [--model qwen3.5/4b]
      [--ids Q001,Q002] [--kinds numeric,table] [--sample 3 --seed 1] [--fresh]
"""
import argparse
import contextlib
import io
import json
import random
import re
import sys
import time
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BANK = Path(__file__).with_name("questions.json")
NOT_FOUND = ("chua tim thay", "chua the sinh", "chua xac dinh")


def fold(text):
    """Lowercase, no diacritics, words only. / Chữ thường, bỏ dấu, chỉ giữ từ."""
    text = unicodedata.normalize("NFKD", str(text).casefold()).replace("đ", "d")
    text = "".join(c for c in text if not unicodedata.combining(c))
    return " ".join(re.findall(r"[^\W_]+", text))


def cited_documents(answer, documents):
    """Document keys named in the bibliography. / Khóa tài liệu có trong danh mục nguồn."""
    names = re.findall(r"^\[\d+\] (.+?) · phiên bản", answer, re.M)
    by_name = {name: key for key, name in documents.items()}
    return sorted({by_name.get(name, name) for name in names})


def refused_answer(text):
    """A refusal needs explicit wording / Phải có lời từ chối rõ ràng."""
    return bool(re.match(r"^(?:thua dong chi )?chua (?:tim thay|xac dinh)\b", fold(text)))


CLOCK = r"(?:[01]?\d|2[0-3])[h:][0-5]\d"
INTERVAL = re.compile(rf"\b({CLOCK})\s*(?:[-–—]|đến|tới)\s*({CLOCK})\b", re.I)


def missing(item, answer):
    """Compare clock ranges before folding punctuation. / So khoảng giờ trước khi bỏ dấu câu."""
    prose = unicodedata.normalize("NFC", answer.partition("Tài liệu đã dùng")[0])
    folded = fold(prose)
    ranges = {tuple(fold_time(t) for t in pair) for pair in INTERVAL.findall(prose)}
    absent = []
    for phrase in item.get("must", []):
        interval = INTERVAL.fullmatch(phrase) if item.get("kind") in ("table", "temporal") else None
        if interval:
            if tuple(fold_time(t) for t in interval.groups()) not in ranges:
                absent.append(phrase)
        elif fold(phrase) not in folded:
            absent.append(phrase)
    return absent


def fold_time(value):
    """Minutes since midnight. / Số phút tính từ đầu ngày."""
    return int(value[:-3]) * 60 + int(value[-2:])


def score(item, answer, documents):
    """Pass flags for one answer. / Cờ đạt cho một câu trả lời."""
    prose = answer.partition("Tài liệu đã dùng")[0]
    folded, cited = fold(prose), cited_documents(answer, documents)
    expected = set(item["docs"])
    if item["kind"] == "out_of_scope":
        refused = refused_answer(prose)
        return {"pass": refused and not cited and not re.search(r"\[\d+]", prose),
                "must": True, "docs": not cited, "cited": cited}
    must = not missing(item, answer)
    hits = expected & set(cited)
    docs = len(hits) >= min(2, len(expected)) if item["kind"] in ("multi_doc", "compare") and len(expected) > 1 else bool(hits)
    labelled = len(cited) < 2 or "Theo " in prose or not any(fold(x) in folded for x in NOT_FOUND)
    answered = bool(cited) and not any(fold(x) in folded[:80] for x in NOT_FOUND)
    if item["kind"] == "vague":
        return {"pass": answered, "must": True, "docs": answered, "labelled": labelled, "cited": cited}
    return {"pass": answered and must and docs, "must": must, "docs": docs, "labelled": labelled, "cited": cited}


def sample(items, count, seed=None):
    """At most count random questions per kind, in bank order. / Tối đa count câu ngẫu nhiên mỗi dạng, giữ thứ tự bộ câu hỏi."""
    rng, chosen = random.Random(seed), set()
    for kind in dict.fromkeys(q["kind"] for q in items):
        group = [q["id"] for q in items if q["kind"] == kind]
        chosen.update(rng.sample(group, min(count, len(group))))
    return [q for q in items if q["id"] in chosen]


def main():
    """Run the selected questions and print the per-kind summary. / Chạy các câu hỏi đã chọn và in tổng kết theo dạng."""
    p = argparse.ArgumentParser()
    p.add_argument("--config", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--model", default="auto")
    p.add_argument("--ids")
    p.add_argument("--kinds")
    p.add_argument("--sample", type=int, help="Random questions per kind / Số câu ngẫu nhiên mỗi dạng")
    p.add_argument("--seed", type=int)
    p.add_argument("--fresh", action="store_true", help="Delete the answer cache first / Xóa cache câu trả lời trước")
    a = p.parse_args()
    bank = json.loads(BANK.read_text(encoding="utf-8"))
    items = bank["questions"]
    if a.ids:
        items = [q for q in items if q["id"] in set(a.ids.split(","))]
    if a.kinds:
        items = [q for q in items if q["kind"] in set(a.kinds.split(","))]
    if a.sample:
        items = sample(items, a.sample, a.seed)
    if a.fresh:
        data = Path(json.loads(a.config.read_text(encoding="utf-8"))["data"])
        for cache in data.glob("rag_cache.sqlite3*"):
            cache.unlink()
    sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]
    import hoi
    from query_helpers import arguments

    done = {json.loads(line)["id"] for line in a.out.read_text(encoding="utf-8").splitlines()} if a.out.exists() else set()
    with a.out.open("a", encoding="utf-8") as out:
        for item in items:
            if item["id"] in done:
                continue
            sys.argv = ["hoi", "--config", str(a.config), "--acl", "noi-bo", "--user", "bank",
                        "--session", item["id"], "--model", a.model, "--", item["question"]]
            buffer, started = io.StringIO(), time.perf_counter()
            try:
                with contextlib.redirect_stdout(buffer):
                    hoi.execute(arguments())
                error = None
            except Exception as exc:  # Keep going; record the failure. / Chạy tiếp và ghi lỗi.
                error = f"{type(exc).__name__}: {exc}"
            seconds = round(time.perf_counter() - started, 1)
            answer = buffer.getvalue().strip().splitlines()
            answer = "\n".join(line for line in answer if not line.startswith(("{", "  [")))
            result = dict(id=item["id"], kind=item["kind"], seconds=seconds, error=error, answer=answer,
                          question=item["question"],
                          **score(item, answer, bank["documents"]))
            if error:
                result["pass"] = False
            out.write(json.dumps(result, ensure_ascii=False) + "\n")
            out.flush()
            print(f"{item['id']} {item['kind']:<13} {'PASS' if result['pass'] else 'FAIL'} {seconds:6.1f}s {result['cited']}", flush=True)
    summarize(a.out)


def summarize(path):
    """Pass rate and time per kind. / Tỷ lệ đạt và thời gian theo dạng."""
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    kinds = {}
    for row in rows:
        kinds.setdefault(row["kind"], []).append(row)
    print(f"{'dạng':<14}{'đạt':>8}{'giây TB':>9}")
    for kind, group in kinds.items():
        passed = sum(r["pass"] for r in group)
        print(f"{kind:<14}{passed:>4}/{len(group):<3}{sum(r['seconds'] for r in group) / len(group):>9.1f}")
    print(f"{'tổng':<14}{sum(r['pass'] for r in rows):>4}/{len(rows):<3}{sum(r['seconds'] for r in rows) / len(rows):>9.1f}")


if __name__ == "__main__":
    main()
