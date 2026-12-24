"""Find where an OCR line stands in the reference page, and a reviewer who types what the page really says.
Tìm vị trí một dòng OCR trong trang chuẩn, và người duyệt mô phỏng gõ đúng nội dung in trên trang.

The simulated reviewer uses the hand-checked reference, never an OCR score. Results after it measure "a careful person
answered every card"; they are reported apart from what the machine did alone.
Người duyệt mô phỏng dùng bản chuẩn chép tay, không bao giờ dùng điểm OCR. Kết quả sau bước này đo tình huống "một người
cẩn thận đã trả lời mọi thẻ" và được báo riêng với phần máy tự làm.
"""
import json

import numpy as np

from metrics import normalize

FAR = .45    # More edits than this share of the line: the text is not on the page. / Sai quá tỷ lệ này: chữ không có trên trang.


def _best_end(query, text):
    """(edits, end) of the piece of `text` closest to `query`. / (số sửa, vị trí cuối) của đoạn trong `text` gần `query` nhất."""
    letters = np.frombuffer(text.encode("utf-32-le"), np.uint32)
    steps = np.arange(len(letters) + 1)
    row = np.zeros(len(letters) + 1, int)
    for char in query:
        new = row + 1
        new[1:] = np.minimum(new[1:], row[:-1] + (letters != ord(char)))
        row = np.minimum.accumulate(new - steps) + steps
    return int(row.min()), int(row.argmin())


def locate(line, page_text):
    """The reference words printed where `line` was read, or None. / Các từ chuẩn in tại chỗ `line` được đọc, hoặc None."""
    line, page_text = normalize(line), normalize(page_text)
    if not line or not page_text:
        return None
    edits, end = _best_end(line, page_text)
    if edits > FAR * len(line):
        return None
    start = end - _best_end(line[::-1], page_text[:end][::-1])[1]
    # Whole words only. / Chỉ lấy trọn từ.
    while 0 < start < len(page_text) and page_text[start - 1] != " " and page_text[start] != " ":
        start -= 1
    while end < len(page_text) and page_text[end - 1:end] != " " and page_text[end] != " ":
        end += 1
    return page_text[start:end].strip() or None


def table_answer(card, labels):
    """Use a manually aligned grid, never infer row spans from damaged text.
    Chỉ dùng lưới đã gióng thủ công, không suy hàng gộp từ chữ bị lỗi."""
    if not isinstance(labels, list) or not labels or not all(
            isinstance(row, list) and row and all(isinstance(t, str) for t in row) for row in labels):
        return None
    cells = card["table_cells"]
    expected = {(i, j): text for i, row in enumerate(labels) for j, text in enumerate(row)}
    keys = [(c["row"], c["column"]) for c in cells]
    if len(keys) != len(expected) or set(keys) != expected.keys():
        return None
    return dict(cells=[dict(row=i, column=j, text=expected[i, j]) for i, j in keys])


def review_all(data, reference_for, *, cell_reference=None, skipped=None):
    """Answer every PENDING card of each newest waiting version from its reference; returns [(version, new version, cards)].
    `reference_for(sha, name)` gives {page: text} or None. / Trả lời mọi thẻ PENDING của phiên bản mới nhất theo bản chuẩn."""
    from contextlib import closing
    from Luong1_Nap_Tai_Lieu.duyet import approve_many
    from Luong1_Nap_Tai_Lieu.index import connect

    done = []
    with closing(connect(data)) as db:
        waiting = db.execute("SELECT id,sha,name FROM versions v WHERE status='NEEDS_REVIEW' AND id=(SELECT max(id) FROM versions WHERE doc=v.doc)").fetchall()
        for version, sha, name in waiting:
            pages = reference_for(sha, name)
            if not pages:
                continue
            decisions = []
            for page, reviews in db.execute("SELECT page,reviews FROM extraction_pages WHERE version=? ORDER BY page", (version,)).fetchall():
                cards = json.loads(reviews)
                tables = sum(bool(c.get("table_cells")) for c in cards)
                for index, card in enumerate(cards):
                    if card.get("status") == "PENDING":
                        if card.get("table_cells") and cell_reference is not None:
                            # A page key cannot identify multiple tables. / Số trang không phân biệt nhiều bảng.
                            labels = cell_reference.get("pages", {}).get(str(page))
                            matched = tables == 1 and cell_reference.get("sha256") == sha
                            answer = table_answer(card, labels) if matched else None
                            if answer is None:
                                if skipped is not None:
                                    skipped.append(dict(page=page, index=index, reason="ambiguous_or_unmatched_grid"))
                                continue
                        elif page in pages:
                            answer = _answer(card, pages[page])
                        else:
                            continue
                        decisions.append(dict(page=page, index=index, **answer))
            if decisions:
                done.append((version, approve_many(db, version, decisions), len(decisions)))
    return done


def _answer(card, page_text):
    """What a careful person would type for this card. / Nội dung người cẩn thận sẽ gõ cho thẻ này."""
    cells = card.get("table_cells")
    if cells:
        return dict(cells=[dict(row=c["row"], column=c["column"], text=locate(c.get("text", ""), page_text) or c.get("text", "")) for c in cells])
    found = [locate(r.get("text", ""), page_text) for r in card.get("readings", [])]
    text = max((t for t in found if t), key=len, default=None)
    # Ink that is not on the reference page is a stamp, a stroke or a page number. / Nét mực không có trong bản chuẩn là dấu, nét tay hoặc số trang.
    return dict(text=text) if text else dict(no_content=True)
