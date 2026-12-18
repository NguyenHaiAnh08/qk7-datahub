"""Read report authors from explicit title ownership / Đọc người báo cáo từ tiêu đề ghi rõ chủ thể."""
import re


def presenter_fact(kho,scope,items,question):
    """Keep the title and author together / Giữ tiêu đề và người báo cáo cùng nguồn."""
    from query_helpers import document_words,content_terms
    q=document_words(question)
    if not re.search(r'\bai (?:trinh bay|bao cao)\b',q) or question.count('?')>1 or ';' in question:
        return []
    # Require one report matching the requested topic / Cần duy nhất báo cáo khớp chủ đề hỏi.
    terms=content_terms(question)-{'ai','trinh','bay','du','thao','bao','cao','chuyen','de','ve','cua'}
    candidates={item['version'] for item in items}
    versions=[vid for vid in candidates if vid in scope and (len(scope)==1 or
              len(terms & content_terms(scope[vid].get('name',''))) >= max(2,len(terms)*.6))]
    if len(versions)!=1:return []
    rows=kho.db.execute('SELECT id,raw FROM chunks WHERE version=? AND page=1 ORDER BY id LIMIT 16',(versions[0],)).fetchall()
    for index,(cid,raw) in enumerate(rows):
        if not re.search(r'\bcủa\s+(?:đồng chí|ông|bà)\b',raw,re.I):continue
        before=rows[max(0,index-2):index]
        if not any(re.search(r'\bbáo cáo\b',r[1],re.I) for r in before):continue
        following=[]
        for row in rows[index+1:index+4]:
            if not row[1].strip().isupper() or re.match(r'\s*(?:TẠI|VỀ|NGÀY)\b',row[1]):break
            following.append(row)
        selected=[*(r for r in before if re.search(r'\bbáo cáo\b',r[1],re.I)),(cid,raw),*following]
        ids=[r[0] for r in selected]
        if not following or set(kho.chunks(ids,scope))!=set(ids):return []
        author=re.sub(r'^.*?\bcủa\s+','',raw,flags=re.I)+' '+' '.join(r[1].strip() for r in following)
        text='Người trình bày dự thảo báo cáo: '+author.strip()+'.'
        return [(text,ids,('report_author',text))]
    return []
