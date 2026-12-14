# Luồng 1 · Nạp tài liệu và lập chỉ mục

Chương trình CLI offline cho PDF, PNG, JPEG, TIFF, WebP và BMP.
Giải nén gói rồi đặt hoặc trỏ thư mục `models` từ `config.json`.
Các đường dẫn data và models được tính từ vị trí file cấu hình.

## Cách đọc mã Luồng 1

Theo một tài liệu từ lúc nhận tệp đến lúc tìm được một đoạn:

1. `__init__.py` đánh dấu gói. Khi chạy bằng `-m`, `__main__.py` chọn lệnh, đọc cấu hình và mở kho. Lệnh `add` gọi `index.enqueue` để lưu bản gốc và tạo hoặc tìm lại phiên bản.
2. Lệnh `run` gọi `pipeline.run_version`. Hàm này kiểm tra nhãn encoder, lấy danh sách trang đã ghi và chuyển các trang còn thiếu cho `vision.Vision.extract`.
3. `vision.py` chọn lớp chữ PDF hoặc OCR theo tín hiệu của trang. `layout.py` trả thứ tự đọc và ô bảng. Khi được cấu hình, `special.py` đối chiếu thứ tự bằng OvisOCR2 hoặc đọc vùng bảng bằng OXR. Nếu phải duyệt, `duyet.py` gắn nội dung xác nhận với số trang và tọa độ trong một phiên bản mới.
4. `prefetch.py` chuẩn bị trước một lô. Trong `pipeline.py`, các luồng CPU chuẩn hóa vùng thành đoạn rồi encoder tạo vector theo lô. `priority.py` quản lý khóa khi mã hóa trên GPU cục bộ.
5. `index.checkpoint` ghi đoạn, vector, FTS và trạng thái hoàn tất trang trong một giao dịch. `index.publish` đối chiếu các trang, đoạn và tệp chỉ mục rồi cập nhật `active`. Lệnh `search` chỉ trả đoạn thuộc phiên bản đang phục vụ mà người tìm có quyền đọc.

### Đọc từng khóa trong config.json

| Khóa | Ý nghĩa trong lần chạy |
| --- | --- |
| `data` | Gốc kho chứa bản gốc, SQLite, ảnh duyệt và chỉ mục theo phiên bản. Đường dẫn tương đối lấy mốc là thư mục chứa cấu hình. |
| `models` | Thư mục gốc để tìm checkpoint. Tính từ thư mục chứa cấu hình. |
| `embedding` | Tên thư mục encoder trong kho model khi dùng Sentence Transformers. |
| `embedding_revision` | Nhãn nhận diện bộ mã hóa, dùng khi kiểm tra tính tương thích của checkpoint. |
| `embedding_device` | Thiết bị chạy encoder cục bộ. |
| `embedding_batch` | Số đoạn tối đa trong một lô mã hóa. |
| `tesseract` | Lệnh Tesseract trên PATH hoặc đường dẫn đến chương trình. Đường dẫn tương đối có thư mục được tính từ vị trí cấu hình. |
| `tessdata` | Đường dẫn đến dữ liệu ngôn ngữ vie và eng. Mã ghép giá trị này với gốc **models**. |
| `protonx_model` | Checkpoint ProtonX dùng để hiệu chỉnh dòng chữ sau OCR. |
| `paddle_device` | Thiết bị dùng cho cả OCRv6 và PaddleOCR-VL. |
| `cpu_workers` | Số luồng chuẩn hóa các trang trong lô. |
| `prefetch_pages` | Số trang tối đa trong mỗi lô chuẩn bị trước. |
| `prefetch_bytes` | Giới hạn byte của vùng và phiếu duyệt sau khi mã hóa JSON UTF-8. Một trang riêng lẻ vượt ngưỡng sẽ báo lỗi. |
| `dictionary` | Các cặp chuỗi nguồn và chuỗi thay thế cho bản dùng để tìm kiếm. Bản nguyên văn được lưu riêng. |
| `docling_artifacts` | Thư mục tài nguyên Docling tính từ gốc model. |
| `vl_version` | Phiên bản pipeline PaddleOCR-VL được khởi tạo. |
| `vl_layout` | Thư mục trọng số phân vùng bố cục của pipeline VL. |
| `vl_rec` | Thư mục trọng số đọc nội dung của pipeline VL. |
| `runners` | Ánh xạ tên bộ đọc sang danh sách đối số lệnh. Mỗi đối số có thể dùng `{image}` hoặc `{models}`. |

## Cài và chạy trên Windows

Máy đích dùng Python 3.13.17. Kiểm tra phiên bản cụ thể trước khi tạo môi trường.
Máy chuẩn bị wheelhouse cần cùng hệ điều hành, kiến trúc và phiên bản Python với máy đích.
Nếu máy phát triển đã có môi trường và các thư viện phù hợp thì dùng trực tiếp Python của môi trường đó.

```powershell
py -3.13 --version
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --no-index --find-links .\wheelhouse -r requirements.txt -r requirements-ocr.txt -r requirements-layout.txt
.\.venv\Scripts\python.exe -m pip check
```

Trên máy có mạng, dùng `pip download --only-binary=:all: -d wheelhouse -r requirements.txt -r requirements-ocr.txt -r requirements-layout.txt` bằng Python môi trường tương ứng để kiểm tra wheel trước khi chuyển. Tesseract là chương trình riêng. Sửa khóa `tesseract` nếu executable chưa nằm trên PATH và đặt `vie.traineddata`, `eng.traineddata` vào đường dẫn `tessdata`.

Mã dùng cú pháp tương thích Python 3.11, 3.13 và 3.14. Khả năng cài thực tế phụ thuộc wheel của từng nền tảng, nhất là PaddlePaddle, Torch và FAISS. Gói yêu cầu Python 3.13.17 làm đích. Có thể cấu hình runner bằng đường dẫn Python của môi trường khác khi model cần runtime riêng.

```powershell
.\.venv\Scripts\python.exe -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json add .\vanban.pdf --doc vanban-57 --acl noi-bo --number 57-NQ/TW --date 2026-11-28
.\.venv\Scripts\python.exe -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json run
.\.venv\Scripts\python.exe -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json status
.\.venv\Scripts\python.exe -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json reviews 1
.\.venv\Scripts\python.exe -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json search "đổi mới sáng tạo" --principal noi-bo
```

Giữ nguyên `--doc` khi nhập bản mới của một tài liệu. Nạp cùng mã tài liệu, SHA-256, quyền và metadata trả về phiên bản cũ. `run --version ID` xử lý lại một bản dở dang. Mỗi kho chạy một worker ghi. Bản đang phục vụ chỉ đổi sau khi HNSW được đọc lại và tập ID trùng với metadata/FTS. Bản cũ vẫn phục vụ khi bản mới lỗi. Nên đặt kho trên ổ đĩa cục bộ hỗ trợ SQLite WAL.

## Ghép checkpoint

| Khóa | Định dạng thư mục hoặc ứng dụng |
| --- | --- |
| `embedding` | Thư mục xuất dạng Hugging Face/Sentence Transformers của Qwen3-Embedding-0.6B |
| `embedding_revision` | Nhãn cấu hình do người vận hành đặt. Đổi khi thay weights, tokenizer hoặc cách mã hóa |
| `protonx_model` | Thư mục checkpoint ProtonX có trọng số và `tokenizer.json` |
| `vl_layout`, `vl_rec` | Thư mục inference PaddleOCR-VL tương ứng chính xác với `vl_version` |
| `docling_artifacts` | Cây artifacts ngoại tuyến của Docling có Heron và TableFormer |
| `runners` | Lệnh cục bộ cho OvisOCR2, OXR hoặc ghi đè Docling/PaddleOCR-VL |

Mặc định encoder và Paddle chạy CPU. Để dùng GPU, cấu hình `embedding_device` thành `cuda`, và `paddle_device` thành `gpu:0` với bộ wheel và runtime tương ứng. Có thể đọc nhanh text PDF mà phần OCR chưa cần được khởi tạo.

### Giao diện OvisOCR2 và OXR

Hai adapter lệnh dùng khi đã biết bản model, định dạng checkpoint và runtime trên máy.
Cần một chương trình bọc runtime cụ thể để xuất hợp đồng sau.

```json
{
  "ovis": ["C:/runtime/ovis/python.exe", "C:/ocr/run_ovis.py", "{image}", "{models}"],
  "oxr": ["C:/runtime/oxr/python.exe", "C:/ocr/run_oxr.py", "{image}", "{models}"]
}
```

Đặt hai khóa này trong `runners`. Mỗi mục lệnh là một argument riêng, ứng dụng không chạy qua shell. Runner in đúng một JSON UTF-8 ra stdout và log ra stderr. Ovis nhận ảnh trang, OXR nhận ảnh cắt bảng/công thức. Tọa độ tương đối 0–1 tính từ góc trên trái ảnh đầu vào. Ovis xuất các vùng theo thứ tự đọc.

```json
{"regions":[{"text":"Tỷ lệ 9,5%","box":[0.1,0.2,0.4,0.3],"score":0.9,"kind":"text"}]}
```

Khi chưa khai báo Ovis/OXR, chương trình dùng thứ tự Docling và kết quả TableFormer. Tích hợp Ovis/OXR phụ thuộc runner thực tế. Với scan cần nhận dạng lại, PaddleOCR-VL chạy tại chỗ hoặc sử dụng mục `paddle_vl` trong `runners`. Cấu hình đường dẫn model rõ ràng và chạy trên máy đích ngắt mạng để kiểm tra toàn bộ nhánh.

## Dữ liệu đầu ra

- `data/originals/` chứa bản gốc theo SHA-256.
- `data/index.sqlite3` chứa phiên bản, quyền, checkpoint từng trang, các đoạn, FTS5 và con trỏ `active`.
- `data/versions/ID/vectors.faiss` là HNSW inner product. HNSW trả ID số nguyên trùng `chunks.id`. Mỗi bản có manifest chứa khóa tài liệu, quyền, SHA-256 và revision embedding.
- `data/versions/ID/*-review-*.png` chứa ảnh vùng có cách đọc mâu thuẫn hoặc độ tin cậy thấp. Lệnh `reviews` xem các cách đọc và tên ảnh. Các dòng đánh dấu `pending` được giữ để duyệt và được bỏ qua khi tạo đoạn. Lệnh approve tạo bản sửa; xem CHAY.md.
- `evidence` giữ trang thông qua `chunks.page`, bbox tỷ lệ, tên bộ đọc, offset ký tự, tiêu đề gần nhất trong trang và thông tin ô bảng khi Docling trả về.

Ứng dụng truy vấn cần lấy phiên bản từ `active` và đối chiếu ACL bằng danh tính do máy chủ xác thực trước khi trả kết quả. `search` là lệnh kiểm tra cục bộ, đối sánh cụm từ FTS và xếp hạng BM25. Luồng truy vấn vector và bộ điều phối ưu tiên truy vấn GPU thuộc phần tích hợp sau.

## Giới hạn xử lý

Prefetch giới hạn kích thước JSON và số trang trong lô, có một trang đang đọc để xác định kích thước. Ngưỡng này không đo RSS của Python, bộ nhớ của model, ảnh khi giải mã hoặc HNSW đang dựng. Ảnh TIFF nhiều trang được chuyển thành PDF trong bộ nhớ. Cắt đoạn theo dòng/vùng, tối đa 1.000 ký tự. Ngưỡng phát hiện chữ lỗi, hình scan và nhiều cột là heuristic. Đối chiếu nhận dạng hiện dựa vào vùng giao nhau và chuỗi số, cần kiểm tra thêm với tập tài liệu Việt Nam thực tế.

Đã kiểm tra tuyến PDF có lớp chữ bằng PyMuPDF, SQLite FTS5 và FAISS thật, với encoder giả lập. Các tình huống đã thử gồm nạp trùng, gián đoạn sau checkpoint, tiếp tục, kiểm tra ACL và chuyển phiên bản đang phục vụ. Runtime kiểm tra là Python 3.12. Chưa chạy checkpoint OCR hoặc Qwen thật trên Python 3.13.17.

## Tài liệu API

- [PaddleOCR pipeline](https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/OCR.html)
- [PaddleOCR-VL pipeline](https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/PaddleOCR-VL.html)
- [Danh mục model Docling](https://docling-project.github.io/docling/usage/model_catalog/)
