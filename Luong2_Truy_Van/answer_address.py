"""How an answer opens: address the reader as "đồng chí" and lead from the request to what was found.
Cách mở đầu câu trả lời: xưng hô "đồng chí" và dẫn từ yêu cầu của người hỏi đến nội dung tìm được.

The model writes the lead-in; it is kept only when it carries no figure or name the question did not give,
because it is the one line published without a source check. Without one, a lead-in is built from the question.
Câu dẫn do model viết; chỉ giữ khi không có số liệu hay tên riêng mà câu hỏi chưa nêu, vì đây là dòng duy nhất
được đăng mà không đối chiếu nguồn. Không có câu dẫn hợp lệ thì dựng câu dẫn từ câu hỏi.
"""
import re

from answer_composer import soften
from language_core.vietnamese_syllables import fold

SOURCE_CODE = re.compile(r"\[(\d+|IMG)\]")
ADDRESSED = re.compile(r"^\s*(?:thưa\s+)?đồng chí\b", re.I)
NOTHING = re.compile(r"^\s*(?:chưa|không|phạm vi tài liệu đã thay đổi)\b", re.I)   # Nothing found or notice: no lead to content / Không tìm thấy hoặc thông báo: không dẫn tới nội dung.
OWN_WORDS = {"đồng", "chí", "tôi", "thưa", "theo", "về", "dưới", "sau", "trong"}  # May be capitalised / Có thể viết hoa.
LONGEST = 300   # A lead-in is one short sentence / Câu dẫn là một câu ngắn.


def lead_in(line, question):
    """The model's lead-in line, or None when it is not one or adds facts. / Câu dẫn của model, hoặc None nếu không phải hoặc thêm dữ kiện."""
    text = re.sub(r"^\s*(?:[-*+]|#{1,6})\s*", "", line).strip()
    if not text or SOURCE_CODE.search(text) or "đồng chí" not in text.casefold() or len(text) > LONGEST:
        return None
    asked, known = question.casefold(), fold(question)
    for token in re.findall(r"\w+", text):
        # Figures and capitalised names must come from the question. / Số liệu và tên viết hoa phải có trong câu hỏi.
        if any(ch.isdigit() for ch in token) and token.casefold() not in asked:
            return None
        if token[:1].isupper() and token.casefold() not in OWN_WORDS and fold(token) not in known:
            return None
    return text if text.endswith((":", ".", "…")) else text + ":"


def request_lead(question):
    """Lead-in from the question when the model gave none. / Câu dẫn dựng từ câu hỏi khi model không viết."""
    asked = " ".join(question.split()).rstrip(" ?.!")
    return f"Về nội dung đồng chí hỏi: “{asked}”, tôi tìm được trong tài liệu như sau:"


def address(value, question, lead=None):
    """Open the first answer block with the address and lead-in. / Mở đầu khối trả lời đầu tiên bằng lời xưng hô và câu dẫn."""
    if ADDRESSED.match(value):
        return value
    if NOTHING.match(value) or not question.strip():
        return "Thưa đồng chí, " + soften(value)
    return (lead or request_lead(question)) + "\n\n" + value
