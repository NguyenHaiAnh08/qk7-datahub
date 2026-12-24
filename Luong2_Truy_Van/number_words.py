"""Read Vietnamese number words as counts, and say whether a spelled count backs a figure.
Đọc số đếm viết bằng chữ tiếng Việt và cho biết chữ số ấy có chứng minh con số của câu viết lại không.

"năm" is also "year", "tư" sits inside "tư duy", "đầu tư", "Thông tư" and "một" inside "một số": such words
back a figure only when used as the same count, so a bare word never licenses a wrong number.
"năm" còn là "năm lịch", "tư" nằm trong "tư duy", "đầu tư", "Thông tư", "một" trong "một số": các chữ này chỉ
chứng minh con số khi được dùng làm đúng số đếm ấy, để một chữ trơ không hợp thức hóa con số sai."""
import re
import unicodedata

UNITS = {"một": 1, "mốt": 1, "hai": 2, "ba": 3, "bốn": 4, "tư": 4, "năm": 5, "lăm": 5, "sáu": 6, "bảy": 7,
         "tám": 8, "chín": 9}
SCALES = {"mười", "mươi", "trăm", "nghìn", "ngàn", "linh", "lẻ"}
# Words that only continue a number: "phần trăm" or a lone "lẻ" is no count.
# Chữ chỉ nối tiếp một số: "phần trăm" hay "lẻ" đứng riêng không phải số đếm.
NOT_FIRST = {"mươi", "trăm", "nghìn", "ngàn", "linh", "lẻ", "lăm", "mốt"}
# Words the store mostly uses for something else (counted on the store: "tư" 94 uses, 75 in "tư duy",
# "Thông tư", "đầu tư"; "năm" 67, 42 before a year; "một" 67, 33 in "một số", "một trong").
# Chữ mà kho chủ yếu dùng với nghĩa khác (đếm trên kho: "tư" 94 lần, 75 lần trong "tư duy", "Thông tư",
# "đầu tư"; "năm" 67 lần, 42 lần đứng trước năm lịch; "một" 67 lần, 33 lần trong "một số", "một trong").
AMBIGUOUS = {"một", "tư", "năm"}
TOKEN = re.compile(r"\d+(?:[.,]\d+)*%?|[^\W\d_]+|[^\w\s]")
DIGITS = re.compile(r"\d")
YES, DOUBT, NO = "yes", "doubt", "no"


def _tokens(text):
    """Lowercased words, numbers and marks. / Từ viết thường, số và dấu câu."""
    return TOKEN.findall(unicodedata.normalize("NFC", text).lower())


def _is_word(token):
    return bool(token) and token[0].isalpha()


def _runs(tokens):
    """(start, end, value) of each spelled number; a run next to a digit is a unit or a year, not a count.
    (đầu, cuối, giá trị) của từng số viết bằng chữ; chuỗi sát chữ số là đơn vị hoặc năm lịch, không phải số đếm."""
    runs, i = [], 0
    while i < len(tokens):
        if tokens[i] not in UNITS and tokens[i] != "mười" or tokens[i] in NOT_FIRST:
            i += 1
            continue
        start, total, current, last = i, 0, 0, None
        while i < len(tokens):
            word = tokens[i]
            if word in UNITS and last in (None, "mười", "mươi", "trăm", "linh", "lẻ", "nghìn"):
                current = current + UNITS[word] if last in ("mười", "mươi") else UNITS[word]
            elif word == "mười" and last in (None, "trăm", "linh", "lẻ", "nghìn"):
                current = 10
            elif word == "mươi" and last in UNITS:
                current *= 10
            elif word == "trăm" and last in UNITS:
                total, current = total + current * 100, 0
            elif word in ("nghìn", "ngàn") and (last in UNITS or last in ("mười", "mươi", "trăm")):
                total, current = (total + current) * 1000, 0
                word = "nghìn"
            elif word in ("linh", "lẻ") and last == "trăm" and i + 1 < len(tokens) and tokens[i + 1] in UNITS:
                pass
            else:
                break
            last, i = word, i + 1
        before = tokens[start - 1] if start else ""
        after = tokens[i] if i < len(tokens) else ""
        if not (DIGITS.match(before) or DIGITS.match(after)):
            runs.append((start, i, total + current))
    return runs


def spelled_values(text):
    """Counts a text writes in words, e.g. "hai mươi tư" → 24; "năm 2030" is a year.
    Các số đếm văn bản viết bằng chữ, ví dụ "hai mươi tư" → 24; "năm 2030" là năm lịch."""
    return {value for _, _, value in _runs(_tokens(text))}


def _around(tokens, start, end):
    """The word before a span and the two words after it, stopping at a mark or a number.
    Từ đứng trước và hai từ đứng sau một đoạn, dừng ở dấu câu hoặc số."""
    before = tokens[start - 1] if start and _is_word(tokens[start - 1]) else None
    after = []
    for token in tokens[end:end + 2]:
        if not _is_word(token):
            break
        after.append(token)
    return before, after + [None] * (2 - len(after))


def _verdict(run, tokens, place):
    """How well one spelled run backs one figure of the sentence. / Một chuỗi chữ số chứng minh một con số đến đâu."""
    start, end, _ = run
    before, (after, second) = _around(tokens, start, end)
    told_before, (told_after, _) = place
    ambiguous = end - start == 1 and tokens[start] in AMBIGUOUS
    if end - start > 1:
        return YES   # "mười lăm", "năm mươi": only a count reads so. / Chỉ số đếm mới đọc như vậy.
    if before == "thứ":
        # An ordinal backs only an ordinal. / Số thứ tự chỉ chứng minh số thứ tự.
        return YES if told_before == "thứ" else NO if ambiguous else DOUBT
    # The same word before counts only when nothing else follows: "quý tư." yes, "có một số" no.
    # Cùng từ đứng trước chỉ tính khi sau đó không có từ khác: "quý tư." được, "có một số" không.
    if after and after == told_after or before and before == told_before and after is None:
        return YES
    if second and second == told_after:
        return DOUBT   # "năm loại nhóm" for "5 nhóm": the meaning check decides. / Để model xét nghĩa.
    return NO if ambiguous else DOUBT


def backing(number, text, source):
    """'yes' when the source spells `number` as the same count the sentence uses, 'doubt' when only the meaning
    check can tell, 'no' when the spelled word is no such count.
    'yes' khi nguồn viết bằng chữ đúng số đếm câu dùng, 'doubt' khi chỉ model xét nghĩa mới phân định được,
    'no' khi chữ ấy không phải số đếm đó."""
    source_tokens, told = _tokens(source), _tokens(text)
    runs = [run for run in _runs(source_tokens) if run[2] == number]
    if not runs:
        return NO
    places = [_around(told, i, i + 1) for i, token in enumerate(told) if token.isdigit() and int(token) == number]
    verdicts = {_verdict(run, source_tokens, place) for run in runs for place in places or [(None, [None, None])]}
    return YES if YES in verdicts else DOUBT if DOUBT in verdicts else NO
