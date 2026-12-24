"""Targeted second reading / Đọc lại vùng chưa xác minh từ ảnh gốc."""
from collections import defaultdict
from pathlib import Path
from time import monotonic
from concurrent.futures import ThreadPoolExecutor
from math import ceil, radians, tan
from PIL import ImageOps
from document_core.layout_base import scan_rows
from document_core.ocr_recognition import word_rows
from document_core.scan_cleanup import denoise, normalize_paper
from ingestion_services.ocr_settings import settings_for
from .field_evidence import field_doubts
from .line_render import LINE_POINTS, PAD_X, PAD_Y, page_angle, render_strip
from .page_marks import clean_crop
from .reading_quality import has_critical
from storage.source_records import compact, union_box, intersection, area, protected, valid_box, text_of


# Gray keeps thin tone marks; the smoothed copy survives grain. They fail on different scans, so agreement means more.
# Ảnh xám giữ dấu thanh mảnh; ảnh làm mịn chịu được hạt nhiễu. Hai bản hỏng ở các loại bản quét khác nhau nên đồng thuận mới có giá trị.
MODES = ('gray', 'smooth')
EDGE = .004       # Slack on region edges, as a share of the page. / Dung sai ở mép vùng, theo tỷ lệ trang.
SMOOTH = 12       # Least smoothing of the second reading. / Mức làm mịn tối thiểu của bản đọc thứ hai.
BORDER = 12       # White margin in pixels: Tesseract drops ink on the edge. / Lề trắng (pixel): Tesseract bỏ nét chạm mép.


def _read(image, folder, language, settings, bounds, mode, place=None):
    """Read one crop; boxes come back in page space, limited to `bounds`.
    Đọc một ảnh cắt; khung trả về theo tọa độ trang và chỉ trong `bounds`."""
    raster = normalize_paper(image)
    if mode == 'smooth':
        raster = denoise(raster, SMOOTH)
    rows = scan_rows(ImageOps.expand(raster.convert('L'), border=BORDER, fill=255), folder, language, settings, segmentation=6)
    lines=defaultdict(list)
    x0,y0,x1,y1=bounds
    for row, rect in word_rows(rows):
        box=[v-BORDER for v in rect]
        box=place(box) if place else [start+(end-start)*v/size for start,end,v,size in
                                      zip((x0,y0)*2,(x1,y1)*2,box,(image.width,image.height)*2)]
        box=[max(0.,min(1.,v)) for v in box]
        # The crop shows the whole line; only words centred in the asked region answer for it.
        # Ảnh cắt có cả dòng; chỉ từ có tâm trong vùng cần đọc mới được tính.
        if valid_box(box) and x0-EDGE<=(box[0]+box[2])/2<=x1+EDGE and y0-EDGE<=(box[1]+box[3])/2<=y1+EDGE:
            lines[tuple(row.get(k,'') for k in ('block_num','par_num','line_num'))].append(
                dict(text=row['text'].strip(),box=box,score=max(0.,min(1.,float(row['conf'])/100))))
    # Keep actual minimum word confidence / Giữ điểm thấp nhất của từ, không nâng điểm.
    return [dict(text=' '.join(w['text'] for w in words),box=union_box(w['box'] for w in words),
                 word_boxes=words,score=min(w['score'] for w in words),engine='ocr2docx-region-retry')
            for words in lines.values() if words]


def retry_zoom(clip_width, clip_height, dpi=300, max_pixels=12_000_000):
    """Single-image scale. / Tỉ lệ cho một ảnh, vùng lớn sẽ được chia dải."""
    zoom=max(dpi/72,min(5.,2400/max(clip_width,clip_height)))
    return min(zoom,(max_pixels/max(1e-9,clip_width*clip_height))**.5)


def _variants(page, bounds, folder, language, settings, deadline, dpi=300, max_pixels=12_000_000, *, angle=None, exact=False):
    """Re-read a region from the original PDF: whole line, 300 dpi, upright, cleaned; two independent treatments.
    Đọc lại vùng từ PDF gốc: nguyên dòng, 300 dpi, nắn thẳng, làm sạch; hai cách xử lý độc lập.

    `exact` reads a table cell without its neighbours. / `exact` đọc ô bảng, không kèm ô bên cạnh.
    """
    import pymupdf
    width,height=page.rect.width,page.rect.height
    clip=pymupdf.Rect([v*s for v,s in zip(bounds,(width,height)*2)]) & page.rect
    if clip.is_empty: return []
    if angle is None:
        angle=0. if exact else page_angle(page)
    # Overlap at strip edges. Assign each line by its centre in page coordinates.
    # Chồng lấn mép dải. Phân dòng theo tâm trong hệ tọa độ trang.
    wide=clip.width if exact else max(clip.width+2*PAD_X, width if clip.height<=LINE_POINTS else 0)
    zoom=max(dpi/72, retry_zoom(wide,clip.height,dpi,max_pixels))
    rows=max_pixels//(ceil(wide*zoom)+2)-2
    if rows < 128: return []
    margin=0 if exact else ceil(2*zoom*(PAD_Y+abs(tan(radians(angle)))*wide))
    overlap=min(rows//6, ceil(18*zoom))
    count=max(1,ceil((clip.height*zoom-2*overlap)/max(1,rows-2*overlap-margin)))
    passes={mode:[] for mode in MODES}
    clean=lambda image,box: clean_crop(image,box,Path(folder),page.number+1)

    def read(mode, strip, part):
        local=dict(settings,ocr_timeout_seconds=max(.2,min(settings['ocr_timeout_seconds'],deadline-monotonic())))
        place=lambda box: [v/size for v,size in zip(strip.place(box),(width,height)*2)]
        try:
            return _read(strip.image,folder,language,local,part,mode,place=place)
        except (ValueError,OSError,RuntimeError,TypeError):
            return None

    with ThreadPoolExecutor(len(MODES)) as pool:
        for i in range(count):
            if monotonic()>=deadline or not passes: return []
            top=clip.y0+clip.height*i/count
            bottom=clip.y0+clip.height*(i+1)/count
            part=pymupdf.Rect(clip.x0,max(clip.y0,top-(overlap/zoom if i else 0)),clip.x1,min(clip.y1,bottom+(overlap/zoom if i<count-1 else 0)))
            strip=render_strip(page,part,zoom,angle,True,clean,exact)
            box=[part.x0/width,part.y0/height,part.x1/width,part.y1/height]
            for mode, lines in list(zip(passes,pool.map(lambda mode: read(mode,strip,box),list(passes)))):
                if lines is None:
                    del passes[mode]    # A partly read region is not a reading. / Vùng đọc dở không phải một bản đọc.
                    continue
                passes[mode]+=[line for line in lines
                               if (i==0 or top<=(line['box'][1]+line['box'][3])*height/2)
                               and (i==count-1 or (line['box'][1]+line['box'][3])*height/2<bottom)]
    variants=[]
    for mode, lines in passes.items():
        if lines:
            variants.append(dict(text=text_of(lines),box=union_box(r['box'] for r in lines),
                                 score=min(r['score'] for r in lines),engine=f'retry:region:{mode}',lines=lines))
    return variants


def _consensus(variants):
    """Require both passes and 90+ actual scores / Hai lượt đồng thuận, điểm thực từ 90."""
    return (len(variants)==2 and bool(compact(variants[0]['text']))
            and compact(variants[0]['text'])==compact(variants[1]['text'])
            and min(r['score'] for r in variants)>=.90)


def _retry_table(review, table, read, budget, pool):
    """Re-read actual cells, never flatten a grid / Đọc lại ô thật, không làm phẳng bảng."""
    disputed={tuple(k) for k in review.get('conflict_cells',[])}
    cells=[c for c in table['cells'] if c['text'].strip() or c.get('unresolved_words')]
    weak=lambda c: bool(c.get('unresolved_words') or (c['row'],c['column']) in disputed or field_doubts(c)[1])
    if review.get('code')!='UNVERIFIED_TABLE':
        # Agreement cannot settle a geometry conflict, so only the cells a person must look at are read again.
        # Đọc giống nhau không giải quyết được xung đột hình học, nên chỉ đọc lại các ô người duyệt cần xem.
        cells=[c for c in cells if weak(c)]
    # Spend bounded retries on disputed cells first. / Ưu tiên ngân sách cho ô đang tranh chấp.
    cells.sort(key=lambda c: not weak(c))
    chosen=cells[:max(0,budget)]
    details=[]; all_agree=len(chosen)==len(cells)
    for cell, variants in zip(chosen,pool.map(lambda c: read(c['box'],exact=True),chosen)):
        details.append(dict(row=cell['row'],column=cell['column'],readings=variants))
        if (not _consensus(variants) or compact(cell['text'])!=compact(variants[0]['text'])
                or cell.get('unresolved_words')):
            all_agree=False
    review['retry_cells']=details
    review['retry_status']='READ_AGAIN' if details else 'NO_READING'
    # Conflicts over grid geometry are never settled by OCR text alone.
    # Xung đột hình học lưới không thể xử lý chỉ bằng chữ OCR.
    if all_agree and details and review.get('code')=='UNVERIFIED_TABLE' and not table.get('unresolved_words'):
        review['table_retry_consensus']=True
    review['readings'].append(dict(engine='table-retry-audit',text='',score=0.,box=review['box'],cells=details))
    return len(chosen)


def retry_pending(vision, page, folder, page_no, regions, reviews):
    """One bounded recovery round before checkpoint / Một vòng đọc lại trước checkpoint."""
    from .selection import auto_choice
    from .selection import apply_perfect
    from copy import deepcopy
    from ingestion_services.flow_metrics import report
    options=vision.config.get('source_retry',{})
    if not options.get('enabled',True): return
    limit=max(0,min(128,int(options.get('max_regions',128))))
    deadline=monotonic()+max(1,min(600,float(options.get('page_seconds',180))))
    dpi=max(300.,min(600.,float(options.get('dpi',300))))
    max_pixels=max(1_000_000,min(40_000_000,int(options.get('max_pixels',12_000_000))))
    language=vision.selection.get('scan','auto')
    if language not in ('vie','eng','vie+eng'): language='vie'  # Default OCR is Vietnamese. / OCR mặc định là tiếng Việt.
    pending=[r for r in reviews if r.get('status')=='PENDING']
    if not pending: return
    try: settings=settings_for(vision)
    except (KeyError,ValueError,OSError):
        for review in pending: review['retry_status']='UNAVAILABLE'
        return
    attempted=resolved=0

    # Measured once per page. / Chỉ đo một lần cho mỗi trang.
    try: angle=page_angle(page)
    except (AttributeError,ValueError,RuntimeError): angle=0.

    def read(bounds,exact=False):
        """Stop at the page deadline / Dừng khi hết ngân sách thời gian trang."""
        if monotonic()>=deadline or not valid_box(bounds): return []
        try: return _variants(page,bounds,folder,language,settings,deadline,dpi,max_pixels,angle=angle,exact=exact)
        except (ValueError,OSError,RuntimeError,TypeError): return []

    # Plain regions are independent, so they are read side by side before the ordered decisions below.
    # Các vùng chữ độc lập nên được đọc song song trước khi quyết định lần lượt ở dưới.
    grids={r.get('owner_id') for r in regions if r.get('kind')=='table'}
    plain=[r for r in pending if r.get('owner_id') not in grids and not apply_perfect(deepcopy(regions),deepcopy(r),page_no)][:limit]
    workers=max(1,min(4,int(options.get('workers',2))))
    with ThreadPoolExecutor(workers) as pool:
        ready={id(r):found for r,found in zip(plain,pool.map(lambda r: read(r['box']),plain))}

    for review in pending:
        # Test perfect ownership without mutating the checkpoint. / Kiểm tra điểm tuyệt đối trên bản sao.
        if apply_perfect(deepcopy(regions),deepcopy(review),page_no):
            review['retry_status']='EXACT_SCORE'; continue
        if attempted>=limit or monotonic()>=deadline:
            review['retry_status']='BUDGET_LIMIT'; continue
        members=[r for r in regions if r.get('owner_id')==review.get('owner_id')]
        table=next((r for r in members if r.get('kind')=='table'),None)
        if table:
            # A complete perfect grid will be selected at checkpoint.
            # Lưới đầy đủ đạt tuyệt đối được tự chọn tại checkpoint.
            with ThreadPoolExecutor(workers) as pool:
                attempted+=_retry_table(review,table,read,limit-attempted,pool)
            resolved+=bool(review.get('table_retry_consensus'))
            continue
        bounds=review['box']; attempted+=1
        variants=ready.get(id(review),[])
        review['retry_status']='READ_AGAIN' if variants else 'NO_READING'
        if not variants: continue
        # Store every reading and physical word boxes / Lưu mọi bản đọc và tọa độ từ.
        added=[{k:v for k,v in r.items() if k!='lines'} for r in variants]
        review['readings'].extend(added)
        review['retry_readings']=variants
        if not _consensus(variants) or review.get('overlapping_owners'): continue
        if not members and review.get('standalone'):
            # Both passes read previously unowned ink; no existing owner is replaced.
            # Hai lượt đọc cùng vùng mực chưa có chủ sở hữu, không thay vùng khác.
            if any(intersection(r['box'],bounds)/max(1e-9,area(r['box']))<.95 for r in added): continue
            # Nothing else read this ink, so numbers and names in it need a person. / Không có bản đọc nào khác cho vùng mực này nên số và tên cần người duyệt.
            if has_critical(added[0]['text']): review['retry_status']='CRITICAL_NEEDS_PERSON'; continue
            review['retry_consensus']=added[0]['text']; resolved+=1; continue
        if len(members)!=1: continue
        if any(intersection(r['box'],bounds)/area(bounds)<.65 for r in added): continue
        # A weak word is settled when both re-readings repeat the whole kept line; ink nobody read stays open.
        # Từ yếu được giải quyết khi cả hai bản đọc lại lặp đúng nguyên dòng đang giữ; nét mực chưa ai đọc được vẫn để mở.
        unread=any(r.get('engine')=='ocr2docx-gap' for r in review['readings']) or any(not w.get('text','').strip() for w in review.get('unresolved_words',[]))
        weak=review.get('unresolved_words') or any(r.get('engine')=='ocr2docx-unresolved' for r in review['readings'])
        if unread or weak and (compact(members[0]['text'])!=compact(added[0]['text']) or has_critical(added[0]['text'])): continue
        if any(protected(r['text'])!=protected(added[0]['text']) for r in review['readings'] if r.get('text')): continue
        if not any(compact(r['text'])==compact(added[0]['text']) for r in review['readings'][:-2]): continue
        review['retry_consensus']=added[0]['text']
        if auto_choice(review) is not None: resolved+=1
    for review in pending:
        if review.get('status')=='PENDING' and review.get('retry_status')=='READ_AGAIN' and not review.get('retry_consensus'):
            texts={compact(r['text']) for r in review.get('retry_readings',[])}
            review['retry_status']='UNCHANGED' if len(texts)==1 and texts & {compact(r.get('text','')) for r in review['readings'][:-2]} else 'STILL_DISPUTED'
    report('Source targeted retry',{'page':page_no,'attempted':attempted,'consensus_eligible':resolved,
                                    'remaining':sum(r.get('status')=='PENDING' for r in reviews)})


# Public name for query-time re-reading of one crop. / Tên công khai để đọc lại một vùng lúc truy vấn.
reread_crop = _variants
