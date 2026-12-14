"""Regress long-PDF summaries and the shared search index. / Kiểm thử hồi quy tóm tắt PDF dài và chỉ mục tìm kiếm dùng chung."""
import hashlib
from types import SimpleNamespace

import fitz
import pytest
import app
from web.server.qa import answer_policy as policy
from web.server.qa import qa_fast
from web.server.qa import web_qa

from web.server.documents import phase2_processing
from web.server.retrieval import rag_core
import settings as cfg
from web.server.documents.pdf_summary import _count_tokens, _page_texts, _qwen_tokenizer, summarize_chunks
from web.server.retrieval.rag_core import RAGEngine, split_chunks


class FakeOllama:
    def __init__(self):
        self.calls = []

    def embed(self, **kwargs):
        self.calls.append(("embed", kwargs))
        return SimpleNamespace(embeddings=[[1.0, 0.5] for _ in kwargs["input"]],
                               total_duration=4000000, load_duration=1000000, prompt_eval_count=8)

    def chat(self, **kwargs):
        self.calls.append(("chat", kwargs))

        def reply(text):
            return SimpleNamespace(message=SimpleNamespace(content=text), done_reason="stop",
                                   prompt_eval_count=40)
        if kwargs["stream"]:
            final = reply("")
            final.done = True
            final.total_duration = 12_000_000_000
            final.load_duration = 1_000_000_000
            final.prompt_eval_duration = 2_000_000_000
            final.eval_duration = 8_000_000_000
            final.eval_count = 80
            return iter([reply("Hạn nộp "), reply("là 15/10 [1]."), final])
        return reply("Ghi chú về thời hạn [tr. 1].")


@pytest.fixture
def offline_engine(tmp_path, monkeypatch):
    monkeypatch.setattr(cfg, "DIAGNOSTICS_DIR", tmp_path / "dianostics")
    monkeypatch.setattr(cfg, "CHROMA_DIR", tmp_path / "chroma")
    for field in ("PDF_DIR", "MANIFEST_DIR", "RERANKER_DIR"):
        path = tmp_path / field
        path.mkdir()
        monkeypatch.setattr(cfg, field, path)
    fake = FakeOllama()
    monkeypatch.setattr(rag_core.ollama, "Client", lambda **options: fake)
    return RAGEngine(), fake


def insert(engine, doc_id, page_texts):
    documents = list(page_texts.values())
    engine.collection.upsert(
        ids=[f"{doc_id}_{page}_0" for page in page_texts], documents=documents,
        embeddings=[[1.0, 0.5]] * len(documents),
        metadatas=[{"doc_id": doc_id, "pdf_file": f"{doc_id}.pdf",
                    "filename": f"{doc_id}.pdf", "page": page,
                    "chunk_index": 0, "source": "native_pdf"} for page in page_texts],
    )


def test_search_reuses_bm25_and_rebuilds_after_reindex(offline_engine, monkeypatch):
    engine, fake = offline_engine
    pdf = b"%PDF- same bytes"
    extraction = [{"page": 1, "text": "Nộp theo số hiệu BANHANH2026.", "source": "native_pdf"}]
    monkeypatch.setattr(phase2_processing, "extract_pdf_enhanced",
                        lambda *args, **kwargs: (extraction, [], {"tables": [], "pictures": []}))
    for i in range(5):
        insert(engine, str(i), {1: f"Tài liệu đối chiếu số {i}"})
    engine.index_pdf("old.pdf", pdf)
    original_get = engine.collection.get
    gets = []

    def record(*args, **kwargs):
        gets.append(kwargs)
        return original_get(*args, **kwargs)
    monkeypatch.setattr(engine.collection, "get", record)
    assert engine.documents()[-1]["filename"] == "old.pdf"
    engine.documents()
    assert len(gets) == 1 and gets[0]["include"] == ["metadatas"]
    first = engine.search("BANHANH2026")
    assert "BANHANH2026" in first[0]["text"]
    index = engine._keyword_index
    gets.clear()
    assert first == engine.search("BANHANH2026")
    assert engine._keyword_index is index
    assert len(gets) == 1 and "ids" in gets[0]

    extraction[0]["text"] = "Nộp theo số hiệu BANHANH2027."
    assert engine.index_pdf("new.pdf", pdf, force_reindex=True)["status"] == "added"
    assert engine.documents()[-1]["filename"] == "new.pdf"
    assert "BANHANH2027" in engine.search("BANHANH2027")[0]["text"]
    assert engine._keyword_index is not index
    assert "".join(engine.stream_answer("Khi nào?", first)) == policy.address_user("Hạn nộp là 15/10 [1].")
    assert all(call["options"]["num_gpu"] == 0 for kind, call in fake.calls if kind == "embed")
    assert fake.calls[-1][1]["keep_alive"] == cfg.LLM_KEEP_ALIVE
    assert "num_gpu" not in fake.calls[-1][1]["options"]


def test_summary_uses_one_call_for_selected_short_range(offline_engine):
    engine, fake = offline_engine
    insert(engine, "legacy", {n: f"Nội dung trang {n}." for n in range(1, 241) if n != 206})
    insert(engine, "other", {205: "OTHER DOC"})
    result = engine.summarize_range("legacy", 205, 207)
    assert result.pages == (205, 207)
    assert result.model_calls == 1
    prompt = fake.calls[0][1]["messages"][-1]["content"]
    assert "[tr. 205]" in prompt and "[tr. 207]" in prompt
    assert "[tr. 204]" not in prompt and "OTHER DOC" not in prompt


def test_long_summary_covers_all_240_pages_with_fewer_calls():
    assert _qwen_tokenizer() is not None
    rows = []
    for page in range(1, 241):
        content = "\n".join(
            f"Trang {page}, mục {part}. Kiểm tra tiến độ thực hiện kế hoạch và đối chiếu hồ sơ. "
            f"Số hiệu tài liệu {page * 48 + part}, thời hạn báo cáo vào ngày 15/10. "
            "Xác nhận đơn vị chủ trì và ghi nhận nội dung cần bổ sung."
            for part in range(9)
        )
        rows.extend({"text": text, "metadata": {"page": page, "chunk_index": i}}
                    for i, text in enumerate(split_chunks(content)))
    assert list(_page_texts(rows))[-1][1] == content
    received = []

    def complete(system, text, limit):
        received.append((system, text))
        assert _count_tokens(system + text) + limit < cfg.LLM_CTX
        return "Ghi chú: thời hạn 15/10 và hồ sơ đối chiếu."
    result = summarize_chunks(rows, complete)
    previous_batches = (len(rows) + 2) // 3
    previous_total = previous_batches + 1
    while previous_batches > 6:
        previous_batches = (previous_batches + 4) // 5
        previous_total += previous_batches
    assert result.pages == tuple(range(1, 241))
    assert result.model_calls < previous_total
    assert "[tr. 1]" in received[0][1]
    assert any("[tr. 240]" in text for _, text in received)


def test_direct_context_guard_retries_via_notes():
    row = {"text": "Văn bản ngắn.", "metadata": {"page": 1, "chunk_index": 0}}
    outputs = iter(["", "Ghi chú.", "Tóm tắt."])
    result = summarize_chunks([row], lambda *args: next(outputs))
    assert result.text == "Tóm tắt."
    assert result.model_calls == 3


def test_browser_backend_performs_pdf_work_on_demand(offline_engine, monkeypatch):
    engine, _ = offline_engine
    doc_id = hashlib.sha256(b"large synthetic PDF").hexdigest()
    pdf_path = cfg.PDF_DIR / f"{doc_id}.pdf"
    with fitz.open() as pdf:
        for _ in range(120):
            pdf.new_page()
        pdf.save(pdf_path)
    insert(engine, doc_id, {1: "Hạn nộp báo cáo là ngày 15/10.", 120: "Phụ lục tiến độ."})
    previews = []
    original_preview = RAGEngine.preview_png

    def preview(*args, **kwargs):
        previews.append(args)
        return original_preview(*args, **kwargs)
    monkeypatch.setattr(RAGEngine, "preview_png", staticmethod(preview))
    session = qa_fast.new_session()
    def emit(*_):
        pass
    request = {"session":session, "after":0, "question":"Hạn nộp báo cáo?"}
    first = web_qa.ask(engine, request, emit)
    assert first["answer"] == "Thưa đồng chí, Hạn nộp là 15/10 [1]."
    assert not previews and "diagnostics" not in first
    request.update(dev=True, after=first["id"], options={"cache":"Tắt"})
    trace = web_qa.ask(engine, request, emit)["diagnostics"]
    assert trace["moc_va_trang_thai"]["BM25"] == "Dùng chỉ mục trong RAM"
    assert trace["moc_va_trang_thai"]["Số gói từ Ollama"] == 3
    assert trace["ollama"]["Embedding"]["load_s"] == 0.001
    assert trace["ollama"]["Qwen"]["load_s"] == 1.0
    assert trace["ollama"]["Qwen"]["prompt_eval_s"] == 2.0
    assert trace["ollama"]["Qwen"]["eval_s"] == 8.0
    assert trace["ollama"]["Qwen"]["other_server_s"] == 1.0
    assert trace["ollama"]["Qwen"]["tokens_per_second"] == 10.0
    assert trace["ollama"]["Qwen"]["prompt_eval_cached_count"] is None
    for step in ("Chờ khóa chỉ mục", "Chroma · tìm kiếm vector", "BM25 · chấm điểm",
                 "RRF · hợp nhất và chọn ứng viên", "Qwen · dựng prompt",
                 "Tổng · tạo và hiển thị câu trả lời"):
        assert trace["cac_buoc"][step]["giay"] >= 0
    assert app.preview(pdf_path.name,120).startswith(b"\x89PNG")
    assert len(previews) == 1
    result = app.action(engine,"summary",dict(doc=doc_id,first=120,last=120),None,emit)
    assert result["pages"] == (120,)
    assert len(previews) == 1
    def unavailable(*args):
        raise phase2_processing.OptionalBackendError("Worker OCR chưa sẵn sàng")
    monkeypatch.setattr(phase2_processing, "paddle_ocr", unavailable)
    out = app.action(engine,"ocr",dict(doc=doc_id,page=1,paddle=True),None,emit)
    assert out["paddleocr (unavailable)"]["text"] == ""


def test_cold_keyword_index_and_rerank_are_timed(offline_engine):
    from web.server.qa.qa_diagnostics import QATrace

    engine, _ = offline_engine
    insert(engine, "profiled", {1: "Hồ sơ. Điều khoản 16.", 2: "Báo cáo. Điều khoản 20."})
    trace = QATrace()
    reranker = SimpleNamespace(predict=lambda pairs, **opts: range(len(pairs)))
    evidence = engine.search("Hồ sơ", reranker=reranker, trace=trace)
    assert evidence and "rerank_score" in evidence[0]
    assert trace.details["BM25"] == "Dựng mới"
    assert trace.stages["BM25 · đọc lô văn bản từ Chroma"]["so_luot"] == 1
    assert trace.stages["BM25 · tách từ kho"]["so_luot"] == 2
    assert trace.stages["BGE · chấm điểm trên CPU"]["so_luot"] == 1
