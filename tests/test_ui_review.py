"""Test UI with Node Playwright and isolated HTTP; select the browser via environment variables. / Kiểm thử giao diện bằng Node Playwright và máy chủ HTTP độc lập. Cấu hình RAG_PLAYWRIGHT và RAG_TEST_BROWSER để chọn trình duyệt."""
import os
from pathlib import Path
import subprocess

import pytest
import fitz
from PIL import Image
import settings as cfg
from test_web_flow import http_app
from test_performance_patch import offline_engine


@pytest.mark.skipif(
    not (os.getenv("RAG_PLAYWRIGHT") and os.getenv("RAG_TEST_BROWSER")),
    reason="Set RAG_PLAYWRIGHT and RAG_TEST_BROWSER for UI tests",
)
def test_ui_review(http_app, tmp_path, monkeypatch):
    # Create isolated fixtures so tests also run without sample PDFs. / Tạo dữ liệu thử riêng để chạy được cả khi thiếu PDF mẫu.
    pdf_path = tmp_path / "du_lieu_mau_2_trang.pdf"
    with fitz.open() as pdf:
        for number in (1, 2):
            pdf.new_page().insert_text(
                (60, 80),
                f"Page {number}. Deadline 15/10. " + "Report and supporting source. " * 10,
            )
        pdf.save(pdf_path)
    image_path = tmp_path / "anh.png"
    Image.new("RGB", (80, 80), "white").save(image_path)
    monkeypatch.setenv("RAG_UI_PDF", str(pdf_path))
    monkeypatch.setenv("RAG_UI_IMAGE", str(image_path))
    visual_path = tmp_path / "visuals"
    visual_path.mkdir()
    monkeypatch.setattr(cfg, "VISUAL_DIR", visual_path)
    result = subprocess.run(
        ["node", "tests/ui_review.cjs", http_app, "workflow", "dianostics/ui-fixture"],
        cwd=cfg.ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=240,
    )
    Path(cfg.ROOT / "dianostics/ui-fixture/test-output.txt").write_text(
        result.stdout + result.stderr, encoding="utf-8"
    )
    assert result.returncode == 0, result.stdout + result.stderr
