"""
vector_store.py - Kho Vector & Bộ Tìm Kiếm Hybrid BM25 + Vector Qdrant cho QK7 AI_BOXCHAT
Đảm bảo 100% Pre-filtering: security_level_id <= max_security_level.
Đoạn văn bản lưu trong SQLite (chunk_store.py), vector lưu trong Qdrant.
Hỗ trợ embedding bge-m3 (1024-d) qua Ollama cục bộ, Qdrant collection qk7_documents_v2,
thuật toán kết hợp Reciprocal Rank Fusion (RRF k=60) và khử trùng lặp nội dung.
"""

import os
import sys
import re
import uuid
import time
import hashlib
from typing import List, Dict, Any, Optional, Set

# Đảm bảo in tiếng Việt trên console Windows không bị lỗi charmap
if sys.platform.startswith('win'):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

import requests

try:
    from qdrant_client import QdrantClient  # type: ignore
    from qdrant_client.models import Distance, VectorParams, PointStruct, Filter, FieldCondition, Range, MatchValue  # type: ignore
    HAS_QDRANT = True
except (ImportError, ModuleNotFoundError):
    HAS_QDRANT = False

from core.chunk_store import ChunkStore
from core.ollama_ngoai import ollama_ngoai


class HybridVectorStore:
    COLLECTION_NAME = "qk7_documents_v2"

    def __init__(
        self,
        storage_path: str = "./local_storage/qdrant_data",
        ollama_url: str = "http://127.0.0.1:11434",
        embed_model: str = "bge-m3"
    ):
        self.storage_path = os.path.abspath(storage_path)
        os.makedirs(self.storage_path, exist_ok=True)

        self.ollama_url = os.getenv("OLLAMA_BASE_URL", ollama_url).rstrip("/")
        if "localhost" in self.ollama_url:
            self.ollama_url = self.ollama_url.replace("localhost", "127.0.0.1")
        self.embed_model = os.getenv("OLLAMA_EMBED_MODEL", embed_model)
        
        self.embed_keep_alive = os.getenv("OLLAMA_EMBED_KEEP_ALIVE", os.getenv("OLLAMA_KEEP_ALIVE", "3m"))
        # Lúc trả lời câu hỏi: nhả model tìm ngay sau khi dùng, để không nằm trong RAM cùng model viết câu trả lời.
        # Máy đủ RAM thì đặt OLLAMA_QUERY_EMBED_KEEP_ALIVE=3m để khỏi nạp lại mỗi câu.
        query_keep = os.getenv("OLLAMA_QUERY_EMBED_KEEP_ALIVE", "0").strip()
        self.query_keep_alive = int(query_keep) if query_keep.lstrip("-").isdigit() else query_keep
        self.embed_num_ctx = int(os.getenv("OLLAMA_EMBED_NUM_CTX", "2048"))
        self.embed_num_gpu = int(os.getenv("OLLAMA_NUM_GPU", "99"))
        # Tuple timeout (connect_timeout=1.5s, read_timeout=30.0s)
        # Chờ kết nối 1,5 giây là đủ khi Ollama chạy cùng máy; qua đường hầm hoặc máy khác thì đặt OLLAMA_EMBED_CONNECT_TIMEOUT cao hơn
        self.embed_timeout = (float(os.getenv("OLLAMA_EMBED_CONNECT_TIMEOUT", "1.5")), float(os.getenv("OLLAMA_EMBED_TIMEOUT", "30.0")))
        # Sau một lần lỗi kết nối/quá hạn, bỏ qua embedding ngần này giây (mọi câu hỏi trong lúc đó chỉ tìm bằng từ khoá)
        self.embed_breaker_s = float(os.getenv("OLLAMA_EMBED_BREAKER_S", "30"))

        # Cơ chế Circuit Breaker cho kết nối Ollama Embed
        self.ollama_embed_available = True
        self.last_circuit_break_time = 0.0

        # Kho đoạn văn bản (tự chuyển từ metadata_chunks.json ở lần chạy đầu)
        self.chunks = ChunkStore(self.storage_path)

        self.last_search_mode = "bm25_only"
        self.qdrant_client = None
        if HAS_QDRANT:
            # Tệp .lock còn lại sau khi tắt là bình thường: Qdrant khoá thật bằng khoá của hệ điều hành trên tệp đó, khoá tự nhả khi
            # tiến trình chết. Không dò danh sách tiến trình: python.exe trong venv là tiến trình mẹ cũng mang tên "main.py",
            # dò kiểu đó thì boxchat tưởng chính nó là chương trình khác và chạy không có vectơ mà không ai hay.
            try:
                self.qdrant_client = QdrantClient(path=self.storage_path)
            except Exception as e:
                msg = str(e).lower()
                if "already accessed" in msg or "lock" in msg:
                    print("[VectorStore] CẢNH BÁO: một boxchat khác đang giữ kho vectơ. Bản này CHỈ tìm được theo từ khoá, "
                          "tài liệu nạp lúc này không có vectơ. Tắt bản kia rồi khởi động lại.", flush=True)
                else:
                    print(f"[VectorStore] CẢNH BÁO: không mở được kho vectơ, chỉ tìm theo từ khoá: {e}", flush=True)
                self.qdrant_client = None

            if self.qdrant_client:
                try:
                    collections = [c.name for c in self.qdrant_client.get_collections().collections]
                    if self.COLLECTION_NAME not in collections:
                        # Tạo collection mới qk7_documents_v2 với 1024 chiều (bge-m3)
                        self.qdrant_client.create_collection(
                            collection_name=self.COLLECTION_NAME,
                            vectors_config=VectorParams(size=1024, distance=Distance.COSINE)
                        )
                except Exception as ce:
                    print(f"[VectorStore] Qdrant collection check notice: {ce}")

    def clear_all(self):
        """
        Làm sạch kho vector và metadata chunks để sẵn sàng re-index từ đầu.
        """
        self.chunks.clear()
        if self.qdrant_client and HAS_QDRANT:
            try:
                collections = [c.name for c in self.qdrant_client.get_collections().collections]
                if self.COLLECTION_NAME in collections:
                    self.qdrant_client.delete_collection(self.COLLECTION_NAME)
                self.qdrant_client.create_collection(
                    collection_name=self.COLLECTION_NAME,
                    vectors_config=VectorParams(size=1024, distance=Distance.COSINE)
                )
                print(f"[VectorStore] Đã tạo mới collection Qdrant '{self.COLLECTION_NAME}' (1024-d).")
            except Exception as e:
                print(f"[VectorStore] clear_all notice: {e}")

    def _get_embeddings(self, texts: List[str], keep_alive: Any = None) -> Optional[List[List[float]]]:
        """
        Gọi API Ollama /api/embed để trích xuất vector bge-m3 (1024 chiều).
        Hỗ trợ fallback sang /api/embeddings nếu là phiên bản Ollama cũ.
        Timeout (connect=1.5s, read=30.0s). Kèm Circuit Breaker 30 giây khi mất kết nối TCP.
        Trả về None nếu không kết nối được để Graceful Degradation.
        """
        if not texts:
            return []
        if keep_alive is None:
            keep_alive = self.embed_keep_alive  # nạp tài liệu: giữ model giữa các mẻ

        # Circuit Breaker: nếu Ollama vừa mất kết nối, tạm ngừng gọi trong 30s
        import time
        now = time.time()
        if not self.ollama_embed_available:
            if now - self.last_circuit_break_time < self.embed_breaker_s:
                return None
            self.ollama_embed_available = True

        try:
            embed_options: Dict[str, Any] = {"num_ctx": self.embed_num_ctx}
            if self.embed_num_gpu >= 0:
                embed_options["num_gpu"] = self.embed_num_gpu

            # 1. Thử Ollama /api/embed (chuẩn từ v0.1.34+)
            payload = {
                "model": self.embed_model,
                "input": texts,
                "keep_alive": keep_alive,
                "options": embed_options,
            }
            for wait_s in (0.5, 1.5, None):  # 503: Ollama đang nạp model hoặc đầy hàng chờ, thử lại rất ngắn
                resp = requests.post(
                    f"{self.ollama_url}/api/embed",
                    json=payload,
                    timeout=self.embed_timeout
                )
                if resp.status_code != 503 or wait_s is None:
                    break
                time.sleep(wait_s)
            if resp.status_code == 200:
                self.ollama_embed_available = True
                data = resp.json()
                embeddings = data.get("embeddings")
                if embeddings and len(embeddings) == len(texts):
                    return embeddings

            # 2. Fallback sang /api/embeddings (chạy từng đoạn nếu /api/embed trả 404)
            if resp.status_code == 404:
                embeddings = []
                for t in texts:
                    old_payload = {
                        "model": self.embed_model,
                        "prompt": t,
                        "keep_alive": keep_alive,
                        "options": embed_options,
                    }
                    r_old = requests.post(
                        f"{self.ollama_url}/api/embeddings",
                        json=old_payload,
                        timeout=self.embed_timeout
                    )
                    if r_old.status_code == 200:
                        embeddings.append(r_old.json().get("embedding", []))
                    else:
                        return None
                if len(embeddings) == len(texts):
                    self.ollama_embed_available = True
                    return embeddings
            print(f"[VectorStore] Ollama không tạo được vectơ (mã {resp.status_code}): {resp.text[:160]}. Lượt này chỉ tìm từ khoá.", flush=True)
        except (requests.exceptions.ConnectionError, requests.exceptions.Timeout):
            # Kích hoạt Circuit Breaker trong 30s khi lỗi kết nối mạng
            self.ollama_embed_available = False
            self.last_circuit_break_time = time.time()
            print(f"[VectorStore] Embedding lỗi kết nối/quá hạn: tạm bỏ tìm vectơ {self.embed_breaker_s:.0f}s (chỉ từ khoá)", flush=True)
        except Exception as e:
            print(f"[VectorStore] Tạo vectơ lỗi: {type(e).__name__}: {e}", flush=True)
        return None

    def delete_file(self, file_id: str) -> int:
        """
        Xóa toàn bộ các chunk của một file_id khỏi Qdrant và metadata store.
        """
        if not file_id:
            return 0
        if self.qdrant_client and HAS_QDRANT:
            try:
                self.qdrant_client.delete(
                    collection_name=self.COLLECTION_NAME,
                    points_selector=Filter(
                        must=[FieldCondition(key="file_id", match=MatchValue(value=file_id))]
                    )
                )
            except Exception as e:
                print(f"[VectorStore] Qdrant delete notice cho file_id {file_id}: {e}")

        return self.chunks.delete_file(file_id)

    def delete_if_level_below(self, file_id: str, security_level_id: int) -> int:
        """
        Tài liệu được nâng cấp mật: gỡ ngay các chunk đang ghi cấp thấp hơn, trước khi bóc tách lại.
        Nếu bóc tách lỗi hoặc ra 0 chunk thì tài liệu vắng khỏi kho, không còn nằm ở cấp cũ.
        """
        return self.delete_file(file_id) if self.chunks.has_level_below(file_id, security_level_id) else 0

    @staticmethod
    def _embedding_input(chunk: Dict[str, Any]) -> str:
        """
        Chữ dùng để tính vector: tên văn bản + mục đang đứng + nội dung đoạn.
        Nhờ vậy đoạn nằm dưới "Điều 5" vẫn khớp với câu hỏi nhắc tới Điều 5 hay tên văn bản.
        Chỉ dùng để tính vector; chữ lưu và hiển thị vẫn là nguyên văn đoạn.
        """
        text = (chunk.get("text") or "").strip()
        head = []
        for key in ("title", "section_title"):
            val = " ".join(str(chunk.get(key) or "").split())[:150]
            if val and val not in head and val not in text[:200]:
                head.append(val)
        return ("\n".join(head) + "\n" + text) if head else text

    def add_chunks(self, chunks: List[Dict[str, Any]], pause_s: float = 0.0) -> int:
        """
        Nạp mảng chunks vào kho vector và metadata store.
        - pause_s > 0: nghỉ giữa các mẻ tạo vector để máy dùng chung không bị nghẽn khi nạp tài liệu dài.
        - Xóa toàn bộ các chunk cũ có cùng file_id trong kho SQLite và trong Qdrant qk7_documents_v2.
        - Gọi Ollama /api/embed theo batch để lấy vector 1024 chiều và upsert vào Qdrant kèm payload.
        - Nếu Ollama /api/embed không phản hồi, vẫn lưu vào SQLite (Graceful Degradation).
        """
        if not chunks:
            return 0

        incoming_file_ids = set(c["file_id"] for c in chunks if "file_id" in c)

        # 1. Xóa các chunk cũ cùng file_id trong Qdrant (qk7_documents_v2)
        if self.qdrant_client and incoming_file_ids:
            for fid in incoming_file_ids:
                try:
                    self.qdrant_client.delete(
                        collection_name=self.COLLECTION_NAME,
                        points_selector=Filter(
                            must=[FieldCondition(key="file_id", match=MatchValue(value=fid))]
                        )
                    )
                except Exception as e:
                    print(f"[VectorStore] Qdrant delete notice cho file_id {fid}: {e}")

        # 3. Chuẩn bị chunks chuẩn hóa
        normalized_chunks = []
        for chunk in chunks:
            chunk_copy = dict(chunk)
            chunk_copy["security_level_id"] = int(chunk_copy.get("security_level_id", 1))
            chunk_copy["page"] = int(chunk_copy.get("page", 1))
            chunk_copy["bbox"] = chunk_copy.get("bbox") or [0, 0, 0, 0]
            chunk_copy["section_title"] = chunk_copy.get("section_title", "")
            normalized_chunks.append(chunk_copy)

        # 4. Upsert vào Qdrant theo batch
        if self.qdrant_client:
            batch_size = 16
            gui_duoc = [c for c in normalized_chunks if self._duoc_nhung(c)]
            for i in range(0, len(gui_duoc), batch_size):
                batch = gui_duoc[i:i + batch_size]
                batch_texts = [self._embedding_input(b) for b in batch]
                embeddings = self._get_embeddings(batch_texts)

                if embeddings and len(embeddings) == len(batch):
                    points = [self._point(c_item, vec) for c_item, vec in zip(batch, embeddings)]
                    try:
                        self.qdrant_client.upsert(collection_name=self.COLLECTION_NAME, points=points)
                    except Exception as e:
                        print(f"[VectorStore] Qdrant upsert notice: {e}")
                if pause_s > 0 and i + batch_size < len(gui_duoc):
                    time.sleep(pause_s)

        # 5. Thay đoạn cũ bằng đoạn mới trong SQLite (tìm từ khoá vẫn chạy dù Ollama offline)
        self.chunks.replace(normalized_chunks)
        return len(normalized_chunks)

    @staticmethod
    def _point_id(chunk: Dict[str, Any]) -> str:
        """UUIDv5 xác định từ chunk_id để chống trùng lặp điểm."""
        return str(uuid.uuid5(uuid.NAMESPACE_DNS, str(chunk["chunk_id"])))

    def _duoc_nhung(self, chunk: Dict[str, Any]) -> bool:
        """Ollama ở ngoài mạng thì đoạn cấp 3 trở lên không gửi sang: chỉ tìm được bằng từ khoá."""
        return int(chunk.get("security_level_id", 1)) < 3 or not ollama_ngoai(self.ollama_url)

    def _point(self, chunk: Dict[str, Any], vector: List[float]) -> Any:
        return PointStruct(id=self._point_id(chunk), vector=vector, payload={
            "chunk_id": chunk["chunk_id"],
            "file_id": chunk["file_id"],
            "document_code": chunk.get("document_code", ""),
            "title": chunk.get("title", ""),
            "security_level_id": int(chunk.get("security_level_id", 1)),
            "page": int(chunk.get("page", 1)),
            "bbox": chunk.get("bbox", [0, 0, 0, 0]),
            "section_title": chunk.get("section_title", ""),
            "text": chunk.get("text", ""),
        })

    def count_vectors(self) -> Optional[int]:
        """Số vectơ đang có; None khi kho vectơ không mở được."""
        if not self.qdrant_client:
            return None
        return self.qdrant_client.count(self.COLLECTION_NAME).count

    def fill_missing_vectors(self, batch_size: int = 32, on_progress: Any = None) -> Dict[str, int]:
        """
        Đưa kho vectơ về khớp với kho đoạn: gỡ vectơ của đoạn không còn, tạo vectơ cho đoạn chưa có. Không đụng tới chữ của đoạn.
        Dừng giữa chừng thì chạy lại, phần đã làm được giữ nguyên. Ném lỗi khi không tạo được vectơ (Ollama tắt).
        """
        if not self.qdrant_client:
            raise RuntimeError("Kho vectơ không mở được (có boxchat khác đang chạy?)")
        have, offset = set(), None
        while True:
            points, offset = self.qdrant_client.scroll(self.COLLECTION_NAME, limit=1000, offset=offset, with_payload=False, with_vectors=False)
            have.update(str(p.id) for p in points)
            if offset is None:
                break
        chunks = [c for fid in self.list_file_ids() for c in self.get_document_chunks(fid, 5)]
        stale = list(have - {self._point_id(c) for c in chunks})
        if stale:
            self.qdrant_client.delete(self.COLLECTION_NAME, points_selector=stale)
        missing = [c for c in chunks if self._point_id(c) not in have and self._duoc_nhung(c)]
        for i in range(0, len(missing), batch_size):
            batch = missing[i:i + batch_size]
            vectors = self._get_embeddings([self._embedding_input(c) for c in batch])
            if not vectors or len(vectors) != len(batch):
                raise RuntimeError(f"Không tạo được vectơ (đã xong {i}/{len(missing)}), kiểm tra Ollama rồi chạy lại")
            self.qdrant_client.upsert(self.COLLECTION_NAME, points=[self._point(c, v) for c, v in zip(batch, vectors)])
            if on_progress:
                on_progress(i + len(batch), len(missing))
        return {"removed": len(stale), "added": len(missing), "total": self.count_vectors() or 0}

    def get_total_chunks(self) -> int:
        return self.chunks.count()

    def list_file_ids(self) -> List[str]:
        return self.chunks.file_ids()

    def get_document_chunks(self, file_id: str, max_security_level: int) -> List[Dict[str, Any]]:
        """
        Lấy toàn bộ chunks của 1 tài liệu có kiểm tra quyền truy cập.
        """
        return self.chunks.document_chunks(file_id, max_security_level)

    def search(
        self,
        query: str,
        max_security_level: int,
        file_id: Optional[str] = None,
        top_k: int = 5
    ) -> List[Dict[str, Any]]:
        """
        Tìm kiếm Hybrid (Vector Qdrant 1024-d + BM25 + RRF) với BẢO MẬT TUYỆT ĐỐI:
        1. Pre-filtering cả 2 nhánh: security_level_id <= max_security_level.
        2. Nhánh Vector: top 15 qua Qdrant với query_filter Range(lte=max_security_level).
        3. Nhánh BM25: top 15 từ chỉ mục FTS5, lọc cấp độ mật ngay trong câu SQL.
        4. Reciprocal Rank Fusion (RRF, k=60).
        5. Khử trùng lặp nội dung (Content Deduplication qua SHA-256 text đã normalize).
        """
        if not query or not query.strip():
            return []

        max_security_level = int(max_security_level)
        self.last_search_mode = "bm25_only"

        # --- NHÁNH 1: BM25 SEARCH (TOP 15) ---
        bm25_top15 = self.chunks.keyword_search(query, max_security_level, file_id=file_id, limit=15)

        # --- NHÁNH 2: QDRANT VECTOR SEARCH (TOP 15) ---
        vector_top15 = []
        if self.qdrant_client:
            try:
                query_vecs = self._get_embeddings([query.strip()], keep_alive=self.query_keep_alive)
                if query_vecs and len(query_vecs) == 1 and query_vecs[0]:
                    # Pre-filtering nghiêm ngặt tại tầng vector
                    must_conds = [
                        FieldCondition(
                            key="security_level_id",
                            range=Range(lte=max_security_level)
                        )
                    ]
                    if file_id:
                        must_conds.append(
                            FieldCondition(key="file_id", match=MatchValue(value=file_id))
                        )
                    q_filter = Filter(must=must_conds)

                    # Truy vấn điểm vector
                    if hasattr(self.qdrant_client, "query_points"):
                        res = self.qdrant_client.query_points(
                            collection_name=self.COLLECTION_NAME,
                            query=query_vecs[0],
                            query_filter=q_filter,
                            limit=15
                        )
                        pts = res.points if hasattr(res, "points") else res
                    elif hasattr(self.qdrant_client, "search"):
                        pts = self.qdrant_client.search(
                            collection_name=self.COLLECTION_NAME,
                            query_vector=query_vecs[0],
                            query_filter=q_filter,
                            limit=15
                        )
                    else:
                        pts = []

                    for pt in pts:
                        payload = dict(pt.payload or {})
                        # Đảm bảo phòng thủ chiều sâu (Defense-in-depth)
                        if int(payload.get("security_level_id", 1)) <= max_security_level:
                            payload["vector_score"] = float(pt.score) if hasattr(pt, "score") else 0.0
                            vector_top15.append(payload)

                    if vector_top15:
                        self.last_search_mode = "hybrid"
            except Exception as e:  # tìm vectơ lỗi thì vẫn còn kết quả từ khoá (bm25_only)
                print(f"[VectorStore] Tìm vectơ lỗi, chỉ dùng từ khoá: {type(e).__name__}: {e}", flush=True)

        # --- RRF FUSION (k=60) ---
        rrf_k = 60
        scores: Dict[str, float] = {}
        chunk_map: Dict[str, Dict[str, Any]] = {}

        # Chấm điểm từ BM25
        for rank_idx, item in enumerate(bm25_top15):
            cid = str(item.get("chunk_id", f"{item.get('file_id')}_{rank_idx}"))
            rrf_score = 1.0 / (rrf_k + rank_idx + 1)
            scores[cid] = scores.get(cid, 0.0) + rrf_score
            if cid not in chunk_map:
                chunk_map[cid] = dict(item)

        # Chấm điểm từ Vector
        for rank_idx, item in enumerate(vector_top15):
            cid = str(item.get("chunk_id", f"{item.get('file_id')}_{rank_idx}"))
            rrf_score = 1.0 / (rrf_k + rank_idx + 1)
            scores[cid] = scores.get(cid, 0.0) + rrf_score
            if cid not in chunk_map:
                chunk_map[cid] = dict(item)

        if not scores:
            return []

        # Sắp xếp theo điểm RRF giảm dần
        sorted_chunk_ids = sorted(scores.keys(), key=lambda cid: scores[cid], reverse=True)

        # --- KHỬ TRÙNG LẶP NỘI DUNG (Content Deduplication) ---
        # Nếu 2 chunk từ 2 file copy khác nhau có nội dung chuẩn hóa giống hệt nhau (trùng SHA-256),
        # chỉ giữ lại 1 chunk có điểm cao nhất
        seen_content_hashes: Set[str] = set()
        final_results = []

        for cid in sorted_chunk_ids:
            chunk_data = chunk_map[cid]
            # Defense-in-depth: Lọc cấp mật lần 3
            if int(chunk_data.get("security_level_id", 1)) > max_security_level:
                continue

            text = chunk_data.get("text", "")
            norm_text = re.sub(r'\s+', ' ', text.strip().lower())
            content_hash = hashlib.sha256(norm_text.encode('utf-8')).hexdigest()

            if content_hash in seen_content_hashes:
                continue

            seen_content_hashes.add(content_hash)
            chunk_out = dict(chunk_data)
            chunk_out["score"] = round(scores[cid], 5)
            chunk_out["rrf_score"] = round(scores[cid], 5)
            final_results.append(chunk_out)

            if len(final_results) >= top_k:
                break

        # Defense-in-depth: Đảm bảo 100% không có chunk nào vượt max_security_level lọt qua
        safe_results = [
            c for c in final_results
            if int(c.get("security_level_id", 1)) <= max_security_level
        ]
        return safe_results
