"""Byte-bounded RAM cache for retrieval results (experimental).
Bộ nhớ đệm RAM có giới hạn dung lượng cho kết quả truy xuất (thử nghiệm).

Keys hash the exact content (question text, passage text), so an edited or
re-read document can never get a stale hit; nothing needs invalidating.
Khóa băm đúng nội dung (câu hỏi, đoạn văn), nên tài liệu sửa hay nạp lại không
bao giờ dùng nhầm kết quả cũ; không cần xóa cache khi dữ liệu đổi.
"""
from collections import OrderedDict
from hashlib import blake2b
from threading import Lock

# Hard cap asked for by the user. / Giới hạn cứng theo yêu cầu.
MAX_BYTES = 500 * 1024 * 1024


def key(*parts):
    """Content key / Khóa theo nội dung."""
    digest = blake2b(digest_size=20)
    for part in parts:
        digest.update(str(part).encode("utf-8", "surrogatepass") + b"\x00")
    return digest.digest()


class ByteLRU:
    """Least-recently-used entries go first once the byte budget is full.
    Mục lâu không dùng bị bỏ trước khi vượt ngân sách dung lượng."""

    def __init__(self, max_bytes=MAX_BYTES):
        self.max_bytes = max(0, min(int(max_bytes), MAX_BYTES))
        self.entries = OrderedDict()
        self.bytes = 0
        self.hits = self.misses = 0
        self.lock = Lock()

    def get(self, name):
        """Return the value or None / Trả giá trị hoặc None."""
        with self.lock:
            entry = self.entries.get(name)
            if entry is None:
                self.misses += 1
                return None
            self.entries.move_to_end(name)
            self.hits += 1
            return entry[0]

    def put(self, name, value, size):
        """Store a value; entries larger than the budget are skipped. / Lưu giá trị; mục lớn hơn ngân sách bị bỏ qua."""
        size = int(size) + 64  # Dict and key overhead. / Chi phí dict và khóa.
        if size > self.max_bytes:
            return
        with self.lock:
            old = self.entries.pop(name, None)
            if old:
                self.bytes -= old[1]
            self.entries[name] = (value, size)
            self.bytes += size
            while self.bytes > self.max_bytes:
                _, (_, dropped) = self.entries.popitem(last=False)
                self.bytes -= dropped

    def keys_where(self, test):
        """Snapshot of matching keys / Ảnh chụp các khóa thỏa điều kiện."""
        with self.lock:
            return [name for name in self.entries if test(name)]

    def clear(self):
        """Drop everything (RAM pressure). / Bỏ hết (khi thiếu RAM)."""
        with self.lock:
            self.entries.clear()
            self.bytes = 0

    def stats(self):
        """Counters for Dev metrics / Số liệu cho Dev mode."""
        with self.lock:
            return {"entries": len(self.entries), "bytes": self.bytes, "hits": self.hits, "misses": self.misses}


def cached_scores(cache, pairs, compute):
    """Rerank scores, computing only the pairs not seen before.
    Điểm xếp hạng lại, chỉ tính các cặp chưa gặp."""
    keys = [key("rank", question, passage) for question, passage in pairs]
    scores = [cache.get(k) for k in keys]
    missing = [i for i, score in enumerate(scores) if score is None]
    if missing:
        fresh = compute([pairs[i] for i in missing])
        for i, score in zip(missing, fresh):
            scores[i] = float(score)
            cache.put(keys[i], scores[i], 8)
    return scores


def cached_vectors(cache, name, texts, compute):
    """Query vectors by exact text / Vector câu hỏi theo đúng nội dung."""
    keys = [key("embed", name, text) for text in texts]
    vectors = [cache.get(k) for k in keys]
    missing = [i for i, vector in enumerate(vectors) if vector is None]
    if missing:
        fresh = compute([texts[i] for i in missing])
        for i, vector in zip(missing, fresh):
            vectors[i] = list(vector)
            cache.put(keys[i], vectors[i], 8 * len(vectors[i]))
    return vectors
