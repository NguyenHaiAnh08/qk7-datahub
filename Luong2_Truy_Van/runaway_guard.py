"""Stop a generation that has degenerated into an endless loop.
Dừng lượt sinh đã thoái hóa thành vòng lặp không dứt.

The output cap may be lifted for long sources (budget.unlimited), so a model stuck padding spaces or repeating
itself would run until the context ends (Q073: 120,915 spaces, 238 s). Thresholds sit far above real text:
on 750 source chunks and 1,163 real answers the longest whitespace run was 5 characters, the longest repeated
span 8 characters, and no answer repeated a line.
Trần token ra có thể được bỏ khi nguồn dài, nên model kẹt chèn dấu cách hoặc tự lặp sẽ chạy tới hết ngữ cảnh
(Q073: 120.915 dấu cách, 238 giây). Ngưỡng cao hơn nhiều so với văn bản thật: trên 750 đoạn nguồn và 1.163 câu
trả lời thật, chuỗi khoảng trắng dài nhất là 5 ký tự, đoạn lặp dài nhất 8 ký tự, không câu nào lặp lại một dòng.
"""
import re

SPACES = 64        # Whitespace run at the end of the output. / Chuỗi khoảng trắng ở cuối đầu ra.
SPAN = 512         # Length a repeated unit must cover. / Độ dài mà một cụm lặp phải phủ.
REPEATS = 8        # Fewest back-to-back copies of that unit. / Số bản sao liền nhau tối thiểu.
UNIT = 256         # Longest unit checked. / Cụm dài nhất được xét.
LINES = 3          # Same complete line this many times. / Cùng một dòng hoàn chỉnh lặp bấy nhiêu lần.
SHORT = 20         # Shorter lines ([THIẾU] per part) may repeat. / Dòng ngắn hơn ([THIẾU] mỗi vế) được lặp.
TAIL = UNIT * REPEATS + SPAN
TRAILING = re.compile(r"\s+$")
LOOP = "vòng lặp"  # Stop reason shown in Dev Mode. / Lý do dừng hiện trong Dev Mode.


def loop_stop(reason):
    """Stop reason for a generation cut by this guard. / Lý do dừng của lượt sinh bị chốt này cắt."""
    return f"{LOOP}: {reason}"


def cut_short(models):
    """True when the last generation ended before the model finished: output cap or a cut loop.
    Đúng khi lượt sinh gần nhất dừng trước khi model viết xong: chạm trần token ra hoặc bị cắt vì lặp."""
    return getattr(models, "last_stop", None) == "length" or bool(getattr(models, "runaway", None))


class Runaway:
    """Feed streamed text; `feed` returns a reason once the output loops. / Nạp văn bản đang sinh; trả lý do khi lặp."""

    def __init__(self):
        self.tail, self.line, self.seen, self.fresh = "", "", {}, 0

    def feed(self, chunk):
        self.tail = (self.tail + chunk)[-TAIL:]
        self.fresh += len(chunk)
        reason = self._lines(chunk)
        if reason:
            return reason
        spaces = TRAILING.search(self.tail)
        if spaces and len(spaces[0]) >= SPACES:
            return f"khoảng trắng liên tiếp ≥{SPACES}"
        # Periodic check is costlier; run it once enough new text arrived.
        # Kiểm tra lặp chu kỳ tốn hơn; chỉ chạy khi đã có đủ chữ mới.
        if self.fresh >= 64:
            self.fresh = 0
            return self._periodic()
        return None

    def _lines(self, chunk):
        *done, self.line = (self.line + chunk).split("\n")
        for line in done:
            line = line.strip()
            if len(line) < SHORT:
                continue
            self.seen[line] = self.seen.get(line, 0) + 1
            if self.seen[line] >= LINES:
                return f"một dòng lặp nguyên văn {LINES} lần"
        return None

    def _periodic(self):
        text = self.tail
        for size in range(1, UNIT + 1):
            copies = max(REPEATS, -(-SPAN // size))
            if len(text) < size * copies:
                break
            if text[-size * copies:] == text[-size:] * copies:
                return f"một cụm {size} ký tự lặp {copies} lần"
        return None
