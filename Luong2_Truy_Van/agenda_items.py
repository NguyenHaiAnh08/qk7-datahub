"""Time and presenter of a numbered agenda item ("chuyên đề 7 diễn ra lúc nào?"), read from the plan's list.
Giờ và đơn vị truyền đạt của một mục có số ("chuyên đề 7 diễn ra lúc nào?"), đọc từ danh sách trong kế hoạch.

A plan lists items under a time line: "- Từ 09h45 - 10h20 (35 phút) Đảng ủy Chính phủ truyền đạt." then
"+ Chuyên đề 7 “…”". The answer is computed from those lines; the programme table, when it holds the same
title, adds its own slot. / Kế hoạch liệt kê mục dưới dòng giờ; câu trả lời được tính từ các dòng đó, bảng chương
trình có cùng tên mục thì nêu thêm phiên của bảng.
"""
import json
import re

from agenda_rows import _fold, table_rows

# "chuyên đề 7", "chuyên đề số 07". / Mục có số trong câu hỏi.
ITEM = re.compile(r"\bchuyen de\s+(?:so\s+)?0?(\d{1,2})\b")
# The question asks when, or who presents. / Câu hỏi hỏi giờ hoặc ai truyền đạt.
WHEN = re.compile(r"thoi gian|luc nao|may gio|khi nao|bao gio|dien ra|\bgio\b|\bai\b|don vi nao|truyen dat|trinh bay")
# A time line: "- Từ 09h45 - 10h20 (35 phút): Đảng ủy … truyền đạt". / Dòng giờ của một phiên.
SLOT = re.compile(r"^\W*(?:Từ\s+)?(\d{1,2}\s*h\s*\d{2})(?:\s*[-–]\s*(\d{1,2}\s*h\s*\d{2}))?\s*(\(\s*\d+\s*phút\s*\))?\s*:?\s*(.*)$",
                  re.I)
BACK = 12        # Lines searched back for the time line. / Số dòng tìm ngược tới dòng giờ.
SPAN = 14        # Lines read up to a hit. / Số dòng đọc tới kết quả.
TITLE_WORDS = 6  # Title words matched against the programme table. / Số từ tên mục đối chiếu với bảng.
WRAP = 3         # Wrapped title lines joined. / Số dòng ngắt của tên mục được nối.


def _clean(text):
    """One line, single spaces. / Một dòng, một khoảng trắng."""
    return " ".join(text.split())


def _clock(text):
    """'8 h00' → '08h00'. / Chuẩn hóa giờ."""
    hours, minutes = re.sub(r"\s", "", text).lower().split("h")
    return f"{int(hours):02}h{minutes}"


def _pool(kho, scope, number):
    """Rows near every line naming the item, per version in reading order. / Các dòng quanh mục, theo phiên bản."""
    hits = kho.db.execute("""SELECT id,version FROM chunks WHERE version IN (SELECT value FROM json_each(?))
        AND raw LIKE '%huy%' AND raw LIKE ?""", (json.dumps(list(scope)), f"%{number}%")).fetchall()
    ids = set()
    for cid, version in hits:
        # Ids of one version need not be contiguous: neighbours are read by version order.
        # Mã đoạn của một phiên bản có thể không liền nhau: lấy lân cận theo thứ tự trong phiên bản.
        ids.update(r[0] for r in kho.db.execute("""SELECT id FROM chunks WHERE version=? AND id<=?
            ORDER BY id DESC LIMIT ?""", (version, cid, SPAN)))
        ids.update(r[0] for r in kho.db.execute("""SELECT id FROM chunks WHERE version=? AND id>?
            ORDER BY id LIMIT ?""", (version, cid, WRAP + 1)))
    return kho.chunks(sorted(ids), scope) if ids else {}


def _title(lines, at, number):
    """Item title after "Chuyên đề N", joined over a wrapped line. / Tên mục sau "Chuyên đề N", nối dòng ngắt."""
    raw = _clean(lines[at]["raw"])
    folded = _fold(raw)
    match = re.search(rf"chuyen de\s+(?:so\s+)?0?{number}\b\s*[:.]?\s*", folded)
    title, used = raw[match.end():].strip(" :"), [lines[at]["id"]]
    for following in lines[at + 1: at + 1 + WRAP]:
        # An unclosed quote, or a title starting on the next line, continues there.
        # Ngoặc kép chưa đóng, hoặc tên mục bắt đầu ở dòng sau, thì nối sang dòng sau.
        unclosed = (title.count("“") + title.count('"') - title.count("”")) % 2
        opens_next = not title and following["raw"].lstrip()[:1] in "“\""
        if not (unclosed or opens_next) or SLOT.match(_clean(following["raw"])) \
                or re.match(r"^\s*[-+•]\s|^\W*Chuyên đề|^\W*\d{0,3}\W*$", following["raw"], re.I):
            break
        title, used = (title + " " + _clean(following["raw"])).strip(), used + [following["id"]]
    return re.sub(r"\s+([”\"])$", r"\1", title.strip(" .:")), used


def _table_slot(kho, scope, rows, title):
    """Programme-table row holding the same title. / Hàng bảng chương trình có cùng tên mục."""
    words = re.findall(r"\w+", _fold(title))[:TITLE_WORDS]
    if len(words) < 3:
        return None
    chunks = list(rows.values()) if rows is not None else kho.table_chunks(scope)
    by_version = {}
    for chunk in chunks:
        by_version.setdefault(chunk["version"], []).append(chunk)
    for items in by_version.values():
        for row in table_rows(items):
            if any(" ".join(words) in " ".join(re.findall(r"\w+", _fold(content))) for content in row["contents"]):
                return row
    return None


def item_facts(kho, scope, question, rows=None):
    """Facts giving the time slot (and presenter) of each numbered item asked; [] otherwise.
    Dữ kiện nêu phiên giờ (và đơn vị truyền đạt) của mục có số được hỏi; không có thì []."""
    folded = _fold(question)
    asked = ITEM.findall(folded)
    if not scope or not asked or not WHEN.search(folded):
        return []
    facts = []
    for number in dict.fromkeys(asked):
        pool = rows if rows is not None else _pool(kho, scope, number)
        found = []
        for version in scope:
            lines = sorted((row for row in pool.values() if row["version"] == version), key=lambda r: r["id"])
            for at, line in enumerate(lines):
                if not re.search(rf"\bchuyen de\s+(?:so\s+)?0?{number}\b", _fold(line["raw"])):
                    continue
                # The time line is this line ("… truyền đạt chuyên đề 3") or the nearest one above.
                # Dòng giờ là chính dòng này hoặc dòng giờ gần nhất phía trên.
                slot = next((lines[k] for k in range(at, max(-1, at - BACK), -1)
                             if SLOT.match(_clean(lines[k]["raw"]))), None)
                if slot:
                    found.append((line, slot, *_title(lines, at, number)))
        for line, slot, title, used in found[:2]:
            match = SLOT.match(_clean(slot["raw"]))
            label = _clock(match[1]) + (f" - {_clock(match[2])}" if match[2] else "")
            who = re.split(r"[.;]", re.sub(rf"(?i)\s*chuyên đề\s+{number}\b.*", "", match[4]))[0].strip(" :")
            text = f"Chuyên đề {number}" + (f" {title}" if title else "") + f" được truyền đạt từ {label}"
            text += (f" {_clean(match[3])}" if match[3] else "") + (f"; {who}" if who else "") + "."
            sources = list(dict.fromkeys([slot["id"], *used]))
            row = _table_slot(kho, scope, rows, title)
            if row and row["start"] != _clock(match[1]):
                # The programme table schedules it otherwise; both are shown. / Bảng chương trình xếp giờ khác; nêu cả hai.
                end = f" - {row['end']}" if row["end"] else ""
                text += f" Theo bảng chương trình hội nghị, nội dung này ở phiên {row['start']}{end}" + \
                        (f" (thực hiện: {row['person']})" if row["person"] else "") + "."
                sources += [cid for cid in row["ids"] if cid not in sources]
            facts.append((text, sources, None))
    return facts
