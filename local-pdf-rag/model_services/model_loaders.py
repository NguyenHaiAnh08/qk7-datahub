"""Shared offline model caches / Cache model cục bộ dùng chung."""
from functools import lru_cache


def release_retrieval(keep_ranker=False):
    """Drop idle retrieval weights before generation / Nhả trọng số truy xuất trước khi sinh câu.
    keep_ranker keeps the small int8 reranker resident (~0.6 GB). / keep_ranker giữ model xếp hạng int8 nhỏ (~0,6 GB)."""
    import gc
    import sys
    encoder.cache_clear()
    if not keep_ranker:
        ranker.cache_clear()
    gc.collect()
    torch=sys.modules.get('torch')
    if torch is not None and torch.cuda.is_available(): torch.cuda.empty_cache()


@lru_cache(maxsize=4)
def encoder(path, device):
    """Load the local encoder / Nạp encoder cục bộ dùng chung."""
    from runtime_support.threads import configure
    import torch
    torch.set_num_threads(configure()["intra_op"])
    from sentence_transformers import SentenceTransformer

    # Checkpoints may declare bfloat16; CPUs without native BF16 (AVX2-only) run it 4-8x slower than float32. / Checkpoint có thể khai báo bfloat16; CPU không có BF16 gốc (chỉ AVX2) chạy chậm hơn float32 từ 4-8 lần.
    dtype = torch.float16 if str(device).startswith("cuda") else torch.float32
    return SentenceTransformer(str(path), device=device, local_files_only=True,
                               trust_remote_code=False, model_kwargs={"dtype": dtype})


@lru_cache(maxsize=2)
def ranker(path):
    """Load the local reranker; prefer the int8 ONNX export beside it. / Nạp model xếp hạng lại; ưu tiên bản ONNX int8 nằm cạnh."""
    from runtime_support.threads import configure
    from model_services.onnx_ranker import OnnxRanker, int8_folder
    threads = configure()["intra_op"]
    folder = int8_folder(path)
    if folder is not None:
        try:
            return OnnxRanker(folder, threads)
        except Exception:  # onnxruntime raises its own error types (InvalidProtobuf...) / onnxruntime có loại lỗi riêng.
            pass  # Broken or missing runtime: keep the float32 model / Thiếu runtime hoặc tệp hỏng: dùng bản float32.
    import torch
    torch.set_num_threads(threads)
    from sentence_transformers import CrossEncoder

    return CrossEncoder(str(path), device="cpu", local_files_only=True)


@lru_cache(maxsize=2)
def protonx(path):
    """Load Vietnamese language weights / Nạp trọng số xử lý tiếng Việt cục bộ."""
    from runtime_support.threads import configure
    import torch
    torch.set_num_threads(configure()["intra_op"])
    from transformers import AutoModelForSeq2SeqLM, PreTrainedTokenizerFast

    # Use the serialized tokenizer to retain checkpoint SentencePiece settings. / Dùng tokenizer đã tuần tự hóa để giữ cấu hình SentencePiece của checkpoint.
    return (PreTrainedTokenizerFast(tokenizer_file=str(path / 'tokenizer.json'),
                                    eos_token='</s>', pad_token='<pad>', unk_token='<unk>'),
            AutoModelForSeq2SeqLM.from_pretrained(path, local_files_only=True).eval())


def validate_embedding_texts(model,texts):
    """Reject oversized embedding inputs / Chặn đầu vào vượt token trước khi bị cắt."""
    limit=getattr(model,'max_seq_length',None)
    tokenizer=getattr(model,'tokenizer',None)
    if not isinstance(limit,int) or limit<=0 or tokenizer is None:
        raise ValueError('EMBEDDING_TOKEN_LIMIT_UNKNOWN')
    for text in texts:
        if len(tokenizer.encode(text,add_special_tokens=True,truncation=False))>limit:
            raise ValueError('EMBEDDING_INPUT_TOO_LONG: split the source at a safe clause boundary')

