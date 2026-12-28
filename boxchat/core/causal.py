"""Hỏi lý do: chỉ được trả lời khi nguồn viết THẲNG lý do/mục đích.
Cùng luật với backend/src/ai-fact-check.js: sửa một bên thì sửa cả hai."""
import re
import unicodedata

NO_REASON = "KHONG_NEU_LY_DO"
CAUSE_RULE = (
    " Câu này hỏi lý do: chỉ trả lời khi nguồn viết thẳng lý do hoặc mục đích (vì, do, nhằm, để…). "
    f'Dòng "Căn cứ …" và "Theo đề nghị …" KHÔNG phải lý do. Không có thì chỉ trả đúng chữ {NO_REASON}.'
)
_CAUSAL_Q = re.compile(r"(?<!\w)(vì sao|tại sao|do đâu|lý do|nguyên nhân|vì (lý do )?gì|nhằm (mục đích )?(gì|làm gì)|để làm gì|mục đích (gì|của))(?!\w)", re.I)
_CAUSE_MARK = re.compile(r"(?<!\w)(vì|lý do|nguyên nhân|mục đích|nhằm|bởi|để (bảo đảm|đảm bảo|phù hợp|đáp ứng|nâng cao|tăng cường|khắc phục|thực hiện)|do (yêu cầu|không còn|thay đổi|việc))(?!\w)", re.I)
_BASIS = re.compile(r"(?<!\w)(Căn cứ|Theo đề nghị)(?!\w)")  # phần căn cứ ban hành, không phải lý do


def _nfc(text):
    return unicodedata.normalize("NFC", str(text or ""))


def _words(text):
    s = unicodedata.normalize("NFD", _nfc(text).lower()).replace("đ", "d")
    return re.findall(r"[a-z0-9]+", "".join(c for c in s if unicodedata.category(c) != "Mn"))


def is_causal(question):
    return bool(_CAUSAL_Q.search(_nfc(question)))


def cause_sentences(texts):
    out = []
    for t in texts:
        for s in re.split(r"(?<=[.;])\s+", re.sub(r"\s+", " ", _nfc(t))):
            if _CAUSE_MARK.search(s) and not _BASIS.search(s):
                out.append(s)
    return out


def cause_supported(answer, causes, question):
    """Mỗi câu của câu trả lời phải lấy phần lớn chữ (trừ chữ của câu hỏi) từ MỘT câu nêu lý do."""
    asked = set(_words(question))
    have = [set(_words(c)) for c in causes]
    for line in re.split(r"(?<=[.;])\s+|\n+", re.sub(r"\[[^\]]*\]", "", str(answer or ""))):
        mine = {w for w in _words(line) if len(w) > 1 and w not in asked}
        if mine and not any(len(mine & h) / len(mine) >= 0.6 for h in have):
            return False
    return True
