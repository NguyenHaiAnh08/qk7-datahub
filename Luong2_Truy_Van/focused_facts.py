"""Resolve explicit source relations deterministically. / Trả dữ kiện rõ ràng theo câu hỏi, không suy luận từ từ khóa rời rạc."""


import re
from unicodedata import normalize

NUMBER = r'\d{1,6}\s*[-/]\s*[A-ZĐ]{1,12}(?:\s*[-/]\s*[A-ZĐ]{1,12})+'
DATE = r'(?:ngày\s+)?\d{1,2}(?:\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}|\s+tháng\s+\d{1,2}\s+năm\s+\d{4})'
REF = re.compile(r'\b(Nghị quyết|Kết luận|Quyết định|Kế hoạch|Chỉ thị)\s+(?:số\s+)?('+NUMBER+r')', re.I)
BAD = re.compile(r'\b(?:không|chưa|giả định|dự kiến|ví dụ|nếu|ngoại trừ|trừ trường hợp)\b',re.I)


def focused_facts(kho, scope, items, question):
    """Resolve only supported single fields; conflicts abstain / Chỉ trả trường rõ, từ chối mâu thuẫn."""
    from query_helpers import document_words as fold
    q=fold(question)
    if question.count('?')>1 or ';' in question or re.search(r'\b(?:so sanh|doi chieu|phan tich|vi sao|tai sao|hieu luc|thay the|ngoai le|dieu kien|bao nhieu)\b',q):
        return []
    date_query=bool(re.search(r'\b(?:ban hanh ngay nao|ban hanh khi nao|ghi ngay thang nam nao|ngay ban hanh)\b',q))
    code_query=bool(re.search(r'\b(?:ky hieu|so hieu)\b',q)) and 'nghi quyet' in q
    term_query='ban chap hanh trung uong' in q and 'khoa nao' in q and 'ket luan' in q
    climate_query='thich ung' in q and bool(re.search(r'\b(?:hien tuong gi|voi gi)\b',q))
    schedule_query='khung gio' in q and ('bat dau' in q and 'ket thuc' in q or 'bao cao' in q and 'chuyen de' in q)
    if sum((date_query,code_query,term_query,climate_query,schedule_query))!=1:return []
    # Do not bypass a second requested field / Không bỏ qua vế hỏi thứ hai.
    if not schedule_query and re.search(r'\bva\b',q):return []
    requested_number=re.search(r'\b(?:so|nghi quyet|ket luan|quyet dinh|ke hoach|chi thi)\s+(\d+)\b',q)
    explicit_code=re.search(NUMBER,question,re.I)
    if date_query and not (requested_number or explicit_code):return []
    environment='moi truong' in q
    # All candidates are reloaded through authorized chunks, not model-provided text.
    # Nạp lại nguồn có quyền, không sử dụng nội dung model tự khai.
    rows=kho.chunks([r['id'] for r in items if 'id' in r],scope)
    if schedule_query:return schedule_facts(rows,question)
    found={}
    for cid,row in rows.items():
        raw=normalize('NFC',row['raw']); text=' '.join(raw.split()); folded=fold(text)
        if environment and 'moi truong' not in folded:continue
        if BAD.search(text):continue
        if date_query or code_query:
            for match in REF.finditer(text):
                kind,code=match.groups()
                if explicit_code and re.sub(r'\s+','',code).casefold()!=re.sub(r'\s+','',explicit_code.group()).casefold():continue
                if requested_number and re.match(r'\d+',code).group()!=requested_number[1]:continue
                if 'nghi quyet' in q and fold(kind)!='nghi quyet':continue
                if date_query:
                    # Bind the date directly to this reference, not another date in the same paragraph.
                    # Ngày phải đứng trực tiếp sau số hiệu, không lấy ngày của văn bản khác.
                    m=re.match(r'\s*[,;]?\s*(?:ban hành\s+)?('+DATE+r')\b',text[match.end():],re.I)
                    if not m:continue
                    value=re.sub(r'^ngày\s+','',m[1],flags=re.I)
                    key=(fold(kind),fold(code),fold(value)); answer=f'{kind} số {code} được ghi ngày {value}.'
                else:
                    if 'tong ket' in q and not re.search(r'tong ket(?: \d+ nam)?(?: viec)?(?: thuc hien)?\s*$',fold(text[:match.start()])):continue
                    key=(fold(kind),fold(code));answer=f'Ký hiệu nghị quyết được đề cập là {code}.'
                found.setdefault(key,(answer,[cid],key))
        elif term_query and 'ket luan' in folded:
            # Require the same clause to bind the issuing body to the conclusion.
            # Cùng mệnh đề phải gắn cơ quan với kết luận.
            for m in re.finditer(r'Kết luận(?:\s+(?:số\s+)?'+NUMBER+r')?(?:\s*[,;]?\s*'+DATE+r')?\s+của\s+Ban Chấp hành Trung ương\s+khóa\s+([IVXLCDM]+|\d+)\b',text,re.I):
                value=m[1];key=('term',value.casefold());found.setdefault(key,(f'Kết luận được nêu là của Ban Chấp hành Trung ương khóa {value}.',[cid],key))
        elif climate_query:
            for m in re.finditer(r'\bchủ động\s+thích ứng\s+với\s+([^,.;:!?]{2,100})',text,re.I):
                value=m[1].strip();
                if len(value.split())>12 or re.search(r'\b(?:và|hoặc|khi|để|nhằm)\b',value,re.I):continue
                key=('adapt',fold(value));found.setdefault(key,(f'Chuyên đề đề cập việc chủ động thích ứng với {value}.',[cid],key))
    return list(found.values()) if len(found)==1 else []


def schedule_facts(rows,question):
    """Bind hours to the explicitly stated subject or contiguous agenda lines.
    Gắn khung giờ với đúng chủ thể hoặc dòng lịch liền kề.
    """
    from claim_support import CLOCK
    from query_helpers import document_words as fold, agenda_links
    q=fold(question); found={}
    if 'bat dau' in q and 'ket thuc' in q:
        for cid,row in rows.items():
            text=' '.join(row['raw'].split()); terms=fold(text)
            if BAD.search(text) or not re.search(r'\b(?:chuong trinh hoi nghi|hoi nghi)\b',terms):continue
            # Only an explicit start/end or overall range, not arbitrary min/max agenda times.
            # Chỉ khung giờ toàn hội nghị được ghi rõ; không suy từ min/max lịch con.
            times=list(CLOCK.finditer(text))
            if len(times)!=2:continue
            a,b=times
            if not re.search(r'(?:chương trình hội nghị|hội nghị)\s+(?:diễn ra|được tổ chức|tổ chức|bắt đầu)\s*(?:từ|lúc)?\s*$',text[:a.start()],re.I):continue
            if not re.fullmatch(r'\s*(?:đến|–|—|-|và kết thúc(?: lúc)?)\s*',text[a.end():b.start()],re.I):continue
            key=(a.group(),b.group());found.setdefault(key,(f'Chương trình hội nghị bắt đầu lúc {a.group().strip()} và kết thúc lúc {b.group().strip()}.',[cid],key))
        return list(found.values()) if len(found)==1 else []
    # Identify requested topic names, then use existing contiguous agenda linking.
    # Nhận diện tên chuyên đề rồi dùng liên kết lịch theo ID liền kề.
    tail=re.search(r'\bchuyen de\s+(.+?)\s+(?:la khi nao|khi nao|la may gio)$',q)
    if not tail:return []
    topics=tail[1].split(' va ')
    if not 1<=len(topics)<=2 or any(len(t.split())<3 for t in topics):return []
    context=[]
    for cid,row in sorted(rows.items(),key=lambda pair:(pair[1]['version'],pair[1]['page'],pair[0])):
        key=(row['version'],row['page'])
        if not context or context[-1]['key']!=key:context.append({'key':key,'tài liệu':str(key[0]),'trang':key[1],'đoạn':[]})
        context[-1]['đoạn'].append({'id':cid,'text':row['raw']})
    links=agenda_links(context); result=[]
    for topic in topics:
        matches=[]
        for time_id,topic_ids in links.items():
            times=list(CLOCK.finditer(rows[time_id]['raw']))
            if len(times)!=2 or BAD.search(rows[time_id]['raw']):continue
            for cid in topic_ids:
                text=rows[cid]['raw']
                if f" {topic} " not in f" {fold(text)} " or BAD.search(text):continue
                # Keep intermediate contiguous sources for final recomputation. / Giữ các nguồn liền kề trung gian để tính lại khi công bố.
                ids=list(range(time_id,cid+1))
                if not all(i in rows for i in ids):continue
                name=re.sub(r'^\s*\+\s*','',text).strip().rstrip('.')
                if len(name)>180:continue
                values=(name,times[0].group().strip(),times[1].group().strip())
                matches.append((f'{name} thuộc khung giờ công bố từ {values[1]} đến {values[2]}.',ids,values))
        if len(matches)!=1:return []
        result.append(matches[0])
    return result
