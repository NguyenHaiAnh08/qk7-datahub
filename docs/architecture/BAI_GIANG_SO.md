# Phân hệ Bài giảng số & Giám sát Giảng đường — Tài liệu kỹ thuật & Cơ chế tính năng

| | |
|---|---|
| Hệ thống | QK7 DataHub (Trường Quân sự Quân khu 7) |
| Phạm vi | Biên soạn, thẩm định gói học liệu SCORM/HTML5/PDF, phê duyệt 2 tầng, phát gói trên cổng cách ly `:8443`, tổ chức ca giảng dạy trực tiếp, trắc nghiệm tương tác và giám sát Sơ đồ Radar Giảng đường thời gian thực |
| Đối tượng đọc | Lập trình viên, quản trị hệ thống, kỹ sư an ninh thông tin, kỹ sư QA/QC, người nghiệm thu |
| Trạng thái mã nguồn | Bản `v1.8.82` (hoàn thiện Gói học liệu ActivePresenter + Cổng cách ly `:8443` + Mã bài giảng tự sinh + Duyệt cập nhật song song + Sơ đồ Radar Giảng đường), ngày 15/12/2026 |
| Phân loại độ mật | **Đa cấp độ mật (Cấp 1 — Công khai đến Cấp 5 — Tuyệt Mật)**; biểu mẫu biên soạn mới chuẩn hóa Cấp 1–3, tương thích ngược hồ sơ Cấp 4–5. Bài giảng **Cấp 3 trở lên** bắt buộc xác thực vân tay 2FA ZKTeco ZK9500 (Cấp 4–5 kèm mã PIN) |

Nhãn kiểm chứng dùng trong tài liệu: **[Chạy]** đã kiểm chứng thực tế trên hệ thống/bản build, **[DB]** đã đối chiếu lược đồ SQL Server `QK7_ThuVienSo`, **[Mã]** đối chiếu trực tiếp từ mã nguồn.

---

## 1. Mục tiêu nghiệp vụ & Nguyên tắc bảo mật

- **Hiện đại hóa công tác huấn luyện – đào tạo quân sự:** Quản lý tập trung toàn bộ vòng đời bài giảng điện tử theo 3 định dạng: **Giáo án tĩnh (`PDF`)**, **Sa bàn / mô phỏng tương tác (`HTML5`)** và **Học liệu chuẩn LMS (`SCORM 1.2 / SCORM 2004`)** xuất từ ActivePresenter.
- **Tách biệt tuyệt đối khỏi kho Văn bản số & Thư viện số:** Tệp PDF giáo án được lưu trữ độc lập ngay trên bảng `DIGITAL_LECTURE` (`pdf_path`, `pdf_name`, `pdf_size`, `pdf_sha256`) và thư mục `backend/uploads/bai-giang-so/YYYY/MM/`, phát trực tiếp qua `/api/lectures/:lectureId/pdf`. Không ghi bản ghi giả `DOC-LEC-*` vào bảng `DOCUMENT`, giữ sạch số liệu thống kê và chỉ mục tìm kiếm của các phân hệ khác **[Mã]**.
- **Bảo mật 3 tầng & Sinh trắc học phần cứng 2FA:** Thực thi đồng thời tại `UI Guard` → `Gateway Middleware` → `SQL Server Constraint`. Mọi thao tác đọc giáo án hoặc mở ca giảng dạy với bài giảng **Cấp 3–5** đều bắt buộc gửi kèm `X-Fingerprint-Token` (JWT hiệu lực 5 phút, gắn chặt cặp `(user_id, lecture_id)`, Cấp 4–5 yêu cầu cờ `pin_verified`) **[Mã]**.
- **Thẩm định trắng (Allowlist) gói ZIP & Cách ly nguồn chéo (Cross-Origin Isolation):**
  1. Gói `.zip` tải lên được kiểm định trên luồng phụ (`worker_threads`) trước khi nhận: đối chiếu mã băm SHA-256 trình phát ActivePresenter với danh sách tin cậy (`ap-trusted-runtime.json`), phân tích cú pháp nghiêm ngặt tệp dữ liệu `rlprez.js` (cấm hoàn toàn hàm thực thi và hành động chạy JavaScript), kiểm tra khuôn trang HTML và chữ ký nhị phân từng tệp phương tiện **[Mã]**.
  2. Gói HTML5/SCORM **không** phát chung cổng với ứng dụng chính mà chạy trên máy chủ nội dung riêng cổng **`:8443`** (`lecture-sandbox.js`) bằng vé tạm trong bộ nhớ (`ticket`, TTL 6 giờ). Trình duyệt coi đây là nguồn khác (`Cross-Origin`) nên mã JavaScript bên trong gói bài giảng không bao giờ đọc được JWT, cookie phiên hay gọi ngược API của Gateway `:8000`/`:443` (`blockContentOrigin`) **[Mã]**.
- **Phân quyền tự chủ theo cây đơn vị ("Khoa nào khoa đấy lo"):** Bài giảng đã xuất bản (`PUBLISHED`) mở cho giảng viên toàn trường tra cứu và mở ca giảng dạy theo cấp độ mật cá nhân; trong khi quyền biên soạn, chỉnh sửa, xóa mềm và phê duyệt được khóa chặt theo phạm vi Khoa/Bộ môn trên cây đơn vị `UNIT` **[Mã]**.

---

## 2. Kiến trúc tổng thể & Bản đồ mã nguồn

```mermaid
flowchart LR
  subgraph Client["Trình duyệt (PC Widescreen / iPad Air M4)"]
    LP["LecturesPage<br/>/lectures · /lectures/compose · /lectures/history"]
    CP["ClassroomsPage (/monitoring)<br/>LiveMonitorPanel · Sơ đồ Radar · Inspector"]
    ROOM["LiveSessionRoom & LectureViewerModal<br/>Trình chiếu PDF / Iframe Sandbox / Quiz"]
    AD["AdminDashboardPage (/admin-dashboard)<br/>Khung 2: Tổng Quan Bài Giảng Số & 4 Danh mục"]
  end

  subgraph Hardware["Máy trạm Giảng đường"]
    ZK["ZKTeco ZK9500 + Local Agent (:9001)"]
  end

  subgraph Server["Máy chủ QK7 DataHub"]
    GW["Express 5 Gateway (:8000 / :443)<br/>lecture-routes · lecture-extended-routes<br/>scorm-package-routes · admin-routes"]
    WK["Worker Thread<br/>lecture-package-worker.js<br/>lecture-package-validator.js"]
    SB["Cổng Gói Học Liệu Cách Ly (:8443)<br/>lecture-sandbox.js + /_cau-noi.js"]
  end

  subgraph Storage["Lưu trữ cục bộ (Air-Gapped)"]
    DB[("SQL Server QK7_ThuVienSo<br/>DIGITAL_LECTURE · TEACHING_SCHEDULE<br/>CLASSROOM · SCORM_TRACKING · QUIZ")]
    FS[("backend/uploads/bai-giang-so/<br/>pending/ & YYYY/MM/<Ten>_<Ma>/goi-xxx/")]
  end

  LP & CP & AD -->|HTTPS REST + JWT| GW
  ROOM <-->|Xác thực vân tay Cấp 3+| ZK
  ZK <-->|WSS| GW
  ROOM -->|1. Xin vé content-ticket / Stream PDF| GW
  ROOM -->|2. Iframe Cross-Origin + postMessage| SB
  GW -->|Kiểm định & giải nén ZIP| WK
  GW --> DB
  WK --> FS
  GW --> FS
  SB -->|Chỉ đọc theo ticket| FS
```

### 2.1. Thành phần Backend (`backend/src/` & `scripts/`)

| Tệp | Vai trò |
|---|---|
| `backend/src/lecture-routes.js` | Lõi API `/api/lectures`: danh mục mở ca (`subjects`, `classes`, `rooms`, `venues`), CRUD bài giảng, gửi duyệt & phê duyệt 2 tầng, ca giảng dạy (`start`, `progress`, `end`, `force-end`, `live`, `history`), Sơ đồ Radar Giảng đường (`radar/overview`, `floor-plan`, `rooms/:roomId/detail`, `maintenance`), lưu vết `SCORM_TRACKING` và tiến trình `Watchdog` tự đóng ca treo |
| `backend/src/lecture-extended-routes.js` | Ngân hàng câu hỏi trắc nghiệm theo slide (`/:lectureId/quiz`, kích hoạt quiz trong ca dạy), tra cứu bài giảng cùng khoa (`/faculty/:facultyUnitId`) và bảng giám sát mở rộng (`/schedules/monitor`, gắn trước `lecture-routes.js` để chống che khuất route động `:id`) |
| `backend/src/scorm-package-routes.js` | Tiếp nhận tải lên gói `.zip` SCORM/HTML5 (`≤ 300 MB` qua `multer.diskStorage`) vào kho `pending/`, tải lên và phát trực tuyến giáo án PDF (`≤ 150 MB`, kiểm tra vân tay Cấp 3+), cấp vé xem gói (`/:lectureId/content-ticket`) và liệt kê chế độ trình chiếu ActivePresenter (`/:lectureId/modes`) |
| `backend/src/lecture-sandbox.js` | Máy chủ HTTP/HTTPS độc lập ở cổng `LECTURE_CONTENT_PORT` (mặc định `:8443`), cấp & kiểm tra vé tạm trong bộ nhớ (`TTL = 6 giờ`), gắn CSP cô lập, tự động chèn cầu nối `/_cau-noi.js` vào trang HTML và chặn gọi ngược sang Gateway (`blockContentOrigin`) |
| `backend/src/lecture-bridge.js` | Script cầu nối một chiều chèn vào `<head>` của gói bài giảng: giả lập đối tượng `window.API` (SCORM 1.2) và `window.API_1484_11` (SCORM 2004), đọc chỉ số slide ActivePresenter mỗi giây và gửi tin `postMessage` (`qk7:state`, `qk7:scorm`, `AP_CHANGE_MODE`) lên khung cha |
| `backend/src/lecture-package-validator.js` & `ap-trusted-runtime.json` | Bộ kiểm định an ninh gói ActivePresenter theo cơ chế Allowlist: xác thực SHA-256 `player/*` và lược đồ XSD/DTD, bộ phân tích cú pháp dữ liệu `rlprez.js` không dùng `eval`, đối chiếu khuôn xương HTML (`pageSkeleton`), kiểm tra magic bytes tệp phương tiện và chặn XXE/script trong SVG, CSS, `imsmanifest.xml` |
| `backend/src/lecture-package-worker.js` | Chạy `validatePackage` và `writePackage` trong `worker_threads` riêng (`maxOldGenerationSizeMb: 1024`), tích hợp đo hiệu năng `perf-trace.js`, giữ cho Event Loop chính của Gateway không bị nghẽn khi quét gói 300 MB |
| `backend/src/lecture-package-helper.js` | Giải nén gói chờ duyệt vào thư mục phiên bản độc lập `goi-<timestamp>` ở bước duyệt Tầng 2 (`extractAndParse`, chống 2 lượt duyệt chạy chồng nhau), hoán đổi an toàn và dọn tệp bản cũ sau khi ghi CSDL (`finishReplacement`) |
| `backend/src/lecture-content-check.js` | Thẩm định tính toàn vẹn của tệp PDF (`%PDF-` + đối chiếu `pdf_sha256`) hoặc gói ZIP chờ duyệt ngay tại thời điểm giảng viên bấm **Gửi duyệt** |
| `backend/src/lecture-code.js` | Tự sinh mã bài giảng chuẩn `<MãĐơnVị>-<ViếtTắtTiêuĐề>-<SốThứTự>` qua bảng đếm `LECTURE_CODE_COUNTER` có khóa dòng giao dịch (`withCodeLock`) và phát hiện bài trùng tên / trùng mã băm SHA-256 trong cùng khoa/đơn vị |
| `backend/src/lecture-scope.js` | Tính phạm vi đơn vị xem, soạn, sửa, mở ca và phê duyệt bài giảng dựa trên cây `UNIT.parent_id`, tách ranh giới giữa các Khoa/Phòng ngang cấp dưới Nhà trường |
| `backend/src/approval-authority.js` | Phân tách thẩm quyền phê duyệt chính thức (`FINAL`: `ROL-01`, `ROL-02`) và thẩm định ủy quyền (`DELEGATE`: cán bộ khác có `LECTURE_APPROVE`), đồng thời tự dò trạng thái schema `delegatedReady()` và `updateReviewReady()` |
| `backend/src/admin-routes.js` & `migrate-radar.js` | CRUD quản trị 4 danh mục đào tạo (`/api/admin/lectures/{buildings,classrooms,subjects,classes}`) và kịch bản khởi tạo mặt bằng phòng học chuẩn Trường Quân sự Quân khu 7 |
| `scripts/trust-ap-package.js` | Công cụ CLI dành cho quản trị viên cập nhật mã băm trình phát và khuôn trang từ một gói ActivePresenter sạch vào `ap-trusted-runtime.json` khi nâng cấp phiên bản phần mềm soạn giảng |

### 2.2. Thành phần Frontend (`frontend/src/`)

| Tệp | Nhiệm vụ |
|---|---|
| `pages/LecturesPage.tsx` | Trang trung tâm Bài giảng số vận hành theo 3 chế độ định tuyến riêng: **Danh sách bài giảng** (`/lectures`), **Soạn & duyệt bài giảng** (`/lectures/compose`), **Lịch sử giảng dạy** (`/lectures/history`); lọc tức thì `0ms`, phân trang `30` bài/trang (`PaginationBar`), tự khôi phục ca dạy đang diễn ra khi `F5` |
| `pages/ClassroomsPage.tsx` | Không gian **Quản lý Giám sát** (`/monitoring`, kế thừa `/classrooms` và `/giang-duong`): kết hợp `SystemOverviewPanel` (dành cho `COMMAND_VIEW`) và Sơ đồ Radar Giảng đường `LiveMonitorPanel` |
| `pages/LectureCatalogsPage.tsx` & `pages/LectureBuildingsPage.tsx` | Giao diện quản trị 4 danh mục nền tảng trong trang Quản trị: **Khu giảng đường**, **Giảng đường**, **Môn học** (gắn cây đơn vị & cấp bảo mật) và **Lớp học** (gắn đơn vị quản lý & quân số cố định) |
| `pages/AdminDashboardPage.tsx` | **Khung 2: Tổng Quan Bài Giảng Số** (nhận diện màu **Xanh Dương `blue`**) tái sử dụng `LectureOverviewSection` (`mode="dashboard"`), đồng bộ nút *Làm mới* toàn hệ thống |
| `components/lectures/LectureOverviewSection.tsx` | 4 thẻ KPI điều hành (*Tổng kho bài giảng*, *Sẵn sàng giảng dạy*, *Đang chờ thẩm định*, *Bản nháp & Trả sửa*) + biểu đồ Donut 3 góc nhìn (*Trạng thái*, *Định dạng*, *Cấp bảo mật*) + biểu đồ phân bổ theo môn học & lưu đồ tiến trình duyệt |
| `components/lectures/CreateLectureModal.tsx` & `LecturePackageDropzone.tsx` | Biểu mẫu biên soạn/hiệu chỉnh bài giảng: xem trước mã bài giảng tự sinh theo thời gian thực (`nextCode`), chọn cấp mật & định dạng, kéo-thả tệp `.pdf` / `.zip`, cảnh báo bài trùng tên hoặc trùng nội dung tệp (`409 LECTURE_DUPLICATE`) kèm hộp kiểm xác nhận |
| `components/lectures/LectureCard.tsx` & `LectureDetailModal.tsx` | Thẻ bài giảng (chế độ lưới/danh sách `GridListMorph`) và hộp thoại chi tiết siêu dữ liệu, tiến trình duyệt 2 tầng, thông tin thẩm định và thao tác nhanh |
| `components/lectures/LectureViewerModal.tsx` & `lecturePackage.ts` | Trình đọc/xem thử bài giảng: đóng dấu watermark động + vòng tiến độ đọc `DocumentReadingRing` cho PDF; xin vé `content-ticket`, nhúng `<iframe sandbox>` cổng `:8443` và chuyển đổi linh hoạt 5 chế độ ActivePresenter (*Menu tổng hợp, Minh họa, Hướng dẫn, Luyện tập, Kiểm tra*) |
| `components/lectures/StartSessionModal.tsx` & `LiveSessionRoom.tsx` | Hộp thoại mở ca (chọn lớp học, chọn phòng học từ danh mục thực tế, kiểm tra sĩ số & trạng thái bận/bảo trì) và phòng giảng dạy trực tiếp toàn màn hình có đồng hồ thời lượng, đồng bộ tiến độ slide/SCORM tự động |
| `components/lectures/LiveMonitorPanel.tsx`, `ClassroomInspectorDrawer.tsx` & `BuildingManagerPanel.tsx` | Bảng điều hành Radar mặt bằng giảng đường theo Khu & Tầng, lọc theo ca học (*Trực tiếp / Sáng / Chiều / Tối*), ngăn kéo thanh tra chi tiết từng phòng (`ClassroomInspectorDrawer`), bật/tắt bảo trì phòng và buộc kết thúc ca (`force-end`) |
| `components/lectures/TeachingHistoryPanel.tsx`, `LectureTrashPanel.tsx` & `RejectReasonModal.tsx` | Bảng thống kê lịch sử ca giảng dạy (tổng số ca, giờ giảng, lượt học viên), khay Thùng rác bài giảng dành riêng cho Admin (`ROL-01`) và hộp thoại nhập lý do từ chối bắt buộc |
| `services/lectureService.ts` & `types/lecture.ts` | HTTP Client Wrapper kết nối toàn bộ API `/api/lectures*` và `/api/admin/lectures*`, định kiểu TypeScript và hàm `reviewStageOf()` hợp nhất trạng thái duyệt bài mới / bản cập nhật |

---

## 3. Mô hình dữ liệu SQL Server [DB] [Mã]

```mermaid
erDiagram
  UNIT ||--o{ SUBJECT : "faculty_unit_id"
  UNIT ||--o{ DIGITAL_LECTURE : "faculty_unit_id"
  UNIT ||--o{ TRAINING_CLASS : "unit_id"
  USER ||--o{ DIGITAL_LECTURE : "author_id"
  SECURITY_LEVEL ||--o{ DIGITAL_LECTURE : "security_level_id"
  SUBJECT ||--o{ DIGITAL_LECTURE : "subject_id"

  CLASSROOM_BUILDING ||--o{ CLASSROOM : "building_code"
  CLASSROOM ||--o{ TEACHING_SCHEDULE : "room_id"
  TRAINING_CLASS ||--o{ TEACHING_SCHEDULE : "class_id"
  USER ||--o{ TEACHING_SCHEDULE : "presenter_id"
  DIGITAL_LECTURE ||--o{ TEACHING_SCHEDULE : "lecture_id"

  DIGITAL_LECTURE ||--o{ LECTURE_QUIZ_QUESTION : "lecture_id"
  LECTURE_QUIZ_QUESTION ||--o{ LECTURE_QUIZ_ATTEMPT : "question_id"
  TEACHING_SCHEDULE ||--o{ LECTURE_QUIZ_ATTEMPT : "schedule_id"

  TEACHING_SCHEDULE ||--o{ SCORM_TRACKING : "session_id"
  DIGITAL_LECTURE ||--o{ SCORM_TRACKING : "lecture_id"
  DIGITAL_LECTURE ||--o{ SCORM_PACKAGE : "lecture_id"
```

### 3.1. Chi tiết các bảng dữ liệu cốt lõi

| Bảng | Khóa chính & Cột cốt lõi | Ràng buộc & Ghi chú kỹ thuật |
|---|---|---|
| `DIGITAL_LECTURE` | `lecture_id` (`LEC-<ms>-<hex>`), `lecture_code`, `title`, `subject_id`, `author_id`, `faculty_unit_id`, `security_level_id`, `content_type` (`PDF` \| `HTML5` \| `SCORM`), `status`, `reject_reason`, `scorm_entry_point`, `pending_scorm_path`, `package_sha256`, `pdf_path`, `pdf_name`, `pdf_size`, `pdf_sha256`, `quiz_count`, `validated_by`, `validated_at`, `validate_decision`, `validate_note`, `update_status`, `update_reject_reason`, `update_by` | Lưu tách biệt đường dẫn gói đang xuất bản (`scorm_entry_point`) và gói ZIP mới đang chờ duyệt (`pending_scorm_path`); API chi tiết tự động xóa các cột đường dẫn vật lý & SHA-256 trước khi trả JSON về trình duyệt, chỉ trả cờ `has_pdf` |
| `LECTURE_CODE_COUNTER` | `id` (`= 1`), `last_no INT NOT NULL` | Dãy số thứ tự tăng đơn điệu toàn hệ thống cho mã bài giảng; khóa dòng bằng `UPDATE ... WHERE id = 1` trong transaction `withCodeLock`, đã cấp không cấp lại |
| `SUBJECT` | `subject_id`, `subject_code`, `name`, `faculty_unit_id`, `security_level_id`, `description`, `active` | Danh mục môn học/học phần huấn luyện; cache 10 giây tại Gateway (`memo('catalog:subjects')`) |
| `TRAINING_CLASS` | `class_id`, `class_name`, `unit_id`, `course_year`, `student_total`, `description`, `active` | Danh mục lớp học viên / đại đội đào tạo kèm quân số biên chế cố định |
| `CLASSROOM_BUILDING` | `building_code` (`H1`, `H2`, `HT`, `PM`...), `building_name`, `display_order`, `active` | Danh mục Khu nhà / Hội trường; khi `active = 0`, toàn bộ phòng thuộc khu tự động ẩn khỏi danh sách mở ca và sơ đồ Radar |
| `CLASSROOM` | `room_id` (`H1-101`, `HT-A`, `PM-01`...), `room_name`, `building_code`, `building_name`, `floor_number`, `room_type` (`LECTURE_HALL` \| `COMPUTER_LAB` \| `SEMINAR`), `capacity`, `grid_col`, `grid_row`, `display_order`, `is_maintenance`, `maintenance_reason`, `active` | Định vị tọa độ mặt bằng theo Khu & Tầng phục vụ Sơ đồ Radar và kiểm soát xung đột phòng khi mở ca |
| `TEACHING_SCHEDULE` | `schedule_id` (`SCH-...`), `lecture_id`, `presenter_id`, `class_id`, `room_id`, `venue_name`, `student_count`, `session_type` (`TEACHER_LED` \| `SELF_STUDY`), `status` (`ONGOING` \| `COMPLETED` \| `CANCELLED` \| `SCHEDULED`), `start_time`, `end_time`, `current_page`, `slide_index`, `slide_total`, `scorm_progress`, `note` | Ghi nhận phiên giảng dạy thời gian thực và lịch sử giờ giảng; mỗi phòng chỉ cho phép tối đa `1` ca `ONGOING` tại một thời điểm |
| `SCORM_TRACKING` | `session_id` (FK `TEACHING_SCHEDULE`), `lecture_id` (FK `DIGITAL_LECTURE`), `lesson_status`, `score_raw`, `suspend_data`, `last_accessed` | Lưu trạng thái SCORM RTE qua mệnh đề `MERGE` (upsert theo `(session_id, lecture_id)`), cắt giới hạn `suspend_data ≤ 1.000.000` ký tự |
| `LECTURE_QUIZ_QUESTION` & `LECTURE_QUIZ_ATTEMPT` | `question_id` (`QZ-...`), `lecture_id`, `question_order`, `question_text`, `option_a..d`, `correct_answer`, `explanation`, `slide_index`, `points`, `active` / `attempt_id`, `schedule_id`, `student_count_yes`, `student_count_no` | Câu hỏi trắc nghiệm gắn theo slide; API tự động bóc bỏ `correct_answer` và `explanation` nếu người gọi là học viên hoặc đại biểu không có quyền giảng dạy/quản lý bài |

### 3.2. Cấu trúc lưu trữ tệp vật lý (`backend/uploads/bai-giang-so/`)
- **Kho tạm khi nhận upload:** `backend/uploads/temp/<timestamp>-<safeName>` (ghi thẳng ra đĩa qua `multer.diskStorage`, không nạp toàn bộ gói 300 MB vào RAM).
- **Kho gói ZIP chờ duyệt:** `backend/uploads/bai-giang-so/pending/{scorm|html5}/<lectureId>_<timestamp>.zip` (chỉ lưu sau khi đã vượt qua bộ kiểm định `checkPackageFile`).
- **Kho xuất bản chính thức:**
  - Gói SCORM/HTML5 giải nén theo từng thư mục phiên bản độc lập: `backend/uploads/bai-giang-so/YYYY/MM/<Ten_Bai_Giang>_<lectureId>/goi-<version>/<launchFile>.html`.
  - Giáo án PDF: `backend/uploads/bai-giang-so/YYYY/MM/<Ten_Bai_Giang>_<lectureId>/<YYYYMMDD>_LECTURE_<lectureId>_<8 ký tự SHA-256>.pdf`.

### 3.3. Ma trận quyền hạn & Phạm vi đơn vị (`lecture-scope.js`)

| Mã quyền | Ý nghĩa nghiệp vụ |
|---|---|
| `LECTURE_VIEW` | Xem danh sách, chi tiết, đọc bài giảng và lịch sử ca dạy theo cấp độ mật & phạm vi đơn vị |
| `LECTURE_CREATE` | Soạn bài giảng mới, tải tệp PDF/ZIP, sửa bài của khoa mình, gửi duyệt và hủy nháp rỗng |
| `LECTURE_APPROVE` | Duyệt chính thức 2 tầng (`FINAL` cho `ROL-01`, `ROL-02`) hoặc thẩm định đề nghị duyệt/từ chối (`DELEGATE` cho cán bộ được ủy quyền) |
| `LECTURE_DELETE` | Xóa mềm bài giảng của khoa mình vào Thùng rác; riêng **Khôi phục** và **Xóa vĩnh viễn (`purge`)** khóa cứng chỉ cho Quản trị viên `ROL-01` |
| `LECTURE_QUIZ_MANAGE` | Thêm, sửa, ẩn câu hỏi trắc nghiệm (chỉ tác giả bài giảng) |
| `SCHEDULE_START` | Mở ca giảng dạy trực tiếp, cập nhật tiến độ slide/SCORM, kích hoạt quiz và kết thúc ca của mình |
| `SCHEDULE_MONITOR_ALL` / `COMMAND_VIEW` | Giám sát ca giảng dạy toàn trường, xem Sơ đồ Radar mặt bằng giảng đường theo cấp mật |
| `SCHEDULE_FORCE_END` | Buộc kết thúc ca giảng dạy từ màn hình giám sát (khóa cứng `ROL-01` tại handler `force-end`) |
| `SUBJECT_VIEW/MANAGE`, `CLASS_VIEW/MANAGE`, `CLASSROOM_VIEW/MANAGE` | Xem và thêm/sửa/xóa 4 danh mục: Khu giảng đường, Giảng đường, Môn học, Lớp học (hỗ trợ khóa duyệt qua `route-permissions.js`) |

**Quy tắc phạm vi cây đơn vị (`backend/src/lecture-scope.js`):**
1. **Quản trị viên (`ROL-01`)**, **Nhân viên IT (`ROL-06`)** và **Chỉ huy Ban Giám hiệu (`ROL-02` thuộc đơn vị `LECTURE_SCHOOL_WIDE_UNITS`, mặc định `BGH-TQSQK`):** Phạm vi toàn trường (`all: true`).
2. **Chỉ huy cấp Khoa/Phòng (`ROL-02`) & Trưởng khoa / Trưởng bộ môn / Chủ nhiệm khoa (nhận diện qua chức vụ `position`, không gán nhầm cho `ROL-06` Nhân viên IT):** Đơn vị mình và toàn bộ đơn vị cấp dưới trực thuộc (`getSubtreeUnits`).
3. **Giảng viên (`ROL-07` và các vai trò khác):** Đơn vị mình, chính đơn vị cha và các tổ/bộ môn ngang cấp liền kề có chung đơn vị cha **với điều kiện đơn vị cha không phải cấp gốc** (`nha_truong`, `quan_khu`, `trung_uong`). Nhờ đó, Tổ A và Tổ B cùng thuộc một Khoa phối hợp soạn giảng với nhau, nhưng Khoa Chiến thuật và Khoa Quân sự chung tách biệt hoàn toàn (*"Khoa nào khoa đấy lo"*).
4. **Đại biểu / Khách chưa đăng nhập (`GUEST`):** Chỉ xem được bài giảng ở trạng thái `PUBLISHED` có độ mật **Cấp 1 (Công khai)**; tự động khóa `can_teach = false`, `in_my_faculty = false`, `peer_unit = false`.

---

## 4. Sinh mã tự động, Chống trùng lặp & Vòng đời Duyệt 2 tầng [Mã] [DB]

### 4.1. Cơ chế tự sinh mã bài giảng & Chống trùng trong phạm vi Khoa (`lecture-code.js`)
- **Công thức mã bài giảng (`≤ 100` ký tự):**
  $$\text{lecture\_code} = \text{<Mã đơn vị người đăng>}-\text{<Chữ cái đầu tiêu đề không dấu>}-\text{<Số thứ tự 2+ chữ số>}$$
  *(Ví dụ: giảng viên thuộc `K-CT` soạn bài "Chiến thuật Trung đội Bộ binh tiến công" → `K-CT-CTTDBBTC-05`.)*
- **Bất biến sau xuất bản:** Khi bài giảng còn ở trạng thái nháp hoặc trả sửa, đổi tiêu đề sẽ tự động cập nhật phần chữ viết tắt giữa nhưng giữ nguyên mã đơn vị và số thứ tự đuôi (`renamedCode`). Khi bài đã `PUBLISHED`, mã bài giảng được khóa cố định để bảo toàn tham chiếu trên giáo án và sổ sách huấn luyện.
- **Kiểm tra trùng không rò rỉ bí mật (`findDuplicates` & `duplicateError`):**
  - Toàn bộ bước kiểm tra trùng tiêu đề (hoặc trùng mã băm `pdf_sha256` / `package_sha256`), cấp số thứ tự mới và ghi `DIGITAL_LECTURE` chạy tuần tự trong cùng một giao dịch giữ khóa dòng `LECTURE_CODE_COUNTER`.
  - Nếu phát hiện bài giảng chưa xóa trong cùng Khoa/Phòng trùng tên hoặc trùng tệp, máy chủ trả `409 LECTURE_DUPLICATE` để người đăng đối chiếu (hoặc tích xác nhận `confirm_duplicate` nếu chủ đích tạo bản riêng). Nếu bài bị trùng có `security_level_id` cao hơn `clearance_level_id` của người đăng, API chỉ trả `{ hidden: true }`, tuyệt đối không tiết lộ tên bài, mã bài hay tác giả của tài liệu mật.

### 4.2. Vòng đời Phê duyệt 2 tầng & Duyệt bản cập nhật không gián đoạn

```mermaid
stateDiagram-v2
  [*] --> DRAFT: Giảng viên tạo bài mới (POST /api/lectures)
  DRAFT --> [*]: Tệp lỗi -> Bỏ nháp rỗng (discard-empty <= 6h)
  DRAFT --> PENDING_FACULTY: Gửi duyệt (submit) hoặc tải gói ZIP hợp lệ
  PENDING_FACULTY --> PENDING_TRAINING: Duyệt Tầng 1 (Chỉ huy Khoa / Admin)
  PENDING_FACULTY --> REJECTED: Từ chối (bắt buộc nhập lý do)
  PENDING_TRAINING --> PUBLISHED: Duyệt Tầng 2 (BGH / Đào tạo / Admin) -> Giải nén goi-xxx
  PENDING_TRAINING --> REJECTED: Từ chối (bắt buộc nhập lý do)
  REJECTED --> PENDING_FACULTY: Hiệu chỉnh & gửi duyệt lại
  DRAFT --> DELETED: Xóa mềm
  REJECTED --> DELETED: Xóa mềm
  PUBLISHED --> DELETED: Xóa mềm (Admin / Cùng khoa theo khóa duyệt)
  DELETED --> DRAFT: Admin (ROL-01) khôi phục từ Thùng rác
  DELETED --> [*]: Admin (ROL-01) xóa vĩnh viễn (purge, khi không có ca ONGOING)
```

- **Kiểm tra học liệu trước khi gửi duyệt (`lecture-content-check.js`):** Khi bấm *Gửi duyệt*, hệ thống kiểm tra ngay trên đĩa xem bài PDF đã có tệp `%PDF-` khớp đúng `pdf_sha256` chưa, hoặc bài SCORM/HTML5 đã có gói hợp lệ chưa; nếu thiếu hoặc hỏng sẽ chặn ngay kèm hướng dẫn thay tệp.
- **Cập nhật bài giảng đã xuất bản không làm gián đoạn lớp học (`update_status`):**
  - Khi tải gói `.zip` mới lên một bài giảng đang `PUBLISHED`, cột `status` vẫn giữ nguyên **`PUBLISHED`** và `scorm_entry_point` cũ vẫn phục vụ học viên bình thường.
  - Gói mới được đặt vào `pending_scorm_path` cùng tiến trình duyệt song song trên cột `update_status` (`PENDING_FACULTY` → `PENDING_TRAINING`).
  - Ở bước duyệt Tầng 2: nếu bài giảng đang có ca dạy `ONGOING`, máy chủ chặn với mã `409 LECTURE_IN_SESSION` (*"Hãy duyệt bản mới sau khi ca kết thúc"*). Khi không có lớp đang học, máy chủ giải nén gói mới sang thư mục `goi-<mới>`, cập nhật CSDL nguyên tử có đối chiếu `ISNULL(pending_scorm_path, '') = @oldPending` (chống race condition khi người đăng vừa thay tệp), rồi mới xóa gói cũ. Nếu bản cập nhật bị từ chối, chỉ xóa ZIP chờ duyệt và ghi `update_reject_reason`, bản đang xuất bản không bị ảnh hưởng.
- **Thẩm định ủy quyền (`DELEGATE`) vs Phê duyệt chính thức (`FINAL`):**
  - Chỉ `ROL-01` (Admin) và `ROL-02` (Chỉ huy trong phạm vi đơn vị) có quyền chuyển trạng thái chính thức (`FINAL`).
  - Cán bộ khác được cấp quyền `LECTURE_APPROVE` khi bấm Duyệt/Từ chối sẽ ghi nhận kết quả **Thẩm định** (`validated_by`, `validate_decision`, `validate_note`), chặn tự thẩm định bài của chính mình (`403 SELF_VALIDATE`), để Chỉ huy cấp trên có căn cứ phê chuẩn cuối cùng.

---

## 5. An ninh Gói Học Liệu SCORM/HTML5 & Cổng Cách Ly `:8443` [Mã] [Chạy]

### 5.1. Thẩm định trắng 5 lớp cho gói ZIP ActivePresenter (`lecture-package-validator.js`)
Gói bài giảng là tập hợp HTML/JS/CSS/Media do người dùng nén ZIP tải lên. Để ngăn chặn tấn công chèn mã độc (Stored XSS, Web Shell, XXE, Zip Slip, Zip Bomb), mọi gói đều phải vượt qua 5 lớp kiểm tra trên `worker_threads` cả **lúc tải lên** lẫn **ngay trước khi giải nén**:

1. **Cấu trúc & Trần tài nguyên ZIP:** Tối đa `5.000` mục, tổng dung lượng sau giải nén `≤ 300 MB`, cấm tệp đặt mật khẩu, cấm trùng tên không phân biệt hoa thường, cấm ký tự điều khiển, dấu chấm/khoảng trắng cuối tên và tên thiết bị Windows (`CON`, `PRN`, `AUX`, `NUL`, `COM1`..., chống CWE-22 Zip Slip & CWE-409 Zip Bomb). Tự động bỏ qua `.htaccess`.
2. **Xác thực SHA-256 Runtime tin cậy (`ap-trusted-runtime.json`):** Mọi tệp trong `player/*` (`rlplayer.js`,...) và các tệp lược đồ SCORM (`.xsd`, `.dtd`) phải khớp tuyệt đối mã băm SHA-256 của các bản ActivePresenter sạch đã được nhà trường phê chuẩn.
3. **Phân tích ngữ pháp dữ liệu nghiêm ngặt cho `rlprez.js` (`checkDataScript`):** Không dùng regex lỏng lẻo hay `eval`; bộ tokenizer riêng ép `rlprez.js` chỉ được phép chứa đúng cấu trúc khai báo dữ liệu của ActivePresenter, bắt buộc mảng hàm hành động **`f = []` phải rỗng** (cấm tính năng *"Execute JavaScript"* trong bài giảng), cấm từ khóa `function`, cấm khóa `__proto__` (chống Prototype Pollution) và quét toàn bộ chuỗi văn bản để chặn thẻ `<script>`, `<iframe>`, `<object>`, `<form>`, thuộc tính `on*=` hay URI `javascript:` / `data:text/html`.
4. **Đối chiếu khuôn xương trang HTML (`pageSkeleton` & `pageHash`):** Chỉ chấp nhận 5 trang chuẩn (`index.html`, `demo.html`, `tutorial.html`, `practice.html`, `test.html`). Sau khi chuẩn hóa các ô siêu dữ liệu vô hại (`<title>`, `playMode`, `preloader`, bảng nhãn ngôn ngữ không chứa `< > &`), mã băm khung HTML phải trùng khớp hoàn toàn với danh sách khuôn tin cậy và đủ mọi tệp `<script>/<link>` tham chiếu.
5. **Kiểm tra chữ ký nhị phân (Magic Bytes) & Lược đồ XML/CSS/SVG:**
   - Mọi tệp trong `resources/*` phải khớp magic bytes thật của định dạng (`.png`, `.jpg`, `.gif`, `.webp`, `.bmp`, `.mp3`, `.wav`, `.ogg`, `.mp4`, `.m4a`, `.webm`, `.woff`, `.woff2`, `.ttf`, `.otf`, `.vtt`).
   - `.svg` và `imsmanifest.xml`: cấm khai báo `<!DOCTYPE` / `<!ENTITY` (chống XXE), cấm `xml:base`, cấm thẻ script/foreignObject/event handler, và mọi `@_href` khởi chạy trong manifest phải trỏ vào đúng 5 trang chuẩn bên trong gói.
   - `rlprez.css`: cấm `@import`, `expression()`, `-moz-binding`, `behavior:`, ký tự escape hex và mọi `url(//...)` tải tài nguyên ngoài mạng nội bộ.

> Khi gói bị từ chối, tệp tạm bị xóa ngay lập tức và hệ thống ghi bản ghi kiểm toán `LECTURE_PKG_REJECT` vào `ACCESS_LOG` kèm danh sách lỗi cụ thể.

### 5.2. Cổng phát gói độc lập `:8443` & Cầu nối một chiều (`lecture-sandbox.js` & `lecture-bridge.js`)

```mermaid
sequenceDiagram
  autonumber
  participant FE as Trình duyệt (:8000 / :443)
  participant GW as Express Gateway (:8000 / :443)
  participant SB as Lecture Sandbox Server (:8443)

  FE->>GW: GET /api/lectures/:id/content-ticket?file=demo.html (JWT Bearer)
  GW->>GW: Kiểm tra cấp mật, trạng thái PUBLISHED & chống Path Traversal/Symlink
  GW->>SB: issueTicket({ root: packageRoot, userId }) (lưu Map RAM, TTL 6h)
  GW-->>FE: { scheme, port: 8443, path: "/bai/<ticket>/demo.html" }
  FE->>SB: Nạp <iframe sandbox src="https://host:8443/bai/<ticket>/demo.html"> (KHÔNG gửi JWT)
  SB->>SB: Kiểm tra ticket còn hạn + realpath nằm trong packageRoot
  SB-->>FE: HTML đã chèn <script src="/_cau-noi.js"></script> + CSP cô lập
  SB-->>FE: postMessage một chiều (qk7:state, qk7:scorm, AP_CHANGE_MODE)
  FE->>GW: PUT /schedules/:id/progress & POST /schedules/:id/scorm/commit (JWT Bearer)
```

- **Cô lập hoàn toàn tài nguyên xác thực:** Khung `<iframe>` mở ở `https://<host>:8443` có Origin khác với `https://<host>:443` (hoặc `:8000`), do đó mã bên trong gói không thể truy cập `localStorage`, `sessionStorage`, `document.cookie` hay DOM của ứng dụng QK7 DataHub.
- **Chốt chặn chiều ngược (`blockContentOrigin` & CSP):**
  - Cổng `:8443` áp đặt `Content-Security-Policy` khóa `connect-src 'self' blob: data:` (cấm gửi dữ liệu ra máy khác), `object-src 'none'`, `Referrer-Policy: no-referrer` (không rò rỉ mã vé qua header `Referer`).
  - Cổng chính `:8000` đặt middleware `lectureSandbox.blockContentOrigin` ngay đầu chuỗi xử lý, từ chối `403` mọi HTTP request có `Origin` xuất phát từ cổng `:8443`.
- **Tự động nhận diện chế độ ActivePresenter:** Gói xuất đa chế độ tự động ưu tiên `demo.html` làm trang mặc định và mở thanh chuyển đổi 5 chế độ (*Menu tổng hợp*, *Minh họa*, *Hướng dẫn*, *Luyện tập*, *Kiểm tra*) đồng bộ hai chiều với menu trong bài qua sự kiện `AP_CHANGE_MODE`.

### 5.3. Luồng phát Giáo án PDF bảo mật (`GET /api/lectures/:lectureId/pdf`)
- Kiểm tra `security_level_id <= user.clearance_level_id`, chặn symlink và trả `Content-Disposition: inline` cùng `Cache-Control: private, no-store`, `X-Frame-Options: SAMEORIGIN`.
- Với bài giảng **Cấp 3–5**: bắt buộc xác thực `X-Fingerprint-Token` khớp đúng `(user_id, lecture_id)` (Cấp 4–5 kiểm thêm `pin_verified`), **hoặc** người gọi chính là giảng viên (`presenter_id`) đang đứng lớp một ca `ONGOING` của bài giảng đó (do bước mở ca đã cưỡng chế xác thực vân tay 2FA).
- Trên trình duyệt (`LectureViewerModal.tsx` & `LiveSessionRoom.tsx`): tải luồng PDF thành `Blob`, đóng dấu bản quyền động `stampWatermarkOnPdf` (*Họ tên quân nhân + Giờ chuẩn máy chủ `X-Server-Time`*, độ mờ `0.18`), hiển thị qua `PdfPagesViewer` kèm vòng tiến độ đọc tương phản cao `DocumentReadingRing` và ghi nhật ký `LECTURE_PDF_VIEW` vào `ACCESS_LOG`.

---

## 6. Phòng Học Trực Tiếp, Trắc Nghiệm & Sơ Đồ Radar Giảng Đường [Mã] [Chạy]

### 6.1. Điều hành Ca giảng dạy (`LiveSessionRoom`) & Phục hồi phiên an toàn khi `F5`
1. **Mở ca chuẩn hóa theo danh mục phòng học (`POST /api/lectures/schedules/start`):**
   - Chỉ mở được ca với bài giảng đã `PUBLISHED` và người mở đủ cấp độ mật (Cấp 3+ bắt buộc `X-Fingerprint-Token` ngay tại API mở ca, chặn gọi tắt qua Postman).
   - Bắt buộc chọn `room_id` từ danh mục `CLASSROOM` đang hoạt động (không nhận tên phòng gõ tự do để khớp 100% với Sơ đồ Radar). Máy chủ từ chối nếu Khu nhà đã tắt (`BUILDING_INACTIVE`), phòng đang bảo trì (`409 ROOM_MAINTENANCE`) hoặc phòng đang có lớp khác chưa kết thúc (`409`).
2. **Khôi phục ca giảng dạy chống chiếm phiên khi tải lại trang (`F5`):**
   - Trạng thái ca dạy trên trình duyệt được cô lập theo khóa `qk7_active_session_${user.user_id}` (tự động xóa khóa cũ không gắn `user_id`).
   - Khi tải lại trang, Frontend gọi `GET /api/lectures/schedules/:id` kiểm chứng trên máy chủ: chỉ tự động mở lại `LiveSessionRoom` khi ca vẫn đang `ONGOING` **và** `presenter_id === user.user_id`.
3. **Đồng bộ tiến độ & Trắc nghiệm tại lớp:**
   - Khi giảng viên lật trang PDF hoặc chuyển slide ActivePresenter/SCORM, hệ thống tự động cập nhật `slide_index`, `slide_total`, `scorm_progress` và `SCORM_TRACKING`.
   - Giảng viên có thể kích hoạt câu hỏi trắc nghiệm gắn với slide đang giảng và ghi nhận thống kê nhận thức nhanh của lớp (`student_count_yes` / `student_count_no`) vào `LECTURE_QUIZ_ATTEMPT`.

### 6.2. Sơ đồ Radar Mặt bằng Giảng đường (`/monitoring`)
- **Đối tượng sử dụng:** Quản trị viên (`ROL-01`), Ban Giám hiệu / Chỉ huy (`ROL-02`) và Trưởng khoa / Trưởng bộ môn (có `LECTURE_VIEW` hoặc `COMMAND_VIEW`).
- **6 Chỉ số KPI điều hành thời gian thực (`/api/lectures/radar/overview`):**
  1. `total_rooms`: Tổng số phòng học đang hoạt động (ẩn các khu đã ngừng sử dụng).
  2. `in_session`: Số giảng đường đang có lớp lên lớp (`ONGOING`).
  3. `available`: Số giảng đường trống, sẵn sàng bố trí lớp.
  4. `upcoming`: Số phòng sắp có ca học trong vòng 2 giờ tới (`SCHEDULED`).
  5. `maintenance`: Số phòng đang tạm khóa bảo trì kỹ thuật.
  6. `alert`: Số phòng có ca giảng dạy kéo dài bất thường (`> 240` phút).
- **Bản đồ mặt bằng theo Khu & Tầng (`/api/lectures/radar/floor-plan` & `ClassroomInspectorDrawer`):**
  - Lọc trực quan theo từng Khu nhà (`H1`, `H2`, `HT`, `PM`...), từng Tầng và khung thời gian (*Trực tiếp `live`*, *Ca sáng `07:00–11:30`*, *Ca chiều `13:30–17:00`*, *Ca tối `19:00–21:30`*).
  - **Bảo vệ tên bài giảng mật trên màn hình giám sát (`sanitizeSessionForClearance`):** Nếu một phòng đang giảng dạy bài giảng có `security_level_id` vượt quá `clearance_level_id` của cán bộ đang xem Radar, máy chủ tự động thay tiêu đề thành **`[Tài liệu có độ mật cao - Đã mã hóa]`** và bật cờ `is_restricted = true`.
  - Bấm vào bất kỳ phòng nào trên sơ đồ sẽ mở ngăn kéo `ClassroomInspectorDrawer` xem sĩ số, giảng viên, tiến độ slide hiện tại, lịch dạy cả ngày của phòng đó, bật/tắt chế độ **Bảo trì phòng** (ghi `CLASSROOM_MAINTENANCE_TOGGLE`) hoặc **Buộc kết thúc ca** (`SCHEDULE_FORCE_END` dành cho Admin).

### 6.3. Tiến trình `Watchdog` tự động xử lý ca giảng dạy treo
- **Cảnh báo mềm (4 giờ):** Ca `ONGOING` vượt `HANGING_THRESHOLD_MINUTES = 240` phút được gắn cờ `is_hanging = true` và chuyển trạng thái phòng sang `ALERT` màu đỏ trên Sơ đồ Radar.
- **Ngắt tự động (5 giờ):** Bộ đếm nền `autoCloseHangingSchedules` trong `lecture-routes.js` chạy 30 giây sau khi khởi động máy chủ và lặp lại mỗi **5 phút**; tự động chuyển mọi ca `ONGOING` kéo dài `≥ 300` phút sang `COMPLETED`, ghi chú vào ca dạy và ghi nhật ký kiểm toán `SCHEDULE_AUTO_CLOSE` để giải phóng giảng đường cho ca tiếp theo.

---

## 7. Giao diện 3 Chế độ & Tích hợp Tổng Quan Quản Trị [Chạy]

### 7.1. Tách 3 không gian nghiệp vụ trên `LecturesPage.tsx`
Tương tự mô hình tách Cổng tra cứu và Bàn làm việc của Văn bản số, phân hệ Bài giảng số tách rành mạch 3 tuyến định tuyến trong `ecosystem.routes.tsx`:
- **`/lectures` (`mode="list"` — Danh sách bài giảng):** Mở cho cả Đại biểu (chỉ thấy bài Cấp 1 `PUBLISHED`) và quân nhân (`LECTURE_VIEW`). Hiển thị toàn bộ bài đã xuất bản toàn trường (ưu tiên xếp bài thuộc khoa của người dùng lên đầu), chuyển đổi mượt giữa dạng Lưới thẻ và Bảng (`GridListMorph`), phân trang cố định `30` bài/trang bằng `PaginationBar` + hiệu ứng `usePageTransition`.
- **`/lectures/compose` (`mode="compose"` — Soạn & duyệt bài giảng):** Yêu cầu có ít nhất một trong các quyền `LECTURE_CREATE`, `LECTURE_APPROVE`, `LECTURE_DELETE`. Khóa phạm vi `scope=compose` (*khoa nào khoa đấy lo*), tích hợp bảng thống kê `LectureOverviewSection`, dải chip lọc trạng thái và thao tác soạn mới, sửa, gửi duyệt, thẩm định/phê duyệt 2 tầng.
- **`/lectures/history` (`mode="history"` — Lịch sử giảng dạy):** Thống kê tổng số ca, tổng giờ lên lớp, tổng lượt học viên, tỷ lệ ca giảng viên đứng lớp (`TEACHER_LED`) và ca tự học có hướng dẫn (`SELF_STUDY`), lọc theo khoảng ngày.

### 7.2. Tích hợp trên Bảng điều khiển Quản trị (`AdminDashboardPage.tsx`)
- **Khung 2 — Tổng Quan Bài Giảng Số** (Tab `overview`):
  - Sử dụng tông nhận diện **Xanh Dương (`blue`)** đồng bộ trong bộ 3 khung tổng quan hệ thống (*Văn bản số `emerald` · Bài giảng số `blue` · Thư viện số `amber`*).
  - Tái sử dụng trực tiếp `LectureOverviewSection` (`mode="dashboard"`), tổng hợp số liệu bài giảng, ca đang dạy trực tiếp, môn học, lớp học và địa điểm giảng đường; bấm vào từng lát cắt biểu đồ hoặc thẻ KPI sẽ điều hướng thẳng sang danh sách tương ứng.
- **Nhóm menu Quản trị Bài giảng số & Thùng rác:**
  - Quản lý 4 danh mục chuẩn hóa (*Khu giảng đường*, *Giảng đường*, *Môn học*, *Lớp học*) với bảng phân trang `30` dòng/trang và chọn đơn vị theo cây `TreeSelect`.
  - Bài giảng bị xóa mềm (`status = 'DELETED'`) chỉ hiển thị tại tab **Thùng rác Bài giảng** trong trang Quản trị của `ROL-01` để khôi phục về `DRAFT` hoặc xóa vĩnh viễn (`purge`).

---

## 8. Hợp đồng API REST (`/api/lectures` & `/api/admin/lectures`) [Mã]

### 8.1. Nhóm API Bài giảng, Học liệu & Trắc nghiệm (`/api/lectures`)

| Phương thức & Đường dẫn | Xác thực / Quyền | Hành vi chính |
|---|---|---|
| `GET /api/lectures` | Công khai (tùy chọn JWT) | Lọc `status`, `subject_id`, `faculty_unit_id`, `q`, `scope=compose`; lọc cứng `security_level_id <= clearance`; khách chỉ nhận bài `PUBLISHED` Cấp 1 |
| `GET /api/lectures/next-code?title=...` | `LECTURE_CREATE` | Xem trước mã bài giảng dự kiến theo đơn vị người đăng và tiêu đề |
| `GET /api/lectures/:id` | Công khai (theo cấp mật & phạm vi) | Chi tiết bài giảng; ẩn đường dẫn tệp vật lý, mã băm và trạng thái `update_*` nếu ngoài phạm vi đơn vị |
| `POST /api/lectures` | `LECTURE_CREATE` | Tạo bài giảng nháp mới, tự sinh `lecture_code` trong khóa giao dịch và kiểm tra trùng tên bài trong khoa (`409 LECTURE_DUPLICATE`) |
| `PUT /api/lectures/:id` | `LECTURE_CREATE` | Cập nhật siêu dữ liệu (giữ nguyên mã nếu đã `PUBLISHED`, giữ nguyên trường không gửi bằng `COALESCE`) |
| `POST /api/lectures/:id/discard-empty` | `LECTURE_CREATE` | Hủy bỏ bản nháp rỗng của chính tác giả mới tạo `≤ 6 giờ` khi tệp tải lên không đạt kiểm định |
| `POST /api/lectures/:id/{scorm\|html5}/upload` | `LECTURE_CREATE` | Tải gói `.zip` (`≤ 300 MB`), kiểm định trắng trên Worker Thread, kiểm trùng SHA-256, lưu vào `pending/` và chuyển sang chờ Khoa duyệt (`status` hoặc `update_status = 'PENDING_FACULTY'`) |
| `POST /api/lectures/:id/pdf/upload` | `LECTURE_CREATE` | Tải tệp `.pdf` (`≤ 150 MB`), kiểm tra chữ ký `%PDF-`, kiểm trùng SHA-256 và lưu tách biệt trên `DIGITAL_LECTURE` |
| `GET /api/lectures/:id/pdf` | Công khai Cấp 1 / `LECTURE_VIEW` | Stream inline giáo án PDF; Cấp 3+ bắt buộc `X-Fingerprint-Token` (hoặc giảng viên đang đứng lớp ca `ONGOING`) |
| `GET /api/lectures/:id/content-ticket` | Công khai Cấp 1 / `LECTURE_VIEW` | Cấp vé tạm mở gói SCORM/HTML5 trên máy chủ cách ly cổng `:8443` (`/bai/:ticket/...`) |
| `GET /api/lectures/:id/modes` | Công khai Cấp 1 / `LECTURE_VIEW` | Danh sách các chế độ trình chiếu khả dụng trong gói (`index`, `demo`, `tutorial`, `practice`, `test`) |
| `POST /api/lectures/:id/submit` | `LECTURE_CREATE` (Tác giả) | Kiểm tra đủ học liệu hợp lệ (`checkLectureContent`) và chuyển `DRAFT/REJECTED` → `PENDING_FACULTY` |
| `POST /api/lectures/:id/approve` | `LECTURE_APPROVE` | Tầng cấp Trường chỉ Chỉ huy thuộc Ban Giám hiệu (`BGH-TQSQK`), Admin hoặc Nhân viên IT; Nhân viên IT có phạm vi như Admin. Duyệt 2 tầng (`PENDING_FACULTY` → `PENDING_TRAINING` → `PUBLISHED`, giải nén gói ở Tầng 2) hoặc ghi nhận thẩm định `DELEGATE` |
| `POST /api/lectures/:id/reject` | `LECTURE_APPROVE` | Từ chối bài mới hoặc bản cập nhật (bắt buộc nhập `reason`), hoặc ghi nhận đề nghị từ chối `DELEGATE` |
| `DELETE /api/lectures/:id` | `LECTURE_DELETE` | Xóa mềm (`status = 'DELETED'`), chuyển vào Thùng rác trang Quản trị |
| `POST /api/lectures/:id/restore`, `DELETE /:id/purge` | `LECTURE_DELETE` + **`ROL-01`** | Khôi phục về `DRAFT` hoặc xóa vĩnh viễn bản ghi + PDF, mọi thư mục mang đuôi mã bài (kể cả tên cũ trước khi đổi tiêu đề) và gói chờ duyệt (chặn nếu đang có ca `ONGOING`) |
| `GET / POST / PUT / DELETE /api/lectures/:lectureId/quiz[/:questionId]` | Công khai Cấp 1 / `LECTURE_VIEW` (`GET`), `LECTURE_QUIZ_MANAGE` (ghi) | Danh sách và quản trị câu hỏi trắc nghiệm theo slide (tự ẩn đáp án nếu không có quyền giảng dạy/quản lý bài) |
| `GET /api/lectures/faculty/:facultyUnitId` | `LECTURE_VIEW` | Tra cứu các bài giảng đã xuất bản trong cùng khoa/đơn vị theo phạm vi |

### 8.2. Nhóm API Ca giảng dạy, Sơ đồ Radar & Danh mục (`/api/lectures/*` & `/api/admin/lectures/*`)

| Phương thức & Đường dẫn | Xác thực / Quyền | Hành vi chính |
|---|---|---|
| `GET /api/lectures/catalogs/{subjects\|classes\|rooms\|venues}` | Công khai / Đăng nhập | Dữ liệu danh mục phục vụ bộ lọc và hộp thoại mở ca (kèm trạng thái phòng bận `is_busy` và bảo trì `is_maintenance`) |
| `POST /api/lectures/schedules/start` | `SCHEDULE_START` | Mở ca dạy mới (bắt buộc `room_id` hợp lệ, bài `PUBLISHED`, Cấp 3+ bắt buộc `X-Fingerprint-Token`) |
| `PUT /api/lectures/schedules/:id/{progress\|slide}` | `SCHEDULE_START` | Cập nhật trang/slide hiện tại và phần trăm tiến độ bài giảng |
| `POST /api/lectures/schedules/:id/quiz/:questionId/activate` | `SCHEDULE_START` | Ghi nhận kết quả kích hoạt câu hỏi trắc nghiệm trong ca dạy |
| `POST / GET /api/lectures/schedules/:id/scorm/{commit\|tracking}` | `SCHEDULE_START` / `LECTURE_VIEW` | Ghi và khôi phục dữ liệu `SCORM_TRACKING` (`lesson_status`, `score_raw`, `suspend_data`) |
| `POST /api/lectures/schedules/:id/end` | `SCHEDULE_START` | Giảng viên mở ca (hoặc Admin) kết thúc ca dạy, tính thời lượng phút thực tế |
| `POST /api/lectures/schedules/:id/force-end` | `SCHEDULE_FORCE_END` + **`ROL-01`** | Quản trị viên buộc kết thúc ca dạy từ màn hình giám sát |
| `GET /api/lectures/schedules/{live\|monitor\|history\|:id}` | `LECTURE_VIEW` / `COMMAND_VIEW` / `SCHEDULE_MONITOR_ALL` | Danh sách ca đang dạy, bảng giám sát mở rộng, lịch sử giờ giảng kèm KPI và chi tiết 1 ca (phục hồi `F5`) |
| `GET /api/lectures/radar/{overview\|floor-plan\|rooms/:roomId/detail}` | `LECTURE_VIEW` hoặc `COMMAND_VIEW` + Vai trò Chỉ huy/Admin/Trưởng BM | 6 chỉ số KPI giảng đường, sơ đồ mặt bằng theo Khu/Tầng/Ca và chi tiết thanh tra phòng (tự động che tên bài vượt cấp mật) |
| `POST /api/lectures/radar/rooms/:roomId/maintenance` | `CLASSROOM_VIEW` + Vai trò Chỉ huy/Admin/Trưởng BM | Bật/tắt chế độ bảo trì kỹ thuật kèm lý do cho từng phòng học |
| `GET / POST / PUT / DELETE /api/admin/lectures/{buildings\|classrooms\|subjects\|classes}[/:id]` | `*_VIEW` / `*_MANAGE` | CRUD quản trị 4 danh mục Khu giảng đường, Giảng đường, Môn học và Lớp học (tự động ẩn mềm `active = 0` nếu bản ghi đã phát sinh dữ liệu liên kết) |

---

## 9. Cấu hình, Triển khai & Kiểm định [Chạy] [DB] [Mã]

### 9.1. Biến môi trường & Lưu ý mạng nội bộ (`backend/.env`)

| Biến | Mặc định | Tác dụng & Lưu ý vận hành |
|---|---|---|
| `LECTURE_CONTENT_PORT` | `8443` | Cổng phát riêng gói học liệu HTML5/SCORM cách ly nguồn chéo (dùng chung chứng chỉ TLS với cổng Web chính). **Lưu ý tường lửa LAN:** cần mở cổng `TCP 8443` song song với cổng Gateway (`8000` / `443`) để máy trạm giảng đường tải được khung bài giảng |
| `LECTURE_SCHOOL_WIDE_UNITS` | `BGH-TQSQK` | Danh sách mã đơn vị cấp Ban Giám hiệu (phân tách bằng dấu phẩy) mà tài khoản Chỉ huy `ROL-02` thuộc đơn vị đó được nhìn thấy và điều hành bài giảng toàn trường |
| `JWT_SECRET` | *(bắt buộc ≥ 32 ký tự)* | Ký và xác thực JWT phiên đăng nhập cùng `X-Fingerprint-Token` cho bài giảng Cấp 3–5 |

### 9.2. Các kịch bản quản trị & nâng cấp thường dùng
1. **Khởi tạo / đồng bộ mặt bằng Giảng đường chuẩn cho Sơ đồ Radar (Idempotent):**
   ```bash
   node backend/src/migrate-radar.js
   ```
2. **Cập nhật danh sách tin cậy khi Nhà trường nâng cấp phiên bản ActivePresenter mới:**
   Xuất trực tiếp một gói `.zip` mẫu sạch từ bản ActivePresenter mới trên máy tin cậy, xem trước các mã băm sẽ thêm rồi xác nhận ghi vào `backend/src/ap-trusted-runtime.json`:
   ```bash
   node scripts/trust-ap-package.js duong-dan/goi-mau-sach.zip
   node scripts/trust-ap-package.js --yes duong-dan/goi-mau-sach.zip
   ```
3. **Kiểm tra cú pháp & đóng gói giao diện:**
   ```bash
   npm --prefix backend test
   npm --prefix frontend run build
   ```

### 9.3. Danh mục kiểm chứng kiến trúc & an ninh
- [x] **Tách biệt lưu trữ PDF bài giảng:** Giáo án PDF lưu và phát hoàn toàn qua `DIGITAL_LECTURE` (`/api/lectures/:id/pdf`), không sinh rác sang bảng `DOCUMENT` của Văn bản số & Thư viện số **[Mã]**.
- [x] **Bảo mật 3 tầng & Vân tay 2FA Cấp 3–5:** Chặn đầy đủ tại UI (`FingerprintScanModal`), API mở ca (`/schedules/start`) và API đọc PDF (`/:id/pdf`), gắn chặt `(user_id, lecture_id)` **[Mã]**.
- [x] **Thẩm định trắng gói ZIP & Cổng cách ly `:8443`:** Quét trên `worker_threads`, khóa `rlprez.js` thuần dữ liệu (`f = []`), cô lập nguồn chéo bằng vé tạm 6 giờ và chặn gọi ngược `blockContentOrigin` **[Mã]** **[Chạy]**.
- [x] **Không gián đoạn giảng dạy:** Hỗ trợ duyệt bản cập nhật song song (`update_status`), chặn ghi đè khi đang có ca `ONGOING`, khôi phục ca an toàn khi `F5` theo `user_id` và tự động đóng ca treo quá 5 giờ (`Watchdog`) **[Mã]** **[Chạy]**.
- [x] **Chống lộ thông tin mật chéo cấp:** Ẩn thông tin bài giảng trùng vượt cấp mật (`{ hidden: true }`) khi soạn bài và mã hóa tiêu đề bài giảng vượt cấp mật trên Sơ đồ Radar Giảng đường **[Mã]**.
