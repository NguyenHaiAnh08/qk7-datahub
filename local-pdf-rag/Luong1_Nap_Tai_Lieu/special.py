"""Reread difficult regions locally while retaining original page coordinates. / Đọc lại vùng khó bằng dịch vụ OCR nội bộ và giữ tọa độ từ trang gốc."""
import subprocess
import tempfile
from pathlib import Path
from functools import lru_cache


def reading_order(text, regions):
    # Normalize whitespace and casefold both readings before locating text regions. / Gộp khoảng trắng và dùng casefold ở cả hai phía trước khi tìm vị trí vùng chữ.
    full = " ".join(text.casefold().split())
    positions = []
    for r in regions:
        needle = " ".join(r["text"].casefold().split())
        pos = full.find(needle)
        # Only unique occurrences locate regions; repeated or missing phrases keep their position. / Chỉ một lần xuất hiện mới xác định được vị trí. Cụm lặp hoặc không tìm thấy giữ chỗ cũ.
        positions.append(pos if pos >= 0 and full.count(needle) == 1 else None)
    # Reorder only confidently matched regions; preserve table cells and coordinates. / Chỉ đổi vị trí các vùng nhận diện chắc chắn, giữ nguyên ô bảng và tọa độ.
    matched = iter(r for _, r in sorted(((p, r) for p, r in zip(positions, regions)
                                         if p is not None), key=lambda pair: pair[0]))
    return [next(matched) if p is not None else r for p, r in zip(positions, regions)]


@lru_cache(maxsize=1)
def local_model(engine, path):
    """Load the local OXR checkpoint once. / Nạp checkpoint OXR cục bộ một lần."""
    import torch

    device = "cuda" if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] >= 3*1024**3 else "cpu"
    options = dict(local_files_only=True, dtype=torch.bfloat16, device_map=device)
    from transformers.dynamic_module_utils import get_class_from_dynamic_module

    # Load local config and model together so Siglip2 registers its type correctly. / Nạp config và model từ cùng module cục bộ để lớp Siglip2 tự đăng ký đúng kiểu.
    model_class = get_class_from_dynamic_module('modeling_oxr.OXR', str(path), local_files_only=True)
    config = model_class.config_class.from_pretrained(path, local_files_only=True)
    config.name_or_path = str(path)
    return None, model_class.from_pretrained(path, config=config, **options).eval()


def local_read(engine, root, image, max_tokens=384):
    """Use local checkpoints and each model's own image processor. / Dùng checkpoint cục bộ, chuyển ảnh theo bộ xử lý của từng model."""
    import torch
    from PIL import Image

    path = root / {"oxr":"OXR-1.0"}[engine]
    processor, model = local_model(engine, path)
    with Image.open(image) as original:
        pixels = original.convert("RGB")
    pixels.thumbnail((1250, 1250))
    prompt = ("Transcribe this document in natural reading order as Markdown. "
              "Preserve original text and format tables without inventing values.")
    message = [{"role":"user","content":[{"type":"image","image":pixels},{"type":"text","text":prompt}]}]
    with torch.inference_mode():
        inputs, values, grids = model.preprocess_inputs(message)
        tokens = model.generate(inputs=inputs.to(model.device), pixel_values=values.to(model.device, model.dtype),
                                 grid_thws=grids.to(model.device), max_new_tokens=max_tokens, max_time=35, do_sample=False)
        return model.text_tokenizer.decode(tokens[0], skip_special_tokens=True).strip()


def table_read(image, port):
    """Call OXR through its official loopback CLI to keep documents local. / Gọi OXR qua CLI chính thức trên loopback để giữ tài liệu trong máy."""
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run(["somark", "--base-url", f"http://127.0.0.1:{int(port)}/api/v1",
                        "--api-key", "local", "parse", str(image), "--formats", "md",
                        "--out", folder], check=True, timeout=600, stdout=subprocess.DEVNULL)
        # Search CLI-created subfolders; require exactly one Markdown result for the submitted image. / Tìm cả thư mục con do CLI tạo. Cần đúng một kết quả Markdown cho ảnh đã gửi.
        files = list(Path(folder).rglob("*.md"))
        if len(files) != 1:
            raise ValueError("OXR chưa trả được một bản đọc vùng")
        # Coordinates cover the entire input image, hence the entire table crop. / Tọa độ phủ toàn ảnh đầu vào, tức toàn vùng cắt đối với lời gọi đọc bảng.
        return [dict(text=files[0].read_text(encoding="utf-8"), box=[0,0,1,1],
                     engine="oxr", score=.85, kind="table")]
