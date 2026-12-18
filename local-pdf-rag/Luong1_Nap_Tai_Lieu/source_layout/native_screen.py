"""Drop scanner OCR text layers that are clearly worse than our own reading. / Bỏ lớp chữ OCR của máy quét khi nó rõ ràng kém hơn bản đọc của chương trình."""

from language_core.vietnamese_syllables import fold, marks, plausibility
from storage.source_records import area, intersection, physical_order, text_of

COVER = .5        # Share of the native line covered by OCR boxes / Tỷ lệ dòng native được hộp OCR phủ.
WEAK = .7         # Native lines below this plausibility are suspect / Dòng native dưới mức này bị nghi ngờ.
MARGIN = .2       # OCR must be this much more plausible / OCR phải hợp lý hơn ít nhất mức này.
STRIPPED = .3     # Native keeps under 30% of the OCR accents / Lớp native còn dưới 30% số dấu của OCR.
TALL = 2.         # OCR lines taller than this are other regions / Dòng OCR cao hơn mức này là vùng khác.


def _overlapping(line, readings):
    """OCR readings lying mostly inside the native line / Bản đọc OCR nằm phần lớn trong dòng native."""
    size = area(line['box']) or 1e-9
    height = line['box'][3] - line['box'][1]
    # Line-sized readings only: a whole table is not the same text as one of its lines. / Chỉ bản đọc cỡ dòng: cả bảng không cùng nội dung với một dòng.
    found = [r for r in readings if r.get('text', '').strip() and r.get('kind') != 'table'
             and r['box'][3] - r['box'][1] <= TALL * height
             and intersection(r['box'], line['box']) >= COVER * min(size, area(r['box']) or 1e-9)]
    covered = sum(intersection(r['box'], line['box']) for r in found)
    return physical_order(found) if covered >= COVER * size else []


def judge(native_text, ocr_text):
    """Return a drop reason, or None to keep the native line. / Trả lý do bỏ, hoặc None để giữ dòng native."""
    if fold(native_text) and fold(native_text) == fold(ocr_text) and marks(native_text) < STRIPPED * marks(ocr_text):
        return 'ACCENTLESS_LAYER'  # Same letters, our reading has the accents / Cùng chữ cái, bản đọc có dấu.
    native, ocr = plausibility(native_text), plausibility(ocr_text)
    if native < WEAK and ocr - native >= MARGIN:
        return 'IMPLAUSIBLE_LAYER'
    return None


def misplaced(line, readings):
    """A hidden line whose words OCR found beside it, not under it. / Dòng ẩn mà OCR thấy chữ của nó ở bên cạnh, không ở dưới nó."""
    box = line['box']
    width = (box[2]-box[0]) or 1e-9
    row = [r for r in readings if r.get('text', '').strip() and r.get('kind') != 'table'
           and min(r['box'][3], box[3]) - max(r['box'][1], box[1]) >= .6*min(r['box'][3]-r['box'][1], box[3]-box[1])]
    under = sum(max(0., min(r['box'][2], box[2]) - max(r['box'][0], box[0])) for r in row)
    beside = any(fold(line['text']) and fold(line['text']) in fold(r['text']) for r in row)
    return beside and under < .5*width


def screen_hidden_native(native, readings):
    """Split hidden native lines into kept and dropped ones; visible text is never touched. / Tách dòng native ẩn thành giữ và bỏ; chữ nhìn thấy không bị đụng tới."""
    kept, dropped = [], []
    for line in native:
        overlap = _overlapping(line, readings) if line.get('native_hidden') else []
        reason = judge(line['text'], text_of(overlap)) if overlap else None
        if not reason and line.get('native_hidden') and misplaced(line, readings):
            reason = 'MISPLACED_LAYER'  # Shifted scanner layer duplicates a nearby line. / Lớp máy quét lệch, trùng dòng bên cạnh.
        if reason:
            dropped.append(dict(text=line['text'], box=line['box'], reason=reason,
                                ocr=text_of(overlap), plausibility=round(plausibility(line['text']), 3)))
        else:
            kept.append(line)
    return kept, dropped
