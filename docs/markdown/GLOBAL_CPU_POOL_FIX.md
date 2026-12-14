# RAG_v4 — Global CPU Extraction Pool: document admission fix

## Nguyên nhân trong bản Ingestion Upgrade
`app.py` giới hạn document executor bằng `os.cpu_count()//2`, sau đó ép `workers=1` nếu RAM khả dụng lúc khởi động dưới 4 GiB. `app_state.queue_read()` gửi mỗi tài liệu vào executor này; mỗi tác vụ giữ slot đến khi kết thúc cả pipeline. Vì thế pool CPU vẫn có thể tồn tại nhưng tài liệu tiếp theo chưa khởi tạo, ngay cả khi tài liệu trước đã đọc hết trang và chỉ đang embedding. Ảnh người dùng phù hợp với lỗi này; chưa có log RAM/config trên máy đích để khẳng định nguyên nhân duy nhất.

## Sửa đổi
- `app.py`, `app_state.py`: tách số slot tài liệu khỏi số CPU OCR. `active_documents` mặc định 3 (giới hạn 1–8), không tự ép về một theo RAM hoặc số lõi. Chỉ áp dụng ở app desktop/HTTP; CLI `run` không chỉ định version vẫn duyệt tuần tự như trước.
- `ingestion_scheduler.py`: document executor và `PageAdmission` giữ số tác vụ đã submit vào process pool không vượt số CPU Worker thật; khi có các version đang chờ, ưu tiên version khác version vừa cấp slot, FIFO trong từng version. Không tạo pool riêng cho mỗi tài liệu.
- `global_extraction.py`: đủ handler IPC cho tất cả document slot, page admission theo version, không nhả slot trước khi future thực sự kết thúc. Số CPU process vẫn giới hạn bởi `global_page_workers`, số lõi và ngân sách raster/RAM lúc khởi tạo; không hứa 4 worker trên mọi máy.
- `web/ui.js`, `web/ui-intake.js`: hiển thị số slot tài liệu đang chạy/tổng số, CPU Worker thực tế khi queued; cập nhật UI khi thông số thay đổi. API `/api/docs` và `/api/task/doc-ID` bổ sung `ingestion_capacity` cho tài liệu. Console startup cũng in capacity.
- Giữ pipeline revision, DB schema, OCR/source review/chunking, shared model broker, checkpoint A/B, version lock, publication gate. Không thay đổi encoder/model hay data.

## Cấu hình
Hai config của bản trước đã có `active_documents: 3`, `global_page_workers: 4`, `ocr_page_workers: 4`, `parallel_source_budget_mb: 2048`, `stream_assembly: true`; giữ nguyên. Nếu sử dụng config riêng, kiểm tra **file thực sự truyền cho app.py --config**; `active_documents: 1` vẫn có nghĩa là tuần tự do người vận hành yêu cầu. Slot tài liệu được giới hạn để giảm chi phí bộ nhớ tiến trình; máy RAM rất thấp có thể phải giảm cấu hình chủ động. Giới hạn CPU là ước tính bộ nhớ raster, không phải cam kết không OOM.

## Triển khai
Tắt ứng dụng cũ, sao lưu. Có thể ghi đè bản vá lên đúng `RAG_v4_Ingestion_Upgrade.zip` hoặc thay toàn bộ mã nguồn bằng ZIP đầy đủ (giữ config/model/data riêng). Khởi động lại để tạo executor và Global CPU Pool mới. Không reset DB, không reindex chỉ vì sửa scheduler; checkpoint giữ nguyên. Trạng thái RUNNING/QUEUED chưa hoàn tất được khôi phục theo cơ chế sẵn có. Nếu đang NEEDS_REVIEW thì vẫn phải xác minh; không bypass publication gate.

## Kiểm thử và giới hạn
- Regression mới: RAM 2 GiB và 2 lõi giả lập không ép số document slot xuống 1; page admission công bằng với 1 CPU.
- Kiểm thử qua `app_state.schedule` + subprocess `flow_worker.py` thật + IPC writer/model/CPU pool thật: với RAM khởi tạo giả lập 3 GiB, tài liệu A đứng tại embedding giả lập; B và C mỗi file ghi đủ 2 checkpoint extraction trước khi A được giải phóng; tất cả ba job đồng thời RUNNING. Encoder fixture chủ động dừng sau khi chứng minh overlap, không công bố READY. Đây không phải benchmark inference.
- Tesseract/PyMuPDF thật: 3 file scan giả lập, 6 trang, 4 PID worker; vẫn có pending review (không khẳng định READY).
- Bộ hồi quy chọn lọc 98 pass, 6 deselected; legacy thiếu dependency không chạy. Chromium smoke cũ kiểm tra giao diện xác minh. Chưa có kiểm thử Windows/WebView2 trên máy đích, chưa đo tốc độ hoặc bộ nhớ với model thật, chưa xác nhận hành vi với corpus nghiệp vụ. Khi số slot tài liệu đã đầy, file mới vẫn chờ đúng thiết kế. CPU tasks đã chạy không bị preempt; AI/embedding có thể chờ shared runtime.
