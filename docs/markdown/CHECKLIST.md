# Đối chiếu checklist P0–P4

A = có mã và kiểm thử tương ứng (không đồng nghĩa nghiệm thu máy đích); B = có mã một phần hoặc chưa có kiểm thử trực tiếp; C = chưa thực hiện. Đây là bản thử nghiệm, không đánh dấu hoàn thành toàn bộ.

| Giai đoạn | Hạng mục | Trạng thái |
|---|---|---|
| P0 | Single Writer cho index DB qua IPC | A: đồng thời 4 luồng, 30 checkpoint qua tiến trình riêng trong lúc xác minh |
| P0 | Transaction, rollback, retry/backoff | A/B: rollback mất kết nối và retry BUSY/LOCKED; chưa fault injection mọi endpoint, chưa idempotency key toàn API |
| P0 | Xác minh đồng thời ingestion | A: kiểm thử SQLite/IPC mô phỏng hai tài liệu; chưa test Windows |
| P0 | Severity S0–S4 | B: giữ S2/S3/S4, chưa hoàn chỉnh S0/S1 |
| P0 | Lựa chọn nhiều vùng, một revision | A: test lưu từng thẻ, revision duy nhất, từ chối stale/thiếu lựa chọn |
| P0 | Checkpoint và chống áp dụng sửa hai lần | A/B: clone và apply chỉ quyết định mới; chưa test mọi loại owner |
| P0 | Giữ active version đến publication | B: giữ cơ chế phiên bản và kiểm định hiện có; chưa FAISS thật |
| P1 | FAST/BALANCED/DEEP, V5 chọn lọc | B: kế thừa Preview; chưa benchmark model thật |
| P1 | Audit ngôn ngữ ngoài đường găng | C |
| P1 | OCR Cascade, Early Exit | B: kế thừa Preview; chưa đo trên bộ tài liệu mới |
| P1 | Deadline/budget tổng fallback mỗi trang | B: timeout từng yêu cầu; chưa deadline tổng mọi backend |
| P1 | Circuit Breaker 3 trạng thái | A: thử nghiệm logic half-open; runtime thật chưa nghiệm thu |
| P1 | Hủy task chờ và kiểm soát kết quả muộn | B: Future cancel, deadline, giữ lock GPU; không hủy inference đang chạy |
| P2 | Global Producer–Consumer | B: document workers + embedding broker + index writer; chưa global task scheduler hoàn chỉnh |
| P2 | CPU Extraction Pool toàn cục | C: pool riêng từng document |
| P2 | OCR CPU tách AI fallback | B: vẫn có fallback đồng bộ trong page worker |
| P2 | Sliding Assembly Window xuyên OCR đang chạy | C: giữ barrier nghiêm ngặt Phase A |
| P2 | Bounded Queue/backpressure | B: writer, embedding và prefetch giới hạn; chưa tất cả stage |
| P2 | Dynamic Batching theo token | A: test encoder giả, scope và padding budget |
| P2 | Global Resource Scheduler CPU/GPU/RAM/VRAM | B: giới hạn worker/lock runtime; chưa thống nhất Ollama/llama |
| P2 | Query priority và fairness | B: giữ guard ưu tiên query; chưa fairness toàn cục |
| P3 | Adaptive Weighted Progress | A: trọng số heuristic theo trang, chưa hiệu chuẩn benchmark |
| P3 | Microbatch đóng góp tiến độ | A: test embedding; review batch chi tiết chưa tích hợp toàn bộ |
| P3 | Context trang/model/batch/worker | B: context hiện có; chưa region_id mọi backend |
| P3 | Telemetry tách log | B: stderr riêng, stdout telemetry, syntax test; chưa Windows E2E |
| P3 | Live Activities và hàng đợi | B: live activities; chưa dashboard toàn bộ queue |
| P3 | Timeline và P50/P95 | B: UI có mã; chưa browser test |
| P3 | Queue/self/inference time | B: thống kê span; chưa đầy đủ queue/self time từng runtime |
| P3 | Thẻ xác minh hai lựa chọn | A/B: logic backend test, JS syntax; chưa WebView2 click test |
| P4 | Encoder resident, giảm IPC | B: cache/gom lô, ghi checkpoint bulk; chưa timing thật |
| P4 | Token budget + length bucketing | A: test thứ tự và padding token |
| P4 | Persistent cache + fingerprint/ACL/revision | A: cache restart, fingerprint bytes, scope; mặc định tắt |
| P4 | Truncation/vector consistency | B: validate tokenizer + norm; chưa model thật |
| P4 | ONNX/INT8/GPU benchmark | C: không có model và runtime đích |
| P4 | Regression concurrency/cache/progress/approval | A: 32 test tổng, gồm 12 test mới |
| P4 | So sánh benchmark trước/sau | C: chỉ phân tích báo cáo cũ, chưa có số đo bản này |
| P4 | 500 dòng Python/JS, ZIP, checksum | A: xem TEST_RESULTS.txt |

## Baseline từ 11 báo cáo mới (209–219)
READY: 209/211/212. Embedding lần lượt 537.26 / 394.62 / 313.56 s; worker 541.69 / 398.79 / 317.89 s. Tài liệu 215 cần 126 vùng xác minh, phân tích trang 402.61 s. Thời gian các span chồng lấn, không cộng trực tiếp thành makespan. Đây không phải số đo bản Completion v2.
