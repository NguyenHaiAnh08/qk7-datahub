"""One bounded second look when a part is left open ([THIẾU], or answered for the wrong role or object) although the
prompt may hold the answer.
Một lần xem lại có giới hạn khi còn vế mở ([THIẾU], hoặc trả lời sai vai trò, sai đối tượng) dù prompt có thể đã chứa
đáp án.

A long prompt can hide the passage that answers a part. Only the passages sharing most content words with each
unanswered part are kept, the model is asked once more on them alone, and the new lines go through the same checks.
Nothing is guessed: when no passage qualifies, or the narrowed set equals what the model already saw, no retry happens.
Prompt dài có thể che mất đoạn trả lời một vế. Chỉ giữ các đoạn trùng nhiều từ nội dung nhất với từng vế chưa được trả
lời, hỏi model thêm một lần trên riêng các đoạn đó, và các dòng mới đi qua đúng các bước kiểm chứng như cũ. Không đoán:
khi không có đoạn đạt hoặc tập thu hẹp trùng với cái model đã thấy thì không thử lại.
"""
from query_helpers import content_terms

NARROW = 4      # Passages kept per unanswered part. / Số đoạn giữ cho mỗi vế chưa trả lời.
MISSING = "[THIẾU]"


def refused(lines):
    """Whether the model reported missing evidence. / Model có báo thiếu bằng chứng không."""
    return any(MISSING in line for line in lines)


def narrowed(parts, context, used=(), lists=None):
    """Prompt context cut to the passages most about each unanswered part; [] when there is nothing new to show.
    A kept lead-in ending with ':' brings its points (`lists`, list_items.lists): they hold the answer it announces.
    Ngữ cảnh prompt chỉ còn các đoạn sát nhất với từng vế chưa trả lời; [] khi không có gì mới để đưa vào.
    Câu dẫn kết thúc bằng ':' được giữ thì kéo theo các ý của nó (`lists`): các ý mới chứa câu trả lời nó báo trước."""
    every = {item["id"]: item for group in context for item in group["đoạn"]}
    items = [item for item in every.values() if item["id"] not in used]
    keep = {}
    for part in parts:
        terms = content_terms(part)
        if not terms:
            continue
        # At least two shared words, and half the part's words: a single common word is no lead.
        # Ít nhất hai từ trùng và một nửa số từ của vế: một từ chung chung không phải manh mối.
        need = max(2, (len(terms) + 1) // 2)
        scored = sorted(((len(terms & content_terms(item["text"])), item["id"]) for item in items),
                        key=lambda pair: (-pair[0], pair[1]))
        keep.update(dict.fromkeys(cid for hit, cid in scored[:NARROW] if hit >= need))
    for lead in list(keep):
        keep.update(dict.fromkeys(cid for cid in (lists or {}).get(lead, ()) if cid in every and cid not in used))
    keep = _with_owners(keep, every)
    total = set(every)
    # The same set again would ask the same question: no retry. / Cùng tập như lần đầu là hỏi lại y nguyên: không thử lại.
    if not keep or set(keep) == total:
        return []
    return [dict(group, đoạn=[item for item in group["đoạn"] if item["id"] in keep])
            for group in context if any(item["id"] in keep for item in group["đoạn"])]


LINKS = ("hang_dung_chung", "row_links")   # Rows whose cells (a name, a time) this row shares. / Hàng mà hàng này dùng chung ô.


def cell_owners(context):
    """{row id: ids of the rows directly holding the cells it shares}, both rows in the prompt context.
    {mã hàng: mã các hàng trực tiếp giữ ô mà hàng đó dùng chung}, cả hai hàng đều nằm trong ngữ cảnh prompt."""
    every = {item["id"] for group in context for item in group["đoạn"]}
    owners = {}
    for group in context:
        for item in group["đoạn"]:
            refs = [ref.get("id") if isinstance(ref, dict) else ref for key in LINKS for ref in item.get(key) or ()]
            held = [ref for ref in dict.fromkeys(refs) if ref in every and ref != item["id"]]
            if held:
                owners[item["id"]] = held
    return owners


def shared_cells(context):
    """{row id: {owner id: [shared cell texts]}} for links that carry the text of the cell itself, both rows in the
    prompt context; a link with only an id lends no text. / {mã hàng: {mã hàng chủ: [chữ ô dùng chung]}} cho các liên
    kết mang chữ của chính ô đó, cả hai hàng đều nằm trong ngữ cảnh prompt; liên kết chỉ có mã không cho mượn chữ nào."""
    every = {item["id"] for group in context for item in group["đoạn"]}
    cells = {}
    for group in context:
        for item in group["đoạn"]:
            for ref in (ref for key in LINKS for ref in item.get(key) or ()):
                owner, text = (ref.get("id"), ref.get("text")) if isinstance(ref, dict) else (None, None)
                if owner in every and owner != item["id"] and isinstance(text, str) and text.strip():
                    cells.setdefault(item["id"], {}).setdefault(owner, []).append(text)
    return cells


def _with_owners(keep, every):
    """`keep` plus every row its rows share cells with, through any number of links, even when another part used them.
    A row whose linked row is not in the prompt (missing or outside the user's scope) is dropped with what depends on it.
    `keep` cùng mọi hàng được dùng chung ô, qua bao nhiêu tầng liên kết cũng vậy, kể cả hàng vế khác đã dùng. Hàng có
    hàng liên kết không nằm trong prompt (thiếu hoặc ngoài quyền) bị bỏ cùng các hàng phụ thuộc vào nó."""
    def closure(cid, seen):
        if cid in seen:
            return seen   # A cycle adds nothing new. / Chu trình không thêm gì mới.
        if cid not in every:
            return None
        seen = seen | {cid}
        for link in (every[cid].get(key) or [] for key in LINKS):
            for ref in link:
                seen = closure(ref.get("id") if isinstance(ref, dict) else ref, seen)
                if seen is None:
                    return None
        return seen

    kept = {}
    for cid in keep:
        rows = closure(cid, frozenset())
        if rows is not None:
            kept.update(dict.fromkeys(sorted(rows - set(kept))))
    return kept


def context_ids(context):
    """Passage ids of a prompt context, in order. / Mã đoạn của ngữ cảnh prompt, theo thứ tự."""
    return list(dict.fromkeys(item["id"] for group in context for item in group["đoạn"]))


def open_parts(parts, evidence, claims, still_open):
    """Parts no verified claim answers yet. / Các vế chưa có ý đã xác minh nào trả lời."""
    from query_helpers import SOURCE_CODE

    return still_open(parts, evidence, [(SOURCE_CODE.sub("", claim[0]), claim[2]) for claim in claims if claim])


def second_look(lines, claims, allowed, snapshot, *, parts, evidence, context, ask, check, still_open, lists=None):
    """When a part is still open ([THIẾU], or no clause answers it), ask once more on the narrowed context and keep only
    lines that pass `check`.
    `ask(parts, narrow, ids)` streams the model lines; `check(lines, ids)` returns (lines, claims, allowed, snapshot)
    like verify_lines; `still_open(parts, evidence, found)` lists the parts no claim answers yet.
    The refusal line is dropped only when every part is answered afterwards.
    Khi còn vế mở ([THIẾU], hoặc chưa ý nào trả lời vế đó), hỏi thêm một lần trên ngữ cảnh thu hẹp và chỉ giữ dòng
    qua `check`. Dòng báo thiếu chỉ bị bỏ khi mọi vế đều đã có câu trả lời."""
    from ingestion_services.flow_metrics import report, stage
    from query_helpers import SOURCE_CODE

    found = lambda items: [(SOURCE_CODE.sub("", claim[0]), claim[2]) for claim in items if claim]
    # A part can stay open without any [THIẾU]: the model answered another role or only some of the asked objects.
    # Vế có thể còn mở dù không có [THIẾU]: model trả lời vai trò khác hoặc chỉ một số đối tượng được hỏi.
    still = open_parts(parts, evidence, claims, still_open)
    if not still:
        return lines, claims, allowed, snapshot
    narrow = narrowed(still, context, {cid for _, ids in found(claims) for cid in ids}, lists)
    if not narrow:
        report("Xem lại câu báo thiếu", {"Kết quả": "Không có đoạn mới đủ sát vế hỏi"})
        return lines, claims, allowed, snapshot
    ids = context_ids(narrow)
    with stage("Xem lại câu báo thiếu"):
        try:
            more = ask(still, narrow, ids)
        except Exception as exc:  # Like the main stream: report, keep what is verified. / Như luồng chính: báo lỗi, giữ ý đã xác minh.
            from model_services import llama_runtime

            report("Xem lại câu báo thiếu", {"Lỗi": llama_runtime.error_reason(exc), "ID đoạn": ids})
            return lines, claims, allowed, snapshot
        more_lines, more_claims, more_allowed, more_snapshot = check(more, ids) if more else ([], [], set(), ({}, {}))
    # A bare refusal adds nothing; a line with a verified clause beside the mark is kept.
    # Câu báo thiếu trơn không thêm gì; dòng có vế đã xác minh cạnh dấu thiếu được giữ.
    fresh = [(line, claim) for line, claim in zip(more_lines, more_claims) if claim or MISSING not in line]
    gained = [claim for _, claim in fresh if claim]
    report("Xem lại câu báo thiếu", {"Lý do": "Model báo [THIẾU]" if refused(lines) else "Vế chưa được trả lời",
                                     "Vế cần xem": len(still), "ID đoạn": ids,
                                     "Ý mới đã xác thực": len(gained)})
    if not gained:
        return lines, claims, allowed, snapshot
    # A line that also holds a verified clause stays. / Dòng còn chứa vế đã xác minh thì giữ.
    keep = [(line, claim) for line, claim in zip(lines, claims) if MISSING not in line or claim]
    if still_open(parts, evidence, found([claim for _, claim in keep] + gained)):
        keep = list(zip(lines, claims))   # A part is still open: the refusal stays. / Còn vế mở: giữ câu báo thiếu.
    pairs = keep + fresh
    merged = ({**snapshot[0], **more_snapshot[0]}, {**snapshot[1], **more_snapshot[1]})
    return [line for line, _ in pairs], [claim for _, claim in pairs], allowed | more_allowed, merged
