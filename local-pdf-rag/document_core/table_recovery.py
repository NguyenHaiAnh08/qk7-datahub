"""Recover ink-bearing table cells that page-level OCR did not emit. / Khôi phục ô bảng có mực nhưng OCR toàn trang bỏ sót."""
from PIL import ImageOps
from .layout_base import scan_rows
from .scan_cleanup import tight_ink


def recover_empty_cells(rows, grid, mask, folder, language, settings):
    """Read empty cells separately and return unresolved ink for image preservation. / Đọc riêng ô trống và trả vùng mực chưa rõ để giữ bằng ảnh."""
    centers = []
    for row in rows:
        if row.get('level') == '5' and (row.get('text') or '').strip():
            centers.append((int(row['left']) + int(row['width']) / 2,
                            int(row['top']) + int(row['height']) / 2))
    recovered, unresolved = [], []
    attempts = 0
    for index, (left, top, right, bottom) in enumerate(grid.cells()):
        if any(left <= x < right and top <= y < bottom for x, y in centers):
            continue
        # Exclude table-rule remnants near the cell edges. / Loại nét lưới còn sót gần mép ô.
        inset = max(3, min(8, round(min(right-left, bottom-top) * .05)))
        if right-left <= 2*inset or bottom-top <= 2*inset:
            continue
        rect = tight_ink(mask, (left+inset, top+inset, right-inset, bottom-inset))
        if not rect or rect[2]-rect[0] < 3 or rect[3]-rect[1] < 5:
            continue
        crop = mask.crop(rect)
        if crop.histogram()[0] < max(12, crop.height):
            continue
        # Tight crops need a white margin for the single-line recognizer. / Ảnh cắt sát cần viền trắng cho bộ nhận dạng một dòng.
        if attempts >= settings.get('max_empty_cell_ocr', 64):
            unresolved.append(rect)
            continue
        attempts += 1
        pad = 20
        fragment = ImageOps.expand(crop, border=pad, fill=255)
        mode = 7 if crop.width >= crop.height * 1.5 else 10
        detected = scan_rows(fragment, folder, language, settings, segmentation=mode)
        words = [row for row in detected if row.get('level') == '5' and (row.get('text') or '').strip()]
        if not words or max(float(row['conf']) for row in words) < settings['minimum_confidence']:
            # Retry a cell as a text block before retaining its image. / Đọc lại ô như khối chữ trước khi giữ dưới dạng ảnh.
            detected = scan_rows(fragment, folder, language, settings, segmentation=6)
            alternative = [row for row in detected if row.get('level') == '5' and (row.get('text') or '').strip()]
            # Independent segmentation modes may agree on a low-confidence isolated glyph. / Các chế độ phân đoạn độc lập có thể đồng thuận về ký tự đơn độ tin cậy thấp.
            if words and len(words)==len(alternative) and all(
                    a['text'].strip()==b['text'].strip() and
                    abs(int(a['left'])-int(b['left']))<=3 and abs(int(a['top'])-int(b['top']))<=3
                    for a,b in zip(words,alternative)):
                words = [{**a,'cell_agreed':True,'conf':str(max(float(a['conf']),float(b['conf'])))}
                         for a,b in zip(words,alternative)]
            elif max((float(row['conf']) for row in alternative), default=-1) > max((float(row['conf']) for row in words), default=-1):
                words = alternative
        if not words:
            unresolved.append(rect)
            continue
        for row in words:
            recovered.append({**row, 'block_num': f'empty-cell-{index}', 'source': 'OCR_CELL',
                              'left': str(max(0, int(row['left']) + rect[0] - pad)),
                              'top': str(max(0, int(row['top']) + rect[1] - pad))})
    return recovered, unresolved
