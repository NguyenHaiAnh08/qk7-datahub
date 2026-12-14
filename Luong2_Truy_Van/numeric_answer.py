"""Answer explicit counts from complete statements / Trả số lượng từ câu nguồn đầy đủ."""
import re


def numeric_answer(kho,scope,items,question):
    """Return a unique exact statement, never a loose number / Trả câu duy nhất, không nhặt số rời."""
    from query_helpers import content_terms,document_words
    from claim_support import canonical
    q=document_words(question)
    if not re.search(r'\b(?:may|bao nhieu) (?:noi dung|nguoi|don vi|giay phep|nhom|nhiem vu)\b',q):return []
    if re.search(r'\b(?:so sanh|chenh lech|tong cong|ty le|neu|ngoai tru|khong|chua)\b',q) or question.count('?')>1 or ';' in question:return []
    count=re.search(r'\b(?:may|bao nhieu) (noi dung|nguoi|don vi|giay phep|nhom|nhiem vu)\b',q)[1]
    terms=content_terms(question)-{'may','bao','nhieu','la','co','tong','so'}
    versions={item['version'] for item in items}
    # Multiple document topics stay ambiguous / Không tự chọn khi có nhiều chủ đề tài liệu.
    named=[vid for vid in versions if vid in scope and
           len(terms & content_terms(scope[vid].get('name','')))>=3]
    if len(scope)==1: named=list(scope)
    if len(named)!=1:return []
    version=named[0]
    rows=kho.chunks([item['id'] for item in items if item['version']==version],scope)
    needed=terms-content_terms(scope[version].get('name',''))
    found={}
    for cid,row in rows.items():
        raw=row['raw'].strip();folded=document_words(raw)
        # Keep qualifications and subject in the complete source / Giữ điều kiện và chủ thể trong nguyên câu.
        if not re.search(r'\b\d+\s+'+count+r'\b',folded):continue
        if needed and len(needed & content_terms(raw))<max(2,len(needed)*.6):continue
        if len(raw)>700 or not raw.endswith(('.',':',';')):continue
        found.setdefault(canonical(raw),(raw,[cid],('explicit_count',raw)))
    return list(found.values()) if len(found)==1 else []
