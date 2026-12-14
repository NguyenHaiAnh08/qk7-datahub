"""Estimate work progress from real completed pages and measured sub-batches. / Ước lượng tiến độ từ trang hoàn tất và lô con đã đo."""
WEIGHTS={'extraction':.30,'quality':.05,'review':.30,'embedding':.25,'index':.08,'publication':.02}
DIGITAL={'extraction':.06,'quality':.04,'review':.19,'embedding':.61,'index':.08,'publication':.02}
SCAN={'extraction':.67,'quality':.05,'review':.09,'embedding':.11,'index':.06,'publication':.02}


def _percent(job):
    """Weight completed work by the observed page types. / Đặt trọng số công việc hoàn tất theo loại trang quan sát được."""
    counters=job.get('progress',{})
    kinds=job.get('_page_types',{})
    # Blend measured document classes; weights are estimates, never a time-based timer. / Kết hợp loại tài liệu thực; trọng số là ước lượng, không phải bộ đếm thời gian.
    if kinds:
        scanned=sum(v!='DIGITAL' for v in kinds.values())/len(kinds)
        weights={k:(1-scanned)*DIGITAL[k]+scanned*SCAN[k] for k in WEIGHTS}
    else: weights=WEIGHTS
    partial=job.get('_partial_pages',{})
    fraction=0.
    for phase,weight in weights.items():
        c=counters.get(phase,{})
        total=c.get('total',0)
        if total:
            done=max(c.get('done',0),partial.get(phase,0))
            fraction+=weight*min(1.,done/total)
    job['progress_weights']=weights
    job['percent']=round(min(99.9,100*fraction),1)


def apply_progress(job,event):
    """Update job progress from measured stage or batch units. / Cập nhật tiến độ từ đơn vị công đoạn hoặc lô đã đo."""
    phase=event['phase'];completed=max(0,int(event['completed']));total=max(0,int(event['total']))
    if phase.endswith('_batch'):
        # Keep separate work groups; overlapping pages/models must not overwrite each other. / Giữ nhóm công việc riêng để trang/model chồng lấp không ghi đè nhau.
        key=':'.join(str(event.get(k,'')) for k in ('phase','version','page','page_end','model','parent_span_id'))
        batches=job.setdefault('batch_progress',{})
        batches[key]={k:v for k,v in event.items() if k!='kind'}
        while len(batches)>32: batches.pop(next(iter(batches)))
        parent=phase.removesuffix('_batch')
        if parent in ('embedding','review') and total and 'base_pages' in event:
            # A fraction of the pages represented by this batch; not a committed-page count. / Tỷ phần trang do lô đại diện, không phải số trang đã commit.
            estimate=event['base_pages']+event.get('batch_pages',1)*min(completed,total)/total
            partial=job.setdefault('_partial_pages',{})
            partial[parent]=max(partial.get(parent,0),estimate)
        _percent(job);return
    if phase not in WEIGHTS:return
    counters=job.setdefault('progress',{})
    counters[phase]={'done':min(completed,total),'total':total,'unit':event.get('unit','page')}
    if phase=='extraction':
        job['total']=total
        if event.get('page') and event.get('page_type'):
            job.setdefault('_page_types',{})[event['page']]=event['page_type']
    if phase=='index':job['done']=min(completed,total)
    if 'pending_reviews' in event:job['pending_reviews']=event['pending_reviews']
    _percent(job)
