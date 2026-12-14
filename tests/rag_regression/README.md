# Hồi quy RAG Luồng 2

[questions.tsv](questions.tsv) chứa 100 câu hỏi có đáp án và số trang vật lý của cả 9 PDF mẫu. Q01–Q58 là tập ban đầu gồm 16 câu truy xuất, 11 câu bảng, 10 câu thời gian, 7 câu định danh, 7 câu số liệu, 5 câu trên bản quét và 2 câu phủ định. Q59–Q100 gồm 33 cách hỏi khác và 9 câu không dấu nhằm đo khả năng tìm lại cùng dữ kiện. PyMuPDF đọc các trang có lớp chữ. Tesseract đọc trang 1 của `143-KH_0001_dadongdau.pdf`.

## Chạy trên Windows

```powershell
$env:RAG_REGRESSION_PDFS = 'E:\Projects\Local_PDF_RAG\sample_documents\can_use'
.venv\Scripts\python.exe -m pytest -p no:cacheprovider -q -s tests/rag_regression
```

Bộ test tạo SQLite mới trong thư mục tạm. Phép đo BM25 dùng một đơn vị truy xuất cho mỗi trang đọc được, rồi tra cả kho bằng mã truy xuất thực tế. Recall@8 và MRR@8 đo đúng trang đích. P95 này chỉ đo FTS trên kho mẫu, còn độ chính xác khi sinh câu phải đo bằng GGUF. Các ca phản ví dụ buộc hệ thống chặn đổi phủ định, gán nhầm số cho chủ thể, đảo chữ số thập phân, đổi đơn vị, bỏ điều kiện, dùng mã sai và dẫn ảnh thiếu kiểm chứng.

Để chạy giao diện Chrome thật, đặt đường dẫn tới Playwright của Node và Chrome đã cài. Trình duyệt tải mã web của chương trình. API trả dữ liệu cố định để kiểm tra riêng hành vi giao diện.

```powershell
$env:RAG_PLAYWRIGHT = 'C:\path\to\node_modules\playwright\test'
$env:RAG_TEST_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node tests/rag_regression/browser.cjs
```

Đặt thêm `RAG_BROWSER_LAN=1` để chạy cùng 15 lượt với giao diện chỉ đọc qua LAN. Bài kiểm thử `test_lan_access.py` dùng HTTPS thực trên loopback, chứng thư ngắn hạn và SQLite tạm để kiểm tra xác thực, phân quyền, giới hạn tác vụ và cách ly kết quả.

## Model và encoder offline

Để kiểm thêm trên các đoạn do chương trình đã nạp, đặt `RAG_INDEXED_SAMPLES` bằng đường dẫn đến `index.sqlite3` chứa cả 9 PDF với ACL `noi-bo`. Bài `test_indexed_samples.py` sao lưu SQLite sang thư mục tạm, kiểm SHA-256 từng PDF, đo trang đích và đoạn chứa nguyên văn trong 8 kết quả đầu, sau đó chạy CLI để mở lại trích dẫn của Điều 4. Có thể chạy riêng bài này bằng lệnh sau.

```powershell
$env:RAG_INDEXED_SAMPLES = (Resolve-Path data/index.sqlite3).Path
.venv\Scripts\python.exe -m pytest -p no:cacheprovider -q -s tests/rag_regression/test_indexed_samples.py
```

Kiểm tra GGUF bằng một câu hỏi lấy từ PDF mẫu. Bài kiểm tra đo khởi động lạnh, lấy lại server đã nạp và thời gian sinh. Cần llama-server cục bộ hỗ trợ `--reasoning` và `--reasoning-budget`.

```powershell
$env:RAG_LIVE_MODEL = 'qwen3/4b'
$env:RAG_PROFILE = 'cpu'
.venv\Scripts\python.exe -m pytest -p no:cacheprovider -q -s tests/rag_regression/test_upgrade.py -k live_gguf
```

So sánh encoder trên cùng 100 câu và cùng dữ liệu trang. Chọn `torch-cpu`, `torch-cuda`, `onnx`, `onnx-int8`, `ollama-cpu` hoặc `ollama-gpu`. Hai cấu hình Ollama dùng cùng GGUF `qwen3-embedding:0.6b` đã có trong kho model ngoại tuyến. Với ONNX, đặt `RAG_BENCH_ONNX_FILE` tới đường dẫn tương đối của model đã xuất sẵn trong `RAG_BENCH_MODEL`. Phép đo dùng tìm kiếm cosine, mặc định giới hạn văn bản trang ở 384 token. Đặt `RAG_BENCH_MAX_TOKENS` và `RAG_BENCH_THREADS` để lặp lại cùng cấu hình phần cứng và ngân sách giữa các lần đo.

```powershell
$env:RAG_BENCH_ENCODER = 'torch-cpu'
.venv\Scripts\python.exe -m pytest -p no:cacheprovider -q -s tests/rag_regression/test_encoder_benchmark.py
```

## Chính sách xác minh và hiệu lực

- Truy vấn CLI và HTTP tự nạp `Luong2_Truy_Van/LUAT_TRA_LOI.txt`. Model đề xuất ý, quote và ID nguồn. Backend kiểm lại nguyên câu, phiên bản, quyền và độ phủ trước khi công bố. Các phép tính bảng dùng cùng tiêu đề cột, cùng kỳ dữ liệu và đơn vị.
- Có thể bật bộ suy diễn bằng `RAG_NLI_MODEL_DIR` trỏ tới checkpoint cục bộ đã đánh giá tiếng Việt và có nhãn `entailment`. Điều kiện, phủ định và số liệu vẫn đi theo kiểm tra tất định. Không có checkpoint thì giữ câu nguyên văn hoặc báo thiếu căn cứ.
- Khi nạp qua CLI, `add --registry <tệp JSON>` nhận metadata do người quản lý xác minh. Các khóa ngày có định dạng ISO, gồm `issued_at`, `confirmed_at`, `effective_from` và `effective_to`. Các khóa còn lại gồm `document_number`, `issuer`, `data_period`, `authority`, `scope`, `relation_type`, `target_document_id`, `verification_status` và `aliases`. Dùng `null` cho trường chưa rõ. Các quan hệ `replaces` và `repeals` cần ID tài liệu đích và phạm vi trùng khớp để loại văn bản cũ khi tra một mốc hiệu lực. Bản nạp cũ thiếu ngày hiệu lực đã xác minh vẫn tra nội dung bình thường.
- Vector được tái sử dụng khi nội dung tìm kiếm, ACL và fingerprint encoder trùng. Với bản cũ thiếu fingerprint, lần lập chỉ mục mới phải tính lại vector. Checkpoint tạo theo chính sách tự xác minh khác có thể cần chạy `reindex` với cấu hình hiện tại.

## Chế độ đọc qua LAN

Mặc định trình duyệt và WebView chỉ kết nối máy cục bộ. Để vận hành qua LAN, chuẩn bị địa chỉ IPv4 nội bộ, chứng thư TLS được trình duyệt tin cậy và tệp tài khoản. Mỗi tài khoản có `sha256` của mật khẩu ngẫu nhiên dạng URL-safe và một danh sách nhãn `acl` xác định tài liệu được đọc. Lưu mật khẩu riêng, chỉ ghi mã băm vào tệp cấu hình tài khoản. Khởi động lại server để áp dụng thay đổi tài khoản hoặc quyền đọc.

```json
{
  "reader": {
    "sha256": "<64 ký tự hex thường của mã SHA-256>",
    "acl": ["noi-bo"]
  }
}
```

```powershell
.venv\Scripts\python.exe app.py --browser --port 8501 --lan-host 192.168.1.10 `
  --lan-users C:\path\to\readers.json --lan-cert C:\path\to\server.pem `
  --lan-key C:\path\to\server-key.pem
```

Trình duyệt dùng tên tài khoản và mật khẩu đã cấp. Chế độ này cho phép hỏi đáp, xem trích dẫn và mở PDF trong phạm vi ACL. Việc nạp tài liệu và thay đổi cấu hình thực hiện ở chế độ cục bộ.
