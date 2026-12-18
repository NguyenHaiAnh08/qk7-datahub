"""Resolve OCR resource paths without depending on the ingestion adapter. / Xác định đường dẫn tài nguyên OCR, không phụ thuộc adapter nạp."""
from pathlib import Path
import shutil


def settings_for(vision):
    """Resolve the existing RAG runtime paths, never an OCR2DOCX installation. / Dùng đường dẫn runtime RAG hiện có, không lấy bản cài OCR2DOCX."""
    config = vision.config
    settings = dict(config.get('ocr2docx', {}))
    binary = str(config['tesseract'])
    resolved = shutil.which(binary) or binary
    settings.update(tesseract=str(Path(resolved).resolve()),
                    tessdata=str((vision.models / config['tessdata']).resolve()))
    # Resolve the optional table model beside the main tessdata directory. / Tìm model bảng tùy chọn cạnh thư mục tessdata chính.
    best = settings.get('table_vietnamese_model', 'tessdata-best')
    if best:
        settings['table_vietnamese_model'] = str((Path(settings['tessdata']).parent / best).resolve())
    settings.setdefault('minimum_confidence', 76)
    settings.setdefault('ocr_timeout_seconds', 90)
    settings.setdefault('ocr_threads', 1)
    settings.setdefault('max_empty_cell_ocr', 64)
    if not 0 <= float(settings['minimum_confidence']) <= 100:
        raise ValueError('INVALID_OCR_CONFIDENCE')
    if not 1 <= int(settings['ocr_threads']) <= 8 or not 0 <= int(settings['max_empty_cell_ocr']) <= 256:
        raise ValueError('INVALID_OCR_RESOURCE_LIMIT')
    return settings

