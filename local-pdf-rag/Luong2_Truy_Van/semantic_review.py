"""Identity of the optional offline verifier checkpoint for cache keys. / Định danh checkpoint kiểm chứng offline tùy chọn cho khóa cache."""
import os
from pathlib import Path


def checkpoint():
    """Resolve a configured local checkpoint and version the answer cache. / Xác định checkpoint cục bộ đã cấu hình và phiên bản hóa cache đáp án."""
    value = os.getenv("RAG_NLI_MODEL_DIR")
    return Path(value).resolve() if value and Path(value).is_dir() else None


def identity():
    """Include the actual configured NLI weights and tokenizer in cache keys. / Gắn trọng số NLI và tokenizer thật vào khóa cache."""
    path = checkpoint()
    if path is not None:
        from storage.vector_store import checkpoint_fingerprint

        try:
            return checkpoint_fingerprint(path)
        except (OSError, ValueError):
            pass
    return None
