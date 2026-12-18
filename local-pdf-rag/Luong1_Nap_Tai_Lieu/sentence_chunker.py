"""Build sentences with exact source spans / Tạo câu và đoạn cha với vị trí nguồn chính xác."""
import re
import unicodedata
from .source_fusion import stable_id, union_box, valid_box
from .source_layout.decorations import decorative_region, decorative_text

HEADING=re.compile(r'^\s*(?:(?:chương|phần|mục|điều|khoản)\s+(?:\d+(?:\.\d+)*|[IVXLCDM]+)(?=\s|[.:)]|$)[.:]?|[IVXLCDM]+[.)]\s+|\d+(?:\.\d+)*[.)]\s+)',re.I)
LIST=re.compile(r'^\s*(?:[-–+•]\s+|[a-zđ][.)]\s+|\d+(?:\.\d+)*[.)]\s+)',re.I)
ABBREVIATION=re.compile(r'\b(?:TS|ThS|PGS|GS|BS|TP|Q|P|Th|Đ/c|STT|NĐ|QĐ|TT|v\.v|VD|Tp|Số)\.',re.I)
DOTTED=re.compile(r'\b(?:[A-Za-zÀ-ỹĐđ]+\.){2,}|(?<=\d)\.(?=\d)|(?:https?://|www\.)[^\s]+|\b[\w.+-]+@[\w.-]+\.\w+',re.I)
BOUNDARY=re.compile(r'[.!?…]+[\"”’»\)\]]*(?=\s|$)')


def sentence_ranges(text):
    """Split sentences at safe offsets / Tách câu, giữ nguyên viết tắt, số thập phân và số mục."""
    protected=[m.span() for pattern in (ABBREVIATION,DOTTED) for m in pattern.finditer(text)]
    # A structural prefix is not a complete sentence (e.g. 'Điều 1.'). / Tiền tố cấu trúc như Điều 1. không phải một câu đầy đủ.
    prefix=HEADING.match(text) or LIST.match(text)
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


def _heading(text, region):
    # A marker followed by body text is a paragraph, not an isolated heading. / Ký hiệu mục có chữ nội dung theo sau thuộc đoạn văn, không phải tiêu đề riêng.
    return bool(region.get('kind') in ('title','section_header','heading') or HEADING.fullmatch(text))


def _source_ref(region, start, end, source_start=0):
    return dict(page=region['page'],box=region['box'],candidate_id=region['candidate_id'],
                owner_id=region.get('owner_id'),start=start,end=end,source_start=source_start,
                source_end=source_start+end-start,engine=region.get('engine','unknown'))


def _new_paragraph(r):
    text=r['text'].strip()
    leading=len(r['text'])-len(r['text'].lstrip())
    ref=_source_ref(r,0,len(text),leading)
    kind='table' if r.get('kind')=='table' else ('heading' if _heading(text,r) else 'paragraph')
    return dict(id=stable_id(r['candidate_id']),kind=kind,text=text,source_refs=[ref],
                regions=[r],ocr=r.get('origin')!='native',cells=r.get('cells',[]),contains_formula=r.get('kind')=='formula',
                heading=text if kind=='heading' else (HEADING.match(text).group().strip() if kind=='paragraph' and HEADING.match(text) else None))


def _can_join(a,b):
    """Join compatible unfinished lines / Nối dòng chưa hết câu khi tọa độ phù hợp."""
    if a['kind']!='paragraph' or b['kind']!='paragraph' or a.get('contains_formula') or b.get('contains_formula'): return False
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
            if kind=='title' and part['text'].isupper() and len(part['text'])<=240:
                part.update(kind='heading',heading=part['text'])
            result.append(part)
    return result


def page_paragraphs(regions):
    """Separate pending regions and tables / Tách vùng chờ xác minh và bảng trước khi ghép chữ."""
    from .source_layout.blocks import grouped, LABELS
    result=[]; run=[]
    # Decorations form a barrier and are kept only in source audit, not index.
    # Ký tự trang trí là ranh giới; lưu nguồn kiểm toán, không tạo chunk.
    clean=[]
    for r in regions:
        clean.append(dict(r,pending=True) if decorative_region(r) else r)
    for role, group in grouped(clean):
        r=group[0]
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
            result.append(p)
            continue
        accepted=not r.get('pending') and r.get('score',1)>=.55 and bool(r['text'].strip())
        if accepted and r.get('kind') not in ('table','formula','heading','title','section_header'):
            run.append(r)
            continue
        if run:
            result.extend(_layout_paragraphs(run)); run=[]
        if accepted: result.append(_new_paragraph(r))
    if run: result.extend(_layout_paragraphs(run))
    return result


def cross_page_allowed(a,b):
    """Join only safe page continuations / Chỉ nối trang khi nội dung và bố cục phù hợp."""
    if a['kind']!='paragraph' or b['kind']!='paragraph' or a.get('contains_formula') or b.get('contains_formula'): return False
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


def assembled_pages(pages, *, cross_page=True):
    """Bound an open paragraph to three pages / Giữ đoạn đang mở tối đa ba trang."""
    buffer=[]
    for page,regions,reviews in pages:
        following=page_paragraphs(regions)
        merged=False
        if buffer and cross_page and following and regions and not regions[0].get('pending'):
            previous=buffer[-1]
            anchor=next((entry for entry in reversed(buffer) if entry[3]),None)
            # A page number printed above the continued line does not break the sentence. / Số trang in phía trên dòng nối tiếp không làm đứt câu.
            lead=1 if len(following)>1 and page_number(following[0]) else 0
            if (anchor and page==previous[0]+1 and page-anchor[0]<3 and previous[1]
                    and not previous[1][-1].get('pending') and not decorative_region(previous[1][-1]) and not decorative_region(regions[0]) and cross_page_allowed(anchor[3][-1],following[lead])):
                anchor[3][-1]=join_paragraphs(anchor[3][-1],following.pop(lead))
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
    row_ids=sorted({c['row'] for c in cells})
    header=sorted([c for c in cells if c['row']==row_ids[0]],key=lambda c:c['column'])
    for row in row_ids:
        row_cells=sorted([c for c in cells if c['row']==row],key=lambda c:c['column'])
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
        context=' | '.join(next((h['text'] for h in header if h['column']<=c['column']<h.get('column_end',h['column']+1)), '')
                           + ': '+c['text'] for c in row_cells) if row!=row_ids[0] else raw
        yield raw,_search_text(context,heading),dict(unit_id=stable_id(p['id'],row),parent_id=p['id'],
                 heading=heading,section_path=p.get('section_path',[]),kind='table_row',
                 row=row,cells=row_cells,table_header=header,source_refs=refs,
                 box=union_box(r['box'] for r in refs),page_start=page,page_end=page,score=1.)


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
        if p['heading']:
            heading=p['heading'][:240]
        if p['kind']=='table':
            chunks.extend(_table_rows(p,heading,p['source_refs'][0]['page']))
            continue
        text=p['text']
        omitted=excluded_ornaments(p)
        source_ranges=administrative_ranges(p,target_chars) if p['kind']=='administrative_block' else sentence_ranges(text)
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
            for part_no,(lo,hi) in enumerate(spans):
                while lo<hi and text[lo].isspace(): lo+=1
                while hi>lo and text[hi-1].isspace(): hi-=1
                if lo==hi: continue
                refs=_span_refs(p,lo,hi)
                if not refs: raise ValueError('UNMAPPED_SENTENCE')
                first=refs[0]['page']; last=refs[-1]['page']
                raw=text[lo:hi]
                issues=[i for i in p.get('linguistic_issues',[]) if i['start']<hi and i['end']>lo]
                evidence=dict(unit_id=stable_id(p['id'],sentence_no,part_no),parent_id=p['id'],
                              sentence_id=stable_id(p['id'],sentence_no),kind=p['kind'] if p['kind'] in ('heading','administrative_block') else 'sentence',
                              block_role=p.get('block_role'),block_label=p.get('block_label'),
                              heading=heading,section_path=p.get('section_path',[]),
                              paragraph_start=lo,paragraph_end=hi,source_refs=refs,
                              page_start=first,page_end=last,box=union_box(r['box'] for r in refs if r['page']==first),
                              review_status=p.get('review_status','NOT_REVIEWED'),linguistic_issues=issues,
                              score=min(r.get('score',1.) for r in p['regions']))
                chunks.append((raw,_search_text(raw,p.get('block_label') or heading),evidence))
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
        if p['kind']=='table': continue  # Table cells have their own row ownership contract. / Ô bảng có quy tắc chủ vùng theo hàng riêng.
        spans=sorted((e['paragraph_start'],e['paragraph_end'],raw) for raw,e in by_parent.get(p['id'],[]))
        prev=0; omitted=excluded_ornaments(p)
        for a,b,raw in spans:
            if not prev<=a<b<=len(p['text']) or not allowed_gap(p['text'],prev,a,omitted) or any(a<hi and b>lo for lo,hi in omitted) or raw!=p['text'][a:b]:
                raise ValueError('SENTENCE_COVERAGE_MISMATCH')
            prev=b
        if not allowed_gap(p['text'],prev,len(p['text']),omitted): raise ValueError('SENTENCE_COVERAGE_MISMATCH')
