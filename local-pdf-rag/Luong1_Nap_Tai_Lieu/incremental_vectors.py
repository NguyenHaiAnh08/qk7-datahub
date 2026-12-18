"""Reuse unchanged search vectors across versions with the same ACL and encoder. / Dùng lại vector tìm kiếm không đổi giữa phiên bản cùng ACL và encoder."""
import json


def prepare_revision(db, version, fingerprint, has_checkpoints):
    """Record this encoder and locate a compatible predecessor. / Ghi định danh encoder và tìm phiên bản trước tương thích."""
    if not fingerprint:
        return None
    vid = version["id"]
    previous = db.execute("SELECT fingerprint FROM embedding_runs WHERE version=?", (vid,)).fetchone()
    if previous and previous[0] != fingerprint:
        raise ValueError("EMBEDDING_FINGERPRINT_CHANGED")
    if not previous:
        if has_checkpoints:
            return None
        with db:
            db.execute("INSERT OR IGNORE INTO embedding_runs VALUES(?,?)", (vid, fingerprint))
    candidates = db.execute("""SELECT v.id, v.acl FROM versions v
                               JOIN embedding_runs e ON e.version=v.id
                               WHERE v.doc=? AND v.id<? AND v.status<>'DELETED' AND e.fingerprint=?
                               ORDER BY v.id DESC""", (version["doc"], vid, fingerprint))
    acl = set(json.loads(version["acl"]))
    return next((cid for cid, candidate in candidates if set(json.loads(candidate)) == acl), None)


def matching_vectors(db, predecessor, chunks):
    """Fetch vectors for the complete normalized inputs in the next batch. / Lấy vector của toàn bộ đầu vào chuẩn hóa trong lô tiếp theo."""
    if not predecessor:
        return {}
    inputs = list(dict.fromkeys(chunk[1] for chunk in chunks))
    matches = db.execute("""SELECT normalized, vec FROM chunks WHERE version=? AND vec IS NOT NULL
                            AND normalized IN (SELECT value FROM json_each(?))""",
                         (predecessor, json.dumps(inputs, ensure_ascii=False)))
    return dict(matches)


def encode_missing(chunks, reused, encode):
    """Embed unique misses and preserve the order expected by checkpointing. / Mã hóa phần thiếu duy nhất và giữ thứ tự checkpoint cần."""
    import numpy as np

    cached = {}
    for text, payload in reused.items():
        if len(payload) % 4 == 0:
            vector = np.frombuffer(payload, dtype="<f4")
            if vector.size and np.isfinite(vector).all() and abs(float(np.linalg.norm(vector)) - 1) < .001:
                cached[text] = vector
    unique = {chunk[1]: chunk for chunk in chunks if chunk[1] not in cached}
    if unique:
        vectors = encode(list(unique.values()))
        cached.update(zip(unique, vectors, strict=True))
    if len({vector.size for vector in cached.values()}) != 1:
        return encode(chunks)
    return np.asarray([cached[chunk[1]] for chunk in chunks], dtype="<f4")
