# RAG Offline v4 — Completion v2 (bản vá tích lũy, thử nghiệm)

## Cài đặt
Sao lưu mã nguồn và data (đóng ứng dụng trước). Giải nén cả hai ZIP vào cùng thư mục gốc Local_PDF_RAG_v4, ghi đè các file tương ứng. Giữ các module gốc không có trong ZIP, models, tools, branding, môi trường Python. Không giải nén vào chương trình OCR2DOCX/V5 riêng. Hợp nhất config.json với đường dẫn model/data thực tế, không trộn code của nhiều bản vá. Không cần cài lần lượt các ZIP Preview v1.

- Part 1: lõi OCR2DOCX/V5, Luồng 1/2, runtime, scheduler/cache, database writer, tests.
- Part 2: app, HTTP, tiến độ, flow telemetry và web UI.
- Cả hai phần có README, CHECKLIST.md, TEST_RESULTS.txt, SHA256SUMS riêng.

## Điểm mới
- Writer IPC xác thực loopback: một executor ghi index DB, hàng đợi giới hạn, rollback khi client mất kết nối. Đọc WAL tại client; tránh cursor dài qua inference. Checkpoint INSERT theo lô. CLI độc lập vẫn dùng guard transaction; không chạy nhiều instance app cùng kho. Các kết nối ghi DB lịch sử/cache riêng không thuộc index writer.
- Xác minh nguồn: khóa theo version, lưu lựa chọn từng thẻ, tối đa 2 cách đọc hoàn chỉnh xếp theo score, cho sửa lựa chọn, nhập tay, xác minh ô bảng. Chỉ khi hoàn tất mới tạo một revision, giữ checkpoint và active version cũ. Điểm là xếp hạng tương đối, không phải xác suất đúng. Không tự động xác minh dữ kiện. Vùng chồng lấn nhiều owner chưa phân xử được sẽ tiếp tục bị chặn.
- Giữ V5 chọn lọc, OCR Cascade và early quality gate. Circuit breaker CLOSED/OPEN/HALF_OPEN, một probe. Deadline client không đồng nghĩa hủy inference đang chạy. GPU lock embedding do worker thực thi giữ đến khi inference kết thúc.
- Encoder resident, batch theo token đã tokenize, giới hạn số chunk, gom liên tài liệu, LRU RAM và tùy chọn persistent vector cache. Cache lưu đĩa mặc định tắt; nếu bật, fingerprint trọng số/tokenizer được tính khi runtime khởi tạo. Không thay model tại chỗ khi app đang chạy; thay checkpoint cần restart và reindex. Cache persistent chỉ dùng cho ingestion có ACL scope, không lưu văn bản thô nhưng vector vẫn nhạy cảm. Cần bảo vệ data volume và xóa cache khi thay đổi chính sách lưu trữ. Giới hạn MiB là giới hạn payload ước tính, không phải giới hạn tuyệt đối kích thước file SQLite.
- Tiến độ theo loại trang, cập nhật phần trăm ước tính bằng microbatch embedding, hiển thị vị trí và timeline P50/P95. Tách stderr khỏi stdout telemetry, không đánh đồng trang đã embed với trang đã commit.

## Chạy kiểm thử
```powershell
python --version
python -m unittest discover -s tests -v
python app.py --browser --port 8080
```
Chạy trên bản sao kho trước, kiểm tra một tài liệu nạp đồng thời với xác minh nguồn của tài liệu khác. Các trạng thái NEEDS_REVIEW cũ cần có extraction checkpoint. Nếu thay đổi cấu hình ảnh hưởng nội dung, tạo revision bằng reindex; không ép resume checkpoint không tương thích. Duyệt từng thẻ rồi bấm Hoàn tất và tạo một phiên bản. Bật Dev Mode để lấy JSON mới, kiểm tra tài liệu READY và thời gian worker thực tế; không cộng span cha/con.

## Cấu hình mới
embedding_token_budget=4096, persistent_embedding_cache=false, embedding_cache_mb=128, circuit_failure_threshold=2, circuit_cooldown_seconds=60. Giữ active_documents=2, ocr_page_workers=2, embedding_device=cpu, review_all=false, early_quality_gate=true, block_pending_review=true. Không tự động chuyển GPU/INT8 khi chưa benchmark. Nếu một câu vượt giới hạn tokenizer thì báo lỗi thay vì cắt ngầm.

## Nghiệm thu và giới hạn
32 kiểm thử đạt trên Linux Python 3.13.5, dùng SQLite thật, IPC qua tiến trình riêng, test double cho embedding/model/FAISS. Chưa chạy model thật, chưa benchmark lại 11 tài liệu, chưa kiểm thử WebView2/Windows 3.13.17. Không phải bản P0–P4 hoàn chỉnh đã nghiệm thu. Kiến trúc global CPU extraction pool, sliding assembly qua barrier và global resource scheduler xuyên Ollama/llama vẫn chưa hoàn thiện; xem CHECKLIST.md. Không có cam kết tốc độ mới cho model thật. Không khuyến nghị đưa vào kho chính thức trước nghiệm thu.
