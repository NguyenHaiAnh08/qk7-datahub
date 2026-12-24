"""Event-set points in time answer when-questions (ND16) / Mốc thời gian theo sự kiện trả lời câu hỏi thời điểm (ND16)."""
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))
sys.path.insert(0, str(ROOT))

from query_plan import claim_relevant

EFFECT = "Nghị định này có hiệu lực thi hành kể từ ngày nào?"


def relevant(question, text, *rows):
    """claim_relevant for `text` citing row 1; further rows are other evidence in the prompt.
    claim_relevant cho `text` dẫn hàng 1; các hàng sau là bằng chứng khác trong prompt."""
    table = {i: {"raw": raw} for i, raw in enumerate(rows, 1)}
    return claim_relevant(question, (text + " [1]", {}, [1]), table)


@pytest.mark.parametrize("question, text", [
    (EFFECT, "Nghị định này có hiệu lực thi hành kể từ ngày 01 tháng 6 năm 2023."),
    (EFFECT, "Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành."),
    ("Nghị định này có hiệu lực thi hành từ khi nào?", "Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành."),
    ("Thẻ hội viên có giá trị từ ngày nào?", "Thẻ hội viên có giá trị từ ngày cấp."),
    ("Hợp đồng chấm dứt vào ngày nào?", "Hợp đồng chấm dứt sau 30 ngày kể từ ngày thông báo."),
    ("Khi nào phải nộp báo cáo?", "Đơn vị phải nộp báo cáo trước ngày cuối cùng của quý."),
])
def test_the_six_cases_pass_when_the_source_states_the_point(question, text):
    assert relevant(question, text, text)


def test_the_nd16_sentence_itself():
    source = "1. Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành."
    assert relevant(EFFECT, source, source)


def test_a_point_the_cited_source_does_not_state_is_rejected():
    # The model invents the event; the source says something else. / Model tự đặt sự kiện; nguồn nói khác.
    assert not relevant(EFFECT, "Nghị định này có hiệu lực thi hành kể từ ngày công bố.",
                        "Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành.")


@pytest.mark.parametrize("text", [
    "Nghị định này quy định về ngày làm việc của cán bộ.",
    "Nghị định này có hiệu lực thi hành kể từ ngày nào đó.",
    "Nghị định này có hiệu lực đến nay.",
])
def test_a_sentence_only_saying_ngay_is_still_rejected(text):
    assert not relevant(EFFECT, text, text)


def test_a_concrete_date_in_the_cited_source_must_be_given():
    source = "Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành, ngày 15 tháng 5 năm 2023."
    assert not relevant(EFFECT, "Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành.", source)
    assert relevant(EFFECT, "Nghị định này có hiệu lực thi hành kể từ ngày 15 tháng 5 năm 2023.", source)


def test_a_concrete_date_elsewhere_in_the_evidence_must_be_given():
    cited = "Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành."
    other = "Nghị định có hiệu lực thi hành từ ngày 15 tháng 8 năm 2023 theo văn bản đính chính."
    assert not relevant(EFFECT, cited, cited, other)
    # A dated header about something else does not count. / Dòng có ngày nhưng nói chuyện khác không tính.
    assert relevant(EFFECT, cited, cited, "Hà Nội, ngày 15 tháng 5 năm 2023")


def test_the_date_of_another_document_named_in_the_evidence_does_not_count():
    # ND16 chunk 26: it names Decree 93/2015 with its date; that date is not when this decree takes effect.
    # Đoạn 26 của ND16 nêu Nghị định 93/2015 kèm ngày ban hành; ngày đó không phải ngày nghị định này có hiệu lực.
    cited = "1. Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành."
    other = ("3. Doanh nghiệp đã được công nhận theo quy định tại Nghị định số 93/2015/NĐ-CP ngày 15 tháng 10 năm 2015 "
             "của Chính phủ thì thực hiện chính sách quy định tại Nghị định này đến hết thời hạn 3 năm.")
    assert relevant(EFFECT, cited, cited, other)
    # The same document words with the asked matter and a date still require the date.
    # Cùng từ chỉ văn bản mà có điều được hỏi kèm ngày thì vẫn phải nêu ngày.
    assert not relevant(EFFECT, cited, cited, "Nghị định số 93/2015/NĐ-CP có hiệu lực từ ngày 01 tháng 12 năm 2015.")
