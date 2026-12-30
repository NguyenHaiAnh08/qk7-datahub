# Bản đồ mã nguồn BE (sinh tự động)

> **Tệp này do `scripts/gen-be-map.js` sinh ra. Đừng sửa tay: chạy lại `node scripts/gen-be-map.js` để cập nhật.**
> Đây là tra cứu nhanh "tệp nào, endpoint nào, quyền gì, đụng bảng nào", không thay cho việc đọc mã.
> Cột "Quyền/lớp gác" lấy từ các hàm `require…`/`…Limiter` ghi cạnh route. Route không có lớp gác riêng vẫn có thể được bảo vệ bởi lớp chung ở `server.js` (xem mục 3).

Số tệp: 101 · Số route trích được: 242 · Dòng có route nhưng viết dạng lạ, không trích được: 2

## 1. Danh sách tệp

| Tệp | Dòng | Route | Mô tả (từ chú thích đầu tệp) |
|---|---:|---:|---|
| `server.js` | 5078 | 52 | QK7 DataHub Gateway v4.1 Permission-Based RBAC + Session Management + Soft Delete |
| `pdf-parser.js` | 1422 |  | _(chưa có mô tả)_ |
| `src/admin-2fa-ticket.js` | 214 |  | Opaque server-side ticket cho Admin 2FA Login (chống forge JWT) Thiết kế: |
| `src/admin-routes.js` | 3041 | 82 | _(chưa có mô tả)_ |
| `src/agent-crypto.js` | 58 |  | Bảo mật tầng ứng dụng cho kênh Backend <-> Fingerprint Agent. Mục tiêu: kênh vẫn an toàn dù TLS bị diệt virus/proxy ký lại hoặc không xác minh được chứng chỉ. |
| `src/ai-article.js` | 546 |  | Trả lời thẳng từ CSDL, không cần model: - "Điều 2 của QD6984BQP", "khoản 1 Điều 3 quyết định 6984": lấy đúng đoạn trong toàn văn, kèm số trang |
| `src/ai-bo-luat.js` | 86 |  | Bộ luật trả lời mới (người dùng đưa ngày 28/12), bật bằng AI_BO_LUAT=moi. Khi bật: model được dặn theo bộ này và hậu kiểm KHÔNG xoá dòng nào; con số chưa đối chiếu đượ... |
| `src/ai-boundary.js` | 49 |  | Ranh giới thẩm quyền của chat AI: AI chỉ tra cứu và giải thích, không thực hiện thao tác. Chat AI vốn không có đường gọi phê duyệt/ký/xoá (route chỉ đọc). Lớp này bảo... |
| `src/ai-chat-helpers.js` | 337 |  | Phần xử lý câu hỏi của trợ lý AI không cần đến model - Câu hỏi đếm / liệt kê tài liệu: trả lời thẳng từ SQL Server |
| `src/ai-chat-log.js` | 147 |  | Nhật ký MỌI câu hỏi và câu trả lời của chat AI (mỗi ngày một tệp .jsonl). Mục đích: xem người dùng thật hỏi gì, câu nào không trả lời được hoặc báo sai quyền, rồi đưa... |
| `src/ai-clause.js` | 867 |  | Chat đọc cây điều khoản (DOCUMENT_CLAUSE) và từng câu (DOCUMENT_SENTENCE) đã lưu trong SQL. Bước 1  articleFromTree : "Điều 7 khoản 2", "điểm a khoản 3 Điều 5" -> trả... |
| `src/ai-dap-thang.js` | 75 |  | Đáp thẳng câu "ai / cơ quan nào / ngày nào" bằng cách điền vào chỗ trống, không gọi model: văn bản có câu trùng liền mạch với lời hỏi, chỉ khác đúng chỗ được hỏi ("… d... |
| `src/ai-doc-tools.js` | 188 |  | Việc chắc chắn thì làm bằng mã, không để model nhỏ đoán: so khớp không dấu, lọc hàng trong bảng, tách câu hỏi hai vế, chọn đoạn cho văn bản dài, kiểm lại số trong câu... |
| `src/ai-don-kho.js` | 51 |  | Đối chiếu kho AI (boxchat) với CSDL và gỡ tài liệu đã xoá. Lệnh xoá gửi lúc boxchat tắt thì mất, nên kho còn giữ bản cũ: AI trích trúng bản cũ là câu trả lời bị bỏ. Kh... |
| `src/ai-fact-check.js` | 178 |  | Kiểm "sự việc" trong câu trả lời do model viết, so với đúng các câu nguồn đã trích. Hàm thuần (không gọi model, không đọc CSDL). Mỗi luật trả về một mã lỗi; verifyAnsw... |
| `src/ai-facts.js` | 153 |  | Các thông tin có sẵn trong bố cục văn bản, lấy thẳng từ chữ đã đọc, không cần model: số hiệu, loại văn bản, cơ quan ban hành, địa danh, giờ ký số, quốc hiệu, số trang,... |
| `src/ai-followup.js` | 152 |  | Giữ mạch hội thoại và liệt kê tài liệu theo người ký, trả thẳng từ CSDL (không cần model): - "vậy tài liệu xyz?"            : hỏi lại câu trước cho văn bản xyz |
| `src/ai-guard.js` | 102 |  | Hậu kiểm câu trả lời của AI theo cấp mật trong CSDL Kho AI là bản sao, có thể lệch CSDL (nạp sai cấp, đổi cấp hoặc xóa khi AI đang tắt). |
| `src/ai-internal-key.js` | 12 |  | Khoá nội bộ giữa backend và kho AI (boxchat, cổng 8001). Tuỳ chọn: chỉ bật khi đặt biến môi trường AI_INTERNAL_KEY (cùng giá trị ở cả hai phía). |
| `src/ai-khoi-phuc-dau.js` | 128 |  | Khôi phục dấu cho câu hỏi gõ không dấu ("thoi han giay phep" -> "thời hạn giấy phép") MỘT lần ở đầu đường chat, để mọi bước sau (từ khoá, vectơ, nhận ý, hỏi model) cùn... |
| `src/ai-messages.js` | 68 |  | Thông báo "không có" và "chưa mở khoá" của chat AI, nói đúng nguyên nhân. Quy tắc (người dùng chốt 21/12): |
| `src/ai-reranker.js` | 48 |  | Xếp hạng lại câu ứng viên bằng dịch vụ reranker (reranker-service, cổng 8004). Tắt mặc định. Bật: AI_RERANKER_ENABLED=1. Dịch vụ chết hoặc quá giờ thì trả null để ai-c... |
| `src/ai-routes.js` | 1426 | 20 | AI Gateway Proxy + Smart SQL Fallback Permission checks + Clearance Enforcement + Audit Trail |
| `src/ai-sections.js` | 105 |  | Tìm các mục lớn đánh số La Mã (I., II., III. …) trong chữ OCR của một văn bản. Dùng cho câu "mục II là gì", "tài liệu có bao nhiêu mục lớn". Chạy trên chữ đã lưu ở DOC... |
| `src/ai-semantic.js` | 156 |  | Hiểu câu hỏi theo nghĩa bằng model nhúng (bge-m3 qua Ollama), không cần model sinh chữ: - Nhận ý hỏi (ngày ký, người ký, nội dung, các điều) theo câu mẫu trong ai-inte... |
| `src/ai-sentence-vec.js` | 214 |  | Vectơ (bge-m3) cho từng câu của văn bản, lưu SQL, dùng để tìm câu theo nghĩa. Bảng DOCUMENT_SENTENCE_VEC(file_id, sent_hash, model, vec) — khoá theo BĂM NỘI DUNG câu,... |
| `src/ai-settings.js` | 105 |  | Thông số model của chat AI, chỉnh từ màn hình "Cài đặt AI" (quản trị viên). Lưu ở backend/config/ai-settings.json (riêng từng máy, không đưa lên git) và gửi kèm mỗi câ... |
| `src/ai-tach-ve.js` | 187 |  | Câu hỏi nhiều vế ("A là bao nhiêu, và B do ai quyết định?"): tách thành các câu tự đứng được. Đường chat trả lời từng câu bằng đủ quy trình (kiểm quyền, cấp mật, trích... |
| `src/ai-tier2-log.js` | 25 |  | Nhật ký các câu hỏi mà đường đọc câu (tầng 1) không trả lời được, phải rơi xuống đọc cả văn bản / tìm ngữ nghĩa. Dùng để chấm tay mỗi tuần: thiếu nguồn (sửa cách chọn... |
| `src/ai-timing.js` | 80 |  | Ghi thời gian trả lời của chat AI để biết câu loại nào chậm. Không ghi nội dung câu hỏi hay câu trả lời (có thể thuộc tài liệu mật); câu hỏi đã có trong nhật ký kiểm t... |
| `src/ai-tra-cuu.js` | 264 |  | ai-tra-cuu.js: trả lời chắc chắn từ CSDL trước khi gọi model. - hỏi về chính cuộc hội thoại        - đếm Điều / đếm khoản của một Điều |
| `src/ai-whole-doc.js` | 239 |  | Trả lời về một văn bản: mã làm được thì trả thẳng; còn lại cho model đọc. Văn bản ngắn đưa trọn một lượt; văn bản dài chọn đoạn theo từ khoá và vectơ. |
| `src/app-mode.js` | 18 |  | backend/src/app-mode.js — Một công tắc cho cả hệ thống: APP_MODE trong backend/.env APP_MODE=dev      phát triển / thử nghiệm |
| `src/approval-authority.js` | 115 |  | Thẩm quyền duyệt dựa trên BẢNG QUYỀN (không khóa cứng theo vai trò) level 'FINAL'    — Admin (ROL-01) hoặc Chỉ huy (ROL-02) có quyền duyệt: duyệt là CHÍNH THỨC ngay. |
| `src/approval-workflow.js` | 689 |  | Nguyên tắc 4 mắt cho hành động nguy hiểm. Hỗ trợ STRICT_APPROVAL để chặn fail-open cho route write chưa khai báo quyền. |
| `src/audit-log-cleaner.js` | 185 |  | Quản lý Lưu trữ & Xoay vòng Nhật ký Kiểm toán Cơ chế: Tự động lưu trữ log tháng trước vào ACCESS_LOG_ARCHIVE |
| `src/bang-markdown.js` | 111 |  | Bảng Markdown trong chữ OCR -> mỗi hàng một câu, kèm tên cột ("TT: 11; Tên: …; Mã số CAS: …"). Dùng ở bước cắt câu (clause-tree.js) để hàng bảng không bị xé ở dấu hai... |
| `src/bcrypt-lib.js` | 13 |  | Ưu tiên `bcrypt` (native, chạy trong luồng nền của libuv → không chặn luồng chính khi nhiều người đăng nhập cùng lúc). Nếu máy chủ không nạp được bản native (thiếu bui... |
| `src/ca-portal.js` | 652 |  | backend/src/ca-portal.js — Cổng Tự Phục Vụ Cài Đặt Chứng Chỉ Gốc Nội Bộ (/ca) Mục đích ( Cấp Đơn Vị / Trường Quân Sự & iPad Air M4): |
| `src/clause-tree.js` | 427 |  | Dựng cây đề mục của văn bản từ chữ đã đọc (DOCUMENT_PAGE) và lưu vào DOCUMENT_CLAUSE. Ba kiểu cây, nhận tự động cho từng đoạn: |
| `src/clock-authority.js` | 123 |  | Authoritative Tamper-Proof Time Service Chống gian lận lùi/tiến giờ hệ thống trên máy trạm (Clock-Skew & Timestamp Forgery) |
| `src/command-library.js` | 86 |  | Số liệu Thư viện số cho trang giám sát (GET /api/command/overview), CHỈ ĐỌC. Phạm vi: |
| `src/command-routes.js` | 353 | 2 | KHÔNG GIAN CHỈ HUY — số liệu giám sát tổng hợp, CHỈ ĐỌC. Nguyên tắc: |
| `src/console-mau.js` | 44 |  | Màu cho thông báo ở cửa sổ dòng lệnh của backend. Chỉ tô khi in ra cửa sổ (TTY); chuyển ra tệp, hoặc đặt NO_COLOR, thì giữ nguyên chữ. console.error  đỏ        (FATAL,... |
| `src/db.js` | 75 |  | _(chưa có mô tả)_ |
| `src/doc-code.js` | 61 |  | Nhận diện số hiệu văn bản trong câu hỏi AI (khớp với boxchat/core/agent_tutor.py) Bỏ dấu tiếng Việt (Đ thành D) và chữ hoa/thường: "ND" và "NĐ" coi như nhau. |
| `src/document-lifecycle.js` | 65 |  | Quy tắc vòng đời của một dòng DOCUMENT — dùng chung cho Văn bản số và Thư viện số. "Chờ duyệt" và "đã xóa" cùng đặt deleted_at; chỉ phân biệt bằng deleted_reason: |
| `src/duplicate-docs.js` | 207 |  | Báo cáo "Tài liệu trùng" (CHỈ ĐỌC — không xóa, không sửa tệp hay dữ liệu). Gom theo NỘI DUNG tệp (SHA-256 của tệp thật trên đĩa; tệp đã mất thì dùng SHA-256 lưu trong... |
| `src/error-mask.js` | 59 |  | Che thông tin lỗi nội bộ trước khi trả cho người dùng Vấn đề: nhiều route viết res.status(500).json({ error: e.message }). Thông báo gốc của lỗi hệ thống |
| `src/fingerprint-ws.js` | 341 |  | _(chưa có mô tả)_ |
| `src/form-scan.js` | 206 |  | Điền form đăng tải từ bản quét theo vùng. Dịch vụ OCR đọc phần đầu trang 1 rồi từng trang cần dò chữ ký (POST /api/ocr/form). |
| `src/giam-sat-routes.js` | 60 | 2 | Tình trạng dịch vụ do scripts/giam-sat.js ghi ra tệp; backend chỉ đọc, và ghi lệnh "Thử lại". |
| `src/lecture-bridge.js` | 62 |  | Cầu nối giữa gói bài giảng (cổng riêng) và trang chính. Backend chèn vào đầu mỗi trang HTML của gói. Chỉ GỬI vài loại tin: chế độ/slide đang xem, tiến độ SCORM, yêu cầ... |
| `src/lecture-code.js` | 150 |  | Mã bài giảng tự sinh và kiểm tra bài giảng trùng. Mã = <mã đơn vị người đăng>-<chữ đầu mỗi từ trong tiêu đề>-<số thứ tự> |
| `src/lecture-content-check.js` | 62 |  | Kiểm tra bài giảng đã có học liệu ĐẦY ĐỦ VÀ ĐÚNG trước khi gửi duyệt, để người đăng thay tệp ngay. |
| `src/lecture-extended-routes.js` | 287 | 8 | _(chưa có mô tả)_ |
| `src/lecture-package-helper.js` | 157 |  | Giải nén gói bài giảng vào thư mục phiên bản mới, và dọn tệp của bản cũ sau khi bản mới được ghi nhận. |
| `src/lecture-package-validator.js` | 540 |  | Kiểm tra gói bài giảng ActivePresenter (HTML5 / SCORM) trước khi nhận và trước khi giải nén. Mối đe dọa: người khác mở gói ZIP gốc, thêm tệp mã độc hoặc chèn script rồ... |
| `src/lecture-package-worker.js` | 56 |  | Kiểm tra và giải nén gói bài giảng trong luồng riêng: gói lớn mất vài giây, không được làm treo máy chủ. |
| `src/lecture-routes.js` | 2141 | 29 | Phân hệ Bài giảng số v1.2 — KHỚP SCHEMA THỰC TẾ - Bảng: DIGITAL_LECTURE, TEACHING_SCHEDULE, SCORM_TRACKING |
| `src/lecture-sandbox.js` | 121 | 1 | backend/src/lecture-sandbox.js — Chạy gói bài giảng (HTML5/SCORM/ActivePresenter) ở một cổng riêng. Gói bài giảng là mã JavaScript do người dùng tải lên. Nếu phát cùng... |
| `src/lecture-scope.js` | 95 |  | Phạm vi nhìn thấy / quản lý Bài giảng số theo cây đơn vị (UNIT.parent_id) - ROL-01 (Admin): thấy và quản lý tất cả |
| `src/library-media.js` | 128 |  | Số trang và ảnh bìa của tài liệu Thư viện số. • inspectPdf(buffer)          → { pageCount, cover }  bìa = ảnh trang 1 |
| `src/library-routes.js` | 1498 | 27 | PHÂN HỆ THƯ VIỆN SỐ — /api/library Tài liệu thư viện là một dòng DOCUMENT (file_id 'LIB-…') kèm một dòng LIBRARY_ITEM. |
| `src/memo.js` | 43 |  | Bộ nhớ đệm TTL ngắn + gộp request đang chạy (single-flight). Mục đích: các truy vấn "tra cứu" lặp lại ở MỌI request (vai trò, đơn vị, cây đơn vị...) chỉ chạy |
| `src/migrate-radar.js` | 141 |  | _(chưa có mô tả)_ |
| `src/ngay-hop-le.js` | 17 |  | Kiểm tra ngày YYYY-MM-DD. Không dùng new Date(v) để kiểm tra: "2026-02-30" tự thành 02/03 mà không báo lỗi. |
| `src/ocr-edit.js` | 193 |  | Sửa tay chữ OCR: thay đúng đoạn tương ứng trong chữ của trang (DOCUMENT_PAGE.content). Chữ của trang và chữ từng dòng được sửa dấu riêng nên có thể lệch nhau vài từ, v... |
| `src/ocr-paragraphs.js` | 113 |  | Gom các dòng quét thành đoạn để lưu vào SQL theo đoạn. Luật gom theo bộ OCR2DOCX (giống hàm paragraphs() trong OcrCompareModal.tsx, giữ hai nơi khớp nhau): |
| `src/ocr-queue.js` | 1087 |  | Đọc toàn văn chạy ngầm, lưu chữ từng trang vào SQL Server rồi mới chuyển sang kho AI. Luồng: đăng tải -> (điền form bằng quét nhanh, xử lý ở form-scan.js) -> việc đọc... |
| `src/ocr-settings.js` | 111 |  | Cài đặt OCR (quản trị viên chỉnh ở trang Tiến độ đọc toàn văn), cùng kiểu với Cài đặt AI. Lưu ở backend/config/ocr-settings.json (riêng từng máy, không đưa lên git). |
| `src/ocr-so-loi.js` | 135 |  | Sổ lỗi sửa tay: nhớ chỗ người dùng đã sửa chữ OCR để lần đọc sau tự sửa đúng chỗ đó. Học từ mỗi lần sửa tay: dòng sửa có cùng số từ thì từng từ bị đổi (chỉ chữ, không... |
| `src/ocr-tach-hang.js` | 41 |  | Tách "hàng" gồm vài ô nằm ngang (CHÍNH PHỦ \| CỘNG HÒA XÃ HỘI…, Số: … \| Hà Nội, ngày …) thành từng khối riêng. OCR đọc các ô cùng hàng thành một dòng; layout giữ từng ô... |
| `src/ocr-vung-hinh.js` | 102 |  | Nhận ra chỗ máy không đọc được (ảnh minh họa, chữ cách điệu, bảng không có thật). Dòng rác được đánh dấu `img: true` trong layout: màn So sánh hiện đúng vùng đó bằng ả... |
| `src/ollama-ngoai.js` | 17 |  | Ollama đặt ngoài mạng của đơn vị (Kaggle qua đường hầm, máy thuê) thì nội dung Cấp 3-5 không được gửi sang đó. Coi là trong mạng: máy này, dải IP riêng, tên không có d... |
| `src/page-quality.js` | 90 |  | Nhãn chất lượng một trang đã đọc: clean \| needs_review \| failed. Chỉ gắn nhãn, KHÔNG chặn nạp: trang needs_review/failed vẫn lưu, vẫn tìm được; chat dùng nhãn để báo m... |
| `src/password-routes.js` | 67 | 2 | backend/src/password-routes.js — Nhắc đổi mật khẩu mặc định (người dùng được bỏ qua) Đặt dưới /api/auth/ nên không đi qua bộ chặn duyệt; mỗi người chỉ đổi được mật khẩ... |
| `src/pdf-router.js` | 466 |  | QK7 DataHub - PDF Router & Security Module Version: 2026.11 |
| `src/pdfWatermarkServer.js` | 136 |  | _(chưa có mô tả)_ |
| `src/perf-system.js` | 299 |  | Tài nguyên của máy chủ cho bảng đo hiệu năng (chỉ đọc). - Lấy mẫu định kỳ: CPU máy và tiến trình Node, bộ nhớ, độ trễ vòng lặp, số request đang chạy, pool SQL. |
| `src/perf-timing.js` | 369 | 5 | Đo thời gian phản hồi để tìm tác vụ nặng / tốn thời gian. Ghi ra file backend/logs/perf-YYYY-MM-DD.log (mỗi dòng 1 JSON): |
| `src/perf-trace.js` | 400 |  | Dấu vết từng bước của mỗi tác vụ trên máy chủ (giữ trong bộ nhớ, không ghi đĩa). Mỗi request /api tạo một "trace"; mỗi việc bên trong là một "step": lớp trung gian, xử... |
| `src/permissions.js` | 127 |  | Permission-Based RBAC Engine Cache 5 phút, admin ROL-01 bypass tự động. |
| `src/pin-routes.js` | 142 | 5 | backend/src/pin-routes.js — API mã PIN: cấp/đổi (người có thẩm quyền), xem (chỉ chính chủ) |
| `src/pin-vault.js` | 326 |  | MÃ PIN CỦA QUÂN NHÂN — lưu, cấp, đổi - USER.pin_hash (bcrypt): dùng để KIỂM TRA khi mở tài liệu Cấp 4-5. |
| `src/portal.js` | 77 |  | HAI CỔNG ĐĂNG NHẬP datahub  — Trung tâm dữ liệu số (khu làm việc): MỌI vai trò được vào (bao gồm toàn bộ Giảng viên ROL-07). |
| `src/protected-admin-guard.js` | 100 |  | BẤT KHẢ XÂM PHẠM cho tài khoản Quản trị tối cao (mặc định USR-001). Vì sao cần: vai trò ROL-01 bypass mọi kiểm tra quyền → nếu chỉ dựa vào "có ROL-01", một admin khác |
| `src/quick-login.js` | 46 | 1 | backend/src/quick-login.js — Chọn nhanh tài khoản trên trang đăng nhập (CHỈ để thử nghiệm) Bật/tắt theo APP_MODE (src/app-mode.js): chỉ chế độ dev mới trả về tài khoản. |
| `src/redact-paths.js` | 46 |  | Không trả đường dẫn tệp trên máy chủ cho trình duyệt (CLAUDE.md, mục bảo mật). Gỡ các khoá đường dẫn khỏi mọi phản hồi JSON, giữ lại phần giao diện thật sự cần: |
| `src/route-permissions.js` | 165 |  | AUTO PERMISSIONS MAP — Phân loại 3 nhóm theo spec mới: Nhóm 1 (tuyệt đối) — BẮT BUỘC duyệt: USER_DELETE, USER_ROLE_ASSIGN, ... |
| `src/scorm-manifest.js` | 45 |  | _(chưa có mô tả)_ |
| `src/scorm-package-routes.js` | 668 | 6 | Upload ZIP SCORM/HTML5 / PDF → lưu pending/storage → phục vụ trình chiếu & quản lý bài giảng |
| `src/security-headers.js` | 77 |  | Centralized Security Headers Middleware (QK7 DataHub) Chuẩn hóa bảo mật: HSTS, CSP (Nonce-based, No unsafe-inline/eval), |
| `src/sessions.js` | 457 |  | JWT + Session Hybrid Validation Cache 30 giây, IP binding chặt (LAN/WAN + subnet), revoke tức thì. |
| `src/storage-helper.js` | 55 |  | _(chưa có mô tả)_ |
| `src/system-config.js` | 37 |  | Runtime config (overrides process.env) Load 1 lần khi khởi động, cache in-memory. |
| `src/text-clean.js` | 47 |  | Làm sạch văn bản OCR trước khi đẩy lên kho AI (bản gốc trong SQL không đổi) |
| `src/unit-scope.js` | 140 |  | _(chưa có mô tả)_ |
| `src/unlock-pin.js` | 71 |  | Bậc mở khoá thứ hai của chat AI: nhập PIN để thêm cấp 4-5. Second unlock step of the AI chat: PIN adds levels 4-5 on top of an existing fingerprint unlock. |
| `src/user-roles.js` | 28 |  | CẤU HÌNH PHÂN QUYỀN TẠO USER Chỉnh sửa DUY NHẤT file này khi muốn đổi role IDs |
| `src/xoa-sach.js` | 127 |  | Tài liệu đã xoá VĨNH VIỄN thì không được còn nội dung ở đâu. CSDL: DOCUMENT_PAGE, OCR_JOB... xoá theo nhờ khoá ngoại sẵn có. Ba bảng chữ tạo sau (Điều/Khoản, câu, vectơ) |

## 2. Endpoint theo tệp

### `server.js`

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api-docs.json` | 371 | 4 |  |  |
| GET | `/favicon.ico` | 375 | 32 |  |  |
| GET | `/` | 407 | 242 |  | ACCESS_LOG, DOCUMENT |
| POST | `/api/guest/session` | 649 | 749 | `guestSessionLimiter` | IP_BLOCKLIST, LOGIN_ATTEMPT, ROLE, SECURITY_LEVEL, UNIT, USER, USER_FINGERPRINT, USER_ROLE |
| POST | `/api/auth/login` | 1398 | 2 |  |  |
| POST | `/login` | 1400 | 1 |  |  |
| GET | `/login` | 1401 | 5 |  |  |
| POST | `/api/auth/login/admin-fp-verify` | 1406 | 320 | `adminFpGlobalLimiter` `adminFpIpLimiter` | ROLE, SECURITY_LEVEL, UNIT, USER, USER_FINGERPRINT, USER_ROLE |
| POST | `/api/auth/pin/verify` | 1726 | 82 | `requireAuth` `pinVerifyLimiter` | USER |
| POST | `/api/auth/unlock/pin` | 1808 | 8 | `requireAuth` `pinVerifyLimiter` |  |
| POST | `/api/pin/request` | 1816 | 55 | `requireAuth` `pinRequestLimiter` | APPROVAL_REQUEST, USER |
| POST | `/api/auth/logout` | 1871 | 19 | `requireAuth` |  |
| GET | `/api/admin/perf` | 1890 | 3 | `requireAuth` |  |
| GET | `/api/auth/ping` | 1893 | 4 | `requireAuth` |  |
| GET | `/api/auth/me` | 1897 | 40 | `requireAuth` | ROLE, SECURITY_LEVEL, UNIT, USER, USER_FINGERPRINT, USER_ROLE |
| POST | `/api/auth/fingerprint/verify` | 1937 | 264 | `requireAuth` `requirePermission('FP_VERIFY')` | DIGITAL_LECTURE, DOCUMENT, USER, USER_FINGERPRINT |
| GET | `/api/fingerprint/agents-online` | 2201 | 5 |  |  |
| GET | `/api/fingerprint/device-id` | 2206 | 11 |  |  |
| GET | `/api/fingerprint/scan-progress` | 2217 | 7 |  |  |
| POST | `/api/admin/fingerprint/enroll/:userId` | 2224 | 70 | `requireAuth` `requirePermission('FP_ENROLL')` | USER |
| GET | `/api/admin/fingerprint/enroll-status` | 2294 | 5 | `requireAuth` `requirePermission('FP_ENROLL')` |  |
| GET | `/api/admin/fingerprint/agents` | 2299 | 4 | `requireAuth` `requirePermission('FP_AGENTS_VIEW')` |  |
| GET | `/api/admin/fingerprint/status/:userId` | 2303 | 21 | `requireAuth` `requirePermission('FP_ENROLL')` | USER_FINGERPRINT |
| GET | `/health` | 2324 | 22 |  |  |
| GET | `/api/health` | 2346 | 16 |  |  |
| GET | `/api/test-http-error/:code` | 2362 | 7 |  |  |
| GET | `/api/meta` | 2369 | 44 |  | DOCUMENT_TYPE, MILITARY_POSITION, MILITARY_RANK, SECURITY_LEVEL, UNIT |
| GET | `/api/documents` | 2413 | 66 |  | DOCUMENT, DOCUMENT_TYPE, SECURITY_LEVEL, UNIT |
| GET | `/api/documents/my-unit` | 2479 | 83 | `requireAuth` `requirePermission('DOC_VIEW')` | DOCUMENT, DOCUMENT_TYPE, SECURITY_LEVEL, UNIT |
| GET | `/api/documents/duplicates` | 2562 | 2 | `requireAuth` |  |
| GET | `/api/documents/trash` | 2564 | 23 | `requireAuth` `requirePermission('DOC_TRASH_VIEW')` | DOCUMENT, SECURITY_LEVEL, UNIT, USER |
| GET | `/api/documents/:fileId` | 2587 | 39 |  | DOCUMENT, DOCUMENT_TYPE, SECURITY_LEVEL, UNIT |
| POST | `/api/documents/parse` | 2626 | 305 | `parseLimiter` `requireAuth` `requirePermission('DOC_PARSE')` `upload` `validateUploadedPdf` | DOCUMENT, SECURITY_LEVEL, USER |
| POST | `/api/documents/upload` | 2931 | 318 | `upload` `requireAuth` `requirePermission('DOC_UPLOAD')` `validateUploadedPdf` | DOCUMENT, DOCUMENT_REVISION_PROPOSAL |
| PUT | `/api/documents/:fileId` | 3249 | 360 | `requireAuth` `requirePermission('DOC_EDIT')` `upload` `validateUploadedPdf` | DOCUMENT, DOCUMENT_REVISION_PROPOSAL, UNIT, USER |
| GET | `/api/documents/proposals/awaiting-owner` | 3609 | 32 | `requireAuth` | DOCUMENT, DOCUMENT_REVISION_PROPOSAL, UNIT, USER |
| POST | `/api/documents/proposals/:proposalId/withdraw` | 3641 | 53 | `requireAuth` | DOCUMENT_REVISION_PROPOSAL |
| POST | `/api/documents/proposals/:proposalId/owner-forward` | 3694 | 24 | `requireAuth` | DOCUMENT_REVISION_PROPOSAL |
| POST | `/api/documents/proposals/:proposalId/owner-reject` | 3718 | 26 | `requireAuth` | DOCUMENT_REVISION_PROPOSAL |
| GET | `/api/documents/proposals/pending` | 3744 | 317 | `requireAuth` `requirePermission('DOC_VIEW')` | DOCUMENT, DOCUMENT_REVISION_PROPOSAL, SECURITY_LEVEL, UNIT, USER |
| POST | `/api/documents/proposals/:proposalId/approve` | 4061 | 16 | `requireAuth` `requireProposalApprover` |  |
| POST | `/api/documents/proposals/:proposalId/reject` | 4077 | 16 | `requireAuth` `requireProposalApprover` |  |
| DELETE | `/api/documents/:fileId` | 4093 | 31 | `requireAuth` `requirePermission('DOC_DELETE')` | DOCUMENT |
| POST | `/api/documents/:fileId/restore` | 4124 | 47 | `requireAuth` `requirePermission('DOC_RESTORE')` | DOCUMENT |
| DELETE | `/api/documents/:fileId/purge` | 4171 | 62 | `requireAuth` `requirePermission('DOC_PURGE')` | DOCUMENT, DOCUMENT_REVISION_PROPOSAL |
| GET | `/api/files/:fileId/view` | 4233 | 255 |  | DOCUMENT, USER |
| GET | `/api/access-logs` | 4488 | 96 | `requireAuth` `requirePermission('AUDIT_VIEW')` | ACCESS_LOG, ACCESS_LOG_ARCHIVE, DOCUMENT, SECURITY_LEVEL, UNIT, USER |
| GET | `/api/access-logs/stats` | 4584 | 9 | `requireAuth` `requirePermission('AUDIT_VIEW')` |  |
| POST | `/api/access-logs/archive-run` | 4593 | 15 | `requireAuth` `requirePermission('AUDIT_VIEW')` |  |
| POST | `/api/security/screenshot-alert` | 4608 | 139 |  | ACCESS_LOG, DOCUMENT, SECURITY_LEVEL, UNIT, USER |
| GET | `/api/security/violation-status` | 4747 | 43 |  | ACCESS_LOG, USER |
| GET | `/api/security/alerts/recent` | 4790 | 289 | `requireAuth` `requirePermission('AUDIT_VIEW')` | ACCESS_LOG, DOCUMENT, USER |

### `src/admin-routes.js`

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api/my-approval-requests` | 56 | 260 | `requireAuth` | APPROVAL_REQUEST, DOCUMENT, DOCUMENT_REVISION_PROPOSAL, UNIT, USER, USER_ROLE |
| GET | `/api/admin/stats` | 316 | 31 |  | ACCESS_LOG, DOCUMENT, DOCUMENT_TYPE, SECURITY_LEVEL, UNIT, USER |
| GET | `/api/admin/users` | 347 | 51 |  | APPROVAL_REQUEST, ROLE, SECURITY_LEVEL, UNIT, USER, USER_FINGERPRINT, USER_ROLE |
| POST | `/api/admin/users` | 398 | 102 |  | USER, USER_ROLE |
| PUT | `/api/admin/users/:id` | 500 | 125 |  | ACCESS_LOG, USER, USER_ROLE |
| DELETE | `/api/admin/users/:id` | 625 | 35 |  | ACCESS_LOG, DOCUMENT, USER, USER_FINGERPRINT, USER_PERMISSION, USER_ROLE, USER_SESSION |
| PUT | `/api/admin/users/:id/credentials` | 660 | 62 |  | USER |
| GET | `/api/admin/users/:id/roles` | 722 | 10 |  | ROLE, USER_ROLE |
| POST | `/api/admin/users/:id/roles` | 732 | 104 |  | USER_ROLE |
| PUT | `/api/admin/users/:id/roles` | 836 | 84 |  | ROLE, USER, USER_ROLE |
| DELETE | `/api/admin/users/:id/roles/:roleId` | 920 | 41 |  | USER_ROLE |
| GET | `/api/admin/users/:id/permissions` | 961 | 45 |  | PERMISSION, ROLE, ROLE_PERMISSION, USER, USER_PERMISSION, USER_ROLE |
| POST | `/api/admin/users/:id/permissions` | 1006 | 58 |  | PERMISSION, USER, USER_PERMISSION |
| DELETE | `/api/admin/users/:id/permissions/:permId` | 1064 | 24 |  | USER_PERMISSION |
| GET | `/api/admin/roles` | 1088 | 13 |  | ROLE |
| GET | `/api/admin/creatable-roles` | 1101 | 36 |  | ROLE |
| POST | `/api/admin/roles` | 1137 | 27 |  | ROLE |
| PUT | `/api/admin/roles/:id` | 1164 | 13 |  | ROLE |
| DELETE | `/api/admin/roles/:id` | 1177 | 19 |  | ROLE, ROLE_PERMISSION, USER_ROLE |
| GET | `/api/admin/permissions` | 1196 | 13 |  | PERMISSION |
| POST | `/api/admin/permissions` | 1209 | 30 |  | PERMISSION |
| PUT | `/api/admin/permissions/reorder` | 1239 | 43 |  | PERMISSION |
| PUT | `/api/admin/permissions/:id` | 1282 | 20 |  | PERMISSION |
| DELETE | `/api/admin/permissions/:id` | 1302 | 20 |  | PERMISSION, ROLE_PERMISSION, USER_PERMISSION |
| GET | `/api/admin/roles/:id/permissions` | 1322 | 10 |  | PERMISSION, ROLE_PERMISSION |
| POST | `/api/admin/roles/:id/permissions` | 1332 | 17 |  | ROLE_PERMISSION, USER_ROLE |
| DELETE | `/api/admin/roles/:id/permissions/:permId` | 1349 | 16 |  | ROLE_PERMISSION, USER_ROLE |
| GET | `/api/admin/units` | 1365 | 8 |  | UNIT |
| POST | `/api/admin/units` | 1373 | 18 |  | UNIT |
| PUT | `/api/admin/units/:id` | 1391 | 114 |  | APPROVAL_REQUEST, DIGITAL_LECTURE, DOCUMENT, DOCUMENT_REVISION_PROPOSAL, DOCUMENT_VERSION, SUBJECT, TEACHING_HISTORY, TEACHING_SCHEDULE, TRAINING_CLASS, UNIT, UNIT_ALIAS, USER |
| DELETE | `/api/admin/units/:id` | 1505 | 15 |  | UNIT |
| GET | `/api/admin/document-types` | 1520 | 8 |  | DOCUMENT_TYPE |
| POST | `/api/admin/document-types` | 1528 | 17 |  | DOCUMENT_TYPE |
| PUT | `/api/admin/document-types/:id` | 1545 | 14 |  | DOCUMENT_TYPE |
| DELETE | `/api/admin/document-types/:id` | 1559 | 15 |  | DOCUMENT_TYPE |
| GET | `/api/admin/security-levels` | 1574 | 8 |  | SECURITY_LEVEL |
| POST | `/api/admin/security-levels` | 1582 | 17 |  | SECURITY_LEVEL |
| PUT | `/api/admin/security-levels/:id` | 1599 | 14 |  | SECURITY_LEVEL |
| DELETE | `/api/admin/security-levels/:id` | 1613 | 15 |  | SECURITY_LEVEL |
| GET | `/api/admin/ranks` | 1628 | 8 |  | MILITARY_RANK |
| POST | `/api/admin/ranks` | 1636 | 30 |  | MILITARY_RANK |
| PUT | `/api/admin/ranks/:id` | 1666 | 19 |  | MILITARY_RANK |
| DELETE | `/api/admin/ranks/:id` | 1685 | 20 |  | MILITARY_RANK, USER |
| GET | `/api/admin/positions` | 1705 | 8 |  | MILITARY_POSITION |
| POST | `/api/admin/positions` | 1713 | 30 |  | MILITARY_POSITION |
| PUT | `/api/admin/positions/:id` | 1743 | 19 |  | MILITARY_POSITION |
| DELETE | `/api/admin/positions/:id` | 1762 | 20 |  | MILITARY_POSITION, USER |
| POST | `/api/admin/users/:id/unlock` | 1782 | 40 |  | ACCESS_LOG, USER |
| GET | `/api/admin/ip-blocklist` | 1822 | 8 |  | IP_BLOCKLIST |
| DELETE | `/api/admin/ip-blocklist/:ip` | 1830 | 13 |  | IP_BLOCKLIST |
| GET | `/api/admin/login-attempts` | 1843 | 16 |  | LOGIN_ATTEMPT |
| GET | `/api/admin/unit-aliases` | 1859 | 12 |  | UNIT, UNIT_ALIAS |
| POST | `/api/admin/unit-aliases` | 1871 | 22 |  | UNIT, UNIT_ALIAS |
| PUT | `/api/admin/unit-aliases/:id` | 1893 | 16 |  | UNIT_ALIAS |
| DELETE | `/api/admin/unit-aliases/:id` | 1909 | 13 |  | UNIT_ALIAS |
| GET | `/api/admin/sessions` | 1922 | 18 |  |  |
| DELETE | `/api/admin/sessions/:sessionId` | 1940 | 14 |  |  |
| DELETE | `/api/admin/sessions/user/:userId` | 1954 | 157 |  | DOCUMENT, OPENJSON, PERMISSION, ROLE, SECURITY_LEVEL, UNIT, USER |
| GET | `/api/admin/approval-requests` | 2111 | 220 |  | APPROVAL_REQUEST, DOCUMENT, DOCUMENT_REVISION_PROPOSAL, SECURITY_LEVEL, UNIT, USER |
| GET | `/api/admin/approval-requests/:id` | 2331 | 65 |  | APPROVAL_REQUEST, DOCUMENT, DOCUMENT_REVISION_PROPOSAL, SECURITY_LEVEL, UNIT, USER |
| POST | `/api/admin/approval-requests/:id/approve` | 2396 | 83 |  | APPROVAL_REQUEST, DOCUMENT, DOCUMENT_REVISION_PROPOSAL, USER |
| POST | `/api/admin/approval-requests/:id/reject` | 2479 | 90 |  | APPROVAL_REQUEST, DOCUMENT, DOCUMENT_REVISION_PROPOSAL, USER |
| POST | `/api/admin/approval-requests/:id/mark-executed` | 2569 | 27 |  | APPROVAL_REQUEST |
| GET | `/api/admin/protected-permissions` | 2596 | 8 |  | PROTECTED_PERMISSION |
| POST | `/api/admin/protected-permissions/:permissionId` | 2604 | 19 | `requireProtectedAdmin` |  |
| DELETE | `/api/admin/protected-permissions/:permissionId` | 2623 | 18 | `requireProtectedAdmin` | PROTECTED_PERMISSION |
| GET | `/api/admin/lectures/subjects` | 2641 | 15 |  | SUBJECT, UNIT |
| POST | `/api/admin/lectures/subjects` | 2656 | 25 |  | SUBJECT |
| PUT | `/api/admin/lectures/subjects/:id` | 2681 | 30 |  | SUBJECT |
| DELETE | `/api/admin/lectures/subjects/:id` | 2711 | 19 |  | DIGITAL_LECTURE, SUBJECT |
| GET | `/api/admin/lectures/classes` | 2730 | 15 |  | TRAINING_CLASS, UNIT |
| POST | `/api/admin/lectures/classes` | 2745 | 24 |  | TRAINING_CLASS |
| PUT | `/api/admin/lectures/classes/:id` | 2769 | 28 |  | TRAINING_CLASS |
| DELETE | `/api/admin/lectures/classes/:id` | 2797 | 29 |  | CLASSROOM_BUILDING, TEACHING_SCHEDULE, TRAINING_CLASS |
| GET | `/api/admin/lectures/classrooms` | 2826 | 26 |  | CLASSROOM, CLASSROOM_BUILDING |
| POST | `/api/admin/lectures/classrooms` | 2852 | 39 |  | CLASSROOM |
| PUT | `/api/admin/lectures/classrooms/:id` | 2891 | 38 |  | CLASSROOM |
| DELETE | `/api/admin/lectures/classrooms/:id` | 2929 | 21 |  | CLASSROOM, TEACHING_SCHEDULE |
| GET | `/api/admin/lectures/buildings` | 2950 | 21 |  | CLASSROOM, CLASSROOM_BUILDING |
| POST | `/api/admin/lectures/buildings` | 2971 | 24 |  | CLASSROOM_BUILDING |
| PUT | `/api/admin/lectures/buildings/:code` | 2995 | 25 |  | CLASSROOM, CLASSROOM_BUILDING |
| DELETE | `/api/admin/lectures/buildings/:code` | 3020 | 22 |  | CLASSROOM, CLASSROOM_BUILDING |

### `src/ai-routes.js` (gắn dưới `/api/ai`)

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api/ai/health` | 199 | 45 |  |  |
| GET | `/api/ai/settings` | 244 | 4 | `requirePermission('AI_QUERY')` |  |
| PUT | `/api/ai/settings` | 248 | 34 | `requirePermission('AI_QUERY')` |  |
| GET | `/api/ai/ocr-settings` | 282 | 4 | `requirePermission('AI_SYNC')` |  |
| PUT | `/api/ai/ocr-settings` | 286 | 699 | `requirePermission('AI_SYNC')` | DOCUMENT, DOCUMENT_PAGE, LIBRARY_ITEM, USER |
| POST | `/api/ai/chat` | 985 | 3 | `requirePermission('AI_QUERY')` |  |
| POST | `/api/ai/feedback` | 988 | 12 | `requirePermission('AI_QUERY')` |  |
| GET | `/api/ai/study-book/:fileId` | 1000 | 45 | `requirePermission('AI_STUDY_BOOK')` | DOCUMENT |
| POST | `/api/ai/sync-all` | 1045 | 41 | `requirePermission('AI_SYNC')` | DOCUMENT |
| GET | `/api/ai/ocr-progress` | 1086 | 82 | `requirePermission('AI_SYNC')` | DOCUMENT, DOCUMENT_PAGE, OCR_JOB |
| GET | `/api/ai/ocr-progress/:fileId/file` | 1168 | 19 | `requirePermission('AI_SYNC')` |  |
| GET | `/api/ai/ocr-progress/:fileId/pages` | 1187 | 21 | `requirePermission('AI_SYNC')` | DOCUMENT_PAGE |
| PUT | `/api/ai/ocr-progress/:fileId/pages/:page` | 1208 | 92 | `requirePermission('AI_SYNC')` | DOCUMENT_PAGE |
| POST | `/api/ai/ocr-progress/:fileId/pages/:page/move` | 1300 | 39 | `requirePermission('AI_SYNC')` | DOCUMENT_PAGE |
| POST | `/api/ai/ocr-progress/recheck-all` | 1339 | 16 | `requirePermission('AI_SYNC')` |  |
| POST | `/api/ai/ocr-progress/cancel-all` | 1355 | 12 | `requirePermission('AI_SYNC')` |  |
| POST | `/api/ai/ocr-progress/:fileId/cancel` | 1367 | 15 | `requirePermission('AI_SYNC')` |  |
| POST | `/api/ai/ocr-progress/:fileId/recheck` | 1382 | 16 | `requirePermission('AI_SYNC')` |  |
| POST | `/api/ai/ocr-progress/:fileId/reread` | 1398 | 17 | `requirePermission('AI_SYNC')` |  |
| GET | `/api/ai/media/search` | 1415 | 12 | `requirePermission('AI_QUERY')` |  |

### `src/command-routes.js` (gắn dưới `/api/command`)

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api/command/overview` | 33 | 262 | `requirePermission('COMMAND_VIEW')` | ACCESS_LOG, APPROVAL_REQUEST, CLASSROOM, DIGITAL_LECTURE, DOCUMENT, DOCUMENT_REVISION_PROPOSAL, DOCUMENT_TYPE, PERMISSION, ROLE_PERMISSION, SECURITY_LEVEL, TEACHING_SCHEDULE, UNIT, USER, USER_PERMISSION, USER_ROLE |
| POST | `/api/command/security-ack` | 295 | 59 | `requirePermission('AUDIT_VIEW')` | ACCESS_LOG, USER |

### `src/giam-sat-routes.js` (gắn dưới `/api/system/services`)

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api/system/services/` | 36 | 5 | `requirePermission('AI_SYNC')` |  |
| POST | `/api/system/services/:name/retry` | 41 | 20 | `requirePermission('AI_SYNC')` |  |

### `src/lecture-extended-routes.js` (gắn dưới `/api/lectures`)

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api/lectures/:lectureId/quiz` | 17 | 46 |  | DIGITAL_LECTURE, LECTURE_QUIZ_QUESTION, USER_ROLE |
| POST | `/api/lectures/:lectureId/quiz` | 63 | 44 | `requireAuth` `requirePermission('LECTURE_QUIZ_MANAGE')` | DIGITAL_LECTURE, LECTURE_QUIZ_QUESTION |
| PUT | `/api/lectures/:lectureId/quiz/:questionId` | 107 | 34 | `requireAuth` `requirePermission('LECTURE_QUIZ_MANAGE')` | DIGITAL_LECTURE, LECTURE_QUIZ_QUESTION |
| DELETE | `/api/lectures/:lectureId/quiz/:questionId` | 141 | 21 | `requireAuth` `requirePermission('LECTURE_QUIZ_MANAGE')` | DIGITAL_LECTURE, LECTURE_QUIZ_QUESTION |
| POST | `/api/lectures/schedules/:scheduleId/quiz/:questionId/activate` | 162 | 20 | `requireAuth` `requirePermission('SCHEDULE_START')` | LECTURE_QUIZ_ATTEMPT |
| GET | `/api/lectures/faculty/:facultyUnitId` | 182 | 46 | `requireAuth` `requirePermission('LECTURE_VIEW')` | DIGITAL_LECTURE, SUBJECT, UNIT, USER, USER_ROLE |
| GET | `/api/lectures/schedules/monitor` | 228 | 40 | `requireAuth` `requirePermission('SCHEDULE_MONITOR_ALL')` | DIGITAL_LECTURE, LECTURE_QUIZ_ATTEMPT, LECTURE_QUIZ_QUESTION, SECURITY_LEVEL, SUBJECT, TEACHING_SCHEDULE, TRAINING_CLASS, UNIT, USER |
| PUT | `/api/lectures/schedules/:scheduleId/slide` | 268 | 20 | `requireAuth` `requirePermission('SCHEDULE_START')` | TEACHING_SCHEDULE |

### `src/lecture-routes.js` (gắn dưới `/api/lectures`)

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api/lectures/catalogs/subjects` | 144 | 18 |  | SUBJECT, UNIT |
| GET | `/api/lectures/catalogs/classes` | 162 | 15 |  | TRAINING_CLASS, UNIT |
| GET | `/api/lectures/catalogs/venues` | 177 | 18 |  | TEACHING_SCHEDULE |
| GET | `/api/lectures/` | 195 | 102 |  | DIGITAL_LECTURE, SECURITY_LEVEL, SUBJECT, TEACHING_SCHEDULE, TRAINING_CLASS, UNIT, USER |
| GET | `/api/lectures/next-code` | 297 | 13 | `requireAuth` `requirePermission('LECTURE_CREATE')` |  |
| GET | `/api/lectures/:id` | 310 | 61 |  | DIGITAL_LECTURE, SECURITY_LEVEL, SUBJECT, TEACHING_SCHEDULE, TRAINING_CLASS, UNIT, USER |
| POST | `/api/lectures/` | 371 | 66 | `requireAuth` `requirePermission('LECTURE_CREATE')` | DIGITAL_LECTURE |
| PUT | `/api/lectures/:id` | 437 | 88 | `requireAuth` `requirePermission('LECTURE_CREATE')` | DIGITAL_LECTURE |
| DELETE | `/api/lectures/:id` | 525 | 42 | `requireAuth` `requirePermission('LECTURE_DELETE')` | DIGITAL_LECTURE |
| POST | `/api/lectures/:id/discard-empty` | 567 | 20 | `requireAuth` `requirePermission('LECTURE_CREATE')` | DIGITAL_LECTURE, TEACHING_SCHEDULE |
| POST | `/api/lectures/:id/submit` | 587 | 29 | `requireAuth` `requirePermission('LECTURE_CREATE')` | DIGITAL_LECTURE |
| POST | `/api/lectures/:id/restore` | 616 | 34 | `requireAuth` `requirePermission('LECTURE_DELETE')` | DIGITAL_LECTURE |
| DELETE | `/api/lectures/:id/purge` | 650 | 76 | `requireAuth` `requirePermission('LECTURE_DELETE')` | DIGITAL_LECTURE, SCORM_TRACKING, TEACHING_HISTORY, TEACHING_SCHEDULE |
| POST | `/api/lectures/:id/approve` | 726 | 214 | `requireAuth` `requirePermission('LECTURE_APPROVE')` | DIGITAL_LECTURE, TEACHING_SCHEDULE |
| POST | `/api/lectures/:id/reject` | 940 | 76 | `requireAuth` `requirePermission('LECTURE_APPROVE')` | DIGITAL_LECTURE |
| GET | `/api/lectures/catalogs/rooms` | 1016 | 44 |  | CLASSROOM, TEACHING_SCHEDULE |
| POST | `/api/lectures/schedules/start` | 1060 | 172 | `requireAuth` `requirePermission('SCHEDULE_START')` | CLASSROOM, DIGITAL_LECTURE, TEACHING_SCHEDULE |
| PUT | `/api/lectures/schedules/:id/progress` | 1232 | 96 | `requireAuth` `requirePermission('SCHEDULE_START')` | DIGITAL_LECTURE, TEACHING_SCHEDULE |
| POST | `/api/lectures/schedules/:id/end` | 1328 | 22 | `requireAuth` `requirePermission('SCHEDULE_START')` |  |
| POST | `/api/lectures/schedules/:id/force-end` | 1350 | 27 | `requireAuth` |  |
| GET | `/api/lectures/schedules/live` | 1377 | 101 | `requireAuth` | CLASSROOM_BUILDING, DIGITAL_LECTURE, SUBJECT, TEACHING_SCHEDULE, TRAINING_CLASS, UNIT, USER |
| GET | `/api/lectures/radar/overview` | 1478 | 151 | `requireAuth` | CLASSROOM, DIGITAL_LECTURE, TEACHING_SCHEDULE, TRAINING_CLASS, USER |
| GET | `/api/lectures/radar/floor-plan` | 1629 | 125 | `requireAuth` | CLASSROOM, DIGITAL_LECTURE, TEACHING_SCHEDULE, TRAINING_CLASS, USER |
| GET | `/api/lectures/radar/rooms/:roomId/detail` | 1754 | 94 | `requireAuth` | CLASSROOM, DIGITAL_LECTURE, SUBJECT, TEACHING_SCHEDULE, TRAINING_CLASS, UNIT, USER |
| POST | `/api/lectures/radar/rooms/:roomId/maintenance` | 1848 | 45 | `requireAuth` | CLASSROOM |
| GET | `/api/lectures/schedules/history` | 1893 | 71 | `requireAuth` `requirePermission('LECTURE_VIEW')` | DIGITAL_LECTURE, SUBJECT, TEACHING_SCHEDULE, TRAINING_CLASS, UNIT, USER |
| GET | `/api/lectures/schedules/:id` | 1964 | 35 | `requireAuth` `requirePermission('LECTURE_VIEW')` | DIGITAL_LECTURE, TEACHING_SCHEDULE, TRAINING_CLASS |
| POST | `/api/lectures/schedules/:id/scorm/commit` | 1999 | 56 | `requireAuth` `requirePermission('SCHEDULE_START')` | DIGITAL_LECTURE, TEACHING_SCHEDULE |
| GET | `/api/lectures/schedules/:id/scorm/tracking` | 2055 | 87 | `requireAuth` `requirePermission('LECTURE_VIEW')` | SCORM_TRACKING, TEACHING_SCHEDULE |

### `src/lecture-sandbox.js`

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/bai/:ticket/*path` | 82 | 40 |  |  |

### `src/library-routes.js`

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/categories` | 575 | 40 |  | DOCUMENT, LIBRARY_CATEGORY, LIBRARY_ITEM |
| POST | `/categories` | 615 | 2 | `requireAuth` `requirePermission('LIB_CATEGORY_MANAGE')` |  |
| PUT | `/categories/:categoryId` | 617 | 2 | `requireAuth` `requirePermission('LIB_CATEGORY_MANAGE')` |  |
| DELETE | `/categories/:categoryId` | 619 | 18 | `requireAuth` `requirePermission('LIB_CATEGORY_MANAGE')` | LIBRARY_CATEGORY, LIBRARY_ITEM, LIBRARY_PROPOSAL |
| GET | `/` | 637 | 57 |  | LIBRARY_FAVORITE |
| GET | `/trash` | 694 | 30 | `requireAuth` `requirePermission('LIB_TRASH_VIEW')` | DOCUMENT, DOCUMENT_REVISION_PROPOSAL, LIBRARY_ITEM, LIBRARY_PROPOSAL, USER |
| DELETE | `/trash` | 724 | 17 | `requireAuth` `requirePermission('LIB_PURGE')` |  |
| POST | `/parse` | 741 | 7 | `parseLimiter` `requireAuth` `requirePermission('LIB_PARSE')` `upload` `validateUploadedPdf` | DOCUMENT, LIBRARY_ITEM |
| GET | `/stats` | 748 | 241 |  | DOCUMENT, LIBRARY_BOOKMARK, LIBRARY_CATEGORY, LIBRARY_FAVORITE, LIBRARY_READING, UNIT, USER |
| GET | `/reading` | 989 | 23 | `requireAuth` | LIBRARY_READING |
| GET | `/favorites` | 1012 | 12 | `requireAuth` | LIBRARY_FAVORITE |
| POST | `/:fileId/view` | 1024 | 27 |  | DOCUMENT, LIBRARY_ITEM |
| POST | `/:fileId/favorite` | 1051 | 35 | `requireAuth` | LIBRARY_FAVORITE |
| GET | `/:fileId/bookmarks` | 1086 | 16 | `requireAuth` | LIBRARY_BOOKMARK |
| PUT | `/:fileId/bookmarks` | 1102 | 44 | `requireAuth` | LIBRARY_BOOKMARK |
| DELETE | `/:fileId/bookmarks/:pageNumber` | 1146 | 18 | `requireAuth` | LIBRARY_BOOKMARK |
| GET | `/:fileId/reading` | 1164 | 6 | `requireAuth` | LIBRARY_READING |
| PUT | `/:fileId/reading` | 1170 | 33 | `requireAuth` | LIBRARY_READING |
| DELETE | `/:fileId/reading` | 1203 | 15 | `requireAuth` | LIBRARY_READING |
| GET | `/proposals/:proposalId/cover` | 1218 | 16 | `requireAuth` | DOCUMENT_REVISION_PROPOSAL, LIBRARY_ITEM, LIBRARY_PROPOSAL |
| GET | `/:fileId/cover` | 1234 | 20 |  | DOCUMENT, LIBRARY_ITEM |
| GET | `/:fileId` | 1254 | 15 |  |  |
| POST | `/` | 1269 | 79 | `requireAuth` `requirePermission('LIB_UPLOAD')` `validateUploadedPdf` | DOCUMENT, LIBRARY_ITEM |
| PUT | `/:fileId` | 1348 | 93 | `requireAuth` `requirePermission('LIB_EDIT')` `validateUploadedPdf` | DOCUMENT, DOCUMENT_REVISION_PROPOSAL, LIBRARY_ITEM, USER |
| DELETE | `/:fileId` | 1441 | 16 | `requireAuth` `requirePermission('LIB_DELETE')` |  |
| POST | `/:fileId/restore` | 1457 | 19 | `requireAuth` `requirePermission('LIB_RESTORE')` | DOCUMENT |
| DELETE | `/:fileId/purge` | 1476 | 23 | `requireAuth` `requirePermission('LIB_PURGE')` |  |

### `src/password-routes.js`

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api/auth/password-status` | 27 | 8 | `requireAuth` |  |
| POST | `/api/auth/change-default-password` | 35 | 33 | `requireAuth` | USER |

### `src/perf-timing.js`

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/traces` | 351 | 4 |  |  |
| GET | `/traces/:id` | 355 | 5 |  |  |
| GET | `/steps` | 360 | 1 |  |  |
| GET | `/background` | 361 | 1 |  |  |
| GET | `/system` | 362 | 8 |  |  |

### `src/pin-routes.js`

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| POST | `/api/admin/users/:userId/pin/generate` | 18 | 14 | `requireAuth` |  |
| GET | `/api/user/check-new-pin` | 32 | 11 | `requireAuth` | PIN_DELIVERY |
| GET | `/api/user/pin-status` | 43 | 9 | `requireAuth` |  |
| GET | `/api/user/my-pin` | 52 | 14 | `requireAuth` |  |
| POST | `/api/user/my-pin/reveal` | 66 | 77 | `requireAuth` `pinRevealLimiter` | USER_FINGERPRINT |

### `src/quick-login.js`

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| GET | `/api/auth/quick-accounts` | 24 | 23 |  | OPENJSON, USER |

### `src/scorm-package-routes.js` (gắn dưới `/api/lectures`)

| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |
|---|---|---:|---:|---|---|
| POST | `/api/lectures/:lectureId/scorm/upload` | 587 | 4 | `upload` `requireAuth` `requirePermission('LECTURE_CREATE')` `createUploadHandler('SCORM', 'scorm')` |  |
| POST | `/api/lectures/:lectureId/html5/upload` | 591 | 4 | `upload` `requireAuth` `requirePermission('LECTURE_CREATE')` `createUploadHandler('HTML5', 'html5')` |  |
| POST | `/api/lectures/:lectureId/pdf/upload` | 595 | 23 | `upload` `requireAuth` `requirePermission('LECTURE_CREATE')` `uploadPdf` `handlePdfUpload` |  |
| GET | `/api/lectures/:lectureId/pdf` | 618 | 3 |  |  |
| GET | `/api/lectures/:lectureId/content-ticket` | 621 | 4 |  |  |
| GET | `/api/lectures/:lectureId/modes` | 625 | 44 |  |  |

## 3. Lớp gác chung (áp cho mọi route, nằm ở `server.js`)

- `server.js:220` · `/api` · hàm `chuanHoaPhanHoi`
- `server.js:311` · `/api` · globalLimiter
- `server.js:312` · `/api/auth/login` · loginLimiter
- `server.js:313` · `/api/fingerprint/scan` · fingerprintLimiter
- `server.js:314` · `/api/fingerprint/enroll` · fingerprintLimiter
- `server.js:315` · `/api/auth/fingerprint/verify` · fingerprintLimiter
- `server.js:322` · `/api` · hàm `phatTepNenSan`
- `server.js:730` · `/api` · async function xacThucPhien(req, res, next
- `server.js:921` · `/api` · approvalInterceptor
- `server.js:1891` · `/api/admin/perf` · requireAuth, perfTiming.monitorRouter(getPool
- `server.js:4825` · `/api/ai` · requireAuth, aiLimiter, require('./src/ai-routes'
- `server.js:4867` · `/api/command` · requireAuth, require('./src/command-routes'

## 4. Cách đọc nhanh

- Đăng nhập, phiên, vân tay, xem/tải file, tải lên: nằm trong `server.js` (tìm theo đường dẫn ở mục 2).
- Quản trị, phân quyền, duyệt: `src/admin-routes.js`, `src/approval-workflow.js`.
- Bài giảng/lớp học: `src/lecture-routes.js`, `src/lecture-extended-routes.js`, `src/scorm-package-routes.js`.
- Thư viện số: `src/library-routes.js`. Hỏi đáp AI: `src/ai-routes.js`. Đọc ngầm OCR: `src/ocr-queue.js`.
- Tên bảng CSDL: xem `backend/migrations/` và `docs/architecture/SYSTEM_ARCHITECTURE.md` mục 6.
