# Phân hệ Thư viện số — Tài liệu kỹ thuật & Cơ chế tính năng

| | |
|---|---|
| Hệ thống | QK7 DataHub (Trường Quân sự Quân khu 7) |
| Phạm vi | Số hóa, biên mục, duyệt, lưu trữ, tra cứu, đọc sách 3D, tương tác độc giả (lượt đọc, yêu thích, kẹp trang, tiến độ đọc) và thống kê KPI Thư viện số |
| Đối tượng đọc | Lập trình viên, quản trị hệ thống, kỹ sư QA/QC, người nghiệm thu |
| Trạng thái mã nguồn | Bản `v1.8.27` (hoàn thiện Giai đoạn 1–4 + Phòng đọc 3D + v2 + KPI Quản trị), ngày 29/11/2026 |
| Phân loại độ mật | **Cấp 1 — Công khai** (toàn bộ sách, giáo trình, tạp chí trong kho mở cho mọi người; dữ liệu cá nhân hóa khóa chặt theo tài khoản JWT) |

Nhãn kiểm chứng dùng trong tài liệu: **[Chạy]** đã kiểm chứng thực tế trên hệ thống/bản build, **[DB]** đã kiểm chứng trên SQL Server `QK7_ThuVienSo`, **[Mã]** đối chiếu trực tiếp từ mã nguồn.

---

## 1. Mục tiêu nghiệp vụ & Nguyên tắc bảo mật

- **Mở khai thác tri thức công khai:** Cung cấp kho giáo trình quân sự, sách chuyên khảo, tài liệu lịch sử truyền thống, tạp chí, công trình nghiên cứu khoa học và sáng kiến cải tiến cho mọi quân nhân và đại biểu (không áp phân cấp mật Cấp 2–5).
- **Chống lọt tài liệu mật sang kho công khai:** Máy chủ tự đối chiếu mã băm **SHA-256** khi đăng tải; nếu tệp trùng nội dung với bất kỳ văn bản nào có độ mật từ Cấp 2 trở lên trong kho Văn bản số, lập tức chặn với mã `409 CLASSIFIED_DUPLICATE` **[Mã]**.
- **Tách biệt tuyệt đối khỏi Văn bản số:** Mọi bản ghi thư viện có tiền tố `file_id = 'LIB-...'`. Route `/api/documents/LIB-*` trả `404`; danh sách, thùng rác và thống kê Văn bản số không tính tài liệu thư viện **[Mã]**.
- **Khóa chống IDOR cho dữ liệu cá nhân hóa:** Mọi API ghi/đọc tiến độ đọc, yêu thích và kẹp trang bắt buộc xác thực JWT (`requireAuth`, chặn `GUEST`) và luôn lọc cứng theo `req.user.user_id` lấy từ token trên máy chủ, không tin giá trị từ client **[Mã]**.
- **Bảo toàn 3 tầng kiểm soát & luồng Văn bản mật:** Xem/tải PDF vẫn đi qua `/api/files/:fileId/view` (đóng watermark động, kiểm tra lệch giờ `Clock-Skew Guard`, lá chắn chống chụp màn hình `SecurityScreenShield`, ghi `ACCESS_LOG`). Không chỉnh sửa `DocumentPreviewModal.tsx` (luồng văn bản Cấp 3–5 + vân tay ZKTeco ZK9500) **[Mã]**.

---

## 2. Kiến trúc tổng thể & Bản đồ mã nguồn

```mermaid
flowchart LR
  subgraph Client["Trình duyệt (PC Widescreen / iPad Air M4)"]
    P1["LibraryPage (/library)<br/>Tiếp tục đọc · Kệ sách 5x6 · Lọc 1 chạm"]
    P2["LibraryReadingPage (/library/reading)<br/>Tủ sách cá nhân (4 tab)"]
    RD["LibraryBookReader + LibraryFlipbookStage<br/>Đọc 3D · 1 trang mượt · Cuộn dọc · Tập trung"]
    AD["AdminDashboardPage (/admin-dashboard)<br/>Khung 3: Tổng Quan Thư Viện Số"]
  end

  subgraph Gateway["Express 5 Gateway (:8000)"]
    API["library-routes.js<br/>/api/library/*"]
    MEDIA["library-media.js<br/>Render bìa 540x765 & đếm trang"]
    STREAM["/api/files/:fileId/view<br/>Stream PDF + Watermark + Audit"]
    LIFE["document-lifecycle.js<br/>Chờ duyệt · Xóa mềm · Khôi phục"]
  end

  subgraph Storage["Lưu trữ cục bộ (Air-Gapped)"]
    DB[("SQL Server QK7_ThuVienSo<br/>6 bảng LIBRARY_* + DOCUMENT")]
    FS[("backend/uploads/thu-vien-so/YYYY/MM/<br/>PDF gốc + Ảnh bìa JPEG")]
    AI["Boxchat AI (:8001)<br/>Đồng bộ chỉ mục Qdrant"]
  end

  P1 & P2 & AD -->|REST + JWT| API
  RD -->|REST + JWT| API
  RD -->|Blob Stream| STREAM
  API --> DB
  API --> MEDIA
  API --> LIFE
  API -.->|Index nền| AI
  MEDIA --> FS
  STREAM --> FS
```

### 2.1. Thành phần Backend (`backend/`)

| Tệp | Vai trò |
|---|---|
| `backend/src/library-routes.js` | Toàn bộ API CRUD, tìm kiếm, sắp xếp tiếng Việt, phân trang 30 cuốn, thống kê, tiến độ đọc, lượt đọc (chống spam 30p), yêu thích, kẹp trang, thùng rác và thể loại |
| `backend/src/library-media.js` | Worker xử lý nền lần lượt từng tệp PDF: đếm trang, giải ảnh scan JBIG2/JPEG 2000 (WASM cục bộ), mã hóa ảnh bìa JPEG tối đa `540×765px` |
| `backend/src/document-lifecycle.js` | Dùng chung vòng đời chờ duyệt, từ chối, xóa mềm, khôi phục và tự đóng đề xuất khi xóa mềm |
| `backend/migrations/create_library_module.cjs` | Migration Giai đoạn nền tảng: tạo 4 bảng (`LIBRARY_CATEGORY`, `LIBRARY_ITEM`, `LIBRARY_PROPOSAL`, `LIBRARY_READING`), 7 thể loại mẫu và 10 quyền `LIB_*` |
| `backend/migrations/add_library_engagement.cjs` | Migration Giai đoạn 4 (idempotent): thêm `LIBRARY_ITEM.view_count`, bảng `LIBRARY_FAVORITE` và `LIBRARY_BOOKMARK` |
| `backend/swagger.js` | Đặc tả OpenAPI (`/api-docs`) cho toàn bộ route `/api/library*` |

### 2.2. Thành phần Frontend (`frontend/src/`)

| Tệp | Nhiệm vụ |
|---|---|
| `pages/LibraryPage.tsx` | Trang chính Thư viện số (`/library`, redirect từ `/thu-vien-so`): tập trung hoàn toàn cho độc giả (dải *Tiếp tục đọc*, kệ sách `30` cuốn/trang, lọc/sắp xếp 1 chạm, thùng rác và đồng bộ live qua `LIBRARY_ENGAGEMENT_EVENT`; không hiển thị khối KPI quản trị) |
| `pages/LibraryReadingPage.tsx` | **Tủ sách cá nhân** (`/library/reading`, bắt buộc đăng nhập): 4 tab (`Đang đọc`, `Đã đọc xong`, `Yêu thích`, `Tất cả đã đọc`), mở thẳng Phòng đọc 3D |
| `pages/AdminDashboardPage.tsx` | **Khung 3: Tổng Quan Thư Viện Số** tái sử dụng trực tiếp `LibraryOverview` (`mode="dashboard"`): 4 thẻ KPI mới + biểu đồ Donut *Cơ cấu theo thể loại* + *Tài liệu nổi bật* Top 5 (*Đọc nhiều nhất* / *Yêu thích nhất*), bấm mở trực tiếp sang `/library` |
| `components/library/LibraryShelfGrid.tsx` | Lưới kệ sách `5` cuốn/hàng ngang (`lg:grid-cols-5`), hook `useHorizontalPager`, dải *Tiếp tục đọc* `3` cuốn/khung, dải lọc thể loại ghim cố định `Tất cả` & `♥ Yêu thích` |
| `components/library/LibraryBookReader.tsx` | Vỏ Phòng đọc sách 3D: thanh công cụ, gộp **Toàn màn hình + Tập trung** (`F`), nút thoát `X` ngoài lề, thanh Scrubber đáy có ảnh thu nhỏ & ghim vàng kẹp trang, 4 ngăn kéo offline (`Mục lục`, `Lưới trang`, `Tìm kiếm`, `Kẹp trang`) |
| `components/library/LibraryFlipbookStage.tsx` | Sân khấu hiển thị 2 chế độ: `StPageFlip` (`page-flip@2.0.7`) mở đôi 2 trang 3D và `.lbr-single-stage` lá giấy trượt mượt 1 trang đơn; con lăn chuột zoom `75%–200%`; Lazy LRU Bitmap Cache (`≤ 18` trang) |
| `components/library/LibraryBookReader.css` | Stylesheet tĩnh cho `StPageFlip` (tuân thủ CSP Nonce), cô lập tuyệt đối 3 nền đọc (`day` / `sepia` / `night`), chống nhấp nháy thanh cuộn khi lật trang |
| `components/library/LibraryBookDetailModal.tsx` | Cửa sổ chi tiết sách: bìa lớn, tem `MỚI`, biên mục, tóm tắt, `HeartBurstButton` dạng `pill`, nút đọc tiếp |
| `components/library/LibraryCover.tsx` | Hiển thị ảnh bìa JPEG hoặc tự sinh **Bìa cứng Quân sự QK7** khi chưa có bìa, lỗi tải hoặc ảnh gốc nhỏ `< 90px` |
| `components/library/LibraryOverview.tsx` & `LibraryAnalyticsModal.tsx` | 4 thẻ KPI tổng quan (*Kho tài liệu*, *Lượt mở đọc trực tuyến* kèm thanh độ phủ sách có nhãn rõ, *Độc giả khai thác thư viện* tính tỷ lệ % trên tổng quân nhân hoạt động + độ sâu đọc TB, *Chất lượng biên mục*) + 2 khung phân tích (`6+6` cột): *Cơ cấu theo thể loại* (SVG Donut) & *Tài liệu nổi bật* (Top 5) + hộp thoại phân tích chi tiết dành riêng cho Admin/Chỉ huy/IT (*Chi tiết từng độc giả* & *Đánh giá hiệu quả kho sách + xu hướng 7 ngày*) |
| `components/library/LibraryTable.tsx` | Chế độ xem dạng bảng kèm tem `MỚI`, lượt đọc, số kẹp trang và `HeartBurstButton` dạng `icon` |
| `components/library/LibraryFormModal.tsx` & `LibraryCategoryModal.tsx` | Form đăng tải/chỉnh sửa sách (chọn bìa riêng hoặc bìa tự động, AI gợi ý từ PDF) và quản trị danh mục thể loại |
| `components/common/HeartBurstButton.tsx` & `.css` | Vi thành phần nút Yêu thích (Lucian UX/UI Prompt #022 — MIT License), 4 biến thể (`inline`, `pill`, `reader`, `icon`) |
| `components/common/CompactDownloadButton.tsx` | Hỗ trợ prop `surfaceTheme?: 'auto' \| 'light' \| 'dark'` cô lập màu nút Tải PDF trong phòng đọc |
| `services/libraryService.ts`, `types/library.ts`, `utils/libraryPreview.ts` | HTTP client wrapper, định kiểu TypeScript, Event Bus `LIBRARY_ENGAGEMENT_EVENT` và quy tắc tem `MỚI` 7 ngày (`NEW_BOOK_DAYS = 7`) |

---

## 3. Mô hình dữ liệu SQL Server [DB]

```mermaid
erDiagram
  DOCUMENT ||--|| LIBRARY_ITEM : "file_id (LIB-...)"
  LIBRARY_CATEGORY ||--o{ LIBRARY_ITEM : "category_id"
  DOCUMENT_REVISION_PROPOSAL ||--o| LIBRARY_PROPOSAL : "proposal_id"
  LIBRARY_CATEGORY ||--o{ LIBRARY_PROPOSAL : "category_id"
  DOCUMENT ||--o{ LIBRARY_READING : "tien do doc"
  USER ||--o{ LIBRARY_READING : "user_id"
  DOCUMENT ||--o{ LIBRARY_FAVORITE : "yeu thich"
  USER ||--o{ LIBRARY_FAVORITE : "user_id"
  DOCUMENT ||--o{ LIBRARY_BOOKMARK : "kep trang"
  USER ||--o{ LIBRARY_BOOKMARK : "user_id"
```

### 3.1. Chi tiết 6 bảng chuyên biệt

| Bảng | Khóa chính & Cột cốt lõi | Ràng buộc & Chỉ mục |
|---|---|---|
| `LIBRARY_CATEGORY` | `category_id`, `name`, `description`, `sort_order`, `active`, `created_at` | `UQ_LIBRARY_CATEGORY_NAME`; khởi tạo sẵn 7 thể loại (*Giáo trình quân sự, Sách chuyên khảo, Lịch sử truyền thống, Tạp chí, Nghiên cứu khoa học, Sáng kiến cải tiến, Tài liệu khác*) |
| `LIBRARY_ITEM` | `file_id` (FK `DOCUMENT` cascade), `category_id`, `publisher`, `publish_year`, `page_count`, `cover_path`, `cover_custom`, **`view_count`** | `CK_LIBITEM_YEAR (1900–2100)`, `CK_LIBITEM_VIEWS (>= 0)`, `IX_LIBRARY_ITEM_CATEGORY`, `IX_LIBRARY_ITEM_VIEWS (view_count DESC)` *(Tác giả tái sử dụng cột `DOCUMENT.signer`)* |
| `LIBRARY_PROPOSAL` | `proposal_id` (FK `DOCUMENT_REVISION_PROPOSAL` cascade), `category_id`, `publisher`, `publish_year`, `page_count`, `cover_path`, `cover_custom` | Lưu giá trị đề xuất chỉnh sửa/đăng mới; cột để `NULL` giữ nguyên dữ liệu cũ khi duyệt |
| `LIBRARY_READING` | `PK (user_id, file_id)`, `last_page`, `max_page`, `total_pages`, `completed`, `first_read_at`, `last_read_at` | `CK_LIBREAD_PAGE (1 <= last_page <= max_page <= total_pages)`, `IX_LIBRARY_READING_RECENT (user_id, last_read_at DESC)` |
| `LIBRARY_FAVORITE` | `PK (user_id, file_id)`, `created_at` (FK `[USER]` & `DOCUMENT` cascade) | `IX_LIBRARY_FAVORITE_FILE`, `IX_LIBRARY_FAVORITE_USER_RECENT (user_id, created_at DESC)` |
| `LIBRARY_BOOKMARK` | `bookmark_id IDENTITY`, `user_id`, `file_id`, `page_number`, `note NVARCHAR(300)`, `created_at`, `updated_at` | `CK_LIBBM_PAGE (>= 1)`, `UQ_LIBRARY_BOOKMARK_USER_FILE_PAGE (user_id, file_id, page_number)`, `IX_LIBRARY_BOOKMARK_USER_FILE` |

### 3.2. Ma trận 10 quyền nhóm `LIBRARY`
- `LIB_VIEW`, `LIB_DOWNLOAD`: đánh dấu `(Không dùng)` sau khi Thư viện số chuyển sang mở công khai Cấp 1 cho mọi người.
- `LIB_PARSE`, `LIB_UPLOAD`, `LIB_EDIT`: quyền số hóa, đăng tải và gửi đề xuất chỉnh sửa. Chỉ `ROL-01` và `ROL-02` (khi quyền không bị khóa bảo vệ) được lưu thẳng; mọi tài khoản khác (kể cả người đăng gốc) gửi qua hàng chờ phê duyệt.
- `LIB_DELETE`, `LIB_TRASH_VIEW`, `LIB_RESTORE`, `LIB_PURGE`: quyền vòng đời thùng rác (bản bị từ chối chỉ `ROL-01`/`ROL-02` được khôi phục).
- `LIB_CATEGORY_MANAGE`: quản trị danh mục thể loại (chặn xóa thể loại đang có tài liệu).

### 3.3. Cơ chế tự dò Schema (`engagementReady`, `readingReady`)
- Gateway kiểm tra động sự tồn tại của các bảng/cột nâng cao trước khi truy vấn và cache trạng thái. Nếu máy chủ chưa chạy `add_library_engagement.cjs`, các cột `view_count / favorite_count / is_favorited / bookmark_count` tự trả `0/false` thay vì gây lỗi HTTP 500; nếu chưa chạy `create_library_module.cjs`, `/api/library` trả `503 LIBRARY_NOT_INITIALIZED` mà không ảnh hưởng các phân hệ khác **[Mã]**.

---

## 4. Hợp đồng API REST & Cơ chế xử lý Backend [Mã]

### 4.1. Danh mục Endpoint (`/api/library`)

| Phương thức & Đường dẫn | Xác thực / Quyền | Tham số & Hành vi chính |
|---|---|---|
| `GET /api/library` | Công khai (tùy chọn JWT) | `q`, `category`, `unit`, `include_children`, `year`, `favorite_only=1`, `sort`, `page`, `page_size` (mặc định **`30`**, tối đa `100`). Trả kèm `view_count`, `favorite_count`, `is_favorited`, `bookmark_count`, `cover_version`, `page_count` |
| `GET /api/library/stats` | Công khai (tùy chọn JWT) | Trả `total`, `total_bytes`, `total_views`, `new_30_days`, `standardized`, `latest_at`, `by_category`, `by_unit`, `by_year`, kèm `my_reading` và `my_favorites` khi đã đăng nhập |
| `GET /api/library/:id` | Công khai (bản chờ duyệt cần quyền) | Chi tiết biên mục + số liệu tương tác của một cuốn sách |
| `GET /api/library/:id/cover` | Công khai (bản chờ duyệt/rác cần quyền) | Trả ảnh bìa JPEG (`Cache-Control` gắn theo `cover_version`), không lộ đường dẫn ổ đĩa |
| `GET /api/library/proposals/:proposalId/cover` | Người gửi / Người đăng / Người duyệt | Trả ảnh bìa đính kèm đề xuất để đối chiếu trước khi duyệt |
| `POST /api/library` | `LIB_UPLOAD` | `multipart/form-data`: `file`, `title`, `category_id`, tùy chọn `cover` (JPG/PNG/WebP `≤ 5 MB`), `cover_auto`, `document_code`, `author`, `publisher`, `publish_year`, `issuing_unit_id`, `summary`, `note`, `force_upload` |
| `PUT /api/library/:id` | `LIB_EDIT` | Lưu thẳng (`ROL-01/02`) hoặc tạo đề xuất chỉnh sửa; trường không gửi được giữ nguyên |
| `DELETE /api/library/:id` | `LIB_DELETE` | Xóa mềm và tự động đóng (`REJECTED`) toàn bộ đề xuất đang chờ của sách trong cùng transaction |
| `GET /api/library/trash`, `POST /:id/restore`, `DELETE /:id/purge`, `DELETE /trash` | `LIB_TRASH_VIEW`, `LIB_RESTORE`, `LIB_PURGE` | Quản lý thùng rác tách biệt hoàn toàn với bản chờ duyệt; xóa vĩnh viễn yêu cầu chuỗi xác nhận |
| `POST /api/library/parse` | `LIB_PARSE` | Tận dụng bộ bóc tách PDF của hệ thống để điền sẵn siêu dữ liệu gợi ý (không lưu tệp) |
| `GET / POST / PUT / DELETE /api/library/categories[/:id]` | Công khai (`GET`) / `LIB_CATEGORY_MANAGE` | Danh mục thể loại kèm số lượng tài liệu đang hoạt động |
| `GET /api/library/reading`, `GET / PUT / DELETE /:id/reading` | Đăng nhập (chặn `GUEST`) | Lưu & đọc lịch sử đọc (`{ page, total_pages, completed }`), miễn khóa phê duyệt |
| `GET /api/library/favorites` | Đăng nhập (chặn `GUEST`) | Danh sách sách đã yêu thích của `req.user.user_id` |
| `POST /api/library/:id/view` | Đăng nhập / Công khai | Cộng `view_count` có cơ chế **chống cộng dồn 30 phút** trên từng cặp `(user_id hoặc IP, file_id)` trong bộ nhớ |
| `POST /api/library/:id/favorite` | Đăng nhập (chặn `GUEST`) | Bật/tắt yêu thích cho `req.user.user_id`, trả `{ is_favorited, favorite_count }` |
| `GET / PUT / DELETE /api/library/:id/bookmarks[/:pageNumber]` | Đăng nhập (chặn `GUEST`) | Đọc danh sách kẹp trang, lưu/cập nhật ghi chú (`≤ 300` ký tự) hoặc xóa kẹp trang theo số trang |

### 4.2. Cơ chế sắp xếp 4 chiều chuẩn Tiếng Việt [DB] [Chạy]
SQL Server mặc định dùng Collation `SQL_Latin1_General_CP1_CI_AS` làm chữ **`Đ`** bị đẩy xuống cuối bảng sau chữ `Z`. Bộ sắp xếp tại `backend/src/library-routes.js` đã chuẩn hóa kèm điều kiện phá hòa ổn định:

| Giá trị `sort` | Nhãn giao diện | Mệnh đề `ORDER BY` trên SQL Server |
|---|---|---|
| `newest` | Mới nhất | `d.created_at DESC, d.file_id DESC` |
| `most_viewed` | Đọc nhiều nhất | `ISNULL(li.view_count, 0) DESC, d.created_at DESC, d.file_id ASC` |
| `most_favorited` | Yêu thích nhất | `favorite_count DESC, ISNULL(li.view_count, 0) DESC, d.created_at DESC, d.file_id ASC` |
| `title_asc` | Tên A → Z | `LTRIM(d.title) COLLATE Vietnamese_100_CI_AS ASC, d.file_id ASC` |

### 4.3. Cơ chế tạo ảnh bìa `540×765` & Bìa cứng QK7 dự phòng
- **Máy chủ (`backend/src/library-media.js`):** Render trang 1 PDF trên luồng phụ tuần tự (tránh tăng đột biến RAM), cấu hình WASM cục bộ giải ảnh scan `JBIG2` / `JPEG 2000`, nén lại thành ảnh JPEG tối đa **`540×765px`** (nâng từ `360×510px`), lưu ngay cạnh PDF gốc trong `uploads/thu-vien-so/YYYY/MM/`.
- **Trình duyệt (`LibraryCover.tsx`):** Tự kiểm tra kích thước tự nhiên của ảnh bìa sau khi tải; nếu sách chưa có bìa, tải lỗi hoặc độ rộng gốc `< 90px` (dễ vỡ hạt), tự động dựng **Bìa cứng Quân sự QK7** sắc nét mang tên sách, tác giả và mã thể loại.

---

## 5. Cơ chế Sảnh Kệ Sách & Tủ Sách Cá Nhân (`LibraryPage`, `LibraryShelfGrid`, `LibraryReadingPage`) [Chạy]

### 5.1. Lưới kệ sách chuẩn 5×6 & Phân trang 30 cuốn
- **Mật độ chuẩn:** `PAGE_SIZE = 30` đồng bộ ở cả Frontend (`LibraryPage.tsx`) và Backend (`library-routes.js`); từ cuốn thứ 31 tự động chuyển sang Trang 2.
- **Lưới hiển thị:** Khung chứa mở rộng `max-w-[1360px]`; Desktop khóa cứng **5 cuốn/hàng ngang** (`lg:grid-cols-5`), đặt trong khay kệ có sắc độ nền riêng (`bg-slate-100/75 dark:bg-[#0b1220]/70`) kèm hiệu ứng chuyển trang `usePageTransition(page, { cols: 5, mode: 'grid' })`.
- **Tối giản trực quan:** Đã loại bỏ khung banner *"Mới cập nhật"* (Spotlight) để mọi cuốn sách hiển thị ngang hàng trên cùng một kệ; chuyển nhãn thể loại xuống phần thông tin dưới bìa để mặt bìa sạch thoáng; xóa toàn bộ số nằm trong dấu ngoặc đơn (vd: `Năm 2012 (1)` → `Năm 2012`); bỏ dropdown chọn thể loại bị lặp với dải chip; bổ sung ô nét đứt `+ Đăng tải tài liệu mới` khi kệ có `< 5` cuốn cho cán bộ có quyền `LIB_UPLOAD`.

### 5.2. Cơ chế Tem `MỚI` tự động hết hạn sau đúng 1 tuần (7 ngày)
- Định nghĩa duy nhất tại `frontend/src/utils/libraryPreview.ts`: `NEW_BOOK_DAYS = 7` và hàm `isNewLibraryBook(createdAt)`.
- Công thức kiểm tra: `ageMs = Date.now() - createdMs`, tem hiển thị khi `-5 phút <= ageMs <= 7 × 24 × 60 × 60 × 1000 ms` (chống sai lệch đồng hồ nhẹ 5 phút).
- Sau đúng **7 ngày** kể từ lúc đăng, tem đỏ viền vàng kim **`MỚI`** tự động biến mất đồng nhất ở cả Kệ sách, Cửa sổ chi tiết và Dạng bảng.

### 5.3. Cơ chế Điều hướng ngang bằng nút `‹` / `›` & Ghim cố định `Yêu thích`
- **Hook `useHorizontalPager`** (`LibraryShelfGrid.tsx`):
  - Dùng `scroll` listener + `ResizeObserver` theo dõi `hasOverflow`, `canPrev`, `canNext`; ẩn hoàn toàn thanh cuộn ngang đáy (vẫn giữ vuốt tay mượt trên iPad) và tôn trọng `prefers-reduced-motion`.
  - **Dải `Tiếp tục đọc` (`LibraryContinueStrip`):** Bỏ giới hạn 6 cuốn cũ; mỗi thẻ tính toán chiều rộng chính xác `calc((100% - 24px) / 3)` trên Desktop (**đúng 3 cuốn / khung nhìn**), 2 cuốn trên Tablet, 1 cuốn trên Mobile. Bấm `›` trượt mượt sang đúng 3 cuốn kế tiếp; bấm `‹` lùi về đúng 3 cuốn trước.
  - **Dải lọc thể loại (`LibraryCategoryShelf`):** Tách cố định cụm **`Tất cả`** và **`♥ Yêu thích`** (`shrink-0`) ở bên trái trước vạch ngăn dọc (`h-5 w-px`) → không bao giờ bị che hay cắt mép. Dải chip thể loại phía sau chia trang gọn **5 nút/trang trên Desktop** (`3` trên Tablet, `2` trên Mobile qua `ResizeObserver`), chuyển bằng cặp nút `‹` / `›` và tự chuyển trang tới thể loại đang chọn nên không còn chip bị cắt ở 2 đầu.

### 5.4. Tủ sách cá nhân, Đồng bộ live & Thống kê phân bổ luôn mở
- **Đổi tên đồng bộ:** Toàn bộ giao diện điều hướng (`MainNavBar`, `LibraryPage`, `LibraryOverview`, `LibraryShelfGrid`, `routeAccess`) dùng thống nhất tên gọi **`Tủ sách cá nhân`** (giữ nguyên URL `/library/reading`).
- **4 tab cá nhân hóa (`LibraryReadingPage.tsx`):** `Đang đọc | Đã đọc xong | Yêu thích | Tất cả đã đọc`, mở đọc trực tiếp trên `LibraryBookReader`.
- **Event Bus đồng bộ tức thời:** `libraryService.ts` phát `window.dispatchEvent(new CustomEvent(LIBRARY_ENGAGEMENT_EVENT, ...))` mỗi khi thay đổi lượt đọc, yêu thích hoặc kẹp trang → `LibraryPage` cập nhật số liệu trên thẻ sách tức thì và tự sắp xếp lại danh sách khi đang ở chế độ `Đọc nhiều nhất` hoặc `Yêu thích nhất`.
- **Thống kê phân bổ luôn mở:** `LibraryOverview` đặt `defaultShowCharts = true`, `LibraryPage` khóa `showCharts={true}` cùng chiều cao cuộn gọn `max-h-[260px]` để 2 khối *Phân bổ theo đơn vị* & *Cơ cấu thư viện* luôn hiện dưới 4 KPI.

---

## 6. Cơ chế Phòng Đọc Sách 3D & Chế Độ Tập Trung [Chạy]

### 6.1. Tách bạch 3 chế độ hiển thị & Triệt tiêu lỗi hiển thị PDF

```mermaid
flowchart TD
  Open["Mở sách trên LibraryBookReader"] --> Check{"Loại tài liệu / Khung hình?"}
  Check -- "1 trang hoặc khổ ngang (aspect > 1.12) hoặc chọn 1 trang" --> Single["Chế độ 1 trang (.lbr-single-stage)<br/>Lá giấy trượt mượt GPU translate3d trong overflow:hidden"]
  Check -- "Sách chuẩn khổ đứng (Desktop / iPad Landscape)" --> Double["Chế độ mở đôi 2 trang (StPageFlip 2.0.7)<br/>Lật cong 3D 520ms · Bìa cứng · Mép giấy động"]
  Check -- "Người dùng chọn Cuộn dọc" --> Scroll["Chế độ Cuộn dọc (PdfPagesViewer)<br/>Tách scrollInitPage bất biến chống nhảy về trang 1"]
```

- **Khắc phục lỗi cắt nửa đầu trang PDF:** Đặt `height: 100%` cho `.lbr-book-mount`, `.stf__wrapper`, `.stf__block` để `StPageFlip.calculateBoundsRect()` cho `top = 0`; dùng `useLayoutEffect` đo khung nhìn ngay trước paint đầu tiên và tính chiều rộng theo đúng tỷ lệ `safeAspect` của trang PDF gốc.
- **Khắc phục lỗi 2 thanh cuộn góc phải & đáy nhấp nháy khi lật 3D:**
  1. Đưa toàn bộ quy tắc định vị `.stf__parent`, `.stf__block`, `.stf__item`, `.stf__outerShadow`, `.stf__innerShadow`, `.stf__hardShadow`, `.stf__hardInnerShadow` (`position: absolute; left: 0; top: 0; pointer-events: none`) vào `LibraryBookReader.css` tĩnh (`'self'`) để không bị chính sách **CSP Nonce** chặn `<style>` runtime.
  2. Khóa `overflow: hidden` cho `.lbr-root` và `.lbr-stage-viewport` khi zoom `≤ 100%`; chỉ bật `overflow: auto` khi `data-pannable="true"` (zoom `> 100%`), đồng thời khóa `overflow: hidden` trên `.lbr-book-mount` để bóng đổ xoay 360° không làm phình kích thước cuộn.
- **Loại bỏ âm thanh lật giấy:** Gỡ bỏ hoàn toàn nút loa, logic Web Audio và đã xóa tệp `frontend/src/utils/pageFlipAudio.ts`.

### 6.2. Gộp Toàn màn hình + Chế độ tập trung vào 1 nút duy nhất (`F`)
1. Chỉ còn duy nhất nút **Toàn màn hình** (`Maximize2`/`Minimize2`, phím tắt `F`), đồng bộ sự kiện `fullscreenchange` (có chế độ fallback phủ kín viewport trên iPadOS).
2. Khi kích hoạt: tự động bật `focusMode = true`, ẩn ngay cả 2 thanh công cụ trên/đáy (`chromePeek = false`), đóng mọi ngăn kéo phụ, `blur()` nút vừa bấm và bật cờ `focusRequireLeaveEdgeRef`.
3. CSS gỡ bỏ `:hover` / `:focus-within` và đặt `pointer-events: none` trên thanh công cụ đang ẩn → đảm bảo vào thẳng chế độ tập trung 100% ngay lập tức dù con trỏ chuột vẫn ở vị trí vừa bấm nút.
4. Khi chuột đã di vào vùng sách, rê sát mép trên/dưới `≤ 10px` (chừa vùng góc phải `76px` cho nút thoát) sẽ hé hiện thanh công cụ tạm thời.
5. **Nút thoát `X` ngoài lề (`.lbr-focus-exit-btn`):** Nút tròn `38×38px` (PC) / `44×44px` (iPad) đặt cố định tại `top: 14px; right: 16px` thẳng trục dọc với nút lật trang phải, nằm hoàn toàn ngoài khung sách nên không che trang đọc.

### 6.3. Con lăn chuột Zoom trực tiếp, HiDPI & Lazy LRU Bitmap Cache
- **Zoom mượt `75%–200%`:** Lăn chuột trực tiếp trên trang sách để phóng to/thu nhỏ kèm huy hiệu HUD thoáng qua `.lbr-zoom-hud` (tự ẩn sau `1.1s`), nhấn đúp chuột chuyển nhanh `100% ↔ 150%`, giữ chuột kéo di chuyển (Grab-to-Pan) khi zoom `> 100%`.
- **HiDPI & Giới hạn RAM:** Debounce `180ms` vẽ lại trang PDF sắc nét tối đa `2200px` khi phóng to; bộ đệm **Lazy LRU Bitmap Cache** chỉ render trước `±4` trang quanh trang hiện tại và giới hạn tối đa **`18` trang** trong bộ nhớ để đọc sách hàng trăm trang không tràn RAM trên iPad.

### 6.4. Cô lập 3 chủ đề đọc & 4 công cụ trong sách (100% Offline)
- **Cô lập chủ đề (`day` / `sepia` / `night`):** `0` lớp Tailwind `dark:` rò rỉ trong phòng đọc; mọi màu sắc điều khiển qua biến `--lbr-*`; nút Tải PDF nhận `surfaceTheme={theme === 'night' ? 'dark' : 'light'}` trên `CompactDownloadButton`.
- **Thanh Scrubber đáy:** Rãnh nền + đường màu xanh lục chạy liền mạch đến tâm nút tròn, xem trước ảnh thu nhỏ trang thực (`ScrubberThumbPreview`), bấm/kéo kích hoạt lật 3D mượt (`pf.flip(targetIdx, 'bottom')` + `finishAnimation()`) và hiển thị **ghim vàng đánh dấu kẹp trang**.
- **4 ngăn kéo offline (`pdfjs-dist`):**
  1. **Mục lục sách:** Bóc `pdfDoc.getOutline()` đa cấp kèm số trang.
  2. **Lưới trang Thumbnail:** Render lười bằng `IntersectionObserver`, tự cuộn tới trang hiện tại.
  3. **Tìm kiếm trong sách (`Ctrl+F`):** Quét & cache văn bản bất đồng bộ, tìm tiếng Việt có dấu & không dấu, tô sáng đoạn trích.
  4. **Kẹp trang & Ghi chú (`B`):** Lưu lên `LIBRARY_BOOKMARK`, chọn trang trái/phải, sửa/xóa ghi chú tức thì.

---

## 7. Cơ chế Vi Thành Phần `HeartBurstButton` (Lucian UX/UI Prompt #022) [Chạy]

- **Nguồn & Bản quyền:** Chuyển hóa từ Lucian UX/UI Prompt #022 (giữ nguyên ghi chú **MIT License** đầu tệp `HeartBurstButton.tsx` và `HeartBurstButton.css`).
- **Đóng gói & Chủ đề:** Toàn bộ quy tắc CSS cô lập nghiêm ngặt trong `.u022` (không chạm CSS toàn cục). Loại bỏ hoàn toàn màu tím AI (`#6A57F2`/`#8B6CFF`), ánh xạ sang hệ màu Quân đội QK7 (Light/Dark + cô lập `day/sepia/night`).
- **Động học:** Tim thu mình → đổ đỏ gradient → bật nảy (`u022-beat` `.7s`), vòng nổ mở rộng (`u022-ring` `.6s`), 14 hạt bung 7 góc (`u022-d1`/`u022-d2` `.7s`), số đếm cuộn 2 khe (`u022-cur`/`u022-nxt` `.5s spring`, giữ `initialCountRef` chống React ghi đè DOM trước khi cuộn).
- **Trợ năng & 4 biến thể:** Hỗ trợ đầy đủ bàn phím (`Tab`/`Enter`/`Space`), `aria-pressed`, `prefers-reduced-motion`, triển khai đồng nhất ở cả 4 vị trí: `inline` (Kệ sách — đã bỏ `overflow-hidden` trên vỏ thẻ để vòng hạt bung tròn 360°), `pill` (Cửa sổ chi tiết), `reader` (Phòng đọc 3D), `icon` (Dạng bảng).

---

## 8. Tích hợp Tổng Quan Thư Viện Số trên Bảng Quản Trị (`AdminDashboardPage`) [Chạy]

- **Khung 3 — Tổng Quan Thư Viện Số** (Tab `overview` tại `frontend/src/pages/AdminDashboardPage.tsx`):
  - Hàm `loadLibraryStats()` chạy song song `libraryService.stats()` và `libraryService.list({ sort: 'most_viewed', page: 1, page_size: 7 })`, đồng bộ hoàn toàn với nút **Làm mới**.
  - Hiển thị 4 thẻ `StatCard`: *Tổng tài liệu thư viện*, *Tổng lượt mở đọc*, *Dung lượng kho sách*, *Chuẩn hóa biên mục*.
  - Hiển thị 2 biểu đồ `DistributionChart` cân đối chiều cao:
    - Trái: **Phân Bố Sách Theo Thể Loại Thư Viện** (`emerald`).
    - Phải: **Top Cuốn Sách Được Đọc Nhiều Nhất** (`amber`, tối đa 7 cuốn có lượt đọc, cắt gọn tên dài kèm tooltip — thay cho biểu đồ theo năm xuất bản quá dài trước đây).
- **Đồng bộ nhận diện 3 khung Tổng Quan Hệ Thống:**
  - *Tổng Quan Văn Bản Số*: Icon + nhãn **Xanh Lục Quân (`emerald`)**.
  - *Tổng Quan Bài Giảng Số*: Icon + nhãn **Xanh Dương (`blue`)**.
  - *Tổng Quan Thư Viện Số*: Icon + nhãn **Vàng Kim / Hổ Phách (`amber`)**.
  - Trạng thái thu gọn của cả 3 khung thống nhất sử dụng nút **`Bấm để xem chi tiết`** màu xanh lá (`text-emerald-600 dark:text-emerald-400`).

---

## 9. Triển khai Migration & Kiểm định [Chạy] [DB]

### 9.1. Thứ tự triển khai trên máy chủ mới / nâng cấp
1. **CSDL (Idempotent — an toàn chạy lại nhiều lần):**
   ```bash
   node backend/migrations/create_library_module.cjs
   node backend/migrations/add_library_engagement.cjs
   ```
2. **Đóng gói Frontend & Nén tĩnh:**
   ```bash
   npm --prefix frontend run build
   ```
   *(Tự chạy `tsc`, `vite build` và `node ../backend/precompress-public.js`.)*
3. **Khởi động lại Backend (`:8000`):** Khi khởi động, worker `library-media.js` tự đếm trang và dựng ảnh bìa cho các sách cũ chưa có bìa nếu cần.

### 9.2. Danh mục kiểm chứng đã thông qua
- [x] `node -c backend/src/library-routes.js` & `backend/src/library-media.js` + `npm --prefix backend test` — **PASS**.
- [x] Migration `create_library_module.cjs` & `add_library_engagement.cjs` chạy thực tế trên `127.0.0.1:1433/QK7_ThuVienSo` (`6/6` bảng thư viện, `has_view_count = 1`, chạy lại lần 2 idempotent) — **PASS**.
- [x] `tsc --noEmit` & `npm --prefix frontend run build` (`5,488 modules`, `precompress 59 file: 6.5 MB → 2.0 MB`) — **PASS (0 lỗi)**.
- [x] Audit Air-Gapped & Thiết kế QK7: `0` URL ngoài, `0` `JetBrains Mono`, `0` màu tím AI, `0` lớp `dark:` rò rỉ trong phòng đọc — **AUDIT CLEAN**.
