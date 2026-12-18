"""Đối chiếu chữ OCR với lớp chữ ẩn có sẵn trong PDF scan (do máy scan hoặc ABBYY tạo).

Không tự thay chữ: chỉ chỉ ra chỗ hai bên đọc khác nhau để người kiểm tra. Hai bên hay sai ở những chỗ khác nhau
(OCR hay rơi dấu, lớp chữ hay sai số viết tay), nên chỗ khác nhau là chỗ đáng xem nhất.
"""
import json
import re
import unicodedata
from difflib import SequenceMatcher
from functools import lru_cache
from pathlib import Path

import sua_chu

MIN_LAYER_CHARS = 50
MIN_LAYER_VALID = 0.6   # tỷ lệ âm tiết hợp lệ tối thiểu của lớp chữ để tin dùng làm bên đối chiếu
MIN_MATCH = 0.6         # dòng OCR phải khớp ít nhất chừng này với một đoạn của lớp chữ mới được so
Y_RANGE = 90            # point; chỉ tìm đoạn lớp chữ gần dòng theo chiều dọc (trang chỉnh nghiêng lệch tối đa vài chục point)
MAX_NOTES_PER_LINE = 3
FREQ_FILE = Path(__file__).resolve().parent / "tan_suat_tu.json"
COMMON_MIN = 8          # từ OCR phải xuất hiện ít nhất chừng này lần trong các văn bản đã có
COMMON_RATIO = 4        # và nhiều gấp chừng này lần biến thể của lớp chữ thì coi như OCR đúng, không báo


@lru_cache(maxsize=1)
def frequencies():
    """Tần suất từ trong các văn bản đã đọc (lớp chữ và OCR gộp): bên nào phổ biến hơn rõ rệt thì nhiều khả năng đúng."""
    try:
        return json.loads(FREQ_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def words_of(text):
    return re.findall(r"[^\W_]+", unicodedata.normalize("NFC", text))


def layer_words(page):
    """[(từ, tung độ giữa)] theo thứ tự đọc của lớp chữ; rỗng nếu lớp chữ quá ít hoặc quá tệ."""
    text = page.get_text("text").strip()
    if len(text) < MIN_LAYER_CHARS:
        return []
    out = []
    for x0, y0, x1, y1, word, *_ in page.get_text("words"):
        out += [(w, (y0 + y1) / 2) for w in words_of(word)]
    syllables = [w for w in (w for w, _ in out) if w.isalpha()]
    good = sum(sua_chu.is_syllable(w) for w in syllables)
    return out if syllables and good / len(syllables) >= MIN_LAYER_VALID else []


def _spaced(chunk):
    """Lớp chữ tách rời từng chữ cái ("x u ất"): bản này sai, không dùng đối chiếu."""
    return sum(len(w) == 1 and w.isalpha() for w in chunk) >= 2


def compare(texts, boxes, layer, use_y=True):
    """texts: chữ từng dòng OCR (đã sửa); boxes: khung [x0, y0, x1, y1] cùng thứ tự.

    Trả về {chỉ số dòng: [ghi chú, ...]}.
    """
    notes = {}
    if not layer:
        return notes
    lower = [w.lower() for w, _ in layer]
    for index, (text, box) in enumerate(zip(texts, boxes)):
        target = words_of(text)
        if len(target) < 2:
            continue
        tl = [w.lower() for w in target]
        want = set(tl)
        mid = (box[1] + box[3]) / 2
        n = len(target)
        best = None
        for start, word in enumerate(lower):
            if word not in want or (use_y and abs(layer[start][1] - mid) > Y_RANGE):
                continue
            for size in range(max(2, n - 2), n + 3):
                window = lower[start:start + size]
                if len(window) < 2:
                    continue
                score = SequenceMatcher(None, tl, window, autojunk=False).ratio()
                if score >= MIN_MATCH and (best is None or score > best[0]):
                    best = (score, start, size)
        if not best:
            continue
        _, start, size = best
        shown = [w for w, _ in layer[start:start + size]]
        found = []
        for tag, i1, i2, j1, j2 in SequenceMatcher(None, tl, [w.lower() for w in shown], autojunk=False).get_opcodes():
            if tag != "replace" or i2 - i1 > 3 or j2 - j1 > 3:
                continue
            ours, theirs = target[i1:i2], shown[j1:j2]
            a, b = " ".join(ours), " ".join(theirs)
            if a.lower() == b.lower() or re.sub(r"\D", "", a) == re.sub(r"\D", "", b) and re.search(r"\d", a):
                continue
            if _spaced(theirs):
                continue
            odd_a, odd_b = sua_chu.strange_words(a), sua_chu.strange_words(b)
            if re.search(r"\d", a) and re.search(r"\d", b):
                continue  # hai bên đều có số nhưng khác hẳn: thường là dò nhầm sang dòng khác
            freq = frequencies()
            mine, other = freq.get(a.lower(), 0), freq.get(b.lower(), 0)
            if (len(ours) == 1 and len(theirs) == 1 and sua_chu.skeleton(a) == sua_chu.skeleton(b)
                    and mine >= COMMON_MIN and mine >= COMMON_RATIO * max(other, 1)):
                continue  # chỉ khác dấu và OCR dùng biến thể phổ biến hơn hẳn: lớp chữ nhiều khả năng sai
            if odd_b and not odd_a and sua_chu.skeleton(a) != sua_chu.skeleton(b):
                continue  # lớp chữ ra từ lạ còn OCR ra chữ hợp lệ: nhiều khả năng lớp chữ sai
            found.append(f"lớp chữ trong PDF đọc là «{b}», OCR đọc «{a}»")
        if found:
            notes[index] = found[:MAX_NOTES_PER_LINE]
    return notes
