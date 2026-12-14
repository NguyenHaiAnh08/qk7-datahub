"""Canonical text normalization and reversible UTF-16 coordinates. / Chuẩn hóa chữ và ánh xạ tọa độ UTF-16 đảo ngược được."""
import re
import unicodedata
from difflib import SequenceMatcher
from functools import lru_cache


def clean(text):
    return unicodedata.normalize('NFC', ' '.join(text.replace('\u00ad', '').split()))


def width(text):
    return len(text.encode('utf-16-le', errors='surrogatepass')) // 2


@lru_cache(maxsize=256)
def normalize_with_map(raw):
    """Use one normalization pipeline; map each output character to raw units. / Dùng một luồng chuẩn hóa; ánh xạ từng ký tự đầu ra về đơn vị gốc."""
    chars, spans = [], []
    pos = 0
    for char in raw:
        end = pos + width(char)
        if char != '\u00ad':
            if char.isspace() or char == '\x07':
                if chars and chars[-1] == ' ':
                    spans[-1] = spans[-1][0], end
                elif chars:
                    chars.append(' ')
                    spans.append((pos, end))
            else:
                chars.append(char)
                spans.append((pos, end))
        pos = end
    if chars and chars[-1] == ' ':
        chars.pop(); spans.pop()
    intermediate = ''.join(chars)
    # Normalize complete combining clusters to preserve repeated-character offsets. / Chuẩn hóa cả cụm dấu kết hợp để giữ offset khi ký tự lặp.
    mapped, output = [], []
    i = 0
    while i < len(intermediate):
        j = i + 1
        while j < len(intermediate):
            next_char = intermediate[j]
            cluster = intermediate[i:j]
            if not unicodedata.combining(next_char) and (unicodedata.normalize('NFC', cluster + next_char)
                    == unicodedata.normalize('NFC', cluster) + unicodedata.normalize('NFC', next_char)):
                break
            j += 1
        cluster = intermediate[i:j]
        value = unicodedata.normalize('NFC', cluster)
        output.append(value)
        if value == cluster:
            mapped.extend(spans[i:j])
        else:
            mapped.extend([(spans[i][0], spans[j-1][1])] * len(value))
        i = j
    normalized = ''.join(output)
    if normalized != clean(raw.replace('\x07', ' ')):
        raise ValueError('Normalization map mismatch')
    return normalized, tuple(mapped)


def word_span(raw, start, end):
    _, spans = normalize_with_map(raw)
    if 0 <= start < end <= len(spans):
        return spans[start][0], spans[end-1][1]
    return None


class WordTextIndex:
    """Cache paragraph coordinates; optionally use actual COM paragraph ranges. / Cache tọa độ đoạn; có thể dùng Range COM thật của đoạn."""
    def __init__(self, text, content_start=0):
        self.parts = text.split('\r')
        self.starts = []
        for part in self.parts:
            self.starts.append(content_start)
            content_start += width(part) + 1

    def bounds(self, paragraph, offset, original, expected):
        if not 1 <= paragraph <= len(self.parts) or offset < 0 or not original:
            return None
        raw = self.parts[paragraph-1]
        normalized, spans = normalize_with_map(raw)
        end = offset + len(original)
        if normalized != expected or normalized[offset:end] != original or end > len(spans):
            return None
        base = self.starts[paragraph-1]
        return base + spans[offset][0], base + spans[end-1][1]


def word_bounds(content_start, text, paragraph, offset, original, expected):
    return WordTextIndex(text, content_start).bounds(paragraph, offset, original, expected)


def occurrences(text, phrase):
    if not phrase:
        return []
    left = r'(?<!\w)' if re.match(r'\w', phrase[0]) else ''
    right = r'(?!\w)' if re.match(r'\w', phrase[-1]) else ''
    return [m.start() for m in re.finditer(left + re.escape(phrase) + right, text)]


def verified_offset(text, original, start=None):
    if start is not None:
        if not isinstance(start, int) or start < 0 or not original:
            return None
        end = start + len(original)
        if text[start:end] != original:
            return None
        # Check boundaries only when the phrase begins/ends with a word character. / Chỉ kiểm tra biên nếu đầu/cuối cụm là ký tự thuộc từ.
        if start and re.match(r'\w', original[0]) and re.match(r'\w', text[start-1]):
            return None
        if end < len(text) and re.match(r'\w', original[-1]) and re.match(r'\w', text[end]):
            return None
        return start
    hits = occurrences(text, original)
    return hits[0] if len(hits) == 1 else None


def resolve_target(old, new, target):
    """Resolve conservatively using paragraph alignment and exact local context. / Xác định vị trí thận trọng bằng căn đoạn và ngữ cảnh cục bộ khớp chính xác."""
    paragraph, offset, original, expected = target
    i = paragraph - 1
    if not expected or verified_offset(expected, original, offset) is None:
        return None
    if old is not None and (not 0 <= i < len(old) or old[i] != expected):
        return None
    if old == new and old is not None:
        return target
    exact = [j for j, text in enumerate(new) if text == expected]
    if len(exact) == 1 and (old is None or old.count(expected) == 1):
        return exact[0]+1, offset, original, expected
    # Repeated identical paragraphs are ambiguous after edits. / Các đoạn trùng nguyên văn trở nên mơ hồ sau chỉnh sửa.
    if len(exact) > 1 or (old is not None and old.count(expected) > 1):
        return None
    aligned = None
    if old is not None:
        # Equal-length replace blocks preserve relative paragraph order. Inserted or deleted blocks require an independent exact context match. / Khối thay cùng độ dài giữ thứ tự đoạn; khối chèn/xóa cần ngữ cảnh khớp độc lập.

        for op, a, b, c, d in SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
            if a <= i < b and op in {'equal', 'replace'} and b-a == d-c:
                aligned = c + i-a
                break
    left = expected[max(0, offset-48):offset]
    right = expected[offset+len(original):offset+len(original)+48]
    candidates = []
    for j, text in enumerate(new):
        for k in occurrences(text, original):
            before, after = text[:k], text[k+len(original):]
            l = 0
            for a,b in zip(reversed(left), reversed(before)):
                if a != b: break
                l += 1
            r = 0
            for a,b in zip(right, after):
                if a != b: break
                r += 1
            # Require substantial exact context, not merely proximity. / Cần ngữ cảnh khớp đủ mạnh, không chỉ vị trí gần nhau.
            context_size = len(left)+len(right)
            threshold = min(16, context_size)
            # An aligned edited paragraph may lose a punctuation mark or a few adjacent characters; the character-diff check below is mandatory. / Đoạn đã căn có thể mất dấu hoặc vài ký tự cạnh; vẫn bắt buộc so diff ký tự.

            if j == aligned and len(occurrences(expected, original)) == 1 and len(occurrences(text, original)) == 1:
                threshold = min(threshold, max(4, context_size-2))
                # A nearby correction can shorten the exact context. Accept a unique surviving diff span only in the aligned paragraph. / Sửa lân cận có thể rút ngữ cảnh; chỉ nhận vùng diff còn lại duy nhất trong đoạn đã căn.

                end = offset + len(original)
                blocks = SequenceMatcher(None, expected, text, autojunk=False).get_matching_blocks()
                if any(a <= offset < end <= a+n and b+offset-a == k
                       and n-len(original) >= 4 for a,b,n in blocks):
                    threshold = min(threshold, 4)
            if l+r >= threshold and l+r >= 4:
                candidates.append((l+r, j, k, text))
    # A unique strong context is safer than a fuzzy best match. / Ngữ cảnh duy nhất đủ mạnh an toàn hơn kết quả gần đúng tốt nhất.
    if len(candidates) != 1:
        return None
    _, j, k, text = candidates[0]
    # If an aligned paragraph exists, require the original span to survive a character diff there. If the paragraph moved, exact unique context is used. / Đoạn đã căn phải giữ vùng gốc qua diff; đoạn chuyển chỗ cần ngữ cảnh chính xác duy nhất.

    if aligned == j:
        end = offset + len(original)
        blocks = SequenceMatcher(None, expected, text, autojunk=False).get_matching_blocks()
        if not any(a <= offset < end <= a+n and b+offset-a == k for a,b,n in blocks):
            return None
    return j+1, k, original, text


def relocate_word_target(previous, current, target):
    if previous is not None and previous == current:
        # The final Range verifier still checks the full paragraph and phrase. / Bước xác minh Range cuối vẫn kiểm tra toàn đoạn và cụm từ.
        return target
    old = None if previous is None else [clean(p.replace('\x07', ' ')) for p in previous.split('\r')]
    new = [clean(p.replace('\x07', ' ')) for p in current.split('\r')]
    return resolve_target(old, new, target)
