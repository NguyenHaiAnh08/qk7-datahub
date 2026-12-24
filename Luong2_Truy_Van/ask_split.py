"""Split a combined question into its asks, e.g. "bao nhiêu … và ai ký …?".
Tách câu hỏi gộp thành từng vế hỏi, ví dụ "bao nhiêu … và ai ký …?".

Only a "và" with an ask on both sides splits; a "và" inside one topic ("trong nước và thế giới") does not.
Chỉ tách tại "và" khi cả hai phía đều có từ hỏi; "và" nằm trong một chủ đề ("trong nước và thế giới") thì không.
"""
import re

from query_helpers import document_words

# Ask cues on diacritic-free words. / Từ hỏi trên chữ đã bỏ dấu.
ASK = re.compile(r"\b(?:bao nhieu|may|ai|khi nao|luc nao|ngay nao|nam nao|thang nao|o dau|nhung gi|nhung nao|"
                 r"la gi|gom nhung|ra sao|the nao|nao|gi)\b")
JOIN = re.compile(r"\s+và\s+", re.I)
# A second ask pointing back at the first ("đó là những … nào") shares its subject. / Vế sau chỉ lại vế trước thì cùng chủ đề.
ANAPHOR = re.compile(r"^(?:do|chung|no|ho)\b|^(?:cac|nhung)\s+(?:\S+\s+){0,2}do\b")


def split_asks(question):
    """The question's asks; the second keeps the first's subject for retrieval.
    Các vế hỏi của câu; vế sau giữ chủ đề của vế trước để truy xuất."""
    for match in JOIN.finditer(question):
        # The comma before "và" belongs to neither ask (Q05). / Dấu phẩy trước "và" không thuộc vế nào (Q05).
        left, right = question[:match.start()].strip().rstrip("?,;: "), question[match.end():].strip().rstrip("?").strip()
        if (left and right and ASK.search(document_words(left)) and ASK.search(document_words(right))
                and not ANAPHOR.search(document_words(right))):
            return left + "?", right[:1].upper() + right[1:] + f" ({left})?"
    return (question,)


def multi_ask(question):
    """Whether a question asks more than once ("bao nhiêu … và … nào"), split or not.
    Câu hỏi có hỏi nhiều lần hay không ("bao nhiêu … và … nào"), dù có tách vế hay không."""
    return any(ASK.search(document_words(question[:m.start()])) and ASK.search(document_words(question[m.end():]))
               for m in JOIN.finditer(question))
