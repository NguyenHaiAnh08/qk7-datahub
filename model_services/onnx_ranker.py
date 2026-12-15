"""int8 ONNX cross-encoder with the CrossEncoder.predict interface. / Cross-encoder ONNX int8 có cùng giao diện CrossEncoder.predict.

Measured on the test library: RAM 2.5 GB -> 0.9 GB, load 11.7 s -> 2.2 s, top-5 overlap 95% with float32.
Đo trên thư viện mẫu: RAM 2,5 GB -> 0,9 GB, nạp 11,7 giây -> 2,2 giây, top-5 trùng 95% với float32.
"""
from pathlib import Path

SUFFIX = "-int8"   # models/bge-reranker-v2-m3-int8 sits beside the float32 folder / Nằm cạnh thư mục float32.


def int8_folder(path):
    """Folder of the int8 export for a float32 reranker path, or None. / Thư mục bản int8 của reranker float32, hoặc None."""
    folder = Path(path).with_name(Path(path).name + SUFFIX)
    return folder if (folder / "model.onnx").is_file() and (folder / "tokenizer.json").is_file() else None


class OnnxRanker:
    """Score (query, passage) pairs with onnxruntime on CPU. / Chấm cặp (câu hỏi, đoạn) bằng onnxruntime trên CPU."""

    def __init__(self, folder, threads):
        import onnxruntime as ort
        from transformers import AutoTokenizer

        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        self.session = ort.InferenceSession(str(Path(folder) / "model.onnx"), options,
                                            providers=["CPUExecutionProvider"])
        self.tokenizer = AutoTokenizer.from_pretrained(str(folder), local_files_only=True)
        # Same limit CrossEncoder takes from the tokenizer (8192). / Cùng giới hạn CrossEncoder lấy từ tokenizer (8192).
        self.max_length = self.tokenizer.model_max_length

    def predict(self, pairs, activation_fn=None, batch_size=16, **_):
        """Return one score per pair; sigmoid when an activation is passed, like the callers do.
        Trả một điểm mỗi cặp; áp sigmoid khi có activation như nơi gọi đang truyền."""
        import numpy as np

        scores = []
        for start in range(0, len(pairs), batch_size):
            batch = pairs[start:start + batch_size]
            encoded = self.tokenizer([q for q, _ in batch], [p for _, p in batch], padding=True, truncation=True,
                                     max_length=self.max_length, return_tensors="np")
            logits = self.session.run(None, {"input_ids": encoded["input_ids"].astype(np.int64),
                                             "attention_mask": encoded["attention_mask"].astype(np.int64)})[0]
            scores.append(logits[:, 0])
        result = np.concatenate(scores) if scores else np.zeros(0, dtype=np.float32)
        return 1 / (1 + np.exp(-result)) if activation_fn is not None else result
