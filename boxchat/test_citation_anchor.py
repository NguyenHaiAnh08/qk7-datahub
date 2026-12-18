# Kiểm tra gắn trích dẫn đúng tài liệu, đúng trang / Tests for anchoring answers to the right source
from core.citation_anchor import anchor

A = {"file_id": "A", "document_code": "5041/QĐ-BQP", "title": "Quyết định khác", "page": 3,
     "text": "Đơn vị tổ chức huấn luyện theo kế hoạch năm, báo cáo kết quả trước ngày 15 tháng 12."}
B = {"file_id": "B", "document_code": "14/2026/NĐ-CP", "title": "Nghị định", "page": 3,
     "text": "Cơ quan cấp Giấy phép cấp lại trong thời hạn 02 ngày làm việc kể từ ngày nhận đủ hồ sơ hợp lệ."}
C = {"file_id": "B", "document_code": "14/2026/NĐ-CP", "title": "Nghị định", "page": 2,
     "text": "Cơ quan cấp Giấy phép cấp mới trong thời hạn 03 ngày làm việc. Giấy phép có giá trị 05 năm."}


def test_cung_so_trang_van_mo_dung_tai_lieu():
    text, used = anchor("Cơ quan cấp Giấy phép cấp lại trong thời hạn 02 ngày làm việc [p.3]", [A, B, C])
    assert used[0][0]["file_id"] == "B" and text.endswith("[p.3:1]") and len(used) == 1


def test_model_ghi_sai_trang_thi_sua_theo_nguon():
    text, used = anchor("Cơ quan cấp mới Giấy phép trong thời hạn 03 ngày làm việc [p.63]", [A, B, C])
    assert text.endswith("[p.2:1]") and used[0][0]["page"] == 2
    assert "03 ngày" in used[0][1]


def test_so_khong_co_trong_nguon_thi_khong_gan():
    text, used = anchor("Cơ quan cấp Giấy phép cấp lại trong thời hạn 07 ngày làm việc [p.3]", [A, B, C])
    assert used == [] and "[p." not in text


def test_doan_khong_dung_khong_vao_trich_dan_va_bo_nhan_noi_bo():
    answer = "Báo cáo đồng chí.\nBằng chứng số 2 [Số hiệu: X | Trang 1]: Giấy phép có giá trị 05 năm kể từ khi cấp mới [p.2]"
    text, used = anchor(answer, [A, B, C])
    assert [u[0]["page"] for u in used] == [2] and "Bằng chứng" not in text
