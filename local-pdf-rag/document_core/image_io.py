"""Local image export for optional layout helpers; not used by the OCR adapter. / Xuất ảnh cục bộ cho bộ đọc bố cục tùy chọn; adapter OCR không dùng."""
def save_image(image, path, *args, **kwargs):
    image.save(path, *args, **kwargs)
