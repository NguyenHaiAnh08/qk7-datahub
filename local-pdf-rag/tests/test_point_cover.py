"""Points after a lead-in are all answered. / Mọi ý sau câu dẫn đều được trả lời."""
import json
import sqlite3
import sys
import types
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van")]

from point_cover import cover_points  # noqa: E402

LEAD = "Nhiều vấn đề đặt ra yêu cầu xây dựng quốc gia biển mạnh:"
ROWS = [(65, LEAD, "a"), (66, "Thứ nhất, vị trí địa chiến lược. Biển rộng hơn 1 triệu km².", "b"),
        (67, "Dư địa trên đất liền tiệm cận giới hạn.", "b"), (68, "Thứ hai, đổi mới quản trị quốc gia.", "c"),
        (69, "Chuyển mạnh sang quản trị biển hiện đại.", "c"), (70, "Thứ ba, cạnh tranh chiến lược trên biển.", "d")]


def store():
    """A tiny chunk table. / Bảng đoạn nhỏ."""
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks (id INTEGER, version INTEGER, raw TEXT, evidence TEXT)")
    for cid, raw, parent in ROWS:
        db.execute("INSERT INTO chunks VALUES (?, 1, ?, ?)",
                   (cid, raw, json.dumps({"section_path": ["I."], "parent_id": parent})))
    return types.SimpleNamespace(db=db)


def make(line):
    """Stand-in verifier: text and cited ids. / Bộ xác minh giả: chữ và ID được dẫn."""
    claim = json.loads(line)
    return claim["text"], {}, [source["id"] for source in claim["sources"]]


def test_missing_points_are_answered_with_their_opening_statement_in_order():
    merged = ("Lead và vài ý. [65][67][70]", {}, [65, 67, 70])
    other = ("Ý khác. [90]", {}, [90])
    lines, claims = cover_points(store(), [65, 66, 67, 68, 69, 70, 90], ["m", "o"], [merged, other], make)
    assert [claim[2] for claim in claims] == [[65], [66], [68], [70], [90]]
    assert claims[1][0] == "Thứ nhất, vị trí địa chiến lược."
    assert len(lines) == len(claims) and lines[-1] == "o"


def test_a_model_answer_citing_every_point_is_kept():
    written = [("Dẫn. [65]", {}, [65]), ("Ý một. [66]", {}, [66]), ("Ý hai. [68]", {}, [68]), ("Ý ba. [70]", {}, [70])]
    lines, claims = cover_points(store(), [65, 66, 67, 68, 69, 70], list("abcd"), written, make)
    assert claims == written and lines == list("abcd")


def test_a_closing_paragraph_after_the_points_is_not_a_point():
    kho = store()
    kho.db.execute("INSERT INTO chunks VALUES (71, 1, 'Trên cơ sở đó, Bộ Chính trị ban hành Nghị quyết.', ?)",
                   (json.dumps({"section_path": ["I."], "parent_id": "e"}),))
    _, claims = cover_points(kho, [65, 66, 68, 70, 71], ["m"], [("Lead. [65]", {}, [65])], make)
    assert [claim[2] for claim in claims] == [[65], [66], [68], [70]]


NESTED = [(146, "Nghị quyết bao gồm 5 nhóm quan điểm chỉ đạo và 9 nhóm nhiệm vụ như sau:", "III."),
          (147, "1. Về các nhóm quan điểm chỉ đạo", "1."),
          (148, "Quan điểm thứ nhất - Xác định vai trò của biển:", "1."), (149, "- Biển là chiến lược lâu dài.", "1."),
          (150, "- Quản trị biển hiện đại.", "1."), (151, "Quan điểm thứ hai - Đổi mới tư duy:", "1."),
          (152, "5", "1."), (153, "- Chuyển mạnh sang quản trị biển.", "1."),
          (154, "Quan điểm thứ ba - Khoa học công nghệ:", "1."), (155, "- Làm chủ công nghệ biển.", "1."),
          (156, "2. Về các nhóm mục tiêu", "2."),
          (203, "Nghị quyết đề ra 9 nhóm nhiệm vụ, giải pháp lớn, bao gồm:", "3."),
          (204, "(1) Tăng cường sự lãnh đạo của Đảng.", "3."), (205, "(2) Hoàn thiện thể chế.", "3."),
          (206, "(3) Huy động nguồn lực.", "3."), (207, "4. Về tổ chức thực hiện", "4.")]


def nested_store():
    """Chunks whose points sit in the next section, with sub-bullets. / Đoạn có các ý ở mục sau, kèm gạch đầu dòng con."""
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks (id INTEGER, version INTEGER, raw TEXT, evidence TEXT)")
    for cid, raw, path in NESTED:
        db.execute("INSERT INTO chunks VALUES (?, 1, ?, ?)", (cid, raw, json.dumps({"section_path": [path]})))
    return types.SimpleNamespace(db=db)


def test_points_announced_at_a_section_end_are_read_from_the_next_section_at_their_top_level():
    prompt = [cid for cid, _, _ in NESTED]
    lines, claims = cover_points(nested_store(), prompt, ["m"], [("Lead. [146]", {}, [146])], make,
                                 "3 nhóm quan điểm chỉ đạo là gì?")
    assert [claim[2] for claim in claims] == [[146], [148], [151], [154]]


def test_numbered_points_in_parentheses_are_points():
    prompt = [cid for cid, _, _ in NESTED]
    model = ("(1) Tăng cường lãnh đạo. [204]", {}, [204])
    _, claims = cover_points(nested_store(), prompt, ["a", "b"], [("Dẫn. [203]", {}, [203]), model], make,
                             "Nghị quyết đề ra bao nhiêu nhóm nhiệm vụ, gồm những gì?")
    assert [claim[2] for claim in claims] == [[203], [204], [205], [206]]
    assert claims[1] is model


def test_a_section_heading_leads_its_points_and_repeated_model_lines_are_replaced():
    prompt = [cid for cid, _, _ in NESTED if cid != 146]
    rejects_headings = lambda line: None if json.loads(line)["text"].startswith("1. ") else make(line)  # noqa: E731
    messy = [("Quan điểm thứ nhất và thứ hai. [147][148][151]", {}, [147, 148, 151]),
             ("Thưa đồng chí, quan điểm thứ ba. [154][155]", {}, [154, 155])]
    _, claims = cover_points(nested_store(), prompt, ["a", "b"], messy, rejects_headings,
                             "3 nhóm quan điểm chỉ đạo là gì?")
    assert [claim[2] for claim in claims] == [[148], [151], [154, 155]]


def test_spoken_ordinals_mark_points_of_their_own_level():
    from list_markers import marker

    assert marker("Một là, khẩn trương rà soát;") == marker("Sáu là, tăng cường kiểm tra;") == "spoken"
    assert marker("Thứ hai, đặt ra yêu cầu mới.") == "ordinal"
    assert marker("Hai lần trong năm, đoàn kiểm tra.") is None


def test_a_detail_inside_one_point_is_not_turned_into_the_whole_list():
    detail = ("Ưu tiên quản trị biển hiện đại. [69]", {}, [69])
    lines, claims = cover_points(store(), [65, 66, 67, 68, 69, 70], ["d"], [detail], make)
    assert claims == [detail] and lines == ["d"]


def test_a_model_line_citing_the_body_of_a_point_stands_for_that_point():
    written = [("Dẫn. [65]", {}, [65]), ("Ý một. [66]", {}, [66]), ("Quản trị biển hiện đại. [69]", {}, [69])]
    _, claims = cover_points(store(), [65, 66, 67, 68, 69, 70], list("abc"), written, make)
    assert [claim[2] for claim in claims] == [[65], [66], [69], [70]]


def test_a_lead_line_carrying_facts_from_outside_the_list_is_kept():
    lead_with_count = ("Giữ nguyên 19 điều, chia thành các nhóm. [60][65]", {}, [60, 65])
    _, claims = cover_points(store(), [60, 65, 66, 67, 68, 69, 70], ["a"], [lead_with_count], make)
    assert claims[0] == lead_with_count and [claim[2] for claim in claims[1:]] == [[66], [68], [70]]
