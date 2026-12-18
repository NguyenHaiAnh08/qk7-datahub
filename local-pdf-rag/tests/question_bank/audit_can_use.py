"""Check source, storage and ranked evidence / Đối chiếu nguồn, dữ liệu lưu và truy xuất."""
import csv
import json
import sys
import sqlite3
import unicodedata
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from types import SimpleNamespace

from can_use_bank import ROOT, OUT, sources, build

sys.path.insert(0, str(ROOT))
from Luong2_Truy_Van.kho import Kho


def norm(text):
    """Preserve accents, case, signs and digits / Giữ dấu, hoa thường, ký hiệu và số."""
    return " ".join(unicodedata.normalize("NFC", text).split())


def diff(source, saved):
    """Word-level edits between the PDF text and the stored text. / Các chỗ khác theo từ giữa chữ PDF và chữ đã lưu."""
    left, right = norm(source).split(), norm(saved).split()
    matcher = SequenceMatcher(None, left, right, autojunk=False)
    edits = [dict(at=i, pdf=" ".join(left[i:j]), db=" ".join(right[k:l]))
             for op, i, j, k, l in matcher.get_opcodes() if op != "equal"]
    return dict(exact=not edits, edits=edits, matched=sum(x.size for x in matcher.get_matching_blocks()),
                total=len(left), stored=len(right))


def missing(refs, indexed):
    """Never pool unrelated pages or bridge missing chunks / Không ghép nhầm trang hay nối qua đoạn thiếu."""
    errors = []
    for ref in refs:
        key = ref["doc"], ref["page"]
        for part in ref["required"]:
            if not any(norm(part) in block for block in indexed.get(key, [])):
                errors.append(dict(doc=key[0], page=key[1], text=part))
    return errors


def split_pages(r):
    """Split only at physical boundaries / Tách theo vị trí đổi trang trong đoạn."""
    refs = json.loads(r["evidence"] or "{}").get("source_refs", [])
    page, offset = r["page"], 0
    for ref in refs:
        if ref["page"] != page:
            end = ref["start"]
            if not offset <= end <= len(r["raw"]):
                raise ValueError(f'Invalid source offset {r["id"]}')
            yield page, norm(r["raw"][offset:end])
            page, offset = ref["page"], end
    yield page, norm(r["raw"][offset:])


def blocks(rows, keys, positions):
    """Group indexed rows into contiguous blocks per page. / Gom các đoạn đã lập chỉ mục thành khối liền nhau theo trang."""
    result = defaultdict(list)
    last = None
    for r in sorted(rows, key=lambda x: x["id"]):
        pos = positions[r["id"]]
        for page, text in split_pages(r):
            key = keys[r["version"]], page
            if last == (key, pos-1):
                result[key][-1] += " " + text
            else:
                result[key].append(text)
            last = key, pos
    return result


def audit(db, docs, pages, items):
    """Reuse the real ACL filter and FTS ranker / Dùng bộ lọc quyền và xếp hạng thật."""
    kho = Kho.__new__(Kho)
    kho.db = db
    kho.field_search = bool(db.execute("SELECT 1 FROM sqlite_master WHERE name='search_fields'").fetchone())
    kho.args = SimpleNamespace(acl=["noi-bo"], doc=None, date=None, number=None)
    scope = kho.scope()
    keys = {v: k for v, r in scope.items() for k, doc in docs.items() if r["sha"] == doc["sha256"]}
    if len(keys) != len(set(keys.values())):
        raise ValueError("Nhiều phiên bản active trùng SHA")
    versions = {k: v for v, k in keys.items()}
    states = {k: [dict(r) for r in db.execute("SELECT id,status FROM versions WHERE sha=?", (d["sha256"],))]
              for k, d in docs.items()}
    kho.args.acl = ["test-no-grant"]
    denied = kho.scope()
    kho.args.acl = ["noi-bo"]
    rows = list(db.execute("SELECT id,version,page,raw,evidence FROM chunks WHERE version IN "
                           "(SELECT value FROM json_each(?)) ORDER BY id", (json.dumps(list(keys)),)))
    positions = {r["id"]: i for i, r in enumerate(rows)}
    stored = blocks(rows, keys, positions)
    checks = []
    for (k, p), text in pages.items():
        check = dict(doc=k, page=p)
        if k not in versions:
            check["status"] = "BLOCKED"
        elif k in ("KH", "QD", "CT"):
            check["status"] = "NEEDS_VISUAL_CHECK"
        else:
            line = db.execute("SELECT regions FROM page_reads WHERE version=? AND page=?", (versions[k], p)).fetchone()
            read = " ".join(r.get("text", "") for r in json.loads(line[0])) if line else ""
            check.update(status="CHECKED", regions=diff(text, read), chunks=diff(text, " ".join(stored[k, p])))
        checks.append(check)
    results = []
    for item in items:
        refs = item["evidence"]
        result = dict(id=item["id"], group=item["group"])
        results.append(result)
        needed = {r["doc"] for r in refs} | {item[x] for x in ("scope", "target") if x in item}
        if needed - versions.keys():
            result.update(status="BLOCKED", unavailable=sorted(needed - versions.keys()))
            continue
        if item["expected"] == ["DENY"]:
            result.update(status="ACL_FAIL" if versions[item["target"]] in denied else "ACL_FILTERED")
            continue
        if not refs:
            result.update(status="NEEDS_REFUSAL_TEST")
            continue
        gaps = missing(refs, stored)
        if gaps:
            result.update(status="STORAGE_GAP", missing=gaps)
            continue
        q = item["question"]
        if "history" in item:
            q = item["history"][0]["question"] + " " + q
        hits = kho.lexical(q, scope, limit=32)
        selected = [r for r in hits if r["version"] in keys]
        gaps = missing(refs, blocks(selected, keys, positions))
        result.update(status="FTS_GAP" if gaps else "FTS_COMPLETE", missing=gaps,
                      ranked_ids=[r["id"] for r in hits])
    return dict(versions=versions, states=states, pages=checks, results=results,
                counts=dict(Counter(r["status"] for r in results)))


def main():
    """Build the bank and write the audit report. / Dựng ngân hàng câu hỏi và ghi báo cáo kiểm tra."""
    docs, pages = sources()
    items = build(pages)
    assert len({x["question"] for x in items}) == len(items) == 1100
    assert list(Counter(x["group"] for x in items).values()) == [100]*11
    OUT.mkdir(parents=True, exist_ok=True)
    path = ROOT / "data/index.sqlite3"
    db = sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    try:
        db.execute("BEGIN")
        report = audit(db, docs, pages, items)
    finally:
        db.close()
    for name, data in [("questions", dict(documents=docs, questions=items)), ("audit", report)]:
        (OUT / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf8")
    # Review missing evidence without opening the database / Rà đoạn thiếu mà không mở kho.
    with (OUT / "retrieval_gaps.csv").open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.writer(stream)
        writer.writerow(["Mã", "Nhóm", "Lượt trước", "Câu hỏi", "Bằng chứng còn thiếu trong top 32"])
        for item, result in zip(items, report["results"], strict=True):
            if result["status"] == "FTS_GAP":
                gaps = [f'{docs[g["doc"]]["name"]} · trang {g["page"]} · {g["text"]}' for g in result["missing"]]
                writer.writerow([item["id"], item["group"], item.get("history", [{}])[0].get("question", ""),
                                 item["question"], "\n".join(gaps)])
    print(report["counts"])
    for stage in ("regions", "chunks"):
        rows = [p[stage] for p in report["pages"] if stage in p]
        print(stage, len(rows), sum(r["exact"] for r in rows), sum(r["matched"] for r in rows),
              sum(r["total"] for r in rows), sum(r["stored"] for r in rows))


if __name__ == "__main__":
    main()
