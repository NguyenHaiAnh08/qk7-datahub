"""Wrong-answer report storage and export. / Lưu và xuất báo cáo trả lời sai."""
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app_server import feedback_store  # noqa: E402


def test_reports_are_stored_once_per_answer_and_exported_as_json_lines(tmp_path):
    assert feedback_store.count(tmp_path) == 0 and feedback_store.export(tmp_path) == b""
    fields = dict(user="local", question="Có bao nhiêu công trình xanh?", answer="Thưa đồng chí, 1.200.", model="qwen3.5/4b")
    assert feedback_store.record(tmp_path, job="a1", note="Thiếu đơn vị", **fields) == 1
    # Reporting the same answer again only updates the note. / Báo lại cùng câu trả lời chỉ cập nhật ghi chú.
    assert feedback_store.record(tmp_path, job="a1", note="x" * 5000, **fields) == 1
    assert feedback_store.record(tmp_path, job="b2", **fields) == 2
    rows = [json.loads(line) for line in feedback_store.export(tmp_path).decode("utf-8").splitlines()]
    assert [row["note"] for row in rows] == ["x" * feedback_store.NOTE_LIMIT, ""]
    assert rows[0]["question"] == fields["question"] and rows[0]["model"] == "qwen3.5/4b"


def test_unfinished_answers_cannot_be_reported(tmp_path):
    with pytest.raises(ValueError):
        feedback_store.record(tmp_path, user="local", job="c3", question="Hỏi?", answer="  ", model=None)
