# RAG_v4 — Ingestion & Review Update

Bản cập nhật ngày 11/12/2026 trên RAG_v4_Upgrade. Giữ kiến trúc Luồng 2, SQLite writer, checkpoint và publication gate. Không thay đổi cơ sở dữ liệu người dùng.

## 1. CPU Worker đồng thời
- Hai config mặc định: `cpu_workers=4`, `ocr_page_workers=4`, `global_page_workers=4`, `active_documents=3`, `parallel_source_budget_mb=2048`, `stream_assembly=true`.
- `global_extraction.py`: Global CPU Pool dùng chung; nhận kết quả theo FIRST_COMPLETED, bổ sung công việc khi một worker kết thúc, không phải đợi trang đầu. Checkpoint A có thể đến không theo thứ tự; assembly và checkpoint B vẫn theo thứ tự trang của từng tài liệu.
- Số worker/tài liệu thực tế được giới hạn theo CPU/RAM. AI fallback, embedding và DB writer giữ cơ chế điều phối hiện có. CLI không có shared service vẫn dùng đường dự phòng cục bộ.

## 2. Xác minh nguồn ngắn gọn
- `source_layout/review_focus.py`: đối chiếu token giữa các phương án đọc, hiển thị đoạn khác biệt hoặc chưa đọc rõ, dùng bbox từ nguồn khi có thể ánh xạ. Có thể hiện nhiều vùng nhỏ thay vì cả đoạn.
- `batch_approval.py`, `app_documents.py`, `web/ui-review.js`, `web/ui.css`: mặc định chỉ hiện vùng cần xác minh; vùng đã tự chọn không xuất hiện trong danh sách. Bản đầy đủ mở rộng khi cần. Bảng chỉ hiện ô có vấn đề nếu cấu trúc xác định được.
- Khi không xác định được tọa độ/từ bị thiếu, vẫn cho xem vùng đầy đủ và cảnh báo; không tạo tọa độ giả. Xung đột cấu trúc bảng không bị bỏ qua.
- Lưu toàn văn hoặc bảng đầy đủ sau khi ghép chỉnh sửa nhỏ; bảo toàn khoảng trắng và tọa độ nguồn khi chọn bản đọc vật lý có sẵn. Không coi vùng khác biệt là lỗi chắc chắn nếu chưa có ground truth.

## 3. Tách câu ngắn theo dòng
- `sentence_chunker.py`: bổ sung ranh giới cho dòng ngắn độc lập, tiêu đề, danh sách ở cả nhánh layout và ghép dòng fallback. Không ghép chỉ vì hai dòng gần nhau.
- Dòng xuống hàng do wrap của đoạn dài vẫn có thể ghép theo hình học và nội dung; giữ source_refs. Đây là heuristic, cần đánh giá thêm trên tài liệu thực.

## 4. Loại bỏ ký tự trang trí
- `source_layout/decorations.py` và `source_integrity.py`: loại các dấu trang trí đứng riêng như `*`, `****`, `-----` khỏi canonical chunk, search text và embedding; cho phép ngoại lệ coverage chỉ với vùng trang trí đã xác định.
- Không xóa ký hiệu có nghĩa trong câu, mã, phép toán hoặc bảng. Dữ liệu đọc gốc/audit giữ nguyên. Vùng mực không rõ vẫn phải xác minh.

## 5. Cài đặt và dữ liệu cũ
Sao lưu mã nguồn, config, data; hợp nhất các cấu hình đường dẫn/model riêng của máy với các giá trị mới. Khởi động lại app để Global CPU Pool đọc cấu hình mới. Ví dụ từ thư mục RAG_v4:

```bash
python app.py --config Luong1_Nap_Tai_Lieu/config.json
python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json status
python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json reindex 123
python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json run --version 124
```

123 là ID cũ, 124 là ví dụ ID mới trả về. Dùng cùng config với app. Không reset DB. Pipeline revision đã đổi vì thay đổi nội dung chunk; tài liệu cũ READY không tự bị thay thế. Cần reindex để áp dụng cấu trúc mới. Revision cũ đang chờ duyệt hoặc xử lý dở cần reindex trước khi hoàn thành bằng pipeline mới; bản nháp xác minh cũ không tự chuyển sang revision mới. Giữ backup; kiểm tra lại các phê duyệt có liên quan.

## 6. Kiểm thử và giới hạn
95 test đạt trong tập được chọn, 6 deselected. Hai browser smoke Chromium đạt. OCR smoke thực dùng Tesseract, 4 process, 3 PDF scan giả lập, 6 trang, 2,93 s trong môi trường kiểm thử; các trang còn pending review, không chứng minh toàn bộ tài liệu READY. Không phải benchmark throughput sản xuất. Chưa có model weights, tập PDF thực hoặc Windows/WebView2 để nghiệm thu end-to-end; 8 module legacy thiếu web.server/settings từ gói gốc vẫn chưa được chạy. Xem UPDATE_INGESTION_TESTS.txt. Các file mã nguồn tối đa 494 dòng; chú thích mới ngắn bằng Anh/Việt.
