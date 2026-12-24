"""Score application transcripts without calling a model / Chấm bản ghi ứng dụng không gọi model."""
import csv
import hashlib
import json
import math
import re
from pathlib import Path

from metrics import percentile

TESTS = Path(__file__).resolve().parents[1]
BANK = TESTS / "question_bank/questions.json"
TSV = TESTS / "rag_regression/questions.tsv"
SOURCE = re.compile(r"^\[(\d+)] (.+?) · phiên bản .+? · trang (\d+)", re.M)
REVIEWS = ("correct", "complete", "grounded", "own_words", "no_repeat", "citations_correct")


def digest(path):
    """Stream large files / Đọc lần lượt từng phần của tệp lớn."""
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def load_bank():
    """Reject ambiguous IDs before joining results / Chặn mã trùng trước khi ghép kết quả."""
    bank = json.loads(BANK.read_text(encoding="utf-8"))
    items = {q["id"]: q for q in bank["questions"]}
    if len(items) != len(bank["questions"]) or any(not q["question"].strip() for q in items.values()):
        raise ValueError("Duplicate ID or empty question")
    return bank["documents"], items


def audit(folder):
    """Check physical page bounds, not semantic correctness / Kiểm tra giới hạn trang, không chấm nghĩa."""
    import pymupdf

    docs, items = load_bank()
    files = {}
    for name in docs.values():
        path = folder / name
        with pymupdf.open(path) as pdf:
            files[name] = {"pages": len(pdf), "sha256": digest(path)}
    with TSV.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream, delimiter="\t"))
    if len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Duplicate TSV ID")
    for row in rows:
        if not (row["question"].strip() and row["expected"].strip()
                and 1 <= int(row["page"]) <= files[row["file"]]["pages"]):
            raise ValueError(row["id"])
    for q in items.values():
        # Multi-document pages are not paired in this format / Nhãn nhiều tài liệu chưa ghép cặp trang.
        bounds = [files[docs[key]]["pages"] for key in q["docs"]]
        if any(not 1 <= p <= max(bounds, default=0) for p in q["pages"]):
            raise ValueError(q["id"])
    return dict(files=files, bank_sha256=digest(BANK), tsv_sha256=digest(TSV),
                bank_count=len(items), tsv_count=len(rows),
                unpaired=[q["id"] for q in items.values() if len(q["docs"]) > 1])


def ratio(hits, total):
    """Rate with its counts; None when nothing was scored. / Tỷ lệ kèm số đếm; None khi không có mẫu nào được chấm."""
    return dict(hits=hits, total=total, rate=round(hits / total, 4) if total else None)


def latency(values):
    """Sample count with P50/P95; None when there are no samples. / Số mẫu kèm P50/P95; None khi chưa có mẫu."""
    return dict(n=len(values), p50=percentile(values, 50) if values else None,
                p95=percentile(values, 95) if values else None)


def measure(path):
    """Recompute proxies; human decisions remain separate / Tách chỉ số tự động khỏi đánh giá của người."""
    from run_bank import fold, refused_answer, score

    docs, items = load_bank()
    seen, rows, times, rss = set(), [], [], []
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        record = json.loads(line)
        key = record["id"]
        if key in seen or key not in items:
            raise ValueError(f"Unknown or duplicate bank ID: {key}")
        seen.add(key)
        q = items[key]
        if record.get("question", q["question"]) != q["question"]:
            raise ValueError(f"Question mismatch: {key}")
        seconds = record["seconds"]
        if type(seconds) not in (int, float) or not math.isfinite(seconds) or seconds < 0:
            raise ValueError(f"Invalid duration: {key}")
        times.append(seconds)
        if "peak_rss_mb" in record:
            value = record["peak_rss_mb"]
            if type(value) not in (float, int) or not math.isfinite(value) or value <= 0:
                raise ValueError(f"Invalid RSS: {key}")
            rss.append(value)
        answer = record["answer"]
        if not isinstance(answer, str):
            raise ValueError(f"Invalid answer: {key}")
        body, _, sources = answer.partition("Tài liệu đã dùng")
        # Exclude the echoed question and bibliography / Bỏ câu hỏi được nhắc lại và danh mục nguồn.
        if body.startswith("Về nội dung đồng chí hỏi") and "\n\n" in body:
            body = body.split("\n\n", 1)[1]
        failed = bool(record.get("error")) or not body.strip()
        refused = not failed and refused_answer(body)
        expected = q["kind"] != "out_of_scope"
        refs = SOURCE.findall(sources)
        markers = set(re.findall(r"\[(\d+)]", body))
        numbers = {n for n, _, _ in refs}
        linked = bool(markers) and markers == numbers and len(numbers) == len(refs)
        allowed = {docs[k] for k in q["docs"]}
        names = {name for _, name, _ in refs}
        page_ok = None
        if len(allowed) == 1 and q["pages"]:
            page_ok = not failed and not refused and linked and names == allowed and set(q["pages"]) <= {int(p) for _, _, p in refs}
        # A page match alone cannot certify a claim / Khớp trang chưa chứng minh nội dung đúng.
        folded = fold(body)
        phrases = [fold(s) in folded for s in q["must"]]
        check = score(q, body + "\nTài liệu đã dùng" + sources, docs)
        proxy = (not failed and not refused and linked and names == allowed
                 and page_ok is not False and check["pass"]) if expected else (
                     check["pass"] and refused and not markers and not sources.strip())
        review = record.get("review", {})
        if not isinstance(review, dict) or any(k not in REVIEWS or type(v) is not bool for k, v in review.items()):
            raise ValueError(f"Invalid review: {key}")
        if expected and refused and (review.get("correct") or review.get("complete")):
            raise ValueError(f"Refusal on an answerable item: {key}")
        if failed and any(review.values()):
            raise ValueError(f"Review contradicts failed run: {key}")
        rows.append(dict(id=key, expected=expected, failed=failed, refused=refused, proxy=proxy,
                         page_ok=page_ok, hits=sum(phrases) if not failed and not refused else 0,
                         required=len(phrases), review=review, seconds=seconds, kind=q["kind"]))
    if not rows:
        raise ValueError("Empty result file")
    positive = [r for r in rows if r["expected"]]
    negative = [r for r in rows if not r["expected"]]
    pages = [r["page_ok"] for r in rows if r["page_ok"] is not None]
    reviews = {}
    for field in REVIEWS:
        votes = [r["review"][field] for r in rows if field in r["review"]]
        reviews[field] = ratio(sum(votes), len(votes))
    return dict(bank_sha256=digest(BANK), results_sha256=digest(path),
                coverage=ratio(len(rows), len(items)), missing=sorted(set(items) - seen),
                errors=[r["id"] for r in rows if r["failed"]],
                proxy=ratio(sum(r["proxy"] for r in rows), len(rows)),
                keyword_coverage=ratio(sum(r["hits"] for r in positive), sum(r["required"] for r in positive)),
                cited_page_coverage=ratio(sum(pages), len(pages)),
                refusals_in_scope=ratio(sum(r["refused"] for r in positive), len(positive)),
                refusals_out_of_scope=ratio(sum(r["proxy"] for r in negative), len(negative)),
                reviewed=reviews, seconds=latency(times), peak_rss_mb=max(rss, default=None),
                rss_samples=len(rss), by_kind={k: latency([r["seconds"] for r in rows if r["kind"] == k])
                                               for k in sorted({r["kind"] for r in rows})},
                rows=rows)
