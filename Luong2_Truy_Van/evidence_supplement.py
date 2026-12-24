"""One bounded second look for the parts of a question the generator reports as unanswered.
Một lượt tìm thêm có giới hạn cho các vế mà bước sinh câu báo thiếu bằng chứng.

    more = supplement(kho, models, missing_parts, held_ids, budget=600)
    more.items            new evidence items, same shape as check_evidence / bằng chứng mới, cùng dạng check_evidence
    more.parts[part]      {"status", "reason", "ids", "target"}

status: FOUND (items hold something new) · EXHAUSTED (nothing useful left) · ABSENT (the named document is not readable) ·
REPEATED (this part with this evidence was already tried).
`budget` bounds the new items as the prompt shows them, labels included. A row whose merged cells sit in a held row relies
on the caller keeping that held row in the prompt. / `budget` giới hạn các mục mới đúng như prompt hiển thị, gồm cả nhãn. Hàng
có ô gộp nằm ở bằng chứng đã giữ cần bên gọi giữ nguyên bằng chứng đó trong prompt.
It never writes an answer, never reads a cache, and re-reads the ACL scope on every call.
Không sinh đáp án, không đọc cache, và đọc lại phạm vi ACL ở mỗi lần gọi.
"""
import re
from dataclasses import dataclass, field

from evidence import check_evidence
from evidence_renderer import render_context
from ingestion_services.flow_metrics import report, stage
from long_rows import excerpt
from named_target import admissible, resolve
from query_helpers import content_terms, document_words, prompt_evidence
from section_evidence import _run, noise
from table_lookup import FRAME, listed_rows
from table_relations import complete_rows, unsupported, with_owners

SEARCH_LIMIT = 24    # Deeper than the first search. / Sâu hơn lượt tìm đầu.
NEAR = 4             # Rows read each side of held evidence inside its section. / Số đoạn đọc mỗi phía trong cùng mục.
MAX_ITEMS = 8        # New items per part. / Số mục mới tối đa mỗi vế.
MIN_SHARE = .34      # A passage must hold a third of the part's words. / Đoạn phải có ít nhất một phần ba số từ của vế.
VALUES = {           # Typed values a part may ask for. / Kiểu giá trị vế có thể hỏi.
    "number": (r"\b(?:bao nhieu|may|ty le|so luong|muc)\b", r"\d"),
    "time": (r"\b(?:khi nao|may gio|ngay nao|luc nao|khung gio|nam nao|thoi han|thoi gian)\b", r"\d{1,2}\s*[hg:]\s*\d{2}|\d{1,2}/\d{1,2}|\bngày\b|\bnăm \d{4}|\btháng\b"),
    "person": (r"\bai\b|\bnguoi nao\b|\bco quan nao\b|\bdon vi nao\b", r"(?:[A-ZÀ-ỸĐ][a-zà-ỹ]+\s+){1,}[A-ZÀ-ỸĐ][a-zà-ỹ]+"),
}


@dataclass
class Supplement:
    """New evidence and why each part got it or not. / Bằng chứng mới và lý do theo từng vế."""
    items: list = field(default_factory=list)
    parts: dict = field(default_factory=dict)
    tried: set = field(default_factory=set)

    @property
    def ids(self):
        return [item["id"] for item in self.items]


def asked_values(part):
    """Patterns of the typed values this part asks for. / Mẫu giá trị vế này hỏi."""
    words = document_words(part)
    return [value for ask, value in VALUES.values() if re.search(ask, words)]


def _nearby(kho, held):
    """Rows of the same section around held evidence. / Các đoạn cùng mục quanh bằng chứng đã có."""
    found = []
    for row in held:
        run = _run(kho, row["version"], row["id"])
        at = next((i for i, other in enumerate(run) if other["id"] == row["id"]), None)
        if at is not None:
            found += [other["id"] for other in run[max(0, at - NEAR):at + NEAR + 1]]
    return found


def _useful(rows, part, held, target):
    """Rows adding a wanted value or missing words, strongest first. / Các đoạn thêm giá trị cần hoặc từ còn thiếu, mạnh nhất trước."""
    terms = content_terms(part) - FRAME or content_terms(part)
    covered = set(document_words(" ".join(row["raw"] for row in held)).split())
    seen = {" ".join(document_words(row["raw"]).split()) for row in held}
    values, ranked = asked_values(part), []
    for place, row in enumerate(admissible(target, rows)):
        text = document_words(row["raw"])
        if noise(row["raw"]) or text in seen:
            continue
        seen.add(text)
        words = set(text.split())
        share = len(terms & words) / len(terms) if terms else 0
        holds = bool(values) and all(re.search(value, row["raw"]) for value in values)
        fresh = bool(terms & words - covered)
        # A passage repeating words already held helps only when it carries the asked value. / Đoạn chỉ lặp từ đã có chỉ hữu ích khi mang giá trị được hỏi.
        if share >= MIN_SHARE and (holds or fresh or not values and not held):
            ranked.append((-(share + .5 * holds + .25 * fresh), place, row))
    ranked.sort(key=lambda entry: entry[:2])
    return [row for _, _, row in ranked[:MAX_ITEMS]]


def shown_cost(models, items):
    """Tokens of the items as the prompt shows them: document lines, column titles and row labels included.
    Số token của các mục đúng như prompt hiển thị: gồm dòng tài liệu, tiêu đề cột và nhãn hàng."""
    return models.token_count(render_context(prompt_evidence(items, lambda text: 0, len(items))[1]))


def _item(row, part, budget):
    """Evidence item of a row; a table row too long for the budget gives its relevant points. / Mục bằng chứng của một đoạn; hàng bảng dài quá ngân sách thì lấy các ý liên quan."""
    item = dict(id=row["id"], version=row["version"], page=row["page"], text=row["raw"])
    span = excerpt(row, part) if len(row["raw"].encode("utf-8")) // 3 > budget else None
    return dict(item, text=row["raw"][slice(*span)], excerpt=span) if span else item


def supplement(kho, models, parts, held_ids, *, budget=600, vector=None, tried=(), wanted=None):
    """Look again for `parts`, reusing `held_ids`; pass the returned `tried` back to stop repeats.
    `wanted` {part: ids}: rows the caller already knows the part lacks; they are checked and added without a search.
    Tìm lại cho `parts`, tận dụng `held_ids`; truyền lại `tried` đã trả để không lặp truy vấn.
    `wanted` {vế: ID}: các đoạn bên gọi đã biết là vế đó còn thiếu; chỉ kiểm tra rồi thêm, không tìm kiếm."""
    result = Supplement(tried=set(tried))
    held_ids = list(dict.fromkeys(held_ids))
    with stage("Truy xuất bổ sung"):
        scope = kho.scope()
        held = list(kho.chunks(held_ids, scope).values())
        taken = set(held_ids)
        for part in dict.fromkeys(parts):
            key = (part, tuple(sorted(row["id"] for row in held)), tuple(scope))
            if key in result.tried:
                result.parts[part] = dict(status="REPEATED", reason="Vế này đã được tìm lại với cùng bằng chứng.", ids=[], target="")
                continue
            result.tried.add(key)
            target = resolve(kho, scope, part)
            if not scope or target.absent:
                result.parts[part] = dict(status="ABSENT", reason="Văn bản được gọi tên không có trong phạm vi được đọc.", ids=[], target=target.label)
                continue
            known_rows = (wanted or {}).get(part)
            if known_rows:
                asked_for = kho.chunks(known_rows, scope)
                listed, chosen = [asked_for[cid] for cid in known_rows if cid in asked_for], []
            else:
                listed = listed_rows(kho, scope, part)
                pool = {row["id"]: row for row in listed}
                pool.update(kho.chunks(_nearby(kho, held), scope))
                pool.update({row["id"]: row for row in kho.search(part, scope, vector, [], limit=SEARCH_LIMIT, fuzzy=True)})
                chosen = _useful([row for cid, row in pool.items() if cid not in taken], part, held, target)
            chosen = {row["id"]: row for row in [*(row for row in listed if row["id"] not in taken), *chosen]}
            order = list(chosen)
            chosen = {cid: row for cid, row in complete_rows(kho, scope, chosen, set()).items() if cid not in taken}
            items = [_item(row, part, budget) for row in chosen.values()]
            added, known = [], {row["id"] for row in held}
            by_id = {item["id"]: item for item in check_evidence(kho, items)[0]}
            # A row fetched only for its merged cell says nothing about this part by itself. / Hàng chỉ lấy vì ô gộp thì đứng riêng không trả lời được vế này.
            for item in (by_id[cid] for cid in order if cid in by_id):
                have = known | {other["id"] for other in [*result.items, *added]}
                # A row and the rows holding its merged cells enter together or not at all. / Hàng và các hàng giữ ô gộp của nó cùng vào hoặc cùng không.
                group = [member for member in with_owners(item, by_id) if member["id"] not in have]
                if (group and not unsupported(group, have | {member["id"] for member in group})
                        and shown_cost(models, [*result.items, *added, *group]) <= budget):
                    added += group
            result.items += added
            taken.update(item["id"] for item in added)
            result.parts[part] = (
                dict(status="FOUND", reason="Có đoạn mới chứa giá trị hoặc nội dung còn thiếu.", ids=[item["id"] for item in added], target=target.label)
                if added else
                dict(status="EXHAUSTED", reason="Có đoạn liên quan nhưng không vừa ngân sách." if by_id else "Không còn đoạn nào bổ sung được cho vế này.", ids=[], target=target.label))
    report("Truy xuất bổ sung", {"Vế": len(result.parts), "Đoạn mới": len(result.items),
                                  "Trạng thái": [state["status"] for state in result.parts.values()]})
    return result
