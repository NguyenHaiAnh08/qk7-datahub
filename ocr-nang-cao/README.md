# ocr-nang-cao — động cơ OCR mới của ocr-service

Chỉ gồm phần nhận dạng, tách từ dự án thử nghiệm `ocr-protonx`. Nghe ở `127.0.0.1:8003`; không gọi trực tiếp từ nơi khác.
`ocr-service` (8002) giữ nguyên mọi API và chuyển phần nhận dạng sang đây.

Mỗi trang: kiểm tra → xử lý ảnh → Tesseract đọc chữ và bảng → đọc lại dòng đáng ngờ → PP-OCRv6 đối chiếu số
→ ProtonX sửa dấu → chấm trang.

## Động cơ nào đọc việc gì

| Việc | Mặc định | Đổi bằng biến môi trường của ocr-service |
|---|---|---|
| Đọc toàn văn ngầm (`/api/ocr/pages`) | **mới** | `OCR_NC_URL=off` để quay hẳn về cũ |
| Quét điền form (`/api/ocr/form`), `/api/ocr/extract` ≤ 3 trang | cũ | `OCR_NC_QUET_NHANH=1` để dùng mới |
| `/api/ocr/extract` trên 3 trang | cũ | `OCR_NC_EXTRACT_MAX_PAGES` |

Động cơ mới chưa chạy, đang nạp model hoặc lỗi thì ocr-service tự dùng động cơ cũ (PaddleOCR + VietOCR).

## Số đo (05/12/2026, máy dev i3, không GPU)

| Phép thử | Cũ | Mới |
|---|---|---|
| Toàn văn, TT177 trang 5: ký tự / từ / số đúng | 97,6 / 95,8 / 94,3% | 99,9 / 99,6 / 97,1% |
| Thời gian trang đó | 15 giây | 42 giây (gồm lượt gọi đầu) |
| Quét điền form TT177 | 26 giây, đủ trường | 118 giây, **sai số hiệu, sót người ký** |
| Quét điền form QD2996BCT / ND42 | 19 / 16 giây | 70 / 41 giây |

Giới hạn: độ chính xác mới đo trên **một trang**, bản chuẩn do trợ lý AI đọc từ ảnh, chưa có người kiểm.

## Cài đặt

1. `setup\ocr-nang-cao-setup.bat` ở thư mục gốc dự án (cần internet một lần để tải thư viện).
2. Chép ba thư mục model (không đưa vào git): `model/` (ProtonX TC v1.4), `tessdata/` (vie, eng), `ppocr/` (3 tệp .onnx).
3. `start.bat`, hoặc `scripts\s.bat` khởi động cùng cả hệ thống.

## Cấu hình

`OCR_NC_PORT` (8003), `OCR_NC_DPI` (300), `OCR_NC_BEAMS` (4), `OCR_NC_PP_QUYET_DINH_SO=1` cho PP-OCRv6 được thay số
kể cả khi nó đọc ít chữ số hơn (mặc định chỉ thay khi không rơi chữ số và không đổi dấu phân cách; chỗ lệch được đánh dấu).

## Lưu ý

- Giấy phép ProtonX v1.4-NC (`model/LICENSE.md`): dùng và triển khai nội bộ **phi thương mại**; không bán, không cung cấp dịch vụ trả phí.
- `confidence` trả về là tỷ lệ âm tiết tiếng Việt hợp lệ, không phải độ chính xác đã đo.
- Mỗi trang trả thêm `grade`, `issues`, `review_count`. Backend lưu thành nhãn `quality`, `quality_note` trong bảng `DOCUMENT_PAGE` (chỉ báo, không chặn nạp).
- Mộc đỏ được khử bằng kênh màu đỏ nên chữ đen dưới mộc vẫn đọc được; dấu độ mật, độ khẩn đọc được ghi thành dòng `[Dấu đỏ: ...]`.
- Khối "Nơi nhận" và mảnh vụn của con dấu bị bỏ khỏi chữ lưu; chức danh và họ tên người ký vẫn giữ.
- Trang có lớp chữ hỏng mã (`broken_layer()`) được đọc bằng OCR thay vì lấy lớp chữ.
- Máy có card NVIDIA mà chưa dùng được GPU: xem lý do ở màn hình **Cài đặt OCR**, sửa bằng `setup\cai-gpu.bat`.
