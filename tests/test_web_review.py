"""Review-card hints on sample data: image-model readings are never preselected, differing cells are marked.
Gợi ý trên thẻ duyệt với dữ liệu mẫu: không chọn sẵn bản model ảnh, đánh dấu ô đọc lại khác."""
import json
from pathlib import Path
import shutil
import subprocess

import pytest

WEB = Path(__file__).resolve().parents[1] / "web"
NODE = shutil.which("node")

CARD = {
    "cells": [{"row": 1, "column": 3, "text": "8523.51.09", "box": [0.4, 0.2, 0.5, 0.3]},
              {"row": 2, "column": 4, "text": "8517.62.48"},
              {"row": 3, "column": 1, "text": "Máy tính"}],
    "disputed_cells": [{"row": 1, "column": 3, "cell_text": "8523.51.09", "box": [0.4, 0.2, 0.5, 0.3],
                        "approximate": True,
                        "readings": [{"text": "8523.51.99", "count": 2, "engine": "retry",
                                      "numbers": [["8523.51.09", "8523.51.99"]]}]},
                       {"row": 9, "column": 9, "cell_text": "x", "readings": [], "approximate": False}],
    "image_cells": [{"row": 2, "column": 4, "text": "8517.62.43", "engine": "image-model"},
                    {"row": 3, "column": 1, "text": "Máy  tính", "engine": "image-model"},
                    {"row": 8, "column": 8, "text": "lạc", "engine": "image-model"}],
}
OPTIONS = [{"text": "số 15", "engine": "image-model"}, {"text": "số 13", "engine": "tesseract"}]

SCRIPT = """
const r=require(process.argv[1]),data=JSON.parse(process.argv[2]);
const notes=r.cellNotes(data.card);
console.log(JSON.stringify({notes,places:notes.map(r.cellPlace),
 first:r.firstOwn(data.options,data.options.map(o=>o.text)),
 only:r.firstOwn([data.options[0]],[data.options[0].text]),
 shared:r.imageOnly(data.options,["13","13"],0),
 diff:r.diffParts("8523.51.09","8523.51.99",[["8523.51.09","8523.51.99"]]),
 plain:r.diffParts("Điều 5","Điều 6",[]),
 empty:r.cellNotes({cells:data.card.cells,disputed_cells:[],image_cells:[]})}));
"""


@pytest.fixture(scope="module")
def result():
    if NODE is None:
        pytest.skip("Node.js chưa cài: bỏ qua kiểm thử logic JavaScript.")
    run = subprocess.run([NODE, "-e", SCRIPT, str(WEB / "ui-review.js"),
                          json.dumps({"card": CARD, "options": OPTIONS})],
                         capture_output=True, text=True, encoding="utf-8", timeout=30, check=True)
    return json.loads(run.stdout)


def test_image_reading_is_never_the_default(result):
    assert result["first"] == 1  # Skips the image reading even when it ranks first. / Bỏ qua dù xếp đầu.
    assert result["only"] == -1  # Alone: nothing is preselected. / Chỉ có một mình: không chọn gì.
    assert result["shared"] is False  # Words OCR also read may be the default. / Chữ OCR cũng đọc ra.


def test_cells_missing_from_table_are_skipped(result):
    assert [n["key"] for n in result["notes"]] == ["1:3", "2:4", "3:1"]
    assert [n["differs"] for n in result["notes"]] == [True, True, False]


def test_approximate_place_is_stated(result):
    assert result["places"][0] == "Vị trí gần đúng: hàng 2, cột 4"
    assert result["places"][1] == "Hàng 3, cột 5"


def test_only_changed_characters_are_marked(result):
    for side, changed in zip(result["diff"], ("0", "9")):
        assert [text for text, differs in side if differs] == [changed]
    assert [text for text, differs in result["plain"][1] if differs] == ["6"]


def test_empty_lists_show_nothing(result):
    assert result["empty"] == []
    script = (WEB / "ui-review.js").read_text(encoding="utf-8")
    # No wording that claims the rest of the table is right. / Không câu nào khẳng định phần còn lại đã đúng.
    for claim in ("không có ô lệch", "bảng đã khớp", "không có lỗi"):
        assert claim not in script.lower()
    assert "innerHTML" not in script
