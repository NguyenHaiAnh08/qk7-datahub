"""How well the evidence confidence gate catches wrong critical fields. / Cổng tin cậy bắt được bao nhiêu trường quan trọng bị sai.

A chunk is "wrong" when it holds a number, date, time or document number that the hand-checked reference lacks.
Đoạn "sai" khi chứa số, ngày, giờ hoặc số hiệu mà bản chuẩn chép tay không có.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(Path(__file__).parent), str(ROOT / "Luong2_Truy_Van"), str(ROOT)]

from evidence_confidence import TRUSTED, assess_chunk  # noqa: E402
from metrics import critical_fields  # noqa: E402
from ocr_bench import connect, find_versions  # noqa: E402

KINDS = ("document_number", "date", "time", "number")


def reference_fields(reference, key):
    """Union of the critical fields of every reference page. / Hợp các trường quan trọng của mọi trang bản chuẩn."""
    pages = reference["ocr"][key]
    return {kind: set().union(*(set(critical_fields(p["text"])[kind]) for p in pages.values())) for kind in KINDS}


def measure(config, reference_path, key):
    """Detection of wrong chunks and false alarms on correct ones. / Tỉ lệ bắt đoạn sai và báo nhầm trên đoạn đúng."""
    reference = json.loads(Path(reference_path).read_text(encoding="utf-8"))
    truth = reference_fields(reference, key)
    db = connect(config)
    ready = [v for v in find_versions(db, key) if db.execute("SELECT status FROM versions WHERE id=?", (v,)).fetchone()[0] == "READY"]
    rows = [r for v in ready for r in db.execute("SELECT id,raw,evidence FROM chunks WHERE version=?", (v,))]
    wrong = flagged = hit = correct = false_alarm = 0
    for row in rows:
        fields = critical_fields(row["raw"])
        bad = any(token not in truth[kind] for kind in KINDS for token in fields[kind])
        flag = assess_chunk(row).level != TRUSTED
        wrong, flagged = wrong + bad, flagged + flag
        hit += bad and flag
        correct += not bad
        false_alarm += (not bad) and flag
    return {"chunks": len(rows), "wrong": wrong, "flagged": flagged,
            "detection": round(hit / wrong, 3) if wrong else None,
            "false_alarm": round(false_alarm / correct, 3) if correct else None}


if __name__ == "__main__":
    """Usage: confidence_bench.py CONFIG REFERENCE.json KEY. / Dùng: confidence_bench.py CONFIG REFERENCE.json KHÓA."""
    print(json.dumps(measure(*sys.argv[1:4]), ensure_ascii=False))
