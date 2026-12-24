"""Scan benchmark entry point / Điểm chạy bộ đo tài liệu quét.

  python tests/scan_benchmark/run.py ocr       --config CFG --reference REF.json
  python tests/scan_benchmark/run.py retrieval --config CFG --reference REF.json [--all-versions] [--samples 200]
  python tests/scan_benchmark/run.py all       --config CFG --reference REF.json --answers QA.jsonl --pdf-dir PDFS --out result.json
  python tests/scan_benchmark/run.py audit     --pdf-dir PDFS
  python tests/scan_benchmark/run.py answers   --answers QA.jsonl

CFG is a Luồng 1 config.json whose data folder holds the ingested documents; nothing is written there.
CFG là config.json của Luồng 1, thư mục dữ liệu chứa tài liệu đã nạp; bộ đo không ghi gì vào đó.
"""
import argparse
from contextlib import closing
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
for path in (HERE, ROOT, ROOT / "Luong2_Truy_Van", ROOT / "Luong1_Nap_Tai_Lieu", ROOT / "tests/question_bank"):
    sys.path.insert(0, str(path))

import answer_bench  # noqa: E402
import ocr_bench  # noqa: E402
import retrieval_bench  # noqa: E402


def commit():
    """Short commit id plus a dirty flag, so a result can be tied to the code that made it. / Mã commit ngắn kèm cờ sửa dở, để gắn kết quả với mã đã tạo ra nó."""
    try:
        head = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True).strip()
        dirty = bool(subprocess.check_output(["git", "status", "--porcelain", "--", "*.py"], cwd=ROOT, text=True).strip())
        return head + ("+dirty" if dirty else "")
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def check_coverage(db, results, references):
    """Do not certify partial reads / Không nghiệm thu khi chưa đọc đủ trang chuẩn."""
    for key, versions in results.items():
        if "error" in versions:
            continue
        expected = {int(page) for page in references[key]}
        for doc in versions.values():
            if "error" in doc:
                continue
            source = doc["text_source"]
            if source not in ("page_reads", "extraction_pages", "page_reads+extraction_pages", "chunks"):
                raise ValueError("Unknown OCR source")
            # Empty text can be a real OCR failure. Check stored page IDs, not word counts.
            # Trang đã đọc có thể không nhận được chữ. Đối chiếu mã trang đã lưu.
            present = {r[0] for table in source.split("+") for r in db.execute(
                f"SELECT DISTINCT page FROM {table} WHERE version=?", (doc["version"],))}
            # A later database write cannot repair an earlier measurement.
            # Trang lưu sau khi đo không thể bù cho trang thiếu trong kết quả cũ.
            present.difference_update(doc.get("missing_pages", []))
            missing = sorted(expected - present)
            doc["page_coverage"] = dict(expected=len(expected), found=len(expected & present),
                                        missing=missing, complete=bool(expected) and not missing)
            if missing or not expected:
                doc["error"] = "INCOMPLETE_PAGE_COVERAGE"


def summary(result):
    """Short human-readable lines. / Vài dòng tóm tắt dễ đọc."""
    lines = []
    for key, found in result.get("ocr", {}).items():
        for label, doc in ([(None, found)] if "error" in found else found.items()):
            if "error" in doc:
                coverage = doc.get("page_coverage")
                detail = (f" {coverage['found']}/{coverage['expected']} trang, thiếu {coverage['missing']}"
                          if coverage else "")
                lines.append(f"OCR {key[:12]} {label or ''}: {doc['error']}{detail}")
                continue
            fields = ", ".join(f"{k} {v['found']}/{v['total']}" for k, v in doc["fields"].items() if v["total"])
            lines.append(f"OCR {key[:8]} v{doc['version']} [{doc['status']}, nguồn {doc['text_source']}] CER {doc['cer']:.3f} "
                         f"WER {doc['wer']:.3f} thẻ chờ người {doc['review_cards']} ({doc['review_cards_per_page']}/trang) | {fields}")
    retrieval = result.get("retrieval", {})
    for name, m in (retrieval.get("labelled") or {}).items() if isinstance(retrieval.get("labelled"), dict) else []:
        lines.append(f"Truy xuất có nhãn [{name}] R@3 {m['recall@3']} R@8 {m['recall@8']} R@20 {m['recall@20']} MRR {m['mrr']} P95 {m['p95_ms']} ms")
    for rate, channels in retrieval.get("noisy_self_retrieval", {}).items():
        for name, m in channels.items():
            lines.append(f"Nhiễu {rate} [{name}] R@3 {m['recall@3']} R@8 {m['recall@8']} R@20 {m['recall@20']} MRR {m['mrr']} P95 {m['p95_ms']} ms")
    if "audit" in result:
        audit = result["audit"]
        lines.append(f"PDF {len(audit['files'])}, JSON {audit['bank_count']}, TSV {audit['tsv_count']}")
    if result.get("answers"):
        answers = result["answers"]
        lines.append(f"QA {answers['coverage']} | proxy {answers['proxy']} | seconds {answers['seconds']}")
    elif "answers" in result:
        lines.append("QA NOT_MEASURED: missing --answers")
    return "\n".join(lines)


def main():
    """Run the chosen measurements, print a summary and optionally save JSON. / Chạy phép đo đã chọn, in tóm tắt và tùy chọn lưu JSON."""
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("command", choices=["ocr", "retrieval", "all", "answers", "audit"])
    p.add_argument("--config", type=Path)
    p.add_argument("--answers", type=Path)
    p.add_argument("--pdf-dir", type=Path)
    p.add_argument("--reference", type=Path)
    p.add_argument("--all-versions", action="store_true", help="Noisy self-retrieval over every version / Truy xuất nhiễu trên mọi phiên bản")
    p.add_argument("--rates", type=float, nargs="+", default=[0.0, 0.3, 0.6])
    p.add_argument("--samples", type=int, default=200)
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--note", default="", help="How the store was built / Cách dựng kho")
    p.add_argument("--out", type=Path)
    a = p.parse_args()
    if a.command in ("ocr", "retrieval", "all") and not (a.config and a.reference):
        p.error("--config and --reference required for store metrics")
    if a.command == "answers" and not a.answers:
        p.error("--answers required")
    if a.command == "audit" and not a.pdf_dir:
        p.error("--pdf-dir required")
    result = dict(meta=dict(date=str(date.today()), commit=commit(), seed=a.seed,
                            reference=a.reference.name if a.reference else None, note=a.note))
    if a.reference:
        result["meta"]["reference_sha256"] = answer_bench.digest(a.reference)
    if a.pdf_dir:
        result["audit"] = answer_bench.audit(a.pdf_dir)
    if a.answers:
        result["answers"] = answer_bench.measure(a.answers)
    elif a.command == "all":
        result["answers"] = None
    if a.command in ("ocr", "all"):
        result["ocr"] = ocr_bench.run(a.config, a.reference)
        with closing(ocr_bench.connect(a.config)) as db:
            check_coverage(db, result["ocr"], json.loads(a.reference.read_text(encoding="utf-8"))["ocr"])
    if a.command in ("retrieval", "all"):
        scope = None
        if a.all_versions:
            scope = {vid for vid, row in ocr_bench.versions(ocr_bench.connect(a.config)).items() if row["status"] in ("READY", "NEEDS_REVIEW")}
        result["retrieval"] = retrieval_bench.run(a.config, a.reference, a.rates, a.samples, a.seed, scope)
    print(summary(result))
    if a.out:
        a.out.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
