"""Source cards resolved by agreement between readings / Thẻ nguồn tự giải bằng đồng thuận giữa các bản đọc."""
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, fuse_candidates
from Luong1_Nap_Tai_Lieu.source_layout.vote import ink_mark, vote_choice, word_counts
from Luong1_Nap_Tai_Lieu.vote_source_review import defer_page, review_page

ENGINES = ("primary", "layout", "vl", "native", "retry:region:6")
LEXICON = word_counts(["Ban Tổ chức Trung ương", "Hội nghị Tổ chức Hội nghị", "thực hiện Quyết định này",
                       "các tỉnh ủy, thành ủy, đảng ủy trực thuộc TW"])


def review(*texts):
    """A card with these readings, best score first. / Thẻ có các bản đọc này, điểm cao trước."""
    return dict(status="PENDING", readings=[dict(text=t, engine=ENGINES[i], score=.9 - i * .05)
                                            for i, t in enumerate(texts)])


def card(*texts):
    """One pending physical card / Một thẻ chờ có vùng thật."""
    box = [.1, .1, .9, .2]
    items = [candidate(dict(text=t, box=box, score=.9 - i * .1), ENGINES[i], 1) for i, t in enumerate(texts)]
    regions, reviews = fuse_candidates(items, "SCAN")
    assert [r["status"] for r in reviews] == ["PENDING"]
    return regions, reviews


def test_majority_and_tone_marks_pick_an_existing_reading():
    reading, rule = vote_choice(review("- Các tỉnh ủy, thành ủy, đảng ủy trực thuộc TW,",
                                       "- Các tỉnh ủy, thành ủy, đảng ủy trực thuộc TW,",
                                       "- Các tinh ủy, thành ủy, đáng ủy trực thuộc TW,"), LEXICON)
    assert rule == "vote_majority" and reading["text"].startswith("- Các tỉnh")
    # One reading each: the verified neighbour pairs decide the tone marks. / Mỗi bản một phiếu: cặp từ đã xác minh quyết định dấu.
    reading, rule = vote_choice(review("BAN TÔ CHỨC HỘI NGHỊ", "BAN TỔ CHỨC HỘI NGHỊ", "BAN TÔ CHÚC HỘI NGHỊ"), LEXICON)
    assert (reading["text"], rule) == ("BAN TỔ CHỨC HỘI NGHỊ", "vote_lexicon")


def test_votes_never_beat_doubt():
    # Three engines share an error the verified text does not back. / Ba bộ cùng sai mà văn bản đã xác minh không ủng hộ.
    assert vote_choice(review("I. MỤC ĐÍCH, YÊU CÀU", "I. MỤC ĐÍCH, YÊU CÀU", "I. MỤC ĐÍCH, YÊU CẦU"), set())[0] is None
    # Debris or letters read as digits are never chosen. / Không chọn bản có rác hay chữ đọc thành số.
    assert vote_choice(review("ngày l6 tháng 02", "ngày l6 tháng 02", "ngày 16 tháng 02"), LEXICON)[0] is None
    # Digits disagree. / Lệch chữ số.
    assert vote_choice(review("Số 444 - KH/BTGDVTW", "Số 442 - KH/BTGDVTW"), LEXICON, minor=True)[0] is None
    # Partial readings and audit fragments do not vote. / Bản cụt và mảnh kiểm tra không được bỏ phiếu.
    partial = review("thực hiện Quyết định này", "thực hiện Quyết định này", "Quyết")
    partial["readings"].append(dict(text="thực hiện Quyết định này", engine="ocr2docx-unresolved", score=1))
    assert vote_choice(partial, LEXICON)[1] == "vote_majority"


def test_ink_marks_are_recognised():
    assert ink_mark(review("Hà Nội, ngàyØX tháng {năm 2026", "Hà Nội, ngàyØZ. tháng £{ năm 2026",
                           "Hà Nội, ngàyØx tháng ¿4 năm 2026"))
    assert not ink_mark(review("Hà Nội, ngày 02 tháng 11 năm 2026", "Hà Nội, ngày 02 tháng 11 năm 2026"))


def test_review_page_applies_through_physical_reading_and_flags_later_looks():
    regions, reviews = card("- Các tỉnh ủy, thành ủy, đảng ủy trực thuộc TW,",
                            "- Các tỉnh ủy, thành ủy, đảng ủy trực thuộc TW,",
                            "- Các tinh ủy, thành ủy, đáng ủy trực thuộc TW,")
    assert review_page(regions, reviews, 1, LEXICON) == 1
    assert reviews[0]["status"] == "APPROVED" and reviews[0]["confirmed_by"] == "vote_majority"
    assert "recheck" not in reviews[0] and not any(r.get("pending") for r in regions)
    # C8: still-open cards take the best reading and are flagged. / Thẻ còn mở lấy bản tốt nhất và gắn cờ.
    regions, reviews = card("Ma-ket phông Hội nghị (nền đó)", "Ma-ket phông Hội nghị (nền đỏ)")
    assert review_page(regions, reviews, 1, set(), minor=False) == 0
    assert defer_page(regions, reviews, 1) == 1
    assert reviews[0]["recheck"] == "deferred" and all(r.get("recheck") == "deferred" for r in regions)


def test_dev_choice_only_overrides_an_explicit_library_setting():
    from model_services.dev_models import apply
    base = {"runners": {}, "llm_source_review": True}
    # A4: no Dev choice keeps the library value. / Không chọn trong Dev thì giữ cấu hình thư viện.
    assert apply(base, {})["llm_source_review"] is True
    assert apply(base, {"verify": "auto"})["llm_source_review"] is True
    assert apply(base, {"verify": "off"})["llm_source_review"] is False
    assert apply({"runners": {}}, {})["llm_source_review"] is False
