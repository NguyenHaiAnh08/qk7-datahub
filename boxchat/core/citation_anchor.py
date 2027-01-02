"""Gắn mỗi ý trong câu trả lời vào đúng đoạn nguồn / Anchor each answer line to its real source chunk.

Model chỉ ghi số trang, không ghi tài liệu, và hay ghi sai. Ở đây mã tự xác định đoạn nguồn bằng chữ và số,
rồi viết lại nhãn thành [p.<trang>:<số thứ tự trích dẫn>] để giao diện mở đúng tài liệu, đúng trang.
"""
import re
from typing import Any, Dict, List, Tuple

from core.chunk_store import fold_text

TAG = re.compile(r"\[(?:p\.\s*|trang\s*)\d+(?::\d+)?\]", re.IGNORECASE)
# Nhãn nội bộ của ngữ cảnh mà model hay chép ra / Internal context labels the model tends to copy
INTERNAL = re.compile(r"(?:---\s*)?(?:bằng chứng|nguồn)\s*(?:số\s*)?\d+\s*\[[^\]\n]*\]\s*(?:---)?\s*:?", re.IGNORECASE)
NUMBER = re.compile(r"\d+(?:[./,-]\d+)*")
MIN_SHARE = 0.6   # phần từ của ý phải có trong đoạn nguồn / share of a line's words that the chunk must contain
MIN_WORDS = 5     # dòng quá ngắn (lời chào, tiêu đề) không gắn nguồn / short lines are not claims


def _words(text: str) -> List[str]:
    return re.findall(r"[a-z0-9]+", fold_text(text))


def _pairs(words: List[str]) -> set:
    return set(zip(words, words[1:]))


def _score(line: str, chunk_words: set, chunk_pairs: set, chunk_numbers: set) -> float:
    words = _words(line)
    if len(words) < MIN_WORDS:
        return 0.0
    # Số trong ý phải có trong đoạn: sai số thì không phải nguồn của ý đó / A missing number disqualifies the chunk
    if any(n not in chunk_numbers for n in NUMBER.findall(line)):
        return 0.0
    share = sum(w in chunk_words for w in words) / len(words)
    if share < MIN_SHARE:
        return 0.0
    pairs = _pairs(words)
    return share + (len(pairs & chunk_pairs) / len(pairs) if pairs else 0.0)


def _quote(line: str, text: str) -> str:
    """Câu trong đoạn nguồn gần ý nhất, để thẻ trích dẫn hiện đúng chỗ / Closest source sentence for the card."""
    wanted = set(_words(line))
    sentences = [s.strip() for s in re.split(r"(?<=[.;!?])\s+|\n+", text) if len(s.strip()) > 20]
    if not sentences:
        return text.strip()[:220]
    best = max(sentences, key=lambda s: len(wanted & set(_words(s))) / (len(set(_words(s))) ** 0.5 or 1))
    return best[:220]


def anchor(answer: str, chunks: List[Dict[str, Any]]) -> Tuple[str, List[Tuple[Dict[str, Any], str]]]:
    """Trả (câu trả lời đã viết lại nhãn, [(đoạn được dùng, câu trích)]) / Return rewritten answer and used sources."""
    answer = INTERNAL.sub("", answer or "")
    prepared = []
    for chunk in chunks:
        body = f"{chunk.get('document_code', '')} {chunk.get('title', '')} {chunk.get('text', '')}"
        words = _words(body)
        prepared.append((chunk, set(words), _pairs(words), set(NUMBER.findall(body))))

    used: List[Tuple[Dict[str, Any], str]] = []
    index: Dict[tuple, int] = {}
    lines = []
    for line in answer.split("\n"):
        claim = TAG.sub("", line).strip()
        best, best_score = None, 0.0
        for chunk, words, pairs, numbers in prepared:
            score = _score(claim, words, pairs, numbers)
            if score > best_score:
                best, best_score = chunk, score
        if best is None:
            # Không tìm được nguồn thì bỏ nhãn: không có liên kết còn hơn mở sai chỗ / No source: drop the tag
            lines.append(TAG.sub("", line).rstrip())
            continue
        page = int(best.get("page", 1))
        key = (best.get("file_id"), page)
        if key not in index:
            used.append((best, _quote(claim, str(best.get("text", "")))))
            index[key] = len(used)
        lines.append(f"{TAG.sub('', line).rstrip()} [p.{page}:{index[key]}]")
    return "\n".join(lines).strip(), used


def closest(text: str, chunks: List[Dict[str, Any]]) -> List[Tuple[Dict[str, Any], str]]:
    """Không ý nào khớp chắc: chỉ đưa MỘT đoạn gần nhất để người dùng tự kiểm, không gắn liên kết trong câu.
    No confident match: offer the single closest chunk for checking, without an inline link."""
    wanted = set(_words(text))
    scored = [(len(wanted & set(_words(str(c.get("text", ""))))), -i, c) for i, c in enumerate(chunks)]
    if not scored:
        return []
    hits, _, best = max(scored, key=lambda s: (s[0], s[1]))
    return [(best, _quote(text, str(best.get("text", ""))))] if hits else []
