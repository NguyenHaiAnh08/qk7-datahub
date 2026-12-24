"""Collect a reported turn's measurements and retrieved sources on this machine.
Thu thập số đo và nguồn truy xuất của lượt bị báo sai, ngay tại máy."""
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

# Fields of the per-turn measurement contract (section A); others are dropped.
# Các trường theo hợp đồng số đo mỗi lượt (mục A); trường khác bị bỏ.
METRIC_FIELDS = ("schema", "outcome", "total_s", "first_char_s", "retrieval_s", "prompt_s", "generation_s", "verify_s",
                 "prompt_tokens", "output_tokens", "prompt_tps", "output_tps", "sources_found", "sources_used",
                 "cache", "model", "tier")
EXCERPT_LIMIT = 600   # Characters kept from each retrieved passage. / Số ký tự giữ từ mỗi đoạn truy xuất.
SOURCE_LIMIT = 40     # Passages kept per report. / Số đoạn giữ cho mỗi báo cáo.


def turn_metrics(job):
    """The job's turn_metrics restricted to the contract, or None when absent. / turn_metrics của tác vụ theo hợp đồng, None khi thiếu."""
    metrics = job.get("turn_metrics")
    if not isinstance(metrics, dict):
        return None
    return {field: metrics.get(field) for field in METRIC_FIELDS}


def _ro(path):
    return closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5))


def _cited(history, question, answer):
    """Chunk ids the saved answer cites, or None when the turn is not found. / ID đoạn câu trả lời đã lưu trích dẫn, None khi không thấy lượt."""
    if not history.is_file():
        return None
    # The worker saves the exact printed answer; match it, preferring the same question and the newest turn.
    # Worker lưu đúng câu trả lời đã in; khớp theo câu trả lời, ưu tiên cùng câu hỏi và lượt mới nhất.
    with _ro(history) as db:
        row = db.execute("SELECT sources FROM turns WHERE answer=? ORDER BY question=? DESC, rowid DESC LIMIT 1",
                         (answer.strip(), question)).fetchone()
    return None if row is None else [int(cid) for cid in json.loads(row[0] or "[]")]


def retrieved_sources(data_root, question, answer, retrieved=None):
    """Passages given to the model (`retrieved`, prompt order), else those the answer cites; None when unknown.
    Each carries `cited`: whether the final answer cites it (None when the saved turn is not found).
    Các đoạn đã đưa cho model (`retrieved`, theo thứ tự prompt), không có thì các đoạn câu trả lời dẫn; None khi không biết.
    Mỗi đoạn có `cited`: câu trả lời cuối có dẫn đoạn đó không (None khi không thấy lượt đã lưu)."""
    history = Path(os.getenv("RAG_FLOW_HISTORY", data_root / "phien.sqlite3"))
    index = data_root / "index.sqlite3"
    try:
        cited = _cited(history, question, answer)
        ids = [int(cid) for cid in retrieved] if isinstance(retrieved, list) else cited
        if ids is None or not index.is_file():
            return None
        # A "not found" answer cites nothing yet still saw passages: those are what the report needs.
        # Câu "chưa tìm thấy" không dẫn gì nhưng vẫn đã xem các đoạn: chính chúng là thứ báo cáo cần.
        ids = list(dict.fromkeys(ids))[:SOURCE_LIMIT]
        if not ids:
            return []
        with _ro(index) as db:
            marks = ",".join("?" * len(ids))
            found = {cid: (version, page, raw, name) for cid, version, page, raw, name in db.execute(
                f"SELECT c.id, c.version, c.page, c.raw, v.name FROM chunks c LEFT JOIN versions v ON v.id=c.version "
                f"WHERE c.id IN ({marks})", ids)}
    except (sqlite3.Error, ValueError, TypeError):
        return None
    # Keep retrieval order; only the file's base name, never its folder. / Giữ thứ tự truy xuất; chỉ tên tệp, không thư mục.
    return [{"rank": rank, "chunk": cid, "version": found[cid][0], "page": found[cid][1],
             "name": Path(str(found[cid][3] or "")).name or None, "excerpt": (found[cid][2] or "")[:EXCERPT_LIMIT],
             "cited": None if cited is None else cid in cited}
            for rank, cid in enumerate(ids, 1) if cid in found]
