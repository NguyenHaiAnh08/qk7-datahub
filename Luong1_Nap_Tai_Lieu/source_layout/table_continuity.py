"""Table context separate from physical row ownership. / Tách ngữ cảnh bảng khỏi ô nguồn."""
from difflib import SequenceMatcher
import re
from .blocks import fold

LABEL = re.compile(r'^(?:stt|tt|so tt|so thu tu|ma(?: so)?|ten|khu vuc|tinh|xa|huyen|'
                   r'dia chi|dia diem|thoi gian|ngay|noi dung|ghi chu|don vi|ho va ten|'
                   r'so luong|chuc vu|ket qua|thanh phan|trach nhiem|chi tieu|tong so)\b')


def rows(p):
    """Index sparse rows in reading order. / Xếp các hàng thưa theo thứ tự đọc."""
    result={}
    for cell in sorted(p['cells'],key=lambda c:(c['row'],c['column'])):
        result.setdefault(cell['row'],[]).append(cell)
    return {i:cs for i,cs in result.items() if any(c['text'].strip() for c in cs)}


def cited(p,c):
    return dict(c,page=p['source_refs'][0]['page'],candidate_id=p['source_refs'][0]['candidate_id'])


def headers(p,grid):
    if not grid: return []
    first=next(iter(grid))
    cells=grid[first]
    values=[fold(c['text']) for c in cells if c['text'].strip()]
    # A data-only page may begin with a time or serial. / Trang chỉ có dữ liệu có thể mở đầu bằng giờ hoặc số thứ tự.
    if not (any(LABEL.match(v) for v in values) or all(c.get('is_header') for c in cells)):
        return []
    if any(re.match(r'^\d',v) for v in values): return []
    end=max(c.get('row_end',first+1) for c in cells) if any(
        c.get('column_end',c['column']+1)>c['column']+1 for c in cells) else first+1
    return [cited(p,c) for i,cs in grid.items() if i<end for c in cs]


def serial(cs):
    cell=next((c for c in cs if c['column']==1),None)
    match=cell and re.match(r'^\s*(\d+)(?:[.)]\s*|\s+|$)',cell['text'])
    return int(match[1]) if match else None


def last_serial(cs):
    """Last number of an unbroken run inside one cell ("1. A 2. B" gives 2). / Số cuối của dãy liền mạch trong một ô."""
    last=serial(cs)
    if last is None: return None
    text=next(c['text'] for c in cs if c['column']==1)
    # A comma is a misread dot only before a new capitalized item. / Dấu phẩy chỉ là chấm đọc nhầm khi đứng trước mục viết hoa.
    for m in re.finditer(r'(?<![\d.,/])(\d{1,3})(?:\s*[.)]\s*(?=[^\W\d])|,\s+(?=[^\W\d_a-z]))',text):
        if int(m[1])==last+1: last+=1
    return last


def same_labels(old,new):
    """Repeated column labels, tolerating a misread letter but never another number.
    Nhãn cột in lại, chấp nhận nét chữ đọc nhầm nhưng không chấp nhận khác số."""
    if [h['column'] for h in old]!=[h['column'] for h in new]: return False
    for a,b in zip(old,new):
        a,b=(re.sub(r'[\W_]','',fold(h['text'])) for h in (a,b))
        if re.findall(r'\d',a)!=re.findall(r'\d',b): return False
        if a!=b and SequenceMatcher(None,a,b,autojunk=False).ratio()<.9: return False
    return True


def same_entry(above,below):
    """A row broken by the page: its key is not reprinted but at least two other cells are.
    Hàng bị ngắt trang: khóa không in lại nhưng ít nhất hai ô khác in lại nguyên chữ."""
    def printed(cs):
        return {(c['column'],re.sub(r'[\W_]','',fold(c['text']))) for c in cs if c['column'] and c['text'].strip()}
    # "x", "Có" or a bare number repeats in unrelated rows. / "x", "Có" hay số trơn lặp ở cả những hàng không liên quan.
    return sum(len(s)>=4 and not s.isdigit() for _,s in printed(above)&printed(below))>=2


def cut_sentence(above,below):
    """A cell goes on in lower case where the same column above stopped mid-sentence.
    Một ô viết tiếp bằng chữ thường ngay chỗ ô cùng cột phía trên dừng giữa câu."""
    ended={c['column']:c['text'].strip() for c in above}
    # One word ("x", "không") is a value of its own, not the rest of a sentence. / Một từ là giá trị riêng, không phải phần còn lại của câu.
    phrase=lambda s: len(s.split())>1
    return any(phrase(c['text']) and c['text'].strip()[0].islower() and phrase(ended.get(c['column'],''))
               and ended[c['column']][-1] not in '.;:!?…' for c in below)


def always_keyed(bottom,top):
    """Every other row prints its key, so the blank one opening a page can only be the rest of a broken row.
    Mọi hàng khác đều in khóa, nên hàng trống khóa ở đầu trang chỉ có thể là phần còn lại của hàng bị ngắt."""
    others=[*bottom,*top[1:]]
    total=any(re.match(r'(?:tong(?: cong| so)?|cong)\s*(?::|\d|$)|tong cong\b',fold(c['text']).strip()) for c in top[0])
    # 2 then 4 means the blank row is a 3 that lost its number. / Từ 2 sang 4: hàng trống chính là số 3 bị mất số.
    near=[re.fullmatch(r'\s*(\d+)[.)]?\s*',(group(cs) or {}).get('text','')) for cs in (bottom[-1],*top[1:2])]
    if len(near)==2 and all(near) and int(near[1][1])!=int(near[0][1])+1: return False
    return len(others)>1 and all(map(group,others)) and not total


def group(cs):
    return next((c for c in cs if c['column']==0 and c['text'].strip()),None)


def link(a,b):
    """Link adjacent compatible tables with one page of lookahead.
    Chỉ nối bảng tương thích, nhìn trước một trang.
    """
    if a['kind']!='table' or b['kind']!='table': return
    x,y,r,z=a['regions'][0]['box']
    X,Y,R,Z=b['regions'][0]['box']
    if z<.72 or Y>.28 or max(abs(x-X),abs(r-R))>.055: return
    left,right=rows(a),rows(b)
    if not left or not right: return
    def columns(p):
        return {c['column']:c['box'][0] for c in p['cells']}
    ca,cb=columns(a),columns(b)
    if ca.keys()!=cb.keys() or any(abs(ca[i]-cb[i])>.055 for i in ca): return
    ha,hb=headers(a,left),headers(b,right)
    old=ha or a.get('continued_header',[])
    if hb and not same_labels(old,hb): return
    bottom=[cs for i,cs in left.items() if i not in {c['row'] for c in ha}]
    top=[cs for i,cs in right.items() if i not in {c['row'] for c in hb}]
    if not bottom or not top: return
    n,m=last_serial(bottom[-1]),serial(top[0])
    increasing=n is not None and m==n+1
    # A schedule may continue with a new time and no repeated heading.
    # Lịch nối trang có thể mở bằng giờ mới, không in lại nhãn.
    def clock(cs):
        value=(group(cs) or {}).get('text','')
        match=re.match(r'^\s*([01]?\d|2[0-3])\s*[hH:]\s*([0-5]\d)\b',value)
        return int(match[1])*60+int(match[2]) if match else None
    end,start=clock(bottom[-1]),clock(top[0])
    schedule=(any(h['column']==0 and fold(h['text']).startswith('thoi gian') for h in old)
              and end is not None and start is not None and end<=start)
    if not hb and not increasing and not schedule and not (old and not group(top[0]) and m is None): return
    b['table_id']=a.get('table_id',a['id'])
    if a.get('table_caption'): b['table_caption']=a['table_caption']
    if not hb: b['continued_header']=old
    if increasing and group(top[0]) and not group(bottom[-1]):
        # Only carry a late label back to a proven restart. / Chỉ điền ngược tới điểm đánh số lại đã xác nhận.
        expected=n
        for cs in reversed(bottom):
            if group(cs) or last_serial(cs)!=expected: break
            expected=serial(cs)-1
            if serial(cs)==1:
                a['late_group']=cited(b,group(top[0]))
                a['late_start']=cs[0]['row']
                break
    # A blank key alone proves nothing: the next label may be printed later. / Chỉ có khóa trống thì chưa đủ: nhãn mới có thể in ở dưới.
    if not group(top[0]) and (increasing or m is None and (
            same_entry(bottom[-1],top[0]) or cut_sentence(bottom[-1],top[0])
            # In a numbered list a lost number may hide a new group. / Ở danh sách đánh số, số bị mất có thể che một nhóm mới.
            or n is None and always_keyed(bottom,top))):
        for cs in reversed(bottom):
            if group(cs):
                if any(h['column']==0 and fold(h['text']).startswith('thoi gian') for h in old):
                    return
                b['previous_group']=cited(a,group(cs))
                break
            if serial(cs)==1: return
        else:
            if a.get('previous_group'): b['previous_group']=a['previous_group']


def contexts(p):
    """Yield local cells and independently cited context. / Trả ô trực tiếp và ngữ cảnh có nguồn riêng."""
    grid=rows(p)
    local=headers(p,grid)
    header=local or p.get('continued_header',[])
    header_rows={c['row'] for c in local}
    active={}
    previous=p.get('previous_group')
    # A label printed halfway down a group may follow the numbering reset.
    # Nhãn in giữa nhóm có thể xuất hiện sau hàng bắt đầu đánh số lại.
    delayed={}
    pending=[]
    ended=0    # Last number of the open unlabelled run. / Số cuối của dãy chưa có nhãn.
    for i,cells in grid.items():
        n=serial(cells)
        # A label belongs to the rows above only when its own number continues them.
        # Nhãn chỉ thuộc các hàng phía trên khi số của chính nó nối tiếp các hàng đó.
        if i in header_rows or not n or n!=ended+1:
            pending=[]; ended=0
        if group(cells):
            if pending:
                delayed[pending[0]]=cited(p,group(cells))
            pending=[]; ended=0
        elif n==ended+1:
            pending.append(i); ended=last_serial(cells)
    for row,cs in grid.items():
        if row in header_rows:
            yield row,cs,dict(table_header=header,is_header=True,inherited_cells=[])
            continue
        active={j:c for j,c in active.items() if c['row_end']>row}
        direct={c['column']:c for c in cs if c['text'].strip()}
        inherited={j:c for j,c in active.items() if j not in direct}
        if 0 in direct:
            previous=cited(p,direct[0])
        elif 0 not in inherited:
            if serial(cs)==1: previous=delayed.get(row)
            if row>=p.get('late_start',row+1): previous=p['late_group']
            if previous and (serial(cs) or previous.get('page')!=p['source_refs'][0]['page']):
                inherited[0]=previous
        for j,c in direct.items():
            active.pop(j,None)
            if c.get('row_end',row+1)>row+1: active[j]=cited(p,c)
        values={**inherited,**direct}
        parts=[]
        for j,c in sorted(values.items()):
            labels=[h['text'] for h in header if h['column']<=j<h.get('column_end',h['column']+1) and h['text'].strip()]
            parts.append((' / '.join(labels)+': ' if labels else '')+c['text'])
        grouped=any(h['column']==0 and fold(h['text']).startswith(('thoi gian','stt','so thu tu')) for h in header)
        key=values.get(0,{}).get('text') if grouped or serial(cs) or 0 in active or 0 in inherited else None
        column_path=[h['text'] for h in header if h['column']==0 and h['text'].strip()] if key else []
        yield row,cs,dict(table_header=header,is_header=False,inherited_cells=list(inherited.values()),
                          group_key=key,table_path=column_path+([key] if key else []),row_context=' | '.join(parts))
