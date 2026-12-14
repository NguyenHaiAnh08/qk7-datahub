"""Pure source coordinates, identities and content guards shared by readers. / Tọa độ, định danh và kiểm tra nội dung nguồn thuần dùng chung giữa các bộ đọc."""
import hashlib
import json
import math
import re
import unicodedata


def stable_id(*values):
    """Hash canonical JSON values into a stable source ID. / Băm JSON chuẩn thành ID nguồn ổn định."""
    return hashlib.sha256(json.dumps(values, ensure_ascii=False, sort_keys=True,
                                     separators=(',', ':')).encode()).hexdigest()


def valid_box(b):
    """Validate finite normalized boxes with positive area. / Kiểm tra khung hữu hạn, chuẩn hóa và có diện tích dương."""
    return (isinstance(b, (list, tuple)) and len(b) == 4
            and all(type(x) in (int, float) and math.isfinite(x) for x in b)
            and 0 <= b[0] < b[2] <= 1 and 0 <= b[1] < b[3] <= 1)


def clipped_box(b):
    """Clamp valid boxes to page bounds. / Giới hạn khung hợp lệ trong biên trang."""
    if not isinstance(b, (list, tuple)) or len(b) != 4 or not all(
            type(x) in (int, float) and math.isfinite(x) for x in b):
        raise ValueError('INVALID_SOURCE_BOX')
    result = [max(0., min(1., x)) for x in b]
    if not valid_box(result):
        raise ValueError('INVALID_SOURCE_BOX')
    return result


def area(b):
    """Compute rectangle area. / Tính diện tích hình chữ nhật."""
    return (b[2]-b[0])*(b[3]-b[1])


def intersection(a, b):
    """Compute rectangle intersection area. / Tính diện tích giao hai khung."""
    return max(0., min(a[2], b[2])-max(a[0], b[0]))*max(0., min(a[3], b[3])-max(a[1], b[1]))


def iom(a, b):
    """Measure intersection over the smaller area. / Tính tỷ lệ giao trên diện tích khung nhỏ hơn."""
    return intersection(a, b)/max(1e-12, min(area(a), area(b)))


def iou(a, b):
    """Measure intersection over union. / Tính tỷ lệ diện tích giao trên hợp."""
    common = intersection(a, b)
    return common/max(1e-12, area(a)+area(b)-common)


def union_box(boxes):
    """Return the bounding box of all regions. / Trả khung bao của toàn bộ vùng."""
    boxes = list(boxes)
    return [min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes)]


def image_coverage(boxes):
    """Measure union area, not the sum of overlapping images. / Đo diện tích hợp, không cộng trùng các ảnh chồng nhau."""
    boxes = [clipped_box(b) for b in boxes]
    edges = sorted({x for b in boxes for x in (b[0], b[2])})
    total = 0.
    for a, b in zip(edges, edges[1:]):
        spans = sorted((r[1], r[3]) for r in boxes if r[0] < b and r[2] > a)
        end = length = 0.
        for lo, hi in spans:
            length += max(0., hi-max(lo, end))
            end = max(end, hi)
        total += (b-a)*length
    return min(1., total)


def classify_page(native, images):
    """Classify searchable scans provisionally; fusion confirms individual regions. / Phân loại bản quét có lớp chữ tạm thời; hợp nhất nguồn xác nhận từng vùng."""
    coverage = image_coverage(images)
    if not native:
        return 'SCAN' if images else 'UNKNOWN'
    if not images:
        return 'DIGITAL'
    covered = sum(any(intersection(r['box'], b)/max(area(r['box']), 1e-12) >= .85
                      for b in images) for r in native)/len(native)
    return 'SEARCHABLE_SCAN' if coverage >= .90 and covered >= .85 else 'HYBRID'


def compact(text):
    # Compare without layout whitespace, but preserve case, accents and punctuation. / So sánh không tính khoảng trắng bố cục, giữ hoa/thường, dấu và dấu câu.
    """Remove layout whitespace while retaining source characters. / Bỏ khoảng trắng bố cục, giữ ký tự nguồn."""
    return ''.join(unicodedata.normalize('NFC', text).split())


def words(text):
    """Tokenize NFC text into words and punctuation. / Tách chữ NFC thành từ và dấu câu."""
    return re.findall(r'\w+|[^\w\s]', unicodedata.normalize('NFC', text))


def protected(text):
    # Conservative signature: numbers, codes and negation/obligation terms. / Chữ ký thận trọng gồm số, mã và từ phủ định/nghĩa vụ.
    """Extract protected numeric and obligation tokens. / Lấy token số và điều kiện nghĩa vụ cần bảo vệ."""
    tokens = re.findall(r'\b\w+(?:[./:-]\w+)*\b', text.casefold())
    return tuple(t for t in tokens if any(c.isdigit() for c in t) or t in {
        'không', 'chưa', 'chẳng', 'cấm', 'phải', 'được', 'chỉ', 'đừng', 'chớ', 'mỗi', 'mọi'})


def physical_order(items):
    # Group boxes at a common vertical position before sorting horizontally. / Gom khung cùng vị trí dọc trước khi sắp theo chiều ngang.
    """Order regions by physical rows and columns. / Sắp vùng theo hàng và cột vật lý."""
    rows=[]
    for r in sorted(items,key=lambda v:(v['box'][1],v['box'][0])):
        a=r['box']
        if rows:
            b=rows[-1][0]['box']
            vertical=max(0.,min(a[3],b[3])-max(a[1],b[1]))/max(1e-9,min(a[3]-a[1],b[3]-b[1]))
            ratio=min(a[3]-a[1],b[3]-b[1])/max(a[3]-a[1],b[3]-b[1])
            if vertical>=.65 and ratio>=.5:
                rows[-1].append(r)
                continue
        rows.append([r])
    return [r for row in rows for r in sorted(row,key=lambda v:v['box'][0])]


def text_of(items):
    """Join text in physical reading order. / Ghép chữ theo thứ tự đọc vật lý."""
    return ' '.join(r['text'] for r in physical_order(items))


def source_rank(origin, page_type):
    # Source policy is separate from engine-specific confidence values. / Chính sách nguồn độc lập với độ tin cậy riêng của engine.
    """Rank source types by page classification. / Xếp loại nguồn theo kiểu trang."""
    if page_type in {'SCAN', 'SEARCHABLE_SCAN'}:
        return {'primary': 0, 'retry': 1, 'native': 3, 'layout': 2}.get(origin.split(':')[0], 4)
    return {'native': 0, 'primary': 1, 'retry': 2, 'layout': 3}.get(origin.split(':')[0], 4)


def candidate(item, origin, page):
    """Store immutable source identity and normalized physical coordinates. / Lưu định danh nguồn bất biến và tọa độ vật lý đã chuẩn hóa."""
    r = dict(item)
    r['box'] = clipped_box(r['box'])
    r['origin'] = origin
    r['page'] = page
    r['raw_text'] = r.get('raw_text', r['text'])
    r['candidate_id'] = stable_id(page, origin, r['box'], r['raw_text'], r.get('kind', 'text'), r.get('cells',[]))
    r['score'] = float(r.get('score', 1.))
    if not math.isfinite(r['score']):
        raise ValueError('INVALID_SOURCE_SCORE')
    r['score'] = max(0., min(1., r['score']))
    return r


def _cell_span(cell, table):
    """Validate physical ownership before expanding the bounded grid span. / Kiểm tra chủ vùng vật lý trước khi mở rộng phạm vi lưới giới hạn."""
    if (not valid_box(cell.get('box')) or not isinstance(cell.get('text'), str)
            or intersection(cell['box'], table['box'])/area(cell['box']) < .85):
        return None
    row, col = cell.get('row'), cell.get('column')
    if type(row) is not int or type(col) is not int or min(row, col) < 0:
        return None
    end_r, end_c = cell.get('row_end', row+1), cell.get('column_end', col+1)
    if type(end_r) is not int or type(end_c) is not int:
        return None
    if not (row < end_r <= 10000 and col < end_c <= 1000):
        return None
    if (end_r-row)*(end_c-col) > 10000:
        return None
    return row, col, end_r, end_c


def _table_valid(table):
    """Require a complete physical rectangular grid, including empty cells. / Yêu cầu lưới chữ nhật vật lý đầy đủ, kể cả ô trống."""
    cells = table.get('cells') or []
    if not cells:
        return False
    occupied = set()
    for cell in cells:
        span = _cell_span(cell, table)
        if span is None:
            return False
        row, col, end_r, end_c = span
        for rr in range(row, end_r):
            for cc in range(col, end_c):
                if (rr, cc) in occupied:
                    return False
                occupied.add((rr, cc))
    return len(occupied) == (max(r for r, _ in occupied)+1)*(max(c for _, c in occupied)+1)


def box(rect, width, height):
    """Normalize to page ratios to fuse native PDF and OCR image regions. / Đổi tọa độ sang tỷ lệ trang để hợp nhất PDF và ảnh OCR."""
    return [value / scale for value, scale in zip(rect, (width, height) * 2)]


def region(text, bounds, engine, confidence=1.0, **extra):
    """Normalize regions into a shared reader structure. / Chuẩn hóa dữ liệu vùng để các bộ đọc dùng chung một cấu trúc."""
    return dict(text=text, box=list(bounds), engine=engine, score=confidence, **extra)


def quality(text):
    """Reject noise-only strings and identify common font-mapping errors. / Loại chuỗi chỉ có nhiễu và nhận diện lỗi ánh xạ font phổ biến."""
    return any(c.isalnum() for c in text) and text.count("\ufffd") / max(1, len(text)) < .025

