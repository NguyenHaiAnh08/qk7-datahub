"""Open source documents without importing any model runtime. / Mở tài liệu nguồn mà không import runtime model."""
from contextlib import contextmanager

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp", ".bmp"}
@contextmanager
def open_document(path, suffix):
    """Expose PDFs and multi-frame images through one page interface. / Đưa PDF và ảnh nhiều khung về cùng giao diện trang để dẫn nguồn."""
    import pymupdf

    suffix = suffix.lower()
    if suffix == ".pdf":
        with pymupdf.open(path, filetype="pdf") as doc:
            yield doc
    elif suffix in IMAGE_EXTENSIONS:
        import io
        from PIL import Image, ImageOps, ImageSequence

        with Image.open(path) as image, pymupdf.open() as doc:
            # Convert each image frame to an in-memory PDF page after EXIF rotation. / Mỗi khung ảnh thành một trang PDF trong bộ nhớ, sau khi áp dụng hướng xoay EXIF.
            for frame in ImageSequence.Iterator(image):
                normalized = ImageOps.exif_transpose(frame).convert("RGB")
                buffer = io.BytesIO()
                normalized.save(buffer, format="PNG")
                with pymupdf.open(stream=buffer.getvalue(), filetype="png") as source:
                    with pymupdf.open(stream=source.convert_to_pdf(), filetype="pdf") as part:
                        doc.insert_pdf(part)
            yield doc
    else:
        raise ValueError(f"Không hỗ trợ định dạng {suffix}")

