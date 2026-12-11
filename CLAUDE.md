# CLAUDE.md — Quy tắc làm việc trong QK7 DataHub

Tệp này được Claude Code tự đọc khi mở dự án. Nếu tài liệu khác nói khác, theo tệp này.

## Cách làm việc

- Trả lời bằng **tiếng Việt**, ngắn gọn, dễ hiểu.
- **Chỉ sửa mã khi người dùng bảo sửa.** Câu hỏi, ý tưởng, báo cáo quét lỗi: phân tích và đề xuất trước.
- **Trước khi sửa việc lớn, đặt checkpoint** vào `refs/checkpoints/<tên>` (index tạm + `git commit-tree` + `git update-ref`), không commit lên nhánh. Khi được bảo "roll back" thì đưa mã về đúng mốc. Mốc không chứa `.env`, cơ sở dữ liệu, tệp tải lên.
- **Không tự `git commit` hay `git push`.** Chỉ làm khi được yêu cầu rõ.
- **Sửa xong phải chạy thử thật**, kiểm tra cú pháp là chưa đủ. Phần nào chưa thử thì nói rõ.
- Trước khi tắt, bật hoặc khởi động lại dịch vụ đang chạy thì báo trước.
- Ghi thay đổi vào `docs/CHANGELOG.md`.
- Khi được yêu cầu kiểm tra toàn bộ dự án: chạy `node scripts/gen-be-map.js` và báo cái gì đổi.

## Hệ thống

| Thành phần | Thư mục | Cổng |
|---|---|---|
| Backend (Express, HTTPS) | `backend/` | 8000 |
| Giao diện (React + Vite) | `frontend/`, build ra `backend/public` | — |
| Chat AI (FastAPI) | `boxchat/` | 8001 |
| OCR | `ocr-service/` | 8002 |
| OCR nâng cao | `ocr-nang-cao/` | 8003 |
| Đầu đọc vân tay | `fingerprint/` | 9001 |
| Cơ sở dữ liệu | SQL Server, DB `QK7_ThuVienSo` | 1433 |

- Khởi động: `s.bat` (bảng chọn `scripts/menu.js`), hoặc `s.bat start` / `stop` / `status`. Giám sát dịch vụ: `scripts/giam-sat.js`.
- Build giao diện: `npm run build` ở thư mục gốc.
- Máy mới hoặc sau khi cập nhật: `node scripts/them-chi-muc.js`.

## Bảo mật bắt buộc

- 5 cấp mật. Quyền và cấp mật phải kiểm tra **ở backend**, không chỉ ẩn trên giao diện. Nhánh dự phòng khi AI tắt cũng phải lọc cấp mật.
- Tài liệu cấp 3 trở lên cần xác thực vân tay.
- Không trả đường dẫn tệp trên máy chủ cho trình duyệt; không mở `uploads/` ra web.
- Không viết khoá bí mật, mật khẩu cơ sở dữ liệu vào mã.
- Mật khẩu mặc định và chọn nhanh tài khoản là **cố ý để demo**. Chạy thật phải đặt `APP_MODE=deploy` và đổi mật khẩu.

## Đọc thêm khi cần

| Việc | Tài liệu |
|---|---|
| Tìm route, tệp backend | `docs/guides/BE_CODE_MAP.md` (do script sinh, không sửa tay) |
| Làm giao diện | `docs/design/DESIGN.md` |
| Kiến trúc | `docs/architecture/SYSTEM_ARCHITECTURE.md` |
| Cài máy chủ | `docs/guides/SETUP_SERVER.md` |
| Gặp sự cố | `docs/guides/TROUBLESHOOTING_HISTORY.md` |


