"""Build table cells from PDF ruling lines and native words. / Dựng ô bảng từ đường kẻ và chữ có sẵn trong PDF."""
import pymupdf

from storage.source_records import box, clipped_box

TOLERANCE = 1.5  # Points; ruling lines are drawn as thin rectangles. / Đơn vị point; đường kẻ vẽ bằng hình chữ nhật mảnh.


def _edges(values):
    """Merge nearly equal coordinates into grid lines. / Gộp các tọa độ gần bằng nhau thành đường lưới."""
    lines = []
    for value in sorted(values):
        if not lines or value-lines[-1] > TOLERANCE:
            lines.append(value)
    return lines


def _index(lines, value):
    """Grid line nearest to a coordinate. / Đường lưới gần tọa độ nhất."""
    return min(range(len(lines)), key=lambda i: abs(lines[i]-value))


def _center(word):
    left, top, right, bottom = word['box']
    return (left+right)/2, (top+bottom)/2


def _inside(bounds, point):
    return bounds[0] <= point[0] <= bounds[2] and bounds[1] <= point[1] <= bounds[3]


def native_tables(page, tables, native):
    """Return table regions whose every word comes from visible, reliable PDF text. / Trả bảng mà mọi chữ đều từ lớp chữ PDF nhìn thấy và tin cậy."""
    width, height = page.rect.width, page.rect.height

    def project(rect):
        return clipped_box(box(pymupdf.Rect(rect)*page.rotation_matrix, width, height))

    result = []
    for table in tables:
        bounds = project(table.bbox)
        lines = [r for r in native if _inside(bounds, _center(r))]
        # A scanner layer or an unreliable line means the grid text is not exact. / Lớp chữ máy quét hoặc dòng kém tin cậy thì chữ trong lưới không chính xác.
        if not lines or any(r['score'] < .55 or not r.get('native_visible') for r in lines):
            continue
        rects = [c for row in table.rows for c in row.cells if c]
        xs = _edges([v for c in rects for v in (c[0], c[2])])
        ys = _edges([v for c in rects for v in (c[1], c[3])])
        words = [w for r in lines for w in (r.get('word_boxes') or [{'text': r['text'], 'box': r['box']}])]
        cells, used = [], set()
        for rect in rects:
            cell_box = project(rect)
            inside = [w for w in words if id(w) not in used and _inside(cell_box, _center(w))]
            # Native order is already line by line. / Thứ tự native đã theo từng dòng.
            used.update(id(w) for w in inside)
            cells.append(dict(row=_index(ys, rect[1]), column=_index(xs, rect[0]),
                              row_end=_index(ys, rect[3]), column_end=_index(xs, rect[2]), box=cell_box,
                              text=' '.join(w['text'] for w in inside), word_boxes=inside))
        # Every word in the table area must land in a cell. / Mọi từ trong vùng bảng phải thuộc một ô.
        if len(used) != len(words) or not any(c['text'] for c in cells):
            continue
        rows = {}
        for cell in sorted(cells, key=lambda c: (c['row'], c['column'])):
            rows.setdefault(cell['row'], []).append(cell['text'])
        text = '\n'.join(' | '.join(row) for row in rows.values())
        result.append(dict(text=text, raw_text=text, kind='table', engine='pdf-table', box=bounds,
                           cells=cells, score=1., columns=True))
    return result
