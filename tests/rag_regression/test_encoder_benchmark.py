"""Compare local encoder backends on the same PDF pages and questions. / So các backend encoder cục bộ trên cùng trang PDF và câu hỏi."""
from contextlib import contextmanager
from math import ceil
import json
import os
from pathlib import Path
from time import perf_counter

import numpy as np
import pytest

from test_flow2 import CASES, ROOT, sample_pages


@contextmanager
def ollama_encoder(path, profile, tokens, threads, monkeypatch):
    """Compare the installed offline GGUF encoder using a dedicated local service. / Đo encoder GGUF offline đã cài bằng dịch vụ cục bộ riêng."""
    from model_services.model_status import start_ollama
    from model_services.ollama_local import client
    from tokenizers import Tokenizer

    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:0")
    process = start_ollama(ROOT.parent / "models")
    if process is None:
        pytest.fail("Missing the bundled Ollama executable")
    try:
        tokenizer = Tokenizer.from_file(str(path / "tokenizer.json"))
        tokenizer.enable_truncation(max_length=tokens)
        service = client()
        tag = "qwen3-embedding:0.6b"
        options = {"num_ctx": 512, "num_thread": threads, "num_gpu": 99 if profile == "ollama-gpu" else 0}

        def encode(texts):
            """Use the agreed context limit before submitting the same inputs to Ollama. / Dùng cùng giới hạn ngữ cảnh trước khi gửi đầu vào giống nhau tới Ollama."""
            vectors = []
            for i in range(0, len(texts), 4):
                group = texts[i:i + 4]
                trimmed = [tokenizer.decode(item.ids) for item in tokenizer.encode_batch(group)]
                vectors.extend(service.embed(model=tag, input=trimmed, truncate=False,
                                             keep_alive="3m", options=options).embeddings)
            array = np.asarray(vectors, dtype=np.float32)
            return array / np.linalg.norm(array, axis=1, keepdims=True)

        encode(["Warm up the encoder."])
        resident=service.ps().models
        if profile == "ollama-gpu":
            assert any(model.size_vram > 0 for model in resident)
        else:
            assert all(model.size_vram == 0 for model in resident)
        # Capture actual residency, not just requested flags / Ghi bộ nhớ thật, không chỉ cờ yêu cầu.
        if os.getenv('RAG_BENCH_OUTPUT'):
            import psutil
            output=Path(os.environ['RAG_BENCH_OUTPUT']);output.parent.mkdir(parents=True,exist_ok=True)
            proc=psutil.Process(process.pid)
            output.with_suffix('.runtime.json').write_text(json.dumps(dict(models=[m.model_dump(mode='json') for m in resident],
                process_rss_mib=sum(p.memory_info().rss for p in [proc,*proc.children(recursive=True)])/1048576),
                ensure_ascii=False,indent=2),encoding='utf-8')
        yield encode
    finally:
        # Windows can leave the dedicated runner resident after its server exits. / Windows có thể giữ runner riêng thường trú sau khi server của nó thoát.
        import psutil
        runners = psutil.Process(process.pid).children(recursive=True) if process.poll() is None else []
        process.terminate()
        process.wait(timeout=10)
        for runner in runners:
            try:
                runner.terminate()
            except psutil.NoSuchProcess:
                pass
        psutil.wait_procs(runners, timeout=10)


def profile_model(profile, path, device):
    """Select the PyTorch or offline ONNX artifact for a local benchmark. / Chọn trọng số PyTorch hoặc ONNX offline để đo cục bộ."""
    from sentence_transformers import SentenceTransformer

    options = {"device": device, "local_files_only": True, "trust_remote_code": False}
    if profile.startswith("onnx"):
        model_file = Path(os.environ["RAG_BENCH_ONNX_FILE"])
        if model_file.is_absolute() or not (path / model_file).is_file():
            pytest.fail("RAG_BENCH_ONNX_FILE must point to an existing local model artifact relative to RAG_BENCH_MODEL")
        options.update(backend="onnx", model_kwargs={"file_name": model_file.as_posix(), "export": False})
    elif profile not in {"torch-cpu", "torch-cuda"}:
        pytest.fail(f"Unknown encoder profile: {profile}")
    elif os.getenv('RAG_BENCH_DTYPE'):
        options['model_kwargs']={'torch_dtype':os.environ['RAG_BENCH_DTYPE']}
    return SentenceTransformer(str(path), **options)


@pytest.mark.skipif(not os.getenv("RAG_BENCH_ENCODER"), reason="Requires a selected offline encoder profile")
def test_local_encoder_profile(sample_pages, monkeypatch):
    """Report matching retrieval quality and timing for PyTorch CPU/GPU or local ONNX. / Báo chất lượng truy xuất và thời gian tương ứng của PyTorch CPU/GPU hoặc ONNX."""
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    profile = os.environ["RAG_BENCH_ENCODER"]
    device = "cuda" if profile == "torch-cuda" else "cpu"
    path = Path(os.getenv("RAG_BENCH_MODEL", ROOT.parent / "models" / "Qwen3-Embedding-0.6B"))
    tokens = int(os.getenv("RAG_BENCH_MAX_TOKENS", "384"))
    threads = int(os.getenv("RAG_BENCH_THREADS", "4"))
    if not 64 <= tokens <= 1024 or not 1 <= threads <= 32:
        pytest.fail("Use 64–1024 tokens and 1–32 CPU threads")
    started = perf_counter()
    if profile in {"ollama-cpu", "ollama-gpu"}:
        with ollama_encoder(path, profile, tokens, threads, monkeypatch) as encode:
            benchmark(profile, sample_pages, encode, started, tokens, threads)
        return
    if device == "cpu":
        import torch

        torch.set_num_threads(threads)
    model = profile_model(profile, path, device)
    model.max_seq_length = min(tokens, model.max_seq_length)
    def encode(texts):
        """Encode normalized vectors in the same batch size. / Mã hóa vector chuẩn hóa với cùng kích thước lô."""
        return model.encode(texts, batch_size=4, normalize_embeddings=True, show_progress_bar=False)

    benchmark(profile, sample_pages, encode, started, model.max_seq_length, threads)


def benchmark(profile, sample_pages, encode, started, tokens, threads):
    """Measure cosine retrieval against one gold page per human-authored question. / Đo truy xuất cosine theo một trang chuẩn cho mỗi câu hỏi do người viết."""
    load = perf_counter() - started
    print(f"{profile} loaded in {load:.2f}s (tokens={tokens}, CPU threads={threads})", flush=True)
    pages = list(sample_pages)
    passage_batches = [" ".join(sample_pages[page].split()) for page in pages]
    started = perf_counter()
    vectors = encode(passage_batches)
    indexing = perf_counter() - started
    print(f"{profile} encoded {len(pages)} pages in {indexing:.2f}s", flush=True)
    rank, elapsed, predictions = [], [], []
    for case in CASES:
        started = perf_counter()
        query = "Instruct: Retrieve relevant passages for the query\nQuery: " + case["question"]
        encoded = encode([query])
        matches = [pages[i] for i in np.argsort(-(vectors @ encoded[0]), kind="stable")[:8]]
        elapsed.append(perf_counter() - started)
        gold = (case["file"], int(case["page"]))
        rank.append(matches.index(gold) + 1 if gold in matches else 0)
        predictions.append(dict(id=case['id'],matches=matches,gold=gold,seconds=elapsed[-1]))
    recall = sum(bool(item) for item in rank) / len(rank)
    mrr = sum(1 / item for item in rank if item) / len(rank)
    p95 = sorted(elapsed)[ceil(.95 * len(elapsed)) - 1]
    print(f"{profile} n={len(rank)} pages={len(pages)} load={load:.2f}s index={indexing:.2f}s "
          f"Recall@8={recall:.3f} MRR@8={mrr:.3f} query-P95={p95:.3f}s")
    # Save reproducible ranks without document text / Lưu xếp hạng tái kiểm tra, không lưu chữ tài liệu.
    if os.getenv('RAG_BENCH_OUTPUT'):
        output=Path(os.environ['RAG_BENCH_OUTPUT']);output.parent.mkdir(parents=True,exist_ok=True)
        output.write_text(json.dumps(dict(profile=profile,tokens=tokens,threads=threads,pages=len(pages),
            load_seconds=load,index_seconds=indexing,recall8=recall,mrr8=mrr,query_p95=p95,
            predictions=predictions),ensure_ascii=False,indent=2),encoding='utf-8')
    assert np.isfinite(vectors).all() and len(rank) == len(CASES)
