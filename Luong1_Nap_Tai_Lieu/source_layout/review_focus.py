"""Compact review projection; immutable ownership stays intact.
Hiển thị phần nghi vấn, không thay đổi chủ vùng hoặc chữ nguồn.
"""
from difflib import SequenceMatcher
import re
from storage.source_records import valid_box, intersection, area, compact, physical_order, union_box
from .review_segments import review_segments, line_breaks, same_line
WORD_LIMIT = 6  # longer disputes are reviewed by line / vị trí dài hơn thì duyệt theo dòng


def tokens(text):
    # Keep trailing whitespace so reconstruction is byte-for-byte exact.
    # Giữ khoảng trắng cuối từ để ghép lại đúng nguyên văn.
    return list(re.finditer(r'\S+\s*',text))


def span(text, matches, start, end):
    a=matches[start].start() if start<len(matches) else len(text)
    b=matches[end-1].end() if end>start else a
    return a,b


def word_geometry(text, members):
    """Map full multi-line readings / Ánh xạ bản đọc nhiều dòng, giữ tọa độ thật."""
    expected=[m.group().strip() for m in tokens(text)]
    for member in members:
        words=member.get('word_boxes') or []
        if words and all(valid_box(w.get('box')) for w in words) and [w['text'].strip() for w in words]==expected:
            return [w['box'] for w in words]
    return []


def combined_readings(review, members):
    # Aggregate exact physical candidate groups and retry lines, not paragraph rectangles.
    # Gom đúng nhóm ứng viên và dòng đọc lại, không lấy khung cả đoạn làm khung từ.
    candidates=members+[a for member in members for a in member.get('alternatives',[])]
    by_id={r.get('candidate_id'):r for r in candidates if r.get('candidate_id')}
    groups=[]
    for reading in review.get('readings',[]):
        ids=reading.get('candidate_ids',[])
        if ids and all(cid in by_id for cid in ids): groups.append([by_id[cid] for cid in ids])
    groups.extend(r.get('lines',[]) for r in review.get('retry_readings',[]))
    for lines in groups:
        if not lines or not all(valid_box(r.get('box')) and r.get('word_boxes') for r in lines): continue
        ordered=physical_order(lines)
        candidates.append(dict(text=' '.join(r['text'] for r in ordered),
                               word_boxes=[w for r in ordered for w in r['word_boxes']]))
    candidates.extend(line for r in review.get('retry_readings',[]) for line in r.get('lines',[]))
    return candidates


def aligned_geometry(text, candidates):
    """Recover matching words from independent OCR, never interpolate coordinates.
    Khôi phục tọa độ chữ khớp từ OCR độc lập, không nội suy khung ảnh.
    """
    exact=word_geometry(text,candidates)
    if exact: return exact
    target=[m.group().strip() for m in tokens(text)]
    proposed=[[] for _ in target]
    for candidate in candidates:
        words=candidate.get('word_boxes') or []
        if not words or not all(valid_box(w.get('box')) for w in words): continue
        source=[w['text'].strip() for w in words]
        if len(source)>2000 or len(target)>2000: continue
        for a,b,n in SequenceMatcher(None,target,source,autojunk=False).get_matching_blocks():
            # A repeated isolated token is ambiguous; require surrounding matched words.
            # Từ lặp đơn lẻ mơ hồ; cần cụm khớp hoặc từ duy nhất.
            for k in range(n):
                if n>=2 or (target.count(target[a+k])==source.count(source[b+k])==1):
                    proposed[a+k].append(words[b+k]['box'])
    return [min(bs,key=area) if bs and all(intersection(bs[0],b)/min(area(bs[0]),area(b))>=.6 for b in bs) else None for bs in proposed]


def context_boxes(geometry,lo,hi):
    # Include one adjacent word on the same line; split crops across lines.
    # Kèm một từ liền kề cùng dòng; tách ảnh nếu khác dòng.
    hit=[b for b in geometry[lo:hi] if b]
    if not hit: return []
    for j in (lo-1,hi):
        if 0<=j<len(geometry) and geometry[j]:
            b=geometry[j]; anchor=hit[0] if j<lo else hit[-1]
            if min(b[3],anchor[3])-max(b[1],anchor[1])>=.55*min(b[3]-b[1],anchor[3]-anchor[1]):
                hit.append(b)
    lines=[]
    for b in sorted(hit,key=lambda b:(b[1],b[0])):
        if lines and min(lines[-1][3],b[3])-max(lines[-1][1],b[1])>=.55*min(lines[-1][3]-lines[-1][1],b[3]-b[1]):
            lines[-1]=union_box([lines[-1],b])
        else: lines.append(b)
    return lines


def review_hunks(texts, matches, geometry, unknown):
    """Each dispute gets two visible choices and a small physical crop.
    Mỗi vị trí nghi vấn có hai lựa chọn và ảnh cắt nhỏ.
    """
    if not texts or max(map(len,matches))>2000: return []
    base=matches[0]; other=matches[1] if len(texts)==2 else base
    opcodes=SequenceMatcher(None,[m.group().strip() for m in base],
                            [m.group().strip() for m in other],autojunk=False).get_opcodes()
    changes=[]; long_runs=[]
    for tag,a,b,c,d in opcodes:
        # A long fully different run is garbled text, not separate words / Chuỗi khác hẳn dài là chữ lỗi, không phải từng từ.
        if tag!='equal' and max(b-a,d-c)>WORD_LIMIT: long_runs.append((a,b))
        if tag=='replace' and b-a==d-c:
            changes.extend((a+j,a+j+1,c+j,c+j+1) for j in range(b-a))
        elif tag!='equal': changes.append((a,b,c,d))
        else:
            for j in range(b-a):
                if any(g and any(intersection(g,u)/min(area(g),area(u))>=.6 for u in unknown)
                       for g in (geometry[0][a+j] if geometry[0] else None,
                                 geometry[1][c+j] if len(geometry)>1 and geometry[1] else None)):
                    changes.append((a+j,a+j+1,c+j,c+j+1))
    result=[]; breaks=[line_breaks(g) for g in geometry]
    for a,b,c,d in changes:
        # Only the uncertain token is editable; context is display-only.
        # Chỉ sửa từ nghi vấn, từ kề chỉ để đọc ngữ cảnh.
        start,end=span(texts[0],base,a,b)
        while end>start and texts[0][end-1].isspace(): end-=1
        variants=[]; crops=[]
        for i,lo,hi in ((0,a,b),(1,c,d))[:len(texts)]:
            ms=matches[i]; raw=texts[i]; x,y=span(raw,ms,lo,hi)
            previous=ms[lo-1].group().strip() if lo else ''
            following=ms[hi].group().strip() if hi<len(ms) else ''
            variants.append(dict(text=raw[x:y].strip(),before=previous,after=following))
            for box in context_boxes(geometry[i],lo,hi):
                # One crop per printed line: merge boxes of both readings. / Mỗi dòng in một ảnh cắt: gộp khung hai bản đọc.
                k=next((k for k,o in enumerate(crops) if same_line(o,box) and intersection(box,o)>0),None)
                if k is None: crops.append(box)
                else: crops[k]=union_box([crops[k],box])
        # Insertion needs a real separator when replacing a zero-length span.
        # Chèn từ cần khoảng trắng thật khi thay đoạn rỗng.
        # A dispute crossing printed lines is not a word / Vị trí trải qua nhiều dòng in không phải là một từ.
        own=[geometry[i][lo:hi] if geometry[i] else [] for i,lo,hi in ((0,a,b),(1,c,d))[:len(geometry)]]
        crossed=len(own)==2 and all(own[0]+own[1]) and own[0] and own[1] and not same_line(own[0][0],own[1][0])
        wide=crossed or any(lo<=a and b<=hi for lo,hi in long_runs) or any(j in breaks[i] for i,lo,hi in ((0,a,b),(1,c,d))[:len(breaks)] for j in range(lo+1,hi))
        result.append(dict(start=start,end=end,variants=variants,boxes=crops,multiline=wide,
                           prefix=' ' if a==b and a==len(base) and a and not texts[0][-1].isspace() else '',
                           suffix=' ' if a==b and a<len(base) else ''))
    # Two readings that agree on a word settle it; never ask to pick between identical texts.
    # Hai bản đọc giống nhau ở một từ là đã thống nhất; không bắt chọn giữa hai chữ y hệt.
    from .review_settle import same_reading
    result=[h for h in result if len(h['variants'])<2 or not same_reading([v['text'] for v in h['variants']])]
    # Python offsets never go to JS for slicing: immutable intervening fragments.
    # Không cắt offset Python bằng JS: chuyển các đoạn bất biến riêng.
    cursor=0
    for h in result:
        h['fixed_before']=texts[0][cursor:h['start']];cursor=h['end']
    if result: result[-1]['fixed_after']=texts[0][cursor:]
    return result

def uncertain_boxes(review,members):
    """Collect actual unresolved ink boxes / Thu tọa độ mực chưa đọc thực tế."""
    words=list(review.get('unresolved_words',[]))
    for member in members:
        words.extend(member.get('unresolved_words',[]))
    words.extend(r for r in review.get('readings',[]) if r.get('engine') in ('ocr2docx-gap','ocr2docx-unresolved'))
    result=[]
    for word in words:
        b=word.get('box')
        if valid_box(b) and b not in result: result.append(b)
    return result


def _parts(text, ranges):
    # Build editable ranges on the backend: avoids JS UTF-16 offset mismatch.
    # Tạo đoạn sửa ở backend, tránh lệch offset Unicode giữa Python và JS.
    merged=[]
    for a,b in sorted(ranges):
        if merged and a<=merged[-1][1]: merged[-1]=(merged[-1][0],max(b,merged[-1][1]))
        else: merged.append((a,b))
    cursor=0; result=[]
    for a,b in merged:
        if cursor<a: result.append(dict(fixed=text[cursor:a]))
        # Freeze boundary spaces; typing only the corrected word must not join words.
        # Giữ khoảng trắng biên, người dùng chỉ cần gõ từ đã sửa.
        fragment=text[a:b]; tail=len(fragment)-len(fragment.rstrip())
        head=len(fragment)-len(fragment.lstrip())
        if head: result.append(dict(fixed=fragment[:head]))
        end=len(fragment)-tail if tail else len(fragment)
        result.append(dict(editable=fragment[head:end]))
        if tail: result.append(dict(fixed=fragment[end:]))
        cursor=b
    if cursor<len(text): result.append(dict(fixed=text[cursor:]))
    return result


def text_focus(review, members, options):
    """Return only disputed tokens; never guess a physical crop from character offsets.
    Trả từ khác biệt, không suy đoán vị trí ảnh từ offset ký tự.
    """
    boxes=uncertain_boxes(review,members)
    result=dict(boxes=boxes,options=[],parts=[],localized=False,uncertain=bool(boxes))
    if not options: return result
    texts=[o['text'] for o in options]; matches=[tokens(t) for t in texts]
    candidates=combined_readings(review,members)
    geometry=[aligned_geometry(t,candidates) for t in texts]
    result['hunks']=review_hunks(texts,matches,geometry,boxes)
    # Sentence-sized steps for regions word hunks cannot cover / Từng đoạn ngắn khi không sửa được theo từ.
    result['segments']=review_segments(texts,matches,geometry,boxes)
    changes=[[] for _ in texts]; mapped=[set() for _ in texts]
    if len(texts)==2 and max(map(len,matches))<=2000:
        diff=SequenceMatcher(None,[m.group().strip() for m in matches[0]],[m.group().strip() for m in matches[1]],autojunk=False)
        for tag,a,b,c,d in diff.get_opcodes():
            if tag=='equal': continue
            for i,lo,hi in ((0,a,b),(1,c,d)):
                changes[i].append(span(texts[i],matches[i],lo,hi))
                mapped[i].update(range(lo,hi))
    # Unreadable words may be identical in the two candidate readings.
    # Từ chưa đọc rõ có thể giống nhau ở cả hai bản đọc.
    unknown_mapped=not boxes
    for i,geom in enumerate(geometry):
        hits=set()
        for box in boxes:
            local={j for j,b in enumerate(geom) if b and intersection(box,b)/min(area(box),area(b))>=.6}
            hits.update(local)
            if i==0 and not local: unknown_mapped=False
        if i==0 and boxes and geom:
            unknown_mapped=all(any(b and intersection(box,b)/min(area(box),area(b))>=.6 for b in geom) for box in boxes)
        for j in hits: changes[i].append(span(texts[i],matches[i],j,j+1))
        mapped[i].update(hits)
    for i,geom in enumerate(geometry):
        for j in sorted(mapped[i]):
            if j<len(geom) and geom[j] and geom[j] not in result['boxes']: result['boxes'].append(geom[j])
    for i,text in enumerate(texts):
        snippets=[p['editable'].strip() for p in _parts(text,changes[i]) if 'editable' in p]
        result['options'].append(snippets)
    # If any unknown ink is not mapped, require a full owner edit when necessary.
    # Mực chưa ánh xạ được vẫn phải có đường sửa toàn vùng.
    if changes[0] and all(a<b for a,b in changes[0]) and unknown_mapped and not review.get('overlapping_owners'):
        result['parts']=_parts(texts[0],changes[0]);result['localized']=True
    # A missing crop for an insertion or unmapped alternative needs whole-region context. / Thiếu ảnh cắt ở vùng chèn hoặc phương án chưa ánh xạ thì cần ngữ cảnh toàn vùng.
    result['complete_geometry']=bool(result['boxes']) and all(not ranges or (geom and all(geom) and all(a!=b for a,b in ranges))
        for geom,ranges in zip(geometry,changes)) and unknown_mapped
    result['hunks_editable']=bool(result['hunks']) and not any(h['multiline'] for h in result['hunks']) and unknown_mapped and not review.get('overlapping_owners') and not review.get('perfect_structural_block')
    return result


def table_focus(review,table):
    """Expose uncertain cells only if their location is established.
    Chỉ thu gọn ô khi xác định được vị trí lỗi; lỗi lưới vẫn phải đối chiếu toàn bảng.
    """
    if review.get('grid_conflict'):
        return []
    cells=table.get('cells',[]); boxes=uncertain_boxes(review,[table])
    keys={tuple(k) for k in review.get('conflict_cells',[])}
    retries={(r['row'],r['column']):r['readings'] for r in review.get('retry_cells',[])}
    for cell in cells:
        key=(cell['row'],cell['column'])
        if cell.get('unresolved_words') or any(intersection(b,cell['box'])/area(b)>=.6 for b in boxes):
            keys.add(key)
        if key in retries:
            variants=retries[key]
            if len(variants)<2 or any(compact(v['text'])!=compact(cell['text']) or v['score']<.90 for v in variants):
                keys.add(key)
    # If some unknown ink was outside every cell, don't pretend localization is complete. / Nếu mực chưa rõ nằm ngoài mọi ô thì việc khoanh vùng vẫn chưa đầy đủ.
    if any(not any(intersection(b,c['box'])/area(b)>=.6 for c in cells) for b in boxes): return []
    return [list(k) for k in sorted(keys)]
