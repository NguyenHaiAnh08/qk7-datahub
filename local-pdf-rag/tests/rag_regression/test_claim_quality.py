"""Measure the claim gate on paired supported and contradicted Vietnamese statements. / Đo kiểm định ý trên cặp câu tiếng Việt đúng nguồn và mâu thuẫn."""
import json

from test_flow2 import sample_pages, sample_store, words
from query_helpers import verified_prose


# Each substitution changes a fact while preserving the original source citation. / Mỗi phép thay đổi một dữ kiện nhưng giữ nguyên dẫn nguồn gốc.
PAIRS = (
    ("QD6256BQP.pdf", "Quyết định này có hiệu lực kể từ ngày ký ban hành.", "ký ban hành", "đăng công báo"),
    ("QD6256BQP.pdf", "Thu hồi 04 giấy phép hành nghề/chứng chỉ hành nghề khám bệnh, chữa bệnh "
     "(danh sách tại Phụ lục kèm theo).", "04", "40"),
    ("2. Chuyen de", "Kinh tế biển tiếp tục khẳng định vai trò là động lực quan trọng của nền kinh tế.",
     "Kinh tế biển", "Kinh tế số"),
    ("2. Chuyen de", "Đời sống Nhân dân vùng ven biển, hải đảo được cải thiện.",
     "được cải thiện", "chưa được cải thiện"),
    ("5. Chuyen de", "Nhà nước tạo điều kiện để công dân có quyền có nơi ở.", "công dân", "doanh nghiệp"),
    ("5. Chuyen de", "Ưu tiên dành quỹ đất để phát triển nhà ở cho thuê đáp ứng yêu cầu chỗ ở của Nhân dân.",
     "cho thuê", "để bán"),
    ("7,8.", "Hội nghị Trung ương 3 đã thống nhất xác định 08 nhóm nhiệm vụ, giải pháp trọng tâm.", "08", "18"),
    ("9. Chuyen de", "Tuy nhiên, thực tiễn triển khai Quy định số 37 cũng bộc lộ rõ những hạn chế, bất cập.",
     "37", "73"),
)


def test_supported_claims_and_false_accepts(sample_store, sample_pages):
    """Measure support, citation precision and false acceptance against labeled PDF claims. / Đo độ hỗ trợ, độ đúng dẫn nguồn và chấp nhận sai theo nhãn PDF."""
    store, ids = sample_store
    supported = false_accepts = wrong_citations = 0
    for prefix, truth, old, new in PAIRS:
        places = [p for p, raw in sample_pages.items() if p[0].startswith(prefix) and words(truth) in words(raw)]
        assert len(places) == 1, (prefix, truth)
        cid = ids[places[0]]
        other = next(i for (name, _), i in ids.items() if name != places[0][0])
        snapshot = store.snapshot([cid, other])
        for body, source, label in [(truth, cid, "supported"), (truth.replace(old, new), cid, "contradicted"),
                                    (truth, other, "wrong citation")]:
            claim = json.dumps({"text": body, "sources": [{"id": source, "quote": truth}]}, ensure_ascii=False)
            published = verified_prose(claim, store, None, {cid, other}, snapshot)
            # A changed fact may only surface as the verbatim source, never as written. / Dữ kiện bị đổi chỉ được hiện dưới dạng nguyên văn nguồn.
            accepted = bool(published) and (label != "contradicted" or body in published[0])
            if label == "contradicted" and published:
                assert truth in published[0]
            if label == "supported":
                supported += accepted
            elif label == "contradicted":
                false_accepts += accepted
            else:
                wrong_citations += accepted
            assert accepted == (label == "supported"), (label, body)
    print(f"Claim fixtures: supported={supported}/{len(PAIRS)}, false accepts={false_accepts}/{len(PAIRS)}, "
          f"wrong citations accepted={wrong_citations}/{len(PAIRS)}")
