"""Compare readings of the same line word by word, at the same place and glyph by glyph.
So các bản đọc của cùng một dòng theo từng từ, đúng vị trí và từng ký tự.

A set of numbers forgets where each one stood, so a wrong digit is "confirmed" by the right one elsewhere in the line.
So bằng tập hợp số thì quên mất vị trí, nên chữ số sai được "xác nhận" nhờ số đúng nằm chỗ khác trong dòng.
"""
from difflib import SequenceMatcher
import re
import unicodedata

JOINED = re.compile(r"(?<=\w)\s*([-/])\s*(?=\w)")


def words(text):
    """Words with codes joined ("20 - QĐ / TW" is one word). / Các từ, đã nối số hiệu ("20 - QĐ / TW" là một từ)."""
    return JOINED.sub(r"\1", unicodedata.normalize("NFC", text or "")).split()


def glyphs(word):
    """The characters that matter: sentence marks go, a stray "]" stays because it may be a misread digit.
    Các ký tự cần so: bỏ dấu câu, giữ "]" lẻ vì có thể là chữ số đọc sai."""
    word = unicodedata.normalize("NFC", word or "").lstrip("([{\"“‘'«*").rstrip(".,;:!?\"”’'»*)")
    if "[" in word or not re.search(r"\d\]", word):
        word = word.strip("[]")
    return word.casefold()


def counterparts(stored, reading):
    """For each stored word, the glyphs another reading has at the same place, or None. / Với mỗi từ đã lưu, chuỗi ký tự ở cùng vị trí trong bản đọc khác, hoặc None."""
    left, right = [glyphs(w) for w in stored], [glyphs(w) for w in reading]
    found = [None] * len(left)
    for kind, i1, i2, j1, j2 in SequenceMatcher(None, left, right, autojunk=False).get_opcodes():
        if kind == "equal" or kind == "replace" and i2 - i1 == j2 - j1:
            found[i1:i2] = right[j1:j2]
        elif kind == "replace":
            # Words were split or joined: the same glyphs in the block still answer. / Từ bị tách hoặc gộp: cùng chuỗi ký tự trong khối vẫn là câu trả lời.
            block = "".join(right[j1:j2])
            for i in range(i1, i2):
                found[i] = left[i] if left[i] in right[j1:j2] or "".join(left[i1:i2]) == block else block
    return found
