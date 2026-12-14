"""Plan retrieval and preserve explicit filters separately from dates in questions. / Lập kế hoạch truy xuất, tách bộ lọc rõ ràng khỏi ngày nhắc trong câu hỏi."""
from dataclasses import dataclass
from datetime import date
import re

from query_helpers import DOCUMENT_QUERY, content_terms, document_words, named_document
from session_context import session_question
from ask_split import split_asks

AS_OF = re.compile(
    r"(?:tính đến|tại thời điểm|có hiệu lực(?: vào| tại)?|còn hiệu lực(?: vào| tại)?)\s+"
    r"(?:ngày\s+)?(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})\b", re.I
)


@dataclass(frozen=True)
class QueryPlan:
    question: str
    mode: str
    parts: tuple
    as_of: date | None
    comparison: bool
    overview: bool
    entities: tuple = ()
    required_fields: tuple = ()
    intent: str = "search"

    @classmethod
    def build(cls, question, mode, image=None, scope=None):
        terms = document_words(question)
        compare = bool(re.search(r"\b(?:so sanh|so voi|doi chieu)\b", terms))
        if mode == "auto":
            if image:
                mode = "mixed" if compare or "trong kho" in terms else "image"
            else:
                mode = "count" if re.search(DOCUMENT_QUERY, question, re.I) else "search"
        match = AS_OF.search(question)
        as_of = None
        if match:
            stamp = match[1]
            try:
                as_of = (date(*map(int, reversed(stamp.split("/")))) if "/" in stamp
                         else date.fromisoformat(stamp))
            except ValueError as exc:
                raise ValueError("Ngày tra cứu hiệu lực không hợp lệ: " + stamp) from exc
        elif re.search(r"\b(?:hien hanh|dang co hieu luc)\b", terms):
            as_of = date.today()
        overview = bool(re.search(
            r"tom tat|tong quan|tong quat|khai quat|noi dung chinh|noi dung co ban|"
            r"co noi dung gi|noi ve gi|trinh bay gi", terms
        ))
        separator = r"(?<=\?)\s+|\s*;\s*"
        parts = [part.strip() for part in re.split(separator, question) if part.strip()]
        if len(parts) == 1 and not compare:
            # "bao nhiêu … và ai …?" asks twice: each ask gets its own retrieval. / Hỏi hai lần: mỗi vế được truy xuất riêng.
            parts = list(split_asks(question))
        if compare and len(parts) == 1:
            sides = re.split(r"\s+(?:so với|với)\s+", question, flags=re.I)
            if len(sides) == 1 and scope:
                # Split on “và” only when both sides identify different documents. / Chỉ tách tại và khi hai phía chỉ hai tài liệu khác nhau.
                for match in re.finditer(r"\s+và\s+", question, re.I):
                    left, right = question[:match.start()], question[match.end():]
                    first, second = named_document(left, scope), named_document(right, scope)
                    if first and second and first != second:
                        sides = [left, right]
                        break
            parts = sides
        parts=tuple(dict.fromkeys(parts))
        entities=tuple(dict.fromkeys(name for part in parts if scope and (name:=named_document(part,scope))))
        return cls(question,mode,parts,as_of,compare,overview,entities,tuple(field_types(p) for p in parts),
                   "overview" if overview else "compare" if compare else mode)


def field_types(question):
    """Recognize typed requested fields / Nhận diện loại trường cần trả lời."""
    text=document_words(question)
    patterns={
        'numeric':r'\b(?:bao nhieu|ty le|chenh lech|may nguoi|may don vi)\b',
        'temporal':r'\b(?:khi nao|may gio|ngay nao|khung gio|ngay thang nam nao|thoi han|thoi diem)\b',
        'location':r'\b(?:o dau|dia diem|dia chi)\b',
        'person':r'\b(?:ai ky|nguoi nao|ai phu trach|ai chi dao|co quan nao|don vi nao)\b',
    }
    return tuple(name for name,pattern in patterns.items() if re.search(pattern,text))


def field_covered(field,text):
    """Check value shape, never treat keyword hit as field completion.
    Kiểm dạng giá trị; không xem khớp từ khóa là đã trả đủ trường.
    """
    from claim_support import CLOCK, DATE
    value=document_words(text)
    if field=='numeric':
        # A heading number alone is not a measurement / Số đề mục không phải số liệu.
        cleaned=re.sub(r'^\s*(?:Dieu|Điều|Khoản|Mục)?\s*\d+[.)]\s*','',text,flags=re.I)
        return bool(re.search(r'\d',cleaned))
    if field=='temporal':
        return bool(CLOCK.search(text) or DATE.search(text) or re.search(r'\b(?:\d+ (?:ngay|thang|nam|gio|phut)|ke tu ngay|thu hai|thu ba|thu tu|thu nam|thu sau|thu bay|chu nhat|ngay ky)\b',value))
    if field=='location':
        return bool(re.search(r'\b(?:tai|dia diem|dia chi|tru so|hoi truong|phong hop)\b',value))
    if field=='person':
        return bool(re.search(r'\b(?:co quan|don vi|van phong|ban |bo |cuc |dai |dong chi|ong |ba )',value) or re.search(r'\b[A-ZÀ-ỸĐ][^\W\d_]+(?:\s+[A-ZÀ-ỸĐ][^\W\d_]+){1,5}\b',text))
    return True


def unanswered_parts(parts, evidence, claims):
    """Give each requested part its own relevant claim rather than reusing a retrieval hit. / Mỗi vế cần một ý liên quan riêng, không dùng lại một kết quả truy xuất thay câu trả lời."""
    scores = []
    for index, part in enumerate(parts):
        anchors = set(evidence.get(part, ()))
        terms = content_terms(part)
        for cid, (text, ids) in enumerate(claims):
            overlap = len(terms & content_terms(text))
            fields = field_types(part)
            # A typed ask may be answered from a gathered section passage, not only its own hits, when the claim holds the value and shares two terms.
            # Vế có kiểu có thể được trả lời từ đoạn thu theo mục, không chỉ kết quả truy xuất riêng, khi ý chứa giá trị và trùng hai từ.
            anchored = anchors.intersection(ids) or (fields and overlap >= 2)
            if anchored and (not terms or overlap) and all(field_covered(field, text) for field in fields):
                scores.append((-overlap, index, cid))
    answered, used = set(), set()
    for _, index, cid in sorted(scores):
        # A claim holding the asked typed value (a count, a date) may answer several asks.
        # Ý chứa đúng giá trị có kiểu được hỏi (số lượng, ngày) có thể trả lời nhiều vế.
        typed = bool(field_types(parts[index]))
        if index not in answered and (typed or cid not in used):
            answered.add(index)
            used.update(() if typed else (cid,))
    return [part for index, part in enumerate(parts) if index not in answered]


def claim_relevant(question, claim, rows):
    """Check question intent before publishing a verified claim / Kiểm tra đúng trọng tâm trước khi phát."""
    from query_helpers import SOURCE_CODE
    from claim_support import CLOCK, DATE
    text=SOURCE_CODE.sub('',claim[0]); q=document_words(question)
    proof=' '.join(rows[cid]['raw'] for cid in claim[2] if cid in rows)
    words=document_words(text+' '+proof)
    terms=content_terms(question)-{'chuong','trinh','chuyen','bao','cao','van','ban','ghi','noi','dung','con','cap','cong','bo'}
    if terms and not terms.intersection(content_terms(text+' '+proof)):
        # A year may be the requested value even without repeating the question noun.
        # Năm ghi nhận là giá trị cần tìm, không nhất thiết lặp từ khóa câu hỏi.
        if not (('year' in q.split() or 'nam nao' in q) and re.search(r'\b(?:19|20)\d{2}\b',text) and re.search(r'\b(?:recorded|ghi nhan)\b',words)):return False
    if not all(field_covered(field,text) for field in field_types(question)):return False
    if 'khung gio' in q:
        if not CLOCK.search(text):return False
        if 'bat dau' in q and 'ket thuc' in q and len(CLOCK.findall(text))<2:return False
    if re.search(r'\b(?:ngay nao|ngay thang nam nao|ngay ban hanh)\b',q) and not DATE.search(text):return False
    if 'khoa nao' in q and not re.search(r'\bkhóa\s+(?:[IVXLCDM]+|\d+)\b',text,re.I):return False
    if 'thich ung' in q and 'hien tuong gi' in q and 'thich ung voi' not in words:return False
    if 'ky hieu' in q or 'so hieu' in q:
        if not re.search(r'\d+[-/][A-ZĐ]+(?:[-/][A-ZĐ]+)*',text,re.I):return False
    return True
