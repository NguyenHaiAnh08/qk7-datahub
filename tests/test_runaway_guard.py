"""A looping generation stops; long valid answers do not (Q073: 120,915 spaces after the claim).
Lượt sinh lặp bị dừng; câu trả lời dài hợp lệ không bị cắt (Q073: 120.915 dấu cách sau ý)."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))
sys.path.insert(0, str(ROOT))

import models_local  # noqa: E402
from runaway_guard import Runaway  # noqa: E402


def claim(text, cid=355, quote="Hồ sơ đề nghị gồm các giấy tờ sau"):
    return json.dumps({"text": text, "sources": [{"id": cid, "quote": quote}]}, ensure_ascii=False)


def run(text, size=3):
    # Feed in token-sized pieces like a real stream. / Nạp từng mẩu cỡ token như luồng thật.
    guard = Runaway()
    for at in range(0, len(text), size):
        reason = guard.feed(text[at:at + size])
        if reason:
            return reason, at
    return None, len(text)


def test_long_list_with_same_openings_is_not_stopped():
    # Counter-example: 60 items that all open alike, many [THIẾU], dot leaders, a 5-space gap copied from a source.
    # Phản ví dụ: 60 mục mở đầu giống nhau, nhiều [THIẾU], dấu chấm dẫn, khoảng trống 5 ký tự chép từ nguồn.
    lines = [claim(f"Hồ sơ đề nghị gồm bản sao giấy tờ số {n} của giáo viên.", 355 + n,
                   f"Hồ sơ đề nghị gồm     bản sao giấy tờ số {n} " + "." * 120) for n in range(60)]
    text = "\n".join(lines + ["[THIẾU]"] * 6) + "\n"
    assert run(text) == (None, len(text))


def test_spaces_after_an_early_close_stop_the_generation():
    text = claim("Không tiếp tục cách làm ")[:-30] + " " * 200
    reason, at = run(text)
    assert reason and "khoảng trắng" in reason and at < len(text) - 100


def test_a_repeated_phrase_inside_a_string_stops():
    text = '{"text": "Quy định ' + "về hồ sơ, " * 400
    reason, at = run(text)
    assert reason and "cụm" in reason and at < 1200


def test_the_same_line_three_times_stops():
    line = claim("Hồ sơ gồm đơn đề nghị.") + "\n"
    assert run(line * 2) == (None, len(line) * 2)
    assert "dòng" in run(line * 3)[0]


def test_models_keep_complete_lines_and_close_the_stream(monkeypatch):
    good = [claim("Hồ sơ gồm đơn đề nghị."), claim("Hồ sơ gồm bản sao bằng cấp.")]
    closed = []

    def fake_stream(*_):
        try:
            for piece in "\n".join(good) + "\n" + '{"text": "Không tiếp tục cách làm "' + " " * 5000:
                yield piece, None
        finally:
            closed.append(True)

    monkeypatch.setattr(models_local.llama_runtime, "stream", fake_stream)
    monkeypatch.setattr(models_local, "available", lambda: True)
    monkeypatch.setattr(models_local, "report", lambda *_: None)
    models = models_local.Models(ROOT, "", "fake")
    out = list(models.stream("prompt", None))
    assert out == good                         # The unfinished line is dropped. / Bỏ dòng dở.
    assert closed == [True]                    # HTTP stream closed at once. / Đóng luồng ngay.
    assert models.last_stop.startswith("vòng lặp")
