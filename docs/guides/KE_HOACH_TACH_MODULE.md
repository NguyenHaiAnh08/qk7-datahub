# Kế hoạch tách module — QK7 DataHub

Lập ngày 07/12/2026. Mục tiêu: dễ tìm, dễ nâng cấp từng phần. **Không thay đổi chức năng, giao diện, đường dẫn API hay CSDL.**

Số dòng trong tài liệu là tại thời điểm lập; mỗi đợt phải dò lại trước khi cắt.

## 1. Quy tắc cho mọi đợt

1. Chỉ **dời mã**. Không sửa lỗi, không đổi tên, không "tiện tay" dọn. Thấy lỗi thì ghi vào mục 6.
2. Mỗi đợt một nhóm, một commit. Xong và kiểm tra đạt mới sang đợt sau.
3. Đặt checkpoint trước mỗi đợt.
4. Backend theo kiểu đang dùng: `require('./src/<tệp>')(app, { sql, getPool, ... })`.
5. Dòng `require` đặt **đúng vị trí** khối mã cũ để giữ thứ tự đăng ký.
6. Biến dùng chung truyền qua tham số, không chép thành hai bản (nhất là cache, bộ đếm, `rateLimit`).
7. Không nhận thêm tính năng vào đúng tệp đang tách trong lúc tách.

## 2. Cách chứng minh "không đổi"

Dự án chưa có kiểm thử tự động, nên phải dựng ở đợt 0, **trên mã chưa tách**.

| Kiểm tra | Cách làm | Đạt khi |
|---|---|---|
| Danh sách đường API | Script ghi lại mọi đăng ký: phương thức, đường dẫn, thứ tự, các lớp kiểm tra gắn kèm | Trước và sau giống hệt |
| Phản hồi API | Script gọi các đường đọc bằng 3 loại: không đăng nhập, người thường, admin; lưu mã trạng thái và tên các trường | Giống bản gốc |
| Quyền với đường ghi | Gọi bằng người không có quyền và người bị khóa 2 tầng | Vẫn bị chặn đúng mã lỗi |
| Luồng ghi | Chạy trên **bản sao CSDL và thư mục uploads riêng**: tải lên, sửa, xóa, khôi phục, đề xuất, duyệt | Dữ liệu ghi ra như trước |
| Giao diện | `npm run build` không lỗi; chụp từng màn hình trước và sau, cả sáng lẫn tối, màn hình máy tính và iPad | Không khác |

## 3. Các đợt

Cỡ: **N** nhỏ (dưới nửa ngày), **V** vừa (khoảng 1 ngày), **L** lớn (2 ngày trở lên). Đây là ước lượng.

### Đợt 0 — Chuẩn bị

| Việc | Cỡ | Rủi ro |
|---|---|---|
| Commit các thay đổi đang dở, đặt checkpoint | N | Thấp |
| Viết script so đường API và phản hồi (mục 2), lưu bản gốc | V | Thấp |
| Chụp bộ ảnh giao diện gốc | N | Thấp |

### Giai đoạn A — `backend/server.js` (4.968 dòng)

| Đợt | Dời gì (dòng hiện tại) | Sang | Cỡ | Rủi ro |
|---|---|---|---|---|
| A1 | Hàm tiện ích: đường dẫn tệp, IP, nhật ký (421–612) | `src/core/files.js`, `src/core/access-log.js` | N | Thấp |
| A2 | Nhật ký truy cập, cảnh báo an ninh (4389–4713) | `src/audit-routes.js`, `src/security-alert-routes.js` | N | Thấp |
| A3 | Đề xuất chỉnh sửa văn bản (3445–3979) | `src/documents/proposal-routes.js` | V | Vừa: `approveProposalCore` có thể được nơi khác dùng |
| A4 | Đọc PDF khi tải lên (2580–2829) | `src/documents/parse-routes.js` | N | Vừa |
| A5 | Danh sách, chi tiết, tải lên, sửa (2371–2579, 2830–3444) | `src/documents/read-routes.js`, `write-routes.js` | L | Vừa: `my-unit`, `duplicates`, `trash` phải đứng trước `:fileId` |
| A6 | Xóa, khôi phục, xem tệp (3980–4388) | `src/documents/lifecycle-routes.js`, `file-view-routes.js` | V | **Cao**: kiểm tra độ mật khi xem tệp |
| A7 | Vân tay (1920–2283) | `src/auth/fingerprint-routes.js` | V | **Cao** |
| A8 | Đăng nhập, chặn IP, mã PIN, đăng xuất (970–1919) | `src/auth/login-routes.js`, `login-guard.js`, `session-routes.js` | L | **Cao** |

Giữ lại trong `server.js`: cấu hình, bảo mật tiêu đề, CORS, giới hạn tần suất, xác thực phiên, `protected-admin-guard`, `approvalInterceptor`, thứ tự nạp module, khởi động. **Không dời các lớp này**, vì thứ tự của chúng quyết định quyền truy cập.

### Giai đoạn B — Các tệp route lớn

| Đợt | Tệp gốc | Tách thành (trong `src/admin/`, `src/lectures/`) | Cỡ | Rủi ro |
|---|---|---|---|---|
| B1 | `admin-routes.js` dòng 2641 đến hết | `lecture-catalog-routes.js` (môn, lớp, phòng, tòa nhà) | N | Thấp |
| B2 | `admin-routes.js` 1365–1781, 1859–1921 | `catalog-routes.js` (đơn vị, loại văn bản, độ mật, cấp bậc, chức vụ, bí danh) | V | Thấp |
| B3 | `admin-routes.js` 1782–1858, 1922–2110 | `session-security-routes.js` | N | Vừa |
| B4 | `admin-routes.js` 347–1364 | `user-routes.js`, `role-permission-routes.js` | L | **Cao** |
| B5 | `admin-routes.js` 56–315, 2111–2640 | `approval-routes.js` | V | **Cao**: khóa 2 tầng |
| B6 | `lecture-routes.js` 971–2010 | `schedule-routes.js`, `radar-routes.js` | V | Vừa: dùng chung một router, giữ thứ tự |
| B7 | `lecture-routes.js` 135–970 | giữ lại làm phần bài giảng | N | Thấp |

### Giai đoạn C — Giao diện

| Đợt | Dời gì | Sang | Cỡ | Rủi ro |
|---|---|---|---|---|
| C1 | Hằng số và hàm thuần ở đầu `AdminDashboardPage.tsx` (111–283) | `components/admin/shared/` | N | Thấp |
| C2 | Thẻ Tổng quan (1288–1817) cùng các hàm tải số liệu | `components/admin/tabs/OverviewTab.tsx` | V | Vừa |
| C3 | Thẻ đơn vị, loại văn bản, độ mật, cấp bậc, chức vụ (2385–3204) | mỗi thẻ một tệp trong `tabs/` | L | Vừa: dùng chung hàm lưu và xóa |
| C4 | Thẻ người dùng, vai trò, quyền (1818–2384) | `tabs/UsersTab.tsx`, `RolesTab.tsx`, `PermissionsTab.tsx` | L | **Cao** |
| C5 | Tệp lớn khác: `LibraryBookReader.tsx` (2.116), `LiveMonitorPanel.tsx` (1.688), `DocumentUploadModal.tsx` (1.519), `SecurityAuditLog.tsx` (1.464) | Chỉ tách khi sắp phải sửa tệp đó | — | Vừa |

Với giao diện: giữ nguyên tên lớp CSS và cấu trúc thẻ. State chuyển xuống thẻ con chỉ khi không thẻ nào khác dùng, và phải kiểm tra việc đổi thẻ qua lại không làm mất dữ liệu đang nhập.

### Đợt cuối

| Việc | Cỡ |
|---|---|
| Chạy `node scripts/gen-be-map.js` cập nhật bản đồ mã | N |
| Cập nhật `docs/CHANGELOG.md` và tài liệu kiến trúc | N |
| Chạy `deploy/dong-goi.bat`, cài thử gói trên thư mục sạch | V |

## 4. Thứ tự đề xuất

`0 → A1 → A2 → B1 → B2` (làm quen, rủi ro thấp), sau đó `A3 → A4 → A5 → B6 → B7 → C1 → C2 → C3`, cuối cùng mới tới nhóm rủi ro cao `A6 → A7 → A8 → B4 → B5 → C4`.

Có thể dừng sau bất kỳ đợt nào, hệ thống vẫn chạy bình thường.

## 5. Khi một đợt không đạt

Không vá tiếp trên mã đã tách. Quay về checkpoint trước đợt đó, tìm nguyên nhân rồi làm lại.

## 6. Lỗi phát hiện trong lúc tách (sửa riêng, sau)

_(ghi vào đây)_
