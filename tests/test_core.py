"""Fast tests independent of local models and network access. / Kiểm thử nhanh độc lập với mô hình cục bộ và kết nối mạng."""
import fitz
from web.server.retrieval.rag_core import normalize_text, tokenize, split_chunks, rrf_merge


def test_split_no_missing_edges():
    text = "alpha " * 1000
    pieces = split_chunks(text, chunk_chars=200, overlap=30)
    assert pieces
    assert pieces[0].startswith("alpha")
    assert pieces[-1].endswith("alpha")
    assert len(pieces) > 3


def test_unicode_tokenizer():
    assert "trường" in tokenize("Trường Quân sự")
    assert "125" in tokenize("125/QĐ")


def test_rrf_boosts_common_results():
    ranking = rrf_merge([["x", "y", "z"], ["y", "x", "t"]])
    assert ranking[0][0] in {"x", "y"}
    assert {x for x, _ in ranking} == {"x", "y", "z", "t"}


def test_normalize_only_spaces():
    assert normalize_text("Xin   chào\n\n\nViệt Nam") == "Xin chào\n\nViệt Nam"
