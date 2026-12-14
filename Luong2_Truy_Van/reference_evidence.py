"""Passages a question names exactly: "Điều 13", "Khoản 2", "quan điểm thứ 2".
Đoạn mà câu hỏi gọi đích danh: "Điều 13", "Khoản 2", "quan điểm thứ 2".

Retrieval ranks by meaning and may miss the numbered passage; this finds it by its label.
Truy xuất xếp theo ngữ nghĩa có thể bỏ sót đoạn được đánh số; phần này tìm theo nhãn của nó.
"""
import re

from evidence import check_evidence
from query_helpers import document_words

VERSIONS = 3        # Documents searched: those of the top hits. / Số tài liệu được tìm: các tài liệu của kết quả đầu.
HITS = 8            # Top hits whose documents are searched. / Số kết quả đầu dùng để chọn tài liệu.
MATCHES = 3         # Passages kept per reference. / Số đoạn giữ cho mỗi tham chiếu.
OPENING = 40        # A label within these characters opens the passage. / Nhãn nằm trong số ký tự này là mở đầu đoạn.
WORDS = {"nhat": 1, "mot": 1, "hai": 2, "ba": 3, "tu": 4, "bon": 4, "nam": 5, "sau": 6, "bay": 7, "tam": 8,
         "chin": 9, "muoi": 10}
NUMBER = r"\d+|" + "|".join(WORDS)
# Labels on diacritic-free text. / Nhãn trên chữ đã bỏ dấu.
LABEL = re.compile(r"\b(dieu|khoan|chuong|phan|phu luc)\s+(\d+|[ivxlc]+)\b")
ORDINAL = re.compile(rf"\b((?:[a-z]+\s+){{0,3}}[a-z]+)\s+thu\s+({NUMBER})\b")
HEAD = 2            # Words naming the point, e.g. "quan điểm" in "quan điểm chỉ đạo thứ nhất". / Số từ gọi tên ý.
SKIP = {"cua", "va", "la", "cac", "nhung", "ve", "theo", "o", "tai"}


def _value(token):
    """2 for "2" or "hai". / 2 cho "2" hoặc "hai"."""
    return int(token) if token.isdigit() else WORDS.get(token)


def references(question):
    """Patterns for the passages the question names. / Mẫu tìm các đoạn câu hỏi gọi tên."""
    text = document_words(question)
    found = [re.compile(rf"\b{label}\s+{number}\b(?![.,]?\d)") for label, number in LABEL.findall(text)]
    for noun, number in ORDINAL.findall(text):
        # The phrase starts after the last linking word; its head may be followed by other words.
        # Cụm bắt đầu sau từ nối cuối cùng; phần đầu cụm có thể có thêm từ phía sau.
        words = noun.split()
        while any(word in SKIP for word in words):
            words = words[[index for index, word in enumerate(words) if word in SKIP][-1] + 1:]
        value = _value(number)
        if words and value:
            spoken = "|".join(word for word, n in WORDS.items() if n == value)
            found.append(re.compile(rf"\b{' '.join(words[:HEAD])}(?:\s+[a-z]+){{0,2}}\s+thu\s+(?:{value}|{spoken})\b"))
    return found


def reference_items(kho, hits, question):
    """Passages carrying each named label in the hits' documents; a passage opening with it comes first.
    Các đoạn mang nhãn được gọi trong tài liệu của kết quả tìm kiếm; đoạn mở đầu bằng nhãn đứng trước."""
    patterns = references(question)
    if not patterns or not hits:
        return []
    versions = list(dict.fromkeys(item["version"] for item in hits[:HITS]))[:VERSIONS]
    rows = []
    for version in versions:
        lines = kho.db.execute("SELECT id, page, raw FROM chunks WHERE version=? ORDER BY id", (version,)).fetchall()
        for pattern in patterns:
            matches = [(match.start() > OPENING, cid, page, raw) for cid, page, raw in lines
                       if (match := pattern.search(document_words(raw)))]
            rows += [dict(id=cid, version=version, page=page, text=raw) for *_, cid, page, raw in sorted(matches)[:MATCHES]]
    rows = list({row["id"]: row for row in rows}.values())
    return [dict(item, focus=True, reference=True) for item in check_evidence(kho, rows)[0]] if rows else []
