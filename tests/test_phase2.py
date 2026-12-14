"""Test document processing independently of heavy model services. / Kiểm thử xử lý tài liệu độc lập với các dịch vụ mô hình nặng."""
from pathlib import Path

import fitz
import pytest
from PIL import Image

from web.server.documents.phase2_processing import (
    extract_pdf_enhanced, render_page, image_as_png,
    tesseract_ocr, paddle_ocr,
    OptionalBackendError, load_layout_info, has_docling_weights,
)

from runtime_support.resource_paths import SAMPLE_DIR

DEMO = SAMPLE_DIR / 'mau_giai_doan_2_bang_so_do_scan.pdf'


def test_demo_pdf_three_pages_with_scan():
    with fitz.open(DEMO) as pdf:
        assert len(pdf) == 3
        assert 'Node B' in pdf[0].get_text()
        assert len(pdf[2].get_text().strip()) == 0


def test_render_png_matches_page_size():
    im = render_page(DEMO, 1, 100)
    assert im.width > 500
    assert image_as_png(im).startswith(b'\x89PNG')


def test_auto_pdf_extract_keeps_exact_page_numbers():
    pages, warnings, extras = extract_pdf_enhanced(DEMO, 'auto')
    assert [p['page'] for p in pages] == [1, 2, 3]
    assert pages[0]['source'] == 'native_pdf'
    assert pages[2]['source'] == 'tesseract'
    assert 'BÁO CÁO' in pages[2]['text']
    assert extras == {'tables': [], 'pictures': []}
    assert not warnings


def test_paddle_adapter_result_structure(monkeypatch):
    from web.server.documents import ocr_service_client
    def fake_client(image):
        assert image.size == (40, 40)
        return {"engine": "paddleocr", "text": "Kiểm thử\ntiếng Việt", "confidence": 0.9, "line_count": 2}
    monkeypatch.setattr(ocr_service_client, "recognize_image", fake_client)
    result = paddle_ocr(Image.new("RGB", (40, 40), "white"))
    assert result["text"] == "Kiểm thử\ntiếng Việt"
    assert result["confidence"] == 0.9


def test_docling_needs_assets_in_offline_mode():
    # An empty Docling folder must not trigger automatic weight downloads. / Khi chỉ có khung thư mục Docling, phép kiểm tra không được tự tải trọng số.
    import settings as cfg
    if not has_docling_weights():
        with pytest.raises(OptionalBackendError):
            extract_pdf_enhanced(DEMO, 'docling')


def test_invalid_doc_id_rejected():
    with pytest.raises(ValueError):
        load_layout_info('../not-a-hash')


def test_tableformer_selects_available_complete_variant(tmp_path):
    from web.server.documents.phase2_processing import _local_tableformer_mode
    model = tmp_path / "docling-project--docling-models" / "model_artifacts" / "tableformer"
    for variant in ("accurate", "fast"):
        folder = model / variant
        folder.mkdir(parents=True)
        (folder / "tm_config.json").write_text("{}")
    (model / "accurate" / "tableformer_accurate.safetensors.incomplete").write_bytes(b"x")
    with pytest.raises(OptionalBackendError, match="Thiếu bộ TableFormer"):
        _local_tableformer_mode(tmp_path)
    (model / "fast" / "tableformer_fast.safetensors").write_bytes(b"x")
    assert _local_tableformer_mode(tmp_path) == "fast"
    (model / "accurate" / "tableformer_accurate.safetensors").write_bytes(b"x")
    assert _local_tableformer_mode(tmp_path) == "accurate"
