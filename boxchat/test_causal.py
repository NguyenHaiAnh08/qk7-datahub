# Chạy: python -X utf8 test_causal.py
from core.causal import cause_sentences, cause_supported, is_causal

Q = "Vì sao phải bãi bỏ các thủ tục hành chính?"
BASIS = "BỘ TRƯỞNG Căn cứ Nghị định số 385/2026/NĐ-CP; Theo đề nghị của Tổng Tham mưu trưởng."
WHY = "Bãi bỏ thủ tục nhằm giảm giấy tờ cho trung tâm."
assert is_causal(Q) and not is_causal("Đơn vị nào chịu trách nhiệm?")
assert cause_sentences([BASIS]) == []
assert len(cause_sentences([BASIS, WHY])) == 1
assert cause_supported("Nhằm giảm giấy tờ cho trung tâm.", [WHY], Q)
assert not cause_supported("Do Nghị định 385 quy định kiểm soát.", [WHY], Q)
print("ĐẠT")
