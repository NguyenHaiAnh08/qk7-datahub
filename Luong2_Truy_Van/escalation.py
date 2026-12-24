"""Escalation to L3: an answer climbs to re-reading the original PDF only when its evidence is doubtful.
Nâng lên L3: câu trả lời chỉ phải đọc lại PDF gốc khi bằng chứng đáng ngờ.

L0 (cache or deterministic fact), L1 (retrieval) and L2 (generation with citation checks) are chosen earlier by the
query flow. One function decides the climb to L3, so every L3 entry carries a recorded reason.
L0 (cache hoặc dữ kiện tất định), L1 (truy xuất) và L2 (sinh câu có kiểm trích dẫn) do luồng truy vấn chọn trước.
Một hàm quyết định việc lên L3, nên mỗi lần vào L3 đều có lý do được ghi lại.
"""
from collections import namedtuple

import evidence_confidence as gate

BELOW, L3 = "L0-L2", "L3"
Decision = namedtuple("Decision", "level reason ids")


def decide(verdicts, *, mode, base=BELOW):
    """Say whether this answer must climb to L3 and why; L0-L2 are chosen earlier by the retrieval and generation steps.
    Cho biết câu trả lời có phải lên L3 không và vì sao; L0-L2 do bước truy xuất và sinh câu chọn trước đó.
    `base` is the level already used (L0 cache or fact, L2 generation). / `base` là mức đã dùng (L0 cache/dữ kiện, L2 sinh câu)."""
    doubtful = {cid: v.reason for cid, v in verdicts.items() if v.level != gate.TRUSTED}
    if doubtful and mode == "warn":
        return Decision(L3, "đoạn OCR đáng ngờ: " + ", ".join(sorted(set(doubtful.values()))), sorted(doubtful))
    return Decision(base, "bằng chứng đủ" if not doubtful else "đoạn đáng ngờ, chế độ chỉ ghi nhận", sorted(doubtful))
