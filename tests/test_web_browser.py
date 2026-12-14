"""Optional real-browser tests; select Chromium via RAG_TEST_BROWSER. / Kiểm thử tùy chọn bằng trình duyệt thật, khai báo Chromium qua RAG_TEST_BROWSER."""

import os
import pytest
import settings as cfg
from test_web_flow import http_app
from test_performance_patch import offline_engine


@pytest.mark.skipif(
    not os.getenv("RAG_TEST_BROWSER"),
    reason="Set RAG_TEST_BROWSER for the Chromium test",
)
def test_browser_workflow(http_app):
    from playwright.sync_api import sync_playwright, expect

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.environ["RAG_TEST_BROWSER"], args=["--no-sandbox"]
        )
        page = browser.new_page(accept_downloads=True)
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(http_app)

        def ready():
            expect(page.locator("main")).not_to_have_attribute("aria-busy", "true")

        def tab(name):
            page.get_by_role("navigation").get_by_role(
                "button", name=name, exact=True
            ).click()
            ready()

        def press(selector):
            page.locator(selector).click()
            ready()

        ready()
        tab("Tài liệu")
        page.locator("#files").set_input_files(
            str(cfg.SAMPLE_DIR / "du_lieu_mau_2_trang.pdf")
        )
        press("#index")
        expect(page.locator("#catalog")).to_contain_text("du_lieu_mau")
        tab("Hỏi đáp")
        page.locator("#dev").check()
        page.locator("#question").fill("Hạn nộp báo cáo?")
        press("#askForm button")
        expect(page.locator("#timing")).to_contain_text("Hoàn tất")
        expect(page.locator("#liveAnswer")).to_contain_text("15/10 [1]")
        expect(page.locator("#sources img")).to_be_visible()
        with page.expect_download():
            page.locator("#diagSave").click()
        page.locator("#question").fill("Nói rõ hơn")
        press("#askForm button")
        expect(page.locator("#liveQuestion")).to_have_text("Nói rõ hơn")
        page.reload()
        ready()
        expect(page.locator("#history article")).to_have_count(2)
        tab("Tóm tắt")
        press("#summary")
        expect(page.locator("#summaryOut")).to_contain_text("tr. 1")
        tab("So sánh OCR")
        press("#ocr")
        expect(page.locator("#ocrOut")).to_contain_text("tesseract")
        tab("Bảng & sơ đồ")
        expect(page.locator("#layout")).to_contain_text("0 bảng")
        tab("Hỏi trang PDF")
        press("#pageAsk")
        expect(page.locator("#pageOut")).to_contain_text("Trang 1")
        tab("VLM ảnh")
        # Render uploaded images and return their original bytes over HTTP. / Kết xuất ảnh đã tải lên và gửi lại dữ liệu gốc qua HTTP.
        from PIL import Image
        from io import BytesIO

        data = BytesIO()
        Image.new("RGB", (80, 80), "white").save(data, "PNG")
        page.locator("#imageFile").set_input_files(
            {"name": "anh.png", "mimeType": "image/png", "buffer": data.getvalue()}
        )
        press("#image")
        expect(page.locator("#imageOut")).to_contain_text("Ghi chú")
        tab("Tài liệu")
        page.once("dialog", lambda d: d.accept())
        press("#catalog button")
        expect(page.locator("#catalog")).to_contain_text("Không có PDF")
        assert not errors
        browser.close()
