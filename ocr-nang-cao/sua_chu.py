"""Sửa chính tả chữ OCR bằng ProtonX TC v1.4 (giấy phép phi thương mại: model/LICENSE.md).

Tách từ ocr-protonx (ocr_pdf.py, web/engines.py). ProtonX chỉ được thêm dấu, tách chữ; không được đổi chữ số.
"""
import importlib
import logging
import re
import sys
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path

import thiet_bi

log = logging.getLogger("ocr-nang-cao")
MODEL_DIR = Path(__file__).resolve().parent / "model"
PREFIX = "sửa câu: "
def skeleton(text):
    """Chỉ giữ chữ cái và số, bỏ dấu và khoảng trắng: để đo model đổi bao nhiêu phần chữ."""
    text = unicodedata.normalize("NFD", text.lower().replace("đ", "d"))
    return "".join(c for c in text if c.isalnum())


# âm tiết tiếng Việt sau khi bỏ dấu thanh (còn giữ ă â ê ô ơ ư)
ONSET = "(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdđghklmnprstvx])?"


OPEN = re.compile(ONSET + "[aăâeêioôơuưy]{1,3}")
CLOSED = re.compile(ONSET + "(?:oo|ôô|iê|yê|uô|ươ|oa|oă|oe|uâ|uê|uyê|uy|[aăâeêioôơuưy])(ch|ng|nh|[cmnpt])")
TONE_MARKS = "\u0300\u0301\u0303\u0309\u0323"  # huyền, sắc, ngã, hỏi, nặng
def is_syllable(word):
    """Chặt hơn đếm tỷ lệ: "Taong", "cuc", "đềnghị" đều không phải âm tiết."""
    text = unicodedata.normalize("NFD", word.lower())
    plain = unicodedata.normalize("NFC", "".join(c for c in text if c not in TONE_MARKS))
    closed = CLOSED.fullmatch(plain)
    if closed:  # âm tiết đóng bằng c, ch, p, t chỉ mang thanh sắc hoặc nặng
        return closed.group(1) not in ("c", "ch", "p", "t") or "\u0301" in text or "\u0323" in text
    return bool(OPEN.fullmatch(plain))


def strange_words(text):
    """Các từ chữ không phải tiếng Việt (bỏ qua chữ viết tắt ngắn)."""
    return [w for w in re.findall(r"[^\W\d_]+", text)
            if len(w) > 1 and not (w.isupper() and len(w) <= 5) and not is_syllable(w)]


# chữ Tesseract hay đọc nhầm thành một âm tiết khác vẫn có nghĩa
MISREAD = {("sé", "số")}


def one_letter(a, b):
    """Hai khung chữ chỉ lệch nhau một chữ cái (đổi, thêm hoặc bớt)."""
    ops = SequenceMatcher(None, a, b, autojunk=False).get_opcodes()
    return abs(len(a) - len(b)) <= 1 and sum(max(i2 - i1, j2 - j1) for t, i1, i2, j1, j2 in ops if t != "equal") <= 1


def allowed(old, new):
    """Một cụm từ model đổi có được nhận không. old, new: danh sách từ."""
    a, b = skeleton("".join(old)), skeleton("".join(new))
    if re.findall(r"\d+", " ".join(old)) != re.findall(r"\d+", " ".join(new)):
        return False  # chữ số do bộ đọc quyết định, ProtonX chỉ sửa chữ
    if a == b:
        return True  # chỉ đổi dấu, dấu câu, tách hoặc ghép chữ
    # chỉ cho đổi một chữ cái, và chỉ khi từ gốc không phải tiếng Việt ("Taong" -> "Tổng")
    letters = lambda word: "".join(c for c in word if c.isalpha())
    if len(old) != len(new):  # một từ dính được tách ra kèm sửa một chữ ("hộTổng" -> "hội Tổng")
        return len(old) == 1 and bool(strange_words(letters(old[0]))) and one_letter(a, b)
    return all(skeleton(x) == skeleton(y) or (letters(x).lower(), letters(y).lower()) in MISREAD
               or bool(strange_words(letters(x))) and one_letter(skeleton(x), skeleton(y))
               for x, y in zip(old, new))


def merge(source, output, accept=None):
    """Ghép từng cụm của hai bản chữ; accept(cụm cũ, cụm mới) quyết định lấy bên nào.

    Mặc định (cho ProtonX): nhận chỗ model thêm dấu, tách chữ; chỗ model đổi chữ cái hoặc số thì giữ chữ gốc.
    Trả về (chữ, True nếu có chỗ bị giữ lại).
    """
    old, new = source.split(), output.split()
    a, b = [skeleton(w) for w in old], [skeleton(w) for w in new]

    def ends(parts):  # vị trí ký tự cuối mỗi từ -> số từ tính đến đó
        total, found = 0, {}
        for count, part in enumerate(parts, 1):
            total += len(part)
            found[total] = count
        return found

    ea, eb = ends(a), ends(b)
    cuts = {(0, 0)}
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, "".join(a), "".join(b), autojunk=False).get_opcodes():
        if tag == "equal":  # ranh giới từ trùng nhau ở cả hai bên thì cắt được
            cuts |= {(ea[p], eb[p - i1 + j1]) for p in range(i1, i2 + 1) if p in ea and p - i1 + j1 in eb}
    result, refused, last = [], False, (0, 0)
    for cut in sorted(cuts) + [(len(old), len(new))]:
        if cut[0] < last[0] or cut[1] < last[1]:
            continue
        before, after = old[last[0]:cut[0]], new[last[1]:cut[1]]
        last = cut
        if before == after or (accept or allowed)(before, after):
            result += after
        else:
            result += before
            refused = True
    return " ".join(result), refused


class Corrector:
    def __init__(self, batch_size=8, num_beams=4):
        import torch
        from transformers import AutoModelForSeq2SeqLM, PreTrainedTokenizerFast
        from transformers.utils import logging as transformers_logging

        if str(MODEL_DIR) not in sys.path:
            sys.path.insert(0, str(MODEL_DIR))
        sys.dont_write_bytecode = True
        phrase_rules_mod = importlib.import_module("phrase_rules")
        PhraseRules = phrase_rules_mod.PhraseRules
        keep_source = phrase_rules_mod.keep_source

        self.torch = torch
        self.keep_source = keep_source
        self.rules = PhraseRules(MODEL_DIR / "phrase_rules.json")
        transformers_logging.set_verbosity_error()  # chỉ báo lỗi, bỏ lời nhắc add_prefix_space lúc nạp
        # Nạp thẳng tokenizer.json: AutoTokenizer của transformers 5 dựng lại bộ tách chữ T5 từ vocab và lỗi với model này
        self.tokenizer = PreTrainedTokenizerFast.from_pretrained(MODEL_DIR)
        self.model = AutoModelForSeq2SeqLM.from_pretrained(MODEL_DIR).eval()
        self.device = "cpu"
        if thiet_bi.dung_gpu():
            try:
                self.model.to("cuda")
                self.device = "cuda"
            except RuntimeError as e:  # card hết bộ nhớ hoặc bản torch không hỗ trợ đời card
                log.warning("Không đưa được model sửa chữ lên GPU, chạy CPU: %s", e)
        self.batch_size = batch_size
        self.num_beams = num_beams
        self.rejected = []  # (chữ OCR, đề xuất của model có chỗ bị chặn)
        self.refused = {}  # chữ OCR (gộp khoảng trắng) -> đề xuất có chỗ bị chặn

    def _generate(self, batch):
        inputs = self.tokenizer([PREFIX + p for p in batch], return_tensors="pt",
                                padding=True, truncation=True, max_length=256,
                                return_token_type_ids=False)
        inputs.pop("token_type_ids", None)  # T5/Seq2Seq không dùng token_type_ids trong generate()
        options = {"num_beams": self.num_beams, "max_new_tokens": 128, "do_sample": False,
                   "early_stopping": self.num_beams > 1}
        with self.torch.inference_mode():
            if self.device == "cuda":
                try:
                    return self.model.generate(**inputs.to("cuda"), **options).cpu()
                except RuntimeError as e:  # thường là card hết bộ nhớ vì AI khác đang dùng
                    log.warning("GPU lỗi khi sửa chữ, chuyển sang CPU đến khi khởi động lại: %s", e)
                    self.model.to("cpu")
                    self.device = "cpu"
                    self.torch.cuda.empty_cache()
            return self.model.generate(**inputs.to("cpu"), **options)

    def split(self, line, limit=100):
        """Model chỉ sinh tối đa 128 token, nên cắt dòng quá dài theo từ."""
        if len(self.tokenizer(line).input_ids) <= limit:
            return [line]
        words = line.split()
        if len(words) < 2:
            return [line]
        half = len(words) // 2
        return self.split(" ".join(words[:half]), limit) + self.split(" ".join(words[half:]), limit)

    def __call__(self, lines):
        parts, owner = [], []
        for i, line in enumerate(lines):
            # ô chỉ có một ký tự (x, I...) không đưa vào model
            if any(c.isalpha() for c in line) and len(line.strip()) > 1:
                for piece in self.split(line.strip()):
                    parts.append(piece)
                    owner.append(i)
        fixed = []
        for start in range(0, len(parts), self.batch_size):
            batch = parts[start:start + self.batch_size]
            ids = self._generate(batch)
            for source, text in zip(batch, self.tokenizer.batch_decode(ids, skip_special_tokens=True)):
                proposal = self.keep_source(source, text.strip())[0]
                kept, refused = merge(source, proposal)
                fixed.append((self.rules.apply(kept), self.rules.apply(proposal), refused))
        result = {}
        for i, piece in zip(owner, fixed):
            result.setdefault(i, []).append(piece)
        final = []
        for i, line in enumerate(lines):
            new = line
            if i in result:
                new = " ".join(kept for kept, _, _ in result[i])
                if new.split() == line.split():
                    new = line  # không đổi gì: giữ nguyên khoảng cách cột
                if any(refused for _, _, refused in result[i]):
                    proposal = " ".join(p for _, p, _ in result[i])
                    self.rejected.append((line.strip(), proposal))
                    self.refused[" ".join(line.split())] = proposal
            final.append(new)
        return final


def correct_markdown(model, text, beams):
    """Sửa từng dòng, từng ô bảng; không đưa ký hiệu Markdown vào model."""
    model.num_beams = beams
    pieces, layout = [], []
    for line in text.split("\n"):
        if line.strip().startswith("|"):
            if re.fullmatch(r"[\s|:\-]+", line):
                layout.append(("keep", line))
                continue
            cells = [c.strip() for c in re.split(r"(?<!\\)\|", line.strip().strip("|"))]
            layout.append(("row", len(cells)))
            pieces.extend(cells)
        elif line.startswith("<!--") or not line.strip():
            layout.append(("keep", line))
        else:
            prefix = re.match(r"\s*(?:#{1,6}\s+)?", line).group()
            layout.append(("text", prefix))
            pieces.append(line[len(prefix):].strip())
    fixed = model(pieces)
    out, queue = [], iter(fixed)
    for kind, value in layout:
        if kind == "keep":
            out.append(value)
        elif kind == "row":
            out.append("| " + " | ".join(next(queue) for _ in range(value)) + " |")
        else:
            out.append(value + next(queue))
    known = {" ".join(a.split()): b for a, b in zip(pieces, fixed)}
    return {"fixed": "\n".join(out), "known": known}
