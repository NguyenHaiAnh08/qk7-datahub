"""Targeted second reading / Đọc lại vùng chưa xác minh từ ảnh gốc."""
from collections import defaultdict
from pathlib import Path
from time import monotonic
from PIL import Image, ImageOps
from document_core.layout_base import scan_rows
from document_core.ocr_recognition import word_rows
from document_core.scan_cleanup import normalize_paper, monochrome
from ingestion_services.ocr_settings import settings_for
from .page_marks import clean_crop
from storage.source_records import compact, union_box, intersection, area, protected, valid_box, text_of


def _read(image, folder, language, settings, bounds, mode):
    """Use OCR2DOCX preprocessing and TSV / Dùng tiền xử lý và TSV OCR2DOCX."""
    normalized = normalize_paper(image)
    raster = normalized if mode == 6 else monochrome(normalized, gentle=True)
    border = 12
    raster = ImageOps.expand(raster, border=border, fill=255)
    rows = scan_rows(raster, folder, language, settings, segmentation=mode)
    lines=defaultdict(list)
    x0,y0,x1,y1=bounds
    for row, rect in word_rows(rows):
        coords=[max(0.,min(1.,(v-border)/size)) for v,size in zip(rect,(image.width,image.height)*2)]
        box=[start+(end-start)*v for start,end,v in zip((x0,y0)*2,(x1,y1)*2,coords)]
        if valid_box(box):
            lines[tuple(row.get(k,'') for k in ('block_num','par_num','line_num'))].append(
                dict(text=row['text'].strip(),box=box,score=max(0.,min(1.,float(row['conf'])/100))))
    # Keep actual minimum word confidence / Giữ điểm thấp nhất của từ, không nâng điểm.
    return [dict(text=' '.join(w['text'] for w in words),box=union_box(w['box'] for w in words),
                 word_boxes=words,score=min(w['score'] for w in words),engine='ocr2docx-region-retry')
            for words in lines.values() if words]


def _variants(page, bounds, folder, language, settings, deadline):
    """Render the exact crop and perform one independent recovery round.
    Kết xuất đúng vùng và đọc lại một vòng với hai kiểu phân đoạn.
    """
    import pymupdf
    width,height=page.rect.width,page.rect.height
    clip=pymupdf.Rect([v*s for v,s in zip(bounds,(width,height)*2)]) & page.rect
    if clip.is_empty: return []
    zoom=min(5.,2400/max(clip.width,clip.height))
    pix=page.get_pixmap(matrix=pymupdf.Matrix(zoom,zoom),clip=clip,alpha=False)
    image=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
    # Re-reads use the same seal/watermark-free layer as the page OCR. / Đọc lại dùng cùng lớp ảnh đã bỏ dấu, watermark như OCR trang.
    image=clean_crop(image,[clip.x0/width,clip.y0/height,clip.x1/width,clip.y1/height],Path(folder),page.number+1)
    variants=[]
    for mode in (6,11):
        if monotonic()>=deadline: break
        local=dict(settings,ocr_timeout_seconds=max(1,min(settings['ocr_timeout_seconds'],int(deadline-monotonic()))))
        try:
            lines=_read(image,folder,language,local,bounds,mode)
        except (ValueError,OSError,RuntimeError,TypeError):
            continue
        if lines:
            variants.append(dict(text=text_of(lines),box=union_box(r['box'] for r in lines),
                                 score=min(r['score'] for r in lines),engine=f'retry:region:{mode}',lines=lines))
    return variants


def _consensus(variants):
    """Require both passes and 90+ actual scores / Hai lượt đồng thuận, điểm thực từ 90."""
    return (len(variants)==2 and bool(compact(variants[0]['text']))
            and compact(variants[0]['text'])==compact(variants[1]['text'])
            and min(r['score'] for r in variants)>=.90)


def _retry_table(review, table, read, budget):
    """Re-read actual cells, never flatten a grid / Đọc lại ô thật, không làm phẳng bảng."""
    used=0; details=[]; all_agree=True
    for cell in table['cells']:
        if not cell['text'].strip() and not cell.get('unresolved_words'):
            continue
        if used>=budget:
            all_agree=False; break
        used+=1
        variants=read(cell['box'])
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
    return used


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
    language=vision.selection.get('scan','auto')
    if language not in ('vie','eng','vie+eng'): language='vie'  # Default OCR is Vietnamese. / OCR mặc định là tiếng Việt.
    pending=[r for r in reviews if r.get('status')=='PENDING']
    if not pending: return
    try: settings=settings_for(vision)
    except (KeyError,ValueError,OSError):
        for review in pending: review['retry_status']='UNAVAILABLE'
        return
    attempted=resolved=0

    def read(bounds):
        """Stop at the page deadline / Dừng khi hết ngân sách thời gian trang."""
        if monotonic()>=deadline or not valid_box(bounds): return []
        try: return _variants(page,bounds,folder,language,settings,deadline)
        except (ValueError,OSError,RuntimeError,TypeError): return []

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
            attempted+=_retry_table(review,table,read,limit-attempted)
            resolved+=bool(review.get('table_retry_consensus'))
            continue
        bounds=review['box']; attempted+=1
        variants=read(bounds)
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
            review['retry_consensus']=added[0]['text']; resolved+=1; continue
        if len(members)!=1: continue
        if any(intersection(r['box'],bounds)/area(bounds)<.65 for r in added): continue
        if review.get('unresolved_words') or any(r.get('engine') in ('ocr2docx-gap','ocr2docx-unresolved') for r in review['readings']): continue
        if any(protected(r['text'])!=protected(added[0]['text']) for r in review['readings'] if r.get('text')): continue
        if not any(compact(r['text'])==compact(added[0]['text']) for r in review['readings'][:-2]): continue
        review['retry_consensus']=added[0]['text']
        if auto_choice(review) is not None: resolved+=1
    report('Source targeted retry',{'page':page_no,'attempted':attempted,'consensus_eligible':resolved,
                                    'remaining':sum(r.get('status')=='PENDING' for r in reviews)})
