"""Answers read from a programme table whose rows start with a time ("08h10 - 08h45 (35 phút) | nội dung | người").
Trả lời từ bảng chương trình có hàng bắt đầu bằng giờ ("08h10 - 08h45 (35 phút) | nội dung | người thực hiện").

Rows are parsed from the stored table cells, so start/end times, contents, people, breaks and minutes come
from the source; the answer is computed, never written by the model.
Hàng được đọc từ ô bảng đã lưu, nên giờ, nội dung, người, giờ nghỉ và số phút lấy từ nguồn; câu trả lời được tính.
"""
import re
import unicodedata

from query_helpers import named_document

TIME = re.compile(r"\b(\d{1,2})\s*h\s*(\d{2})\b", re.I)
# One table row: "[Từ] 08h10 [- 08h45] [(35 phút)] | cells…". / Một hàng bảng bắt đầu bằng giờ.
ROW = re.compile(r"^\s*(?:Từ\s+)?(\d{1,2}h\d{2})(?:\s*[-–]\s*(\d{1,2}h\d{2}))?\s*(?:\((\d+)\s*phút\))?\s*\|\s*(.+)$", re.I)
# The question is about a programme table. / Câu hỏi về bảng chương trình.
TABLE_ASK = re.compile(r"chương trình|bảng|lịch|\bdòng\b|\bphiên\b", re.I)
BREAK = re.compile(r"\bnghỉ\b", re.I)
# What happens, or who performs, at a time. / Hỏi nội dung hoặc người thực hiện vào một giờ.
SLOT_ASK = re.compile(r"noi dung|lam gi|thuc hien|trinh bay|truyen dat|\bai\b|phat bieu")
# Words that start a title after a person's name. / Từ mở đầu chức danh sau tên người.
TITLE = {"Ủy", "Uỷ", "Tổng", "Bí", "Phó", "Bộ", "Trưởng", "Chủ", "Thứ", "Giám", "Chánh", "Đại", "Thiếu", "Thượng", "Trung"}


def _fold(text):
    """No marks, lower case. / Bỏ dấu, chữ thường."""
    text = unicodedata.normalize("NFD", text.replace("đ", "d").replace("Đ", "D"))
    return "".join(ch for ch in text if unicodedata.category(ch) != "Mn").casefold()


def _clock(text):
    """'8h00' → '08h00'. / Chuẩn hóa giờ."""
    match = TIME.search(text)
    return f"{int(match[1]):02}h{match[2]}" if match else None


def _minutes(clock):
    """Minutes since midnight. / Số phút tính từ 0 giờ."""
    hours, minutes = clock.split("h")
    return int(hours) * 60 + int(minutes)


def _person(cell):
    """Name of the person in a 'Đồng chí <Name> <title>' cell. / Tên người trong ô thực hiện."""
    words = re.sub(r"^\s*(?:Đồng chí|đ/c)\s+", "", cell, flags=re.I).split()
    name = []
    for word in words:
        if word in TITLE or not word[:1].isupper():
            break
        name.append(word)
    return " ".join(name) if 2 <= len(name) <= 5 else cell.strip()


def table_rows(chunks):
    """Programme rows from chunks of one version, in reading order, with merged-cell continuations.
    Hàng chương trình theo thứ tự đọc, gộp cả dòng nối của ô gộp (nội dung thứ hai cùng hàng)."""
    rows = []
    for chunk in sorted(chunks, key=lambda c: c["id"]):
        raw = " ".join(chunk["raw"].split())
        match = ROW.match(raw)
        if match:
            cells = [cell.strip() for cell in match[4].split("|")]
            start, end = _clock(match[1]), _clock(match[2] or "")
            minutes = int(match[3]) if match[3] else (_minutes(end) - _minutes(start) if end else None)
            performer = cells[-1] if len(cells) > 1 else ""
            rows.append(dict(start=start, end=end, minutes=minutes, contents=[cells[0]], performer=performer,
                             person=_person(performer) if performer else "",
                             rest=not performer and bool(BREAK.search(cells[0])), ids=[chunk["id"]]))
        elif rows and "|" not in raw and rows[-1]["ids"][-1] == chunk["id"] - 1 \
                and raw.split()[:1] == rows[-1]["contents"][0].split()[:1]:
            # A merged cell's second line repeats the kind of the first ("Chuyên đề …").
            # Dòng thứ hai của ô gộp cùng loại với dòng đầu ("Chuyên đề …").
            rows[-1]["contents"].append(raw)
            rows[-1]["ids"].append(chunk["id"])
    # An open-ended last row ends nowhere; a row without end ends at the next start.
    # Hàng không có giờ kết thúc thì kết thúc ở giờ bắt đầu hàng sau.
    for row, following in zip(rows, rows[1:]):
        row["end"] = row["end"] or following["start"]
    return rows


def _row_at(rows, clock):
    """The row starting at this time. / Hàng bắt đầu lúc này."""
    return next((row for row in rows if row["start"] == clock), None)


def _label(row):
    """'08h10 - 08h45' or 'Từ 11h30'. / Nhãn giờ của hàng."""
    return f"{row['start']} - {row['end']}" if row["end"] else f"Từ {row['start']}"


def _fact(text, rows):
    """A fact citing the rows it rests on. / Dữ kiện trích các hàng làm căn cứ."""
    return (text, [cid for row in rows for cid in row["ids"]], None)


def agenda_answer(rows, question):
    """Facts answering the question from the rows; [] when the question is not about them.
    Các dữ kiện trả lời từ bảng; [] khi câu hỏi không thuộc bảng."""
    clocks = [_clock(match[0]) for match in TIME.finditer(question)]
    folded = _fold(question)
    if len(clocks) >= 2 and re.search(r"\btu\b.*\bden\b", folded):
        first, last = _minutes(clocks[0]), _minutes(clocks[1])
        by_start = bool(re.search(r"den het dong|den dong", folded))
        span = [row for row in rows if _minutes(row["start"]) >= first and (
            _minutes(row["start"]) <= last if by_start else row["end"] and _minutes(row["end"]) <= last)]
        if not span:
            return []
        if re.search(r"bao nhieu nguoi|so nguoi", folded):
            # Counting people, breaks left out; minutes summed over the working rows.
            # Đếm người, bỏ giờ nghỉ; cộng số phút của các phiên làm việc.
            work = [row for row in span if not row["rest"] and row["person"]]
            people = list(dict.fromkeys(row["person"] for row in work))
            text = f"Từ {clocks[0]} đến {clocks[1]} (không tính giờ nghỉ) có {len(people)} người thực hiện: {', '.join(people)}."
            if "phut" in folded and all(row["minutes"] is not None for row in work):
                text += f" Tổng thời gian làm việc: {sum(row['minutes'] for row in work)} phút."
            return [_fact(text, work)]
        if re.search(r"\bai\b|nguoi|phu trach|chu tri", folded) and not re.search(r"noi dung|lam gi|gi\b", folded):
            return [_fact(f"{row['start']}: " + (row["person"] or "; ".join(row["contents"])) + ".", [row]) for row in span]
        # Asking what happens: the contents of every row, with who performs them. / Hỏi nội dung: nêu nội dung từng hàng kèm người thực hiện.
        return [_fact(f"Dòng {_label(row)}: " + "; ".join(row["contents"]) +
                      (f" (thực hiện: {row['person']})" if row["person"] else "") + ".", [row]) for row in span]
    picked = [row for clock in clocks if (row := _row_at(rows, clock))]
    if clocks:
        if len(picked) != len(clocks):
            return []
        if re.search(r"ket thuc|den may gio|luc nao ket", folded):
            return [_fact(f"Phiên bắt đầu lúc {row['start']} kết thúc lúc {row['end']}." if row["end"]
                          else f"Phiên bắt đầu lúc {row['start']} không ghi giờ kết thúc.", [row]) for row in picked]
        if re.search(r"\bai\b|nguoi|phu trach|thuc hien|chu tri", folded) and not re.search(r"noi dung", folded):
            return [_fact(f"Phiên {_label(row)}: {row['performer'] or 'không ghi người thực hiện'}.", [row]) for row in picked]
        return [_fact(f"Dòng {_label(row)}: " + "; ".join(row["contents"]) +
                      (f" (thực hiện: {row['person']})" if row["person"] else "") + ".", [row]) for row in picked]
    # "<Name> bắt đầu lúc nào?" / Hỏi giờ của một người.
    if re.search(r"luc nao|may gio|thoi gian", folded):
        named = [row for row in rows if row["person"] and _fold(row["person"]) in folded]
        return [_fact(f"{row['person']} thực hiện từ {_label(row).removeprefix('Từ ')}.", [row]) for row in named]
    return []


def agenda_facts(kho, scope, question, rows=None):
    """Facts from the programme table of the named (or only) document holding one; [] otherwise.
    Dữ kiện từ bảng chương trình của tài liệu được nêu (hoặc duy nhất có bảng); không có thì []."""
    # A clock time asked with what/who happens then points at the table too. / Giờ kèm câu hỏi nội dung/ai thực hiện cũng trỏ tới bảng.
    if not scope or not (TABLE_ASK.search(question) or TIME.search(question) and SLOT_ASK.search(_fold(question))):
        return []
    chunks = list(rows.values()) if rows is not None else kho.table_chunks(scope)
    by_version = {}
    for chunk in chunks:
        if chunk["version"] in scope:
            by_version.setdefault(chunk["version"], []).append(chunk)
    # Recomputing from the cited rows may hold a single row. / Tính lại từ hàng đã trích có thể chỉ có một hàng.
    least = 1 if rows is not None else 2
    tables = {vid: parsed for vid, items in by_version.items() if len(parsed := table_rows(items)) >= least}
    named = named_document(question, scope)
    # A named document narrows the tables only when it holds one. / Tài liệu được nêu chỉ thu hẹp khi có bảng.
    if any(scope[vid]["doc"] == named for vid in tables):
        tables = {vid: parsed for vid, parsed in tables.items() if scope[vid]["doc"] == named}
    if len(tables) != 1:
        return []
    return agenda_answer(next(iter(tables.values())), question)
