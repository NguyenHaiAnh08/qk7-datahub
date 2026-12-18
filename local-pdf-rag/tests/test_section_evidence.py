"""Evidence gathered by section. / Bằng chứng thu gom theo mục."""
import json
import sqlite3
import sys
import types
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van")]

import section_evidence  # noqa: E402

VIEWS = [
    (10, 1, "1. Về một mục khác", "1."), (11, 1, "Nội dung mục khác.", "1."),
    (145, 4, "III. Những nội dung cơ bản của Nghị quyết", "III."),
    (146, 4, "Nghị quyết bao gồm 5 nhóm quan điểm chỉ đạo và 9 nhóm nhiệm vụ như sau:", "III."),
    (147, 4, "1. Về 5 nhóm quan điểm chỉ đạo", "1."),
    (148, 4, "Quan điểm thứ nhất - Xác định vai trò của biển:", "1."), (149, 4, "- Biển là chiến lược lâu dài.", "1."),
    (150, 4, "Quan điểm thứ hai - Đổi mới tư duy:", "1."), (151, 5, "5", "1."),
    (152, 5, "- Chuyển mạnh sang quản trị biển.", "1."),
    (153, 5, "2. Về các nhóm mục tiêu", "2."), (154, 5, "Đến năm 2030 biển mạnh.", "2."),
    (202, 6, "3. Về các nhóm nhiệm vụ, giải pháp", "3."),
    (203, 6, "Nghị quyết đề ra 9 nhóm nhiệm vụ, giải pháp lớn, bao gồm:", "3."),
    (204, 6, "(1) Tăng cường sự lãnh đạo của Đảng.", "3."), (205, 6, "(2) Hoàn thiện thể chế.", "3."),
    (206, 6, "(3) Huy động nguồn lực.", "3."), (207, 6, "4. Về tổ chức thực hiện", "4."),
]


def store():
    """A small chunk table with sections. / Bảng đoạn nhỏ có mục."""
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks (id INTEGER, version INTEGER, page INTEGER, raw TEXT, evidence TEXT)")
    for cid, page, raw, path in VIEWS:
        db.execute("INSERT INTO chunks VALUES (?, 1, ?, ?, ?)", (cid, page, raw, json.dumps({"section_path": [path]})))
    return types.SimpleNamespace(db=db)


def item(cid):
    """A checked item for a chunk. / Mục đã kiểm tra cho một đoạn."""
    page, raw = next((page, raw) for i, page, raw, _ in VIEWS if i == cid)
    return dict(id=cid, version=1, page=page, text=raw)


def plan(monkeypatch, hits, question, kinds):
    monkeypatch.setattr(section_evidence, "check_evidence", lambda _kho, rows: ([dict(row) for row in rows], None))
    return section_evidence.gather_sections(store(), [item(cid) for cid in hits], question, kinds)


def test_a_lead_in_closing_its_section_brings_the_next_section_without_page_numbers(monkeypatch):
    found = plan(monkeypatch, [146], "5 nhóm quan điểm chỉ đạo trong xây dựng quốc gia biển mạnh là gì?", ("list",))
    focus = {entry["id"] for entry in found if entry.get("focus")}
    assert focus == {146, 147, 148, 149, 150, 152}
    assert [entry["id"] for entry in found][:6] == [146, 147, 148, 149, 150, 152]


def test_a_numbered_list_section_is_loaded_whole(monkeypatch):
    found = plan(monkeypatch, [203, 205], "Nghị quyết đề ra bao nhiêu nhóm nhiệm vụ, giải pháp lớn, gồm những gì?",
                 ("numeric", "list"))
    assert [entry["id"] for entry in found if entry.get("focus")] == [202, 203, 204, 205, 206]


def test_a_single_fact_question_keeps_its_hits_and_marks_the_top_ones(monkeypatch):
    found = plan(monkeypatch, [154, 149], "Mục tiêu đến năm 2030 là gì?", ("temporal",))
    assert [entry["id"] for entry in found] == [154, 149]
    assert all(entry.get("focus") for entry in found)


def test_the_section_whose_title_names_the_asked_items_wins_over_many_small_hits(monkeypatch):
    found = plan(monkeypatch, [202, 146, 203, 147, 204, 148, 205],
                 "Nghị quyết có bao nhiêu nhóm quan điểm chỉ đạo và đó là những quan điểm nào?", ("numeric", "list"))
    assert [entry["id"] for entry in found][:6] == [146, 147, 148, 149, 150, 152]


SIGNED = [(800, "Nơi nhận: - Bộ trưởng;", "recipients"), (801, "TRƯỞNG BAN", "signature"), (802, "x.wvxÀà", None),
          (803, "- Các tỉnh ủy, thành ủy;", None), (804, "Trịnh Văn Quyết", None), (805, "- Lưu VT.", None),
          (806, "Trung tướng Trần Minh Đức", None), (807, "BAN TỔ CHỨC HỘI NGHỊ", None)]


def test_a_signer_question_brings_the_signature_title_and_name_lines(monkeypatch):
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks (id INTEGER, version INTEGER, page INTEGER, raw TEXT, evidence TEXT)")
    for cid, raw, role in SIGNED:
        db.execute("INSERT INTO chunks VALUES (?, 2, 9, ?, ?)", (cid, raw, json.dumps({"block_role": role})))
    monkeypatch.setattr(section_evidence, "check_evidence", lambda _kho, rows: ([dict(row) for row in rows], None))
    hit = dict(id=800, version=2, page=9, text=SIGNED[0][1])
    found = section_evidence.signer_items(types.SimpleNamespace(db=db), [hit], "Ai ký Kế hoạch tổ chức Hội nghị?")
    assert [entry["id"] for entry in found] == [801, 804, 806]
    assert section_evidence.signer_items(types.SimpleNamespace(db=db), [hit], "Hội nghị diễn ra khi nào?") == []


def test_signature_lines_count_as_evidence_for_the_signer_ask_only():
    parts = {"Ai ký Kế hoạch?": {1: {"id": 1}}, "Tổng duyệt lúc nào (Ai ký Kế hoạch)?": {2: {"id": 2}}}
    planned = [dict(id=801, signer=True), dict(id=804, signer=True), dict(id=3)]
    section_evidence.attach_signers(parts, planned)
    assert set(parts["Ai ký Kế hoạch?"]) == {1, 801, 804}
    assert set(parts["Tổng duyệt lúc nào (Ai ký Kế hoạch)?"]) == {2}
