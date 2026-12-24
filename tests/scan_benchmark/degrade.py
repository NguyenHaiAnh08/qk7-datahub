"""Turn a PDF with a text layer into a degraded image-only scan, keeping the text layer as the answer key.
Biến PDF có lớp chữ thành bản quét ảnh bị làm xấu, giữ lớp chữ gốc làm đáp án.

  python tests/scan_benchmark/degrade.py SRC.pdf OUT_DIR --level medium [--pages 1-3]

Writes OUT_DIR/<name>.<level>.pdf and OUT_DIR/<name>.<level>.reference.json (same format as mini_bench).
Ghi OUT_DIR/<tên>.<mức>.pdf và OUT_DIR/<tên>.<mức>.reference.json (cùng định dạng mini_bench).
"""
import argparse
import hashlib
import io
import json
import random
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image, ImageFilter

# dpi, blur radius, skew degrees, gaussian noise, JPEG quality. / dpi, độ mờ, độ nghiêng, nhiễu, chất lượng JPEG.
LEVELS = {
    "light": dict(dpi=200, blur=0.6, skew=0.3, noise=4, jpeg=70),
    "medium": dict(dpi=150, blur=1.0, skew=0.8, noise=9, jpeg=45),
    "heavy": dict(dpi=110, blur=1.5, skew=1.5, noise=16, jpeg=28),
}


def degrade_image(image, spec, rng):
    """Blur, skew, noise and JPEG artefacts, like a poor photocopy. / Mờ, nghiêng, nhiễu và vỡ JPEG như bản photo kém."""
    image = image.convert("L").filter(ImageFilter.GaussianBlur(spec["blur"]))
    image = image.rotate(rng.uniform(-spec["skew"], spec["skew"]), resample=Image.BICUBIC, fillcolor=255)
    pixels = np.asarray(image, dtype=np.float32)
    pixels += np.random.default_rng(rng.randrange(2**32)).normal(0, spec["noise"], pixels.shape)
    image = Image.fromarray(np.clip(pixels, 0, 255).astype("uint8"))
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=spec["jpeg"])
    return buffer.getvalue()


def parse_pages(text, count):
    """'1-3' or '2' -> zero-based page numbers within the document. / '1-3' hoặc '2' -> số trang (từ 0) trong tài liệu."""
    if not text:
        return list(range(count))
    first, _, last = text.partition("-")
    return [p for p in range(int(first) - 1, int(last or first)) if 0 <= p < count]


def build(src, out_dir, level, pages=None, seed=1):
    """Create the degraded PDF and its reference; return both paths. / Tạo PDF bị làm xấu cùng bản chuẩn; trả cả hai đường dẫn."""
    spec, rng = LEVELS[level], random.Random(seed)
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = f"{src.stem}.{level}"
    target = pymupdf.open()
    truth = {}
    with pymupdf.open(src) as source:
        for number, index in enumerate(parse_pages(pages, len(source)), 1):
            page = source[index]
            pix = page.get_pixmap(dpi=spec["dpi"])
            jpeg = degrade_image(Image.frombytes("RGB", (pix.width, pix.height), pix.samples), spec, rng)
            new = target.new_page(width=page.rect.width, height=page.rect.height)
            new.insert_image(new.rect, stream=jpeg)
            # Page numbers restart at 1 in the new file. / Số trang đánh lại từ 1 trong tệp mới.
            truth[str(number)] = dict(text=page.get_text("text", sort=True))
    pdf_path = out_dir / f"{stem}.pdf"
    target.save(pdf_path)
    target.close()
    sha = hashlib.sha256(pdf_path.read_bytes()).hexdigest()
    reference = dict(k=3, metadata=dict(source=pdf_path.name, sha256=sha, pages=len(truth), level=level, spec=spec,
                                        transcription=f"Text layer of {src.name}, no manual check / Lớp chữ của {src.name}, chưa duyệt tay"),
                     ocr={sha: truth}, documents=[], queries=[], retrieval={})
    ref_path = out_dir / f"{stem}.reference.json"
    ref_path.write_text(json.dumps(reference, ensure_ascii=False, indent=1), encoding="utf-8")
    return pdf_path, ref_path


def main():
    """Parse options and write one degraded PDF with its reference. / Đọc tùy chọn rồi ghi một PDF bị làm xấu cùng bản chuẩn."""
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("source", type=Path)
    p.add_argument("out_dir", type=Path)
    p.add_argument("--level", choices=LEVELS, default="medium")
    p.add_argument("--pages")
    p.add_argument("--seed", type=int, default=1)
    a = p.parse_args()
    pdf, ref = build(a.source, a.out_dir, a.level, a.pages, a.seed)
    print(pdf, ref, sep="\n")


if __name__ == "__main__":
    main()
