"""Publish verified claims: the final answer and a live preview while the model still writes.
Công bố các ý đã kiểm chứng: câu trả lời cuối và bản xem trước trong lúc model còn đang viết.

The final answer and the preview are built by the same `collect`, so the preview is the answer's own beginning
whenever later steps keep those claims. A preview only carries claims every check on them has passed; whatever a later
step drops or rewrites is replaced by the final answer (the app swaps the preview for the answer text).
Câu cuối và bản xem trước cùng dựng bằng `collect`, nên bản xem trước chính là phần đầu câu trả lời khi các bước sau
giữ các ý đó. Bản xem trước chỉ mang ý đã qua mọi phép kiểm áp lên ý đó; ý bị bước sau bỏ hoặc viết lại sẽ được câu
trả lời cuối thay thế (ứng dụng thay bản xem trước bằng câu trả lời).
"""
import re
from types import SimpleNamespace

from answer_address import address, lead_in
from answer_composer import claim_item, compose
from claim_support import parse_claim
from claim_verification import long_point, replaced
from ingestion_services import flow_metrics
from query_helpers import SOURCE_CODE, Citations, presentation_heading
from question_types import LISTING
from fact_check import wants_verbatim

SALUTATION = re.compile(r"(?:Thưa\s+)?đồng chí[,!:.\s]*", re.I)


def collect(lines, claims, *, q, facts, rows, citations, emitted, opened, lead):
    """Turn verified lines into composer items, in order, with what the answer flow needs to know about them.
    Biến các dòng đã kiểm chứng thành đầu vào bộ ghép, giữ thứ tự, kèm thông tin luồng trả lời cần."""
    out = SimpleNamespace(lead=lead, composed=[], accepted=[], support=[], ids=[], observed=set(),
                          partial=False, clean=True)
    headings = []
    for line, claim in zip(lines, claims):
        stripped = line.strip()
        # A bare salutation is dropped; the first fact-free lead-in opens the answer.
        # Bỏ lời thưa trơn; câu dẫn đầu tiên không chứa dữ kiện mở đầu câu trả lời.
        if not stripped or SALUTATION.fullmatch(stripped):
            continue
        if not opened and not out.accepted and not out.lead:
            out.lead = lead_in(stripped, q)
            if out.lead:
                continue
        if "[THIẾU]" in stripped:
            out.partial = True
            if not claim:
                continue
            # A verified clause beside the missing mark still answers its part. / Vế đã xác minh cạnh dấu thiếu vẫn trả lời vế của nó.
            line = line.replace("[THIẾU]", "").strip()
            claim = (" ".join(claim[0].replace("[THIẾU]", "").split()), *claim[1:])
        if not claim:
            level = presentation_heading(line)
            if level and not facts:
                while headings and headings[-1][0] >= level:
                    headings.pop()
                headings.append((level, SOURCE_CODE.sub("", line).rstrip()))
            else:
                out.clean = False
                out.partial = out.partial or bool(SOURCE_CODE.search(line)) or stripped.startswith("{")
            continue
        signature = (SOURCE_CODE.sub("", claim[0]).strip().casefold(), tuple(claim[2]))
        if signature in emitted:
            continue
        emitted.add(signature)
        if headings:
            heading = "\n".join(text for _, text in headings) + "\n"
            line = heading + line
            claim = (heading + claim[0], *claim[1:])
            headings.clear()
        out.observed.update(key[0] for key, _, _ in claim[1].values())
        out.composed.append(claim_item(claim, citations.prose(*claim), rows))
        out.accepted.append(line)
        out.support.append((SOURCE_CODE.sub("", claim[0]), claim[2]))
        out.ids.extend(claim[2])
    return out


def settled_prefix(lines, claims, q, kinds):
    """The leading lines whose verdict the editor can no longer change: the first claim line that failed, stands in
    as a source quote (reworded later) or is a long point (condensed later) ends it.
    Các dòng đầu mà bộ biên tập không còn đổi được kết luận: dừng ở dòng ý đầu tiên bị loại, đang là trích dẫn thay
    thế (sẽ được viết lại) hoặc là ý dài (sẽ được viết gọn)."""
    shorten = bool(set(kinds) & LISTING) and not wants_verbatim(q)
    for index, (line, claim) in enumerate(zip(lines, claims)):
        cited = bool(parse_claim(line) or SOURCE_CODE.search(line))
        if cited and (not claim or replaced(line, claim) or shorten and long_point(line, claim)):
            return lines[:index], claims[:index]
    return lines, claims


def preview_text(lines, claims, rows, *, q, kinds):
    """The answer text as the final path would write it from these claims alone.
    Văn bản câu trả lời như đường công bố cuối sẽ viết chỉ từ các ý này."""
    got = collect(lines, claims, q=q, facts=[], rows=rows, citations=Citations(), emitted=set(), opened=False,
                  lead=None)
    texts = compose(got.composed, kinds)
    return "\n".join([address(texts[0], q, got.lead), *texts[1:]]) if texts else ""


class Preview:
    """Verify the lines written so far (deterministic checks, no model call) and show the settled claims at once.
    Kiểm chứng các dòng đã viết (phép kiểm tất định, không gọi model) và hiện ngay các ý đã chắc chắn."""

    def __init__(self, verify, q, kinds):
        self.verify, self.q, self.kinds = verify, q, kinds
        self.lines, self.shown, self.off = [], "", False

    def add(self, line):
        """Take one generated line; publish a longer verified preview when it brings one.
        Nhận một dòng vừa sinh; công bố bản xem trước dài hơn nếu dòng đó đem lại ý đã kiểm."""
        self.lines.append(line)
        if self.off or not (parse_claim(line) or SOURCE_CODE.search(line)):
            return
        try:
            with flow_metrics.stage("Xem trước ý đã kiểm chứng"):
                lines, claims, _, snapshot = self.verify(list(self.lines))
                text = preview_text(*settled_prefix(lines, claims, self.q, self.kinds), snapshot[1],
                                    q=self.q, kinds=self.kinds)
        except Exception as exc:
            # The preview is only a display aid: a failure stops it and never touches the answer itself.
            # Bản xem trước chỉ hỗ trợ hiển thị: lỗi thì dừng xem trước, không ảnh hưởng câu trả lời.
            self.off = True
            flow_metrics.report("Xem trước ý đã kiểm chứng", {"Lỗi": type(exc).__name__})
            return
        if text and text != self.shown:
            self.shown = text
            flow_metrics.event("verified_preview", text=text)


def live_preview(verify, q, kinds):
    """A Preview when someone receives events (the app worker), else None so the CLI does no extra work.
    Trả Preview khi có nơi nhận sự kiện (worker của ứng dụng), ngược lại None để CLI không tốn thêm việc."""
    return Preview(verify, q, kinds) if flow_metrics.event_reporter else None
