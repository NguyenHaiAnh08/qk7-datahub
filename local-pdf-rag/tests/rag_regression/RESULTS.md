# Kết quả nâng cấp Luồng 2

## Đối chiếu theo đề mục của bản PDF 38 trang

| Đề mục | Cách áp dụng trong chương trình | Kiểm tra |
| --- | --- | --- |
| II. Dữ liệu từ Luồng 1 | Giữ nguyên văn, ID nguồn và tọa độ. Đoạn mới ghi đường dẫn chương, mục, điều qua ranh giới trang. Vector được dùng lại theo fingerprint, nội dung và quyền. | Kiểm đường dẫn cha/con, checkpoint, sửa nguồn và dùng lại vector. |
| III. Routing, phạm vi, hội thoại, luật | QueryPlan tách vế và phân biệt ngày của dữ kiện với ngày tra hiệu lực. CLI và HTTP dùng luật mặc định. Câu nối tiếp tra nguồn còn quyền, phiên bản và tên có trong cả câu trả lời trước lẫn nguyên văn. Ngữ cảnh truy xuất hết hạn sau một giờ. | Định dạng ISO và ngày/tháng/năm, tên người, thu hồi quyền, phiên khác và hết hạn. |
| IV. FTS, embedding, HNSW, RRF | FTS5 lập chỉ mục thân bài, đề mục và tiêu đề/số hiệu/bí danh, với trọng số 1/3/2. Truy vấn giữ cặp từ liền nhau. Kho cũ được bổ sung chỉ mục trong giao dịch. HNSW dùng registry giới hạn bộ nhớ và chỉ truy xuất phiên bản được phép. | So sánh 100 truy vấn trước/sau, kiểm di trú, sửa và xóa hàng FTS. |
| V. Xếp hạng, mở rộng, đóng gói | Xếp lại ứng viên khi thiếu dữ kiện, lấy ngữ cảnh theo đoạn cha, đề mục, ô bảng và trang, giữ nguyên văn trong trường riêng. Tóm tắt dùng lại ID đại diện có nguồn và giới hạn token. | Kiểm lắp ghép, phần thông tin còn thiếu, trang nguồn và đường dẫn đề mục. |
| VI. Trả lời trực tiếp và model sinh | Bảng dùng dữ kiện theo hàng/cột. Câu hỏi chỉ rõ điều và loại văn bản có thể trích nguyên điều khoản bắt đầu hiệu lực khi chỉ có một câu phù hợp. GGUF tái sử dụng server và có ngân sách đầu ra theo truy vấn. | CLI chạy với Điều 4 của QD6256BQP.pdf. GGUF sinh một mệnh đề từ Điều 4 trong phép thử riêng. |
| VII. Kiểm chứng và trích dẫn | Kiểm từng mệnh đề, quote và mã nguồn. Dữ kiện tính theo luật được lập lại trên các hàng nguồn trước khi công bố. Chỉ cho phép tiêu đề trình bày trung tính của model. | 8 mệnh đề đúng, 8 biến thể sai và 8 lần gắn nhầm nguồn, cùng các test số liệu, phủ định và ảnh. |
| VIII. Cache và hiệu lực | Đổi khóa cache cho phương thức truy xuất mới. Nếu encoder hoặc chỉ mục dense gặp lỗi, kết quả dự phòng không được ghi như một lần truy xuất đầy đủ. Đếm và tìm kiếm theo mốc hiệu lực dùng cùng registry. Văn bản đã bị bãi bỏ toàn phần theo metadata xác minh không tự hồi hiệu lực khi văn bản bãi bỏ hết hạn. | Kiểm giao quyền, khoảng hiệu lực, văn bản thay thế khác phạm vi và ba mốc trước/trong/sau bãi bỏ. |
| IX–X. Hiệu năng và tích hợp | Dùng scheduler ưu tiên truy vấn, dịch vụ model thường trú, số đo TTFT, thời gian tới kết quả đã kiểm và độ trễ tổng. HTTPS LAN có quyền đọc riêng. | Đo encoder CPU/GPU, kiểm contention, server thường trú và ACL. Kiểm HTTPS trên loopback. |
| XI–XII. Đánh giá và nghiệm thu | Bộ hồi quy 100 câu ghi rõ trang gốc, kiểm cả kho theo trang và bản sao SQLite của kho thật. | 9/9 tệp khớp SHA-256. Có bài CLI, claim, cache, hội thoại, đồng thời và ma trận Chrome. |

## Kết quả bộ 100 câu

| Thử nghiệm | Kết quả |
| --- | --- |
| Đáp án tham chiếu trên trang PDF | 100/100. Q59–Q100 diễn đạt lại dữ kiện của tập gốc. |
| Tìm trang đích trong top 8 trên chỉ mục theo trang | Trước 62/100, sau 96/100. MRR@8 tăng từ 0,435 lên 0,774. Precision@8 sau nâng cấp là 0,120 với một trang được gán nhãn mỗi câu. |
| Thời gian truy xuất theo trang | P95 trước 0,76 ms. Một lượt đo riêng sau nâng cấp là 2,45 ms. |
| Top 8 đoạn trên bản sao chỉ mục chương trình | 88/100 câu có đúng trang, 76/100 có một đoạn đúng trang chứa nguyên văn đáp án. P95 7,69 ms trong lượt thử riêng. |
| Bộ kiểm mệnh đề trên nguồn PDF | Chấp nhận 8/8 mệnh đề đúng, 0/8 mệnh đề sửa sai và 0/8 liên kết sai nguồn. Đây là phép đo bộ kiểm trên các ca có gán nhãn. |
| Encoder độc lập, 54 trang, 192 token | CPU và GPU đều tìm đúng 77/100 trang đích. MRR@8 lần lượt 0,450 và 0,449. P95 truy vấn tương ứng 296 ms và 37 ms trong hai lượt đối chứng. |
| Trả lời CLI và GGUF | CLI trả đúng hiệu lực kể từ ngày ký ban hành và trích đúng trang 1. Trong lượt GGUF thành công, nạp lạnh 9,29 s, lấy lại server 0,006 s, TTFT 5,41 s và hoàn tất sinh sau 8,15 s. Lượt lặp lại khi máy thiếu RAM đã dừng ở chốt kiểm tra dung lượng. |

Kho mặc định có 15 phiên bản, 9 tài liệu active và 953 đoạn trước lẫn sau di trú. Có đủ 953 hàng trong chỉ mục theo trường. Đường dẫn đề mục được tạo khi nạp đoạn mới. Đoạn đã nạp dùng metadata nguồn sẵn có. Bộ 100 câu đo truy xuất, còn các phép đo CLI và GGUF dùng câu hỏi riêng. Máy chưa có checkpoint NLI tiếng Việt và encoder ONNX/INT8 tương ứng.

Các lượt Chrome sau khi chỉnh sửa dùng cùng năm kích thước và ba tình huống trong bảng **Kiểm tra Chrome trực tiếp** bên dưới. Ở mỗi kích thước, cả đường có nguồn, thiếu bằng chứng và báo lỗi đều đạt trong chế độ cục bộ và chế độ LAN giả lập ở API. Các lượt có nguồn mở đúng ảnh trang 2 và trích đoạn theo bàn phím.

## Mốc lịch sử của tập 58 câu

Ngày 11/12/2026. Mốc trước nâng cấp được ghi trên bản làm việc có HEAD `c3fa82d`. Bộ 58 câu hỏi có đáp án và trang nguồn đã được tạo và chạy trước khi sửa chương trình. Các lượt thử ghi vào SQLite tạm.

## Đo trước và sau

| Phép kiểm tra | Trước nâng cấp | Sau nâng cấp |
| --- | ---: | ---: |
| Đối chiếu đáp án với trang PDF gốc | 58/58 | 58/58 |
| Tìm đúng trang trong 8 kết quả BM25 | 40/58 | 40/58 |
| MRR@8 BM25 | 0,512 | 0,512 |
| P95 tìm kiếm BM25 | 0,67 ms | 0,76 ms khi chạy riêng bộ truy xuất, 1,93 ms khi chạy cùng encoder |
| Các ca lỗi mục tiêu được chặn hoặc xử lý đúng | 0/7 | 7/7 |

P95 ở bảng đo riêng truy xuất theo trang, trên kho thử nghiệm có một trang đích được gán nhãn cho mỗi câu hỏi. Các ca trước nâng cấp gồm đảo phủ định, gán số cho sai chủ thể, đảo chữ số thập phân, đổi đơn vị, bỏ điều kiện, tin mã ảnh thiếu kiểm chứng và bỏ sót trạng thái chờ xác minh hoặc đang tạm dừng.

GGUF `qwen3/4b` chạy CPU đã dùng trích đoạn của Điều 4 trong `QD6256BQP.pdf` và sinh nguồn được verifier chấp nhận. Một lượt đo có khởi động lạnh 5,74 giây, lấy lại server đã nạp 0,003 giây, token nội dung đầu sau 5,27 giây và hoàn tất sinh sau 8,30 giây. Bản Q8 vượt ngưỡng RAM khả dụng trong lần thử. Bộ 58 câu dùng để đối chiếu đáp án và truy xuất, còn phép thử GGUF đo một câu riêng có nguồn kiểm được.

## Encoder trên CPU và GPU

Cùng GGUF `qwen3-embedding:0.6b` qua Ollama, 54 trang đọc được, 58 truy vấn, giới hạn 192 token và cosine top 8. Phép đo GPU xác nhận model có sử dụng VRAM của RTX 3050 Ti Laptop 4 GiB.

| Chế độ | Nạp encoder | Mã hóa 54 trang | Recall@8 | MRR@8 | P95 truy vấn |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ollama CPU, 4 luồng | 5,75 s | 45,54 s | 0,793 | 0,473 | 207 ms |
| Ollama GPU | 18,01 s | 1,70 s | 0,793 | 0,470 | 47 ms |

Hai lượt đều tìm được 46/58 trang đích. Lượt GPU chạy trong lúc phép đo PyTorch CPU còn hoạt động. Đây là độ trễ encoder và tìm kiếm cosine theo trang trong môi trường thử, còn hiệu năng Luồng 2 đầy đủ phụ thuộc kho và model sinh. Bản PyTorch cài tại máy chỉ hỗ trợ CPU. Chưa có checkpoint ONNX/INT8 của encoder và checkpoint NLI tiếng Việt trong thư mục model đã kiểm tra.

## Kiểm tra Chrome trực tiếp

Ở cả hai chế độ, lượt có nguồn kiểm trạng thái còn đang trả lời, hiển thị ý đã qua kiểm chứng, đưa tiêu điểm tới nguồn, mở nguyên văn bằng bàn phím, tải ảnh đúng trang 2 và đóng trình xem được. Lượt thiếu bằng chứng và lượt lỗi kiểm đúng thông báo, trạng thái nút gửi và việc không tạo nút trích dẫn. Mỗi lượt đều kiểm vùng nhập câu hỏi nằm trong khung nhìn sau khi cuộn, không tràn ngang và không có lỗi JavaScript. API trong các lượt Chrome dùng dữ liệu kiểm thử cố định.

| Kích thước | Cục bộ có nguồn | Cục bộ thiếu bằng chứng | Cục bộ lỗi | LAN có nguồn | LAN thiếu bằng chứng | LAN lỗi |
| --- | --- | --- | --- | --- | --- | --- |
| 390 × 740 | Đạt, 4 lần lấy trạng thái | Đạt, 2 lần | Đạt, 2 lần | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần |
| 720 × 540 | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần |
| 900 × 640 | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần |
| 1280 × 800 | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần |
| 1440 × 900 | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần | Đạt, 4 lần | Đạt, 2 lần | Đạt, 2 lần |

## Phạm vi kiểm thử

- Lượt hồi quy chọn theo các thành phần liên quan đạt 128 test và bỏ qua hai test chủ động bật riêng. Test GGUF và test encoder CPU/GPU sau đó đều chạy riêng thành công. Đã kiểm tra cú pháp và giới hạn dòng trên 51 tệp mã đang thay đổi trong phạm vi dự án. Tệp dài nhất là `Luong2_Truy_Van/hoi.py` với 482 dòng.
- Hồi quy Luồng 2 có kiểm tra claim JSON, phạm vi theo hiệu lực, cách ly quyền và hội thoại, cache, phép tính bảng, chia câu hỏi, ưu tiên embedding, encoder đã nạp, xem nguồn và cập nhật từ kết quả tạm sang kết quả cuối. Hồi quy Luồng 1 dùng lại các test checkpoint, nạp đồng thời, xác minh nguồn và tiến trình.
- HTTPS được thử trên loopback với chứng thư thử nghiệm. Nghiệm thu trên mạng LAN thật thuộc bước triển khai.
- Thu thập toàn bộ `tests/` gặp tám mô-đun kiểm thử cũ còn nhập `web.server` hoặc `settings` đã vắng khỏi cây mã hiện tại. Các mô-đun đó không chạy qua lệnh thu thập.
