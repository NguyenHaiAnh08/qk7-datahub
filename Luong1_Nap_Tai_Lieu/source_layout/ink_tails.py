"""Cut handwriting read as text off the end of OCR lines. / Cắt nét chữ ký tay bị đọc thành chữ ở cuối dòng OCR."""
import re

from language_core.vietnamese_syllables import token_valid, tokens

REACH = .015   # OCR must run this far past the PDF text layer / OCR phải vượt quá lớp chữ PDF ít nhất mức này.
ROW = .6       # Vertical overlap that makes two boxes one line / Độ chồng dọc để coi hai khung là một dòng.
SYMBOL = re.compile(r'[^\w\s.,;:!?()"“”‘’\'/–-]')


def garbage(word):
    """A word that is no syllable, number, code or plain punctuation. / Từ không phải âm tiết, số, mã hay dấu câu thường."""
    parts = tokens(word)
    if not parts:
        return bool(SYMBOL.search(word))
    return not all(token_valid(p) for p in parts)


def _same_row(a, b):
    """Two boxes share one printed line / Hai khung nằm trên cùng một dòng in."""
    overlap = min(a[3], b[3]) - max(a[1], b[1])
    return overlap >= ROW * min(a[3]-a[1], b[3]-b[1]) and abs(a[0]-b[0]) <= .03


def trim(reading, native):
    """Return (text, box, tail) without a garbage tail the PDF layer does not have, or None. / Trả (chữ, khung, phần cắt) khi bỏ đuôi rác mà lớp chữ PDF không có, hoặc None."""
    box = reading['box']
    line = next((n for n in native if _same_row(n['box'], box)), None)
    if line is None or box[2] <= line['box'][2] + REACH:
        return None
    words = reading['text'].split()
    keep = len(words)
    while keep and garbage(words[keep-1]):
        keep -= 1
    # Never cut most of a line: that is a bad reading, not a tail. / Không cắt phần lớn dòng: đó là bản đọc hỏng, không phải đuôi.
    if keep == len(words) or keep*2 < len(words):
        return None
    right = max(line['box'][2], box[0] + (box[2]-box[0]) * len(' '.join(words[:keep])) / max(1, len(reading['text'])))
    return ' '.join(words[:keep]), [box[0], box[1], min(box[2], right), box[3]], ' '.join(words[keep:])


def trim_readings(readings, native):
    """Trim tails in place on plain reading dicts; return what was cut. / Cắt đuôi ngay trên các bản đọc; trả phần đã cắt."""
    cut = []
    for reading in readings:
        if reading.get('kind') == 'table' or str(reading.get('engine', reading.get('origin', ''))).startswith('native'):
            continue
        found = trim(reading, native) if reading.get('text') and reading.get('box') else None
        if found:
            reading['text'], reading['box'], tail = found
            cut.append(tail)
    return cut
