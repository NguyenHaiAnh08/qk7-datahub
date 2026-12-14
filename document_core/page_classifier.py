"""Classify sources using drawing order, geometric coverage and rendered evidence. / Phân loại nguồn theo thứ tự vẽ, độ phủ hình học và ảnh kết xuất."""
from PIL import ImageChops
import math
import pymupdf as pdf


def union_area(rectangles):
    """Compute rectangle union area, without counting stacked images twice. / Tính diện tích hợp hình chữ nhật, không đếm trùng ảnh chồng nhau."""
    rects = [r for r in rectangles if not r.is_empty]
    xs = sorted({x for r in rects for x in (r.x0,r.x1)})
    total = 0
    for x0,x1 in zip(xs,xs[1:]):
        intervals = sorted((r.y0,r.y1) for r in rects if r.x0<x1 and r.x1>x0)
        end = -math.inf
        height = 0
        for lo,hi in intervals:
            height += max(0,hi-max(lo,end))
            end = max(end,hi)
        total += (x1-x0)*height
    return total


def page_evidence(page):
    """Find image draws occurring after any text draw in the PDF paint order. / Tìm lượt vẽ ảnh xuất hiện sau lượt vẽ chữ trong PDF."""
    entries = page.get_bboxlog()
    text = [(i,pdf.Rect(r)*page.rotation_matrix) for i,(kind,r) in enumerate(entries)
            if kind in ('fill-text','stroke-text','ignore-text')]
    images = [(i,(pdf.Rect(r)*page.rotation_matrix)&page.rect) for i,(kind,r) in enumerate(entries)
              if kind=='fill-image']
    area = page.rect.get_area()
    # Most scanned pages contain one full-page raster; avoid a large sweep in that case. / Bản quét thường có một ảnh toàn trang; tránh quét hình học lớn trong trường hợp này.
    full = any(r.get_area()>=.999*area for _,r in images)
    coverage = 1.0 if full else union_area([r for _,r in images])/area if area else 0
    late = bool(text and any(i>text[0][0] for i,_ in images))
    covered = bool(text and any(i>text[-1][0] and r.get_area()>=.98*area for i,r in images))
    return {'image_coverage':round(coverage,4),'late_full_image':covered,'late_image':late,
            'has_text':bool(text),'has_image':bool(images),
            '_texts':text,'_images':images}


def classify_page(evidence,before=None,after=None):
    """Discard a fully covered layer only when removal leaves identical pixels. / Chỉ bỏ lớp bị phủ kín khi xóa nó không đổi pixel."""
    if not evidence['has_text']:
        return 'SCAN' if evidence['has_image'] else 'UNKNOWN'
    if not evidence['has_image']:
        return 'DIGITAL'
    if (evidence['late_full_image'] and before is not None and after is not None
            and before.size==after.size and ImageChops.difference(before,after).getbbox() is None):
        return 'SEARCHABLE_SCAN'
    return 'HYBRID'


def hidden_candidates(boxes,evidence,before,after,page_rect):
    """For mixed pages, discard a span only if later raster coverage and pixels agree. / Với trang hỗn hợp, chỉ bỏ span khi độ phủ ảnh phía sau và pixel cùng xác nhận."""
    if before is None or before.size!=after.size:
        return []
    result = []
    sx,sy = before.width/page_rect.width,before.height/page_rect.height
    for i,box in enumerate(boxes):
        if 'bbox' not in box:
            continue
        r = pdf.Rect(box['bbox'])&page_rect
        if r.is_empty:
            continue
        text_orders = [seq for seq,t in evidence['_texts'] if (t&r).get_area()>.10*r.get_area()]
        if not text_orders or not any(seq>max(text_orders) and (img&r).get_area()>=.98*r.get_area()
                                      for seq,img in evidence['_images']):
            continue
        crop = (max(0,math.floor((r.x0-page_rect.x0)*sx)),max(0,math.floor((r.y0-page_rect.y0)*sy)),
                min(before.width,math.ceil((r.x1-page_rect.x0)*sx)),min(before.height,math.ceil((r.y1-page_rect.y0)*sy)))
        if crop[2]>crop[0] and crop[3]>crop[1] and ImageChops.difference(before.crop(crop),after.crop(crop)).getbbox() is None:
            result.append(i)
    return result
