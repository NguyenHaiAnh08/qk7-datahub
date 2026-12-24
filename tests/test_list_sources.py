"""A rewrite never ties sources together, and a list is rebuilt only from sources the answer may use.
Câu viết lại không tự nối các nguồn với nhau, và danh sách chỉ được dựng lại từ nguồn câu trả lời được dùng."""
import json
import sqlite3
import sys
import types
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van")]

import claim_verification  # noqa: E402
from list_items import joins, points  # noqa: E402
from point_cover import cover_points  # noqa: E402

SUMMARY = "Quy chế gồm 3 nhóm nguyên tắc, các mục tiêu đến năm 2030 và 4 nhóm biện pháp như sau:"
LEAD = "Quy chế đề ra 4 nhóm biện pháp, bao gồm:"
ITEMS = ["(1) Hoàn thiện quy trình tiếp nhận hồ sơ trực tuyến.", "(2) Nâng cấp kho lưu trữ điện tử của cơ quan.",
         "(3) Đào tạo cán bộ về an toàn dữ liệu.", "(4) Kiểm tra định kỳ việc lưu trữ hồ sơ."]
TARGETS = ["Để đo kết quả, Đề án nêu một số chỉ tiêu chính:", "Tỷ lệ hồ sơ được số hóa đạt 90%.",
           "Tỷ lệ che phủ cây xanh đạt", "35%; tỷ lệ tái chế chất thải đạt 60%.", "Số trường đạt chuẩn tăng thêm 20%."]
ROWS = {5: SUMMARY, 20: LEAD, **{21 + i: text for i, text in enumerate(ITEMS)},
        30: "Hồ sơ được lưu tại kho trung tâm và", 31: "được sao lưu mỗi tuần.",
        **{40 + i: text for i, text in enumerate(TARGETS)}}
SECTION = {5: ["III."], 30: ["IV."], **{cid: ["III.3"] for cid in range(20, 25)}, **{cid: ["V."] for cid in range(40, 45)}}


def store(rows=ROWS):
    """Chunks with sections, and the snapshot verify_lines reads. / Bảng đoạn có mục, và snapshot verify_lines đọc."""
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks (id INTEGER, version INTEGER, page INTEGER, raw TEXT, evidence TEXT)")
    for cid, raw in rows.items():
        db.execute("INSERT INTO chunks VALUES (?, 1, 1, ?, ?)",
                   (cid, raw, json.dumps({"section_path": SECTION.get(cid, ["IV."])})))
    snapshot = ({1: {"name": "quy-che.pdf", "doc": "quy-che"}},
                {cid: {"version": 1, "page": 1, "raw": raw} for cid, raw in rows.items()})
    return types.SimpleNamespace(db=db, snapshot=lambda ids: snapshot)


def line(text, *ids):
    return json.dumps({"text": text, "sources": [{"id": cid, "quote": ROWS[cid]} for cid in ids]}, ensure_ascii=False)


def make(text_line):
    """Stand-in verifier: text and cited ids. / Bộ xác minh giả: chữ và ID được dẫn."""
    claim = json.loads(text_line)
    return claim["text"], {}, [source["id"] for source in claim["sources"]]


# The judge passes the editor's rewrites only, so the model's own wrong sentence stays rejected.
# Bộ xét chỉ duyệt câu bộ biên tập viết lại, nên câu sai của model vẫn bị loại.
REWORDED = "Văn bản nêu rõ: "


def verify(lines, question, judge=lambda doubts: {key for key in doubts if REWORDED in str(key)}, kinds=("detail",),
           rewrite=lambda quote: REWORDED + quote[0].lower() + quote[1:]):
    """verify_lines with an editor that rewrites every quote it is given; (kept claims, quotes sent to rewrite).
    verify_lines với bộ biên tập viết lại mọi trích dẫn nhận được; (ý được giữ, các trích dẫn đã gửi viết lại)."""
    sent = []

    def reword(question, quotes, brief=False):
        sent.extend(quotes)
        return {quote: rewrite(quote) for quote in quotes}
    ids = sorted(ROWS)
    _, claims, _, _ = claim_verification.verify_lines(
        store(), lines, ids, set(ids), a=types.SimpleNamespace(image=None), q=question, mode="search",
        overview=False, purpose_ids=[], parts=(question,), kinds=kinds,
        editor=types.SimpleNamespace(judge=judge, reword=reword))
    return [claim for claim in claims if claim], sent


def test_a_value_cut_from_its_sentence_joins_the_point_above():
    groups = points(store(), 40, TARGETS[0], set(range(40, 45)))
    assert [[cid for cid, _ in group] for group in groups] == [[41], [42, 43], [44]]
    _, claims = cover_points(store(), list(range(40, 45)), ["l"], [("Dẫn. [40]", {}, [40])], make)
    assert ("Tỷ lệ che phủ cây xanh đạt 35%; tỷ lệ tái chế chất thải đạt 60%.", [42, 43]) in [
        (claim[0], claim[2]) for claim in claims]


def test_headings_cells_and_new_markers_never_join():
    assert joins("Tỷ lệ che phủ cây xanh đạt", "35%; tỷ lệ tái chế đạt 60%.")
    assert joins("Hồ sơ được lưu tại kho và", "được sao lưu mỗi tuần.")   # The old lower-case case. / Ca chữ thường cũ.
    for left, right in [("2. Về các chỉ tiêu", "35% hộ dân được hỗ trợ."),     # Numbered heading. / Tiêu đề có số.
                        ("Chỉ tiêu Môi Trường", "35% hộ dân được hỗ trợ."),    # Title-case heading. / Tiêu đề viết hoa.
                        ("Tỷ lệ hỗ trợ | đạt", "40% | 2030"),                  # Table cells. / Ô bảng.
                        ("Mức hỗ trợ tăng đạt", "a) 10% cho hộ nghèo."),       # New marker. / Dấu mục mới.
                        ("Mức thứ hai đạt", "- 20% cho hộ cận nghèo."),
                        ("Tỷ lệ hỗ trợ đạt 30%.", "40% hộ được thăm lại.")]:   # A finished sentence. / Câu đã xong.
        assert not joins(left, right), (left, right)


def test_quotes_the_checks_dropped_are_never_brought_back():
    lead = ("Để đo kết quả, Đề án nêu một số chỉ tiêu chính: [40]", {}, [40])
    dropped = {41, 42, 43}
    _, claims = cover_points(store(), list(range(40, 45)), ["l"], [lead], make, usable=lambda cid: cid not in dropped)
    assert not any(set(claim[2]) & dropped for claim in claims)
    # One usable point is no list to rebuild. / Một ý dùng được thì không phải danh sách để dựng lại.
    assert claims == [lead]
    _, some = cover_points(store(), list(range(40, 45)), ["l"], [lead], make, usable=lambda cid: cid != 41)
    assert [claim[2] for claim in some] == [[40], [42, 43], [44]]
