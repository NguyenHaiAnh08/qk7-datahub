"""int8 ONNX reranker selection and scores / Chọn và chấm điểm reranker ONNX int8."""
from pathlib import Path

import pytest

from model_services import model_loaders
from model_services.onnx_ranker import OnnxRanker, int8_folder

MODELS = Path("E:/Projects/Local_PDF_RAG/models")


def test_int8_folder_needs_model_and_tokenizer(tmp_path):
    base = tmp_path / "bge-reranker-v2-m3"
    folder = tmp_path / "bge-reranker-v2-m3-int8"
    folder.mkdir()
    (folder / "model.onnx").write_bytes(b"x")
    assert int8_folder(base) is None
    (folder / "tokenizer.json").write_text("{}")
    assert int8_folder(base) == folder


def test_broken_int8_export_falls_back_to_float32(tmp_path, monkeypatch):
    """A corrupt ONNX file must not stop reranking. / Tệp ONNX hỏng không được làm dừng xếp hạng lại."""
    base = tmp_path / "bge-reranker-v2-m3"
    folder = tmp_path / "bge-reranker-v2-m3-int8"
    folder.mkdir()
    (folder / "model.onnx").write_bytes(b"not onnx")
    (folder / "tokenizer.json").write_text("{}")
    loaded = []
    import sentence_transformers
    monkeypatch.setattr(sentence_transformers, "CrossEncoder", lambda path, **k: loaded.append(path) or "float32")
    model_loaders.ranker.cache_clear()
    try:
        assert model_loaders.ranker(base) == "float32" and loaded == [str(base)]
    finally:
        model_loaders.ranker.cache_clear()


@pytest.mark.skipif(not (MODELS / "bge-reranker-v2-m3-int8/model.onnx").is_file(), reason="int8 export not installed")
def test_real_int8_ranker_orders_relevant_passage_first():
    ranker = OnnxRanker(MODELS / "bge-reranker-v2-m3-int8", 2)
    question = "Ai tuyên bố lý do và giới thiệu đại biểu?"
    scores = ranker.predict([(question, "Tuyên bố lý do, giới thiệu đại biểu | Đồng chí Trần Thanh Lâm"),
                             (question, "Nghỉ giải lao 15 phút"),
                             (question, "Bảo vệ môi trường là nhiệm vụ của toàn dân")], activation_fn=True)
    assert scores.shape == (3,) and 0 <= scores.min() and scores.max() <= 1
    assert scores[0] > scores[1] and scores[0] > scores[2]
