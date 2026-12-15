"""Reading order reuses the layout pass; no extra model loads. / Thứ tự đọc dùng lại lượt bố cục; không nạp thêm model."""
from Luong1_Nap_Tai_Lieu.page_extract import _order_text


class Vision:
    """Records which reader would load. / Ghi lại bộ đọc nào sẽ được nạp."""
    def __init__(self):
        self.config, self.calls = {}, []

    def optional_read(self, name, operation, *args):
        self.calls.append(args[0])
        return [dict(text="vl text")]

    def read_choice(self, choice, image):
        return []


LAYOUT = [dict(text="Tiêu đề"), dict(text=""), dict(text="Đoạn một")]


def test_auto_order_reuses_layout_without_models():
    vision = Vision()
    assert _order_text(vision, "auto", LAYOUT, "p.png") == "Tiêu đề\nĐoạn một"
    assert _order_text(vision, "local", LAYOUT, "p.png") == "Tiêu đề\nĐoạn một"
    assert vision.calls == []


def test_auto_order_without_layout_keeps_order():
    vision = Vision()
    assert _order_text(vision, "auto", [], "p.png") is None and vision.calls == []


def test_explicit_reader_and_off():
    vision = Vision()
    assert _order_text(vision, "vl", LAYOUT, "p.png") == "vl text" and vision.calls == ["vl"]
    assert _order_text(vision, "off", LAYOUT, "p.png") is None
