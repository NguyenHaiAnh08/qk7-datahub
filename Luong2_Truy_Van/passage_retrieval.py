"""Rank and select whole passages, then hand back their sentences for citation. / Xếp hạng và chọn trọn passage, rồi trả các câu của chúng để trích dẫn."""
import json
import sqlite3
from collections import Counter

from ingestion_services.flow_metrics import report, stage

# CPU cross-encoder cost grows with text length: score at most 6 windows of ~600 characters.
# Chi phí cross-encoder trên CPU tăng theo độ dài: chấm tối đa 6 cửa sổ khoảng 600 ký tự.
RERANK_PASSAGES = 6
RERANK_CHARS = 600
# Skip BGE when sentence hits and passage vectors agree on the top passage. / Bỏ BGE khi câu trúng và vector passage cùng chọn passage đầu.
SKIP_ON_AGREEMENT = True


def _ids(values):
    return json.dumps([int(v) for v in values])


def core_passages(kho, chunk_ids):
    """Map each sentence to the passage that owns it. / Ánh xạ mỗi câu tới passage sở hữu nó."""
    from Luong2_Truy_Van.recent_documents import from_ram
    found = from_ram("core", chunk_ids)
    missing = [cid for cid in chunk_ids if cid not in found]
    if not missing:
        return found
    try:
        rows = kho.db.execute("SELECT chunk, passage FROM passage_members WHERE core=1 AND chunk IN "
                              "(SELECT value FROM json_each(?))", (_ids(missing),))
        return {**found, **dict(rows.fetchall())}
    except sqlite3.OperationalError:
        return {}  # Library created before passages. / Thư viện tạo trước khi có passage.


def passage_rows(kho, passage_ids, scope):
    """Passage text and member sentences, limited to authorized versions. / Chữ passage và các câu thành viên, chỉ trong phiên bản được phép."""
    from Luong2_Truy_Van.recent_documents import from_ram
    cached = from_ram("passages", passage_ids, scope)
    missing = [pid for pid in passage_ids if pid not in cached]
    rows = kho.db.execute("SELECT id, version, heading, text FROM passages WHERE id IN (SELECT value FROM json_each(?)) "
                          "AND version IN (SELECT value FROM json_each(?))", (_ids(missing), _ids(scope))) if missing else []
    found = {pid: dict(version=v, heading=h, text=t, members=[]) for pid, v, h, t in rows}
    for pid, cid in kho.db.execute("SELECT passage, chunk FROM passage_members WHERE passage IN "
                                   "(SELECT value FROM json_each(?)) ORDER BY passage, chunk", (_ids(found),)) if found else []:
        found[pid]["members"].append(cid)
    # Copies: callers may edit members. / Bản sao: nơi gọi có thể sửa members.
    found.update({pid: dict(row, members=list(row["members"])) for pid, row in cached.items()})
    return found


def dense_passages(kho, scope, vector, limit):
    """Search passage graphs of the versions in scope. / Tìm trên đồ thị passage của các phiên bản trong phạm vi."""
    from model_services.model_client import available, call
    from Luong2_Truy_Van.resident_indexes import search

    versions = [vid for vid, doc in scope.items() if json.loads(doc["metadata"]).get("embedding") == kho.revision]
    if not versions:
        return []
    try:
        hits, _ = (call("dense", [versions, vector.tolist(), limit, "passages.faiss"], timeout=10)
                   if available() else search(kho.root, versions, vector, limit, "passages.faiss"))
    except (OSError, RuntimeError, ValueError):
        return []
    return [int(pid) for _, pid in sorted(hits, reverse=True)]


def rerank_window(passage, hits):
    """Text around the sentence that matched, or the passage start. / Đoạn chữ quanh câu trúng, hoặc phần đầu passage."""
    text = passage["text"]
    at = next((text.find(raw[:80]) for raw in hits if raw and text.find(raw[:80]) >= 0), 0)
    start = max(0, min(at - RERANK_CHARS // 3, len(text) - RERANK_CHARS))
    window = text[start:start + RERANK_CHARS]
    heading = passage.get("heading")
    return (heading + "\n" + window) if heading and start else window


def select(kho, models, scope, query, found, vector, rerank, budget, limit=12):
    """Return (sentence rows in passage order, anchors, relevance) or None. / Trả (câu theo thứ tự passage, câu neo, điểm liên quan) hoặc None."""
    owner = core_passages(kho, [row["id"] for row in found])
    if not owner:
        return None
    # Fuse sentence hits and passage vectors by reciprocal rank. / Hợp nhất câu trúng và vector passage theo nghịch hạng.
    fused = Counter()
    lexical = list(dict.fromkeys(owner[r["id"]] for r in found if r["id"] in owner))
    for pos, pid in enumerate(lexical, 1):
        fused[pid] += 1 / (60 + pos)
    dense = []
    if vector is not None:
        with stage("HNSW · Tìm passage"):
            dense = dense_passages(kho, scope, vector, limit)
            for pos, pid in enumerate(dense, 1):
                fused[pid] += 1 / (60 + pos)
    candidates = passage_rows(kho, [pid for pid, _ in fused.most_common(limit * 2)], scope)
    order = [pid for pid, _ in fused.most_common() if pid in candidates][:limit]
    relevance = {}
    agreed = SKIP_ON_AGREEMENT and lexical[:1] == dense[:1] == order[:1] and bool(order)
    if agreed and rerank != 0:
        report("BGE", {"Kết quả": "Bỏ qua · câu trúng và vector passage cùng chọn passage đầu"})
    if order and rerank != 0 and not agreed and getattr(models, "reranking", True):
        pool = order[:RERANK_PASSAGES if rerank is None else min(RERANK_PASSAGES, max(rerank, 4))]
        hit_text = {}
        for r in found:
            if r["id"] in owner:
                hit_text.setdefault(owner[r["id"]], []).append(r["raw"])
        try:
            with stage("BGE · Xếp hạng passage"):
                scores = models.score([(query, rerank_window(candidates[pid], hit_text.get(pid, []))) for pid in pool])
            relevance = {pid: float(s) for pid, s in zip(pool, scores)}
            order = sorted(pool, key=relevance.get, reverse=True) + order[len(pool):]
        except (ImportError, ValueError, OSError, RuntimeError) as exc:
            report("BGE", {"Kết quả": "Giữ thứ hạng truy xuất", "Lỗi": type(exc).__name__})
    # Whole passages enter in rank order until the budget is spent. / Đưa trọn passage theo thứ hạng đến khi hết ngân sách.
    wanted, spent, chosen = [], 0, []
    for pid in order:
        members = [cid for cid in candidates[pid]["members"] if cid not in wanted]
        cost = max(1, len(candidates[pid]["text"].encode("utf-8")) // 3)
        if chosen and spent + cost > budget:
            continue
        wanted.extend(members)
        chosen.append(pid)
        spent += cost
    rows = kho.chunks(wanted, scope)
    selected = {cid: rows[cid] for cid in wanted if cid in rows}
    hits = {r["id"] for r in found}
    anchors = [selected[cid] for pid in chosen for cid in candidates[pid]["members"] if cid in hits and cid in selected]
    anchors = anchors or [selected[candidates[pid]["members"][0]] for pid in chosen[:1] if candidates[pid]["members"][0] in selected]
    report("Passage", {"Ứng viên": len(candidates), "Đã chọn": len(chosen), "Câu": len(selected)})
    scores = {cid: relevance.get(pid, 0) for pid in chosen for cid in candidates[pid]["members"]}
    return selected, anchors, scores
