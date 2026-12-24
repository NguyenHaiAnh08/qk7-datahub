"""Machine selection of source readings / Chính sách máy chọn bản đọc nguồn."""
from storage.source_records import (candidate, compact, physical_order, text_of, valid_box, iom,
                             _table_valid, intersection, area)
from .reading_quality import agree_on_critical, content_loss

AUDIT_ENGINES={'ocr2docx-gap','ocr2docx-unresolved','table-grid','table-retry-audit'}


def _exact_choice(review):
    perfect = perfect_choice(review)
    blocked = (review.get('perfect_structural_block') or review.get('table_cells')
               or review.get('overlapping_owners') or review.get('standalone'))
    if perfect and not blocked and undisputed(review):
        return dict(text=perfect['text'], auto_score=1., auto_engine=perfect['engine'])
    return None


def _retry_choice(review):
    consensus = review.get('retry_consensus')
    if consensus and review.get('status') == 'PENDING' and not review.get('doubts'):
        matches = [r for r in review.get('readings', [])
                   if r.get('engine', '').startswith('retry:region:')
                   and compact(r['text']) == compact(consensus)]
        if len(matches) >= 2:
            top = max(matches, key=lambda r: r['score'])
            return dict(text=top['text'], auto_score=float(top['score']), auto_engine=top['engine'])
    return None


def auto_choice(review):
    """Machine selection from agreeing evidence only; a high score alone never settles a card.
    Máy chỉ chọn khi bằng chứng đồng thuận; riêng điểm cao không bao giờ chốt thẻ."""
    exact = _exact_choice(review)
    return exact if exact is not None else _retry_choice(review)


def undisputed(review):
    """No reading says something else, and the card names no doubtful word. / Không có bản đọc nào nói khác, và thẻ không nêu từ đáng ngờ nào."""
    # Such a card holds a single reading, so nothing on it can disagree; only a person closes it.
    # Thẻ này chỉ có một bản đọc nên không thể có bất đồng; chỉ người duyệt mới được đóng.
    if review.get('doubts'):
        return False
    texts = [r['text'] for r in review.get('readings', []) if r.get('engine') not in AUDIT_ENGINES
             and isinstance(r.get('text'), str) and r['text'].strip()]
    return len({compact(t) for t in texts}) <= 1 and agree_on_critical(texts)


def perfect_choices(review):
    """A real 1.0, not rounded UI score / Điểm 1.0 thật, không làm tròn."""
    if review.get('status')!='PENDING': return []
    values=[r for r in review.get('readings',[]) if r.get('score')==1.0
            and r.get('engine') not in AUDIT_ENGINES and isinstance(r.get('text'),str)
            and r['text'].strip() and valid_box(r.get('box'))]
    # Stable order follows the fusion policy (primary reading first).
    # Thứ tự ổn định theo chính sách hợp nhất, không chọn ngẫu nhiên khi đồng điểm.
    return values


def perfect_choice(review):
    """First exact score candidate / Ứng viên điểm tuyệt đối đầu tiên."""
    values=perfect_choices(review)
    return values[0] if values else None


def apply_perfect(regions, review, page):
    """Select source regions without replacing a table grid or losing word boxes.
    Chọn vùng nguồn thật; không làm mất lưới bảng hoặc tọa độ từ.
    """
    if review.get('grid_conflict'):
        review['perfect_structural_block']=True
        return False
    # Two readers that disagree need a person even when one scores 1.0. / Hai bản đọc khác nhau cần người xem dù một bản đạt 1.0.
    if not undisputed(review): return False
    for reading in perfect_choices(review):
        if apply_reading(regions,review,page,reading,policy='exact_score_v4'):
            review.pop('perfect_structural_block',None)
            return True
    return False


def apply_reading(regions, review, page, reading, *, policy, operator=False):
    """Apply physical selection / Áp dụng lựa chọn vùng nguồn."""
    if reading is None: return False
    if review.get('overlapping_owners'):
        review['perfect_structural_block']=True
        return False
    owner=review.get('owner_id')
    members=[r for r in regions if r.get('owner_id')==owner]
    originals=[]
    for member in members:
        originals.append(member)
        originals.extend(member.get('alternatives',[]))
    ids=reading.get('candidate_ids')
    matches=[r for r in originals if (r['candidate_id'] in ids if ids else r.get('origin')==reading['engine'])]
    if not matches and len(members)==1 and compact(members[0]['text'])==compact(reading['text']) and reading['engine'].startswith('native'):
        matches=members[:]
    matches=physical_order(matches)
    if matches and (compact(text_of(matches))!=compact(reading['text']) or
                    any(iom(a['box'],b['box'])>=.65 for i,a in enumerate(matches) for b in matches[i+1:])):
        matches=[]
    is_table=any(r.get('kind')=='table' for r in members)
    if is_table and (len(matches)!=1 or not _table_valid(matches[0]) or matches[0].get('kind')!='table'):
        # A perfect flattened line is not a selectable cell grid. Keep the structural issue.
        # Dòng chữ đủ điểm không đồng nghĩa lưới ô hợp lệ; vẫn phải kiểm tra cấu trúc.
        review['perfect_structural_block']=True
        return False
    unresolved=review.get('unresolved_words',[])+[w for m in members for w in m.get('unresolved_words',[])]
    if (any(not valid_box(w.get('box')) or intersection(w['box'],reading['box'])/area(w['box'])<.85 for w in unresolved)
            or any(intersection(m['box'],reading['box'])/area(m['box'])<.65 for m in members)):
        # A partial reading cannot own text outside its bounds. / Không tự nhận vùng thiếu chữ.
        review['perfect_structural_block']=True
        return False
    if not operator and policy!='active_text':
        # One gate for every machine path: never lose digits, names, negation or text. / Một chốt cho mọi đường máy chọn: không mất số, tên, phủ định hay nội dung.
        loss=content_loss(text_of(members),reading['text']) if members else None
        if loss:
            review['replacement_refused']=loss
            return False
    if operator and matches and text_of(matches)!=reading['text']:
        return False
    if not matches:
        # Use a retry's actual coordinates, not the union of different source readings.
        # Dùng tọa độ thật của kết quả đọc lại.
        retry=next((r for r in review.get('retry_readings',[]) if r.get('engine')==reading['engine'] and r.get('text')==reading['text']),None)
        if retry:
            matches=[candidate(r,reading['engine'],page) for r in retry['lines']]
        elif not operator and (len(members)==1 or review.get('standalone')):
            matches=[candidate(dict(text=reading['text'],box=reading['box'],engine=reading['engine'],score=reading['score']),reading['engine'],page)]
        else:
            review['perfect_structural_block']=True
            return False
    # Prevent new ownership overlap with a different accepted region. / Không lấn chủ vùng khác.
    if any(iom(r['box'],other['box'])>=.65 for r in matches for other in regions
           if other.get('owner_id')!=owner and not other.get('pending')):
        review['perfect_structural_block']=True
        return False
    # Never lose alternative source identities; no duplicate ownership in the selected list.
    # Giữ các ứng viên còn lại trong dấu vết kiểm toán.
    chosen={r['candidate_id'] for r in matches}
    audit=[]; seen=set()
    for r in originals:
        cid=r['candidate_id']
        if cid not in chosen and cid not in seen:
            audit.append({k:v for k,v in r.items() if k!='alternatives'});seen.add(cid)
    base=members[0] if members else review
    layout={k:base[k] for k in ('page_type','page_size','columns') if k in base}
    replacements=[]
    for r in matches:
        item={k:v for k,v in r.items() if k!='alternatives'}
        item.update(layout,owner_id=owner,pending=False,auto_accepted=True,auto_engine=reading['engine'],auto_score=reading['score'],score=reading['score'],verified=False)
        if operator:
            for key in ('auto_accepted','auto_engine','auto_score'): item.pop(key,None)
            item.update(verified=True,score=1.0)
        replacements.append(item)
    if audit: replacements[0]['alternatives']=audit
    pos=next((i for i,r in enumerate(regions) if r.get('owner_id')==owner),len(regions))
    regions[:]=[r for r in regions if r.get('owner_id')!=owner]
    regions[pos:pos]=replacements
    if not members: regions[:]=physical_order(regions)
    review.update(status='APPROVED',confirmed=reading['text'],confirmed_by='auto_rank',auto_score=reading['score'],auto_engine=reading['engine'],
                  auto_policy=policy,perfect_conflict=any(compact(r['text'])!=compact(reading['text']) for r in review['readings'] if r.get('score')==1.0 and r.get('text')))
    if operator:
        for key in ('auto_score','auto_engine','auto_policy','perfect_conflict'): review.pop(key,None)
        review.update(confirmed_by='operator',selected_engine=reading['engine'],selected_score=reading['score'])
    return True


def apply_consensus(regions, review, page):
    """Reuse confirmed crop geometry or a validated grid / Dùng vùng đọc lại hoặc lưới đã đối chiếu."""
    if review.get('doubts'): return False
    if review.get('status')!='PENDING': return False
    if review.get('table_retry_consensus'):
        members=[r for r in regions if r.get('owner_id')==review.get('owner_id')]
        if len(members)!=1 or not _table_valid(members[0]): return False
        score=min(r['score'] for c in review['retry_cells'] for r in c['readings'])
        members[0].update(pending=False,auto_accepted=True,score=score,auto_score=score,auto_engine='retry:cell-consensus',verified=False)
        review.update(status='APPROVED',confirmed=members[0]['text'],confirmed_by='auto_rank',auto_score=score,auto_engine='retry:cell-consensus',auto_policy='cell_consensus_v4')
        return True
    if review.get('image_consensus'):
        # The OCR reading that the image model confirmed keeps its own word boxes and score. / Bản OCR được model ảnh xác nhận giữ khung từ và điểm của chính nó.
        backed=next((r for r in review.get('retry_readings',[]) if compact(r['text'])==compact(review['image_consensus'])),None)
        return apply_reading(regions,review,page,backed,policy='image_support_v1')
    if not review.get('retry_consensus'): return False
    matches=[r for r in review.get('retry_readings',[]) if compact(r['text'])==compact(review['retry_consensus'])]
    if len(matches)!=2 or min(r['score'] for r in matches)<.90: return False
    return apply_reading(regions,review,page,max(matches,key=lambda r:r['score']),policy='crop_consensus_v4')
