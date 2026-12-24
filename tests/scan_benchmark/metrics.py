"""Metrics for scanned-document benchmarks / Chỉ số cho bộ đo tài liệu quét.

CER/WER, critical-field recall and ranking metrics. No new dependency: edit distance uses numpy.
CER/WER, độ phủ trường quan trọng và chỉ số xếp hạng. Không thêm thư viện: khoảng cách sửa dùng numpy.
"""
import re
import unicodedata
from collections import Counter

import numpy as np


def normalize(text):
    """NFC + single spaces so layout whitespace does not count as error. / NFC và một khoảng trắng để xuống dòng không bị tính là lỗi."""
    return " ".join(unicodedata.normalize("NFC", text or "").split())


def levenshtein(a, b):
    """Edit distance of two sequences (str or list of tokens), row by row in numpy.
    Khoảng cách sửa của hai chuỗi (ký tự hoặc danh sách từ), tính từng hàng bằng numpy."""
    if len(a) < len(b):
        a, b = b, a
    if not len(b):
        return len(a)
    # Map items to ints so strings and token lists share one code path. / Đổi phần tử thành số để chuỗi và danh sách từ dùng chung một đường xử lý.
    codes = {}
    ys = np.array([codes.setdefault(x, len(codes)) for x in b])
    xs = [codes.get(x, -1) for x in a]
    steps = np.arange(len(b) + 1)
    prev = steps.copy()
    for i, x in enumerate(xs, 1):
        cur = np.empty_like(prev)
        cur[0] = i
        cur[1:] = np.minimum(prev[1:] + 1, prev[:-1] + (ys != x))
        # Insertions: cur[j] = min over k<=j of cur[k] + (j-k), done as a running minimum. / Phép chèn: cur[j] là min của cur[k]+(j-k), tính bằng min tích lũy.
        prev = np.minimum.accumulate(cur - steps) + steps
    return int(prev[-1])


def cer(reference, hypothesis):
    """Character error rate against a reference (0 = identical). / Tỷ lệ lỗi ký tự so với bản chuẩn (0 là giống hệt)."""
    ref, hyp = normalize(reference), normalize(hypothesis)
    return levenshtein(hyp, ref) / max(1, len(ref))


def wer(reference, hypothesis):
    """Word error rate. / Tỷ lệ lỗi từ."""
    ref, hyp = normalize(reference).split(), normalize(hypothesis).split()
    return levenshtein(hyp, ref) / max(1, len(ref))


# Fields where one wrong character changes the meaning. / Các trường chỉ sai một ký tự là đổi nghĩa.
FIELDS = {
    "document_number": re.compile(r"\b\d+\s*[-/]\s*[A-ZĐ][\wĐ]*(?:\s*[-/]\s*[A-ZĐ][\wĐ]*)*"),
    "date": re.compile(r"\bngày\s+\d{1,2}\s+tháng\s+\d{1,2}\s+năm\s+\d{4}|\b\d{1,2}/\d{1,2}/\d{4}", re.I),
    "time": re.compile(r"\b\d{1,2}\s*(?:giờ|h)\s*\d{0,2}", re.I),
    "number": re.compile(r"(?<![\w.,])\d+(?:[.,]\d+)*(?![\w])"),
    # Two or more consecutive capitalised words approximate personal and organisation names. / Từ viết hoa liên tiếp xấp xỉ tên người và tên cơ quan.
    "name": re.compile(r"\b[A-ZĐ][a-zà-ỹđ]+(?:\s+[A-ZĐ][a-zà-ỹđ]+)+"),
}


def critical_fields(text):
    """Collect each field kind as a multiset of normalised strings. / Gom từng loại trường thành tập đa trị đã chuẩn hóa."""
    text = normalize(text)
    return {kind: Counter(re.sub(r"\s+", "", m.group()).casefold() for m in rx.finditer(text)) for kind, rx in FIELDS.items()}


def field_recall(reference, hypothesis):
    """Share of reference fields reproduced exactly, per kind: {kind: (found, total)}.
    Tỷ lệ trường của bản chuẩn được tái hiện đúng, theo từng loại: {loại: (đúng, tổng)}."""
    ref, hyp = critical_fields(reference), critical_fields(hypothesis)
    return {kind: (sum((ref[kind] & hyp[kind]).values()), sum(ref[kind].values())) for kind in FIELDS}


def recall_at(ranked, relevant, k):
    """1 when any relevant item is in the first k results. / 1 khi có mục liên quan trong k kết quả đầu."""
    return int(any(item in relevant for item in ranked[:k]))


def reciprocal_rank(ranked, relevant, k=20):
    """1/rank of the first relevant item within k, else 0. / 1/hạng của mục liên quan đầu tiên trong k, nếu không thì 0."""
    for pos, item in enumerate(ranked[:k], 1):
        if item in relevant:
            return 1 / pos
    return 0.0


def percentile(values, q):
    """Nearest-rank percentile of a list (q in 0..100). / Phân vị theo hạng gần nhất (q từ 0 đến 100)."""
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, int(np.ceil(q / 100 * len(ordered))) - 1))] if ordered else 0.0
