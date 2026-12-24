"""Select source readings with provenance / Chọn bản đọc có tham chiếu nguồn và kiểm tra dữ kiện."""
from .source_layout.selection import apply_perfect, apply_consensus, apply_reading, auto_choice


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
    if accepted:
        from ingestion_services.flow_metrics import report
        report('Automatic source review',{'page':page,'accepted':accepted})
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
