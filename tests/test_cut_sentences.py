"""A sentence the model stops where its chunk stops mid-sentence is carried on into the next chunk, or cut back to its
last whole clause and marked unfinished; a chunk ending on a name or a heading is left alone. Texts are verbatim chunks.
Câu model dừng đúng chỗ đoạn nguồn bị ngắt giữa câu được nối sang đoạn kế, hoặc lùi về vế trọn cuối và đánh dấu chưa
hết; đoạn kết thúc bằng tên hay tiêu đề được giữ nguyên. Chữ là nguyên văn các đoạn trong kho."""
import json
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

import claim_verification  # noqa: E402
from claim_verification import replaced  # noqa: E402
from cut_sentences import goes_on, mended, unfinished  # noqa: E402


def chunk(cid, raw, sentence=None, page=1, version=3):
    evidence = {"sentence_id": sentence} if sentence else {}
    return {"id": cid, "version": version, "page": page, "raw": raw, "evidence": json.dumps(evidence)}


# Cut inside one sentence across a page (A09 / Q159). / Cắt giữa một câu qua trang.
SINH = chunk(100, "(iii) Mô hình phát triển văn hóa, con người toàn diện, hiện đại, sáng tạo, giàu bản sắc và nhân văn; "
                  "(iv) Mô hình phát triển môi trường sinh", "s1", page=4)
THAI = chunk(101, "thái hiện đại, thông minh, bền vững, thích ứng; (v) Mô hình quốc phòng toàn dân, hiện đại, tự chủ, "
                  "thông minh, lưỡng dụng và thích ứng;", "s1", page=5)
# Split into two sentences by ingestion, yet still one sentence (Q083, Q133, Q068_kd, A04).
# Lớp nạp tách làm hai câu nhưng vẫn là một câu.
NAM = chunk(57, "Cương lĩnh xây dựng đất nước trong thời kỳ quá độ chủ nghĩa xã hội năm 1991, bổ sung và phát triển năm",
            "s2")
NAM_NEXT = chunk(58, "2011, Văn kiện các kỳ Đại hội Đảng, các Nghị quyết và Kết luận của Ban Chấp hành Trung ương, "
                     "Bộ Chính trị, Ban Bí thư.", "s3")
BAN = chunk(183, "Sau 8 năm thực hiện Nghị quyết số 36-NQ/TW, ngày 22/10/2018 của Ban", "s4", version=4)
BAN_NEXT = chunk(184, "Chấp hành Trung ương về Chiến lược phát triển bền vững kinh tế biển Việt Nam đến năm 2030, tầm nhìn "
                      "đến năm 2045, nhận thức về vị trí, vai trò của biển được nâng lên rõ rệt; thể chế được hoàn thiện.",
                 "s5", version=4)
DAT = chunk(463, "Tỷ trọng kinh tế xanh đạt 10% GDP; tỷ lệ khu công nghiệp sinh thái đạt", "s6", version=6)
DAT_NEXT = chunk(464, "10%; tỷ trọng năng lượng tái tạo trong tổng cung năng lượng sơ cấp đạt tối thiểu 26,1%.", "s7",
                 version=6)
TU = chunk(19, "(3) Nghị quyết về Đổi mới mô hình phát triển Việt Nam được xây dựng trên cơ sở bám sát chủ trương, quan "
               "điểm chỉ đạo của Đảng từ", "s8", version=1)
TU_NEXT = chunk(20, "Cương lĩnh xây dựng đất nước trong thời kỳ quá độ lên chủ nghĩa xã hội (bổ sung, phát triển năm 2011) "
                    "đến các văn kiện Đại hội Đảng; các nghị quyết, kết luận của Ban Chấp hành Trung ương.", "s9", version=1)
# Chunks ending on a name or a heading, followed by a new row, item or heading: never joined.
# Đoạn kết thúc bằng tên hay tiêu đề, sau đó là hàng, ý hay tiêu đề mới: không bao giờ nối.
TUC = chunk(24, "09h25 - 10h00 (35 phút) | Chuyên đề “Nghị quyết về quan điểm, định hướng, sửa đổi Luật đất đai và các "
                "luật có liên quan” | Đồng chí Phạm Gia Túc Ủy viên Bộ Chính trị, Phó Thủ tướng Thường trực Chính phủ",
            version=2)
TUC_NEXT = chunk(25, "Chuyên đề “Kết luận về bảo vệ môi trường và chủ động ứng phó với biến đổi khí hậu trong thời kỳ mới”",
                 version=2)
TO_QUOC = chunk(228, "- Xây dựng và phát triển Việt Nam trở thành quốc gia biển mạnh là chiến lược phát triển đất nước lâu "
                     "dài, gắn chặt với sự nghiệp xây dựng và bảo vệ Tổ quốc", "s10", version=4, page=4)
TO_QUOC_NEXT = chunk(229, "- Việt Nam phải có nền quản trị biển hiện đại; kinh tế biển phát triển.", "s11", version=4,
                     page=4)
DIEM_CAU = chunk(552, "Thưa: Toàn thể các đồng chí đại biểu tham dự Hội nghị tại các điểm cầu", "s12", version=7)
DIEM_CAU_NEXT = chunk(553, "Hội nghị lần thứ 3 Ban Chấp hành Trung ương Đảng khóa XIV đã thảo luận, thông qua một số chủ "
                           "trương.", "s13", version=7)
BUON_DON = chunk(36, " | 4. Xã Buôn Đôn", version=5, page=7)
BUON_DON_NEXT = chunk(37, "18. LÂM ĐỒNG | 1. Xã Đắk Wil 2. Xã Thuận An", version=5, page=7)
ALL = [SINH, THAI, NAM, NAM_NEXT, BAN, BAN_NEXT, DAT, DAT_NEXT, TU, TU_NEXT, TUC, TUC_NEXT, TO_QUOC, TO_QUOC_NEXT,
       DIEM_CAU, DIEM_CAU_NEXT, BUON_DON, BUON_DON_NEXT]
SCOPE = {v: {"name": f"tai_lieu_{v}.pdf", "doc": f"d{v}"} for v in range(1, 8)}


class Kho:
    """Reads only the chunks it holds, in scope. / Chỉ đọc các đoạn nó có, trong phạm vi."""
    def __init__(self, held):
        self.held = {row["id"]: row for row in held}
        self.db = types.SimpleNamespace(execute=lambda *a: [])

    def chunks(self, ids, scope):
        return {cid: dict(self.held[cid]) for cid in ids if cid in self.held and self.held[cid]["version"] in scope}

    def snapshot(self, ids):
        return SCOPE, {cid: dict(self.held[cid]) for cid in ids if cid in self.held}


def claim_of(text, row):
    """A published claim quoting `row` as the model wrote it, its own period added. / Ý đã phát, model tự thêm dấu chấm."""
    return (f"{text} [{row['id']}]", {str(row["id"]): (("document", row["version"]), "x.pdf", (row["page"],))}, [row["id"]])


def mend(text, row, held=ALL):
    """The mended claim of one sentence citing `row`. / Ý đã sửa của một câu dẫn `row`."""
    kho = Kho(held)
    rows = {row["id"]: dict(row)}
    return mended(kho, [claim_of(text, row)], (SCOPE, rows))[0], rows


@pytest.mark.parametrize("text, row, ending", [
    ("Mô hình phát triển môi trường sinh.", SINH, "Mô hình phát triển môi trường sinh thái hiện đại, thông minh, bền vững, "
                                                 "thích ứng."),
    ("Cương lĩnh năm 1991, bổ sung và phát triển năm.", NAM, "bổ sung và phát triển năm 2011, Văn kiện các kỳ Đại hội "
                                                           "Đảng, các Nghị quyết và Kết luận của Ban Chấp hành Trung "
                                                           "ương, Bộ Chính trị, Ban Bí thư."),
    ("Sau 8 năm thực hiện Nghị quyết số 36-NQ/TW, ngày 22/10/2018 của Ban.", BAN, "của Ban Chấp hành Trung ương về "
                                                                                 "Chiến lược phát triển bền vững"),
    ("Tỷ lệ khu công nghiệp sinh thái đạt.", DAT, "tỷ lệ khu công nghiệp sinh thái đạt 10%."),
    ("Nghị quyết được xây dựng trên cơ sở bám sát chủ trương, quan điểm chỉ đạo của Đảng từ.", TU,
     "chỉ đạo của Đảng từ Cương lĩnh xây dựng đất nước trong thời kỳ quá độ lên chủ nghĩa xã hội (bổ sung, phát triển "
     "năm 2011) đến các văn kiện Đại hội Đảng."),
])
def test_a_cut_sentence_is_carried_on_to_its_full_stop(text, row, ending):
    mended_claim, rows = mend(text, row)
    line, sources, ids = mended_claim
    following = row["id"] + 1
    assert ending.split(" ", 1)[1] in line or ending in line
    assert line.endswith(f"[{row['id']}][{following}]") and ids == [row["id"], following]
    # The joined chunk is cited and readable like any other. / Đoạn được nối được dẫn và đọc được như mọi đoạn khác.
    assert str(following) in sources and following in rows and not unfinished(line)


@pytest.mark.parametrize("text, row", [
    ("Đồng chí Phạm Gia Túc, Phó Thủ tướng Thường trực Chính phủ.", TUC),            # Table row, no sentence. / Hàng bảng.
    ("Phát triển quốc gia biển mạnh gắn chặt với sự nghiệp xây dựng và bảo vệ Tổ quốc.", TO_QUOC),   # List item. / Ý.
    ("Toàn thể các đồng chí đại biểu tham dự Hội nghị tại các điểm cầu.", DIEM_CAU),  # Salutation. / Lời chào.
    ("Xã Buôn Đôn.", BUON_DON),                                                       # Table cell. / Ô bảng.
])
def test_a_chunk_ending_on_a_name_or_heading_is_left_alone(text, row):
    claim = claim_of(text, row)
    assert mended(Kho(ALL), [claim], (SCOPE, {row["id"]: dict(row)}))[0] is claim


def test_only_the_rule_joins_not_a_missing_period():
    # Same page and version, but nothing says the sentence goes on. / Cùng trang, nhưng không gì cho thấy câu còn tiếp.
    assert not goes_on(TUC, TUC_NEXT) and not goes_on(TO_QUOC, TO_QUOC_NEXT) and not goes_on(DIEM_CAU, DIEM_CAU_NEXT)
    # A chunk that ends its sentence never goes on. / Đoạn đã kết câu thì không chạy tiếp.
    assert not goes_on(NAM_NEXT, chunk(59, "và các văn bản khác.", "s3"))
    # Another document or a page further on never continues. / Tài liệu khác hoặc trang xa hơn thì không nối.
    assert not goes_on(SINH, dict(THAI, version=9)) and not goes_on(SINH, dict(THAI, page=7))


def test_a_sentence_that_ends_earlier_is_left_alone():
    claim = claim_of("Tỷ trọng kinh tế xanh đạt 10% GDP.", DAT)
    assert mended(Kho(ALL), [claim], (SCOPE, {DAT["id"]: dict(DAT)}))[0] is claim


def test_an_unreadable_continuation_cuts_back_to_the_last_whole_clause():
    """The next chunk is outside the scope: the sentence falls back and is marked unfinished.
    Đoạn kế nằm ngoài phạm vi: câu lùi lại và được đánh dấu chưa hết."""
    text = "Nghị quyết được xây dựng trên cơ sở bám sát chủ trương, quan điểm chỉ đạo của Đảng từ."
    (line, _, ids), _ = mend(text, TU, held=[TU])
    assert line == "Nghị quyết được xây dựng trên cơ sở bám sát chủ trương … [19]" and ids == [19]
    assert unfinished(line)
    # Without a word that cannot end a sentence nothing proves the cut: the line stands.
    # Không có chữ không thể kết câu thì không gì chứng minh câu bị cắt: giữ nguyên dòng.
    claim = claim_of("Mô hình phát triển môi trường sinh.", SINH)
    assert mended(Kho([SINH]), [claim], (SCOPE, {SINH["id"]: dict(SINH)}))[0] is claim


def test_verify_lines_publishes_the_whole_sentence_as_the_models_own():
    """End to end: the mended line still reads as the model's sentence, not a quote standing in.
    Trọn luồng: dòng đã sửa vẫn được coi là câu của model, không phải trích dẫn thay thế."""
    question = "Tỷ lệ khu công nghiệp sinh thái đạt bao nhiêu?"
    text = "Tỷ trọng kinh tế xanh đạt 10% GDP; tỷ lệ khu công nghiệp sinh thái đạt."
    line = json.dumps({"text": text, "sources": [{"id": 463, "quote": DAT["raw"]}]}, ensure_ascii=False)
    lines, claims, _, snapshot = claim_verification.verify_lines(
        Kho(ALL), [line], [463], {463}, a=types.SimpleNamespace(image=None), q=question, mode="search", overview=False,
        purpose_ids=[], parts=(question,), kinds=("detail",), editor=None)
    assert claims[0] and "sinh thái đạt 10%." in claims[0][0] and claims[0][2] == [463, 464]
    assert not replaced(lines[0], claims[0]) and 464 in snapshot[1]
