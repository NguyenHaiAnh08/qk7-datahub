"""Load models only when needed / Chỉ nạp model khi cần suy luận."""
from contextlib import closing
from functools import cached_property
import json
import re
from model_services import llama_runtime

from time import perf_counter
from ingestion_services.flow_metrics import report
from model_services.llama_embedding import embed
from model_services.model_client import available, call
from model_services.model_loaders import encoder, ranker
from runtime_support.rag_policy import budget
from runaway_guard import Runaway, loop_stop


class Models:
    """Separate retrieval and generation models / Tách model truy xuất và sinh câu."""

    def __init__(self, root, embedding, generator, gguf_embedding=None, reranking=True):
        """Bind local models to their roles / Gắn model cục bộ với từng vai trò."""
        self.root, self.embedding, self.generator = root, embedding, generator
        self.gguf_embedding = gguf_embedding
        self.reranking = reranking
        self.budget = budget()
        self.last_stop = None
        self.runaway = None

    @cached_property
    def tokenizer(self):
        path = self.root / "qwen3.5-tokenizer" / "tokenizer.json"
        if not path.is_file():
            return None
        try:
            from tokenizers import Tokenizer
        except ImportError:
            return None
        return Tokenizer.from_file(str(path))

    def token_count(self, text):
        if self.tokenizer is None:
            return max(1, (len(text.encode("utf-8")) + 1) // 2)
        tokens = self.tokenizer.encode(text)
        return len(tokens.ids)

    @cached_property
    def encoder(self):
        """Reuse the index encoder / Dùng encoder cùng loại với chỉ mục."""
        return encoder(self.root / self.embedding, "cpu")

    @cached_property
    def encoder_identity(self):
        """Fingerprint weights on demand / Chỉ tính định danh trọng số khi tìm kiếm vector."""
        from model_services.llama_embedding import identity
        from storage.vector_store import checkpoint_fingerprint

        try:
            if self.gguf_embedding:
                return identity(self.root, self.gguf_embedding)
            return (call("embedding_identity", [], timeout=3) if available()
                    else checkpoint_fingerprint(self.root / self.embedding))
        except (OSError, RuntimeError, ValueError):
            return None

    def vector(self, q):
        """Encode queries with Qwen instructions / Mã hóa truy vấn kèm chỉ dẫn Qwen và chuẩn hóa."""
        # Sơ đồ 02 · Bước 4 · Embedding truy vấn. Thêm chỉ dẫn truy xuất cho Qwen trước khi mã hóa câu hỏi.
        text = "Instruct: Retrieve relevant passages for the query\nQuery: " + q
        if self.gguf_embedding:
            import numpy as np
            vec=np.asarray(embed(self.root, self.gguf_embedding, [text], lane="query"), dtype="float32")
            # Match index cosine normalization / Đồng nhất chuẩn cosine với chỉ mục.
            norms=np.linalg.norm(vec,axis=1,keepdims=True)
            if not np.isfinite(vec).all() or np.any(norms<=0):
                raise ValueError("INVALID_QUERY_VECTOR")
            return vec/norms
        if available():
            import numpy as np
            return np.asarray(call("embedding_query", [text], timeout=15), dtype="float32")
        return self.encoder.encode([text],
                                   normalize_embeddings=True).astype("float32")

    @cached_property
    def ranker(self):
        """Keep reranking on CPU / Xếp hạng lại trên CPU để dành VRAM."""
        # Sơ đồ 02 · Bước 6 · Reranker. CrossEncoder nhận đồng thời câu hỏi và đoạn để cho một điểm liên quan.
        return ranker(self.root / "bge-reranker-v2-m3")

    def score(self, pairs):
        if not self.reranking:
            return [0.0] * len(pairs)
        if available():
            return call("rank", pairs, timeout=12)
        from torch.nn import Sigmoid

        return self.ranker.predict(pairs, activation_fn=Sigmoid())

    def stream(self, prompt, image, source_ids=()):
        """Stream complete claims for verification / Chuyển từng ý hoàn chỉnh để xác minh."""
        def citation_codes(line):
            if not source_ids or line.lstrip().startswith("{"):
                return line
            # Prefix input source codes with S to distinguish displayed citation numbers. / Mã nguồn đầu vào có tiền tố S để tách khỏi số thứ tự trích dẫn hiển thị.
            return re.sub(r"\[(S?)(\d+)\]", lambda m: f"[{m[2]}]" if m[1] else f"［{m[2]}］", line)

        pending = ""
        record = ""
        for chunk in self._chunks(prompt, image):
            pending += chunk
            while "\n" in pending:
                line, pending = pending.split("\n", 1)
                if line.strip().startswith("```"):
                    continue
                if record or line.lstrip().startswith("{"):
                    record += line + "\n"
                    try:
                        json.loads(record)
                    except ValueError:
                        if len(record) > 8192:
                            yield record.strip()
                            record = ""
                        continue
                    yield record.strip()
                    record = ""
                else:
                    yield citation_codes(line)
        tail = record + pending
        # A looping generation was cut: its unfinished line is dropped, complete lines stay.
        # Lượt sinh lặp đã bị cắt: bỏ dòng dở, giữ các dòng đã hoàn chỉnh.
        if getattr(self, "runaway", None):
            return
        if tail.strip() and not tail.strip().startswith("```"):
            yield citation_codes(tail.strip() if record else tail)

    def _chunks(self, prompt, image):
        # CLI models must not compete with GGUF RAM / Model CLI nhả RAM cho GGUF.
        if not available():
            from model_services.model_loaders import release_retrieval
            self.__dict__.pop('encoder',None)
            self.__dict__.pop('ranker',None)
            release_retrieval()
        started = perf_counter()
        first = None
        # Each generation reports its own stop. / Mỗi lượt sinh báo lý do dừng của riêng nó.
        guard, self.runaway, self.last_stop = Runaway(), None, None
        # Closing the stream drops the HTTP request, so llama.cpp stops generating too.
        # Đóng luồng là ngắt yêu cầu HTTP, nên llama.cpp cũng dừng sinh.
        with closing(llama_runtime.stream(self.root, self.generator, self.budget, prompt, image)) as tokens:
            for content, stop in tokens:
                if content and first is None:
                    first = perf_counter() - started
                if stop:
                    self.last_stop = stop
                if content:
                    self.runaway = guard.feed(content)
                    if self.runaway:
                        self.last_stop = loop_stop(self.runaway)
                        break
                    yield content
        limit = llama_runtime.output_limit(self.budget)
        report("llama.cpp · Sinh câu", {"Model": self.generator, "Lý do dừng": self.last_stop,
                                           "Trần token ra": "không giới hạn" if limit < 0 else limit,
                                           "Ngữ cảnh": self.budget.context,
                                           "Chờ token đầu (giây)": first, "Tổng (giây)": perf_counter()-started})
