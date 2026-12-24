"""Build sentences with exact source spans / Tạo câu và đoạn cha với vị trí nguồn chính xác."""
import re
import unicodedata
from .source_fusion import stable_id, union_box, valid_box
from .source_layout.decorations import decorative_region, decorative_text, folio
from .source_layout.field_evidence import describe
from .source_layout.heading_assembly import label, continues, display, inline_end, LEAD
from .passage_context import bounded_spans, contextual, structure
from .section_path import DOTTED_ITEM

HEADING=re.compile(r'^\s*(?:(?:chương|phần|mục|điều|khoản)\s+(?:\d+(?:\.\d+)*|[IVXLCDM]+)(?=\s|[.:)]|$)[.:]?|[IVXLCDM]+[.)]\s+|\d+(?:\.\d+)*[.)]\s+)',re.I)
LIST=re.compile(r'^\s*(?:[-–+•]\s+|[a-zđ][.)]\s+|\d+(?:\.\d+)*[.)]\s+)',re.I)
ABBREVIATION=re.compile(r'\b(?:TS|ThS|PGS|GS|BS|TP|Q|P|Th|Đ/c|STT|NĐ|QĐ|TT|v\.v|VD|Tp|Số)\.',re.I)
DOTTED=re.compile(r'\b(?:[A-Za-zÀ-ỹĐđ]+\.){2,}|(?<=\d)\.(?=\d)|(?:https?://|www\.)[^\s]+|\b[\w.+-]+@[\w.-]+\.\w+',re.I)
BOUNDARY=re.compile(r'[.!?…]+[\"”’»\)\]]*(?=\s|$)')


def sentence_ranges(text):
    """Split sentences at safe offsets / Tách câu, giữ nguyên viết tắt, số thập phân và số mục."""
    protected=[m.span() for pattern in (ABBREVIATION,DOTTED) for m in pattern.finditer(text)]
    # A structural prefix is not a complete sentence (e.g. 'Điều 1.'). / Tiền tố cấu trúc như Điều 1. không phải một câu đầy đủ.
    prefix=DOTTED_ITEM.match(text) or HEADING.match(text) or LIST.match(text)
    if prefix:
        protected.append(prefix.span())
    # Explicit short lines in a multiline model reading remain independent.
    # Dòng ngắn trong một bản đọc nhiều dòng vẫn là đơn vị độc lập.
    cuts=[m.end() for m in BOUNDARY.finditer(text) if not any(a<=m.start()<b for a,b in protected)]
    lines=list(re.finditer(r'[^\r\n]+',text))
    for left,right in zip(lines,lines[1:]):
        a,b=left.group().strip(),right.group().strip()
        if a and b and (len(a.split())<=10 and len(b.split())<=10 or LIST.match(b) or HEADING.match(b)):
            cuts.append(left.end())
    start=0
    for cut in sorted(set(cuts)):
        a,b=start,cut
        while a<b and text[a].isspace(): a+=1
        while b>a and text[b-1].isspace(): b-=1
        if a<b: yield a,b
        start=cut
    a,b=start,len(text)
    while a<b and text[a].isspace(): a+=1
    while b>a and text[b-1].isspace(): b-=1
    if a<b: yield a,b


def _source_ref(region, start, end, source_start=0):
    return dict(page=region['page'],box=region['box'],candidate_id=region['candidate_id'],
                owner_id=region.get('owner_id'),start=start,end=end,source_start=source_start,
                source_end=source_start+end-start,engine=region.get('engine','unknown'))


def _new_paragraph(r):
    text=r['text'].strip()
    leading=len(r['text'])-len(r['text'].lstrip())
    ref=_source_ref(r,0,len(text),leading)
    title=label(text,r) if r.get('kind') not in ('table','formula') else None
    kind='table' if r.get('kind')=='table' else ('heading' if title==text else 'paragraph')
    return dict(id=stable_id(r['candidate_id']),kind=kind,text=text,source_refs=[ref],
                regions=[r],ocr=r.get('origin')!='native',cells=r.get('cells',[]),contains_formula=r.get('kind')=='formula',
                heading=title)


def _can_join(a,b):
    """Join compatible unfinished lines / Nối dòng chưa hết câu khi tọa độ phù hợp."""
    if a['kind']!='paragraph' or b['kind']!='paragraph' or a.get('contains_formula') or b.get('contains_formula'): return False
    if b.get('heading'): return False
    first,last=b['regions'][0],a['regions'][-1]
    from .source_layout.blocks import lane
    if first['page']!=last['page'] or (first.get('columns') or last.get('columns')) and lane(first['box'])!=lane(last['box']):
        return False
    # A 1:N ownership group may retain several non-overlapping fragments on one line. / Nhóm chủ vùng 1:N có thể giữ nhiều mảnh không chồng nhau trên một dòng.
    x,y,r,z=last['box']; X,Y,R,Z=first['box']
    vertical=max(0.,min(z,Z)-max(y,Y))/max(1e-9,min(z-y,Z-Y))
    if (last.get('owner_id') and last['owner_id']==first.get('owner_id')
            and vertical>=.65 and -.005<=X-r<=.045):
        return True
    if LIST.match(b['text']) or HEADING.match(b['text']) or re.search(r'[.!?…;:]\s*$',a['text']):
        return False
    x,y,r,z=last['box']; X,Y,R,Z=first['box']
    height=max(z-y,Z-Y)
    # Short independent lines stay separate even inside a PDF block.
    # Hai dòng ngắn độc lập không ghép chỉ vì cùng block hoặc cùng tọa độ trái.
    if len(last['text'].split())<=10 and (r-x<.45 or (len(first['text'].split())<=10 and b['text'][:1].isupper())):
        return False
    # Require same source paragraph when possible, otherwise align line starts tightly. / Ưu tiên cùng đoạn nguồn; nếu thiếu thông tin thì căn sát đầu dòng.
    same_block=(last.get('block_id') is not None and last.get('block_id')==first.get('block_id')
                and last.get('origin')==first.get('origin'))
    # A first-line or list indent shifts the next line left; an unfinished sentence that resumes in lowercase still continues.
    # Thụt đầu dòng làm dòng sau lệch trái; câu chưa hết mà dòng sau viết thường thì vẫn là câu nối tiếp.
    continuation = b['text'][:1].islower() and r-x>=.35 and abs(x-X)<=.12
    return (-.15*height <= Y-z <= 1.1*height
            and (abs(x-X)<=.045 and (same_block or (r-x>=.35 and abs(x-X)<=.025)) or continuation))


def join_paragraphs(a,b):
    shift=len(a['text'])+1
    refs=a['source_refs']+[dict(r,start=r['start']+shift,end=r['end']+shift) for r in b['source_refs']]
    return dict(a,id=stable_id([r['candidate_id'] for r in refs]),text=a['text']+' '+b['text'],
                source_refs=refs,regions=a['regions']+b['regions'],ocr=a['ocr'] or b['ocr'])


def _legacy_paragraphs(regions):
    result=[]
    barrier=False
    for r in regions:
        if r.get('pending') or r.get('score',1)<.55 or not r['text'].strip():
            barrier=True
            continue
        p=_new_paragraph(r)
        if result and not barrier and _can_join(result[-1],p):
            result[-1]=join_paragraphs(result[-1],p)
        else:
            result.append(p)
        barrier=False
    return result


def _layout_paragraphs(regions):
    # Merge only inside one uninterrupted run. / Chỉ ghép trong dải nguồn không bị ngắt.
    result=[]
    # Resolve title wrapping before a continuation can be absorbed into body text.
    # Ghép tiêu đề trước khi dòng tiếp theo bị nối vào đoạn thân.
    body=[]
    if any(r.get('columns') for r in regions):
        from .source_layout.blocks import order_body
        regions=order_body(regions)
    i=0
    while i<len(regions):
        p=_new_paragraph(regions[i])
        i+=1
        if p['kind']!='heading':
            body.append(p['regions'][0])
            continue
        if body:
            result.extend(_layout_groups(body))
            body=[]
        while i<len(regions):
            nxt=_new_paragraph(regions[i])
            if not continues(p,nxt): break
            prefix=inline_end(p['regions'][-1],regions[i])
            title=p['text']
            p=join_paragraphs(p,nxt)
            i+=1
            if prefix:
                p.update(kind='paragraph',heading=title+' '+prefix)
                break
            p['heading']=p['text']
        result.append(p)
    if body: result.extend(_layout_groups(body))
    for p in result:
        lead=LEAD.match(p['text'])
        if lead and p['kind']=='paragraph':
            p['heading']=lead[0]
    return result


def _layout_groups(regions):
    """Reuse layout without changing source IDs / Dùng lại bố cục, giữ chữ và ID nguồn."""
    from document_core.beautify import paragraphs
    if len(regions)<2 or any(r.get('columns') or not r.get('page_size') for r in regions):
        from .source_layout.blocks import order_body
        return _legacy_paragraphs(order_body(regions) if any(r.get('columns') for r in regions) else regions)
    width,height=regions[0]['page_size']
    if any(r.get('page_size')!=regions[0]['page_size'] for r in regions):
        return _legacy_paragraphs(regions)
    boxes=[]
    for r in regions:
        a,b,c,d=r['box']
        boxes.append(dict(x=a*width,baseline=d*height,width=(c-a)*width,
                          size=max(1,(d-b)*height),text=r['text'],source_id=r['candidate_id']))
    blocks=paragraphs(boxes,width,width,[])
    by_id={r['candidate_id']:r for r in regions}
    groups=[(block['kind'],[run['source_id'] for run in cell['runs']])
            for block in blocks for cell in block['cells']]
    # A Word layout heuristic must not reorder, duplicate, or lose RAG source regions. / Heuristic bố cục Word không được đảo, nhân đôi hoặc làm mất vùng nguồn RAG.
    if [i for _,ids in groups for i in ids]!=[r['candidate_id'] for r in regions]:
        return _legacy_paragraphs(regions)
    result=[]
    for kind,ids in groups:
        part=None
        for i in ids:
            p=_new_paragraph(by_id[i])
            if part and _can_join(part,p):
                part=join_paragraphs(part,p)
            else:
                if part: result.append(part)
                part=p
        if part:
            if kind=='title' and part['text'].isupper() and display(part['text'],part['regions'][0]):
                part.update(kind='heading',heading=part['text'])
            result.append(part)
    return result


def page_paragraphs(regions):
    """Separate pending regions and tables / Tách vùng chờ xác minh và bảng trước khi ghép chữ."""
    from .source_layout.blocks import grouped, LABELS
    from .source_layout.content_area import EXCLUDED_ROLES, MARGIN_LABEL, exclude, outside_content
    from .source_layout.review_settle import closing_zone
    result=[]; run=[]
    # Decorations form a barrier and are kept only in source audit, not index.
    # Ký tự trang trí là ranh giới; lưu nguồn kiểm toán, không tạo chunk.
    clean=[]
    for r in regions:
        accepted=not r.get('pending') and r.get('score',1)>=.55 and r['text'].strip()
        if accepted and not decorative_region(r) and outside_content(r):
            # Margin text is stored first, so it never sits between continued paragraphs. / Chữ ngoài lề lưu đầu trang, không chen giữa đoạn nối trang.
            result.append(dict(exclude(_new_paragraph(r),'margin'),block_label=MARGIN_LABEL)); continue
        clean.append(dict(r,pending=True) if decorative_region(r) else r)
    after_title=False
    # Lines below "Nơi nhận:" belong to the closing block even when columns break the roles.
    # Dòng dưới "Nơi nhận:" thuộc khối kết thúc kể cả khi hai cột làm đứt vai trò.
    zone=closing_zone(clean)
    for role, group in grouped(clean):
        r=group[0]
        if not role and zone and zone[0]<=r['box'][1] and r['box'][3]<=zone[1] and r.get('kind') not in ('table','formula'):
            role='recipients' if r['box'][0]+r['box'][2]<1.1 else 'signature'
        if role:
            if run:
                result.extend(_layout_paragraphs(run)); run=[]
            accepted=[item for item in group if not item.get('pending') and item.get('score',1)>=.55 and item['text'].strip()]
            if not accepted: continue
            p=_new_paragraph(accepted[0])
            for item in accepted[1:]: p=join_paragraphs(p,_new_paragraph(item))
            # Administrative fields are atomic blocks, not body sentences or headings.
            # Khối hành chính độc lập, không nối thành câu hoặc đề mục nội dung.
            p.update(kind='administrative_block',block_role=role,block_label=LABELS[role],heading=None)
            if role in ('document_title','subject'): after_title=True
            # Recipient and signature blocks keep only their page region. / Khối nơi nhận, chữ ký chỉ giữ vùng trang.
            result.append(exclude(p,role) if role in EXCLUDED_ROLES else p)
            continue
        accepted=not r.get('pending') and r.get('score',1)>=.55 and bool(r['text'].strip())
        if accepted and r.get('kind') not in ('table','formula'):
            run.append(dict(r,after_title=True) if after_title else r)
            continue
        if run:
            result.extend(_layout_paragraphs(run)); run=[]
        if accepted: result.append(_new_paragraph(r))
    if run: result.extend(_layout_paragraphs(run))
    return result


def cross_page_allowed(a,b):
    """Join only safe page continuations / Chỉ nối trang khi nội dung và bố cục phù hợp."""
    if a['kind']!='paragraph' or b['kind']!='paragraph' or a.get('contains_formula') or b.get('contains_formula'): return False
    if b.get('heading'): return False
    first,last=b['regions'][0],a['regions'][-1]
    from .source_layout.blocks import lane
    if first['page']!=last['page']+1 or ((first.get('columns') or last.get('columns')) and (lane(first['box'])!='wide' or lane(last['box'])!='wide')):
        return False
    if LIST.match(b['text']) or HEADING.match(b['text']) or re.search(r'[.!?…;:]\s*$',a['text']):
        return False
    if not b['text'][0].islower(): return False
    x,y,r,z=last['box']; X,Y,R,Z=first['box']
    if last.get('page_size')!=first.get('page_size') and last.get('page_size') and first.get('page_size'):
        return False
    return z>=.78 and Y<=.22 and abs(x-X)<=.04 and r-x>=.35


def page_number(p):
    """A lone page number printed at the top or bottom edge. / Số trang đứng riêng ở mép trên hoặc dưới."""
    box = p['regions'][0]['box'] if p.get('regions') else None
    return (p['kind'] == 'paragraph' and len(p['regions']) == 1 and box is not None
            and re.fullmatch(r'[-–]?\s*\d{1,4}\s*[-–]?', p['text'].strip()) is not None and (box[1] < .1 or box[3] > .9))


def _edge_clear(regions):
    """Skip only proven folios, never bridge pending ink. / Chỉ bỏ số trang, không vượt vùng chờ."""
    edge=next((r for r in regions if not folio(r)),None)
    return bool(edge and not edge.get('pending') and edge.get('score',1)>=.55 and not decorative_region(edge))


# "30 Xã" or "* Các" may equally open body text, so such a mark must also be cited above ("NAM11", "khu vực*").
# "30 Xã" hay "* Các" cũng có thể mở thân bài, nên dấu này phải được gọi ở phía trên ("NAM11", "khu vực*").
NOTE=re.compile(r'(?:(\d{1,2}|\*{1,3})|[†‡¹²³⁰⁴-⁹]+|!!)\s*(?=[^\W\d_])(\w+(?:\s+\w+)?)')


def _is_note(text, above):
    """A certain footnote; anything doubtful is body text and ends the table. / Chắc chắn là chú thích; còn ngờ thì coi là thân bài và ngắt bảng."""
    note=NOTE.match(text)
    if not note or not note[2][0].isupper(): return False
    if not note[1] or note[2].casefold() in ('ghi chú','chú thích'): return True
    # A code in a cell ("QL1") looks like a cited number. / Mã trong ô ("QL1") trông giống số chú thích.
    cited='\n'.join(q['text'] for q in above if note[1][0]=='*' or q['kind']!='table')
    return re.search(r'[^\W\d_]{2}["”»’)]?'+re.escape(note[1])+r'(?![\w*])',cited) is not None


def _table_tail(body):
    """Last block that a table on the next page may continue: footnotes and specks in the bottom margin are skipped.
    Khối cuối mà bảng trang sau có thể nối: bỏ qua chú thích, vệt mực ở lề dưới."""
    for i,p in reversed(list(enumerate(body))):
        if p['kind']=='table': return p
        text=p['text'].strip()
        aside=not re.search(r'\w',text) or _is_note(text,body[:i])
        low=min(r['box'][1] for r in p['regions'])>=.85
        if not (page_number(p) or low and aside): return p
    return body[-1]


def assembled_pages(pages, *, cross_page=True):
    """Bound an open paragraph to three pages / Giữ đoạn đang mở tối đa ba trang."""
    buffer=[]
    for page,regions,reviews in pages:
        following=page_paragraphs(regions)
        for prev,p in zip(following,following[1:]):
            if p['kind']=='table' and re.match(r'^Bảng\s+\d+',prev['text'],re.I):
                p['table_caption']=prev['text']
        merged=False
        if buffer and cross_page and any(p['kind']!='excluded_block' for p in following) and regions and not regions[0].get('pending'):
            previous=buffer[-1]
            anchor=next((entry for entry in reversed(buffer) if entry[3]),None)
            # Margin blocks come first and are skipped, then a page number. / Bỏ qua khối ngoài lề đứng đầu, rồi số trang.
            lead=sum(1 for p in following if p['kind']=='excluded_block')
            lead+=1 if len(following)>lead+1 and page_number(following[lead]) else 0    # A page number printed above the continued line does not break the sentence. / Số trang in phía trên dòng nối tiếp không làm đứt câu.
            clear=_edge_clear(reversed(previous[1])) and _edge_clear(regions)
            body=[p for p in previous[3] if p['kind']!='excluded_block']
            if body and page==previous[0]+1 and clear:
                from .source_layout.table_continuity import link
                link(_table_tail(body),following[lead])
            if (anchor and page==previous[0]+1 and page-anchor[0]<3 and clear
                    and cross_page_allowed(anchor[3][-1],following[lead])):
                joined=join_paragraphs(anchor[3][-1],following.pop(lead))
                intro=LEAD.match(joined['text'])
                if intro: joined['heading']=intro[0]
                anchor[3][-1]=joined
                merged=True
        if not merged or following:
            yield from buffer
            buffer=[]
        buffer.append((page,regions,reviews,following))
        if len(buffer)>=3:
            yield from buffer
            buffer=[]
    yield from buffer


def _span_refs(p,a,b):
    """Map sentences to real source spans / Ánh xạ câu về vị trí nguồn thật."""
    result=[]
    for ref in p['source_refs']:
        lo,hi=max(a,ref['start']),min(b,ref['end'])
        if lo<hi:
            if ref.get('mapping_kind')=='verified_edit':
                result.append(dict(ref,start=lo-a,end=hi-a,
                                   target_start=ref['target_start']+lo-ref['start'],
                                   target_end=ref['target_start']+hi-ref['start']))
            else:
                result.append(dict(ref,start=lo-a,end=hi-a,
                                   source_start=ref['source_start']+lo-ref['start'],
                                   source_end=ref['source_start']+hi-ref['start']))
    return result


def _search_text(raw,heading):
    # Heading is a search hint, not a quoted source fact. / Tiêu đề chỉ gợi ý tìm kiếm, không phải dữ kiện nguồn để trích dẫn.
    text=' '.join(unicodedata.normalize('NFC',raw).split())
    return (heading+'\n'+text) if heading and heading!=text else text


def _table_rows(p,heading,page):
    cells=p['cells']
    if not cells: raise ValueError('TABLE_WITHOUT_VALID_CELLS')
    from .source_layout.table_continuity import contexts
    for row,row_cells,extra in contexts(p):
        # Retain the exact cell strings; separators describe structure, not printed punctuation. / Giữ nguyên chữ từng ô; dấu phân cách biểu diễn cấu trúc, không phải dấu in trong nguồn.
        raw=' | '.join(c['text'] for c in row_cells)
        if not any(c['text'].strip() for c in row_cells): continue
        refs=[]; offset=0
        for c in row_cells:
            if c['text']:
                refs.append(dict(page=page,box=c['box'],candidate_id=p['regions'][0]['candidate_id'],
                                 owner_id=p['regions'][0].get('owner_id'),start=offset,end=offset+len(c['text']),
                                 row=c['row'],column=c['column'],engine=p['regions'][0]['engine']))
            offset+=len(c['text'])+3
        region=p['regions'][0]; by_place={(c['row'],c['column']):c for c in row_cells}
        refs=describe(refs,raw,lambda ref: dict(by_place[ref['row'],ref['column']],score=region.get('score',1.),verified=region.get('verified')))
        # The row is as sure as its weakest cell, not always 1.0. / Hàng chỉ chắc bằng ô yếu nhất, không mặc định 1.0.
        evidence=dict(unit_id=stable_id(p['id'],row),parent_id=p['id'],
                 heading=heading,section_path=p.get('section_path',[]),kind='table_row',
                 row=row,cells=row_cells,table_id=p.get('table_id',p['id']),source_refs=refs,**extra,**structure(p),
                 box=union_box(r['box'] for r in refs),page_start=page,page_end=page,score=min(r.get('score',1.) for r in refs))
        yield raw,contextual(_search_text(extra.get('row_context',raw),None),evidence),evidence


def administrative_ranges(paragraph,target):
    """Keep block identity even when a long list needs several embedding inputs.
    Giữ ID khối ngay cả khi danh sách dài cần chia nhiều đầu vào embedding.
    """
    start=0; end=0
    for ref in paragraph['source_refs']:
        if end>start and ref['end']-start>target:
            yield start,end
            start=ref['start']
        end=ref['end']
    if end>start: yield start,end


def excluded_ornaments(p):
    """Identify complete standalone spans only / Chỉ loại đoạn ký tự trang trí độc lập."""
    if p['kind']=='table' or p.get('contains_formula'): return []
    text=p['text']
    spans=[m.span() for m in re.finditer(r'[^\r\n]+',text) if decorative_text(m.group())]
    if p['kind']!='administrative_block':
        spans.extend((a,b) for a,b in sentence_ranges(text) if decorative_text(text[a:b]))
    merged=[]
    for a,b in sorted(spans):
        if merged and a<=merged[-1][1]: merged[-1]=(merged[-1][0],max(b,merged[-1][1]))
        else: merged.append((a,b))
    return merged


def subtract_spans(a,b,omitted):
    """Retain only source intervals outside ornaments / Giữ đúng khoảng nguồn ngoài dấu trang trí."""
    cursor=a
    for lo,hi in omitted:
        if hi<=cursor or lo>=b: continue
        if cursor<lo: yield cursor,min(lo,b)
        cursor=max(cursor,hi)
    if cursor<b: yield cursor,b


def allowed_gap(text,a,b,omitted):
    """No lost text except deterministic decoration spans / Không mất chữ ngoài dấu trang trí."""
    return all(not text[lo:hi].strip() for lo,hi in subtract_spans(a,b,omitted))


def chunk_paragraphs(paragraphs,heading='', *, target_chars=1200):
    """Split long sentences at clause marks / Chia câu quá dài tại dấu phân mệnh đề."""
    chunks=[]
    for p in paragraphs:
        if p['kind']=='excluded_block': continue  # Stored for audit, not searched / Lưu để kiểm toán, không tìm kiếm.
        if 'section_path' in p:
            heading=(p['section_path'] or [''])[-1]
        elif p['heading']:
            heading=p['heading']
        if p['kind']=='table':
            chunks.extend(_table_rows(p,heading,p['source_refs'][0]['page']))
            continue
        text=p['text']; owners={r['candidate_id']:r for r in p['regions']}
        omitted=excluded_ornaments(p)
        source_ranges=administrative_ranges(p,target_chars) if p['kind']=='administrative_block' else sentence_ranges(text)
        if p['kind']=='heading':
            source_ranges=[(0,len(text))]
        ranges=(part for a,b in source_ranges for part in subtract_spans(a,b,omitted))
        for sentence_no,(a,b) in enumerate(ranges):
            # Clause packing is a soft limit; the actual embedding tokenizer checks hard limits. / Gom mệnh đề là giới hạn mềm; tokenizer embedding kiểm tra giới hạn cứng.
            spans=[]; start=a
            if b-a>target_chars and p['kind']!='administrative_block':
                # Long sentences split at explicit clauses / Chia câu dài tại dấu phân mệnh đề.
                for m in re.finditer(r';\s*|:\s+',text[a:b]):
                    cut=a+m.end()
                    if text[cut-1:cut].strip()==';' or text[a+m.start()]==';' or cut-start>=target_chars//2:
                        spans.append((start,cut)); start=cut
            spans.append((start,b))
            for part_no,(lo,hi) in enumerate(bounded_spans(text,spans,p)):
                while lo<hi and text[lo].isspace(): lo+=1
                while hi>lo and text[hi-1].isspace(): hi-=1
                if lo==hi: continue
                refs=_span_refs(p,lo,hi)
                if not refs: raise ValueError('UNMAPPED_SENTENCE')
                first=refs[0]['page']; last=refs[-1]['page']
                raw=text[lo:hi]
                refs=describe(refs,raw,lambda ref: owners.get(ref['candidate_id']))
                issues=[i for i in p.get('linguistic_issues',[]) if i['start']<hi and i['end']>lo]
                evidence=dict(unit_id=stable_id(p['id'],sentence_no,part_no),parent_id=p['id'],
                              sentence_id=stable_id(p['id'],sentence_no),kind=p['kind'] if p['kind'] in ('heading','administrative_block') else 'sentence',
                              block_role=p.get('block_role'),block_label=p.get('block_label'),
                              heading=heading,section_path=p.get('section_path',[]),
                              paragraph_start=lo,paragraph_end=hi,source_refs=refs,
                              page_start=first,page_end=last,box=union_box(r['box'] for r in refs if r['page']==first),
                              review_status=p.get('review_status','NOT_REVIEWED'),linguistic_issues=issues,
                              score=min(r.get('score',1.) for r in p['regions']))
                evidence.update(structure(p))
                chunks.append((raw,contextual(_search_text(raw,p.get('block_label')),evidence),evidence))
    # Unit IDs, not strings, are the uniqueness contract. Legitimate repetitions survive. / Dùng ID đơn vị để xác định duy nhất, giữ các lần lặp hợp lệ.
    if len({c[2]['unit_id'] for c in chunks})!=len(chunks): raise ValueError('DUPLICATE_UNIT_ID')
    return chunks,heading


def validate_coverage(paragraphs,chunks):
    """Verify exact character coverage / Kiểm tra mỗi ký tự nội dung xuất hiện đúng một lần."""
    by_parent={}
    for raw,_,e in chunks:
        by_parent.setdefault(e['parent_id'],[]).append((raw,e))
        if not e.get('source_refs') or any(not valid_box(r['box']) for r in e['source_refs']):
            raise ValueError('INVALID_CHUNK_PROVENANCE')
    for p in paragraphs:
        if p['kind'] in ('table','excluded_block'): continue  # Table cells have their own row ownership contract. / Ô bảng có quy tắc chủ vùng theo hàng riêng.
        spans=sorted((e['paragraph_start'],e['paragraph_end'],raw) for raw,e in by_parent.get(p['id'],[]))
        prev=0; omitted=excluded_ornaments(p)
        for a,b,raw in spans:
            if not prev<=a<b<=len(p['text']) or not allowed_gap(p['text'],prev,a,omitted) or any(a<hi and b>lo for lo,hi in omitted) or raw!=p['text'][a:b]:
                raise ValueError('SENTENCE_COVERAGE_MISMATCH')
            prev=b
        if not allowed_gap(p['text'],prev,len(p['text']),omitted): raise ValueError('SENTENCE_COVERAGE_MISMATCH')
