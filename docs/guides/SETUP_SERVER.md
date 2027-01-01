# HƯỚNG DẪN SETUP MÁY CHỦ SERVER & MÁY TRẠM CLIENT — TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB

Tài liệu hướng dẫn chi tiết quy trình thiết lập máy chủ (Server), cấu hình biến môi trường, khởi động hệ thống hàng ngày và cài đặt trạm máy quét sinh trắc học vân tay Client (ZKTeco ZK9500) trong mạng nội bộ Quân Khu 7.

---

## PHẦN A — SETUP MÁY SERVER (192.168.1.xxx)
*(Thay `192.168.1.xxx` bằng địa chỉ IP server thực tế trong mạng LAN)*

### 1. Kiểm tra môi trường hệ thống
Mở **PowerShell** và chạy các lệnh:
```powershell
node --version        # Yêu cầu >= 22.13 (Tải tại: https://nodejs.org/)
npm --version
python --version      # Yêu cầu Python 3.13.17 (Tải tại: https://www.python.org/downloads/)
```

### 2. Kiểm tra dịch vụ Microsoft SQL Server
Chạy lệnh kiểm tra SQL Server trong PowerShell:
```powershell
Get-Service | Where-Object {$_.Name -like "MSSQL*"}
```
> **Lưu ý:** Phải có ít nhất 1 service trạng thái **Running** (ví dụ: `MSSQLSERVER` hoặc `MSSQL$SQLEXPRESS`).

---

### 3. Cấu hình biến môi trường Backend (`backend\.env`)
Tạo hoặc mở file `backend\.env` và điền nội dung cấu hình:
```env
# ─── Server ───
PORT=8000
NODE_ENV=production

# ─── SQL Server ───
# localhost nếu cùng máy. IP máy khác nếu SQL Server ở máy khác.
DB_SERVER=localhost
DB_PORT=1433
DB_DATABASE=QK7_ThuVienSo
DB_USER=sa
DB_PASSWORD=<mật_khẩu_SQL_Server_thật_của_bạn>
DB_ENCRYPT=false
DB_TRUST_CERT=true

# ─── Bảo vệ đăng nhập ───
LOCKOUT_MAX_ATTEMPTS=6
LOCKOUT_WINDOW_MINUTES=15
IPBLOCK_MAX_ATTEMPTS=6
IPBLOCK_WRONG_PASSWORD_MAX_ATTEMPTS=15
IPBLOCK_WINDOW_MINUTES=15
IPBLOCK_DURATION_MINUTES=30

# ─── Chế độ chạy (dev | deploy) ───
# deploy: ẩn chọn nhanh tài khoản và Swagger. dev: chỉ dùng khi thử nghiệm.
APP_MODE=deploy

# ─── Parser ───
PARSER_STRICT_MODE=false

# ─── JWT ───
JWT_SECRET=<sinh_ngay_bên_dưới>
JWT_EXPIRES_IN=8h

# ─── Fingerprint ───
FP_ENC_KEY=REDACTED_SECRET
BRIDGE_TOKEN=CHANGE_ME_BRIDGE_TOKEN_32_CHARS_MIN

# ─── HTTPS / SSL (Chuẩn hóa Bảo Mật TLS 1.2+ theo Báo Cáo An Ninh v4.1) ───
USE_HTTPS=true
SSL_KEY_PATH=./certs/private-key.pem
SSL_CERT_PATH=./certs/cert.pem
```

* **`BRIDGE_TOKEN`** là mã chung giữa máy chủ và các trạm vân tay, tối thiểu 32 ký tự; thiếu hoặc ngắn hơn thì backend dừng ngay. Sinh bằng lệnh ở dưới.
* **Cùng giá trị, hai tên:** `backend\.env` dùng tên `BRIDGE_TOKEN`; tệp `.env` ở thư mục gốc dùng tên `FINGERPRINT_BRIDGE_TOKEN`, chỉ để `fingerprint\s-agent.bat` và `scripts\generate-client-config.bat` đọc. Đổi mã thì đổi cả hai chỗ.
* **Biến có ở cả hai tệp `.env`** thì giá trị ở tệp gốc được dùng.
* **Sinh `JWT_SECRET` mới:** Chạy lệnh sau trong PowerShell, copy chuỗi sinh được và dán vào `JWT_SECRET` trong `.env`:
```powershell
[Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

---

### 4. Cấu hình biến môi trường AI boxchat (`boxchat\.env`)
Tạo hoặc mở file `boxchat\.env` (hoặc copy từ `boxchat\.env.example`):
```env
PORT=8001
HOST=0.0.0.0
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:3b
OLLAMA_EMBED_MODEL=bge-m3
OLLAMA_KEEP_ALIVE=3m
OLLAMA_NUM_CTX=4096
OLLAMA_EMBED_NUM_CTX=2048
OLLAMA_NUM_GPU=99
BACKEND_UPLOADS_DIR=../backend/uploads
BACKEND_API_URL=http://127.0.0.1:8000
QDRANT_STORAGE_PATH=./local_storage/qdrant_data
```

> **Chặn Ollama nối ra ngoài:** đặt biến môi trường người dùng `setx OLLAMA_NO_CLOUD 1` rồi khởi động lại Ollama. Ghi trong `.env` không có tác dụng với tiến trình `ollama serve` chạy riêng.

Quản trị viên chỉnh model và thông số chat trên web (menu tài khoản → **Cài đặt AI**), không cần sửa tệp này hay khởi động lại.

---

### 4.1. Biến tùy chọn (`backend\.env`)

| Biến | Mặc định | Ý nghĩa |
| :--- | :--- | :--- |
| `ADMIN_BOOTSTRAP_NO_FP` | tắt | `true`: cho `USR-001` chưa có vân tay đăng nhập bằng mật khẩu (mục 7). Dùng xong phải bỏ |
| `QUICK_LOGIN_PASSWORD` | có sẵn trong mã | Mật khẩu điền sẵn khi chọn nhanh tài khoản, chỉ có tác dụng khi `APP_MODE=dev` |
| `AI_INTERNAL_KEY` | tắt | Khoá giữa backend và boxchat. Đặt **cùng giá trị** ở `backend\.env` và `boxchat\.env`; cổng 8001 khi đó từ chối lời gọi thiếu khoá (trừ `/ai/health`) |
| `AGENT_ALLOW_LEGACY` | `true` | `false`: chỉ nhận agent vân tay bản mới. Đặt khi mọi máy con đã cập nhật |
| `QK7_CHAT_LOG`, `QK7_CHAT_LOG_DAYS` | bật, `90` | `off` tắt nhật ký chat; số ngày giữ nhật ký |

---

### 5. Cài đặt dependencies (Chỉ lần đầu)
Có thể chạy trình cài đặt tự động **`setup\setup.bat`** (thư mục `setup` ở gốc dự án) (tự động nhận diện chế độ Online hoặc Air-Gap Offline qua `offline_packages`), hoặc mở Command Prompt (CMD) cài thủ công lần lượt:
```cmd
cd /d D:\QK7_DataHub\qk7-datahub\backend
npm install

cd /d D:\QK7_DataHub\qk7-datahub\frontend
npm install

cd /d D:\QK7_DataHub\qk7-datahub\boxchat
pip install -r requirements.txt

cd /d D:\QK7_DataHub\qk7-datahub\fingerprint
pip install -r requirements.txt
```
*(Dịch vụ OCR `:8002` dùng virtualenv riêng trong `ocr-service\venv`, xem chi tiết ở Mục D.4 hoặc chạy qua `setup\setup.bat`).*

---

### 5.1. Cấp chứng chỉ SSL/TLS cục bộ (Bắt buộc nếu USE_HTTPS=true)
> **Lưu ý an ninh:** Do nguyên tắc bảo vệ Private Key, các tệp `*.pem` không được đưa lên GitHub. Trên mỗi máy chủ triển khai mới, cần chạy lệnh tạo chứng chỉ:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\gen_cert.ps1 -Mode mkcert -Domain 192.168.1.xxx
```
*(Cặp file `backend/certs/cert.pem` và `backend/certs/private-key.pem` sẽ được tự động khởi tạo chuẩn SAN cho cả IP LAN và localhost)*

---

### 6. Đóng gói giao diện Frontend (Production Build)
Chạy lệnh build tại thư mục `frontend`:
```cmd
cd /d D:\QK7_DataHub\qk7-datahub\frontend
npm run build
```

Kiểm tra file build đã vào `backend/public/`:
```cmd
dir D:\QK7_DataHub\qk7-datahub\backend\public\index.html
```

---

### 7. Đăng nhập quản trị viên lần đầu
Dự án không có script tạo CSDL hay tài khoản: cả hai lấy từ bản sao lưu `QK7_ThuVienSo.bak` (Phần E).

Quản trị viên chưa có vân tay thì không đăng nhập được. Với `USR-001`:
1. Đặt `ADMIN_BOOTSTRAP_NO_FP=true` trong `backend\.env`, khởi động lại backend.
2. Đăng nhập bằng mật khẩu, mở trang **Quản lý người dùng**, đăng ký vân tay cho chính tài khoản này.
3. Xoá dòng `ADMIN_BOOTSTRAP_NO_FP`, khởi động lại backend.

Người dùng tạo mới có mật khẩu mặc định `123456789` (đổi bằng `DEFAULT_USER_PASSWORD`). Ai còn dùng mật khẩu mặc định sẽ được nhắc đổi sau khi đăng nhập.

### 7.1. Cập nhật CSDL sau khi lấy bản mã mới
Chạy ở thư mục gốc, chạy lại nhiều lần được:
```cmd
node scripts/them-chi-muc.js
node scripts/them-cot-chat-luong-trang.js
```
Lệnh thứ hai thêm hai cột `quality`, `quality_note` cho bảng `DOCUMENT_PAGE` (nhãn chất lượng trang OCR).

Từ v1.8.159 (tách hai cổng), quyền theo vai trò đổi; chạy thêm trên mỗi máy, ở thư mục `backend/`:
```cmd
node ../scripts/cap-quyen-tach-cong.js
```
Sau đó khởi động lại backend để phiên nhận quyền mới.

---

### 8. Mở Firewall Windows trên máy Server
Chạy PowerShell (Run as Administrator) mở cổng `8000` (Gateway), `443` (HTTPS chuẩn khi `USE_HTTPS=true`) và UDP `53` (nếu bật DNS nội bộ) cho các máy Client trong mạng LAN:
```powershell
New-NetFirewallRule -DisplayName "QK7 Backend 8000" -Direction Inbound -LocalPort 8000 -Protocol TCP -Action Allow
New-NetFirewallRule -DisplayName "QK7 Backend HTTPS 443" -Direction Inbound -LocalPort 443 -Protocol TCP -Action Allow
New-NetFirewallRule -DisplayName "QK7 Internal DNS 53" -Direction Inbound -LocalPort 53 -Protocol UDP -Action Allow
```

---

## PHẦN B — CHẠY SERVER (HÀNG NGÀY)

1. **Khởi động hệ thống máy chủ (Backend `:8000`/`:443`, AI boxchat `:8001`, OCR Service `:8002`, OCR nâng cao `:8003`, reranker `:8004`, DNS nội bộ `:53`):**
   - Click đúp vào tệp `s.bat` ở thư mục gốc (hoặc chạy `scripts\s.bat`).
   - `ocr-nang-cao` chỉ được bật khi đã có `ocr-nang-cao\venv\Scripts\python.exe` (cài bằng `setup\ocr-nang-cao-setup.bat`); chưa cài thì `s.bat` báo cảnh báo và OCR dùng PaddleOCR + VietOCR.
2. **Khởi động trạm quét vân tay trên máy chủ (nếu server có cắm máy quét ZK9500):**
   ```cmd
   cd /d D:\QK7_DataHub\qk7-datahub\fingerprint
   python agent.py
   ```

---

### Đo hiệu năng (tùy chọn, trong `backend/.env`)

| Biến | Mặc định | Ý nghĩa |
| :--- | :--- | :--- |
| `PERF_TIMING` | `true` | `false` tắt toàn bộ đo thời gian |
| `PERF_TRACE` | `true` | `false` tắt đo từng bước (bảng đo không còn dấu vết máy chủ) |
| `PERF_TRACE_KEEP` | `600` | Số tác vụ gần nhất giữ trong bộ nhớ |
| `PERF_SAMPLE_MS` | `2000` | Chu kỳ lấy mẫu tài nguyên máy chủ (ms) |

Xem số liệu: đăng nhập tài khoản ROL-01, nhấn `Ctrl+Shift+M`. Sau khi cập nhật mã cần build lại giao diện và khởi động lại backend.

### Cài đặt AI & nhật ký thời gian chat

- **Cài đặt AI:** đăng nhập tài khoản ROL-01 → menu tài khoản → **Cài đặt AI**. Chọn "Tự động theo máy" (mặc định) hoặc "Tự chỉnh". Lưu ở `backend\config\ai-settings.json` (không đưa lên Git, tự tạo khi bấm lưu); có hiệu lực từ câu hỏi kế tiếp. Chép file này sang máy có CPU/RAM/GPU khác thì tự quay về chế độ tự động. Chi tiết xem [SYSTEM_ARCHITECTURE.md §7.4](../architecture/SYSTEM_ARCHITECTURE.md).
- **Số câu chat xử lý song song:** đặt biến môi trường hệ thống `OLLAMA_NUM_PARALLEL` cho Ollama rồi khởi động lại Ollama (màn hình Cài đặt AI không chỉnh được mục này).
- **Thời gian trả lời chat:** ghi ở `backend\logs\thoi-gian-chat.log` (thời điểm, mili-giây, mã HTTP, chế độ, cấp quyền, `retrieval_mode`, thời gian đường truyền/chờ/nạp/chạy model; không ghi nội dung câu hỏi).
- **Nhật ký chat (mọi câu hỏi và trả lời):** ghi ở `chat\chat-YYYY-MM-DD.jsonl`, mặc định trong thư mục `qk7-nhat-ky-chat` **nằm cạnh** thư mục dự án (ví dụ `D:\QK7_DataHub\qk7-nhat-ky-chat\`), đổi bằng biến `QK7_QUESTION_LOG_DIR`. Thư mục này nằm ngoài dự án nên `dongbocode.bat` không chép; cần giữ lại thì chép tay.
- **Sau khi cập nhật bản có thay đổi kho AI** (làm sạch chữ, tên mục): khởi động lại boxchat rồi chạy "Đồng bộ kho AI" (`sync-all`) để tài liệu cũ có vector theo cách mới.
- **Lấy bản có kho vectơ tự khoá (v1.8.127):** tắt boxchat rồi chạy `boxchat\venv\Scripts\python.exe boxchat\bu_vecto.py` một lần để tạo vectơ còn thiếu (chạy lại được nếu đứt giữa chừng).

### Biến môi trường OCR (`ocr-service\.env`, tùy chọn)

| Biến | Mặc định | Ý nghĩa |
| :--- | :--- | :--- |
| `HOST` / `PORT` | `127.0.0.1` / `8002` | Địa chỉ nghe của ocr-service (chỉ mở `0.0.0.0` khi backend ở máy khác và đã chặn tường lửa) |
| `USE_VIETOCR` | `1` | `0` thì PaddleOCR tự đọc bằng `latin_PP-OCRv5_mobile_rec` |
| `PADDLE_DEVICE` / `VIETOCR_DEVICE` | `auto` / `cpu` | Thiết bị chạy PaddleOCR / VietOCR |
| `OCR_DEFAULT_DPI` / `OCR_MAX_DPI` | `150` / `300` | Độ phân giải render trang |
| `OCR_NC_URL` | `http://127.0.0.1:8003` | Địa chỉ ocr-nang-cao |
| `OCR_BG_BOOK_HOURS` | (trống) | Giờ được đọc sách Thư viện số, dạng `18-6` (từ 18h đến trước 6h). Trống = lúc nào cũng được. Văn bản số không bị giới hạn |
| `OCR_NC_HEALTH_TIMEOUT` | `5` | Giây chờ `/health` của ocr-nang-cao; quá hạn lúc đang bận thì giữ trạng thái lần trước |

**Reranker (`reranker-service/`, cổng `8004`, chỉ nghe `127.0.0.1`, tùy chọn):** xếp lại câu nguồn cho chat AI. `scripts\s.bat` tự chạy khi `AI_RERANKER_ENABLED=1` **và** có model ở `models\bge-reranker-v2-m3-int8` cạnh thư mục dự án; bộ giám sát tự bật lại khi sập. Dịch vụ dùng khoảng 1 GB RAM.

| Biến | Mặc định | Ý nghĩa |
| :--- | :--- | :--- |
| `AI_RERANKER_ENABLED` (`backend\.env`) | trống | `1`: chat AI dùng reranker và `s.bat` chạy dịch vụ cổng 8004 (nếu có model). Trống hoặc `0`: chat dùng cosine, `s.bat` và bộ giám sát không chạy dịch vụ. Backend ghi một dòng trạng thái reranker lúc khởi động, cờ bật mà cổng 8004 chưa trả lời thì cảnh báo. `scripts\doi-ip.bat` (và trình cài máy mới khi đổi IP) tự đặt `1` nếu biến còn trống và máy có model |
| `AI_RERANKER_TIMEOUT_MS` (`backend\.env`) | `8000` | Quá hạn thì chat quay về cách xếp hạng cũ |
| `AI_STRUCTURED_FORMAT` (`backend\.env`) | bật | Model viết câu trả lời theo JSON ép định dạng (mã nguồn chỉ chọn được trong các câu đã đưa, tránh gắn nhãn bịa). `0`, `false` hoặc `off`: tắt, hỏi model dạng chữ thường. JSON hỏng thì tự lùi về cách thường |
| `AI_BO_LUAT` (`backend\.env` và `boxchat\.env`) | trống | `moi`: dùng bộ luật trả lời mới, hậu kiểm không xoá dòng, chỉ nhắc con số chưa đối chiếu được (`AI_STRUCTURED_FORMAT` khi đó không dùng). Trống: luật cũ |
| `AI_TOTAL_TIMEOUT_MS` (`backend\.env`) | `210000` | Tổng thời gian tối đa cho một lượt hỏi chat (mili giây), mọi đường trả lời dùng chung. Quá thì trả kết quả tra cứu CSDL kèm dòng báo. Cài đặt AI đặt hạn model dài hơn thì hạn chung bằng hạn đó cộng 30 giây |
| `RERANKER_MODEL_DIR` (`.env` gốc) | `..\models\bge-reranker-v2-m3-int8` | Đặt khi model ở chỗ khác |

Sửa `.env` xong phải khởi động lại bằng `s.bat`.

Các biến `OCR_ENGINE`, `MONKEY_*` của MonkeyOCRv2 **không còn dùng**, có thể xóa khỏi `.env` cũ.

---

### Ảnh nền trang đăng nhập
Nền động là `frontend\public\videos\tech-matrix-bg-nhe.gif` (46 MB). Ảnh tĩnh khi tắt video là `tech-matrix-bg-poster.webp` cùng thư mục, lấy từ khung đầu của GIF. Thay GIF thì tạo lại ảnh này rồi build giao diện. GIF nặng hơn nhiều sẽ làm trang đăng nhập khựng.

---

## PHẦN C — SETUP MÁY CLIENT (192.168.1.X)

### C.1. Cách chính: bộ cài `TQSQK7AgentSetup-V2.exe`
**Trên máy chủ, làm một lần.** Cần `BRIDGE_TOKEN` trong `backend\.env`, `rootCA.pem` của mkcert, cặp `fingerprint\cert.pem` và `private-key.pem` (tạo bằng `mkcert 127.0.0.1 localhost`), Python có `pyinstaller`.
```cmd
cd /d D:\QK7_DataHub\qk7-datahub\fingerprint
python build_setup.py --server 192.168.1.229
```
Kết quả: `fingerprint\dist\TQSQK7AgentSetup-V2.exe`. Đổi IP máy chủ hoặc đổi `BRIDGE_TOKEN` thì phải tạo lại.

**Trên máy con.** Không cần Python hay quyền quản trị.
1. Cài driver ZKTeco ZK9500 (việc duy nhất phải cài tay), cắm đầu đọc.
2. Chép và chạy `TQSQK7AgentSetup-V2.exe`. Bộ cài đặt vào `%LOCALAPPDATA%\QK7Agent`, tạo lối tắt "Bộ Quét Vân Tay - Trung Tâm Dữ Liệu Số V.2". Bản V.2 **không tự chạy cùng Windows**: cần quét thì mở lối tắt trên Desktop. Cài đè sẽ xoá mục tự chạy của bản cũ.
3. Windows hỏi cài chứng chỉ thì bấm **Yes**, rồi mở lại trình duyệt.
4. Mở `https://127.0.0.1:9001/device-id`, thấy mã thiết bị là xong.

- Cài không hỏi: thêm `/silent`. Gỡ: thêm `/uninstall` hoặc gỡ trong **Settings > Apps**.
- Cài đè lên bản cũ `QK7FingerprintAgent.exe` được, mã thiết bị giữ nguyên.
- Không chép `device_id.txt` từ máy khác: mỗi máy phải có mã riêng.

> ⚠️ Tệp cài chứa `BRIDGE_TOKEN`. Chỉ chia sẻ trong mạng nội bộ. Nghi lộ mã thì đổi mã, tạo lại bộ cài và cài lại cho mọi máy con.

Hướng dẫn đầy đủ và lỗi thường gặp: [HUONG-DAN-CAI-DAT-MAY-CON.txt](../../fingerprint/HUONG-DAN-CAI-DAT-MAY-CON.txt).

### C.2. Cách dự phòng: cài thủ công bằng Python
Chỉ dùng khi không tạo được bộ cài. Làm lần lượt các bước 1–7 dưới đây.

### 1. Cài driver ZK9500 & Python
- Cài đặt driver cho máy quét quang học ZK9500.
- Kiểm tra file driver:
  ```cmd
  dir C:\Windows\System32\libzkfp.dll
  ```
- Kiểm tra Python (yêu cầu >= 3.10, tick chọn "Add Python to PATH"):
  ```cmd
  python --version
  ```

### 2. Cài chứng chỉ rootCA vào Windows Root Store
Mở PowerShell (Run as Administrator) trên máy Client:
```powershell
# Copy rootCA.pem từ share LAN của server về client (nếu chưa có)
Copy-Item "\\192.168.1.229\QK7Share\rootCA.pem" "C:\QK7Agent\rootCA.pem" -Force

# Cài vào Windows Root Store
Import-Certificate -FilePath "C:\QK7Agent\rootCA.pem" -CertStoreLocation Cert:\LocalMachine\Root
```

### 3. Tạo thư mục trạm máy quét `C:\QK7Agent\`
Tạo thư mục `C:\QK7Agent\` trên máy Client với cấu trúc:
```text
C:\QK7Agent\
├── agent.py
├── libzkfp.dll
├── requirements.txt
├── s-agent.bat
├── .env                    ← sửa ở bước 4
└── (chưa có device_id.txt — sẽ tự sinh khi chạy lần đầu)
```

### 4. Cấu hình file `C:\QK7Agent\.env`
Tạo/sửa file `.env` trên máy Client (thay IP bằng IP máy server thực tế):
```env
# Cấu hình cho MÁY CLIENT — KHÔNG dùng localhost
BACKEND_WS_URL=ws://192.168.1.229:8000/ws/fingerprint
BRIDGE_TOKEN=<giống BRIDGE_TOKEN trong backend\.env của máy chủ>
DEVICE_SERVER_HOST=127.0.0.1
DEVICE_SERVER_PORT=9001
MATCH_SCORE_THRESHOLD=45
```

### 5. Cài đặt Python dependencies cho Agent
Mở CMD tại máy Client và chạy:
```cmd
cd /d C:\QK7Agent
pip install -r requirements.txt
```

### 6. Chạy thử nghiệm Fingerprint Agent
```cmd
cd /d C:\QK7Agent
python agent.py
```
*(Hoặc click đúp file `s-agent.bat`)*

### 7. Đăng ký tự động chạy khi Login Windows (Startup)
Để quân nhân / cán bộ không phải mở CMD mỗi sáng, đặt shortcut vào Startup:
1. Nhấn **Win + R**, gõ `shell:startup`, bấm **Enter**.
2. Trong thư mục vừa mở, click chuột phải → **New** → **Shortcut**.
3. Trong ô *"Type the location of the item"*, nhập:
   ```text
   C:\QK7Agent\s-agent.bat
   ```
4. Bấm **Next** → đặt tên `QK7 Fingerprint Agent` → bấm **Finish**.

---

## 🌐 KIỂM TRA TRUY CẬP HOÀN TẤT

Sau khi thiết lập hoàn tất, mở trình duyệt từ máy Client hoặc Server để kiểm tra:
* **Giao diện Web TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB:** 👉 **`https://192.168.1.229:8000`** *(hoặc `https://trungtamdulieuso.tqsqk7.edu` nếu đã bật HTTPS/DNS nội bộ; `http://192.168.1.229:8000` nếu tắt HTTPS)*
* **Tài liệu Swagger API:** `https://192.168.1.229:8000/api-docs` *(khi `APP_MODE=dev`)*
* **Microservice AI boxchat:** `http://127.0.0.1:8001/docs`
* **Microservice OCR (PaddleOCR + VietOCR):** `http://127.0.0.1:8002/docs`
* **Trạm kiểm soát vân tay nội bộ:** `https://127.0.0.1:9001/device-id` *(`http://` khi agent thiếu chứng chỉ)*

---

## PHẦN D — TRẢI NGHIỆM TRÊN MÁY TÍNH BẢNG IPAD AIR M4 (IPADOS)

### 1. Kết nối mạng WiFi quân khu
- Kết nối máy tính bảng iPad Air M4 (11-inch hoặc 13-inch) vào mạng WiFi nội bộ cùng dải mạng LAN với máy chủ Server (ví dụ: `192.168.1.xxx`).

### 2. Truy cập qua trình duyệt iPadOS
- Mở một trong các trình duyệt: **Safari**, **Google Chrome**, **Google App** hoặc **Cốc Cốc**.
- Nhập địa chỉ: **`http://192.168.1.229:8000`** *(thay bằng IP máy chủ Server)*.

### 3. Tùy chỉnh chế độ hiển thị
- Chạm vào nút **Chuyển chế độ thiết bị** trên thanh Header (icon Máy tính / Tablet) để chuyển sang chế độ **iPad Touch UI** tối ưu thao tác ngón tay (Touch Target ≥ 44×44px, thanh điều hướng dạng viên thuốc căn giữa).
- Hỗ trợ hoàn hảo cả **Chế độ để ngang (Landscape - 1210×802px)** và **Chế độ để dọc (Portrait - 834×1178px)** mà không bị vỡ layout, tràn chữ hay lệch khung hình.
- Khi cần xem trên màn hình máy tính bàn, chạm chuyển sang chế độ **PC Widescreen** để sử dụng cụm nút bấm chuyển trang màu sắc chuyên biệt (`Đăng tải`, `Trung tâm thư viện số`, `Đơn vị của tôi`, `Quản trị`) ổn định, không bị nhảy vị trí khi chuyển trang.


### 4. Khởi tạo & Cấu hình OCR Microservice (:8002 - PaddleOCR)
Microservice OCR chuyên biệt xử lý bóc tách văn bản scan và tự động điền form, độc lập với Gateway Node.js:
```powershell
# Bước 1: Di chuyển vào thư mục ocr-service
cd d:\QK7_DataHub\qk7-datahub\ocr-service

# Bước 2: Tạo môi trường ảo Virtualenv
python -m venv venv

# Bước 3: Cài PaddlePaddle trước (bản CPU; bản GPU xem ghi chú trong requirements.txt)
.\venv\Scripts\pip install paddlepaddle==3.3.0

# Bước 4: Cài các thư viện còn lại (PaddleOCR 3.7, VietOCR)
.\venv\Scripts\pip install -r requirements.txt

# Bước 5: Khởi động thử nghiệm
.\start-ocr.bat
```
*Dịch vụ sẽ tự động mở trên cổng `8002` khi bạn chạy `s.bat` từ thư mục gốc của hệ thống.*

**OCR nâng cao (`ocr-nang-cao/`, cổng `8003`, tùy chọn):** đọc toàn văn ngầm chính xác hơn. Cách cài và ba thư mục model cần chép tay xem [ocr-nang-cao/README.md](../../ocr-nang-cao/README.md). Không cài thì hệ thống vẫn đọc bằng PaddleOCR + VietOCR.

---

## PHẦN E — DI CHUYỂN / BÊ NGUYÊN 1:1 SANG MÁY MỚI (OFFLINE / AIR-GAP)

Quy trình chuẩn khi cần chuyển toàn bộ hệ thống (mã nguồn, `node_modules`, `ocr-service\venv`, trọng số AI/OCR, dữ liệu PDF `uploads`, vector Qdrant, `.env`, CSDL SQL Server và model Ollama) sang một máy chủ mới **hoàn toàn Offline** thông qua ổ cứng di động (ví dụ ổ **`F:\`**).

> **Lưu ý quan trọng:** Không nén trực tiếp thư mục dự án bằng trình nén mặc định của Windows Explorer hoặc WinRAR vì `backend\node_modules\qk7-datahub` có thể chứa Junction trỏ vòng về thư mục gốc gây lỗi `Path too long` hoặc treo nén. Luôn dùng **`robocopy /XJ`** (bỏ qua Junction) để sao chép sạch sẽ.

### Cách nhanh — `scripts\dongbocode.bat`
Chạy trên máy nguồn: chép dự án (có hoặc không kèm skill), `ocr-nang-cao\venv`, model OCR, model reranker (nếu có), Python, model Ollama và bản sao lưu CSDL sang `F:\QK7_Migrate`, rồi tự kiểm tra gói. Script chép kiểu **mirror**: tệp thừa trong các thư mục đích bị xoá.

> ⚠️ **Gói trên ổ di động chứa `.env` (mật khẩu, khoá bí mật), toàn bộ `uploads` (kể cả văn bản mật) và bản sao lưu CSDL, không được mã hoá.** Bảo quản ổ như tài liệu mật.

Các bước thủ công dưới đây dùng khi không chạy script.

### Giai đoạn 1 — Đóng gói từ Máy trạm cũ sang ổ di động (`F:\QK7_Migrate`)

> **Cách nhanh:** chạy `scripts\dongbocode.bat`. Chọn **[1]** để chép toàn bộ kể cả skill, hoặc **[2]** để chép mà không lấy skill (`.agents`, `.agent`, `.claude`, `.design-references`, `ANTIGRAVITY_MASTER_BRAIN.md`, `skills-lock.json`, `CLAUDE.md`). Script tự làm các bước 1–4 bên dưới: chép dự án, chép `ocr-nang-cao\venv` thật (giải Junction), `Python313`, `ollama_models`, backup `QK7_ThuVienSo.bak` mới nhất. Sau đó nó đặt sẵn `cai-dat-may-moi-offline.bat` ở gốc ổ, kiểm định 15 hạng mục và báo file thêm / sửa / xóa. Các bước thủ công dưới đây dùng khi cần làm từng phần.

1. **Copy toàn bộ thư mục dự án (bỏ qua Junction vòng lặp, cache biên dịch & file `.lock` tạm của Qdrant):**
   ```cmd
   robocopy "D:\QK7_DataHub\qk7-datahub" "F:\QK7_Migrate\qk7-datahub" /E /XJ /MT:8 /R:1 /W:1 /XD __pycache__ .mypy_cache /XF *.lock
   ```
   Nếu model OCR trong dự án là Junction trỏ sang `D:\QK7_DataHub\models`, lệnh trên bỏ qua chúng, phải chép thêm (cùng model reranker):
   ```cmd
   robocopy "D:\QK7_DataHub\models\ocr-service" "F:\QK7_Migrate\qk7-datahub\ocr-service\model_weight" /E /MT:8
   robocopy "D:\QK7_DataHub\models\ocr-nang-cao" "F:\QK7_Migrate\qk7-datahub\ocr-nang-cao" /E /MT:8
   robocopy "D:\QK7_DataHub\models\bge-reranker-v2-m3-int8" "F:\QK7_Migrate\models\bge-reranker-v2-m3-int8" /E /MT:8
   ```
2. **Copy môi trường Python 3.13 (chứa sẵn thư viện cho `boxchat` và `fingerprint`):**
   ```cmd
   robocopy "%LOCALAPPDATA%\Programs\Python\Python313" "F:\QK7_Migrate\Python313" /E /XJ /MT:8
   ```
3. **Copy các model LLM của Ollama (ví dụ `qwen2.5:3b`, `bge-m3`):**
   ```cmd
   robocopy "%USERPROFILE%\.ollama\models" "F:\QK7_Migrate\ollama_models" /E /MT:8
   ```
4. **Backup cơ sở dữ liệu SQL Server (`QK7_ThuVienSo`):**
   ```cmd
   sqlcmd -S localhost\SQLEXPRESS -E -Q "BACKUP DATABASE [QK7_ThuVienSo] TO DISK = N'F:\QK7_Migrate\QK7_ThuVienSo.bak' WITH INIT"
   ```
   *(Lưu ý: không dùng `WITH COMPRESSION` vì SQL Server Express Edition không hỗ trợ tùy chọn nén backup. Nếu đăng nhập bằng tài khoản `sa` thì thay `-E` bằng `-U sa -P "<mật_khẩu_sa>"`, hoặc dùng SSMS → chuột phải DB `QK7_ThuVienSo` → **Tasks → Back Up...**).*
5. **Chuẩn bị sẵn bộ cài phần mềm nền trong `F:\QK7_Migrate\Installers\`:**
   - Trình cài đặt **Node.js `>= 22.13`** (`.msi`)
   - Trình cài đặt **SQL Server Express** + **SSMS** (nếu máy mới chưa có)
   - Trình cài đặt **Ollama** (`.exe`)
   - **Driver ZKTeco ZK9500** (`libzkfp.dll`) nếu máy mới có gắn đầu đọc vân tay

### Giai đoạn 2 — Các bước bung ra trên MÁY MỚI (Offline)

> **Cách nhanh nhất (1-Click Tự động hoàn toàn có thanh `%` tiến trình trực quan):** Chạy trực tiếp tệp **`F:\QK7_Migrate\qk7-datahub\setup\cai-dat-may-moi-offline.bat`** (hoặc copy tệp `setup\cai-dat-may-moi-offline.bat` ra `F:\QK7_Migrate\` rồi click đúp). Script tự xin quyền Administrator, **tắt QuickEdit chống treo console**, **hỏi chọn ổ đĩa đích (`E`, `D`, `C`...) và tùy chọn tên thư mục dự án (ví dụ nhập `trungtamdulieuso` $\rightarrow$ `E:\trungtamdulieuso\qk7-datahub`, hoặc nhấn `Enter` $\rightarrow$ `E:\qk7-datahub`)**, hiển thị thanh `%` tiến trình tổng và `%` sao chép thực (`GB`, `MB/s`, tên file) cho từng bước: phần mềm nền → chép dự án → `Python313` (kiểm tra đủ thư viện `boxchat`) + `PATH` + tự sửa `pyvenv.cfg` → `ollama_models` → model reranker vào thư mục `models` cạnh dự án (tùy chọn, thiếu thì chỉ cảnh báo) → cấu hình SQL Server Mixed Mode/TCP `1433` & kiểm tra `QK7_ThuVienSo` (**3 tùy chọn nếu đã có DB cũ: `[1]` Cài đè, `[2]` Xóa sạch cài lại từ `.bak`, `[3]` Giữ DB hiện tại**) → **tự nhận IP LAN mới và gọi `scripts\switch-ip.ps1` đồng bộ `SERVER_IP` trong `.env` gốc (cho DNS `:53`), `ADMIN_ALLOWED_IP`, SSL, `hosts` & mở Firewall `8000`/`443`/`80`/`53`** → báo `[ĐỦ RỒI]` / tự bổ sung phần thiếu → tự chạy `scripts\s.bat`.
>
> **Gỡ cài đặt sạch 100% (khi cần xóa bỏ toàn bộ dự án trên máy vừa cài):** Click đúp tệp **`setup\go-cai-dat-toan-bo.bat`** (trực tiếp từ thư mục dự án đã cài hoặc copy ra Desktop / USB `F:\QK7_Migrate\`). Script tự xin quyền Administrator, **tự tách bản sao chạy từ `%TEMP%` và tự xóa bản tạm khi kết thúc** (tránh khóa thư mục dự án), tự bảo vệ nguồn `QK7_Migrate` (không bao giờ xóa nhầm ổ USB gốc), hỗ trợ 2 chế độ: `[1]` Gỡ sạch 100% dự án (mã nguồn + mọi file ẩn/hệ thống/read-only/Junction/đường dẫn >260 ký tự, thư mục cha rỗng, `Python313` + `PATH`, `.ollama`, DB `[QK7_ThuVienSo]` + file `.bak`, chứng chỉ RootCA + `mkcert`, `hosts`, Firewall `QK7 *`, Fingerprint Agent, cache AI ẩn & `%TEMP%`) hoặc `[2]` Gỡ sạch 100% cả phần mềm nền (`Ollama`, `Node.js`, driver `ZK9500`, tùy chọn riêng `SQL Server Express`), kèm bảng kiểm tra xác minh `[SACH 100%]` cuối quy trình.
>
> Nếu muốn thao tác thủ công từng bước, thực hiện theo trình tự dưới đây:

1. **Cài đặt phần mềm nền:**
   - Cài **Node.js `>= 22.13`**, **SQL Server Express**, **Ollama** (và **driver ZK9500** nếu dùng máy quét vân tay).
2. **Chép mã nguồn & dữ liệu dự án:**
   - Chép `F:\QK7_Migrate\qk7-datahub` vào **`D:\QK7_DataHub\qk7-datahub`**.
   - Nếu dùng reranker: chép `F:\QK7_Migrate\models` vào **`D:\QK7_DataHub\models`** (thư mục `models` nằm cạnh thư mục dự án; trình cài 1-Click tự làm bước này).
3. **Khôi phục Python 3.13 & cấu hình `PATH`:**
   - Chép `F:\QK7_Migrate\Python313` vào **`%LOCALAPPDATA%\Programs\Python\Python313`** trên máy mới (và thêm `%LOCALAPPDATA%\Programs\Python\Python313` cùng `%LOCALAPPDATA%\Programs\Python\Python313\Scripts` vào biến môi trường `PATH` của Windows).
   - **Lưu ý quan trọng:** Nếu tên User Windows trên máy mới **khác `PC`** (ví dụ `Admin`), hãy mở file `D:\QK7_DataHub\qk7-datahub\ocr-service\venv\pyvenv.cfg` và sửa `PC` thành tên User mới ở 2 dòng `home =` và `executable =`, nếu không `ocr-service` sẽ báo không tìm thấy Python. *(Khi chạy `setup.bat`, script cũng tự động kiểm tra và cập nhật 2 dòng này nếu phát hiện đường dẫn cũ không còn tồn tại).*
4. **Khôi phục model AI Ollama:**
   - Chép `F:\QK7_Migrate\ollama_models` vào **`%USERPROFILE%\.ollama\models`**.
5. **Restore cơ sở dữ liệu SQL Server & đối chiếu `.env`:**
   - **Restore** file `F:\QK7_Migrate\QK7_ThuVienSo.bak` vào SQL Server (`MSSQL$SQLEXPRESS`) theo hướng dẫn chi tiết tại **Mục E.3** bên dưới *(nên copy `.bak` sang `C:\Temp\QK7_ThuVienSo.bak` trước khi restore để tránh lỗi phân quyền đọc USB/ổ di động)*.
   - Kiểm tra lại `DB_SERVER`, `DB_USER`, `DB_PASSWORD` trong `backend\.env` cho khớp máy mới. *(Bắt buộc giữ nguyên `FP_ENC_KEY` và `JWT_SECRET` cũ trong `backend\.env` nếu muốn tiếp tục giải mã các mẫu vân tay đã lưu trong `USER_FINGERPRINT`).*
6. **Cập nhật chứng chỉ SSL & Firewall (nếu đổi IP LAN):**
   - Nếu máy mới **đổi IP LAN**, cấp lại chứng chỉ SSL theo hướng dẫn tại Mục A.5.1:
     ```powershell
     powershell -ExecutionPolicy Bypass -File scripts\gen_cert.ps1 -Mode mkcert -Domain <IP_MỚI>
     ```
   - Mở Firewall Windows cổng **`8000`** (và **`443`** nếu `USE_HTTPS=true`, UDP **`53`** nếu bật DNS nội bộ).
7. **Khởi chạy và nghiệm thu hệ thống:**
   - Chạy **`scripts\s.bat`** (hoặc `s.bat` ở thư mục gốc) để khởi động đồng bộ Backend, AI Boxchat, OCR Service và DNS nội bộ.

---

### Giai đoạn 3 — Thao tác chi tiết với file `QK7_ThuVienSo.bak` (Mục E.3)

> **Điều kiện tiên quyết:** SQL Server trên máy mới phải từ bản **2022 (`16.0.x`) trở lên** (không restore được `.bak` từ SQL 2022 về các bản cũ hơn như SQL 2019). Copy file `F:\QK7_Migrate\QK7_ThuVienSo.bak` vào `C:\Temp\QK7_ThuVienSo.bak` trước khi thao tác để dịch vụ `MSSQL$SQLEXPRESS` đọc được tệp.

#### Tình huống A — Máy mới chưa có DB `QK7_ThuVienSo`
* **Qua giao diện SSMS:** Chuột phải **Databases** → **Restore Database...** → chọn **Source: Device** → chọn `C:\Temp\QK7_ThuVienSo.bak` → tab **Files** tích **Relocate all files to folder** → bấm **OK**.
* **Hoặc qua `sqlcmd` (CMD Run as Administrator):**
  ```cmd
  sqlcmd -S localhost\SQLEXPRESS -E -Q "RESTORE DATABASE [QK7_ThuVienSo] FROM DISK = N'C:\Temp\QK7_ThuVienSo.bak' WITH REPLACE"
  ```
  *(Nếu thư mục cài SQL Server trên máy mới khác `MSSQL16.SQLEXPRESS`, dùng kèm `MOVE` với 2 tên logic `QK7_ThuVienSo` và `QK7_ThuVienSo_log` trỏ tới thư mục `DATA` thực tế của máy mới).*

#### Tình huống B — Máy mới đã có sẵn `QK7_ThuVienSo` cũ và cần lên đời bản mới từ `.bak`
Vì bảng `DOCUMENT` trong SQL Server liên kết trực tiếp với file trong `backend\uploads\` và vector trong `boxchat\local_storage\`, nếu bạn đã chép bộ dữ liệu mới sang máy mới thì chọn 1 trong 2 phương án sau:

1. **Thay thế hoàn toàn DB cũ bằng bản mới trong `.bak` (khi không cần giữ dữ liệu cũ ở máy mới):**
   * **Bước 1 (Backup phòng hờ DB cũ trên máy mới):**
     ```sql
     BACKUP DATABASE [QK7_ThuVienSo] TO DISK = N'C:\Temp\QK7_ThuVienSo_OLD.bak' WITH INIT;
     ```
   * **Bước 2 (Restore đè an toàn, tự ngắt kết nối đang mở để tránh lỗi *database is in use*):**
     ```sql
     USE [master];
     ALTER DATABASE [QK7_ThuVienSo] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
     RESTORE DATABASE [QK7_ThuVienSo]
     FROM DISK = N'C:\Temp\QK7_ThuVienSo.bak'
     WITH REPLACE;
     ALTER DATABASE [QK7_ThuVienSo] SET MULTI_USER;
     ```
     *(Nếu dùng giao diện SSMS: chuột phải `QK7_ThuVienSo` → **Tasks → Restore → Database...** → sang tab **Options**, tích cả **Overwrite the existing database (WITH REPLACE)** và **Close existing connections to destination database** → **OK**).*

2. **Giữ lại dữ liệu thật đang chạy trên máy mới (không ghi đè mất dữ liệu cũ):**
   * **Nâng cấp schema giữ nguyên dữ liệu:** dự án không kèm tệp migration SQL. Hai script ở mục A.7.1 chỉ thêm chỉ mục và cột chất lượng trang; bảng hoặc cột khác còn thiếu phải đối chiếu với bản `.bak` rồi thêm tay.
   * **Hoặc restore bản `.bak` sang một tên DB tạm để đối chiếu/trích xuất:**
     ```sql
     RESTORE DATABASE [QK7_ThuVienSo_NEW]
     FROM DISK = N'C:\Temp\QK7_ThuVienSo.bak'
     WITH MOVE N'QK7_ThuVienSo' TO N'C:\Program Files\Microsoft SQL Server\MSSQL16.SQLEXPRESS\MSSQL\DATA\QK7_ThuVienSo_NEW.mdf',
          MOVE N'QK7_ThuVienSo_log' TO N'C:\Program Files\Microsoft SQL Server\MSSQL16.SQLEXPRESS\MSSQL\DATA\QK7_ThuVienSo_NEW_log.ldf';
     ```

#### Cấu hình bắt buộc sau khi Restore (để Backend kết nối được)
1. **Bật Mixed Mode & tài khoản `sa`:** Trong SSMS, chuột phải Server → **Properties → Security** → chọn **SQL Server and Windows Authentication mode**; kiểm tra Login `sa` đã bật (**Enabled**) và đặt mật khẩu khớp `DB_PASSWORD` trong `backend\.env`.
2. **Mở cổng TCP/IP `1433`:** Mở **SQL Server Configuration Manager** → **SQL Server Network Configuration** → **Protocols for SQLEXPRESS** → bật **TCP/IP = Enabled**, tại tab **IP Addresses → IPAll** xóa `TCP Dynamic Ports` và điền **`TCP Port = 1433`**, sau đó khởi động lại dịch vụ **`SQL Server (SQLEXPRESS)`**.
