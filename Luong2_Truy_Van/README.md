# Luồng 2 · Truy vấn và trả lời

Trong mã Python, tìm `Sơ đồ 02 · Bước` cùng số bước để tới đoạn thực hiện ô tương ứng. `hoi.py` điều phối một lượt hỏi. `kho.py` đọc các phiên bản được phép, `evidence.py` chọn đoạn làm bằng chứng, `models_local.py` gọi model và `kiem.py` kiểm tra từng ý trước khi in.

| Bước trong sơ đồ 02 | Vị trí và hành vi thực tế |
| --- | --- |
| 1. Phân tích câu hỏi | `hoi.execute` chọn mode, nhận diện ngày và số hiệu, nối câu hỏi trước trong cùng phiên khi gặp cụm từ tiếp nối. |
| 2. Chọn kho, ảnh hoặc cả hai | `image` dùng ảnh đính kèm, `mixed` truy xuất thêm bằng chứng kho. Khi tìm kho, Redis có thể cung cấp đáp án khớp chính xác hoặc ID đoạn từ các câu gần nghĩa. |
| 3. Kiểm tra cache | Khóa cache gắn với câu hỏi, phiên, quyền, phạm vi kho, model và luật. `kiem.verify` kiểm tra lại từng dòng trước khi dùng đáp án đã lưu. |
| 4. Lọc READY và tra cứu | `Kho.scope` lọc bản active theo ACL cùng các trường doc, date, number. Nhánh count đếm ngay trên phạm vi này. `Kho.search` dùng cùng phạm vi cho FTS/BM25 và HNSW. |
| 5. Hợp nhất RRF | `Kho.search` cộng điểm theo thứ hạng cho cùng ID đoạn từ FTS, vector và gợi ý cache. Danh sách chuyển sang reranker chứa nội dung đoạn; thứ hạng riêng của từng nguồn chỉ dùng lúc tính RRF. |
| 6. Xếp hạng lại | `gather` dùng BGE-reranker-v2-m3 chấm từng cặp câu hỏi–đoạn theo từng vế; chọn 4 đoạn ở lượt đầu, tối đa 8 ở lượt sau. |
| 7. Ghép bằng chứng | `gather` bổ sung đoạn ở trang liền kề, giữ thông tin ô bảng và giới hạn token. Ảnh được gửi riêng cho model. Nhánh đếm SQL trả trực tiếp. |
| 8. Tìm bằng chứng cho từng vế | `execute` thu thập ứng viên từ các lượt tìm trước khi sinh. Khi câu hỏi gọi tên một tệp, các lượt tìm chỉ dùng phiên bản READY đã khớp tên. |
| 9. Kiểm tra bằng chứng | `check_evidence` đối chiếu ID, văn bản, trang, phiên bản và quyền đọc. Ảnh đính kèm được kiểm tra khả năng đọc trước khi gọi model. |
| 10. Sinh và hiển thị câu trả lời | `Models.stream` nhận một prompt chứa câu hỏi đầy đủ và bằng chứng đã kiểm tra của tất cả các vế. `verified_prose` đối chiếu mã trích dẫn trước khi hiển thị và hệ thống ghi rõ nếu còn thiếu thông tin. |
| 11. Hoàn tất hoặc mở nguồn | `execute` lưu lịch sử, chỉ cache đáp án search đủ điều kiện. Khi dùng `--open`, quyền và phiên bản được kiểm lại trước khi mở trang gốc. |

**Các tệp đi kèm.** Khi truyền `--rules`, văn bản luật được đưa vào prompt ở bước 10. `phien.sqlite3` nằm trong thư mục `data` của cấu hình đang dùng và là cơ sở dữ liệu lịch sử mặc định; bảng `turns` lưu khóa người dùng/phiên/quyền, câu hỏi, đáp án và danh sách ID đoạn. `requirements.txt` liệt kê các thư viện và vai trò của chúng.
