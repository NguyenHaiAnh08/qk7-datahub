# Trợ lý Tri Thức Số — Local PDF RAG v4.0.7

Trợ lý hỏi đáp văn bản chạy hoàn toàn trên máy cục bộ. Chương trình nạp PDF và ảnh scan, đọc trang bằng lớp chữ gốc hoặc OCR, lập chỉ mục theo câu, rồi trả lời câu hỏi tiếng Việt. Mỗi ý trả lời đều kèm trích dẫn nguồn (tài liệu, trang, đoạn) và đã được kiểm chứng với văn bản gốc. Ý không có bằng chứng sẽ không được đưa ra.

## Kiến trúc

![Kiến trúc chương trình](docs/images/kien_truc_chuong_trinh.png)

Bản tương tác (bấm node để mở sơ đồ con file/hàm): tải [docs/architecture/kien_truc_chuong_trinh.html](docs/architecture/kien_truc_chuong_trinh.html) về rồi mở bằng trình duyệt. Sơ đồ do Archify sinh từ mã đã commit.

| Thành phần | Thư mục | Vai trò |
|---|---|---|
| Giao diện | `web/` | Trang chat và nạp tài liệu, chạy trong WebView2 hoặc trình duyệt |
| Ứng dụng và HTTP | `app.py`, `app_server/` | Khởi động, API, phân quyền ACL, truy cập LAN có xác thực |
| Điều phối worker | `ingestion_services/`, `runtime_support/` | Hàng đợi nạp, subprocess worker, pool CPU dùng chung, khóa tài nguyên |
| Nạp tài liệu | `Luong1_Nap_Tai_Lieu/`, `document_core/`, `language_core/` | Đọc trang, OCR, bố cục bảng, rà soát tiếng Việt, chia câu, embedding, công bố phiên bản |
| Hỏi đáp có kiểm chứng | `Luong2_Truy_Van/` | Tìm FTS/HNSW, thu bằng chứng theo mục, sinh câu trả lời, đối chiếu từng ý với nguồn |
| Dịch vụ model | `model_services/` | Runtime thường trú qua IPC, llama.cpp (GGUF: trả lời, rà ngữ pháp, embedding) |
| Lưu trữ | `storage/` | SQLite (chỉ mục, FTS, phiên), FAISS HNSW, cache câu trả lời |
| Đóng gói | `packaging/` | PyInstaller (EXE) và Inno Setup (bộ cài Windows) |
| Kiểm thử | `tests/` | Unit test, kiểm thử trình duyệt, ngân hàng câu hỏi hồi quy |

## Luồng xử lý chính

1. **Nạp:** tài liệu vào hàng đợi, worker đọc từng trang (lớp chữ hoặc OCR), ghép trang, rà chính tả, chia câu, tạo vector. Mỗi trang được checkpoint. Phiên bản chỉ chuyển READY khi kiểm đủ trang, FTS, vector và mã băm.
2. **Hỏi:** câu hỏi được phân loại (số liệu, thời gian, liệt kê, tóm tắt, mục/điều, so sánh…) và tách vế nếu là câu gộp. Hệ thống tìm theo từ khóa và vector, thu trọn mục chứa kết quả, đóng gói nguồn theo ngân sách token.
3. **Trả lời:** model chỉ viết từ nguồn đã cấp. Mỗi ý được đối chiếu trích dẫn, số liệu và ngữ nghĩa trước khi hiển thị. Vế nào thiếu bằng chứng sẽ được báo rõ là "Chưa xác định được".

## Chạy

Yêu cầu: Windows 10/11, Python 3.13, WebView2 Runtime, Tesseract và các model đặt trong thư mục `models/` cạnh thư mục chương trình.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements\requirements.txt
.\.venv\Scripts\python.exe app.py                          # cửa sổ WebView2
.\.venv\Scripts\python.exe app.py --browser --port 8501    # mở bằng trình duyệt
```

Dòng lệnh không giao diện:

```powershell
.\.venv\Scripts\python.exe -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json status
.\.venv\Scripts\python.exe Luong2_Truy_Van/hoi.py "Có bao nhiêu tài liệu?" --acl noi-bo
```

Hướng dẫn chi tiết (cấu hình model, Dev mode, đánh giá, build bộ cài): [docs/markdown/CHAY.md](docs/markdown/CHAY.md).

## Kiểm thử

```powershell
.\.venv\Scripts\python.exe -m pytest tests
```

Báo cáo kiểm thử theo ngân hàng câu hỏi nằm trong `docs/pdf/` (ví dụ `Bao_cao_kiem_thu_mau_2026-12-14.pdf`).

## Đóng gói

Số phiên bản lấy từ `packaging/VERSION`.

```powershell
.\.venv\Scripts\python.exe packaging\pyinstaller\build.py   # tạo TroLyTriThucSo.exe
.\.venv\Scripts\python.exe packaging\installer\build.py     # chuẩn bị runtime và tạo bộ cài
.\.venv\Scripts\python.exe packaging\release.py --publish   # gói cập nhật + đăng bản phát hành lên GitHub
```

Bộ cài cho chọn lối tắt màn hình chính và thành phần tùy chọn OXR-1.0 (nhận dạng công thức); gỡ cài đặt xóa hết tệp đi kèm và hỏi trước khi xóa thư viện. Runtime chỉ mang các thư viện app dùng (`packaging/installer/dependencies.py`).

Cập nhật: Cài đặt > Cập nhật kiểm tra `github.com/tuinehihi/Tro_ly_Tri_Thuc_So` khi bấm nút, tải gói mã nguồn (kiểm SHA256), đóng app, thay tệp rồi mở lại. Bản phát hành đổi runtime hoặc model thì đăng với `--full`; khi đó người dùng tải bộ cài đầy đủ.

Repo không chứa EXE, bộ cài, model hay dữ liệu chỉ mục.
