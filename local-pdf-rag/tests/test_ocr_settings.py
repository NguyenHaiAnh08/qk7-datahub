"""Verify imported OCR settings and local runtime path resolution. / Kiểm tra cấu hình OCR đã import và đường dẫn runtime cục bộ."""
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from Luong1_Nap_Tai_Lieu.ocr2docx_adapter import settings_for

class OCRSettingsTests(unittest.TestCase):
    def test_imported_profile(self):
        root = Path(__file__).resolve().parents[1]
        cfg = json.loads((root / "Luong1_Nap_Tai_Lieu/config.json").read_text())
        self.assertEqual(cfg["ocr2docx"]["minimum_confidence"], 76)
        self.assertEqual(cfg["ocr2docx"]["ocr_timeout_seconds"], 90)
        self.assertFalse(cfg["language_review"]["review_all"])
        self.assertEqual(cfg["max_upload_mb"], 250)
        opt = settings_for(SimpleNamespace(config=cfg, models=root / "models"))
        self.assertEqual(Path(opt["table_vietnamese_model"]), Path(opt["tessdata"]).parent / "tessdata-best")
        self.assertTrue(Path(opt["tesseract"]).is_absolute())
