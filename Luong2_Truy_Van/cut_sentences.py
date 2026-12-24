"""Mend a published sentence that stops where its cited chunk stops mid-sentence (the model ends it with a period).
Sửa câu được phát dừng đúng chỗ đoạn nguồn bị ngắt giữa câu (model tự thêm dấu chấm).

The sentence goes on into the next chunk when ingestion kept both in one sentence (same `sentence_id`), or when the
chunk ends on a word that cannot end a sentence: a function word ("của", "từ"), a word that waits for a number ("năm",
"đạt") before a number, or a body's name broken after its head word ("của Ban" | "Chấp hành Trung ương"). The next
chunk is joined up to its first full stop, within the readable scope; if it cannot be read, the sentence falls back to
its last whole clause and is marked unfinished. A chunk ending on any other word (a name, a heading) is left as it is.
Câu chạy sang đoạn kế khi lớp nạp giữ hai đoạn trong một câu (cùng `sentence_id`), hoặc khi đoạn kết thúc bằng chữ không
thể kết câu: hư từ ("của", "từ"), chữ chờ số ("năm", "đạt") đứng trước số, hoặc tên cơ quan bị ngắt sau chữ đầu
("của Ban" | "Chấp hành Trung ương"). Đoạn kế được nối tới dấu kết câu đầu tiên, trong phạm vi được đọc; không đọc được thì
câu lùi về vế trọn cuối cùng và được đánh dấu chưa hết. Đoạn kết thúc bằng chữ khác (tên, tiêu đề) được giữ nguyên.
"""
import json
import re

from claim_support import TERMINAL, canonical
from query_helpers import SOURCE_CODE
from row_cells import Pages
from source_locator import pages_for
from subject_names import name_head

# Words that never end a Vietnamese sentence. / Chữ không bao giờ kết thúc câu tiếng Việt.
WAITING = frozenset("""của từ và với về cho tại theo đến tới là các những bởi do như nhằm để giữa hoặc mà thì nếu bằng
gồm""".split())
# Words that wait for the number the next chunk starts with. / Chữ chờ con số mà đoạn kế bắt đầu.
BEFORE_NUMBER = frozenset("năm ngày tháng quý số đạt khoảng".split())
END = re.compile(r"[.!?…:;](?=[\s”\"’)]|$)")
# How a sentence cut back to its last whole clause ends. / Cách câu lùi về vế trọn cuối cùng kết thúc.
UNFINISHED = " …"
REACH = 3


def _sentence(row):
    try:
        evidence = json.loads(row.get("evidence") or "{}")
    except (TypeError, ValueError):
        return None
    return evidence.get("sentence_id") if isinstance(evidence, dict) else None


def _last(raw):
    words = raw.split()
    return words[-1].strip("“”\"'(),").casefold() if words else ""


def _open(row):
    """The chunk stops mid-sentence. / Đoạn dừng giữa câu."""
    return bool(row["raw"].strip()) and not row["raw"].rstrip().endswith(TERMINAL)


def _waits(row):
    """The chunk ends on a word no sentence ends with. / Đoạn kết thúc bằng chữ không câu nào kết thúc."""
    return _last(row["raw"]) in WAITING


def goes_on(left, right):
    """`left`'s sentence runs on into `right`, the chunk after it. / Câu của `left` chạy sang `right`, đoạn ngay sau."""
    if right["version"] != left["version"] or right["page"] - left["page"] not in (0, 1) or not _open(left):
        return False
    sentence = _sentence(left)
    if sentence and sentence == _sentence(right):
        return True
    head = right["raw"].lstrip(" “\"'(")
    return bool(head) and (_waits(left) or _last(left["raw"]) in BEFORE_NUMBER and head[0].isdigit()
                           or bool(name_head(left["raw"], right["raw"])))


def _stops_at(body, row):
    """The sentence ends with the chunk's last words. / Câu kết thúc bằng các chữ cuối của đoạn."""
    tail = canonical(row["raw"]).split()[-4:]
    return bool(tail) and canonical(body).split()[-len(tail):] == tail


def _rest(kho, scope, row):
    """(text, rows) carrying the sentence on to its first full stop, or None if a needed chunk cannot be read.
    (chữ, hàng) đưa câu tới dấu kết câu đầu tiên, hoặc None nếu không đọc được đoạn cần thiết."""
    pieces, rows, left = [], [], row
    for _ in range(REACH):
        right = kho.chunks([left["id"] + 1], scope).get(left["id"] + 1) if hasattr(kho, "chunks") else None
        if not right or not goes_on(left, right):
            return None
        rows.append(right)
        stop = END.search(right["raw"])
        if stop:
            pieces.append(right["raw"][:stop.start()].strip())
            return " ".join(pieces), rows
        pieces.append(right["raw"].strip())
        left = right
    return None


def _cut_back(body):
    """The sentence up to its last whole clause, marked unfinished. / Câu tới vế trọn cuối, đánh dấu chưa hết."""
    clause = max(body.rfind(","), body.rfind(";"))
    return (body[:clause] if clause > 0 else body).rstrip(" ,;") + UNFINISHED


def unfinished(line):
    """The line was cut back and does not end. / Dòng đã bị lùi và chưa hết."""
    return SOURCE_CODE.sub("", line).rstrip().endswith(UNFINISHED)


def mended(kho, claims, snapshot):
    """Claims whose sentence was cut by a chunk boundary, carried on or cut back; read rows join `snapshot[1]`.
    Ý có câu bị ranh giới đoạn cắt, được nối tiếp hoặc lùi lại; hàng đọc thêm được đưa vào `snapshot[1]`."""
    scope, rows = snapshot
    out = []
    for claim in claims:
        if not claim:
            out.append(claim)
            continue
        line, sources, ids = claim[0], claim[1], list(claim[2])
        # Only a line whose source codes all trail its text is rebuilt. / Chỉ dựng lại dòng có mã nguồn nằm cuối.
        found = re.fullmatch(r"(.*?)\s*((?:\[(?:\d+|IMG)\]\s*)+)", line, re.S)
        text = found[1].rstrip(" .…") if found else ""
        left = next((cid for cid in reversed(ids) if found and cid in rows and _open(rows[cid])
                     and _stops_at(text, rows[cid])), None)
        if left is None:
            out.append(claim)
            continue
        rest = _rest(kho, scope, dict(rows[left], id=left))
        if rest is None:
            # Joined only where the next chunk proves the sentence goes on; an unreadable one cuts back only after a
            # word no sentence ends with. / Chỉ nối khi đoạn kế chứng minh câu còn tiếp; không đọc được đoạn kế thì
            # chỉ lùi khi chữ cuối không thể kết câu.
            out.append((f"{_cut_back(text)} {found[2].strip()}", sources, ids, *claim[3:]) if _waits(rows[left])
                       else claim)
            continue
        joined, extra = rest
        sources, labels = dict(sources), found[2].strip()
        for row in extra:
            rows[row["id"]] = row
            doc = scope[row["version"]]
            sources[str(row["id"])] = (("document", row["version"]), doc.get("name") or doc["doc"], Pages(pages_for(row)))
            ids.append(row["id"])
            labels += f"[{row['id']}]"
        out.append((f"{text} {joined.rstrip(' ;:,')}. {labels}", sources, ids, *claim[3:]))
    return out


def relined(lines, before, after):
    """Model lines whose own sentence was mended now say the mended sentence, so it still reads as the model's words.
    Dòng model có câu của chính nó vừa được sửa nay mang câu đã sửa, để vẫn được coi là lời của model."""
    out = []
    for line, old, new in zip(lines, before, after):
        if old is not new and old and new and '"text"' in line:
            try:
                data = json.loads(line)
            except ValueError:
                data = None
            if (isinstance(data, dict) and isinstance(data.get("text"), str)
                    and canonical(SOURCE_CODE.sub("", data["text"])) == canonical(SOURCE_CODE.sub("", old[0]))):
                line = json.dumps(dict(data, text=SOURCE_CODE.sub("", new[0]).strip()), ensure_ascii=False)
        out.append(line)
    return out
