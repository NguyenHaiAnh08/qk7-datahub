"""Check model claims against sources before they are published / Đối chiếu ý do model sinh với nguồn trước khi công bố.

Split out of hoi.py unchanged. / Tách nguyên văn từ hoi.py.
"""
import json

from answer_composer import soften
from claim_support import canonical, parse_claim, split_claims
from cut_sentences import mended, relined
from evidence_plan import document_named, section_lead
from fact_check import anchored, wants_verbatim
from ingestion_services.flow_metrics import report, stage
from list_items import lists
from list_markers import split_marker
from meaning_check import plain
from subject_names import broken_names
from point_cover import cover_points
from query_helpers import SOURCE_CODE, citation_snapshot, grounded_purpose, rebased, verified_prose
from query_plan import answers_about, article_grounded, claim_relevant, on_topic
from question_types import LISTING
from role_binding import wrong_role
from role_sources import paired


LONG_POINT = 25   # Words above which a copied point is shortened. / Số từ mà ý chép nguyên văn dài hơn thì được viết gọn.


def replaced(line, claim):
    """Whether the model's sentence failed its checks and the source quote stands in for it.
    Câu của model có bị loại và được thay bằng trích dẫn nguồn không."""
    parsed = parse_claim(line) if '"text"' in line else None
    return bool(parsed) and canonical(plain(parsed[0])) != canonical(SOURCE_CODE.sub("", claim[0]))


def reworded(question, lines, claims, editor, settled):
    """Second chance for rejected sentences: the model rewrites from the quote alone and the result is checked again.
    Cơ hội thứ hai cho câu bị loại: model viết lại chỉ từ trích dẫn và kết quả được kiểm chứng lại."""
    quotes = {index: SOURCE_CODE.sub("", claim[0]).strip() for index, (line, claim) in enumerate(zip(lines, claims))
              if claim and replaced(line, claim) and on_topic(question, claim[0])}
    texts = editor.reword(question, list(dict.fromkeys(quotes.values()))) if quotes else {}
    tried = {index: json.dumps(dict(json.loads(lines[index]), text=texts[quote]), ensure_ascii=False)
             for index, quote in quotes.items() if quote in texts and complete(lines[index])}
    lines, claims = list(lines), list(claims)
    for (index, line), claim in zip(tried.items(), settled(list(tried.values()))):
        if claim and not replaced(line, claim):
            lines[index], claims[index] = line, claim
    return lines, claims


def long_point(line, claim):
    """The copied point text `condensed` will shorten, or "" when it stays as written.
    Nội dung ý chép nguyên văn mà `condensed` sẽ viết gọn, hoặc "" nếu ý giữ nguyên."""
    text = SOURCE_CODE.sub("", claim[0]).strip() if claim and len(claim[2]) == 1 else ""
    return text if len(text.split()) > LONG_POINT and not line.lstrip().startswith("{") and not text.endswith(":") else ""


def condensed(question, lines, claims, editor, settled):
    """Long listed points copied from the source are shortened by the model, then checked like any sentence.
    Các ý liệt kê dài chép từ nguồn được model viết gọn rồi kiểm chứng như mọi câu khác."""
    long = {index: text for index, (line, claim) in enumerate(zip(lines, claims)) if (text := long_point(line, claim))}
    # The point keeps its own number; the model only sees the content. / Ý giữ số thứ tự của nó; model chỉ thấy phần nội dung.
    texts = editor.reword(question, list(dict.fromkeys(split_marker(text)[1] for text in long.values())), brief=True) if long else {}
    texts = {text: mark + (soften(texts[rest]) if mark.rstrip().endswith(",") else texts[rest])
             for text in long.values() for mark, rest in [split_marker(text)] if rest in texts}
    tried = {index: json.dumps({"text": texts[text], "sources": [{"id": claims[index][2][0], "quote": text}]}, ensure_ascii=False)
             for index, text in long.items() if text in texts}
    lines, claims = list(lines), list(claims)
    for (index, line), claim in zip(tried.items(), settled(list(tried.values()))):
        if claim and not replaced(line, claim):
            lines[index], claims[index] = line, claim
    return lines, claims


def complete(line):
    """Whether a claim line is whole JSON, not cut by the token limit. / Dòng ý có phải JSON trọn vẹn, không bị cắt do hết token."""
    try:
        return isinstance(json.loads(line), dict)
    except ValueError:
        return False


def with_owners(lines, owners, rows):
    """A claim citing a row that shares a merged cell (the presenter, the time) also cites the row holding that cell,
    so the cell is checked against its own source. Only direct links within the prompt, same version and page.
    Ý dẫn một hàng dùng chung ô gộp (người trình bày, giờ) cũng dẫn hàng giữ ô đó, để ô được đối chiếu với đúng nguồn
    của nó. Chỉ liên kết trực tiếp trong prompt, cùng phiên bản và trang."""
    if not owners:
        return lines
    out = []
    for line in lines:
        try:
            obj = json.loads(line)
        except ValueError:
            obj = None
        refs = obj.get("sources") if isinstance(obj, dict) else None
        if not isinstance(refs, list) or not all(isinstance(ref, dict) for ref in refs):
            out.append(line)
            continue
        ids = [int(str(ref.get("id")).removeprefix("S")) if str(ref.get("id")).removeprefix("S").isdigit() else None
               for ref in refs]
        add = [owner for cid in ids if cid in rows for owner in owners.get(cid, ())
               if owner in rows and owner not in ids and (rows[owner]["version"], rows[owner]["page"])
               == (rows[cid]["version"], rows[cid]["page"])]
        add = list(dict.fromkeys(add))[:max(0, 8 - len(refs))]
        out.append(json.dumps(dict(obj, sources=refs + [{"id": owner, "quote": rows[owner]["raw"]} for owner in add]),
                              ensure_ascii=False) if add else line)
    return out


def said(line):
    """The model's own wording of a claim line. / Lời của model trong một dòng ý."""
    try:
        obj = json.loads(line)
    except ValueError:
        obj = None
    text = obj.get("text") if isinstance(obj, dict) else line
    return SOURCE_CODE.sub("", text if isinstance(text, str) else "")


def verify_lines(kho, lines, hints, allowed, *, a, q, mode, overview, purpose_ids, parts, kinds, editor=None, owners=None,
                 cells=None):
    """Return (lines, claims, allowed, snapshot); `claims[i]` is None when lines[i] fails verification.
    Trả (lines, claims, allowed, snapshot); `claims[i]` là None khi dòng thứ i không qua đối chiếu."""
    with stage("Đối chiếu trích dẫn đầu ra"):
        # Neighbours a prompt quote runs into may be cited too. / Đoạn kề mà trích dẫn trong prompt chạy sang cũng được dẫn.
        lines, extra = rebased(kho, lines, allowed)
        allowed = allowed | extra
        snapshot = citation_snapshot(kho, [*hints, *sorted(extra)])
        owners = {cid: [one for one in held if one in allowed] for cid, held in (owners or {}).items() if cid in allowed}
        # Shared cell texts prove names only between rows both allowed. / Chữ ô dùng chung chỉ chứng minh tên giữa hai hàng được phép.
        cells = {cid: {one: texts for one, texts in held.items() if one in allowed}
                 for cid, held in (cells or {}).items() if cid in allowed}
        lines = with_owners(split_claims(lines), owners, snapshot[1])
        doubts, approved, denied = {}, set(), set()
        # A line whose own wording gives an asked object to another role is no answer whatever its sources say, so it
        # costs no rewrite or meaning check. / Dòng mà chính lời model gán đối tượng được hỏi cho vai trò khác không
        # phải câu trả lời dù nguồn nói gì, nên không tốn lượt viết lại hay xét nghĩa.
        gated = mode == "search" and not overview and not purpose_ids and parts
        off_role = lambda line: bool(gated) and all(wrong_role(part, said(line)) for part in parts)
        checked = lambda line: None if off_role(line) else verified_prose(
            line, kho, a.image, allowed, snapshot, question=q, doubts=doubts, approved=approved, denied=denied)

        def settled(texts):
            """Claims of the lines once the model has judged every doubt. / Ý của các dòng sau khi model xét mọi nghi vấn."""
            result = [checked(line) for line in texts]
            open_doubts = {text: source for text, source in doubts.items() if text not in approved | denied}
            if not open_doubts or not editor:
                return result
            verdict = editor.judge(open_doubts)
            if verdict is None:
                return result   # No verdict. / Không có kết luận.
            approved.update(verdict)
            denied.update(set(open_doubts) - set(verdict))
            return [checked(line) for line in texts]

        written = settled(lines)
        if editor and not wants_verbatim(q):
            lines, written = reworded(q, lines, written, editor, settled)
        # A sentence the model stopped where its chunk stops mid-sentence is carried on or cut back (cut_sentences).
        # Câu model dừng đúng chỗ đoạn nguồn bị ngắt giữa câu được nối tiếp hoặc lùi lại (cut_sentences).
        mending = mended(kho, written, snapshot)
        lines, written = relined(lines, written, mending), mending
        told = {claim[0] for line, claim in zip(lines, written) if claim and '"text"' in line and not replaced(line, claim)}
        claims = anchored(q, written, snapshot[1],
                          lambda ids: section_lead(kho, ids),
                          lambda ids, number: document_named(kho, ids, number))
        dropped = set()   # Lines whose quote the checks dropped. / Dòng có trích dẫn bị các cổng loại.
        if mode == "search" and not overview and not purpose_ids:
            stand_in = lambda line, c: replaced(line, c)
            relevant = [c if c and any(claim_relevant(part, c, snapshot[1]) for part in parts) else None for c in claims]
            # A quote standing in for a rejected sentence answers only when it is about the question.
            # Trích dẫn thay cho câu bị loại chỉ là câu trả lời khi nó nói về điều được hỏi.
            topical = [None if c and stand_in(line, c) and not any(on_topic(part, c[0]) for part in parts) else c
                       for line, c in zip(lines, relevant)]
            # A quote dropped here is not brought back as a listed point (Q068).
            # Trích dẫn bị loại ở đây không được đưa trở lại làm ý của danh sách (Q068).
            dropped = {cid for line, c, kept in zip(lines, claims, topical) if c and not kept and stand_in(line, c)
                       for cid in c[2]}
            claims = topical
            # A sentence putting content under the wrong article is dropped alone. / Câu gán nội dung sai điều khoản bị loại riêng.
            claims = [c if c and article_grounded(c, *snapshot) else None for c in claims]
            # A person and the asked object they are given must stand together in one cited source or its merged
            # cell (Q046). / Người và đối tượng được hỏi gắn cho họ phải cùng nằm trong một nguồn được dẫn hoặc ô gộp
            # của nguồn đó (Q046).
            with stage("Kiểm người và đối tượng theo nguồn"):
                claims = [c if c and all(paired(part, c, snapshot[1], cells) for part in parts) else None
                          for c in claims]
            # Lists are read only when the cited words alone fall short: a point may lean on its lead-in's subject.
            # Chỉ đọc danh sách khi chữ được dẫn chưa đủ: ý trong danh sách được dựa vào chủ đề câu dẫn của nó.
            # A body's name broken right after its head word gets that word back (Q007).
            # Tên cơ quan bị ngắt ngay sau chữ đầu được trả lại chữ đó (Q007).
            carried = broken_names(kho, snapshot[1], [cid for c in claims if c for cid in c[2]])
            if not answers_about(q, claims, *snapshot, carried=carried) and not answers_about(
                    q, claims, *snapshot, lists(kho, allowed), carried=carried):
                claims = [None] * len(claims)
        if purpose_ids:
            claims = [claim if grounded_purpose(claim, purpose_ids, snapshot[1]) else None
                      for claim in claims]
        if mode == "search" and set(kinds) & LISTING:
            # Every point after a lead-in gets an answer. / Mọi ý sau câu dẫn đều có câu trả lời.
            # A dropped quote another kept claim still cites stays usable. / Trích dẫn bị loại mà ý khác còn dẫn vẫn dùng được.
            blocked = dropped - {cid for c in claims if c for cid in c[2]}
            lines, claims = cover_points(kho, hints, lines, claims, checked, q,
                                         own_words=lambda line, claim: claim[0] in told,
                                         usable=lambda cid: cid not in blocked)
            if editor and not wants_verbatim(q):
                lines, claims = condensed(q, lines, claims, editor, settled)
    report("Đối chiếu trích dẫn", {
        "Dòng có mã nguồn": sum(bool(parse_claim(line) or SOURCE_CODE.search(line)) for line in lines),
        "Dòng có mã ngoài prompt": sum(
            any(label != "IMG" and int(label) not in allowed for label in SOURCE_CODE.findall(line))
            for line in lines),
        "Dòng qua đối chiếu": sum(claim is not None for claim in claims),
    })
    return lines, claims, allowed, snapshot
