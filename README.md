# TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB — Cổng Quản Lý Dữ Liệu Tập Trung Quân Khu 7

Hệ thống quản lý, lưu trữ số hóa, phân quyền khai thác tài liệu quân sự bảo mật đa cấp độ, tích hợp Trợ lý Trí Tuệ Nhân Tạo (AI RAG) và Xác Thực Sinh Trắc Học Vân Tay (ZKTeco ZK9500) của Trường Quân sự Quân khu 7.

---

## 🏛️ HỆ SINH THÁI 4 TRỤ CỘT CỐT LÕI (QK7 DIGITAL ECOSYSTEM)

Nền tảng QK7 DataHub được quy hoạch theo mô hình hệ sinh thái số hóa quân sự toàn diện gồm 4 phân hệ chuyên biệt:

```mermaid
graph TD
    Hub["TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB<br/>Nền tảng Quản trị & Khai thác Số hóa Tập trung"]
    
    Sub1["1. DỮ LIỆU SỐ<br/>(ĐÃ HOÀN THIỆN & ĐANG VẬN HÀNH)<br/>• Quản trị văn bản số, lưu trữ PDF an toàn<br/>• Kiểm soát 5 cấp độ mật quân sự<br/>• Trợ lý AI RAG & Sinh trắc học ZK9500 2FA<br/>• Giám sát kiểm toán an ninh SOC 24/7"]
    
    Sub2["2. BÀI GIẢNG SỐ<br/>(ĐÃ HOÀN THIỆN & ĐANG VẬN HÀNH)<br/>• Quản lý bài giảng số & gói SCORM/HTML5<br/>• Giải nén an toàn chống ZipSlip & ZipBomb<br/>• Phòng học trực tiếp LiveSessionRoom<br/>• Giám sát giảng dạy LiveMonitor thời gian thực"]
    
    Sub3["3. THƯ VIỆN SỐ<br/>(ĐÃ HOÀN THIỆN & ĐANG VẬN HÀNH)<br/>• Kho giáo trình, sách, tạp chí, NCKH công khai (Cấp 1)<br/>• Phòng đọc lật trang 3D, chế độ tập trung & zoom chuột<br/>• Tủ sách cá nhân, lượt đọc, yêu thích & kẹp trang<br/>• KPI Thư viện số trực tiếp trên Tổng quan quản trị"]
    
    Sub4["4. HỌC LIỆU SỐ<br/>(SẮP PHÁT TRIỂN TRONG TƯƠNG LAI)<br/>• Kho mô hình 3D vũ khí, trang bị kỹ thuật<br/>• Học liệu thực tế ảo/tăng cường (AR/VR)<br/>• Mô phỏng chiến thuật & sa bàn tác chiến số<br/>• Cẩm nang học liệu tương tác đa phương tiện"]

    Hub --> Sub1
    Hub --> Sub2
    Hub --> Sub3
    Hub --> Sub4
```

1. **Dữ liệu số (Đã hoàn thiện & Đang vận hành chính thức):**
   * Quản lý, lưu trữ số hóa công văn, chỉ thị, nghị quyết, kế hoạch quân sự.
   * Kiểm soát độ mật 5 cấp nghiêm ngặt (Cấp 1 - Công khai đến Cấp 5 - Tuyệt mật) với cơ chế bảo vệ 3 tầng (UI $\rightarrow$ Gateway $\rightarrow$ Database).
   * Tích hợp máy quét vân tay quang học ZKTeco ZK9500 2FA bắt buộc cho tài liệu Cấp 3, Cấp 4, Cấp 5 và tài khoản Quản trị viên.
   * Trợ lý AI Boxchat Agentic RAG trả lời câu hỏi kèm trích dẫn số trang chính xác và Smart SQL Fallback.
   * Trung tâm giám sát nhật ký kiểm toán an ninh SOC thời gian thực và xuất báo cáo chuẩn Excel Quân đội.

2. **Bài giảng số (Đã hoàn thiện & Đang vận hành chính thức):**
   * Kho quản lý bài giảng điện tử tương tác dành cho giảng viên và cán bộ Trường Quân sự Quân khu 7.
   * Hỗ trợ tải lên và xử lý chuyên sâu các gói học liệu chuẩn quốc tế: SCORM 1.2, SCORM 2004 và HTML5 ActivePresenter.
   * Cơ chế bảo vệ giải nén an toàn chống lỗ hổng nghiêm trọng: **Zip Slip (CWE-22)** và **Zip Bomb (CWE-409)** với giới hạn dung lượng tự động ngắt và lọc file thực thi độc hại.
   * Phòng học trực tiếp (**`LiveSessionRoom`**) nhúng iframe an toàn (CSP nosniff, dynamic base href) tích hợp công cụ trắc nghiệm và điểm danh.
   * Bảng giám sát chỉ huy thời gian thực (**`LiveMonitorPanel`**) theo dõi tiến độ %, slide hiện tại, sĩ số và cảnh báo treo lớp học.
   * Luồng phê duyệt bài giảng điện tử đa cấp (Chỉ huy Khoa / Ban Giám hiệu duyệt kèm lý do từ chối).
   * Tài liệu kỹ thuật đầy đủ: **[BAI_GIANG_SO.md](./docs/architecture/BAI_GIANG_SO.md)**.

3. **Thư viện số (Đã hoàn thiện & Đang vận hành chính thức):**
   * Kho lưu trữ công khai (Cấp 1) dành cho giáo trình quân sự, sách chuyên khảo, tài liệu lịch sử truyền thống, tạp chí, nghiên cứu khoa học và sáng kiến cải tiến; tự động chặn tệp trùng mã băm SHA-256 với tài liệu mật từ Cấp 2 trở lên (`409 CLASSIFIED_DUPLICATE`).
   * **Sảnh kệ sách chuẩn 5×6 (30 cuốn/trang):** Tự động dán tem **`MỚI`** trong vòng 7 ngày kể từ khi đăng, sắp xếp 4 chiều chuẩn tiếng Việt (`COLLATE Vietnamese_100_CI_AS`), điều hướng ngang bằng nút **`‹` / `›`** (dải *Tiếp tục đọc* 3 cuốn/khung, ghim cố định chip **`Tất cả`** & **`♥ Yêu thích`**), ảnh bìa tự động `540×765px` kèm **Bìa cứng Quân sự QK7** dự phòng và thống kê phân bổ luôn mở sẵn dưới dải KPI.
   * **Phòng đọc sách 3D & Tập trung (`LibraryBookReader`):** Lật cong 3D 2 trang (`page-flip@2.0.7`, 100% offline), chế độ 1 trang đơn lá giấy trượt mượt, chế độ cuộn dọc dự phòng, nút hợp nhất **Toàn màn hình + Tập trung (`F`)** kèm nút thoát `X` ngoài lề, con lăn chuột phóng to/thu nhỏ `75%–200%` với Lazy LRU Bitmap Cache (`≤ 18` trang), cô lập 3 chủ đề `Sáng / Sepia / Tối`, đủ 4 công cụ offline (*Mục lục*, *Lưới trang*, *Tìm kiếm tiếng Việt*, *Kẹp trang & ghi chú*) và giữ nguyên lớp Watermark + Anti-Screenshot.
   * **Tủ sách cá nhân (`/library/reading`) & Tương tác độc giả:** Theo dõi tiến độ đọc, lượt đọc (chống cộng dồn 30 phút), yêu thích với vi thành phần `HeartBurstButton` (#022 MIT), kẹp trang có ghi chú (`LIBRARY_READING`, `LIBRARY_FAVORITE`, `LIBRARY_BOOKMARK`) và tích hợp **Khung 3: Tổng Quan Thư Viện Số** trên trang Quản trị.
   * Tài liệu kỹ thuật đầy đủ: **[THU_VIEN_SO.md](./docs/architecture/THU_VIEN_SO.md)**.

4. **Học liệu số (Sắp phát triển trong tương lai):**
   * Kho học liệu đa phương tiện: bản đồ số hóa tác chiến, sơ đồ bố phòng, mô hình 3D vũ khí trang bị.
   * Tích hợp công nghệ mô phỏng tương tác, bài tập thực hành kỹ chiến thuật trên không gian mạng nội bộ.
   * Cẩm nang học liệu tra cứu nhanh bỏ túi dành cho sĩ quan, hạ sĩ quan và chiến sĩ.

---

## 📌 Danh Mục Tài Liệu Kỹ Thuật Dự Án

* 🧠 **ANTIGRAVITY_MASTER_BRAIN.md**: **Hiến pháp tối cao của dự án — AI Agent bắt buộc phải đọc đầu tiên** *(tệp cấu hình nội bộ máy trạm, được bảo vệ qua `.gitignore`, lưu cục bộ trên máy phát triển)*.
* 👉 **[SYSTEM_ARCHITECTURE.md](./docs/architecture/SYSTEM_ARCHITECTURE.md)**: Kiến trúc toàn diện 5 tầng, ERD, luồng dữ liệu, phân quyền bảo mật 3 lớp.
* 👉 **[VAN_BAN_SO.md](./docs/architecture/VAN_BAN_SO.md)**: Tài liệu kỹ thuật chuyên sâu phân hệ Văn bản số.
* 👉 **[BAI_GIANG_SO.md](./docs/architecture/BAI_GIANG_SO.md)**: Tài liệu kỹ thuật & cơ chế tính năng phân hệ Bài giảng số (SCORM/HTML5 ActivePresenter, Cổng cách ly `:8443`, Duyệt 2 tầng, Ca giảng dạy & Sơ đồ Radar Giảng đường).
* 👉 **[THU_VIEN_SO.md](./docs/architecture/THU_VIEN_SO.md)**: Tài liệu kỹ thuật & cơ chế tính năng phân hệ Thư viện số (Phòng đọc 3D, Tủ sách cá nhân, tương tác độc giả & KPI quản trị).
* 👉 **[SETUP_SERVER.md](./docs/guides/SETUP_SERVER.md)**: Sổ tay hướng dẫn cài đặt Server, Client, ZKTeco SDK và kết nối phần cứng.
* 👉 **[SECURITY.md](./docs/security/SECURITY.md)**: Chính sách an ninh thông tin, danh mục Security Headers và **DevSecOps Pipeline (4 Chốt Chặn)**.
* 👉 **[SECURITY_AUDIT_REPORT.md](./docs/security/SECURITY_AUDIT_REPORT.md)**: Báo cáo khắc phục toàn diện kiểm toán an ninh v4.0.
* 👉 **[AGENT_WORKFLOW.md](./docs/guides/AGENT_WORKFLOW.md)**: **Quy trình làm việc bắt buộc với AI Agent (3 bước: Khởi động $\rightarrow$ Thực hiện $\rightarrow$ Cập nhật tài liệu)**.
* 👉 **[ROUTING_CONVENTION.md](./docs/guides/ROUTING_CONVENTION.md)**: Quy chuẩn định tuyến Frontend Auto-Discovery.
* 👉 **[TROUBLESHOOTING_HISTORY.md](./docs/guides/TROUBLESHOOTING_HISTORY.md)**: **Sổ tay tổng hợp toàn bộ sự cố kỹ thuật từ trước đến nay và phương án khắc phục dứt điểm**.
* 👉 **[ENTERPRISE_RESTRUCTURING_REPORT.md](./docs/guides/ENTERPRISE_RESTRUCTURING_REPORT.md)**: Báo cáo thực thi thiết lập Bộ Não Tổng & Tái cấu trúc mã nguồn.
* 👉 **[docs/design/README.md](./docs/design/README.md)** & **[DESIGN.md](./docs/design/DESIGN.md)**: Hệ thống Tài liệu Thiết kế UX/UI Chuẩn Kỹ sư (`TOKENS.md`, `COMPONENTS_AND_PATTERNS.md`, `REVIEW_CHECKLIST.md`).
* 👉 **[docs/CHANGELOG.md](./docs/CHANGELOG.md)**: Nhật ký thay đổi và các mốc phát hành phiên bản.

---

## 🛡️ TỔNG HỢP CÁC TÍNH NĂNG BẢO MẬT & KỸ THUẬT ĐÃ TRIỂN KHAI

### 1. Dynamic Watermark (Chống chụp màn hình & rò rỉ tài liệu)
* Tự động phủ lớp watermark động lên tài liệu PDF và màn hình hiển thị: hiển thị Họ tên quân nhân, Tên đăng nhập, Địa chỉ IP máy trạm và Dấu thời gian thực (Timestamp).
* Góc nghiêng 45 độ, bố trí trải đều theo lưới ma trận chuẩn, cấm thao tác bôi đen copy hoặc xóa bỏ watermark qua DevTools.
* Đã chuẩn hóa CSS cưỡng chế kiểu chữ bình thường (`font-style: normal !important`), kích thước chữ đồng nhất, không bị in nghiêng (*italic*) làm mất mỹ quan văn bản quân sự.

### 2. Cơ chế bảo mật cứng 3 lớp khi chỉnh sửa/lệch giờ máy trạm và mở file
* **Clock Authority Engine:** Máy chủ Gateway định kỳ đồng bộ mốc thời gian chuẩn từ nguồn tham chiếu uy tín (Google / NTP Time Server), không phụ thuộc vào đồng hồ hệ thống của máy trạm Client.
* **Phát hiện gian lận lệch giờ (Drift Detection):** Tính toán độ lệch thời gian $\Delta t$ giữa máy trạm và máy chủ. Nếu quân nhân cố tình điều chỉnh lùi giờ máy trạm cục bộ để gian lận thời hạn token hoặc lách phiên đăng nhập:
  1. **Lớp 1 (Gateway Middleware):** Lập tức chặn request và từ chối truy cập với mã lỗi `403 TIME_DRIFT_EXCEEDED`.
  2. **Lớp 2 (UI Alert Guard):** Giao diện kích hoạt cảnh báo vi phạm an ninh nghiêm trọng, tạm khóa màn hình thao tác văn bản.
  3. **Lớp 3 (Audit SOC Logging):** Tự động phát sinh bản ghi `ACCESS_LOG` mức độ `CRITICAL` gửi thẳng về màn hình giám sát kíp trực an ninh SOC.
* **Phạm vi bảo vệ:** Kích hoạt chốt chặn cứng trên **toàn bộ các cấp độ tài liệu (từ Cấp 1 Công khai, Cấp 2 Nội bộ, Cấp 3 Mật, Cấp 4 Tối Mật đến Cấp 5 Tuyệt Mật)**.

### 3. Xác thực sinh trắc học vân tay 2FA Admin (ZK9500 Hardware Guard)
* Áp dụng quy chuẩn bảo mật hai lớp bắt buộc đối với tài khoản Quản trị viên tối cao (`USR-001`):
  * **Bước 1:** Xác thực tên đăng nhập và mật khẩu băm bcrypt.
  * **Bước 2:** Hệ thống cấp Vé tạm (`temp_ticket` JWT có hiệu lực 2 phút) và kích hoạt hộp thoại quét vân tay quang học ZKTeco ZK9500.
* **Giao diện Frosted Glass chuẩn mực:** Render modal bằng React Portal trực tiếp vào `document.body`, loại bỏ hoàn toàn lỗi Stacking Context trong Framer Motion, sử dụng lớp phủ kính mờ nhẹ nhàng, không làm đen kịt giao diện đăng nhập.
* **Cơ chế dự phòng an toàn (Fail-Safe Initialization):** Trong trường hợp hệ thống mới khởi tạo hoặc mẫu vân tay vừa bị reset (`active = 0`), backend tạm thời cho phép Admin đăng nhập bằng mật khẩu kèm cảnh báo an ninh `LOGIN_NO_FP_WARNING`, hướng dẫn quản trị viên vào ngay trang Quản lý người dùng để thu thập mẫu vân tay mới.

### 4. Chặn địa chỉ IP ngoài Whitelist cho Quản trị viên (Admin IP Whitelist)
* Cưỡng chế chính sách an ninh mạng: Tài khoản quyền Quản trị tối cao chỉ được phép truy cập từ các dải địa chỉ IP nội bộ đã được phê chuẩn trong Whitelist (Localhost `127.0.0.1`, IP máy chủ trạm kiểm soát).
* Mọi nỗ lực truy cập từ IP lạ ngoài danh mục lập tức bị từ chối `403 FORBIDDEN` và khóa IP nếu cố tình thử lại nhiều lần.

### 5. Chống spam thông báo Toast cảnh báo 403 (2s Throttle / Debounce)
* Tích hợp bộ đệm thời gian (Throttle 2 giây) cho các thông báo Toast lỗi phân quyền `403 Forbidden` trên giao diện người dùng.
* Tránh hiện tượng hàng loạt Toast hiển thị chồng chéo, giật lag giao diện khi nhiều request nền (background API polling) đồng thời bị từ chối truy cập.

### 6. Tối ưu hóa Admin Dashboard & Phân hệ Quản lý Quân nhân (Users)
* Giao diện quản lý quân nhân tối ưu: hiển thị phân trang chuẩn 5 người dùng / trang, nút chuyển trang mượt mà.
* Tích hợp bộ lọc đa tiêu chí: lọc theo Cấp độ bảo mật (Cấp 1 - 5), lọc trạng thái hoạt động (Active/Locked), tìm kiếm tiếng Việt không dấu (Accent-insensitive).
* Tích hợp hộp thoại chỉnh sửa thông tin quân nhân, cấp bậc quân hàm, đơn vị công tác và chức vụ rõ ràng.

### 7. Tự động ẩn Sidebar thông minh khi không có menu
* Component Sidebar tự động tính toán số lượng menu khả dụng theo quyền hạn thực tế của quân nhân đang đăng nhập.
* Nếu quân nhân đang ở các trang không có menu con hoặc không có quyền xem danh mục, Sidebar sẽ tự động ẩn mượt mà, tối ưu 100% diện tích không gian hiển thị tài liệu tác chiến.

### 8. Trang Cấu hình Quyền bảo vệ (Granular RBAC & Permission Protection)
* Bảng ma trận phân quyền nâng cao (`/permissions`): cho phép xem và thiết lập chi tiết từng quyền hạn (Xem, Tải, Thêm, Sửa, Xóa, Phê duyệt, Quét vân tay).
* Cơ chế bảo vệ đặc quyền Admin tối cao: cấm tuyệt đối hành vi vô tình tự hạ quyền hoặc gỡ quyền cốt lõi của tài khoản Quản trị viên.
* Hỗ trợ kéo-thả sắp xếp thứ tự nhóm quyền trực quan bằng Ant Design Drag-and-Drop.

### 9. Quản lý Phiên trực tuyến & Tự động thu hồi phiên (Session Management)
* Trang giám sát phiên làm việc thời gian thực (`/sessions`): theo dõi toàn bộ các phiên đăng nhập đang hoạt động trong toàn Quân khu kèm địa chỉ IP, User-Agent, thời điểm bắt đầu và thời hạn hết hạn.
* Tính năng ngắt phiên cưỡng bức 1-click (`Kill Session`) dành cho kíp trực an ninh SOC.
* Tự động thu hồi phiên làm việc (`Auto-Revoke`): Hủy ngay lập tức toàn bộ phiên hoạt động khi tài khoản bị đổi mật khẩu, bị khóa do vi phạm hoặc phát hiện đăng nhập trái phép.

### 10. Trích xuất nội dung & Kiểm tra chống trùng lặp văn bản PDF
* Tự động tính toán mã băm mật mã học **SHA-256** ngay khi quân nhân tải lên tệp văn kiện.
* Đối chiếu tức thì với kho lưu trữ CSDL SQL Server: nếu phát hiện tài liệu trùng mã băm SHA-256, hệ thống cảnh báo văn bản đã tồn tại, ngăn ngừa lãng phí dung lượng ổ đĩa và sai lệch phiên bản.
* Tự động kích hoạt luồng bóc tách nội dung PDF (`pdf_processor.py`), phân mảnh ngữ nghĩa thông minh và nạp vào cơ sở dữ liệu vector Qdrant.

### 11. Bộ công cụ cứu hộ & Khởi tạo tài khoản Quản trị mặc định
* `backend/setup-passwords.js`: Script khởi tạo tài khoản quản trị mặc định, đồng bộ mật khẩu băm bcrypt an toàn.
* `tools/admin-fingerprint-tool.js`: Công cụ chuyên dụng dòng lệnh dành cho Quản trị viên:
  * `node tools/admin-fingerprint-tool.js status`: Chẩn đoán tính toàn vẹn của tất cả mẫu vân tay trong CSDL.
  * `node tools/admin-fingerprint-tool.js reset <userId>`: Tạm hủy kích hoạt mẫu vân tay hỏng để cứu hộ đăng nhập.
  * `node tools/admin-fingerprint-tool.js delete <userId>`: Xóa triệt để mẫu vân tay cũ để tiến hành đăng ký mới.

---

### 12. Lá chắn chống chụp màn hình & Đánh chặn phím tắt tác chiến (Anti-Screenshot Security Shield)
* **Đánh chặn phím tắt toàn diện:** Bắt và triệt tiêu tức thì các tổ hợp phím chụp màn hình: `PrintScreen` (Key code 44), `Win + Shift + S` (Windows Snipping Tool), `Cmd + Shift + 3/4` (macOS/iPadOS).
* **Cơ chế Blackout DOM 0ms:** Cưỡng chế che đen/mờ toàn bộ vùng tài liệu khi phím tắt được nhấn hoặc khi cửa sổ trình duyệt mất tiêu điểm (`window.blur`), vô hiệu hóa hoàn toàn ảnh chụp của hệ điều hành.
* **Tiêu hủy bộ nhớ tạm Clipboard đa nhịp:** Tự động dọn sạch và ghi đè nội dung rỗng vào Clipboard của OS ngay lập tức và sau 200ms, 500ms, 1000ms; ngăn ngừa triệt để hành vi dán (`Ctrl + V`) lấy ảnh.
* **Cảnh báo thời gian thực về SOC:** Tự động gửi cảnh báo qua `/api/security/screenshot-alert`, ghi nhận vào `ACCESS_LOG` (action `SCREENSHOT_ATTEMPT`) kèm đầy đủ Mã tệp (`file_id`), Số hiệu, Trích yếu, Độ mật và Đơn vị ban hành.
* **Công tắc Dev Switch:** Cung cấp tùy chọn *"Dev: Cho phép chụp ảnh"* (`qk7_dev_allow_screenshot`) trong menu tài khoản giúp lập trình viên chụp màn hình khi làm việc mà không kích hoạt lá chắn an ninh.

### 13. Hàng đợi phê duyệt tích hợp đa nhiệm & Luồng chuẩn hóa thông tin văn bản
* **Tích hợp hàng đợi tập trung (`/portal?tab=approval-requests`):** Toàn bộ các yêu cầu khóa quyền tác chiến (`APPROVAL_REQUEST`) VÀ các đề xuất chỉnh sửa chuẩn hóa văn bản (`DOCUMENT_REVISION_PROPOSAL`) được hợp nhất vào chung một màn hình Hàng Đợi Phê Duyệt của Quản trị viên.
* **Bảng đối chiếu thông tin 2 cột:** Cung cấp bảng đối chiếu trực quan 2 cột so sánh trực tiếp dữ liệu hiện tại và dữ liệu mới đề xuất (Số hiệu, Trích yếu, Đơn vị & Người ký, Cấp độ mật) cùng Lý do đề xuất của cán bộ.
* **Phê duyệt 1-click & Đồng bộ tự động:** Phê duyệt / Từ chối trực tiếp tại Hàng đợi, tự động cập nhật CSDL, kho vector AI Boxchat và trừ badge đếm chờ duyệt.
* **Theo dõi tiến độ người dùng:** Phân hệ *"Yêu Cầu Chỉnh Sửa Của Tôi"* (`/portal?tab=my-approvals`) hiển thị đầy đủ tiến độ: Đang chờ duyệt, Đã phê duyệt, Bị từ chối kèm lý do từ chối cụ thể.
* **Mặc định lý do chuẩn hóa:** Modal gửi đề xuất chỉnh sửa văn bản có sẵn nội dung: `"Đề xuất chuẩn hóa thông tin văn bản"` giúp tiết kiệm thời gian thao tác.

### 14. Chuẩn hóa thứ tự danh mục đơn vị ban hành quân sự & Bộ lọc sâu phòng ban
* **Thứ tự ưu tiên danh mục chuẩn:** Cấu hình thứ tự hiển thị chuẩn xác trong bộ lọc đơn vị ban hành:
  1. Tất cả đơn vị ban hành *(mặc định)*
  2. Trường Quân sự Quân khu 7 (`TQS`)
  3. Quân khu 7 (`QK7`)
  4. Bộ Tổng Tham mưu (`BTTM`)
  5. Tổng cục Chính trị (`TCCT`)
  6. Bộ Quốc Phòng (`BQP`)
  7. Chính Phủ (`CP`)
  8. Sư đoàn 5 (`SD5`)
  *(Các đơn vị thêm sau sẽ tự động xếp ở dưới dần dần)*
* **Lọc sâu phòng ban trực thuộc TQS:** Khi chọn *"Trường Quân sự Quân khu 7"*, ô chọn phòng ban (*Ban Giám hiệu, Phòng Tham mưu - Hành chính, Phòng Chính trị, Phòng Đào tạo, Phòng Hậu cần - Kỹ thuật*) tự động hiển thị đối diện để lọc chi tiết.



### 15. Phân hệ OCR Microservice & Trích xuất PDF Siêu tốc (PaddleOCR PP-OCRv5 + VietOCR, ocr-nang-cao)
* **Giải quyết dứt điểm nút thắt cổ chai PDF Scan 5MB (121 trang):** Thay thế pipeline cũ chạy đồng bộ (gây treo Event Loop và 121 lỗi `Jbig2Error`) bằng kiến trúc bất đồng bộ chuyên biệt.
* **Tầng 1 - Module tiện ích phân loại PDF (`pdf-router.js` & `pdfWatermarkServer.js`):** Cung cấp bộ phân loại `TextBased`/`Scanned`/`Mixed` và đóng dấu watermark PDF server-side phục vụ xử lý văn bản PDF.
* **Tầng 2 - Microservice OCR độc lập (`ocr-service/`, cổng `:8002`):**
  * **Quét điền form** (người dùng đang chờ): **PaddleOCR 3.7 (PP-OCRv5 mobile)** tìm dòng chữ, **VietOCR** đọc tiếng Việt, phân tách bố cục 2 cột (Quốc hiệu / Đơn vị ban hành).
  * **Đọc toàn văn ngầm:** chuyển sang **`ocr-nang-cao/`** (cổng `:8003`, chỉ nghe nội bộ: Tesseract + PP-OCRv6 đối chiếu số + ProtonX sửa dấu). Dịch vụ này tắt hoặc lỗi thì tự dùng lại PaddleOCR + VietOCR.
  * Render ảnh trực tiếp bằng thư viện C **PyMuPDF**, không cần binary Poppler bên ngoài.
  * **MonkeyOCRv2** đã được gỡ khỏi dự án.
* **Tầng 3 - Chuẩn hóa Metadata & Fallback an toàn:**
  * Regex chuẩn hóa số hiệu có năm ban hành và ký tự OCR dung sai (ví dụ `224/2026/NĐ-CP`, `652/QĐ-TQS`).
  * Có sẵn cơ chế phòng vệ theo chiều sâu (Defense-in-depth): Nếu cổng 8002 offline, Gateway tự động fallback về Tesseract với trần giới hạn trang chặt chẽ, không bao giờ đọc tràn lan toàn bộ file.

### 16. Quy Trình Số Hóa Tài Liệu Chia Đôi Màn Hình & Xem Trước Tức Thì (Split-Pane Digitization & Local Preview)

### 17. Phân Cấp Phê Duyệt Chỉ Huy & Giám Sát Tiến Độ Phòng Ban Nhà Trường (Hierarchical Approval & School Radar)
* **Phân cấp phê duyệt thực tế (Hierarchical Approval):**
  * Cán bộ nghiệp vụ chỉ được đề xuất chỉnh sửa văn bản thuộc đơn vị công tác của mình (`Local Edit Rule`).
  * Đề xuất sửa đổi được chuyển thẳng về hàng đợi của Chỉ huy/Trưởng phòng tương ứng (`Thẩm quyền duyệt: Chỉ huy cấp Phòng`), giảm tải áp lực duyệt tập trung cho Admin tối cao.
* **Modal Kiểm Duyệt Đối Chiếu Chuẩn Hóa (Visual Diff Viewer):**
  * Loại bỏ bảng 2 cột đơn điệu, thay bằng giao diện đối chiếu thay đổi dữ liệu chuẩn quân sự (đánh dấu đỏ gạch ngang dữ liệu cũ, xanh lục cho dữ liệu mới, làm mờ các trường giữ nguyên).
  * Bộ đôi nút hành động dứt khoát: `[ ✖ Từ chối ]` (mở ô nhập lý do gửi về cán bộ) và `[ ✓ Phê duyệt & Cập nhật ]`.
* **Hệ thống Macro KPI & Bảng Radar Tiến Độ Nhà Trường:**
  * **4 Thẻ KPI Vĩ Mô:** Tổng kho dữ liệu toàn trường, Tiến độ số hóa phòng ban, Quyền khai thác của bạn (theo cấp độ mật cá nhân + cảnh báo 2FA vân tay), Tình trạng chuẩn hóa phân bổ.
  * **Bảng Tiến Độ Số Hóa Các Phòng Ban Nhà Trường:** Lọc sạch chỉ lấy 5 phòng ban trực thuộc Trường Quân sự Quân khu 7 (Ban Giám hiệu, Phòng Chính trị, Phòng Đào tạo, Phòng Tham mưu - Hành chính, Phòng Hậu cần - Kỹ thuật); tự động gộp văn bản cấp trường về Ban Giám hiệu; thiết kế 2 tầng phân cấp chuẩn Command Center chống rớt dòng; chuẩn hóa chú thích SLA (`Tối đa 3 Văn bản`, `Cần bổ sung`, `Chậm tiến độ`).

---


* **Giao diện Split-Pane Side-by-Side:** Nâng cấp toàn diện hộp thoại *"Tiếp Nhận & Lưu Trữ Văn Bản Mới"* và *"Hiệu Chỉnh Văn Bản"* từ dạng popup nhỏ giữa màn hình sang Modal toàn màn hình chia 2 khung làm việc song song độc lập:
  * **Khung trái (35% - 40%):** Biểu mẫu nhập liệu (Số hiệu, trích yếu, người ký, độ mật, đơn vị...) có thanh cuộn dọc riêng biệt (`overflow-y-auto`).
  * **Khung phải (60% - 65%):** Trình xem trước PDF toàn màn hình phục vụ đối chiếu dữ liệu văn bản theo thời gian thực.
* **Xem trước cục bộ tức thì (Real-time Local Preview 0ms):** Sử dụng `URL.createObjectURL(file)` hiển thị ngay lập tức văn bản khi người dùng kéo/thả tệp PDF mà không cần đợi nạp lên máy chủ; tự động giải phóng URL (`URL.revokeObjectURL`) khi đóng form để ngăn ngừa rò rỉ bộ nhớ.
* **Tự động đối chiếu văn bản máy chủ khi hiệu chỉnh:** Khung bên phải tự động nạp tệp PDF gốc của văn bản thông qua luồng bảo mật `/api/files/:id/view` khi mở chế độ hiệu chỉnh.
* **Công nghệ chống nhấp nháy PDF Canvas (Flicker-Free Canvas Rendering):** Áp dụng kiến trúc memoization (`React.memo`, `useMemo`) phân tách độc lập vòng đời render của biểu mẫu nhập liệu và canvas PDF; cô lập layer vẽ điểm nhấn (highlight canvas) khỏi render pipeline của PDF, đảm bảo gõ phím mượt mà và không giật nháy hình ảnh tài liệu.
* **Đồng bộ cơ chế an ninh Watermark & Công thái học:** Khung xem tài liệu luôn tự động phủ lớp Sparse Dynamic Watermark (Họ tên cán bộ, IP, Timestamp) bảo vệ dữ liệu kể cả trong quá trình nhập liệu; nút đóng được bố trí tinh tế ở góc trên bên phải khung tài liệu, tối ưu theo bản sắc quân đội.

### 17. DevSecOps Security Pipeline (4 Chốt Chặn Kiểm Tra Tự Động Trên GitHub Actions)
Hệ thống tích hợp quy trình kiểm toán tự động hóa hoàn toàn thông qua `.github/workflows/security.yml` bảo vệ nhánh `main`:
* 🔒 **Secret Scanning (Gitleaks):** Tự động rà soát toàn bộ lịch sử commit xem có ai vô tình để lộ mật khẩu, Private Key (`*.pem`), `JWT_SECRET`, `FP_ENC_KEY` hay chuỗi kết nối Database hay không. Nếu có ai lỡ quên commit file `.env`, nó sẽ báo động ngay để kịp thời thu hồi trước khi bị khai thác.
* 🛡️ **SAST Scan (Semgrep):** Quét tĩnh toàn bộ mã nguồn theo chuẩn OWASP Top 10 và CIS Benchmark để phát hiện sớm các lỗ hổng: SQL Injection, XSS, phân quyền lỏng lẻo, cấu hình sai header bảo mật.
* 📦 **Software Composition Analysis (SCA):** Quét các thư viện `npm` và `pip` xem phiên bản đang dùng có dính mã độc hay lỗ hổng bảo mật đã công bố quốc tế (CVE) hay không.
* 🏗️ **Build Verification:** Đảm bảo code trên `main` chắc chắn build được thành công (không bị lỗi TypeScript hay thiếu file), tránh tình trạng kéo code về máy chủ triển khai thì bị vỡ giao diện.


### 18. Bảng Đo Hiệu Năng Từng Bước (Quản Trị Viên)
Đăng nhập bằng tài khoản Quản trị viên (ROL-01), bấm **Đo hiệu năng** ở góc dưới trái hoặc nhấn `Ctrl+Shift+M`:
* **Tác vụ trên máy này:** mỗi lần bấm, chuyển trang, tải trang được tách thành từng bước, kèm các bước tương ứng trên máy chủ.
* **Máy chủ:** mọi yêu cầu gần nhất và tác vụ nền, gồm thời gian, CPU, bộ nhớ, SQL, tệp, dịch vụ ngoài.
* **Tổng hợp bước / Tài nguyên:** thống kê theo từng loại bước; CPU, RAM, ổ đĩa, CSDL, dịch vụ, tiến trình.
* Số liệu giữ trong bộ nhớ (mất khi khởi động lại). Trình duyệt không cho đo % CPU, % RAM, % GPU của máy con.

### 19. Cài Đặt AI Theo Máy & Hỏi Đáp Văn Bản Nhiều Lượt
* **Cài đặt AI (chỉ ROL-01):** menu tài khoản → **Cài đặt AI**. "Tự động theo máy" chọn model và thông số theo CPU/RAM/GPU của máy chạy AI; "Tự chỉnh" cho nhập model đã cài, số đoạn, ngữ cảnh, độ dài trả lời, thời gian chờ. Backend chặn lại bằng quyền `AI_QUERY` + vai trò `ROL-01` và ghi nhật ký kiểm toán. Lưu ở `backend/config/ai-settings.json` (không đưa lên Git). Chi tiết: mục 39 trong [SYSTEM_ARCHITECTURE.md](./docs/architecture/SYSTEM_ARCHITECTURE.md).
* **Trả thẳng từ SQL:** "Điều 5 là gì", "mục II là gì", "có bao nhiêu mục lớn" trích nguyên văn kèm số trang, vẫn qua kiểm tra cấp mật và vân tay.
* **Đọc cả tài liệu:** hỏi tự do về một văn bản (cấp 1–2), model đọc toàn văn hoặc các đoạn liên quan; lọc người trong bảng và câu hỏi hai vế do mã xử lý. Xem mục 39.4.
* **Hỏi tiếp:** nhớ 20 lượt; "tài liệu nào do ông A ký" liệt kê theo người ký (lọc cấp mật, ẩn tiêu đề cấp 3+ khi chưa xác thực vân tay); "vậy văn bản xyz?" hỏi lại câu trước cho văn bản khác.
* **Hủy việc đọc toàn văn đang chờ** ở trang Tiến độ đọc toàn văn (quyền `AI_SYNC`).
* **Đo thời gian trả lời** vào `backend/logs/thoi-gian-chat.log` (không ghi nội dung câu hỏi). Chấm bộ câu hỏi mẫu bằng `scripts/cham-cau-hoi.js` (đường trả lời trực tiếp) và `scripts/cham-cau-hoi-http.js` (qua chat thật), xem [BO_CAU_HOI_CHAT.md](./docs/guides/BO_CAU_HOI_CHAT.md).

---

## 📁 Cấu Trúc Dự Án Toàn Diện

```text
qk7-datahub/
├── README.md                                   # Sổ tay hướng dẫn khởi động nhanh & hệ sinh thái
├── docker-compose.yml                          # Điều phối container Docker cho toàn hệ thống
├── package.json                                # Scripts điều phối monorepo
├── s.bat / setup.bat                           # Script khởi động & cài đặt nhanh
│
├── backend/                                    # 🟢 MÁY CHỦ EXPRESS 5 & WEBSOCKET GATEWAY (:8000)
│   ├── src/                                    # API nghiệp vụ, CSDL SQL Server, phân quyền, WebSocket
│   ├── uploads/                                # Kho lưu trữ tệp PDF số hóa & bài giảng
│   └── public/                                 # Static build phân phối cho ứng dụng SPA
│
├── boxchat/                                    # 🟣 MICROSERVICE TRỢ LÝ AI TÁC CHIẾN (:8001 - FastAPI)
│   ├── core/                                   # RAG agent tutor, PDF processor, hybrid vector store
│   └── local_storage/                          # Cơ sở dữ liệu vector Qdrant cục bộ
│
├── fingerprint/                                # 🔴 DỊCH VỤ PHẦN CỨNG MÁY QUÉT VÂN TAY (:9001 - Python)
│   ├── agent.py                                # WebSocket Client kết nối Gateway & HTTP Server :9001
│   ├── zk_service.py                           # CTypes wrapper giao tiếp máy quét quang học ZK9500
│   └── libzkfp.dll                             # Thư viện liên kết động C++ ZKTeco
│
├── frontend/                                   # 🔵 GIAO DIỆN CLIENT REACT 18 + TYPESCRIPT + ANT DESIGN
│   ├── src/                                    # Mã nguồn React, Auto-Discovery Routing, Dual-Platform
│   └── index.html                              # Vỏ nạp ứng dụng SPA duy nhất
│
├── ocr-service/                                # 🟡 MICROSERVICE NHẬN DẠNG KÝ TỰ QUANG HỌC (:8002 - FastAPI)
│   ├── main.py                                 # Engine bóc tách văn bản scan đa tầng (PaddleOCR + VietOCR)
│   ├── dong_co_moi.py                          # Chuyển đọc toàn văn sang ocr-nang-cao (:8003)
│   └── start-ocr.bat                           # Khởi động dịch vụ OCR
│
├── ocr-nang-cao/                               # 🟠 OCR NÂNG CAO (:8003, chỉ nghe nội bộ, tùy chọn)
│
├── deploy/                                     # 🛡️ CẤU HÌNH TRIỂN KHAI MẠNG QUÂN SỰ BẢO MẬT (HTTPS, RootCA)
│
├── docs/                                       # 📚 TOÀN BỘ TÀI LIỆU KỸ THUẬT & HỆ THỐNG
│   ├── architecture/                           # Tài liệu kiến trúc 5 tầng & hạ tầng tự chủ
│   ├── security/                               # Chính sách an ninh thông tin, DevSecOps & kiểm toán
│   ├── guides/                                 # Sổ tay cài đặt máy chủ, sự cố & quy trình
│   └── design/                                 # Bản sắc thiết kế UI/UX quân sự & component
│
├── scripts/                                    # ⚙️ TOÀN BỘ SCRIPT TIỆN ÍCH, SCANNER & KHỞI CHẠY
│   ├── s.bat / s-dev.bat                       # Khởi động toàn bộ microservice
│   ├── start-ai.bat                            # Khởi động AI Boxchat & Ollama GPU Server
│   ├── start-dns.bat / dns-server.js           # Máy chủ DNS nội bộ phục vụ LAN không cần sửa hosts
│   ├── dongbocode.bat                          # Đồng bộ dự án + DB .bak sang ổ di động F:\QK7_Migrate (có/không skill)
│   ├── cai-dat-may-moi-offline.bat             # Cài máy mới 1-click từ gói F:\QK7_Migrate (Air-Gap)
│   ├── cham-cau-hoi.js / cham-cau-hoi-http.js  # Chấm bộ câu hỏi mẫu cho chat (trực tiếp / qua HTTP)
│   └── cai-dat-may-con.bat                     # Tự động hóa cài đặt RootCA và cấu hình trạm máy con
│
├── data/                                       # 📦 DỮ LIỆU TĨNH (Traineddata Tesseract / OCR)
│   ├── eng.traineddata                         # Dữ liệu ngôn ngữ Tiếng Anh
│   └── vie.traineddata                         # Dữ liệu ngôn ngữ Tiếng Việt
│
└── [TÀI NGUYÊN CỤC BỘ MÁY PHÁT TRIỂN — BẢO VỆ QUA .GITIGNORE]
    ├── ANTIGRAVITY_MASTER_BRAIN.md             # 🧠 Hiến pháp tối cao vận hành AI Agent (lưu trên máy trạm)
    ├── config/                                 # 🔧 Cấu hình hạ tầng phụ trợ & PKI (lưu trên máy trạm)
    ├── tools/                                  # 🛠️ Công cụ quản trị, cứu hộ & quét mã (lưu trên máy trạm)
    ├── reports/                                # 📊 Báo cáo kiểm toán bảo mật & rà soát (lưu trên máy trạm)
    └── .agents/ & .agent/ & .claude/           # 🤖 Kỹ năng Agent, workflows & cấu hình AI (lưu trên máy trạm)
```
│   ├── uploads/                                # Kho lưu trữ tệp PDF thật (theo hash SHA-256)
│   ├── public/                                 # Sản phẩm build tĩnh từ Frontend xuất sang
│   └── server.js                               # Entry point Express API Gateway & Biometrics
│
├── .agents/                                    # 🤖 HỆ THỐNG SKILLS & WORKFLOWS ĐIỀU PHỐI AI AGENT
│   ├── skills/                                 # 7 skills: qk7-design-orchestrator, daub-ui, design-md, unslop...
│   └── workflows/                              # thiet-ke-ux-ui.md điều phối tự động thiết kế UI/UX
│
├── ocr-service/                                # 🟡 MICROSERVICE OCR NHẬN DẠNG KÝ TỰ QUANG HỌC (:8002 - FastAPI)
│   ├── main.py                                 # Entry point FastAPI: /health, /api/ocr/extract
│   ├── requirements.txt                        # Dependencies: paddleocr, paddlepaddle, pymupdf...
│   ├── start-ocr.bat                           # Script khởi động tự giải phóng cổng 8002
│   └── README.md                               # Sổ tay kỹ thuật chi tiết phân hệ OCR
│
├── boxchat/                                    # 🟣 MICROSERVICE TRỢ LÝ AI TÁC CHIẾN (:8001 - FastAPI)
│   ├── main.py                                 # Entry point FastAPI: /api/ai/query, /api/ai/study-book...
│   ├── core/
│   │   ├── pdf_processor.py                    # Bóc tách văn kiện PDF quân sự theo từng trang
│   │   ├── vector_store.py                     # Hybrid Vector Store (Qdrant Local Engine)
│   │   ├── agent_tutor.py                      # Agent RAG trả lời câu hỏi kèm trích dẫn số trang
│   │   ├── study_book_gen.py                   # Biên soạn giáo trình tác chiến & trắc nghiệm nhận thức
│   │   └── media_timeline.py                   # Quản lý dòng thời gian sự kiện quân sự
│   └── local_storage/                          # Kho lưu trữ vector embedding nội bộ bảo mật
│
├── fingerprint/                                # 🔴 DỊCH VỤ PHẦN CỨNG MÁY QUÉT VÂN TAY (:9001)
│   ├── agent.py                                # Local HTTP Server (:9001) & WebSocket Client
│   ├── zk_service.py                           # CTypes wrapper SDK ZKTeco ZK9500 (libzkfp.dll)
│   ├── libzkfp.dll                             # Thư viện DLL 64-bit điều khiển cảm biến quang học
│   └── s-agent.bat                             # Script khởi động tự động kill cổng & copy DLL
│
└── frontend/                                   # 🔵 GIAO DIỆN CLIENT REACT 18 + TS (DUAL-PLATFORM)
    ├── src/
    │   ├── components/                         # common, users, dashboard, portal, document-desk, lectures, ai-chat
    │   ├── pages/                              # PortalPage, LecturesPage, MyUnitPage, AdminDashboardPage...
    │   ├── routes/                             # Auto-Discovery Routing & ProtectedRoute theo Cấp mật
    │   ├── contexts/                           # AuthContext, ThemeContext, DeviceModeContext
    │   └── services/                           # http.ts, lectureService, authService, documentService...
```

---

## 🚀 HƯỚNG DẪN KHỞI CHẠY HỆ THỐNG TOÀN DIỆN

Hệ thống bao gồm 4 dịch vụ độc lập cần khởi động theo đúng trình tự:

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Quản Trị Viên / Kỹ Sư
    participant DB as SQL Server (1433)
    participant FP as Fingerprint Agent (9001)
    participant AI as Microservice Boxchat (8001)
    participant GW as Express Gateway & SPA (8000)

    Admin->>DB: 1. Khởi động CSDL SQL Server QK7_ThuVienSo
    Admin->>FP: 2. Chạy fingerprint/s-agent.bat (Khởi động ZK9500 SDK)
    Admin->>AI: 3. Chạy boxchat/start-ai.bat (Khởi động FastAPI & Qdrant)
    Admin->>GW: 4. Chạy npm start (Khởi động Express Gateway :8000)
    GW-->>Admin: Hệ thống sẵn sàng tại http://127.0.0.1:8000
```

### 1. Khởi động Cổng phần cứng máy quét vân tay ZK9500 (:9001)
* Nhấp đúp chuột vào tệp `fingerprint/s-agent.bat` (chạy với quyền Administrator).
* Kịch bản sẽ tự động kiểm tra giải phóng cổng 9001, nạp DLL 64-bit và lắng nghe tại `http://127.0.0.1:9001/device-id`.

### 2. Khởi động Microservice Trợ lý AI Boxchat (:8001)
* Mở cửa sổ dòng lệnh tại thư mục `boxchat/` và chạy:
  ```cmd
  cd boxchat
  start-ai.bat
  ```
* Microservice FastAPI sẽ khởi động trên cổng 8001, nạp model `qwen2.5:3b` và engine vector Qdrant.

### 3. Khởi động Máy chủ Gateway Express 5 (:8000)
* Mở cửa sổ dòng lệnh tại thư mục gốc dự án:
  ```cmd
  cd backend
  node server.js
  ```
* Truy cập hệ thống tại trình duyệt: **`http://127.0.0.1:8000`**

---

## 🔐 TÀI KHOẢN MẪU & PHÂN QUYỀN ĐỘ MẬT

| Mã Người Dùng | Họ Và Tên | Cấp Bậc / Chức Vụ | Cấp Độ Bảo Mật | Ghi Chú Phân Quyền |
| :--- | :--- | :--- | :--- | :--- |
| **`USR-001`** | **Nguyễn Mạnh Nam** | Thiếu tá QNCN / Tổ trưởng CNTT | **Cấp 5 (Tuyệt Mật)** | Quản trị viên tối cao, bắt buộc 2FA Vân tay |
| **`USR-002`** | **Lương Nhật Thăng** | Đại tá / Trưởng phòng Tham mưu | **Cấp 5 (Tuyệt Mật)** | Chỉ huy tác chiến, ký duyệt văn bản Tuyệt Mật |
| **`USR-003`** | **Phạm Trường Sơn** | Trung tá QNCN / Cán bộ Cơ yếu | **Cấp 5 (Tuyệt Mật)** | Quản lý mã khóa mật mã và truyền tin |
| **`USR-004`** | **Nguyễn Xuân Thanh**| Trung tá / Trợ lý tác chiến | **Cấp 2 (Nội bộ)** | Khai thác tài liệu thông thường, soạn thảo |
| **`USR-005`** | **Trần Thị Ánh Tuyết**| Trung tá QNCN / Cán bộ Văn thư | **Cấp 3 (Mật)** | Tiếp nhận, đăng ký, số hóa văn kiện Mật |
| **`USR-006`** | **Nguyễn Hải Anh** | Trung sĩ / Nhân viên Kỹ thuật IT | **Cấp 5 (Tuyệt Mật)** | Kỹ thuật, Toàn quyền hệ thống (Admin 2FA Vân tay) |
| **`USR-012`** | **Lê Minh Tiến** | Thượng tá / Trưởng khoa Binh Chủng | **Cấp 4 (Tối Mật)** | Chỉ huy Khoa & Giáo viên giảng dạy bài giảng số |
| **`USR-013`** | **Đoàn Quang Linh** | Đại úy / Trưởng khoa Binh Chủng | **Cấp 2 (Nội bộ)** | Giáo viên giảng dạy, biên soạn học liệu & bài giảng số |

*Mật khẩu mặc định cho toàn bộ tài khoản thử nghiệm:* **`123456789`**

---
*Bản quyền tài liệu thuộc TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB — 2026.*
