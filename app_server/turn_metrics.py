"""`turn_metrics` of a question turn: one record per turn, written when the turn ends, cancelled and failed included.
`turn_metrics` của một lượt hỏi: mỗi lượt một bản ghi, ghi khi lượt kết thúc, kể cả lượt hủy và lượt lỗi.

Contract (v4.1.0, mục A): a value that was not measured is null, never 0. Model calls of a turn are summed and
speeds come from the sums; a call cut off before llama-server sent its timings leaves the token figures null.
Hợp đồng (v4.1.0, mục A): giá trị không đo được là null, không ghi 0. Các lần gọi model trong lượt được cộng
dồn và tốc độ tính từ tổng; lần gọi bị cắt trước khi llama-server gửi timings thì số token là null.

Measuring reads the worker's events and never changes them, the answer text or its order.
Việc đo chỉ đọc sự kiện của worker, không đổi sự kiện, nội dung câu trả lời hay thứ tự hiển thị.
"""
import os
import re
import time

SCHEMA = 1
# Stages that check the answer against its sources. / Các công đoạn đối chiếu câu trả lời với nguồn.
VERIFY = frozenset({"Đối chiếu trích dẫn", "Đối chiếu trích dẫn đầu ra", "Xem trước ý đã kiểm chứng",
                    "Xét nghĩa câu diễn đạt lại", "Viết lại câu bị loại", "Kiểm người và đối tượng theo nguồn",
                    "Xem lại câu báo thiếu", "Rà soát độ tin cậy nguồn"})
# The opening that addresses the reader and restates the question is not content (answer_address.py).
# Câu mở đầu xưng hô và nhắc lại câu hỏi không phải nội dung (answer_address.py).
OPENING = re.compile(r"^\s*(?:thưa\s+đồng\s+chí\s*,|[^\n]*\bđồng\s+chí\b[^\n]*[:.…]\s*\n\s*\n)", re.I)
MODEL_KEYS = ("prompt_s", "generation_s", "prompt_tokens", "output_tokens", "prompt_tps", "output_tps")
CAUGHT = (KeyError, TypeError, ValueError, AttributeError)


def content(text):
    """Answer text without its opening. / Nội dung câu trả lời đã bỏ câu mở đầu."""
    return OPENING.sub("", text or "", count=1).strip()


def _state(job):
    """Measurement state of a question job. / Trạng thái đo của tác vụ hỏi."""
    return job.setdefault("_turn", dict(first=None, retrieval=[], calls=0, timings=[], untimed=0, model=None,
                                         verify_open={}, verify=[], cache=None, found=None, used=None))


def observe(job, event):
    """Note what a worker event says about the turn, then return the event unchanged. Called under app_state.LOCK.
    Ghi nhận điều sự kiện worker cho biết về lượt rồi trả lại sự kiện không đổi. Gọi khi đang giữ app_state.LOCK."""
    if str(job.get("id", "")).startswith("doc-") or not isinstance(event, dict):
        return event
    if event.get("kind") == "turn" and event.get("what") == "sources" and isinstance(event.get("ids"), list):
        job["_retrieved"] = event["ids"]   # Read by feedback_capture; private, not in public_job. / feedback_capture đọc; trường riêng.
    try:
        _note(_state(job), event)
    except CAUGHT:
        pass  # A malformed frame is the app's concern, not the metrics'. / Khung hỏng do app xử lý, không phải phần đo.
    return event


def _note(turn, event):
    """Fold one event into the turn state. / Gộp một sự kiện vào trạng thái lượt."""
    kind = event.get("kind")
    if kind in ("verified_preview", "answer"):
        if turn["first"] is None and content(event.get("text")):
            turn["first"] = time.perf_counter()
    elif kind == "stage" and event.get("label") in VERIFY and "invocation" in event:
        turn["verify_open"][event["invocation"]] = float(event["started_at"])
    elif kind == "metric" and event.get("invocation") in turn["verify_open"]:
        start = turn["verify_open"].pop(event["invocation"])
        turn["verify"].append((start, start + float(event["seconds"])))
    elif kind == "turn":
        what = event.get("what")
        if what == "model":
            if event.get("phase") == "start":
                turn["calls"] += 1
                turn["model"] = event.get("model") or turn["model"]
            elif isinstance(event.get("timings"), dict):
                turn["timings"].append(event["timings"])
            else:
                turn["untimed"] += 1
        elif what == "retrieval":
            turn["retrieval"].append(float(event["seconds"]))
        elif what == "cache":
            # "off" holds once seen; otherwise the answer-cache verdict. / Đã thấy "off" thì giữ; ngược lại theo kết quả tra.
            turn["cache"] = "off" if "off" in (turn["cache"], event.get("state")) else event.get("state")
        elif what == "sources":
            turn["found"] = event.get("found", turn["found"])
            turn["used"] = event.get("used", turn["used"])


def _union(intervals):
    """Seconds covered by possibly nested intervals. / Số giây được phủ bởi các khoảng có thể lồng nhau."""
    total, end = 0.0, None
    for start, stop in sorted(intervals):
        if end is None or start > end:
            total, end = total + stop - start, stop
        elif stop > end:
            total, end = total + stop - end, stop
    return total


def _model(turn):
    """Summed model figures, or nulls when no call ran or a call has no timings. / Số liệu model cộng dồn, hoặc null khi không gọi hay có lần gọi thiếu timings."""
    timings = turn["timings"]
    if not turn["calls"] or turn["untimed"] or len(timings) != turn["calls"]:
        return dict.fromkeys(MODEL_KEYS)
    prompt_n, prompt_ms = sum(t["prompt_n"] for t in timings), sum(t["prompt_ms"] for t in timings)
    output_n, output_ms = sum(t["predicted_n"] for t in timings), sum(t["predicted_ms"] for t in timings)
    return dict(prompt_s=round(prompt_ms / 1000, 3), generation_s=round(output_ms / 1000, 3),
                prompt_tokens=int(prompt_n), output_tokens=int(output_n),
                prompt_tps=round(prompt_n * 1000 / prompt_ms, 2) if prompt_ms > 0 else None,
                output_tps=round(output_n * 1000 / output_ms, 2) if output_ms > 0 else None)


def tier():
    """Effective device tier key (light|pro|pro_max), never detecting hardware here. / Khóa mức máy hiệu lực, không nhận diện phần cứng tại đây."""
    from runtime_support import device_tier
    requested = os.getenv("RAG_PROFILE", "auto").strip().lower()
    value = device_tier.TIER_OF_PROFILE.get(requested) or os.getenv(device_tier.ENV_TIER, "").strip().lower()
    return value if value in device_tier.TIERS else None


def finish(job):
    """Write `turn_metrics` once the job's final status is set. Called under app_state.LOCK.
    Ghi `turn_metrics` khi tác vụ đã có trạng thái cuối. Gọi khi đang giữ app_state.LOCK."""
    if not job or str(job.get("id", "")).startswith("doc-") or "turn_metrics" in job:
        return
    end = time.perf_counter()
    turn, asked = job.pop("_turn", None) or _state({}), job.get("_t0")
    since = lambda moment: round(moment - asked, 3) if asked is not None and moment is not None else None
    status, model = job.get("status"), _model(turn)
    job["turn_metrics"] = dict(
        schema=SCHEMA, outcome="ready" if status == "ready" else "cancelled" if status == "cancelled" else "error",
        total_s=since(end), first_char_s=since(turn["first"]),
        retrieval_s=round(sum(turn["retrieval"]), 3) if turn["retrieval"] else None,
        prompt_s=model["prompt_s"], generation_s=model["generation_s"],
        # An unfinished check leaves the checking time unknown. / Bước kiểm còn dở thì thời gian kiểm chưa biết.
        verify_s=round(_union(turn["verify"]), 3) if turn["verify"] and not turn["verify_open"] else None,
        prompt_tokens=model["prompt_tokens"], output_tokens=model["output_tokens"],
        prompt_tps=model["prompt_tps"], output_tps=model["output_tps"],
        sources_found=turn["found"], sources_used=turn["used"], cache=turn["cache"] or "off",
        model=turn["model"] or job.get("generator"), tier=tier())


def run(key, mode, args):
    """Run a question job, then record its metrics whatever the outcome. / Chạy tác vụ hỏi rồi ghi số đo dù kết quả ra sao."""
    from app_server import app_state as s
    try:
        s.run(key, mode, args)
    finally:
        with s.LOCK:
            finish(s.jobs.get(key))
