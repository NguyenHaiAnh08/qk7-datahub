# Thư mục `setup/` — tệp cài đặt QK7 DataHub

Mọi tệp dùng để cài, cấu hình hoặc gỡ hệ thống nằm ở đây. Các tệp chạy hằng ngày (`s.bat`, `scripts/`) không nằm ở đây.

Mọi lệnh bên dưới chạy từ thư mục gốc dự án (`qk7-datahub`). Tệp `.bat` tự xin quyền Administrator khi cần.

## 1. Máy mới hoàn toàn: chạy theo thứ tự nào

Có hai đường. Chọn **một**.

### Đường A — Máy không có Internet (đã đóng gói bằng `scripts\dongbocode.bat`)

Cách này làm gần hết mọi việc, chỉ cần một tệp.

1. Cắm ổ di động chứa gói `QK7_Migrate` (có mã nguồn, Python 3.13, model Ollama, bản sao lưu `QK7_ThuVienSo.bak`).
2. Chạy `setup\cai-dat-may-moi-offline.bat` (hoặc bản sao đặt sẵn ở gốc `QK7_Migrate`). Tệp này làm lần lượt 7 bước:
   - **0** chọn thư mục nguồn và ổ đĩa, thư mục đích.
   - **1** cài phần mềm nền còn thiếu: Node.js từ 22.13, SQL Server, Ollama, driver ZK9500.
   - **2** chép mã nguồn và dữ liệu vào thư mục đích.
   - **3** khôi phục Python 3.13, thư viện Boxchat, PATH, sửa `pyvenv.cfg` của các venv.
   - **4** khôi phục model Ollama và model reranker.
   - **5** cấu hình SQL Server (Mixed Mode, cổng 1433), khôi phục CSDL `QK7_ThuVienSo` từ `.bak`, tạo `backend\.env`.
   - **6** đồng bộ IP LAN (`SERVER_IP`), DNS, chứng chỉ SSL, hosts, mở Firewall.
   - **7** kiểm tra lần cuối rồi khởi động `scripts\s.bat`.
3. Chạy không hỏi: `cai-dat-may-moi-offline.bat "D:\thu-muc-dich" --auto`.
4. Xong thì làm tiếp **mục 2** (việc sau cài).

### Đường B — Máy có Internet, cài từ mã nguồn

1. Cài sẵn Python 3.13 và Node.js từ 22.13. Cài SQL Server (Mixed Mode, TCP 1433) và Ollama.
2. Chạy `setup\setup.bat` (hoặc `npm run setup`). Tệp này nhận ra chế độ Online hay Air-Gap rồi làm 8 bước:
   - **0** kiểm tra Python và kết nối mạng.
   - **1** chuẩn bị gói offline vào `offline_packages\` (chỉ khi có mạng).
   - **2** `npm install` cho `backend` và `frontend`.
   - **3** tạo venv và cài thư viện cho `boxchat`, `ocr-service`, `fingerprint`.
   - **4** cài công cụ quét bảo mật Gitleaks và Semgrep.
   - **5** kiểm tra model AI và trọng số OCR.
   - **6** tạo các tệp `.env` còn thiếu từ mẫu.
   - **7** build giao diện ra `backend\public`.
   - **8** hiện hướng dẫn tiếp theo.
3. Cài OCR nâng cao (cổng 8003): chạy `setup\ocr-nang-cao-setup.bat`. Sau đó **tự chép** ba thư mục model vào `ocr-nang-cao\` vì không nằm trong git: `model\` (ProtonX), `tessdata\` (vie, eng), `ppocr\` (3 tệp .onnx).
4. Có card NVIDIA thì chạy thêm `setup\cai-gpu.bat` (xem bảng dưới).
5. Làm tiếp **mục 2**.

## 2. Việc sau khi cài (cả hai đường)

Thứ tự:

1. Mở `backend\.env`, kiểm tra `DB_SERVER`, `DB_PASSWORD`, `JWT_SECRET`, `FP_ENC_KEY`. Chạy thật phải đặt `APP_MODE=deploy` và đổi mật khẩu mặc định.
2. Chạy `node scripts\them-chi-muc.js` (thêm chỉ mục CSDL, chạy lại nhiều lần vẫn an toàn).
3. Chạy `setup\cai-quyen-sql.bat` **một lần** để bộ giám sát được phép bật/tắt dịch vụ SQL Server.
4. Cấp chứng chỉ HTTPS khi dùng `USE_HTTPS=true`: `powershell -ExecutionPolicy Bypass -File scripts\gen_cert.ps1 -Mode mkcert -Domain <IP_LAN>`.
5. Mở Firewall cổng 8000 (và 443, UDP 53 nếu bật DNS nội bộ). Đường A đã tự mở.
6. Khởi động: `s.bat` (hoặc `scripts\s.bat`). Xem trạng thái bằng `s.bat status`.

## 3. Máy con (trạm người dùng)

Làm khi máy con cần mở trang qua tên miền HTTPS:

1. Trên máy con, mở trình duyệt vào `http://<IP_MÁY_CHỦ>/ca`, bấm tải "Bộ cài 1-Click Windows", rồi chạy tệp tải về. Hoặc chép `setup\cai-dat-may-con.bat` sang rồi chạy `cai-dat-may-con.bat <IP_MÁY_CHỦ>`.
2. Máy con có đầu đọc vân tay: chạy `TQSQK7AgentSetup.exe` (tạo trên máy chủ bằng `python build_setup.py --server <IP>` trong `fingerprint\`, kết quả ở `fingerprint\dist\`). Xem `fingerprint\HUONG-DAN-CAI-DAT-MAY-CON.txt`. Cách cũ `setup-client.bat` cần Python, chỉ để dự phòng.
3. Gói USB riêng cho máy con: `deploy\https\may-con\cai-rootca-may-con.bat` đi kèm `rootCA.crt`.

## 4. Mô tả từng tệp trong `setup/`

| Tệp | Dùng để làm gì | Khi nào chạy |
|---|---|---|
| `setup.bat` | Cài đặt toàn diện từ mã nguồn (8 bước ở đường B). Gọi từ menu `s.bat` mục cài đặt hoặc `npm run setup`. | Máy mới có Internet; sau khi kéo bản có thêm thư viện |
| `cai-dat-may-moi-offline.bat` | Bung và cài trọn bộ từ gói `QK7_Migrate` (7 bước ở đường A), có thanh % tiến trình. | Máy mới không Internet |
| `ocr-nang-cao-setup.bat` | Tạo venv và cài thư viện cho OCR nâng cao (`ocr-nang-cao`, cổng 8003). Cần Internet. Không chép model. | Lần đầu cài OCR nâng cao |
| `cai-gpu.bat [cu126\|cu128\|cpu]` | Đổi torch/onnxruntime của OCR nâng cao sang bản GPU NVIDIA. `cu126` cho GTX 10xx đến RTX 40xx, `cu128` cho RTX 50xx, `cpu` để quay lại bản CPU. Phải tắt OCR nâng cao trước, cần Internet. | Máy có card NVIDIA mà Cài đặt OCR báo chưa dùng GPU |
| `ocr-service-setup.bat` / `.sh` | Cài OCR đời cũ (`ocr-service`, cổng 8002, PaddleOCR + VietOCR). Hỏi chọn CPU hay GPU. Bản `.sh` dành cho Linux (`GPU=1` để dùng GPU). | Khi dùng động cơ OCR cũ |
| `cai-quyen-sql.bat` / `.ps1` | Cấp cho tài khoản chạy bộ giám sát quyền bật/tắt riêng dịch vụ SQL Server, và đặt Windows tự bật lại SQL khi dịch vụ sập. Chỉ cấp quyền đó. | Một lần trên máy chủ, sau khi cài SQL |
| `cai-dat-may-con.bat` | Bộ cài 1-click cho máy con Windows: cài chứng chỉ gốc và gắn tên miền nội bộ. Cổng `/ca` của backend dùng tệp này làm mẫu để tạo bộ cài đúng IP. | Mỗi máy con |
| `setup-military-pki.ps1` | Tạo hạ tầng khóa công khai 2 tầng (Root CA, Issuing CA, chứng chỉ máy chủ) và xuất gói phát cho Windows, iPad (`.mobileconfig`) và máy trạm. | Một lần khi dựng hạ tầng chứng chỉ riêng |
| `setup-military-dns.ps1 -ServerIP <IP>` | Cập nhật tệp zone DNS nội bộ, và nếu máy chủ có vai trò DNS của Windows thì cập nhật cả bản ghi A. | Mỗi lần máy chủ đổi IP (`scripts\doi-ip.bat` gọi qua `switch-ip.ps1`) |
| `go-cai-dat-toan-bo.bat` | **Gỡ sạch** dự án: dừng dịch vụ, xóa mã, CSDL, Python, model Ollama, chứng chỉ, hosts, Firewall. Tự chép sang `%TEMP%` để chạy, xong tự xóa. | Chỉ khi muốn xóa hẳn khỏi máy. **Xóa không phục hồi được** |

Tệp **không** nằm ở đây, vì chúng đi theo gói riêng:
- `requirements.txt` của từng dịch vụ (nằm cạnh mã dịch vụ).
- `fingerprint\build_setup.py` (tạo `TQSQK7AgentSetup.exe`) và `fingerprint\setup-client.bat` (cách cũ), đi cùng `agent.py`.
- `deploy\https\may-con\cai-rootca-may-con.bat`, đi cùng `rootCA.crt` trên USB.

## 5. Lỗi hay gặp

- `cai-gpu.bat` báo lỗi khi cài torch: tắt hẳn OCR nâng cao, xóa thư mục `torch*` và `~orch*` trong `ocr-nang-cao\venv\Lib\site-packages`, đảm bảo trống ổ đĩa từ 8 GB, rồi chạy lại.
- Sau khi cài GPU, mở Cài đặt OCR. Nếu vẫn báo CPU thì dòng cảnh báo vàng nêu lý do và cách sửa; cổng 8003 `/health` cũng có các trường `gpu_*`.
- Các tài liệu liên quan: `docs\guides\SETUP_SERVER.md` (cài chi tiết từng bước), `docs\guides\TROUBLESHOOTING_HISTORY.md` (sự cố đã gặp).
