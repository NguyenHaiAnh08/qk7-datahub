"""Confidence gate for cited passages: is the text safe to quote, or should the source be re-read?
Cổng tin cậy cho đoạn được dẫn: văn bản có đủ tin cậy để trích, hay cần đọc lại nguồn?

The gate sits at the publish step and judges only passages that are really cited. A text layer from the PDF or a
passage a person approved passes at once. OCR text is doubtful only when a wrong character would change the meaning
(numbers, dates, document numbers, names) and the OCR evidence, the letters or the word shapes give a reason to doubt it.
Chunks carry word-level evidence, so the verdict names the doubtful fields; older stores fall back to the score.
Cổng đặt ở bước công bố và chỉ xét đoạn thật sự được dẫn. Lớp chữ PDF và nội dung người dùng đã duyệt qua ngay.
Văn bản OCR chỉ đáng ngờ khi một ký tự sai làm đổi nghĩa (số, ngày, số hiệu, tên) và bằng chứng OCR, chữ cái hoặc dạng từ có lý do để ngờ.
Đoạn mang bằng chứng mức từ nên kết luận nêu đúng trường đáng ngờ; kho cũ thì dùng điểm như trước.
"""
import json
import os
import re
import unicodedata
from collections import namedtuple

from language_core.vietnamese_syllables import is_syllable

TRUSTED = "TIN_CẬY"
RECHECK = "CẦN_ĐỌC_LẠI"
CONFLICT = "MÂU_THUẪN"

# Engines whose text is not a guess: PDF text layer, user-approved text and remembered answers.
# Engine cho văn bản không phải đoán: lớp chữ PDF, nội dung người dùng đã duyệt và câu đã nhớ.
TRUSTED_ENGINES = {"pdf", "pdf-table", "human", "memory"}
SCORE_FLOOR = 0.95
# Number, date, document number, or two capitalised words in a row (a name). / Số, ngày, số hiệu hoặc hai từ viết hoa liên tiếp (tên).
CRITICAL = re.compile(r"\d|\b[A-ZĐ][a-zà-ỹđ]+\s+[A-ZĐ][a-zà-ỹđ]+")

# Latin letters Vietnamese never uses (ð, þ, ß...): a sure sign of a misread glyph. / Chữ Latin tiếng Việt không dùng (ð, þ, ß...): dấu hiệu chắc chắn của ký tự đọc sai.
FOREIGN = re.compile(r"[^\W\d_]")

# A digit glued to a look-alike glyph ("0]", "0J", "2O26"): one digit was misread. OCR engines often score these 1.0.
# Chữ số dính ký tự trông giống ("0]", "0J", "2O26"): có chữ số bị đọc sai. Engine OCR thường vẫn chấm 1.0.
GLUED_NUMBER = re.compile(r"\d[|{}\\†‡]|[|\\{}†‡]\d|\d[JOoIl](?!\w)|\d[OoIl]\d|(?<!\w)[OIl]\d|\d[A-Za-z]*[A-Z][a-z]")
# A zero standing alone ("số 0 đường ...") is what is left of "01" when a stroke is lost; decimals and "0%" are fine.
# Số 0 đứng riêng ("số 0 đường ...") là phần còn lại của "01" khi mất nét; số thập phân và "0%" là bình thường.
LONE_ZERO = re.compile(r"(?<![\w.,/:-])[0Oo](?![\w.,/:%-]|\s*%)(?=\s|$|[;)])")
# A digit stuck inside a word ("L4ĐU"), clock times aside. / Chữ số kẹt trong từ ("L4ĐU"), trừ giờ như "8h45".
DIGIT_INSIDE = re.compile(r"[^\W\d_]\d+[^\W\d_hH]")
LETTERS = re.compile(r"[^\W\d_]+")
CODE_TOKEN = re.compile(r"\S*\w[-/]\w\S*")
# Share and count of impossible words that mark a passage as garbled. / Tỉ lệ và số từ không thể có để coi đoạn là chữ hỏng.
GARBLED_SHARE, GARBLED_WORDS = 0.3, 2

# `fields` are the doubtful words, for the re-reading to look at. / `fields` là các từ đáng ngờ để bước đọc lại nhìn đúng chỗ.
Verdict = namedtuple("Verdict", "level reason fields", defaults=((),))


def mode():
    """Gate mode from RAG_EVIDENCE_GATE: off, observe or warn (default). / Chế độ cổng từ RAG_EVIDENCE_GATE: off, observe hoặc warn (mặc định)."""
    value = os.getenv("RAG_EVIDENCE_GATE", "warn").strip().lower()
    return value if value in {"off", "observe", "warn"} else "warn"


def _evidence(row):
    """Evidence JSON of a chunk row, tolerant of missing or broken values. / JSON bằng chứng của đoạn, chịu được giá trị thiếu hoặc hỏng."""
    value = row["evidence"] if "evidence" in row.keys() else None
    if isinstance(value, dict):
        return value
    try:
        return json.loads(value or "{}")
    except (TypeError, ValueError):
        return {}


def has_foreign_letter(text):
    """True when text holds a letter outside the Vietnamese alphabet. / Đúng khi văn bản có chữ ngoài bảng chữ tiếng Việt."""
    for char in FOREIGN.findall(text or ""):
        base = unicodedata.normalize("NFD", char)[0]
        if "LATIN" in unicodedata.name(base, "") and not ("a" <= base.lower() <= "z" or base.lower() == "đ"):
            return True
    return False


def has_glued_number(text):
    """True when a digit touches a glyph that is really a misread digit. / Đúng khi chữ số dính ký tự vốn là chữ số đọc sai."""
    # A closing bracket is normal only when it was opened. / Ngoặc vuông đóng chỉ bình thường khi đã có ngoặc mở.
    return bool(GLUED_NUMBER.search(text or "") or ("[" not in (text or "") and re.search(r"\d\]", text or "")))


def malformed_fields(text):
    """Words whose own shape shows a misread digit: "0]", "2O26", a lone "0". / Từ mà chính hình dạng cho thấy chữ số đọc sai: "0]", "2O26", số "0" đứng riêng."""
    words = [w for w in (text or "").split() if has_glued_number(w if "[" not in text else w.replace("]", ""))]
    return tuple(dict.fromkeys(words + [m.group() for m in LONE_ZERO.finditer(text or "")]))


def mixed_case(word):
    """True for a word no one writes, e.g. "uaXnU" or "UỐng". / Đúng với từ không ai viết như vậy, ví dụ "uaXnU", "UỐng"."""
    return not (word.isupper() or word.islower() or word.istitle())


def is_garbled(text):
    """True when many words cannot be Vietnamese, e.g. a page read upside down. / Đúng khi nhiều từ không thể là tiếng Việt, ví dụ trang đọc ngược."""
    words = [w for w in LETTERS.findall(CODE_TOKEN.sub(" ", unicodedata.normalize("NFC", text or ""))) if len(w) > 1]
    # Plain capitals may be an acronym, which has no diacritics. / Chữ hoa trơn có thể là chữ viết tắt, vốn không có dấu.
    # Highland place names end in "k" ("Đắk Lắk"). / Địa danh Tây Nguyên kết thúc bằng "k" ("Đắk Lắk").
    spelled = lambda w: is_syllable(w) or (w[-1] in "kK" and is_syllable(w[:-1] + "c"))
    bad = [w for w in words if mixed_case(w) or (not spelled(w) and not (w.isupper() and w.replace("Đ", "D").isascii()))]
    # Several closing brackets nobody opened are broken strokes. / Nhiều ngoặc đóng không có ngoặc mở là nét chữ vỡ.
    broken = len(DIGIT_INSIDE.findall(text or "")) + sum(max(0, (text or "").count(c) - (text or "").count(o)) for o, c in ("[]", "{}"))
    return broken >= GARBLED_WORDS or (len(bad) >= GARBLED_WORDS and len(bad) >= GARBLED_SHARE * len(words))


def ocr_refs(evidence):
    """Source refs whose text was guessed from pixels and never approved by a person. / Nguồn có chữ đoán từ ảnh và chưa được người dùng duyệt."""
    return [ref for ref in evidence.get("source_refs") or []
            if str(ref.get("engine") or "") not in TRUSTED_ENGINES | {""} and not ref.get("verified")]


def assess_chunk(row):
    """Judge one chunk row. / Đánh giá một đoạn."""
    evidence, raw = _evidence(row), row["raw"] or ""
    refs = ocr_refs(evidence)
    if not refs:
        return Verdict(TRUSTED, "pdf-or-approved")
    if has_foreign_letter(raw):
        return Verdict(RECHECK, "ocr-foreign-letter", tuple(w for w in raw.split() if has_foreign_letter(w)))
    # Only words read from pixels can be misread. / Chỉ từ đọc từ ảnh mới có thể bị đọc sai.
    text = " ".join(raw[ref["start"]:ref["end"]] if "start" in ref and "end" in ref else raw for ref in refs)
    # A doubtful name counts even where the passage has no number. / Tên đáng ngờ vẫn tính dù đoạn không có con số nào.
    doubts = [d for ref in refs for d in ref.get("doubts") or []]
    if not (doubts or CRITICAL.search(text) or LONE_ZERO.search(text)):
        return Verdict(TRUSTED, "ocr-no-critical-field")
    if has_glued_number(text) or LONE_ZERO.search(text):
        return Verdict(RECHECK, "ocr-glued-number", malformed_fields(text))
    if is_garbled(text):
        return Verdict(RECHECK, "ocr-garbled-text")
    if doubts:
        return Verdict(RECHECK, "ocr-" + doubts[0]["why"], tuple(dict.fromkeys(d["text"] for d in doubts)))
    # Refs without word evidence can only be judged by their score. / Nguồn không có bằng chứng mức từ chỉ xét được bằng điểm.
    scores = [ref.get("score", evidence.get("score")) for ref in refs if not ref.get("checked")]
    scores = [score for score in scores if isinstance(score, (int, float))]
    if scores and min(scores) < SCORE_FLOOR:
        return Verdict(RECHECK, f"ocr-low-score-{min(scores):.2f}")
    return Verdict(TRUSTED, "ocr-high-score")


def assess(rows, ids):
    """Verdict for every cited chunk id found in `rows`. / Kết luận cho từng id đoạn được dẫn có trong `rows`."""
    return {cid: assess_chunk(rows[cid]) for cid in dict.fromkeys(ids) if cid in rows}


def worst(verdicts):
    """The most serious level among verdicts, TRUSTED when empty. / Mức nghiêm trọng nhất, TIN_CẬY khi rỗng."""
    levels = {v.level for v in verdicts.values()}
    return CONFLICT if CONFLICT in levels else RECHECK if RECHECK in levels else TRUSTED
