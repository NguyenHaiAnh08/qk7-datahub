"""Resources shared across application versions. / Các tài nguyên dùng chung giữa các phiên bản."""
from pathlib import Path

# This file sits in runtime_support/; the app root is one level up. / File nằm trong runtime_support/; thư mục gốc app ở trên một cấp.
APP_ROOT = Path(__file__).resolve().parents[1]
MODELS_DIR = APP_ROOT.parent / "models"
TOOLS_DIR = APP_ROOT.parent / "tools"
TESSERACT_DIR = TOOLS_DIR / "tesseract"

