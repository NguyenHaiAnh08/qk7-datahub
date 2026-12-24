"""A listed point carries its lead-in's subject (Q073 class), never another list's.
Ý trong danh sách mang theo chủ đề câu dẫn của nó (lớp lỗi Q073), không bao giờ mượn của danh sách khác."""
import json
import sqlite3
import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))
sys.path.insert(0, str(ROOT))

from list_items import lists  # noqa: E402
from missing_retry import narrowed  # noqa: E402
from query_plan import answers_about  # noqa: E402

QUESTION = "Hồ sơ dự tuyển giáo viên phải đáp ứng những yêu cầu nào?"
CHUNKS = {
    10: "Hồ sơ dự tuyển giáo viên phải đáp ứng ba yêu cầu:",
    11: "Thứ nhất, có bằng tốt nghiệp đại học sư phạm phù hợp với môn dạy.",
    12: "Thứ hai, nộp đủ giấy khám sức khỏe còn thời hạn sáu tháng.",
    13: "Thứ ba, có chứng chỉ ngoại ngữ bậc hai trở lên.",
    14: "Phòng học của trường phải bảo đảm các điều kiện sau:",
    15: "Thứ nhất, đủ ánh sáng tự nhiên vào ban ngày.",
    16: "Thứ hai, bàn ghế đúng kích thước theo lứa tuổi.",
}
SCOPE = {1: {"name": "tai-lieu-1.pdf"}}
ROWS = {cid: {"raw": raw, "version": 1, "evidence": json.dumps({"section_path": []})} for cid, raw in CHUNKS.items()}


def store():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks (id INTEGER PRIMARY KEY, version INTEGER, raw TEXT, evidence TEXT)")
    db.executemany("INSERT INTO chunks VALUES (?, ?, ?, ?)",
                   [(cid, 1, row["raw"], row["evidence"]) for cid, row in ROWS.items()])
    return SimpleNamespace(db=db)


def claims(*ids):
    return [(CHUNKS[cid], {}, [cid]) for cid in ids]


def test_lists_maps_each_lead_in_to_its_own_points():
    assert lists(store(), CHUNKS) == {10: [11, 12, 13], 14: [15, 16]}
    # Only points that reached the prompt; no store, no lists. / Chỉ ý có trong prompt; không có kho thì rỗng.
    assert lists(store(), [10, 12]) == {10: [12]}
    assert lists(None, CHUNKS) == {}


def test_points_alone_answer_through_their_lead_in():
    found = lists(store(), CHUNKS)
    assert not answers_about(QUESTION, claims(11, 12, 13), SCOPE, ROWS)
    assert answers_about(QUESTION, claims(11, 12, 13), SCOPE, ROWS, lists=found)
    # The lead-in with its points answers as before. / Câu dẫn cùng các ý vẫn trả lời như trước.
    assert answers_about(QUESTION, claims(10, 11, 12, 13), SCOPE, ROWS)


def test_points_of_another_list_are_still_rejected():
    found = lists(store(), CHUNKS)
    assert not answers_about(QUESTION, claims(15, 16), SCOPE, ROWS, lists=found)


def test_a_lead_in_not_in_the_prompt_lends_nothing():
    # Points whose lead-in did not reach the prompt stay on their own words. / Ý có câu dẫn ngoài prompt chỉ dựa chữ của chính nó.
    found = lists(store(), [11, 12, 13])
    assert found == {}
    assert not answers_about(QUESTION, claims(11, 12, 13), SCOPE, ROWS, lists=found)


def context():
    return [{"tài liệu": "tai-lieu-1.pdf", "trang": 1,
             "đoạn": [{"id": cid, "text": raw} for cid, raw in CHUNKS.items()]}]


def ids(groups):
    return [item["id"] for group in groups for item in group["đoạn"]]


def test_a_kept_lead_in_brings_its_points_into_the_retry():
    found = lists(store(), CHUNKS)
    # Word overlap alone keeps only the lead-in. / Chỉ đếm từ trùng thì chỉ giữ câu dẫn.
    assert ids(narrowed([QUESTION], context())) == [10]
    assert ids(narrowed([QUESTION], context(), lists=found)) == [10, 11, 12, 13]
    # Points the answer already used are not asked again. / Ý câu trả lời đã dùng không hỏi lại.
    assert ids(narrowed([QUESTION], context(), used={11}, lists=found)) == [10, 12, 13]
