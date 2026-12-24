"""Exclude standalone ornamental marks / Loại ký tự trang trí đứng riêng."""
import re

# Deliberately exclude mathematical operators, currency and alphanumerics.
# Không loại ký hiệu toán, tiền tệ hoặc chữ/số có ý nghĩa.
MARKS=re.compile(r"[\s*✱✳✶✦✧✻✽❖◆◇★☆\-‐‑‒–—―_=~·•●▪◦.]+\Z")


def decorative_text(text):
    """Match an entire ornament-only line / Chỉ khớp cả dòng trang trí."""
    return bool(isinstance(text,str) and text.strip() and MARKS.fullmatch(text))


def folio(region):
    """Recognize a verified physical page number. / Nhận diện số trang vật lý đã xác định."""
    if region.get('pending') or region.get('kind') in ('table','formula'): return False
    text=region.get('text','').strip()
    # Only exclude an isolated folio matching the physical page at the margin.
    # Chỉ bỏ số trang đứng riêng sát mép và trùng số trang vật lý.
    if region.get('box') and region.get('page') and re.fullmatch(r'[-–]?\s*\d{1,4}\s*[-–]?',text):
        x,y,r,z=region['box']
        if (y<.085 or z>.915) and r-x<.10 and abs(x+r-1)<.24:
            if int(re.search(r'\d+',text)[0])==region['page']:
                return True
    return False


def decorative_region(region):
    """Never filter table or formula data / Không lọc dữ liệu bảng và công thức."""
    return folio(region) or (region.get('kind') not in ('table','formula') and decorative_text(region.get('text')))


def resolve_ornament_reviews(regions,reviews):
    """Resolve only known marks, never unresolved ink / Chỉ bỏ dấu trang trí đã đọc rõ."""
    for review in reviews:
        if review.get('status')!='PENDING' or review.get('standalone') or review.get('overlapping_owners') or review.get('unresolved_words'):
            continue
        members=[r for r in regions if r.get('owner_id')==review.get('owner_id')]
        readings=review.get('readings',[])
        if (members and readings and all(decorative_region(r) and not r.get('unresolved_words') for r in members)
                and all(decorative_text(r.get('text')) and r.get('engine') not in ('ocr2docx-gap','ocr2docx-unresolved') for r in readings)
                and all(r.get('score',0)>=.55 for r in readings)):
            for r in members: r.update(pending=False,non_indexable='decoration')
            review.update(status='IGNORED_DECORATION',blocking=False)
