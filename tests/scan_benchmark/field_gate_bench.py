"""Field-level check of the confidence gate: each number or name is judged at its own place, not per chunk.
Đo cổng tin cậy ở mức trường: từng con số, từng tên được xét tại đúng vị trí, không tính theo đoạn.

  python tests/scan_benchmark/field_gate_bench.py CONFIG scan.reference.json [...]
  python tests/scan_benchmark/field_gate_bench.py before_review.json scan.reference.json

A config is judged on its READY chunks. before_review.json (from ingest_bench) is judged on what the machine kept before
anybody answered a card: a field shown to a person on a card counts as caught.
Với config, đo trên các đoạn READY. Với before_review.json (từ ingest_bench), đo trên bản máy giữ trước khi có ai trả lời
thẻ: trường được đưa cho người xem trên thẻ tính là bắt được.

wrong: the page prints something else there. caught: the gate names the field, or doubts the whole passage.
wrong: trang in khác ở chỗ đó. caught: cổng nêu đúng trường, hoặc nghi cả đoạn.
"""
import json
import sys
from contextlib import closing
from pathlib import Path
from time import perf_counter

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(Path(__file__).parent), str(ROOT / "Luong2_Truy_Van"), str(ROOT)]

import evidence_confidence as gate  # noqa: E402
import source_recheck as rc  # noqa: E402
from Luong1_Nap_Tai_Lieu.source_layout.reading_quality import NAME  # noqa: E402
from metrics import percentile  # noqa: E402
from ocr_bench import connect  # noqa: E402
from reference_align import locate  # noqa: E402


def fields_of(row, pages):
    """(word, printed word or None, read by OCR and unapproved) for each number or name. / (từ, từ in thật hoặc None) của từng số, tên."""
    raw = row["raw"] or ""
    for ref in gate.ocr_refs(json.loads(row["evidence"] or "{}")):
        piece = raw[ref["start"]:ref["end"]] if "start" in ref else raw
        words = rc._words(piece)
        names = {part for m in NAME.findall(piece) for part in m.split()}
        printed = locate(piece, pages.get(ref.get("page"), ""))
        place = rc._counterparts(words, rc._words(printed)) if printed else [None] * len(words)
        for word, truth in zip(words, place):
            if any(c.isdigit() for c in word) or word.strip(".,;:()") in names:
                yield word, truth


def before_review(path, reference):
    """Counts over the machine's own reading of one scan. / Số đếm trên bản máy tự đọc của một bản quét."""
    from Luong1_Nap_Tai_Lieu.source_layout.field_evidence import field_doubts
    truth = {int(k): v["text"] for k, v in next(iter(json.loads(Path(reference).read_text(encoding="utf-8"))["ocr"].values())).items()}
    out, missed = dict(fields=0, wrong=0, on_card=0, gate=0, correct=0, correct_on_card=0, false_alarm=0, unplaced=0), []
    for page, regions in json.loads(Path(path).read_text(encoding="utf-8")).items():
        for region in regions:
            text = region.get("text") or ""
            if str(region.get("engine") or "") in gate.TRUSTED_ENGINES or not text.strip():
                continue
            cells = region.get("cells") or []
            for piece, owner in [(c.get("text") or "", c) for c in cells] or [(text, region)]:
                checked, doubts = field_doubts(owner)
                ref = dict(engine=region.get("engine"), page=int(page), score=owner.get("score", region.get("score")), checked=checked, doubts=doubts)
                row = dict(raw=piece, page=int(page), evidence=json.dumps(dict(source_refs=[ref])))
                verdict = gate.assess_chunk(row)
                for word, printed in fields_of(row, truth):
                    glyphs, card = rc._glyphs(word), bool(region.get("pending"))
                    flagged = raised(verdict, glyphs)
                    out["fields"] += 1
                    if printed is None:
                        out["unplaced"] += 1
                    elif glyphs == printed:
                        out["correct"] += 1
                        out["correct_on_card"] += card
                        out["false_alarm"] += flagged and not card
                    else:
                        out["wrong"] += 1
                        out["on_card"] += card
                        out["gate"] += flagged and not card
                        if not card and not flagged:
                            missed.append((page, word, printed))
    rate = lambda a, b: round(a / b, 3) if b else None
    return dict(out, detection=rate(out["on_card"] + out["gate"], out["wrong"]), false_alarm_rate=rate(out["false_alarm"], out["correct"]),
                card_share_of_correct=rate(out["correct_on_card"], out["correct"]), missed=missed[:25])


def raised(verdict, glyphs):
    """True when the verdict doubts this word or the whole passage. / Đúng khi kết luận nghi từ này hoặc cả đoạn."""
    named = {rc._glyphs(f) for f in verdict.fields}
    return verdict.level != gate.TRUSTED and (not named or any(n == glyphs or n in glyphs.replace("/", " ").replace("-", " ").split() for n in named))


def measure(config, references):
    """Counts over every READY chunk of the store. / Số đếm trên mọi đoạn READY của kho."""
    truth = {sha: {int(k): v["text"] for k, v in pages.items()} for path in references
             for sha, pages in json.loads(Path(path).read_text(encoding="utf-8"))["ocr"].items()}
    out, missed, alarms, times = dict(fields=0, wrong=0, caught=0, correct=0, false_alarm=0, unplaced=0), [], [], []
    with closing(connect(config)) as db:
        rows = db.execute("SELECT c.id,c.raw,c.evidence,c.page,v.sha FROM chunks c JOIN versions v ON v.id=c.version WHERE v.status='READY'").fetchall()
        for row in rows:
            started = perf_counter()
            verdict = gate.assess_chunk(row)
            times.append((perf_counter() - started) * 1000)
            for word, printed in fields_of(row, truth.get(row["sha"], {})):
                glyphs = rc._glyphs(word)
                flagged = raised(verdict, glyphs)
                out["fields"] += 1
                if printed is None:
                    out["unplaced"] += 1
                elif glyphs == printed:
                    out["correct"] += 1
                    out["false_alarm"] += flagged
                    if flagged:
                        alarms.append((word, verdict.reason))
                else:
                    out["wrong"] += 1
                    out["caught"] += flagged
                    if not flagged:
                        missed.append((word, printed))
    out.update(chunks=len(rows), detection=round(out["caught"] / out["wrong"], 3) if out["wrong"] else None,
               false_alarm_rate=round(out["false_alarm"] / out["correct"], 3) if out["correct"] else None,
               gate_p95_ms=round(percentile(times, 95), 3), missed=missed[:25], alarms=alarms[:15])
    return out


if __name__ == "__main__":
    stored = isinstance(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")).get("data"), str)
    print(json.dumps(measure(sys.argv[1], sys.argv[2:]) if stored else before_review(sys.argv[1], sys.argv[2]), ensure_ascii=False, indent=1))
