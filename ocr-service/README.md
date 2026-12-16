# QK7 DataHub — OCR Microservice (:8002)

Dịch vụ trích xuất ký tự quang học (OCR) chuyên dụng phục vụ việc đọc tự động và điền form văn bản hành chính/quân sự quét scan, dùng PaddleOCR (PP-OCRv5), VietOCR và PyMuPDF. Đọc toàn văn ngầm được chuyển sang [`ocr-nang-cao`](../ocr-nang-cao/README.md) (cổng `8003`).

---

## 1. Tính Năng Chính

- **Nhận dạng tiếng Việt chính xác cao:** `PP-OCRv5_mobile_det` tìm dòng chữ, VietOCR (`vgg_seq2seq`) đọc. Không nạp được VietOCR (hoặc `USE_VIETOCR=0`) thì PaddleOCR tự đọc bằng `latin_PP-OCRv5_mobile_rec`.
- **Phân tích bố cục văn bản hành chính:** Xử lý hiệu quả văn bản dạng 2 cột (Quốc hiệu / Cơ quan ban hành), bảng biểu, văn bản bị nghiêng hoặc có dấu mộc đỏ đè lên chữ.
- **Render ảnh siêu tốc:** Sử dụng `PyMuPDF` (fitz) viết bằng C render ảnh từ PDF trực tiếp trong bộ nhớ với độ phân giải tùy biến (150 DPI), không phụ thuộc binary Poppler ngoài.
- **Sắp xếp thứ tự đọc tự nhiên:** Tự động sắp xếp các khối chữ theo tọa độ hình học $(y, x)$, đảm bảo thứ tự đọc chuẩn xác cho văn bản hành chính.
- **Độc lập hoàn toàn:** Chạy trên tiến trình riêng biệt tại cổng `8002`, không block Event Loop của Node.js Gateway.

---

## 2. Thông Số Kỹ Thuật

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Framework** | FastAPI + Uvicorn |
| **Cổng dịch vụ** | `8002` (mặc định) |
| **Engine OCR** | `paddleocr` 3.7, `paddlepaddle` 3.3.0, `vietocr` 0.3.13 (Python 3.13) |
| **Bộ render PDF** | `PyMuPDF` (fitz $\ge$ 1.24.0) |
| **Hỗ trợ định dạng** | PDF (Tất cả phiên bản, bao gồm nén JBIG2) |
| **Độ trễ xử lý trang** | Tùy máy và tài liệu; số đo trên máy dev ở [`ocr-nang-cao/README.md`](../ocr-nang-cao/README.md) |

---

## 3. Danh Sách Endpoint API

### `GET /health`
Kiểm tra trạng thái sẵn sàng của dịch vụ.

**Response:**
```json
{
  "status": "ok",
  "service": "ocr-service",
  "port": 8002,
  "engine_active": "paddleocr",
  "lang": "vi"
}
```

### `POST /api/ocr/extract`
Trích xuất text từ các trang chỉ định của tệp PDF.

**Form Data:**
- `file`: Tệp PDF cần trích xuất (multipart/form-data).
- `pages`: Danh sách trang dạng JSON (ví dụ `"[1]"` hoặc `"[1, 2]"`) hoặc chuỗi phân tách bởi dấu phẩy `"1,2"`. Nếu để trống, mặc định xử lý trang 1.
- `dpi`: Độ phân giải render ảnh (mặc định `150`).

**Response mẫu:**
```json
{
  "success": true,
  "total_pages": 121,
  "pages_processed": [1],
  "results": [
    {
      "page": 1,
      "text": "CHÍNH PHỦ\nSố: 224/2026/NĐ-CP\nHà Nội, ngày 24 tháng 6 năm 2026\nNGHỊ ĐỊNH...",
      "line_count": 35,
      "confidence_avg": 0.954
    }
  ],
  "combined_text": "CHÍNH PHỦ\nSố: 224/2026/NĐ-CP...",
  "elapsed_seconds": 4.35,
  "error": null
}
```

### `POST /api/ocr/form`
Quét nhanh để điền form đăng tải: đọc phần đầu trang 1 và khối chữ ký. Dò từ trên xuống (văn bản ban hành đứng trước phụ lục): trang 1, rồi các trang giống trang ký và trang cuối theo thứ tự trong tệp, cuối cùng là các trang còn lại. Ở trang ký không cắt ảnh: tìm dòng trên cả trang, chỉ đọc dòng bắt đầu từ 40% bề ngang trở sang phải.

**Form Data:**
- `file`: Tệp PDF.
- `dpi`: mặc định `150` (`OCR_FORM_DPI`).
- `full_first_page`: `true` để đọc cả trang 1 (khi phần đầu thiếu thông tin).
- `skip_sign`: `true` để chỉ đọc phần đầu và trả danh sách trang cần dò.
- `sign_page`: chỉ đọc nửa phải trang này (đánh số từ 1), dùng để dò tiếp khi trang cuối không có người ký.

**Response:** `mode = "text"` nếu trang 1 là văn bản số (không quét); `mode = "ocr"` kèm `head_text`, `head_confidence`, `sign_text`, `sign_confidence`, `sign_page`, `sign_method` và `sign_candidates` (các trang cần dò, đúng thứ tự: `first_page`, rồi từ trên xuống các trang mang nhãn `text_layer` / `red_seal` / `two_columns` / `last_page`, cuối cùng là `scan`).

### `POST /api/ocr/pages`
Đọc một nhóm trang cho việc đọc ngầm toàn văn (`backend/src/ocr-queue.js`). Trang văn bản số lấy thẳng lớp chữ, trang quét thì OCR.

**Form Data:** `file`, `pages` (JSON, ví dụ `"[3,4,5]"`), `dpi` (mặc định `150`), `budget_seconds` (quá mức này thì dừng sau trang đang đọc, `0` = không hạn).

**Response:** `{ success, total_pages, results: [{ page, text, source: "text"|"ocr", confidence, seconds }] }`, chỉ gồm trang đã đọc xong.

Backend (`backend/src/form-scan.js`) gọi với `skip_sign=true` để lấy phần đầu trước, rồi dò theo `sign_candidates` và dừng ở trang đầu tiên có dấu hiệu khối chữ ký kèm dòng họ tên. Cả bước đọc tự động giới hạn `OCR_PARSE_DEADLINE_MS` (mặc định `120000`); quá hạn thì trả phần đã đọc và báo người đăng nhập tay.

Tỉ lệ phần đầu trang: `OCR_FORM_HEAD_RATIO` (mặc định `0.36`). Cách chọn trang và vùng chữ ký nằm ở `form_scan.py`.

Khi VietOCR sẵn sàng, PaddleOCR chỉ tìm vị trí dòng (không đọc chữ), VietOCR đọc.

---

## 4. Hướng Dẫn Cài Đặt & Vận Hành

### Cài đặt môi trường ảo (Virtualenv)
```powershell
cd d:\QK7_DataHub\qk7-datahub\ocr-service
python -m venv venv
.\venv\Scripts\pip install -r requirements.txt
```

### Khởi động dịch vụ
Chạy file batch tự động kiểm tra port và khởi động:
```powershell
.\start-ocr.bat
```
Hoặc khởi chạy thông qua `s.bat` từ thư mục gốc của dự án.

