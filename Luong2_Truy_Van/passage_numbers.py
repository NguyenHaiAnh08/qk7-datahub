"""Numbers in the passages the user cites by their opening words: count, list in order, and the common ones.
Số trong các vế người hỏi dẫn bằng vài chữ đầu: đếm, liệt kê theo thứ tự và chỉ ra số trùng giữa các nguồn.

Each passage is located on its own (passage_quotes), so the numbers come from the source text, never the model.
Mỗi vế được định vị riêng (passage_quotes), nên các số lấy từ nguyên văn nguồn, không do model sinh.
"""
import re

from passage_quotes import _unquoted, cited_openings, passage_facts

# A number group: digits joined by . , / – - (dates, ranges, thousands), with an optional %.
# Cụm số: chữ số nối bằng . , / – - (ngày, khoảng, hàng nghìn), có thể kèm %.
NUMBER = re.compile(r"\d+(?:[.,/–-]\d+)*%?")
# The question asks about the numbers of the cited passages. / Câu hỏi hỏi về các số của vế được dẫn.
NUMBER_ASK = re.compile(r"(?:các|mọi|những)\s+(?:con\s+)?số\b|cụm\s+số|bao nhiêu\s+(?:con\s+)?số", re.I)
# Filling blanks ("điền … vào") is a different task. / Điền số vào chỗ trống là việc khác.
FILL = re.compile(r"\bđiền\b", re.I)


def number_facts(kho, scope, question, rows=None):
    """One fact per cited passage with its numbers, then the common ones; [] when not such a question.
    Mỗi vế một dữ kiện kèm các số, rồi các số trùng; [] nếu không phải câu hỏi loại này."""
    plain = _unquoted(question)
    if not NUMBER_ASK.search(plain) or FILL.search(plain):
        return []
    asks = cited_openings(question, other=True)
    if not asks:
        return []
    passages = passage_facts(kho, scope, question, rows, asks)
    if len(passages) != len(asks):
        return []
    facts, found = [], []
    for ask, (text, sources, _) in zip(asks, passages):
        numbers = NUMBER.findall(text)
        found.append(numbers)
        listed = ", ".join(numbers) if numbers else "không có số nào"
        facts.append((f"Vế “{ask['opening']}…” có {len(numbers)} cụm số: {listed}.", sources, None))
    if len(found) > 1:
        # Common numbers keep the order of the first source. / Số trùng giữ thứ tự của nguồn đầu.
        common = [n for n in dict.fromkeys(found[0]) if all(n in other for other in found[1:])]
        ids = list(dict.fromkeys(cid for _, sources, _ in passages for cid in sources))
        facts.append((f"Số trùng giữa các nguồn: {', '.join(common)}." if common
                      else "Không có số trùng giữa các nguồn.", ids, None))
    return facts
