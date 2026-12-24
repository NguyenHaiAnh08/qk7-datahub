"""Split a long review region into short aligned segments.
Chia vùng xác minh dài thành từng đoạn ngắn, cắt tại chỗ hai bản đọc khớp nhau.
"""
from difflib import SequenceMatcher
import re
from storage.source_records import intersection, area, union_box, compact

SENTENCE_END = re.compile(r'[.;:!?…]["”’)\]]*$')
SOFT_LIMIT, HARD_LIMIT = 90, 160  # characters / số ký tự mỗi đoạn


def _cuts(base, other):
    """Token boundaries where both readings agree / Ranh giới từ mà hai bản đọc trùng nhau."""
    if other is None: return {i: i for i in range(len(base)+1)}
    cuts = {0: 0, len(base): len(other)}
    ops = SequenceMatcher(None, [m.group().strip() for m in base], [m.group().strip() for m in other], autojunk=False)
    for tag, a, b, c, d in ops.get_opcodes():
        if tag == 'equal':
            cuts.update((a+k, c+k) for k in range(b-a+1))
    return cuts


def _line_boxes(boxes):
    # Merge word boxes on the same printed line / Gộp khung từ cùng một dòng in.
    lines = []
    for b in sorted(boxes, key=lambda v: (v[1], v[0])):
        if lines and min(lines[-1][3], b[3])-max(lines[-1][1], b[1]) >= .55*min(lines[-1][3]-lines[-1][1], b[3]-b[1]):
            lines[-1] = union_box([lines[-1], b])
        else: lines.append(b)
    return lines


def _flagged(geometry, lo, hi, unknown):
    # Unknown ink inside the segment still needs a human look / Mực chưa đọc trong đoạn vẫn cần người xem.
    return any(g and any(intersection(g, u)/min(area(g), area(u)) >= .6 for u in unknown) for g in geometry[lo:hi])


def same_line(p, q):
    """Vertical overlap of two word boxes / Hai khung từ chồng nhau theo chiều dọc."""
    return min(p[3], q[3])-max(p[1], q[1]) >= .5*min(p[3]-p[1], q[3]-q[1])


def line_breaks(geom):
    """Token indexes starting a new printed line; unboxed words stay on the previous line.
    Chỉ số từ bắt đầu dòng in mới; từ thiếu khung được tính vào dòng trước.
    """
    result, last = set(), None
    for i, box in enumerate(geom or []):
        if not box: continue
        if last and not same_line(last, box): result.add(i)
        last = box
    return result


def _near(geom, i, step):
    # Nearest boxed word from i in one direction / Từ có khung gần nhất theo một hướng.
    while 0 <= i < len(geom):
        if geom[i]: return geom[i]
        i += step
    return None


def _centre(b): return (b[1]+b[3])/2


def _mapped(i, base, other, geometry):
    """Place a line break inside a disputed run using the other reading's boxes.
    Đặt ranh giới dòng trong vùng lệch theo khung chữ của bản đọc kia; không đoán khi thiếu khung.
    """
    ops = SequenceMatcher(None, [m.group().strip() for m in base], [m.group().strip() for m in other], autojunk=False)
    for tag, a, b, c, d in ops.get_opcodes():
        if tag == 'equal' or not a < i < b: continue
        g0, g1 = geometry[0], geometry[1] or []
        boxes = g1[c:d]
        if not boxes or not all(boxes): return None
        before, after = _near(g0, i-1, -1), _near(g0, i, 1)
        if not before or not after: return None
        y = (_centre(before)+_centre(after))/2
        above = [_centre(box) < y for box in boxes]; k = sum(above)
        return c+k if above == [True]*k+[False]*(len(boxes)-k) else None
    return None


def marked_words(variants):
    """Split each reading into [text, differs] pieces so the card highlights only changed words.
    Tách mỗi bản đọc thành các mẩu [chữ, khác] để thẻ chỉ tô những từ khác nhau."""
    if len(variants) != 2:
        return [[[v, False]] for v in variants]
    words = [re.findall(r'\S+\s*', v) for v in variants]
    result = [[], []]

    def add(k, text, changed):
        # Join neighbours of the same kind into one piece. / Gộp các mẩu liền kề cùng loại.
        if not text: return
        if result[k] and result[k][-1][1] == changed: result[k][-1][0] += text
        else: result[k].append([text, changed])
    for tag, a, b, c, d in SequenceMatcher(None, [w.strip() for w in words[0]], [w.strip() for w in words[1]],
                                           autojunk=False).get_opcodes():
        add(0, ''.join(words[0][a:b]), tag != 'equal'); add(1, ''.join(words[1][c:d]), tag != 'equal')
    return result


def review_segments(texts, matches, geometry, unknown):
    """Return aligned one-line-or-shorter segments with crops; offsets never leave Python.
    Trả các đoạn tối đa một dòng in kèm ảnh cắt; không chuyển offset sang JS.
    """
    if not texts or len(texts) > 2 or max(map(len, matches)) > 2000 or not matches[0]: return []
    base, other = matches[0], matches[1] if len(texts) == 2 else None
    cuts, breaks = _cuts(base, other), line_breaks(geometry[0])
    # The other reading's line starts count too where both readings agree.
    # Ranh giới dòng của bản đọc kia cũng được dùng tại chỗ hai bản trùng nhau.
    if other is not None and len(geometry) > 1:
        back = {j: i for i, j in cuts.items()}
        breaks |= {back[j] for j in line_breaks(geometry[1]) if j in back}
    start = lambda ms, raw, i: ms[i].start() if i < len(ms) else len(raw)
    segments, i0, j0 = [], 0, 0
    for i in range(1, len(base)+1):
        size = base[i-1].end()-base[i0].start()
        wanted = (SENTENCE_END.search(base[i-1].group().strip()) and size >= 20) or size >= SOFT_LIMIT
        # Different printed lines never share a step / Không gộp hai dòng in vào một bước.
        if i != len(base) and i not in breaks and not (i in cuts and (wanted or size >= HARD_LIMIT)): continue
        j1 = cuts.get(i) if other is not None else None
        if other is not None and j1 is None: j1 = _mapped(i, base, other, geometry)
        pieces = [texts[0][base[i0].start():start(base, texts[0], i)]]
        ranges = [(0, i0, i)]
        if other is not None and j0 is not None and j1 is not None:
            pieces.append(texts[1][start(other, texts[1], j0):start(other, texts[1], j1)]); ranges.append((1, j0, j1))
        spans = [(geometry[k][lo:hi] if geometry[k] else [None]*(hi-lo)) for k, lo, hi in ranges]
        # Prefer one reading's complete boxes; mixing engines duplicates lines.
        # Ưu tiên khung đầy đủ của một bản đọc; trộn hai bộ đọc làm lặp dòng.
        whole = next((part for part in spans if part and all(part)), None)
        boxes = whole or [g for part in spans for g in part]
        # An unplaceable other reading is not offered piecewise / Bản đọc kia không chia được thì không đưa ra từng phần.
        differs = (len(pieces) < len(texts) or len({compact(p) for p in pieces}) > 1
                   or any(_flagged(geometry[k] or [], lo, hi, unknown) for k, lo, hi in ranges))
        variants = [p.strip() for p in pieces]
        segments.append(dict(variants=variants, gap=pieces[0][len(pieces[0].rstrip()):],
                             differs=differs, boxes=_line_boxes([b for b in boxes if b]),
                             complete_geometry=any(part and all(part) for part in spans),
                             marked=marked_words(variants)))
        i0, j0 = i, j1
    if segments: segments[0]['lead'] = texts[0][:base[0].start()]
    return segments
