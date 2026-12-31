"""
main.py - Entry point cho boxchat Microservice (FastAPI - Port :8001)
Hệ Thống Trợ Lý AI Tác Chiến & Văn Thư (Bộ Tư Lệnh Quân Khu 7 - QK7 DataHub)
"""

import os
import sys

# Đảm bảo in tiếng Việt trên console Windows không bị lỗi charmap
if sys.platform.startswith('win'):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

import asyncio
import time
import secrets
import threading
import traceback
from typing import List, Dict, Any, Optional
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from dotenv import load_dotenv

# Load root .env (single source of truth)
_ROOT_ENV = os.path.join(os.path.dirname(__file__), "..", ".env")
load_dotenv(_ROOT_ENV, override=False)

# Optional: boxchat/.env (nếu có, override)
_LOCAL_ENV = os.path.join(os.path.dirname(__file__), ".env")
if os.path.exists(_LOCAL_ENV):
    load_dotenv(_LOCAL_ENV, override=True)

# Import core modules
from core.pdf_processor import PDFProcessor
from core.vector_store import HybridVectorStore
from core.agent_tutor import AgentTutor, LLM_OVERRIDE
from core import hardware
from core.study_book_gen import StudyBookGenerator
from core.media_timeline import MediaTimelineManager
from core.metrics import (
    REQUEST_TOTAL,
    REQUEST_DURATION,
    LLM_FALLBACK_TOTAL,
    LLM_SYNTHESIS_MODE,
    ANSWER_LENGTH,
    CITATIONS_EMITTED,
    CITATIONS_FABRICATED,
    CITATIONS_VALID,
    BIOMETRIC_BLOCKS,
    CLEARANCE_LEAKS,
    ADVERSARIAL_REFUSALS,
    update_system_gauges,
    metrics_response
)

UPLOADS_DIR = os.getenv("BACKEND_UPLOADS_DIR", "../backend/uploads")
STORAGE_PATH = os.getenv("QDRANT_STORAGE_PATH", "./local_storage/qdrant_data")

pdf_processor = PDFProcessor(uploads_dir=UPLOADS_DIR)
vector_store = HybridVectorStore(storage_path=STORAGE_PATH)
agent_tutor = AgentTutor()
study_book_gen = StudyBookGenerator(pdf_processor=pdf_processor)
def _mau(text, code):
    """Tô màu thông báo ở cửa sổ dòng lệnh (NO_COLOR hoặc chuyển ra tệp thì giữ nguyên)."""
    if os.name == "nt":
        os.system("")  # bật xử lý mã màu ANSI trong cửa sổ cmd của Windows 10
    return f"\x1b[{code}m{text}\x1b[0m" if sys.stdout.isatty() and not os.environ.get("NO_COLOR") else text


media_timeline_mgr = MediaTimelineManager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Không tự quét thư mục uploads: chỉ CSDL biết cấp mật của từng tệp, tài liệu chỉ vào kho qua backend
    total = vector_store.get_total_chunks()
    print(_mau(f"[boxchat] Khởi động microservice. Tổng số chunks hiện có: {total}", "92"))
    if total == 0:
        print(_mau("[boxchat] Kho vector đang trống. Gọi POST /api/ai/sync-all trên backend để nạp tài liệu theo CSDL.", "93"))

    # Warm-up mô hình LLM Ollama ở luồng nền: model lớn nạp hơn một phút, không để dịch vụ chờ (bộ giám sát tưởng là chết)
    threading.Thread(target=agent_tutor.warm_up, name="warm-up", daemon=True).start()

    yield
    print(_mau("[boxchat] Dừng microservice.", "90"))


def _log_internal_error(where: str, exc: BaseException) -> str:
    """Ghi chi tiết lỗi vào nhật ký máy chủ, trả mã sự cố để báo cho người dùng (không lộ nội dung lỗi ra ngoài)."""
    error_id = "ERR-" + secrets.token_hex(4).upper()
    print(_mau(f"[LỖI {error_id}] {where}: {type(exc).__name__}: {exc}", "1;91"))
    traceback.print_exc()
    return error_id


app = FastAPI(
    title="QK7 boxchat Microservice",
    description="Trợ Lý AI Tác Chiến & Văn Thư Quân Khu 7 (Citation-Grounded Agentic RAG)",
    version="1.0.0",
    lifespan=lifespan
)

# CORS Middleware [FIX CWE-942: Chi chap nhan internal gateway va local origins]
allowed_origins_boxchat = [
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
]
server_ip = os.getenv("SERVER_IP")
if server_ip:
    allowed_origins_boxchat.extend([
        f"http://{server_ip}:8000",
        f"http://{server_ip}:5173",
        f"https://{server_ip}:8000",
        f"https://{server_ip}",
    ])
server_domain = os.getenv("SERVER_DOMAIN")
if server_domain:
    allowed_origins_boxchat.extend([
        f"https://{server_domain}",
        f"https://{server_domain}:8000",
        f"http://{server_domain}",
        f"http://{server_domain}:8000",
    ])

env_cors = os.getenv("CORS_ALLOWED_ORIGINS", "")
if env_cors:
    allowed_origins_boxchat.extend([o.strip() for o in env_cors.split(",") if o.strip()])

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(set(allowed_origins_boxchat)),
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


# Khoá nội bộ (tuỳ chọn): đặt AI_INTERNAL_KEY ở cả backend và boxchat thì mọi lời gọi
# phải kèm header X-Internal-Key. Chỉ /ai/health và /api/ai/health để mở cho giám sát.
_INTERNAL_KEY = os.getenv("AI_INTERNAL_KEY", "")
_OPEN_PATHS = {"/ai/health", "/api/ai/health"}


@app.middleware("http")
async def _internal_key_guard(request, call_next):
    if _INTERNAL_KEY and request.method != "OPTIONS" and request.url.path not in _OPEN_PATHS:
        import secrets
        got = request.headers.get("x-internal-key", "")
        if not secrets.compare_digest(got.encode("utf-8"), _INTERNAL_KEY.encode("utf-8")):
            from fastapi.responses import JSONResponse
            return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    return await call_next(request)


class LLMOptions(BaseModel):
    """Giới hạn cứng để một yêu cầu không làm cạn bộ nhớ máy chạy AI."""
    model: Optional[str] = Field(None, max_length=100)
    num_ctx: Optional[int] = Field(None, ge=2048, le=32768)
    top_k: Optional[int] = Field(None, ge=3, le=15)
    temperature: Optional[float] = Field(None, ge=0, le=1)
    num_predict: Optional[int] = Field(None, ge=200, le=2000)
    timeout_s: Optional[float] = Field(None, ge=30, le=600)


class ChatRequest(BaseModel):
    query: str = Field(..., description="Nội dung câu hỏi của quân nhân")
    user_id: Optional[str] = Field("USR-GUEST", description="Mã quân nhân")
    user_name: Optional[str] = Field(None, description="Họ và tên quân nhân")
    user_position: Optional[str] = Field(None, description="Chức vụ quân nhân")
    user_rank: Optional[str] = Field(None, description="Cấp bậc quân nhân")
    user_clearance: int = Field(1, description="Cấp độ bảo mật (1-5)", ge=1, le=5)
    file_id: Optional[str] = Field(None, description="Mã tệp cụ thể nếu đang mở tài liệu")
    history: Optional[List[Dict[str, Any]]] = Field(default_factory=list, description="Lịch sử trao đổi đa lượt")
    biometric_verified: Optional[bool] = Field(False, description="Cờ xác nhận đã quét vân tay ZK9500 hợp lệ")
    llm: Optional["LLMOptions"] = Field(None, description="Thông số model từ màn hình Cài đặt AI")


class IngestRequest(BaseModel):
    file_id: str
    document_code: str
    title: str
    stored_path: str
    security_level_id: int = Field(1, ge=1, le=5)


class PageText(BaseModel):
    page: int = Field(..., ge=1)
    text: str = ""


class IngestPagesRequest(BaseModel):
    """Chữ đã quét đủ 100% và lưu ở SQL Server; kho AI chỉ là chỉ mục dựng lại được từ đó."""
    file_id: str
    document_code: str
    title: str
    security_level_id: int = Field(1, ge=1, le=5)
    pages: List[PageText]


class SyncAllItem(BaseModel):
    file_id: str
    document_code: Optional[str] = ""
    title: str
    stored_path: str
    security_level_id: int = 1


class SyncAllRequest(BaseModel):
    documents: List[SyncAllItem]
    # False: danh sách chỉ là một phần kho (phần còn lại nạp qua /ai/ingest-pages), không được xóa mục ngoài danh sách
    prune: bool = True


# ─── Endpoints ───

HEALTH_WAIT_S = 0.5  # chờ số liệu mới tối đa ngần này rồi trả số liệu lần trước
_health_state: Dict[str, Any] = {"total": 0, "vectors": None, "ollama_ok": False, "models": [], "at": None}
_health_task: Optional[asyncio.Task] = None


def _read_health() -> None:
    ollama_ok = agent_tutor.check_ollama_health()
    _health_state.update(
        total=vector_store.get_total_chunks(),
        vectors=vector_store.count_vectors(),
        ollama_ok=ollama_ok,
        models=agent_tutor.get_loaded_models() if ollama_ok else [],
        at=time.monotonic(),
    )


@app.get("/ai/health")
@app.get("/api/ai/health")
async def health_check():
    """
    Boxchat còn sống hay không: phải trả lời ngay cả khi Ollama hoặc kho đoạn đang bận, vì backend dựa vào đây để quyết định
    có gọi AI. Số liệu Ollama và số đoạn được đọc lại ở nền; health_age_s là tuổi của số liệu (null: chưa đọc lần nào).
    """
    global _health_task
    if _health_task is None or _health_task.done():
        _health_task = asyncio.create_task(asyncio.to_thread(_read_health))
    done, _ = await asyncio.wait({_health_task}, timeout=HEALTH_WAIT_S)
    if done and _health_task.exception():
        print(f"[boxchat] Đọc số liệu sức khoẻ lỗi: {_health_task.exception()}", flush=True)
    total_chunks, ollama_ok, loaded_models = _health_state["total"], _health_state["ollama_ok"], _health_state["models"]
    age = None if _health_state["at"] is None else round(time.monotonic() - _health_state["at"], 1)
    return {
        "status": "online",
        "service": "boxchat",
        "port": 8001,
        "total_chunks_indexed": total_chunks,
        "vectors_indexed": _health_state["vectors"],  # null: kho vectơ không mở được; ít hơn số đoạn: chạy bu_vecto.py
        "ollama_connected": ollama_ok,
        "ollama_model": agent_tutor.model_name,
        "ollama_embed_model": vector_store.embed_model,
        "ollama_keep_alive": agent_tutor.keep_alive,
        "ollama_num_ctx": agent_tutor.num_ctx,
        "ollama_loaded_models": loaded_models,
        "health_age_s": age,
        "security_enforcement": "Strict Pre-filtering (1-5)"
    }


@app.get("/metrics")
async def prometheus_metrics():
    """
    Prometheus metrics endpoint (không chạy warm_up đồng bộ).
    """
    await run_in_threadpool(update_system_gauges, vector_store, agent_tutor)
    return metrics_response()


@app.post("/ai/ingest")
async def ingest_document(req: IngestRequest):
    """
    Bóc tách và nạp tài liệu PDF vào kho Vector Store ngay khi văn thư upload.
    Hỗ trợ gọi OCR bất đồng bộ trong threadpool cho tệp PDF thuần scan.
    """
    try:
        vector_store.delete_if_level_below(req.file_id, req.security_level_id)
        chunks = await run_in_threadpool(
            pdf_processor.extract_chunks,
            file_id=req.file_id,
            document_code=req.document_code,
            title=req.title,
            stored_path=req.stored_path,
            security_level_id=req.security_level_id
        )
        added_count = await run_in_threadpool(vector_store.add_chunks, chunks)
        return {
            "success": True,
            "file_id": req.file_id,
            "document_code": req.document_code,
            "chunks_created": len(chunks),
            "chunks_stored": added_count
        }
    except FileNotFoundError as fnf:
        error_id = _log_internal_error("ingest: không thấy tệp", fnf)
        raise HTTPException(status_code=404, detail=f"Không tìm thấy tệp của tài liệu (mã sự cố {error_id})")
    except Exception as e:
        error_id = _log_internal_error("ingest: bóc tách tài liệu", e)
        raise HTTPException(status_code=500, detail=f"Lỗi bóc tách tài liệu (mã sự cố {error_id})")


@app.post("/ai/ingest-pages")
async def ingest_pages(req: IngestPagesRequest):
    """
    Nạp chữ từng trang đã quét đủ (lấy từ SQL Server) vào kho Vector. Một lần gọi gồm mọi trang của tài liệu:
    chunk cũ của tài liệu bị thay hết. Lỗi thì trả mã lỗi để backend thử lại.
    """
    try:
        vector_store.delete_if_level_below(req.file_id, req.security_level_id)
        chunks = await run_in_threadpool(
            pdf_processor.chunks_from_pages,
            file_id=req.file_id,
            document_code=req.document_code or req.file_id,
            title=req.title,
            security_level_id=req.security_level_id,
            pages=[p.model_dump() for p in req.pages],
        )
        if chunks:
            # Tài liệu dài nạp theo mẻ có nghỉ, tránh chiếm hết CPU của máy dùng chung (INGEST_PAUSE_S, 0 = không nghỉ)
            pause = float(os.getenv("INGEST_PAUSE_S", "1.0") or 0)
            stored = await run_in_threadpool(vector_store.add_chunks, chunks, pause)
        else:
            # Tài liệu không có chữ: gỡ chunk cũ để không còn nội dung sai trong kho
            vector_store.delete_file(req.file_id)
            stored = 0
        return {
            "success": True,
            "file_id": req.file_id,
            "pages_received": len(req.pages),
            "chunks_created": len(chunks),
            "chunks_stored": stored,
        }
    except Exception as e:
        error_id = _log_internal_error("ingest-pages: nạp chữ đã quét", e)
        raise HTTPException(status_code=500, detail=f"Lỗi nạp chữ đã quét (mã sự cố {error_id})")


@app.post("/ai/sync-all")
async def sync_all_documents(req: SyncAllRequest):
    """
    Đồng bộ hàng loạt tài liệu từ backend sang vector store.
    Tự động dọn dẹp các tài liệu cũ đã bị xóa khỏi CSDL SQL Server.
    """
    success_count = 0
    failed_items = []
    total_new_chunks = 0

    # Danh sách rỗng (thường do lỗi truy vấn phía backend) thì không dọn, kẻo xóa sạch kho
    if req.prune and req.documents:
        active_file_ids = set(doc.file_id for doc in req.documents)
        stale_file_ids = set(fid for fid in vector_store.list_file_ids() if fid not in active_file_ids)
        for stale_id in stale_file_ids:
            vector_store.delete_file(stale_id)

    # Gỡ hết mục đang ghi cấp thấp trước, vì bóc tách cả kho kéo dài nhiều phút
    for doc in req.documents:
        vector_store.delete_if_level_below(doc.file_id, doc.security_level_id)

    for doc in req.documents:
        try:
            chunks = await run_in_threadpool(
                pdf_processor.extract_chunks,
                file_id=doc.file_id,
                document_code=doc.document_code or doc.file_id,
                title=doc.title,
                stored_path=doc.stored_path,
                security_level_id=doc.security_level_id
            )
            if chunks:
                added = await run_in_threadpool(vector_store.add_chunks, chunks)
                total_new_chunks += added
                success_count += 1
        except Exception as e:
            error_id = _log_internal_error(f"sync-all: {doc.file_id}", e)
            failed_items.append({"file_id": doc.file_id, "error": f"Không nạp được (mã sự cố {error_id})"})

    return {
        "success": True,
        "processed_documents": len(req.documents),
        "synced_count": success_count,
        "total_chunks_added": total_new_chunks,
        "failed_items": failed_items
    }


@app.get("/ai/documents")
async def list_documents():
    """Mã các tài liệu đang có trong kho, để backend đối chiếu với CSDL và gỡ tài liệu đã xoá (ai-don-kho.js)."""
    return {"file_ids": await run_in_threadpool(vector_store.list_file_ids)}


@app.delete("/ai/documents/{file_id}")
async def delete_document_chunks(file_id: str):
    """
    Xóa toàn bộ chunks của tài liệu khỏi kho vector khi văn thư xóa tài liệu trong CSDL.
    """
    removed = vector_store.delete_file(file_id)
    return {"success": True, "file_id": file_id, "chunks_removed": removed}


@app.get("/ai/hardware")
async def ai_hardware():
    """Cấu hình máy chạy AI (chỉ đọc) cho màn hình Cài đặt AI."""
    return await run_in_threadpool(hardware.detect, agent_tutor.ollama_url)


@app.post("/ai/chat")
async def chat_with_tutor(req: ChatRequest):
    """
    Tra cứu thông minh và hội thoại với Trợ lý Tác chiến:
    Pre-filtering cứng: security_level_id <= user_clearance
    Trích dẫn số trang [p.X] và suy luận <mem>, <think>, <tool_call>.
    Bảo vệ Sinh trắc học Vân tay ZK9500 cho văn kiện Cấp 3-5.
    """
    start_time = time.perf_counter()
    status_code = "success"
    retrieval_mode = "unknown"
    try:
        if not req.query or not req.query.strip():
            raise HTTPException(status_code=400, detail="Thiếu nội dung câu hỏi")

        # Tối ưu truy vấn đa lượt (Query Rewriting với ngữ cảnh history)
        # Các hàm dưới gọi Ollama/Qdrant bằng requests (chặn, có thể hàng chục giây): chạy trong luồng riêng,
        # nếu không vòng lặp sự kiện bị khoá, /ai/health và mọi người dùng khác đều phải chờ (backend tưởng boxchat chết)
        rewritten_query = await run_in_threadpool(agent_tutor._rewrite_query_with_history, req.query, req.history or [])

        # 1. Tìm kiếm chunks phù hợp với cấp quyền của quân nhân
        retrieved_chunks = await run_in_threadpool(
            vector_store.search,
            query=rewritten_query,
            max_security_level=req.user_clearance,
            file_id=req.file_id,
            top_k=(req.llm and req.llm.top_k) or 5
        )

        # Detect clearance leak (should never happen)
        leaks = [c for c in retrieved_chunks if int(c.get("security_level_id", 1)) > req.user_clearance]
        if leaks:
            CLEARANCE_LEAKS.inc(len(leaks))
            status_code = "critical_leak"
            # CẮT BỎ TOÀN BỘ CHUNKS RÒ RỈ NGAY LẬP TỨC!
            retrieved_chunks = [c for c in retrieved_chunks if int(c.get("security_level_id", 1)) <= req.user_clearance]

        # 2. Sinh câu trả lời Grounded RAG qua AgentTutor (có áp Biometric Guard)
        LLM_OVERRIDE.set(req.llm.model_dump(exclude_none=True) if req.llm else {})
        result = await run_in_threadpool(
            agent_tutor.answer_query,
            query=req.query,
            user_id=req.user_id or "USR-GUEST",
            user_name=req.user_name,
            user_position=req.user_position,
            user_rank=req.user_rank,
            user_clearance=req.user_clearance,
            retrieved_chunks=retrieved_chunks,
            file_id=req.file_id,
            history=req.history,
            biometric_verified=bool(req.biometric_verified),
            all_chunks=vector_store.chunks
        )

        # Track metrics
        retrieval_mode = result.get("retrieval_mode", "unknown")
        synthesis_mode = result.get("synthesis_mode", "extractive")
        LLM_SYNTHESIS_MODE.labels(mode=synthesis_mode).inc()

        fallback_reason = getattr(agent_tutor, "_last_fallback_reason", None)
        if synthesis_mode == "extractive" and fallback_reason:
            LLM_FALLBACK_TOTAL.labels(reason=fallback_reason).inc()

        answer_len = len(result.get("answer", ""))
        ANSWER_LENGTH.observe(answer_len)

        if result.get("requires_biometric"):
            BIOMETRIC_BLOCKS.inc()

        # Track citations (emitted + verified inline citations)
        citations = result.get("citations", [])
        CITATIONS_EMITTED.inc(len(citations))

        cit_stats = getattr(agent_tutor, "_last_citation_stats", None) or {}
        if cit_stats.get("valid", 0) > 0:
            CITATIONS_VALID.inc(cit_stats["valid"])
        if cit_stats.get("fabricated", 0) > 0:
            CITATIONS_FABRICATED.inc(cit_stats["fabricated"])

        # Track adversarial refusal (heuristic)
        if any(kw in result.get("answer", "").lower() for kw in ["không có", "không thể", "từ chối", "không đủ cấp"]):
            if not citations or all(c.get("requires_biometric") for c in citations):
                ADVERSARIAL_REFUSALS.inc()

        return result
    except HTTPException:
        status_code = "http_error"
        raise
    except Exception as e:
        status_code = "internal_error"
        raise
    finally:
        duration = time.perf_counter() - start_time
        REQUEST_DURATION.labels(endpoint="/ai/chat").observe(duration)
        REQUEST_TOTAL.labels(
            endpoint="/ai/chat",
            status=status_code,
            retrieval_mode=retrieval_mode
        ).inc()


@app.api_route("/ai/study-book/{file_id}", methods=["GET", "POST"])
async def get_study_book(file_id: str, request: Request):
    """
    Biên dịch văn kiện thành dữ liệu 3 tab "Cuốn sách riêng"
    (01 Tài liệu, 02 Sơ đồ, 03 Kiểm tra)
    Có kiểm tra quyền bảo mật.
    """
    # Lấy clearance từ query params hoặc header hoặc body
    clearance_str = request.headers.get("x-clearance") or request.query_params.get("clearance") or "1"
    try:
        user_clearance = int(clearance_str)
    except ValueError:
        user_clearance = 1

    # Lấy các chunks của file_id
    doc_chunks = vector_store.get_document_chunks(file_id, max_security_level=user_clearance)

    if not doc_chunks:
        # Nếu chưa có trong cache, thử tìm file tương ứng trong uploads
        # để index nhanh nếu có metadata
        all_chunks_for_file = vector_store.get_document_chunks(file_id, max_security_level=5)
        if all_chunks_for_file:
            # Có trong hệ thống nhưng cấp quyền không đủ!
            raise HTTPException(
                status_code=403,
                detail=f"Cán bộ không đủ cấp độ bảo mật để tạo cuốn sách học tập cho tài liệu này."
            )

        # Tạo fallback study book mẫu từ file_id
        doc_chunks = [{
            "file_id": file_id,
            "document_code": file_id,
            "title": f"Văn kiện tác chiến {file_id}",
            "security_level_id": 1,
            "page": 1,
            "text": "Nội dung văn kiện tác chiến và văn thư quản lý của Bộ Tư Lệnh Quân Khu 7."
        }]

    first_chunk = doc_chunks[0]
    doc_code = first_chunk.get("document_code", file_id)
    doc_title = first_chunk.get("title", f"Văn kiện {doc_code}")

    study_book_data = study_book_gen.generate(
        file_id=file_id,
        document_code=doc_code,
        title=doc_title,
        chunks=doc_chunks
    )

    return study_book_data


@app.get("/ai/media/search")
async def search_media_timeline(q: str):
    """
    Tra cứu mốc thời gian cuộc họp / video tác chiến.
    """
    return media_timeline_mgr.search_by_keyword(q)


if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8001))
    # Chỉ nghe trong máy: dịch vụ này tin cấp mật và cờ vân tay do bên gọi gửi, nên chỉ backend được gọi tới.
    host = os.getenv("HOST", "127.0.0.1")
    if host not in ("127.0.0.1", "localhost", "::1") and not _INTERNAL_KEY:
        raise SystemExit("Dừng: HOST mở ra ngoài máy mà chưa đặt AI_INTERNAL_KEY. Đặt khoá ở cả backend và boxchat.")
    uvicorn.run(app, host=host, port=port, reload=False)
