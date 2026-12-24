"""Page types of the sample PDFs as the current extractor sees them. / Loại trang của các PDF mẫu theo bộ trích hiện tại.

Replaces the demo-PDF checks of the retired test_phase2.py. / Thay cho phần kiểm PDF mẫu của test_phase2.py đã ngừng dùng.
"""
import sys
from pathlib import Path

import pymupdf
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "Luong2_Truy_Van"), str(ROOT / "Luong1_Nap_Tai_Lieu"), str(ROOT)]

from Luong1_Nap_Tai_Lieu.page_extract import native_candidates  # noqa: E402
from Luong1_Nap_Tai_Lieu.source_fusion import classify_page  # noqa: E402

SAMPLES = ROOT.parent / "sample_documents"
DEMO = SAMPLES / "mau_giai_doan_2_bang_so_do_scan.pdf"
SCANNED = SAMPLES / "docs_scanned"
needs = lambda path: pytest.mark.skipif(not path.is_file(), reason=f"Sample missing: {path.name}")  # noqa: E731


def kinds(path):
    with pymupdf.open(path) as pdf:
        return [classify_page(*native_candidates(page)) for page in pdf]


@needs(DEMO)
def test_demo_pdf_has_two_digital_pages_and_one_image_only_page():
    with pymupdf.open(DEMO) as pdf:
        assert len(pdf) == 3 and "Node B" in pdf[0].get_text()
    assert kinds(DEMO) == ["DIGITAL", "DIGITAL", "SCAN"]


@needs(SCANNED / "143-KH_0001_dadongdau.pdf")
def test_true_scan_has_no_text_layer_on_any_page():
    assert set(kinds(SCANNED / "143-KH_0001_dadongdau.pdf")) == {"SCAN"}


@needs(SCANNED / "QD6984BQP.pdf")
def test_scan_with_embedded_ocr_layer_is_recognised_as_searchable_scan():
    # Its text layer is someone else's OCR, so it must not be trusted as digital text. / Lớp chữ là OCR của bên khác nên không được tin như chữ số.
    assert set(kinds(SCANNED / "QD6984BQP.pdf")) == {"SEARCHABLE_SCAN"}
