# Mẫu Tương tác Nghiệp vụ & Quy chế `uiverse-galaxy` (`COMPONENTS_AND_PATTERNS.md`)

Tài liệu hướng dẫn cách lắp ráp màn hình nghiệp vụ nhất quán trên QK7 DataHub và quy trình chuyển hóa vi thành phần từ nhân sự `uiverse-galaxy`.

---

## 1. Bảng Dữ liệu Mật độ Cao & Lọc Đa Tiêu chí

Áp dụng cho: `DocumentDeskPage`, `UsersPage`, `SessionsPage`, `TrashPage`, `ApprovalQueuePage`, nhật ký kiểm toán SOC.

- **Thanh công cụ (Toolbar):**
  - Ô tìm kiếm tiếng Việt không dấu (hỗ trợ lọc nhanh), đứng bên trái; các bộ lọc chọn (`Cấp độ mật`, `Đơn vị`, `Trạng thái`) xếp liền kề với khoảng cách `8px`–`12px`; nút hành động chính (`Thêm mới`, `Xuất Excel`) đặt bên phải.
  - Trên iPad Portrait (`834×1178`), toolbar tự động ngắt thành 2 hàng gọn, giữ chiều cao điều khiển `≥44px`.
- **Bảng (`DataTable.tsx` + AntD `Table`):**
  - Không dùng viền kẻ dọc chằng chịt; chỉ dùng đường phân cách hàng ngang mảnh (`#f1f5f9` Light / `#1e293b` Dark) và hover hàng nhẹ (`rgba(22,101,52,0.06)` Light / `rgba(16,185,129,0.12)` Dark).
  - Các cột **Mã hiệu, IP, Thời gian, Dung lượng, Số lượng** dùng `Be Vietnam Pro` kết hợp `tabular-nums` và căn lề nhất quán (cột số căn phải hoặc giữa theo chuẩn cột; cột văn bản căn trái), không dùng font monospace lập trình.
  - Dữ liệu `User-Agent` tại `SessionsPage` được phân tích gọn thành `HĐH • Trình duyệt` kèm icon thiết bị, không đổ nguyên chuỗi thô làm xô cột.
- **Phân trang cố định toàn hệ thống (Lucian UX/UI Prompt #449 + #043):**
  - Toàn bộ bảng, lưới thẻ, kệ sách và danh sách có phân trang trên mọi trang/modal/drawer **BẮT BUỘC** dùng duy nhất [`PaginationBar.tsx`](../../frontend/src/components/common/PaginationBar.tsx) (cửa sổ trượt tối đa 7 khe `1 2 3 4 5 ... N`, cuộn chữ số `#449`, viên thuốc trượt kéo giãn `#043`, neo vị trí cuộn chống nhảy trang) kết hợp [`PageTransitionStage.tsx`](../../frontend/src/components/common/PageTransitionStage.tsx) (`usePageTransition`) cho hiệu ứng sóng chuyển trang.
  - Khi dùng Ant Design `<Table>`, bắt buộc đặt `pagination={false}` và gắn `PaginationBar` ở chân bảng. **Nghiêm cấm** tự tạo nút `Trước / Sau` thủ công hay dùng `<Pagination>` mặc định của Ant Design.

---

## 2. Luồng UX Bảo mật 3 Tầng & Sinh trắc học 2FA (Cấp 3–5)

Mọi giao diện chạm tài liệu mật phải thể hiện rõ trạng thái bảo mật cho người vận hành:

1. **Phân biệt trực quan Cấp 1–2 và Cấp 3–5:**
   - Văn bản Cấp 3 (Mật), Cấp 4 (Tối Mật), Cấp 5 (Tuyệt Mật) hiển thị rõ huy hiệu độ mật chuẩn màu tại [`DESIGN.md`](./DESIGN.md#22-bảng-mã-hóa-màu-bắt-buộc-cho-5-cấp-độ-mật) kèm biểu tượng khóa/vân tay trên nút mở tài liệu.
2. **Hộp thoại Quét Vân tay ZKTeco ZK9500 (`TouchIDFingerprint.tsx`):**
   - **Bắt buộc render bằng React Portal vào `document.body`** để thoát khỏi mọi container có `overflow: hidden` hoặc `transform` (tránh lỗi kẹt Stacking Context của Framer Motion).
   - Hiển thị rõ 4 trạng thái vận hành: *Chờ đặt ngón tay (đếm ngược 15 giây)* → *Đang đối sánh 1:1* → *Thành công (cấp `X-Fingerprint-Token` hiệu lực 5 phút)* → *Thất bại / Mất kết nối Agent `:9001` (nút thử lại rõ ràng)*.
   - Nếu có cấu hình xác minh PIN 6 chữ số, tái sử dụng [`VerificationCodeInput.tsx`](../../frontend/src/components/common/VerificationCodeInput.tsx) (hỗ trợ dán chuỗi 6 số, báo lỗi rõ ràng).
3. **Xem Tài liệu PDF & Chống Rò rỉ:**
   - Luồng xem/tải luôn đi qua `/api/files/:fileId/view`, tuyệt đối không lộ đường dẫn `uploads/`.
   - Phủ lớp [`DynamicWatermark.tsx`](../../frontend/src/components/common/DynamicWatermark.tsx) nghiêng `45°`, chữ thẳng đứng (`font-style: normal`, không in nghiêng), hiển thị Họ tên, Tên đăng nhập, IP và Timestamp.
   - Khi Gateway trả `403 TIME_DRIFT_EXCEEDED`, hiển thị ngay [`SecurityScreenShield.tsx`](../../frontend/src/components/common/SecurityScreenShield.tsx) khóa thao tác và hướng dẫn đồng bộ giờ hệ thống.

---

## 3. Form Nhập liệu & Hành động Phá hủy

- **Form hành chính công vụ:**
  - Ưu tiên **nhãn tĩnh phía trên ô nhập** (`label` rõ ràng, có dấu `*` đỏ cho trường bắt buộc) đối với form nhiều trường (tạo văn bản, sửa thông tin quân nhân, cấu hình giảng đường) để mắt quét nhanh theo trục dọc.
  - Thông báo lỗi validation hiển thị ngay dưới trường bị lỗi bằng màu Đỏ Quân Kỳ (`#b91c1c` / `#f87171`) kèm câu hướng dẫn sửa ngắn gọn.
- **Sắp xếp thứ tự danh mục / quyền:**
  - Dùng kéo-thả trực quan với tay cầm `GripVertical` (như tab Cấu hình Quyền tại `AdminDashboardPage`), không bắt nhập số thứ tự thủ công.
- **Nền mờ phía sau Modal / Drawer ("layout sau") thống nhất Light / Dark Mode:**
  - Mọi Modal, Drawer, ConfirmDialog hoặc Overlay (`fixed inset-0`) bắt buộc dùng lớp phủ sáng mờ dịu ở Light Mode và tối mờ ở Dark Mode: `bg-white/80 dark:bg-slate-950/75 backdrop-blur-md transition-colors duration-200`.
  - Lớp phủ của Ant Design (`.ant-modal-mask`, `.ant-drawer-mask`) và ngăn kéo AI (`.ai-drawer-backdrop`) đồng bộ chuẩn `rgba(255, 255, 255, 0.8)` (Light) / `rgba(2, 6, 23, 0.75)` (Dark) trong `frontend/src/index.css`. Không dùng `bg-black/*` hay `bg-slate-950/*` đơn lẻ.
- **Avatar người dùng & Chatbox:**
  - Avatar hiển thị chữ viết tắt hoặc icon trên nền màu (Header, bảng quản trị, modal kiểm duyệt, Trợ lý AI Chatbox) bắt buộc dùng `qk7-avatar-white !text-white` để chữ luôn trắng rõ ràng ở cả Light Mode lẫn Dark Mode.
- **Hành động Phá hủy (Xóa vĩnh viễn / Ngắt phiên / Hạ quyền):**
  - Sử dụng [`ConfirmDialog.tsx`](../../frontend/src/components/common/ConfirmDialog.tsx) tông màu Đỏ Quân Kỳ, ghi rõ đối tượng bị tác động (ví dụ: mã văn bản, số phiên) và yêu cầu xác nhận 2 bước với thao tác không thể hoàn tác.

---

## 4. Trạng thái Hệ thống: Loading, Empty, Error & Toast

- **Loading:**
  - Với bảng/thẻ danh sách đang tải dữ liệu lần đầu, ưu tiên khung xương (Skeleton) giữ đúng kích thước bố cục để tránh giật màn hình; dùng `CompactDownloadButton.tsx` cho tiến trình tải tệp PDF.
- **Empty State:**
  - Dùng [`TacticalEmptyState.tsx`](../../frontend/src/components/common/TacticalEmptyState.tsx): giải thích lý do trống (ví dụ: *"Không tìm thấy văn bản khớp bộ lọc hiện tại"*) kèm nút hành động tiếp theo (*"Xóa bộ lọc"* hoặc *"Tải văn bản mới"*).
- **Thông báo (Toast):**
  - Gọi qua `ToastProvider` (`Toast.tsx`, góc dưới phải). Đã tích hợp **debounce/throttle 2 giây** cho lỗi `403 Forbidden` để tránh chồng chéo thông báo khi nhiều API nền cùng bị từ chối.

---

## 5. Văn phong Giao diện Tiếng Việt (UX Copywriting)

Áp dụng chuẩn từ `humanizer` và thuật ngữ hành chính-quân sự thống nhất của Nhà trường:

- **Thuật ngữ chuẩn:** *"Trung tâm dữ liệu số"*, *"Đơn vị của tôi"*, *"Văn bản số"*, *"Bài giảng số"*, *"Thư viện số"*, *"Tủ sách cá nhân"*, *"Giảng đường"*, *"Cấp bậc"*, *"Độ mật"*, *"Phiên trực tuyến"*, *"Nhật ký kiểm toán SOC"*.
- **Nhãn nút bấm:** Dùng động từ cụ thể theo kết quả hành động (`"Lưu thay đổi"`, `"Tải PDF"`, `"Khôi phục văn bản"`, `"Ngắt phiên"`, `"Quét vân tay"`), tránh từ mơ hồ như `"Xác nhận"` hay `"Gửi"` lặp lại ở mọi nơi.
- **Thông báo lỗi thân thiện nhưng chính xác:** Nêu rõ *chuyện gì xảy ra* + *người dùng cần làm gì* (ví dụ: *"Không kết nối được máy quét vân tay (:9001). Kiểm tra cáp USB và khởi động lại Fingerprint Agent."*).

---

## 6. Quy chế Khai thác Nhân sự `uiverse-galaxy` (Offline Library)

Nhân sự `uiverse-galaxy` quản lý **3,802 thành phần UI thủ công** tại `.agents/skills/uiverse-galaxy/library/` (MIT License, chạy 100% offline).

### 6.1. Quy trình 4 bước trước khi đưa vào `frontend/src/`

1. **Tra cứu bằng CLI cục bộ:**
   ```bash
   node .agents/skills/uiverse-galaxy/scripts/search-galaxy.mjs --category Toggle-switches --style css --limit 10
   node .agents/skills/uiverse-galaxy/scripts/search-galaxy.mjs --show Toggle-switches/<file>.html
   ```
2. **Giữ cái tốt, bỏ cái rườm rà:**
   - **Giữ lại:** Cấu trúc HTML tối giản, cơ chế chuyển trạng thái CSS mượt (`transform`, `opacity`, `:checked + span`), tỷ lệ hình học cân đối.
   - **Loại bỏ hoàn toàn:** Màu neon cố định (`#00ffff`, `#ff00ff`, `#722ED1`), bóng phát sáng lớn, hoạt ảnh quay vô tận làm phân tâm khi đọc bảng, mọi URL ngoài (`https://...`), reset CSS toàn cục (`* { margin: 0 }`) có thể làm vỡ Ant Design.
3. **Chuẩn hóa sang QK7 Tokens & 7 Trạng thái:**
   - Thay toàn bộ màu cứng bằng cặp biến/class hỗ trợ cả Light Mode (`#166534`, `#ffffff`, `#0f172a`, `#e2e8f0`) và Dark Mode (`#10b981`, `#111827`, `#f1f5f9`, `rgba(255,255,255,0.08)`).
   - Bổ sung `:focus-visible`, `:disabled`, `@media (prefers-reduced-motion: reduce)` và đảm bảo vùng chạm `≥44×44px` khi `deviceMode === 'ipad'`.
4. **Đóng gói sạch sẽ & Ghi nhận MIT:**
   - Đưa vào `frontend/src/components/common/` (nếu tái sử dụng toàn hệ thống) hoặc giữ cục bộ trong module tính năng tương ứng. Không tự tạo thư mục mới ngoài cấu trúc chuẩn tại `ANTIGRAVITY_MASTER_BRAIN.md`.
   - Thêm dòng chú thích bản quyền MIT:
     `/* Adapted from Uiverse.io Galaxy: <Danh-muc>/<ten-file>.html (MIT License) */`

---

## 7. Mẫu Tương tác Đặc thù Phân hệ Thư viện số, Phòng đọc 3D & Tổng Quan Hệ Thống

### 7.1. Cô lập Chủ đề Phòng đọc Sách (`day / sepia / night`)
- Phòng đọc sách [`LibraryBookReader.tsx`](../../frontend/src/components/library/LibraryBookReader.tsx) sử dụng chế độ **Read Mode** cô lập hoàn toàn khỏi Light/Dark Mode bên ngoài thông qua thuộc tính `data-reader-theme="day|sepia|night"` và bộ biến ngữ nghĩa `--lbr-*` trong [`LibraryBookReader.css`](../../frontend/src/components/library/LibraryBookReader.css).
- **Quy tắc bắt buộc:** Tuyệt đối **không dùng lớp Tailwind `dark:`** bên trong cây DOM của phòng đọc. Các component dùng chung nhúng vào thanh công cụ phòng đọc (như [`CompactDownloadButton.tsx`](../../frontend/src/components/common/CompactDownloadButton.tsx)) phải nhận prop tường minh `surfaceTheme?: 'auto' | 'light' | 'dark'` để bám theo nền phòng đọc.
- **Chế độ Toàn màn hình & Tập trung hợp nhất (`F`):** Chỉ hiển thị 1 nút Toàn màn hình duy nhất, kích hoạt ẩn ngay 2 thanh công cụ trên/đáy (`pointer-events: none` lúc ẩn, không giữ kẹt qua `:hover`/`:focus-within`) và cung cấp nút thoát tròn `X` đặt tại khoảng lề ngoài góc trên phải (`top: 14px; right: 16px`), không che trang sách.

### 7.2. Vi thành phần Yêu thích `HeartBurstButton` (Lucian UX/UI Prompt #022 — MIT)
- Đóng gói tại [`HeartBurstButton.tsx`](../../frontend/src/components/common/HeartBurstButton.tsx) và [`HeartBurstButton.css`](../../frontend/src/components/common/HeartBurstButton.css), phạm vi CSS khép kín hoàn toàn trong `.u022` (không sửa CSS toàn cục).
- Giữ nguyên giấy phép MIT, động học gốc (tim thu mình → đổ đỏ → bật nảy `.7s`, vòng bung `.6s`, 14 hạt bung 7 góc `.7s`, số đếm 2 khe cuộn `.5s spring`) và ánh xạ màu sang hệ Quân đội QK7 (loại bỏ hoàn toàn màu tím AI `#6A57F2`).
- Cung cấp 4 biến thể dùng thống nhất: `inline` (thẻ sách trên kệ — vỏ thẻ không dùng `overflow-hidden` để hạt bung tròn 360°), `pill` (cửa sổ chi tiết sách), `reader` (thanh công cụ phòng đọc, tôn trọng `day/sepia/night`) và `icon` (dạng bảng). Hỗ trợ bàn phím và `prefers-reduced-motion`.

### 7.3. Điều hướng Ngang Không Thanh Cuộn (`useHorizontalPager`)
- Đối với dải thẻ ngang (*Tiếp tục đọc*) và dải chip lọc (*Thể loại*): ẩn thanh cuộn ngang đáy (vẫn cho phép vuốt cảm ứng trên iPad) và cung cấp cặp nút tròn **`‹` / `›`** tự ẩn khi không tràn.
- **Nhóm lọc chính ghim cố định:** Các chip trọng yếu (`Tất cả`, `♥ Yêu thích`) phải ghim cố định (`shrink-0`) bên trái trước vạch ngăn dọc (`h-5 w-px`); dải thể loại phía sau phân trang gọn **5 nút/trang trên Desktop** (`3` trên Tablet, `2` trên Mobile) chuyển bằng nút `‹` / `›` để không bao giờ bị che khuất hoặc cắt nửa chữ ở 2 mép.

### 7.4. Chuẩn Màu Nhận Diện 3 Khung Tổng Quan Hệ Thống Quản Trị (`AdminDashboardPage`)
- Phân biệt trực quan 3 phân hệ chính tại tab `overview` bằng cặp màu đồng nhất cho Icon + Nhãn pill:
  - **Tổng Quan Văn Bản Số:** Xanh Lục Quân (`emerald`).
  - **Tổng Quan Bài Giảng Số:** Xanh Dương Học Viện (`blue`).
  - **Tổng Quan Thư Viện Số:** Vàng Kim / Hổ Phách (`amber`).
- Trạng thái thu gọn của cả 3 khung thống nhất dùng nút mở rộng **`Bấm để xem chi tiết`** màu xanh lá (`text-emerald-600 dark:text-emerald-400`).

### 7.5. Trang Đăng nhập: Một Khung, Hai Cổng
- [`DualGatewayPortal.tsx`](../../frontend/src/components/auth/DualGatewayPortal.tsx) giữ khung, logo và hai biểu mẫu. Dưới logo là thanh viên thuốc [`PortalPillTabs.tsx`](../../frontend/src/components/auth/PortalPillTabs.tsx) (Lucian UX/UI #039, MIT): *Trung Tâm Dữ Liệu Số* bên trái, mặc định; *Hệ Thống Quản Lý Đào Tạo* bên phải. Phím mũi tên trái/phải chuyển được.
- Hai biểu mẫu trượt như hai trang liền nhau, cách nhau đúng một bề rộng khung nên không đè lên nhau. Bấm dồn thì đi tiếp từ chỗ đang đứng. Bật "giảm chuyển động" thì đổi ngay, không trượt.
- Hai biểu mẫu luôn nằm sẵn trong trang nên chữ đã gõ được giữ khi chuyển cổng.
- **Bài học về phần tử thừa:** ẩn một khối bằng `visibility: hidden` chưa đủ khi bên trong có nút dùng `transition-all`, vì nút giữ hình thêm đúng thời gian chuyển của nó. Phải kèm `opacity: 0` ở khối ngoài.

### 7.6. Nút Gạt `SpringSwitch` & Cài đặt Nền Đăng nhập
- [`SpringSwitch.tsx`](../../frontend/src/components/common/SpringSwitch.tsx) (Lucian UX/UI #433, MIT) là nút gạt bật/tắt dùng chung: núm giãn khi nhấn giữ rồi trượt sang, bấm được cả hàng, dùng được `Tab` và `Space`.
- [`LoginSettings.tsx`](../../frontend/src/components/auth/LoginSettings.tsx): nút bánh răng cạnh nút Máy tính/iPad, mở khung hai nút gạt *Video chạy nền đăng nhập* và *Trống đồng xoay*. Cả hai luôn bật khi mở trang, **không lưu** lựa chọn.
- Tắt video thì GIF mờ dần về ảnh tĩnh `videos/tech-matrix-bg-poster.webp` rồi được gỡ khỏi trang. Tắt trống đồng thì dừng tại góc đang xoay.

### 7.7. Báo Thao tác Sai bằng Rung (`useShake`)
- Hook [`useShake.ts`](../../frontend/src/hooks/useShake.ts) rung ngang phần tử 450ms; bật "giảm chuyển động" thì nhấp nháy tại chỗ.
- Đang dùng cho hình vân tay khi quét không khớp, luôn đi kèm chữ *"Vân tay không khớp"*. Không dùng rung làm dấu hiệu duy nhất.
