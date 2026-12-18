"""Read multi-page provenance without changing the legacy SQL row interface. / Đọc nguồn nhiều trang, giữ giao diện hàng SQL cũ."""
import json


def pages_for(row):
    """Use verified source references, falling back to the legacy anchor page. / Dùng tham chiếu nguồn đã xác minh, dự phòng bằng trang neo cũ."""
    try:
        evidence=json.loads(row['evidence'])
        pages=tuple(sorted({r['page'] for r in evidence.get('source_refs',[])
                            if type(r.get('page')) is int and r['page']>0}))
        if pages and pages[0]==row['page']:
            return pages
    except (ValueError,KeyError,TypeError):
        pass
    return (row['page'],)


def format_pages(locator):
    """Format source pages for citations and administrative diagnostics. / Định dạng trang nguồn cho trích dẫn và chẩn đoán quản trị."""
    return ', '.join(map(str,locator)) if isinstance(locator,(tuple,list)) else str(locator)
