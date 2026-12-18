"""Select source readings with provenance / Chọn bản đọc có tham chiếu nguồn và kiểm tra dữ kiện."""
from .source_layout.selection import apply_perfect, apply_consensus, apply_reading

from .source_layout.selection import auto_choice as _auto_choice

THRESHOLD = .99

def auto_choice(review):
    """Reuse the source selection policy / Dùng chung chính sách tự chọn nguồn."""
    return _auto_choice(review, threshold=THRESHOLD)


def accept_page_choices(regions,reviews,page,*,optional=True):
    """Resolve safe choices before checkpoint / Tự chọn bản an toàn trước khi lưu mốc."""
    from .duyet import apply_review
    accepted=0
    for review in reviews:
        if accept_active_text(regions,review,page):
            accepted+=1
            continue
        if apply_perfect(regions,review,page):
            accepted+=1
            continue
        if not optional:
            continue
        if apply_consensus(regions,review,page):
            accepted+=1
            continue
        choice=auto_choice(review)
        if choice is None:
            continue
        members=[r for r in regions if r.get('owner_id')==review.get('owner_id')]
        if len(members)!=1 or any(r.get('kind')=='table' for r in members):
            continue
        reading=next((r for r in review['readings'] if r['text']==choice['text'] and r['engine']==choice['auto_engine'] and r['score']==choice['auto_score']),None)
        if apply_reading(regions,review,page,reading,policy='guarded_rank_v4'):
            accepted+=1
    if accepted:
        from ingestion_services.flow_metrics import report
        report('Automatic source review',{'page':page,'accepted':accepted,'threshold':THRESHOLD})
    return accepted


def accept_active_text(regions,review,page):
    """Trust visible PDF text with real geometry / Tin lớp chữ PDF nhìn thấy, có tọa độ thật."""
    if review.get('status')!='PENDING': return False
    for reading in review.get('readings',[]):
        if reading.get('engine')!='native': continue
        ids=set(reading.get('candidate_ids',[]))
        candidates=[r for m in regions if m.get('owner_id')==review.get('owner_id')
                    for r in [m,*m.get('alternatives',[])]]
        native=[r for r in candidates if r.get('candidate_id') in ids]
        if not native or any(not r.get('native_visible') or r.get('native_hidden') or r.get('score',0)<.55 for r in native):
            continue
        if apply_reading(regions,review,page,reading,policy='active_text'):
            for r in regions:
                if r.get('owner_id')==review.get('owner_id'): r.update(verified=True)
            review['confirmed_by']='active_text'
            return True
    return False
