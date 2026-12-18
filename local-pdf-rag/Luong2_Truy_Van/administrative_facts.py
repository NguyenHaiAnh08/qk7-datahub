"""Typed administrative field extraction / Truy xuất dữ kiện hành chính theo loại khối."""
from dataclasses import dataclass
import json
import re

# Local import avoids a cycle with query_helpers / Import cục bộ tránh vòng phụ thuộc.
FIELDS = {
    'document_number': r'\b(?:so hieu|ky hieu|so van ban|so quyet dinh|so ke hoach|van ban so bao nhieu)\b',
    'issuer': r'\b(?:co quan ban hanh|don vi ban hanh|ai ban hanh|ban hanh boi)\b',
    'issued_place_date': r'\b(?:ngay ban hanh|ban hanh ngay nao|ban hanh khi nao|ngay ky|ky ngay nao)\b',
    'signature_name': r'\b(?:ai ky|nguoi ky|ho ten nguoi ky|chu ky cua ai)\b',
    'signature': r'\b(?:chuc vu nguoi ky|nguoi ky giu chuc vu)\b',
    'recipients': r'\b(?:noi nhan|gui cho nhung ai|gui cho ai)\b',
    'notes': r'\b(?:ghi chu|chu thich)\b',
    'subject': r'\b(?:trich yeu|tieu de trich yeu)\b',
    'national_heading': r'\b(?:quoc hieu|tieu de dang)\b',
    'motto': r'\b(?:tieu ngu|quoc ngu)\b',
}


@dataclass(frozen=True)
class AdministrativeFact:
    """The exact source remains the value / Giá trị giữ nguyên văn nguồn."""
    subject: str
    predicate: str
    value: str
    source_ids: tuple[int, ...]

    def legacy(self):
        """Adapt to the established fact pipeline / Tương thích pipeline dữ kiện hiện tại."""
        return self.value, list(self.source_ids), (self.subject,self.predicate,self.value)


def administrative_facts(kho, scope, question):
    """Answer explicit field requests only within a single authorized document.
    Chỉ trả trường được hỏi rõ trong một tài liệu đã cấp quyền.
    """
    from query_helpers import document_words
    text=document_words(question)
    if len(scope)!=1 or re.search(r'\b(?:so sanh|doi chieu|phan tich|giai thich|tai sao|vi sao|hieu luc|thoi han)\b',text):
        return []
    fields=[role for role,pattern in FIELDS.items() if re.search(pattern,text)]
    if not fields: return []
    # Do not let a direct fact answer bypass additional unsupported subquestions.
    # Không bỏ qua vế bổ sung ngoài các trường hành chính.
    if question.count('?')>1 or ';' in question or re.search(r'\b(?:noi dung chinh|muc dich|bao nhieu nguoi|o dau|khi nao)\b',text) and 'issued_place_date' not in fields:
        return []
    if re.search(r'\bchuc vu nguoi ky\b',text) and not re.search(r'\b(?:ho ten|ai ky)\b',text):
        fields=[f for f in fields if f!='signature_name']
    version,=scope
    doc=scope[version]['doc']
    result=[]
    for role in fields:
        rows=kho.db.execute("""SELECT id,raw,evidence FROM chunks WHERE version=?
            AND json_extract(evidence,'$.block_role')=? ORDER BY id LIMIT 33""",(version,role)).fetchall()
        if not rows or len(rows)>32: return []
        parents={json.loads(r[2]).get('parent_id') for r in rows}
        # Multiple physical blocks are not silently resolved by first match.
        # Không tự lấy kết quả đầu khi có nhiều khối nguồn cùng loại.
        if len(parents)!=1 or None in parents: return []
        for cid,raw,_ in rows:
            if not raw.strip(): return []
            result.append(AdministrativeFact(doc,role,raw,(cid,)))
    ids={cid for fact in result for cid in fact.source_ids}
    if set(kho.chunks(ids,scope))!=ids: return []
    return [fact.legacy() for fact in result]
