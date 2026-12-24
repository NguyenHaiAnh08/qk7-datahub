"""Worker-side facts for the per-turn metrics, taken from hooks the answer path already calls.
Dữ kiện phía worker cho số đo mỗi lượt, lấy từ các điểm móc mà luồng trả lời vốn đã gọi.

Always installed, whatever Dev mode says: only the metrics panel depends on Dev mode. Nothing here changes
what the answer path computes; each hook reports, then calls what it replaced.
Luôn được gắn, bất kể Dev mode: chỉ bảng thông số mới phụ thuộc Dev mode. Không gì ở đây đổi kết quả của luồng
trả lời; mỗi điểm móc báo số liệu rồi gọi đúng hàm cũ.
"""
from ingestion_services import flow_metrics


def install(emit):
    """Report cache use, retrieval time and source counts as `turn` events. / Báo bộ nhớ đệm, thời gian truy xuất và số nguồn bằng sự kiện `turn`."""
    import session_context
    from storage import rag_cache

    detail = flow_metrics.reporter

    def report(label, values):
        """Pick the answer-cache verdict and prompt source count out of existing reports. / Lấy kết quả bộ nhớ đệm và số nguồn đưa vào prompt từ báo cáo có sẵn."""
        if label == "Cache RAG" and values.get("Tầng") == "L1/L5":
            emit("turn", what="cache", state="hit" if values.get("Kết quả") == "Trúng" else "miss")
        elif label == "Tổng hợp bằng chứng" and isinstance(values.get("Đoạn đưa vào prompt"), int):
            # Chunk ids in prompt order, kept for wrong-answer reports. / ID đoạn theo thứ tự prompt, giữ cho báo cáo sai.
            ids = [int(cid) for cid in values.get("ID đoạn") or () if str(cid).isdigit()]
            emit("turn", what="sources", found=values["Đoạn đưa vào prompt"], ids=ids)
        if detail:
            detail(label, values)

    flow_metrics.reporter = report
    timed = flow_metrics.retrieval_reporter

    def retrieved(question, started, finished):
        """Retrieval time of this turn. / Thời gian truy xuất của lượt này."""
        emit("turn", what="retrieval", seconds=max(0.0, finished - started))
        if timed:
            timed(question, started, finished)

    flow_metrics.retrieval_reporter = retrieved
    lookup = rag_cache.Cache.get

    def get(self, layer, id_):
        """An answer lookup without a cache database means the cache is off. / Tra câu trả lời khi không có CSDL đệm nghĩa là bộ nhớ đệm tắt."""
        if layer == 1 and self.path is None:
            emit("turn", what="cache", state="off")
        return lookup(self, layer, id_)

    rag_cache.Cache.get = get
    save = session_context.save_turn

    def save_turn(history, owner, question, answer, ids, publication_rows):
        """Passages the published answer cites, counted where the turn is saved. / Số đoạn câu trả lời đã dẫn, đếm lúc lưu lượt."""
        emit("turn", what="sources", used=len(ids or ()))
        return save(history, owner, question, answer, ids, publication_rows)

    session_context.save_turn = save_turn
