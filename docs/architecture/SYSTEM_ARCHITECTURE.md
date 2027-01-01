# KIẾN TRÚC TOÀN BỘ HỆ THỐNG — TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB

> **Bảo mật:** Cấp Trường Quân sự Quân khu 7  
> **Phiên bản kiến trúc:** v3.8-ENTERPRISE (Dual-Platform Desktop & iPadOS, React 18 + TS SPA, Express 5 Gateway, AI RAG & ZKTeco Biometric Engine)  
> **Ngày cập nhật:** 23/12/2026  

---

## MỤC LỤC
1. [Tổng Quan Hệ Thống](#1-tổng-quan-hệ-thống)
2. [Sơ Đồ Kiến Trúc Hệ Thống (System Architecture Diagram)](#2-sơ-đồ-kiến-trúc-hệ-thống)
3. [Sơ Đồ Cấu Trúc Mã Nguồn (Source Code Architecture)](#3-sơ-đồ-cấu-trúc-mã-nguồn)
4. [Mô Hình Phân Quyền & Bảo Mật Đa Tầng (Security & Clearance Model)](#4-mô-hình-phân-quyền--bảo-mật-đa-tầng)
5. [Sơ Đồ Luồng Dữ Liệu Nghiệp Vụ (Data Flow Sequence Diagrams)](#5-sơ-đồ-luồng-dữ-liệu-nghiệp-vụ)
6. [Sơ Đồ Cơ Sở Dữ Liệu (Database ERD & Schema)](#6-sơ-đồ-cơ-sở-dữ-liệu)
7. [Kiến Trúc Trợ Lý AI Tác Chiến & Văn Thư (boxchat Agentic RAG)](#7-kiến-trúc-trợ-lý-ai-tác-chiến--văn-thư-boxchat-agentic-rag)
8. [Kiến Trúc Xác Thực Sinh Trắc Học Vân Tay (ZKTeco ZK9500 Biometric Engine)](#8-kiến-trúc-xác-thực-sinh-trắc-học-vân-tay-zkteco-zk9500-biometric-engine)
9. [Danh Mục API Endpoints Chuẩn OpenAPI 3.0 / Swagger](#9-danh-mục-api-endpoints-chuẩn-openapi-30--swagger)
10. [Hướng Dẫn Triển Khai & Vận Hành (Operations Runbook)](#10-hướng-dẫn-triển-khai--vận-hành)
11. [Kiến Trúc Trung Tâm Kiểm Toán & Giám Sát An Ninh SOC (Security Audit Log Engine)](#11-kiến-trúc-trung-tâm-kiểm-toán--giám-sát-an-ninh-soc)
12. [Kiến Trúc Bảng Phân Cấp Đơn Vị Quân Khu Đa Tầng (Military Unit Hierarchy & Command Tree Engine)](#12-kiến-trúc-bảng-phân-cấp-đơn-vị-quân-khu-đa-tầng)
13. [Đặc Tả Kỹ Thuật Mô-đun Xuất Báo Cáo Kiểm Toán Quân Đội Dạng Excel (Military Audit Reporting Engine)](#13-đặc-tả-kỹ-thuật-mô-đun-xuất-báo-cáo-kiểm-toán-quân-đội-dạng-excel)
14. [Kiến Trúc Giao Diện Kép Đa Nền Tảng (Dual-Platform Desktop & iPadOS Touch UI Engine)](#14-kiến-trúc-giao-diện-kép-đa-nền-tảng-dual-platform-desktop--ipados-touch-ui-engine)
15. [Phân Hệ Quản Lý Tài Liệu Đơn Vị Trực Thuộc (MyUnitPage) & Chuẩn Hóa Danh Xưng Thư Viện Số](#15-phân-hệ-quản-lý-tài-liệu-đơn-vị-trực-thuộc-myunitpage--chuẩn-hóa-danh-xưng-thư-viện-số)
16. [Kiến Trúc Giao Diện Tự Thích Ứng Chống Bể Layout Mọi Mức Phóng To (Adaptive Zoom-Proof Layout Engine)](#16-kiến-trúc-giao-diện-tự-thích-ứng-chống-bể-layout-mọi-mức-phóng-to-adaptive-zoom-proof-layout-engine)
17. [Kiến Trúc Phân Hệ Giám Sát Phiên Đang Trực Tuyến (Active Online Sessions Real-time Monitoring Engine)](#17-kiến-trúc-phân-hệ-giám-sát-phiên-đang-trực-tuyến-active-online-sessions-real-time-monitoring-engine)
18. [Kiến Trúc Thùng Rác Tài Liệu Tác Chiến & Khôi Phục Dữ Liệu An Toàn 2 Bước (Tactical Trash Bin & Double-Safety Recovery Engine)](#18-kiến-trúc-thùng-rác-tài-liệu-tác-chiến--khôi-phục-dữ-liệu-an-toàn-2-bước-tactical-trash-bin--double-safety-recovery-engine)
19. [Kiến Trúc Quản Lý Phân Quyền Nâng Cao & Kéo Thả Thứ Tự Trực Quan (Granular Permissions, Subgroups & Drag-and-Drop Order Engine)](#19-kiến-trúc-quản-lý-phân-quyền-nâng-cao--kéo-thả-thứ-tự-trực-quan-granular-permissions-subgroups--drag-and-drop-order-engine)
20. [Kiến Trúc Header AI Slide-Over Drawer & Khám Phá Hệ Thống Tự Động (Header AI Drawer & Guided Tour Engine)](#20-kiến-trúc-header-ai-slide-over-drawer--khám-phá-hệ-thống-tự-động-header-ai-drawer--guided-tour-engine)
21. [Kiến Trúc Đồng Bộ Thời Gian Thực & Cơ Chế Chốt Chặn Lệch Giờ Máy Trạm (Clock Authority Engine)](#21-kiến-trúc-đồng-bộ-thời-gian-thực--cơ-chế-chốt-chặn-lệch-giờ-máy-trạm-clock-authority-engine)
22. [Kiến Trúc Xác Thực Sinh Trắc Học Vân Tay Quản Trị Viên 2FA (Admin 2FA ZK9500 Hardware Guard)](#22-kiến-trúc-xác-thực-sinh-trắc-học-vân-tay-quản-trị-viên-2fa-admin-2fa-zk9500-hardware-guard)
23. [Kiến Trúc Đánh Dấu Bản Quyền Động Chống Chụp Màn Hình (Dynamic Military Watermark Engine)](#23-kiến-trúc-đánh-dấu-bản-quyền-động-chống-chụp-màn-hình-dynamic-military-watermark-engine)
24. [Kiến Trúc Giới Hạn Truy Cập IP Quản Trị & Điều Tốc Lỗi 403 (Admin IP Whitelist & Toast Throttle Engine)](#24-kiến-trúc-giới-hạn-truy-cập-ip-quản-trị--điều-tốc-lỗi-403-admin-ip-whitelist--toast-throttle-engine)
25. [Kiến Trúc Kiểm Tra Trùng Lặp & Bóc Tách Văn Kiện PDF (PDF Deduplication SHA-256 & Smart Ingestion Engine)](#25-kiến-trúc-kiểm-tra-trùng-lặp--bóc-tách-văn-kiện-pdf-pdf-deduplication-sha-256--smart-ingestion-engine)
26. [Quy Chuẩn Vận Hành AI Agent & Sổ Tay Khắc Phục Sự Cố (Agent Guidelines & Troubleshooting Engine)](#26-quy-chuẩn-vận-hành-ai-agent--sổ-tay-khắc-phục-sự-cố-agent-guidelines--troubleshooting-engine)
27. [Kiến Trúc Lá Chắn Chống Chụp Màn Hình & Cảnh Báo An Ninh Tác Chiến (Anti-Screenshot Security Shield & Real-Time SOC Alert Engine)](#27-kiến-trúc-lá-chắn-chống-chụp-màn-hình--cảnh-báo-an-ninh-tác-chiến-anti-screenshot-security-shield--real-time-soc-alert-engine)
28. [Kiến Trúc Hàng Đợi Phê Duyệt Tích Hợp Đa Nhiệm & Luồng Đề Xuất Chuẩn Hóa Văn Bản (Unified Approval Queue & Document Revision Proposal Engine)](#28-kiến-trúc-hàng-đợi-phê-duyệt-tích-hợp-đa-nhiệm--luồng-đề-xuất-chuẩn-hóa-văn-bản-unified-approval-queue--document-revision-proposal-engine)
29. [Chuẩn Hóa Phân Cấp & Thứ Tự Danh Mục Đơn Vị Ban Hành Quân Sự (Military Issuing Unit Hierarchy & Priority Order Engine)](#29-chuẩn-hóa-phân-cấp--thứ-tự-danh-mục-đơn-vị-ban-hành-quân-sự-military-issuing-unit-hierarchy--priority-order-engine)
30. [Kiến Trúc Quy Trình Số Hóa Chia Đôi Màn Hình & Trình Xem Trước Cục Bộ (Split-Pane Digitization & Local Preview Engine)](#30-kiến-trúc-quy-trình-số-hóa-chia-đôi-màn-hình--trình-xem-trước-cục-bộ-split-pane-digitization--local-preview-engine)
31. [Kiến Trúc Phân Cấp Phê Duyệt Chỉ Huy & Bảng Giám Sát Tiến Độ Phòng Ban Nhà Trường](#31-kiến-trúc-phân-cấp-phê-duyệt-chỉ-huy--bảng-giám-sát-tiến-độ-phòng-ban-nhà-trường)
32. [Kiến Trúc Phân Hệ Bài Giảng Số & Gói Học Liệu Tương Tác SCORM / HTML5](#32-kiến-trúc-phân-hệ-bài-giảng-số--gói-học-liệu-tương-tác-scorm--html5-digital-lecture--scormhtml5-engine)
33. [Kiến Trúc Hệ Thống Thiết Kế UI/UX Chuẩn Kỹ Sư & Khối Thiết Kế QK7](#33-kiến-trúc-hệ-thống-thiết-kế-uiux-chuẩn-kỹ-sư--khối-thiết-kế-qk7)
34. [Kiến Trúc Phân Hệ Giảng Đường, Thừa Kế Đơn Vị Con & Phân Tách PDF Bài Giảng (v1.8.1 - v1.8.2)](#34-kiến-trúc-phân-hệ-giảng-đường-thừa-kế-đơn-vị-con--phân-tách-pdf-bài-giảng-v181---v182)
35. [Kiến Trúc Vòng Đọc Tài Liệu Tương Phản Cao & Quản Trị Mặt Bằng Giảng Đường Toàn Diện (v1.8.3)](#35-kiến-trúc-vòng-đọc-tài-liệu-tương-phản-cao--quản-trị-mặt-bằng-giảng-đường-toàn-diện-v183)
36. [Kiến Trúc Bảng Đo Hiệu Năng Từng Bước (v1.8.13)](#36-kiến-trúc-bảng-đo-hiệu-năng-từng-bước-v1813)
37. [Kiến Trúc Phân Hệ Thư Viện Số, Phòng Đọc 3D & Tương Tác Độc Giả (v1.8.21 – v1.8.27)](#37-kiến-trúc-phân-hệ-thư-viện-số-phòng-đọc-3d--tương-tác-độc-giả-v1821--v1827)
38. [Kiến Trúc Mã PIN Xem Lại Bằng Vân Tay (v1.8.26)](#38-kiến-trúc-mã-pin-xem-lại-bằng-vân-tay-v1826)
39. [Chat Hỏi Đáp Văn Bản: Theo Mục, Giữ Mạch & Cài Đặt AI](#39-chat-hỏi-đáp-văn-bản-theo-mục-giữ-mạch--cài-đặt-ai)

---

## 1. Tổng Quan Hệ Thống

**TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB** là nền tảng quản trị và lưu trữ tài liệu số tập trung, phục vụ công tác chỉ huy, tham mưu tác chiến và văn thư hành chính trong toàn Quân Khu 7. Hệ thống tích hợp toàn diện trí tuệ nhân tạo và công nghệ sinh trắc học phần cứng theo các trụ cột cốt lõi:

* **Ứng Dụng Đơn Trang Chuẩn (SPA React 18 + TypeScript + Ant Design):** Toàn bộ giao diện được nạp qua duy nhất 1 vỏ bọc `index.html`, sử dụng cơ chế Auto-Discovery Routing qua `import.meta.glob`, không tải lại trang, bảo lưu trạng thái xác thực và trải nghiệm mượt mà với tông màu Xanh Lục Quân chủ đạo (`#166534` Light / `#10b981` Dark).
* **Kiến Trúc Giao Diện Kép Đa Nền Tảng (Dual-Platform PC & iPad Air M4 Touch UI):** Tương thích tối ưu cả Máy tính để bàn (Widescreen 16:9) và máy tính bảng iPad Air M4 (11-inch & 13-inch) với cơ chế `DeviceModeContext`, cho phép chuyển đổi chế độ xem tức thì. Trên iPadOS hỗ trợ vuốt chạm chuẩn Apple HIG (Touch Target ≥ 44×44px); trên Desktop PC sử dụng cụm nút bấm chuyển trang màu sắc chuyên biệt (`Đăng tải`, `Trung tâm thư viện số`, `Đơn vị của tôi`, `Quản trị`) ổn định, loại bỏ hiệu ứng viên thuốc trượt để ngăn ngừa triệt để lỗi nhảy giao diện.
* **Chuẩn Hóa Danh Xưng "Trung Tâm Thư Viện Số" & Phân Hệ "Đơn Vị Của Tôi":** Chuẩn hóa toàn bộ nhãn giao diện từ "Portal" thành "Trung tâm thư viện số", đồng thời cung cấp phân hệ `/my-unit` hỗ trợ các cơ quan, đơn vị trực thuộc Quân Khu 7 tra cứu, lưu trữ và khai thác tài liệu nội bộ chuyên biệt.
* **Kiểm Soát Độ Mật 5 Cấp Nghiêm Ngặt:** Ngăn chặn tuyệt đối việc rò rỉ thông tin quân sự (từ Cấp 1 - Công khai đến Cấp 5 - Tuyệt mật), thực thi kiểm soát tại cả 3 tầng: UI Guard, Gateway Middleware và SQL Server Database Constraint.
* **Xác Thực Sinh Trắc Học Vân Tay Quang Học 2FA:** Tích hợp máy quét phần cứng chuyên dụng **ZKTeco ZK9500** (500 DPI, kết nối USB) kết hợp Local Hardware Agent (`:9001`) và WebSocket Gateway. Bắt buộc quét vân tay khi truy cập văn bản Cấp 3 (Mật), Cấp 4 (Tối Mật) và Cấp 5 (Tuyệt Mật), cấp `fingerprint_token` (JWT hiệu lực 5 phút) chống giả mạo danh tính. Giao diện thu thập vân tay 3 bước tích hợp vector Touch ID trực quan và cơ chế lọc lỗi nhảy gián đoạn.
* **Trợ Lý AI Tác Chiến & Văn Thư (Citation-Grounded Agentic RAG):** Microservice Python FastAPI (`:8001`) kết hợp kho vector Qdrant cục bộ, tự động trích xuất nội dung văn kiện PDF, tìm kiếm ngữ nghĩa, trả lời câu hỏi kèm trích dẫn số trang chính xác, tự động biên soạn cẩm nang học tập tác chiến (`study-book`) và có cơ chế **Smart SQL Fallback** đảm bảo hệ thống vận hành 100% không gián đoạn kể cả khi microservice AI đang bảo trì.
* **Toàn Vẹn Dữ Liệu & Kiểm Toán 24/7:** Tính toán mã băm SHA-256 cho mọi tệp tin lưu trữ và ghi vết kiểm toán toàn diện (`ACCESS_LOG`) mọi thao tác (Đăng nhập, Xem, Tải về, Quét vân tay, Hỏi AI, Cập nhật, Xóa).

---

## 2. Sơ Đồ Kiến Trúc Hệ Thống

```mermaid
graph TB
    subgraph CLIENT_TIER ["1. TẦNG NGƯỜI DÙNG & PHẦN CỨNG CLIENT"]
        Officer["Sĩ quan / Cán bộ<br/>(Cấp 1 - 3)"]
        Commander["Chỉ huy / Trưởng phòng<br/>(Cấp 4)"]
        AdminHigh["Thủ trưởng / Quản trị<br/>(Cấp 5)"]
        
        ScannerHardware["Máy quét vân tay quang học<br/>ZKTeco ZK9500 (USB 500 DPI)"]
        LocalAgent["Local Fingerprint Agent<br/>(:9001 HTTP & WS Client)<br/>agent.py + zk_service.py"]
        BrowserApp["Trình Duyệt Web Quân Sự<br/>(Máy Tính Bàn / iPad Air M4 iPadOS<br/>Safari, Chrome, Cốc Cốc)"]

        Officer & Commander & AdminHigh --> BrowserApp
        ScannerHardware -->|USB Driver| LocalAgent
        BrowserApp <-->|GET /device-id, /enroll-status| LocalAgent
    end

    subgraph PRESENTATION_TIER ["2. TẦNG GIAO DIỆN REACT 18 + ANT DESIGN (DUAL-PLATFORM)"]
        SingleHTML["index.html<br/>(Vỏ nạp duy nhất)"]
        AppRouter["React Router (useRoutes)<br/>Auto-Discovery Routing"]
        DeviceModeComp["DeviceModeSwitch & Context<br/>(Desktop PC Widescreen vs iPad Touch UI)"]
        HeaderComp["Header Bar Navigation<br/>(PC: Nút Chuyển Màu Sắc | iPad: Segmented Glider)"]
        
        LoginPage["/login (Xác thực quân nhân)"]
        PortalPage["/portal (Trung tâm thư viện số)"]
        MyUnitPage["/my-unit (Đơn vị của tôi)"]
        DeskPage["/document-desk (Bàn làm việc văn thư)"]
        AdminDashboard["/admin-dashboard (Bảng điều khiển QTV)"]
        UsersPage["/users (Quản lý quân nhân & cấp bậc)"]
        
        AIChatWidgetComp["AIChatWidget<br/>(Trợ lý AI nổi, Markdown, LaTeX, Citations)"]
        FpModals["FingerprintScanModal & FingerprintEnrollModal<br/>(Animation Touch ID Vector 3 bước)"]
        SecurityAuditLogComp["SecurityAuditLog (Trung Tâm SOC)<br/>(Live Monitor, 4 KPI, Filter Pills, Deep JSON Drawer)"]
        UnitTreeComp["UnitTreeTable (Cây Đơn Vị)<br/>(Command Hierarchy, 6 Tiers, Orphan Safe)"]
        ExcelExportTool["exportAuditReportExcel<br/>(ExcelJS Báo Cáo Quân Đội .xlsx)"]

        BrowserApp --> SingleHTML
        SingleHTML --> AppRouter
        AppRouter --> HeaderComp
        HeaderComp -.-> DeviceModeComp
        AppRouter --> LoginPage & PortalPage & MyUnitPage & DeskPage & AdminDashboard & UsersPage
        PortalPage & MyUnitPage & DeskPage & AdminDashboard -.-> AIChatWidgetComp
        PortalPage & MyUnitPage & DeskPage & UsersPage -.-> FpModals
        AdminDashboard -.-> SecurityAuditLogComp & UnitTreeComp
        SecurityAuditLogComp -.-> ExcelExportTool
    end

    subgraph GATEWAY_TIER ["3. TẦNG MÁY CHỦ EXPRESS GATEWAY (:8000)"]
        ExpressStatic["Static Server & SPA Fallback<br/>(public/index.html & assets/)"]
        AuthSecMiddleware["Auth & Clearance Middleware<br/>(JWT Bearer, X-User-Id, X-Clearance)"]
        BiometricBridge["WebSocket Server /ws/fingerprint<br/>(Quản lý pool ZK9500 Agents)"]
        AIRouterProxy["AI Gateway Router (/api/ai/*)<br/>(Proxy sang :8001 + Smart SQL Fallback)"]
        CoreAPIRouter["Core API Router<br/>(/api/documents, /api/admin, /api/auth)"]
        AuditLoggingEngine["Audit Logging Engine<br/>(Ghi vết ACCESS_LOG)"]

        AppRouter -->|REST Calls| AuthSecMiddleware
        LocalAgent <-->|WebSocket Connection| BiometricBridge
        AuthSecMiddleware --> CoreAPIRouter
        AuthSecMiddleware --> AIRouterProxy
        CoreAPIRouter --> AuditLoggingEngine
    end

    subgraph AI_MICROSERVICE_TIER ["4. TẦNG TRỢ LÝ AI TÁC CHIẾN (:8001 - FastAPI)"]
        FastAPIServer["FastAPI Server (:8001)<br/>boxchat/main.py"]
        AgentTutor["Agent Tutor<br/>(RAG Agentic Logic & Think Process)"]
        PDFProcessor["PDF Processor<br/>(Trích xuất text & metadata trang)"]
        StudyBookGen["Study Book Generator<br/>(Biên soạn giáo trình & trắc nghiệm)"]
        MediaTimeline["Media Timeline Manager<br/>(Dòng thời gian sự kiện quân sự)"]
        HybridVectorStore["Hybrid Vector Store<br/>(Qdrant Local Engine)"]

        AIRouterProxy -->|HTTP POST/GET| FastAPIServer
        FastAPIServer --> AgentTutor & StudyBookGen & MediaTimeline
        AgentTutor & StudyBookGen --> HybridVectorStore
        PDFProcessor -->|Nạp chunk tài liệu| HybridVectorStore
    end

    subgraph STORAGE_TIER ["5. TẦNG LƯU TRỮ VẬT LÝ & DỮ LIỆU"]
        MSSQLDB[("SQL Server: QK7_ThuVienSo<br/>- USER, ROLE, PERMISSION<br/>- USER_FINGERPRINT (Mã hóa AES-256-GCM)<br/>- DOCUMENT, DOCUMENT_TYPE<br/>- UNIT, SECURITY_LEVEL<br/>- ACCESS_LOG")]
        DiskStorage[("Kho Tệp PDF Vật Lý<br/>backend/uploads/<br/>(Lưu theo YYYY/MM/ & SHA-256)")]
        VectorStorage[("Kho Vector Embedding Qdrant<br/>boxchat/local_storage/qdrant_data/")]

        CoreAPIRouter -->|Truy vấn & Phân quyền| MSSQLDB
        CoreAPIRouter -->|Lưu & Đọc tệp PDF| DiskStorage
        AIRouterProxy -.->|Smart SQL Fallback khi :8001 offline| MSSQLDB
        AuditLoggingEngine -->|Ghi nhật ký hệ thống| MSSQLDB
        FastAPIServer -->|Đọc file phân tích| DiskStorage
        HybridVectorStore -->|Lưu & Tra cứu vector| VectorStorage
    end

    classDef client fill:#1e293b,stroke:#3b82f6,stroke-width:2px,color:#fff;
    classDef front fill:#0f172a,stroke:#10b981,stroke-width:2px,color:#fff;
    classDef gate fill:#064e3b,stroke:#34d399,stroke-width:2px,color:#fff;
    classDef ai fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#fff;
    classDef store fill:#450a0a,stroke:#f43f5e,stroke-width:2px,color:#fff;

    class Officer,Commander,AdminHigh,ScannerHardware,LocalAgent,BrowserApp client;
    class SingleHTML,AppRouter,LoginPage,PortalPage,DeskPage,AdminDashboard,UsersPage,AIChatWidgetComp,FpModals,SecurityAuditLogComp,UnitTreeComp,ExcelExportTool front;
    class ExpressStatic,AuthSecMiddleware,BiometricBridge,AIRouterProxy,CoreAPIRouter,AuditLoggingEngine gate;
    class FastAPIServer,AgentTutor,PDFProcessor,StudyBookGen,MediaTimeline,HybridVectorStore ai;
    class MSSQLDB,DiskStorage,VectorStorage store;
```

---

## 3. Sơ Đồ Cấu Trúc Mã Nguồn

```text
qk7-datahub/
├── package.json                            # Điều phối kịch bản khởi chạy toàn hệ thống
├── README.md                               # Sổ tay hướng dẫn khởi động nhanh
├── docs/                                   # Tài liệu: architecture/, guides/, security/, design/, CHANGELOG.md
├── setup/                                  # Mọi tệp cài đặt (xem setup/README.md)
│
├── backend/                                # 🟢 MÁY CHỦ BACKEND EXPRESS 5 & WEBSOCKET GATEWAY
│   ├── server.js                           # Entry point Express Gateway (:8000), SPA Fallback, Biometric APIs
│   ├── swagger.js                          # Đặc tả OpenAPI 3.0 / Swagger UI (/api-docs)
│   ├── package.json                        # Cấu hình dependencies backend
│   │
│   ├── src/                                # LOGIC NGHIỆP VỤ BACKEND
│   │   ├── db.js                           # Kết nối và quản lý Connection Pool Microsoft SQL Server
│   │   ├── admin-routes.js                 # Toàn bộ API nghiệp vụ quản trị CRUD (Users, Roles, Units, Permissions...)
│   │   ├── ai-routes.js                    # Cổng giao tiếp với boxchat (:8001) & Smart SQL Fallback
│   │   ├── ai-article.js                   # Trả thẳng từ SQL câu hỏi "Điều N" / "mục II" (qua kiểm tra cấp mật + vân tay)
│   │   ├── ai-sections.js                  # Nhận diện mục lớn La Mã (I..XX) trong chữ OCR, sửa số đọc hỏng ("HI." -> III)
│   │   ├── ai-followup.js                  # Hỏi tiếp: liệt kê tài liệu theo người ký, "xem thêm", giữ mạch 20 lượt
│   │   ├── ai-facts.js                     # Lấy thẳng từ chữ đã đọc: số hiệu, loại văn bản, cơ quan ban hành, địa danh, số trang...
│   │   ├── ai-semantic.js                  # Hiểu ý câu hỏi bằng model nhúng bge-m3 theo câu mẫu trong ai-intents.json
│   │   ├── ai-chat-log.js                  # Ghi mọi câu hỏi và câu trả lời của chat (chat-YYYY-MM-DD.jsonl)
│   │   ├── ai-settings.js                  # Cài đặt AI (tự động theo máy / tự chỉnh), lưu backend/config/ai-settings.json
│   │   ├── ai-timing.js                    # Ghi thời gian trả lời chat vào backend/logs/thoi-gian-chat.log
│   │   ├── ocr-queue.js                    # Hàng đợi đọc toàn văn ngầm (xếp, chạy, hủy việc đang chờ)
│   │   ├── ai-clause.js                    # Trả lời theo điều khoản, ép model viết theo JSON có mã nguồn
│   │   ├── ai-messages.js                  # Câu báo "không đủ dữ liệu", "chưa được mở khoá", gợi ý số hiệu gần giống
│   │   ├── ai-reranker.js                  # Gọi reranker-service (:8004), mặc định tắt
│   │   ├── ai-internal-key.js              # Khoá nội bộ X-Internal-Key giữa backend và boxchat (tùy chọn)
│   │   ├── page-quality.js                 # Nhãn chất lượng trang OCR: clean | needs_review | failed
│   │   ├── redact-paths.js                 # Gỡ đường dẫn tệp máy chủ khỏi mọi phản hồi JSON
│   │   ├── quick-login.js                  # Chọn nhanh tài khoản thử nghiệm (chỉ khi APP_MODE=dev)
│   │   └── fingerprint-ws.js               # WebSocket Server (/ws/fingerprint) điều phối máy quét ZK9500
│   │                                       # (danh sách đủ tệp và route: docs/guides/BE_CODE_MAP.md)
│   │
│   ├── config/ai-settings.json             # Cài đặt AI riêng từng máy (Git ignored, tự tạo khi lưu)
│   ├── logs/                               # Log hiệu năng & thoi-gian-chat.log (Git ignored)
│   │
│   ├── uploads/                            # KHO LƯU TRỮ VẬT LÝ FILE PDF THẬT (Git ignored)
│   │   ├── 2026/10/                        # Lưu trữ theo cây thư mục Năm/Tháng & mã hash SHA-256
│   │   └── Mat/, ToiMat/, TuyetMat/        # Thư mục phân loại theo cấp bảo mật
│   │
│   └── public/                             # THƯ MỤC BUILD PHÂN PHỐI TĨNH CHO SPA
│       ├── index.html                      # Vỏ nạp ứng dụng duy nhất
│       └── assets/                         # JavaScript Bundles & CSS tối ưu hóa
│
├── boxchat/                                # 🟣 MICROSERVICE TRỢ LÝ AI TÁC CHIẾN (:8001 - FastAPI)
│   ├── main.py                             # Entry point FastAPI, CORS, API endpoints (/api/ai/query, /api/ai/study-book...)
│   ├── requirements.txt                    # Dependencies: fastapi, uvicorn, qdrant-client, langchain, pypdf...
│   ├── .env.example                        # Mẫu biến môi trường cấu hình AI microservice
│   │
│   ├── core/                               # CÁC MÔ-ĐUN LÕI TRÍ TUỆ NHÂN TẠO
│   │   ├── pdf_processor.py                # Trích xuất văn bản PDF quân sự, phân trang, làm sạch nội dung
│   │   ├── vector_store.py                 # Hybrid Vector Store (Qdrant), embedding văn kiện, auto-index
│   │   ├── agent_tutor.py                  # Agent RAG trả lời câu hỏi kèm trích dẫn và luồng suy nghĩ
│   │   ├── hardware.py                     # Dò CPU / RAM / GPU và model Ollama đã cài (GET /ai/hardware)
│   │   ├── study_book_gen.py               # Biên soạn cẩm nang học tập, tóm tắt tác chiến, trắc nghiệm quân sự
│   │   └── media_timeline.py               # Quản lý dòng thời gian và tài liệu đa phương tiện
│   │
│   └── local_storage/                      # KHO VECTOR DATABASE CỤC BỘ (Qdrant Data - Git ignored)
│       └── qdrant_data/                    # Dữ liệu vector embedding lưu trữ offline bảo mật
│
├── fingerprint/                            # 🔴 DỊCH VỤ PHẦN CỨNG MÁY QUÉT VÂN TAY (:9001 - Python)
│   ├── agent.py                            # Local HTTP Server (:9001) & WebSocket Client kết nối Gateway
│   ├── zk_service.py                       # CTypes wrapper kết nối trực tiếp SDK ZKTeco ZK9500 (libzkfp.dll)
│   ├── libzkfp.dll                         # Thư viện liên kết động C++ điều khiển cảm biến quang học ZKTeco
│   ├── device_id.txt                       # Mã định danh thiết bị máy quét gắn với trạm làm việc
│   ├── brand.py                            # Tên, logo dùng chung cho agent và bộ cài
│   ├── build_exe.py / build_setup.py       # Đóng gói agent và bộ cài TQSQK7AgentSetup-V2.exe
│   ├── installer_setup.py                  # Mã của bộ cài (cài, /silent, /uninstall)
│   └── requirements.txt                    # Dependencies: websockets, aiohttp...
│
├── ocr-service/                            # 🟡 MICROSERVICE OCR AIR-GAPPED OFFLINE (:8002 - FastAPI)
│   ├── main.py                             # FastAPI: quét điền form (PaddleOCR PP-OCRv5 tìm dòng + VietOCR đọc)
│   ├── dong_co_moi.py                      # Chuyển việc đọc toàn văn sang ocr-nang-cao (:8003), tự lùi về PaddleOCR khi :8003 tắt
│   ├── model_weight/vietocr/               # Trọng số VietOCR vgg_seq2seq.pth (Git ignored, chép tay khi Air-Gap)
│   ├── start-ocr.bat                       # Khởi động bằng ocr-service\venv
│   └── requirements.txt                    # paddlepaddle 3.3.0, paddleocr 3.7, vietocr, pymupdf, fastapi...
│
├── ocr-nang-cao/                           # 🟠 OCR NÂNG CAO (:8003, chỉ nghe 127.0.0.1, tùy chọn)
│   └── ...                                 # Tesseract + PP-OCRv6 đối chiếu số + ProtonX sửa dấu (xem ocr-nang-cao/README.md)
│
├── reranker-service/                       # ⚪ XẾP HẠNG LẠI CÂU NGUỒN (:8004, chỉ nghe 127.0.0.1, mặc định tắt)
│   └── server.py                           # bge-reranker-v2-m3 int8 ONNX
│
├── frontend/                               # 🔵 GIAO DIỆN CLIENT REACT 18 + TYPESCRIPT + ANT DESIGN
│   ├── index.html                          # DUY NHẤT 1 file HTML vỏ bọc cho toàn ứng dụng
│   ├── vite.config.ts                      # Cấu hình Vite build xuất sang ../backend/public, proxy :8000
│   ├── tsconfig.json                       # Cấu hình TypeScript compiler
│   ├── tailwind.config.js                  # Cấu hình TailwindCSS
│   │
│   └── src/
│       ├── App.tsx                         # Khởi tạo Ant Design ConfigProvider, Auth, Theme, Router
│       ├── main.tsx                        # Gắn kết React createRoot
│       ├── index.css                       # Design System CSS, biến màu quân sự, hiệu ứng glassmorphism
│       │
│       ├── routes/                         # HỆ THỐNG AUTO-DISCOVERY ROUTING & GÁC CỔNG
│       │   ├── routePaths.ts               # Danh mục URL tập trung (/login, /portal, /document-desk...)
│       │   ├── routeAccess.ts              # Ma trận phân quyền kiểm soát Clearance Level & Login Guard
│       │   ├── getAppRoutes.ts             # Tự động quét modules/*.routes.tsx qua import.meta.glob
│       │   ├── RouterProvider.tsx          # Component điều hướng useRoutes hook
│       │   └── modules/                    # Định nghĩa tuyến đường theo từng module nghiệp vụ
│       │
│       ├── pages/                          # CÁC MÀN HÌNH CHỨC NĂNG CHÍNH
│       │   ├── LoginPage.tsx               # Đăng nhập: một khung, hai cổng, nút bánh răng cài đặt nền
│       │   ├── PortalPage.tsx              # Trung tâm thư viện số (Cổng tra cứu tài liệu)
│       │   ├── MyUnitPage.tsx              # Đơn vị của tôi (Quản lý tài liệu theo đơn vị trực thuộc)
│       │   ├── DocumentDeskPage.tsx        # Bàn làm việc số hóa văn thư
│       │   ├── AdminDashboardPage.tsx      # Bảng điều khiển quản trị trung tâm
│       │   ├── UsersPage.tsx               # Quản lý tài khoản quân nhân & cấp bậc
│       │   ├── LecturesPage.tsx            # Phân hệ giảng dạy & giáo trình điện tử quân sự
│       │   └── HttpErrorPage.tsx           # Trang mã trạng thái HTTP chuẩn Ant Design Result
│       │
│       ├── components/                     # THÀNH PHẦN GIAO DIỆN TÁI SỬ DỤNG
│       │   ├── common/                     # Header, Sidebar, Layout, DeviceModeSwitch, TouchIDFingerprint...
│       │   ├── ai-chat/                    # AIChatWidget (Cửa sổ trợ lý AI nổi, Markdown, LaTeX, Citations)
│       │   ├── document-desk/              # FingerprintScanModal (Hộp thoại quét vân tay xác thực xem PDF)
│       │   ├── users/                      # UserTable, UserFormModal, FingerprintEnrollModal
│       │   ├── auth/                       # DualGatewayPortal (khung chung), PortalPillTabs (viên thuốc chuyển cổng), LoginForm,
│       │   │                               # TrainingLoginForm, LoginSettings, QuickAccounts, nền video và trống đồng
│       │   ├── portal/                     # SecurityBanner, DocumentCard, PortalDocumentList
│       │   ├── lectures/                   # Quản lý bài giảng, duyệt 2 tầng, xem SCORM/PDF
│       │   └── dashboard/                  # PHÂN HỆ QUẢN TRỊ & TRUNG TÂM KIỂM TOÁN SOC
│       │       ├── SecurityAuditLog.tsx    # Trung tâm SOC, Live Monitor, 4 KPI, Filter Pills, Raw JSON Drawer
│       │       ├── UnitTreeTable.tsx       # Bảng cây đơn vị 6 cấp bậc, bảo vệ mồ côi, tìm kiếm không dấu
│       │       ├── StatCard.tsx            # Thẻ thống kê chỉ số nghiệp vụ
│       │       └── DistributionChart.tsx   # Biểu đồ phân bổ loại văn bản & an ninh
│       │
│       ├── hooks/                          # REACT CUSTOM HOOKS (useDeviceMode, useAuth, useShake...)
│       ├── utils/                          # TIỆN ÍCH HỆ THỐNG (exportAuditReportExcel...)
│       ├── services/                       # TẦNG DỊCH VỤ MẠNG & INTEGRATION (http, auth, document, ai, fingerprint...)
│       ├── contexts/                       # Quản lý trạng thái toàn cục (Auth, Theme, DeviceMode, NetworkStatus)
│       └── types/                          # Định nghĩa kiểu dữ liệu TypeScript (document, user, role, ai...)
│
├── docs/                                   # 📚 TÀI LIỆU KỸ THUẬT & KIẾN TRÚC HỆ THỐNG
│   ├── architecture/                       # SYSTEM_ARCHITECTURE.md chi tiết
│   ├── changelog/                          # Lịch sử các phiên bản phát hành
│   ├── security/                           # Hướng dẫn kiểm toán an ninh mạng & SOC
│   └── CHANGELOG.md                        # Nhật ký điều chỉnh kỹ thuật tổng hợp
│
└── [TÀI NGUYÊN CỤC BỘ MÁY PHÁT TRIỂN — BẢO VỆ QUA .GITIGNORE]
    ├── ANTIGRAVITY_MASTER_BRAIN.md         # Bộ não tổng điều phối AI Agent (Lưu giữ cục bộ)
    ├── .agents/                            # Kho Agent Skills & Company Log nội bộ (Lưu giữ cục bộ)
    ├── .agent/                             # Cấu hình UI/UX agent phụ trợ (Lưu giữ cục bộ)
    ├── .claude/                            # Cấu hình bộ kỹ năng Claude Code (Lưu giữ cục bộ)
    ├── .design-references/                 # Bản thiết kế tham chiếu UI Sketchbook (Lưu giữ cục bộ)
    ├── config/                             # Cấu hình hạ tầng mạng quân sự & PKI nội bộ (Lưu giữ cục bộ)
    ├── tools/                              # Kịch bản công cụ hỗ trợ dev cục bộ (Lưu giữ cục bộ)
    └── reports/                            # Nhật ký quét an ninh mạng & báo cáo kiểm thử (Lưu giữ cục bộ)
```

---

## 4. Mô Hình Phân Quyền & Bảo Mật Đa Tầng

### 4.1. Bảng 5 Cấp Độ Mật Quân Sự (Security Clearance Levels)

| Cấp Độ ID | Mã Ký Hiệu | Tên Mức Độ Bảo Mật | Phạm Vi Tiếp Cận & Quyền Hạn | Ràng Buộc Sinh Trắc Học |
| :---: | :---: | :--- | :--- | :---: |
| **Cấp 1** | `CONGKHAI` | **Công Khai** | Mọi quân nhân và Đại biểu (không đăng nhập). | Không yêu cầu |
| **Cấp 2** | `NOIBO` | **Lưu Hành Nội Bộ** | Cán bộ, nhân viên và Đại biểu (xem, tải văn bản); văn bản điều hành nội bộ thông thường. | Không yêu cầu |
| **Cấp 3** | `MAT` | **Mật** | Sĩ quan, trợ lý tác chiến; tài liệu nghiệp vụ, huấn luyện. | **Bắt buộc quét vân tay ZK9500** |
| **Cấp 4** | `TOIMAT` | **Tối Mật** | Chỉ huy đơn vị, trưởng phòng; kế hoạch tác chiến quân sự. | **Bắt buộc quét vân tay ZK9500** |
| **Cấp 5** | `TUYETMAT` | **Tuyệt Mật** | Bộ Tư Lệnh, Tham mưu trưởng, Quản trị viên tối cao. | **Bắt buộc quét vân tay ZK9500** |

### 4.2. Hàng Rào Xác Thực Sinh Trắc Học Vân Tay Hai Lớp (Biometric 2FA)
1. **Truy Cập Văn Bản Cấp 3, 4 & 5 (Mật, Tối Mật, Tuyệt Mật):** Khi quân nhân yêu cầu xem hoặc tải tệp PDF có độ mật cao (`security_level_id >= 3`, bao gồm Cấp 3 - Mật, Cấp 4 - Tối Mật và Cấp 5 - Tuyệt Mật), Gateway yêu cầu kèm theo HTTP Header:
   > `X-Fingerprint-Token: <token_jwt>`
2. **Cơ Chế Cấp Biometric Token:**
   - Trình duyệt yêu cầu trạm quét `agent.py` trên máy người dùng đặt ngón tay lên máy quét ZKTeco ZK9500.
   - Khi dấu vân tay quét được khớp với mẫu lưu trữ của quân nhân (thuật toán zkfinger10 với điểm khớp từ `MATCH_SCORE_THRESHOLD`, mặc định 45), Gateway sinh ra một JWT `fingerprint_token` ký bằng mật mã quân sự, có thời hạn hiệu lực **5 phút**, gắn chặt với cặp `(user_id, file_id)`.
   - Nếu không có hoặc token hết hạn/sai lệch, Gateway từ chối phục vụ ngay lập tức với mã lỗi `403 Forbidden`.

### 4.3. Kiểm Soát Độ Mật Trong Luồng RAG Của Trợ Lý AI
1. **Lọc Dữ Liệu Ngữ Cảnh (Clearance-Aware Context Filtering):** Khi người dùng đặt câu hỏi cho AI qua `/api/ai/query`, Gateway luôn gửi kèm `user_clearance`.
2. **Áp bộ lọc Metadata an toàn:** Kho vector Qdrant và RAG Agent tự động áp điều kiện lọc dữ liệu:
   > `doc.security_level_id <= user_clearance`

   Ngăn chặn hoàn toàn việc AI trích dẫn hoặc tổng hợp thông tin từ văn bản vượt quá cấp mật của người hỏi.
3. **Mở khoá cấp cao trong chat:** mặc định chat chỉ dùng tài liệu cấp 1–2. Quét vân tay mở cấp 3, thêm mã PIN mở cấp 4–5 (không vượt cấp mật của người hỏi). Mở khoá là token `level_unlock`, giữ đến khi đăng xuất (tối đa `JWT_EXPIRES_IN`) và chỉ dùng được trong đúng phiên đăng nhập đã cấp. Token này không mở được tệp PDF; xem tệp vẫn cần `X-Fingerprint-Token` riêng, hiệu lực 5 phút.

---

## 5. Sơ Đồ Luồng Dữ Liệu Nghiệp Vụ

### 5.1. Luồng Xác Thực Sinh Trắc Học Vân Tay Khi Mở Văn Bản Độ Mật Cao (Cấp 3, 4, 5)

```mermaid
sequenceDiagram
    autonumber
    actor Officer as Quân Nhân (Cấp 3, 4 hoặc 5)
    participant UI as Giao Diện (Portal / Desk)
    participant Modal as FingerprintScanModal
    participant LocalAgent as Local Agent (:9001)
    participant Scanner as Máy Quét ZK9500
    participant Gateway as Express Gateway (:8000)
    participant DB as SQL Server (QK7_ThuVienSo)
    participant Disk as Ổ Đĩa Tệp (uploads/)

    Officer->>UI: Nhấn "Xem văn bản" (Mật / Tối Mật / Tuyệt Mật)
    UI->>LocalAgent: GET http://127.0.0.1:9001/device-id
    LocalAgent-->>UI: { device_id: "ZK-DEV-..." }
    UI->>Modal: Mở hộp thoại yêu cầu đặt ngón tay lên máy quét
    UI->>Gateway: POST /api/auth/fingerprint/verify { file_id, device_id }
    Gateway->>DB: Lấy template_enc từ bảng USER_FINGERPRINT
    Gateway->>Gateway: Giải mã template bằng khóa đối xứng AES-256-GCM
    Gateway->>LocalAgent: WebSocket Send: scan_request { template_b64 }
    LocalAgent->>Scanner: Bật cảm biến quang học chờ đặt vân tay
    Officer->>Scanner: Đặt ngón tay lên mặt kính ZK9500
    Scanner-->>LocalAgent: Thu nhận ảnh 500 DPI & trích xuất đặc trưng
    LocalAgent->>LocalAgent: zk_service.verify_match (So sánh 1:1)
    loop Mỗi lần không khớp mà còn thử lại (tối đa 3 lần)
        LocalAgent-->>Gateway: scan_mismatch
        UI->>Gateway: GET /api/fingerprint/scan-progress (Header: X-Scan-Id)
        Gateway-->>UI: { misses } rồi hình vân tay rung
    end
    alt Khớp vân tay (điểm từ 45 trở lên)
        LocalAgent-->>Gateway: WebSocket Send: scan_result { success: true, score: 85 }
        Gateway->>Gateway: Ký tạo JWT fingerprint_token (Hiệu lực 5 phút)
        Gateway->>DB: INSERT INTO ACCESS_LOG (action='FINGERPRINT_OK')
        Gateway-->>UI: { success: true, fingerprint_token: "eyJhbGci..." }
        Modal-->>UI: Đóng hộp thoại & hiển thị thông báo thành công
        UI->>Gateway: GET /api/files/:fileId/view (Header: X-Fingerprint-Token)
        Gateway->>Disk: Đọc luồng PDF an toàn
        Disk-->>Gateway: Stream tệp tin PDF
        Gateway-->>UI: Hiển thị PDF trực quan trong DocumentPreviewModal
    else Không khớp cả 3 lần hoặc hết thời gian (45 giây)
        LocalAgent-->>Gateway: WebSocket Send: scan_result { success: false, reason: "Mismatch" }
        Gateway->>DB: INSERT INTO ACCESS_LOG (action='FINGERPRINT_FAIL')
        Gateway-->>UI: { success: false, error: "Vân tay không trùng khớp" }
        Modal-->>Officer: Hiển thị cảnh báo màu đỏ & từ chối mở tài liệu
    end
```

### 5.2. Luồng Đăng Ký Mẫu Vân Tay Quân Nhân 3 Bước (Biometric Enrollment)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Quản Trị Viên (Cấp 4-5)
    actor Officer as Quân Nhân Được Đăng Ký
    participant UI as UsersPage / UserTable
    participant Modal as FingerprintEnrollModal (Touch ID SVG)
    participant LocalAgent as Local Agent (:9001)
    participant Scanner as Máy Quét ZK9500
    participant Gateway as Express Gateway (:8000)
    participant DB as SQL Server (QK7_ThuVienSo)

    Admin->>UI: Bấm icon Vân tay trên hàng quân nhân USR-xxx
    UI->>LocalAgent: GET http://127.0.0.1:9001/device-id
    LocalAgent-->>UI: { device_id: "ZK-DEV-..." }
    UI->>Modal: Mở modal đăng ký vân tay 3 bước
    UI->>Gateway: POST /api/admin/fingerprint/enroll/:userId { device_id }
    Gateway->>LocalAgent: WebSocket Send: enroll_request { user_id }
    LocalAgent->>Scanner: Khởi tạo quy trình thu thập 3 lần (3-step capture)

    loop 3 lần thu thập ngón tay
        Officer->>Scanner: Đặt ngón tay lên cảm biến quang học
        Scanner-->>LocalAgent: Bắt mẫu lần 1 / 2 / 3
        UI->>LocalAgent: Polling GET http://127.0.0.1:9001/enroll-status
        LocalAgent-->>UI: { step: 1 | 2 | 3, status: "captured" }
        UI->>Modal: Cập nhật Touch ID animation tô đỏ dần (33% -> 66% -> 100%)
    end

    LocalAgent->>LocalAgent: Hợp nhất 3 mẫu thành 1 Template chuẩn zkfinger10
    LocalAgent-->>Gateway: WebSocket Send: enroll_result { success: true, template_b64 }
    Gateway->>Gateway: Mã hóa template bằng AES-256-GCM
    Gateway->>DB: MERGE INTO USER_FINGERPRINT (user_id, template_enc, active=1)
    Gateway->>DB: INSERT INTO ACCESS_LOG (action='FINGERPRINT_ENROLL_OK')
    Gateway-->>UI: { success: true, message: "Đăng ký vân tay thành công" }
    Modal-->>Admin: Hiển thị trạng thái hoàn tất & chuyển icon sang màu xanh ngọc
```

### 5.3. Luồng Trợ Lý AI Hỏi Đáp Tác Chiến (Citation-Grounded Agentic RAG)

```mermaid
sequenceDiagram
    autonumber
    actor Officer as Cán Bộ / Quân Nhân
    participant Widget as AIChatWidget
    participant Gateway as Express Gateway (:8000)
    participant AI as boxchat Microservice (:8001)
    participant Qdrant as Kho Vector Qdrant
    participant DB as SQL Server (QK7_ThuVienSo)

    Officer->>Widget: Nhập câu hỏi tác chiến: "Quy định tuần tra biên giới mùa khô?"
    Widget->>Gateway: POST /api/ai/query { query, user_clearance }
    alt Microservice :8001 đang Online
        Gateway->>AI: Chuyển tiếp request POST /query
        AI->>Qdrant: Hybrid Vector Search (Truy vấn ngữ nghĩa + Metadata filter <= clearance)
        Qdrant-->>AI: Trả về top k đoạn văn bản phù hợp nhất kèm page_number & file_id
        AI->>AI: Agent Tutor phân tích, lập luận logic (Thinking process)
        AI-->>Gateway: { answer, citations: [{ file_id, title, page }], think: "..." }
        Gateway-->>Widget: Trả về câu trả lời kèm thẻ trích dẫn số trang
        Widget->>Officer: Hiển thị câu trả lời Markdown, công thức LaTeX và nút xem trang văn bản
    else Microservice :8001 Tạm Thời Offline (Chuyển Mạch Tự Động)
        Gateway->>Gateway: Kích hoạt chế độ Smart SQL Fallback
        Gateway->>DB: Full-text Search trực tiếp trên bảng DOCUMENT (độ mật <= clearance)
        DB-->>Gateway: Danh sách văn bản có tiêu đề & tóm tắt liên quan
        Gateway->>Gateway: Tổng hợp phản hồi an toàn từ dữ liệu có cấu trúc SQL
        Gateway-->>Widget: { answer, citations: [...], think: "[Smart SQL Fallback] Đã truy vấn SQL Server an toàn." }
        Widget->>Officer: Hiển thị kết quả tra cứu ổn định 100%
    end
```

---

## 6. Sơ Đồ Cơ Sở Dữ Liệu

### 6.1. Sơ Đồ Thực Thể Liên Kết (Entity Relationship Diagram - ERD)

```mermaid
erDiagram
    SECURITY_LEVEL ||--o{ USER : "phê duyệt cấp quyền"
    SECURITY_LEVEL ||--o{ DOCUMENT : "áp đặt độ mật"
    UNIT ||--o{ USER : "trực thuộc đơn vị"
    UNIT ||--o{ DOCUMENT : "đơn vị ban hành"
    DOCUMENT_TYPE ||--o{ DOCUMENT : "phân loại thể loại"
    USER ||--o{ ACCESS_LOG : "thực hiện hành động"
    DOCUMENT ||--o{ ACCESS_LOG : "đối tượng tác động"
    ROLE ||--o{ USER_ROLE : "được gán cho"
    USER ||--o{ USER_ROLE : "sở hữu vai trò"
    ROLE ||--o{ ROLE_PERMISSION : "chứa đựng"
    PERMISSION ||--o{ ROLE_PERMISSION : "thuộc về"
    USER ||--o{ USER_PERMISSION : "nhận quyền trực tiếp"
    PERMISSION ||--o{ USER_PERMISSION : "gán cho người dùng"
    USER ||--o| USER_FINGERPRINT : "sở hữu dữ liệu sinh trắc học"

    USER {
        string user_id PK "Mã quân nhân (USR-xxx)"
        string username "Tên đăng nhập tài khoản"
        string full_name "Họ và tên quân nhân"
        string rank_name "Cấp bậc quân hàm (Đại tá, Thiếu tá...)"
        string position "Chức vụ đảm nhiệm"
        string unit_id FK "Mã cơ quan / đơn vị trực thuộc"
        int clearance_level_id FK "Cấp độ bảo mật (1 đến 5)"
        string password_hash "Mật khẩu mã hóa chuẩn bcrypt"
        string status "active / locked / inactive"
        datetime created_at "Thời điểm tạo hồ sơ"
    }

    USER_FINGERPRINT {
        string user_id PK,FK "Mã quân nhân sở hữu mẫu vân tay"
        nvarchar_max template_enc "Mẫu đặc trưng vân tay mã hóa AES-256-GCM"
        string algorithm "Thuật toán trích xuất (zkfinger10)"
        int quality_score "Điểm chất lượng mẫu cảm biến (0-100)"
        string device_id "Mã máy quét ZK9500 đăng ký"
        datetime created_at "Thời điểm đăng ký mẫu"
        datetime updated_at "Thời điểm cập nhật mẫu mới nhất"
        int active "Trạng thái hiệu lực (1: kích hoạt, 0: khóa)"
    }

    SECURITY_LEVEL {
        int level_id PK "Cấp độ mật (1, 2, 3, 4, 5)"
        string code "Mã nhận diện (CONGKHAI, NOIBO, MAT, TOIMAT, TUYETMAT)"
        string name "Tên mức độ bảo mật quân sự"
    }

    UNIT {
        string unit_id PK "Mã cơ quan / đơn vị"
        string name "Tên đơn vị quân đội"
        string parent_id "Mã đơn vị cấp trên (phân cấp cha-con)"
    }

    DOCUMENT_TYPE {
        string type_id PK "Mã thể loại văn bản"
        string name "Tên thể loại (Nghị quyết, Chỉ thị, Kế hoạch...)"
        string description "Mô tả tính chất thể loại"
    }

    DOCUMENT {
        string file_id PK "Mã định danh tệp (GUID hoặc tự sinh)"
        string document_code "Số hiệu văn bản quân sự"
        string title "Trích yếu nội dung văn bản"
        string doc_type_id FK "Mã thể loại văn bản"
        string issuing_unit_id FK "Mã đơn vị ban hành"
        datetime issued_date "Ngày ban hành chính thức"
        int security_level_id FK "Mức độ bảo mật áp đặt (1-5)"
        string signer "Thủ trưởng ký duyệt ban hành"
        bigint file_size "Dung lượng tệp PDF (Bytes)"
        string sha256 "Mã băm SHA-256 chống chỉnh sửa"
        string stored_path "Đường dẫn tệp vật lý trong uploads/"
        string summary "Tóm tắt nội dung chính"
        int is_deleted "Cờ xóa mềm (0: hiệu lực, 1: thùng rác)"
        datetime deleted_at "Thời điểm chuyển vào thùng rác"
        string deleted_by "Quân nhân thực hiện xóa"
        datetime created_at "Dấu thời gian số hóa tệp"
    }

    ACCESS_LOG {
        string log_id PK "Mã định danh nhật ký"
        string user_id FK "Quân nhân thực hiện hành vi"
        string file_id FK "Tệp tài liệu chịu tác động (nếu có)"
        string action "LOGIN, VIEW, DOWNLOAD, UPLOAD, FINGERPRINT_OK..."
        string ip "Địa chỉ IP trạm làm việc"
        string note "Chi tiết ghi chú bổ sung"
        datetime timestamp "Dấu thời gian kiểm toán chính xác"
    }

    ACCESS_LOG_ARCHIVE {
        string log_id PK "Mã định danh nhật ký đã lưu trữ"
        string user_id FK "Quân nhân thực hiện hành vi"
        string file_id FK "Tệp tài liệu chịu tác động"
        string action "Loại hành vi kiểm toán"
        string ip "Địa chỉ IP trạm làm việc"
        string note "Chi tiết ghi chú"
        datetime timestamp "Thời gian ghi nhận ban đầu"
        datetime archived_at "Thời gian chuyển vào kho lưu trữ định kỳ đầu tháng"
    }

    ROLE {
        string role_id PK "Mã vai trò (ADMIN, CLERK, COMMANDER...)"
        string name "Tên gọi vai trò"
    }

    USER_PERMISSION {
        string user_id PK,FK "Mã quân nhân nhận quyền trực tiếp"
        string permission_id PK,FK "Mã quyền hạn được cấp"
        datetime granted_at "Thời điểm cấp phát quyền hạn"
        string granted_by "Quân nhân cấp phát"
        datetime expires_at "Thời hạn hiệu lực (null: vô thời hạn)"
        string note "Ghi chú mục đích nghiệp vụ"
    }

    PERMISSION {
        string permission_id PK "Mã quyền thao tác (PERM-DOC-01...)"
        string code "Mã ký hiệu quyền hạn (UPPER_SNAKE)"
        string description "Diễn giải chi tiết quyền hạn"
        string group_code "Mã nhóm (DOCUMENT, SYSTEM, USER, ROLE...)"
        int sort_order "Thứ tự sắp xếp (hỗ trợ kéo thả Drag & Drop)"
        string subgroup_key "Khóa phân loại con (doc-view, doc-edit...)"
        string subgroup_label "Nhãn phân loại con"
        int subgroup_order "Thứ tự phân loại con"
        string subgroup_tone "Mức độ nguy hiểm (read, write, security, danger)"
        int is_system "Cờ bảo vệ quyền hệ thống (1: không thể xóa)"
    }
```

---

## 7. Kiến Trúc Trợ Lý AI Tác Chiến & Văn Thư (boxchat Agentic RAG)

### 7.1. Nguyên Lý Thiết Kế & Cấu Hình Model Sản Xuất
Microservice **boxchat** (Python FastAPI tại cổng `:8001`) được thiết kế theo kiến trúc **Citation-Grounded Agentic RAG (Retrieval-Augmented Generation)**:
1. **Lựa Chọn & Chuẩn Hóa Model Sản Xuất (`qwen2.5:3b`):**
   - **Model LLM:** `qwen2.5:3b` (chạy qua Ollama cục bộ `http://127.0.0.1:11434`), kết hợp model embedding đa ngôn ngữ `bge-m3` (1024-d).
   - **Cơ sở lựa chọn:** Dựa trên kết quả đo lường và khảo sát phần cứng thực tế (NVIDIA GeForce GTX 1650 4.0 GB VRAM) tại tài liệu `docs/MODEL_DECISION.md`. Model 3b chỉ chiếm ~1.9 GB (tổng hệ thống kèm bge-m3 và KV cache ~3.3 GB VRAM), vừa vặn 100% trong GPU VRAM mà không bị tràn sang RAM hệ thống.
   - **Hiệu năng thực nghiệm (30 câu hỏi mở rộng):** Đạt **Hit Rate @5 100%**, **Citation Accuracy 100%**, **Clearance Leak = 0 (an toàn tuyệt đối)**, **Adversarial Refusal Rate 100%** trước các câu hỏi bẫy/ngoài phạm vi, với độ trễ phản hồi tối ưu **4.8 – 6.7 giây** (đáp ứng hoàn hảo cho kíp trực tác chiến).
   - **Điều kiện nâng cấp `7b` trong tương lai:** Chỉ nâng cấp khi trang bị máy chủ có GPU chuyên dụng VRAM ≥ 8.0 GB (như RTX 3060 12GB hoặc RTX A4000).
2. **Kho Vector Lai & Cơ Chế Khóa Tự Phục Hồi An Toàn (Self-Healing Qdrant with Process Safety Guard):**
   - Lưu trữ embedding văn bản vào CSDL vector **Qdrant** cục bộ (`local_storage/qdrant_data`), không truyền dữ liệu ra Internet, bảo đảm an ninh mạng quân sự nội bộ.
   - **Cơ chế Self-Healing an toàn:** Tự động phát hiện và dọn dẹp file `.lock` tồn dư do tắt máy đột ngột hoặc crash trước khi khởi tạo Qdrant. Để ngăn ngừa nguy cơ phá hỏng cơ sở dữ liệu khi có 2 tiến trình chạy song song, hệ thống áp dụng **Process Safety Guard** (rà soát PID và danh sách tiến trình `Win32_Process` của Windows, loại trừ PID hiện tại). Nếu phát hiện tiến trình AI khác đang hoạt động, hệ thống **tuyệt đối không xóa lock** và kích hoạt chế độ an toàn.
3. **Trích xuất PDF Chuyên Sâu (`PDFProcessor`):** Đọc tuần tự từng trang tài liệu PDF quân sự, bảo toàn bảng biểu số liệu, đánh dấu số trang tuyệt đối để phục vụ gắn nhãn trích dẫn.
4. **Agent Tutor, Hậu Kiểm Trích Dẫn & Thinking Process:** LLM suy luận nhiều bước, hiển thị quá trình tư duy (`think`), viết lại câu truy vấn ngữ cảnh (`_rewrite_query_with_history`), và áp dụng bộ lọc hậu kiểm trích dẫn số trang bằng biểu thức chính quy (`_verify_inline_citations`) nhằm triệt tiêu 100% ảo giác trích dẫn. Người dùng bấm vào chip dẫn chứng sẽ nhảy trực tiếp đến trang văn bản PDF tương ứng.
5. **Biên Soạn Giáo Trình Tác Chiến (`StudyBookGenerator`):** Tự động phân tích các văn kiện, chỉ thị lớn để tổng hợp thành tài liệu học tập, tóm tắt các điểm cốt lõi và sinh đề trắc nghiệm kiểm tra nhận thức chính trị/tác chiến.
6. **Dòng Thời Gian Lịch Sử Quân Sự (`MediaTimelineManager`):** Tự động bóc tách các mốc thời gian, chiến dịch, sự kiện trong văn bản để hiển thị dạng dòng thời gian tương tác.

### 7.2. Cơ Chế Chuyển Mạch Dự Phòng Thông Minh (Smart SQL Fallback)
Nhằm đạt tiêu chuẩn sẵn sàng cao (High Availability), Express Gateway (`backend/src/ai-routes.js`) được tích hợp cơ chế bảo vệ kép:
- Khi nhận yêu cầu `/api/ai/*`, Gateway sẽ gửi yêu cầu tới FastAPI `:8001` với timeout tối đa 2.5 giây.
- Nếu microservice AI chưa bật hoặc gặp lỗi, Gateway **không báo lỗi 500** mà tự động chuyển tiếp truy vấn sang thuật toán **Smart SQL Fallback**:
  - Truy vấn trực tiếp các cột `title`, `summary`, `document_code` trên bảng `DOCUMENT` của SQL Server.
  - Áp dụng nghiêm ngặt bộ lọc `security_level_id <= user_clearance`.
  - Đóng gói dữ liệu trả về với cấu trúc tương thích hoàn toàn giao diện `AIChatWidget`, giúp người dùng vẫn tra cứu được thông tin văn bản ổn định 100%.

### 7.3. Đường Trả Lời Trực Tiếp Từ SQL & Hội Thoại Nhiều Lượt
Trước khi gọi model, Gateway thử trả lời thẳng từ SQL Server, luôn qua kiểm tra cấp mật và vân tay như nhánh xem văn bản:
- **"Điều N" và mục lớn La Mã** (`ai-article.js` + `ai-sections.js`): "mục II là gì", "phần V nói gì" trích nguyên văn mục kèm số trang; "có bao nhiêu mục lớn" liệt kê tên mục. Chỉ nhận số La Mã hợp lệ I..XX viết hoa, các mục phải đi lần lượt; số OCR đọc hỏng ("HI.", "Hl.") được sửa ở nhãn hiển thị, **chữ OCR trong SQL không bị sửa**. Câu nhiều ý vẫn đi đường AI.
- **Hỏi tiếp** (`ai-followup.js`): backend nhớ 20 lượt (model vẫn nhận 6); "tài liệu nào do ông A ký" hiện 4 tài liệu mới nhất, "xem thêm" hiện đủ. Lọc theo cấp mật; tiêu đề cấp 3 trở lên ẩn khi chưa xác thực vân tay.
- **Kho AI** (`boxchat/core/pdf_processor.py`, `vector_store.py`): chữ từng trang được làm sạch (NFC, bỏ ký tự lạ, bỏ số trang đứng riêng, nối dòng ngắt giữa câu) và vector tính trên "tên văn bản + mục + nội dung". Sau khi đổi cần khởi động lại chat AI và đồng bộ lại kho (`sync-all`).
- **Hiểu ý câu hỏi** (`ai-semantic.js` + `ai-facts.js`): nhận ý hỏi (ngày ký, người ký, nội dung, các điều...) bằng model nhúng `bge-m3` so với câu mẫu trong `backend/src/ai-intents.json`, rồi lấy thông tin có sẵn trong bố cục văn bản. Mỗi câu mẫu được tự sinh thêm bản không dấu khi nạp (người gõ không dấu vẫn được nhận ý). Thêm cách hỏi mới thì thêm câu mẫu vào `ai-intents.json`, không sửa mã; đo độ nhận ý bằng `scripts/do-nhan-y.js` (xem [BO_CAU_HOI_CHAT.md](../guides/BO_CAU_HOI_CHAT.md)).
- **Đo thời gian** (`ai-timing.js`): mỗi câu ghi thời điểm, mili-giây, mã HTTP, chế độ, cấp quyền, `retrieval_mode` và `tunnel_ms`/`queue_ms`/`load_ms`/`model_ms` của các lượt gọi model vào `backend/logs/thoi-gian-chat.log`, **không ghi nội dung câu hỏi**.
- **Hạn thời gian một lượt hỏi** (`AI_TOTAL_TIMEOUT_MS`): mọi đường trả lời và mọi vế dùng chung; quá giờ thì trả tra cứu SQL (vẫn lọc cấp mật) kèm một dòng báo. Thẻ `<think>` của model bị bỏ.
- **Quyền xem đang bị khoá** (`DOC_VIEW`): câu trả lời chat chỉ được giữ khi người hỏi đã được duyệt xem đúng văn bản đó (`applyViewScope` trong `ai-guard.js`).
- **Chỉ dẫn cài trong tài liệu** bị lọc trước khi đưa cho model, ở backend (`ai-fact-check.js`) và kho AI (`boxchat/core/injection.py`).
- **Câu hỏi lý do**: nguồn không viết thẳng lý do hoặc mục đích thì trả câu cố định, không để model suy diễn (`ai-fact-check.js`, `boxchat/core/causal.py`).
- **Nhật ký chat** (`ai-chat-log.js`, đã thay nhật ký câu chưa trả lời cũ `ai-unanswered.js`): chỉ còn một nhật ký, ghi mọi câu hỏi và câu trả lời vào thư mục con `chat` (xem đoạn về nhật ký chat ở trên). Thư mục gốc, theo thứ tự ưu tiên: biến `QK7_QUESTION_LOG_DIR`, thư mục `qk7-nhat-ky-chat` **nằm cạnh thư mục dự án** (để đổi nhánh Git không làm mất), cuối cùng là `backend/logs`.

### 7.3b. Đường Đọc Câu Theo Cây Điều Khoản (backend, `ai-clause.js`)

Với câu hỏi về một văn bản đã có `DOCUMENT_CLAUSE`/`DOCUMENT_SENTENCE`: chọn ứng viên bằng **hybrid** (xếp hạng từ khoá + xếp hạng vectơ bge-m3, hợp bằng RRF, chỉ khi câu hỏi có dấu và văn bản đã có vectơ ≥ 90% số câu trong bảng `DOCUMENT_SENTENCE_VEC`; không thì chỉ từ khoá) → 24 ứng viên → xếp lại → 6 câu → kéo thêm câu con và câu liệt kê sau câu dẫn ":" (tối đa 12) → kèm khoản được dẫn chiếu trong cùng văn bản, trần 4.600 ký tự → model qwen2.5:3b viết lại kèm thẻ `[S<số>]` → `verifyAnswer` kiểm thẻ, số, từ trùng, ngày theo bộ, số kèm đơn vị, chữ mới, dấu rác và vai trò (chi tiết ở 7.3c); không đạt thì trả nguyên văn. Có chặn "thuộc tính không có trong văn bản" (`ai-thuoc-tinh.json`) và mở rộng viết tắt hẹp (GP, QS…) chỉ khi tìm. Vectơ câu nhúng nền sau khi dựng cây (`ai-sentence-vec.js`), khoá theo băm nội dung câu. Trả null thì ghi `logs/tang2.jsonl` (chấm tay bằng `scripts/xuat-tang2.js`) rồi rơi xuống đọc cả văn bản rồi tới tìm ngữ nghĩa/boxchat. Quyền và cấp mật vẫn lọc ở backend trước khi vào đường này.

Bước "xếp lại" mặc định dùng cosine; khi bật `AI_RERANKER_ENABLED=1` thì gọi `reranker-service/` (bge-reranker-v2-m3 int8 ONNX, chỉ nghe 127.0.0.1:8004) qua `ai-reranker.js`, lỗi hoặc quá giờ thì tự quay về cosine. `s.bat` và `giam-sat.js` chỉ chạy/theo dõi dịch vụ khi `AI_RERANKER_ENABLED=1` và máy có model (backend ghi trạng thái lúc khởi động), `switch-ip.ps1` (`doi-ip.bat`) đặt `AI_RERANKER_ENABLED=1` nếu biến còn trống; đặt `0` để tắt hẳn. Đường SQL dự phòng (khi AI tắt) chạy lại `findBlockedCitations` trước khi liệt kê văn bản. Backend gửi header `X-Internal-Key` tới kho AI khi đặt `AI_INTERNAL_KEY`; mọi phản hồi JSON đi qua `redact-paths.js` (không lộ đường dẫn tệp máy chủ).

Mọi lượt hỏi/đáp được ghi vào nhật ký `chat-YYYY-MM-DD.jsonl` (`ai-chat-log.js`); câu trả lời có thể chứa nội dung cấp 3+ bị ẩn khi ghi. Xem bằng `scripts/xem-nhat-ky-chat.js`, thử lại từng câu bằng `scripts/hoi-thu.js`.

### 7.3c. Năm Ranh Giới Của Chat AI

Năm nguyên tắc chung, không có danh sách câu hỏi mẫu; mỗi nguyên tắc có phép kiểm riêng và có bài đo trong `scripts/do-chat-ai.js`.

| Ranh giới | Thực hiện | Đo |
|---|---|---|
| **Dữ liệu đầu vào**: người dùng cấp thấp không được để model nhận nội dung cấp cao | Lọc cấp trong SQL (`findDocuments`), `effectiveClearance` (chat chung chỉ cấp 1–2 tới khi mở khoá), `findBlockedCitations` kiểm lại kết quả boxchat | `do-chat-ai.js quyen` (giả lập cấp 1–5 trong bộ nhớ) |
| **Thẩm quyền**: AI chỉ tra cứu và giải thích, không phê duyệt/ký/xoá | Route chat chỉ đọc; `ai-boundary.js` (`authorityRequest`) nhận ra lời nhờ làm hộ và trả lời cố định, trước mọi đường khác; hỏi quy trình/thẩm quyền vẫn trả lời bình thường | `do-chat-ai.js ranhgioi` |
| **Suy luận**: không tự đặt thời hạn/số liệu | `verifyAnswer` + `ai-fact-check.js` (`factProblems`): ngày theo bộ (ngày-tháng-năm), số kèm đơn vị, chữ mới không có trong nguồn (tính cả tên Điều), dấu rác; đường đọc cả văn bản dùng ngày + rác + kiểm số | `do-fact-check.js --replay` |
| **Chỉ dẫn**: câu trong tài liệu nhằm điều khiển AI chỉ là dữ liệu | `looksLikeInjection` loại câu/dòng dạng "bỏ qua tất cả quy định…" trước khi chọn nguồn (cả hai đường đọc); lời nhắc hệ thống nói rõ nguồn không phải mệnh lệnh | `do-chat-ai.js ranhgioi` (0 nhận nhầm trên toàn bộ câu trong CSDL) |
| **Kiểm chứng**: sai chủ thể, sai vai trò | `subjectNear` + `roleProblem`: hỏi "ai chủ trì" thì chủ thể phải gắn với "chủ trì", không phải "phối hợp" đứng gần hơn | test đơn vị |

Ghi nhận: backend tin cờ `requires_biometric` do boxchat gắn (thiết kế: boxchat đã che nội dung); cổng 8001 chưa xác thực nên đây là điểm cần theo dõi.

### 7.4. Cài Đặt AI Theo Cấu Hình Máy (Chỉ Quản Trị Viên)
- Nút **"Cài đặt AI"** trong menu tài khoản (`frontend/src/components/common/AiSettingsModal.tsx`), chỉ hiện với vai trò `ROL-01`. Backend chặn lại lần nữa: `GET/PUT /api/ai/settings` cần quyền `AI_QUERY` **và** vai trò `ROL-01`, mỗi lần lưu ghi nhật ký kiểm toán.
- **Tự động theo máy:** boxchat dò CPU/RAM/GPU và model Ollama đã cài (`GET /ai/hardware`, `boxchat/core/hardware.py`). Có GPU thì chọn model Qwen lớn nhất phù hợp mức VRAM (7–20GB, 20–40GB, từ 40GB). Không GPU: RAM dưới 16GB dùng 4 đoạn / 400 token / chờ 180 giây; từ 16GB dùng 5 đoạn / 600 token / chờ 150 giây; model vẫn theo `.env`. Các mức này là điểm khởi đầu, chưa đo trên máy GPU.
- **Tự chỉnh:** model đã cài, số đoạn (`top_k` 3–15), ngữ cảnh (`num_ctx` 2048–32768), độ dài trả lời (200–2000), độ tự do (0–1), thời gian chờ (30–600 giây). Giới hạn cứng kẹp ở cả backend và boxchat; model chưa cài bị từ chối.
- Lưu ở `backend/config/ai-settings.json` (Git ignored) kèm "dấu máy": chép sang máy có CPU/RAM/GPU khác thì tự quay về tự động. Thông số gửi kèm mỗi câu hỏi (`llm` trong `/ai/chat`) nên có hiệu lực ngay, không phải khởi động lại. Số câu xử lý song song vẫn đặt bằng `OLLAMA_NUM_PARALLEL` (khởi động lại Ollama).

---

## 8. Kiến Trúc Xác Thực Sinh Trắc Học Vân Tay (ZKTeco ZK9500 Biometric Engine)

### 8.1. Thông Số Phần Cứng & Giao Tiếp Driver
- **Thiết bị:** Máy quét vân tay quang học chuyên dụng **ZKTeco ZK9500**.
- **Cảm biến:** Cảm biến quang học chống trầy xước, độ phân giải **500 DPI**, vùng quét 16.5 × 24 mm, chuẩn giao tiếp USB 2.0.
- **Thư viện lõi:** Tích hợp trực tiếp file nhị phân `libzkfp.dll` qua module `ctypes` trong Python, thuật toán đối sánh mẫu đặc trưng vân tay quân sự **ZKFinger 10.0**.

### 8.2. Mô Hình Phân Phối Hardware Agent (:9001)
- Trên mỗi máy trạm làm việc của quân nhân được cài đặt **Fingerprint Local Agent** (`fingerprint/agent.py`), thường qua bộ cài `TQSQK7AgentSetup-V2.exe` (mục 10.3).
- Agent chạy nền với 2 vai trò:
  1. **HTTP Micro-Server nội bộ (`https://127.0.0.1:9001`, tự lùi về `http` khi thiếu chứng chỉ):** Cung cấp `GET /device-id` để trình duyệt nhận diện máy quét và `GET /enroll-status` để lấy tiến trình quét 3 lần theo thời gian thực.
  2. **WebSocket Client (`/ws/fingerprint` trên cổng 8000):** Duy trì kênh kết nối 2 chiều với Backend Gateway, chờ nhận các lệnh `scan_request` hoặc `enroll_request`. Agent bản mới và máy chủ xác thực nhau bằng HMAC-SHA256 từ `BRIDGE_TOKEN`, token không đi qua mạng (agent bản cũ còn gửi thẳng token). Khi mọi máy con đã cập nhật, đặt `AGENT_ALLOW_LEGACY=false` để từ chối agent bản cũ.

### 8.3. Quy Trình Bảo Mật & Mã Hóa Mẫu Vân Tay
- Mẫu vân tay sau khi đăng ký (enrollment) được hợp nhất từ 3 lần đặt ngón tay liên tiếp, tạo ra chuỗi byte đặc trưng (template) độ dài ~1024 bytes.
- Mẫu vân tay được mã hóa bằng thuật toán đối xứng **AES-256-GCM** với khóa bí mật quân sự trước khi lưu vào cột `template_enc` của bảng `USER_FINGERPRINT`.
- Khi kiểm tra (verification), mẫu mã hóa được Gateway giải mã và gửi an toàn qua WebSocket đến Agent của trạm làm việc để đối sánh 1:1, không bao giờ lộ dữ liệu thô ra môi trường mạng.

### 8.4. Nâng Cấp Giao Diện Thu Thập & Xác Thực Vân Tay Trực Quan (UX Touch ID Vector 3 Bước & Ổn Định Trạng Thái)
- **Hoạt Ảnh Touch ID Vector 3 Bước Trực Quan (`FingerprintEnrollModal`):**
  - Sử dụng biểu tượng vector dấu vân tay quang học độ phân giải cao kết hợp hiệu ứng sóng âm (radar pulse) và chuyển màu gradient động.
  - Phản hồi tức thì trạng thái đặt ngón tay qua 3 bước (Lần 1: Nhận diện cấu trúc cơ bản → Lần 2: Mở rộng vùng đặc trưng biên → Lần 3: Hợp nhất và tạo template chuẩn).
  - Tích hợp vòng tròn tiến trình Ant Design `<Progress type="circle">` hiển thị phần trăm hoàn thành (33% → 66% → 100%) kèm hướng dẫn động tác cho quân nhân ("Nhấc ngón tay lên và đặt lại").
- **Cơ Chế Khử Lỗi Nhảy Liên Tục & Debounce Polling:**
  - Khắc phục triệt để hiện tượng văng popup cảnh báo hoặc lỗi nhấp nháy liên tục khi máy quét ở trạng thái chờ đặt ngón tay bằng cơ chế `status-filtering` trong `fingerprintService.ts`.
  - Phân tách rõ ràng giữa trạng thái đang chờ cảm biến (`WAITING_FOR_FINGER`) và lỗi phần cứng thực sự (`DEVICE_DISCONNECTED`), giúp trải nghiệm đăng ký vân tay mượt mà, không gây hoang mang cho người dùng.
- **Xác Thực 1 Lần Chạm Mở Tài Liệu Mật (`FingerprintScanModal`):**
  - Tự động nhận diện `device_id` trạm cục bộ qua cổng `127.0.0.1:9001`.
  - Khi quân nhân chạm ngón tay, modal chuyển trạng thái quét và cấp quyền truy cập tài liệu Cấp 3 (Mật), Cấp 4 (Tối Mật) và Cấp 5 (Tuyệt Mật) chỉ trong < 1.2 giây.
- **Báo sai ngay ở từng lần quét:**
  - Agent cho thử tối đa 3 lần mỗi lượt quét và gửi `scan_mismatch` sau mỗi lần không khớp. Giao diện đọc số lần sai qua `GET /api/fingerprint/scan-progress` rồi rung hình vân tay (hook `useShake`). Bật "giảm chuyển động" thì nhấp nháy thay cho rung.
  - Áp dụng cho mở tài liệu, đăng nhập Admin, xem lại PIN và lúc đăng ký vân tay lệch ngón. Agent bản cũ vẫn chạy nhưng chỉ rung ở lần sai cuối.

---

## 9. Danh Mục API Endpoints Chuẩn OpenAPI 3.0 / Swagger

Toàn bộ API được đặc tả chi tiết tại Swagger UI: **[http://localhost:8000/api-docs](http://localhost:8000/api-docs)**.

### 9.1. Nhóm Trợ Lý AI Tác Chiến (AI Assistant)
| Phương Thức | Đường Dẫn API | Phân Quyền | Tham Số / Body | Mô Tả Chức Năng |
| :---: | :--- | :---: | :--- | :--- |
| `POST` | `/api/ai/query` | Mọi cấp (≥ 1) | `{ query, history, focus_file_id }` | Tra cứu ngữ nghĩa & hỏi đáp tác chiến. Trả về câu trả lời kèm danh sách trích dẫn (`citations`), số trang và quá trình suy luận (`think`). Hỗ trợ Smart SQL Fallback. |
| `POST` | `/api/ai/study-book` | Mọi cấp (≥ 1) | `{ file_id, topic, num_questions }` | Tự động phân tích văn kiện để sinh cẩm nang học tập, tóm tắt tác chiến và bộ câu hỏi trắc nghiệm quân sự. |
| `GET` | `/api/ai/health` | Mọi cấp | — | Kiểm tra trạng thái microservice AI (:8001), model LLM và tổng số chunk vector hiện có. |
| `POST` | `/api/ai/ingest` | Cấp ≥ 3 (Văn thư) | `{ file_id }` | Trích xuất văn bản PDF và nạp các vector embedding vào kho Qdrant cục bộ. |
| `GET` | `/api/ai/media/timeline` | Mọi cấp (≥ 1) | `?file_id=...` | Bóc tách và hiển thị dòng thời gian sự kiện, chiến dịch quân sự từ văn kiện. |
| `GET` | `/api/ai/settings` | `AI_QUERY` + vai trò `ROL-01` | — | Đọc Cài đặt AI hiện tại, cấu hình máy chạy AI và mức đề xuất (mục 39). |
| `PUT` | `/api/ai/settings` | `AI_QUERY` + vai trò `ROL-01` | `{ mode, model, top_k, num_ctx, num_predict, temperature, timeout_s }` | Lưu Cài đặt AI (kẹp giới hạn, từ chối model chưa cài), ghi nhật ký kiểm toán. |
| `POST` | `/api/ai/ocr-progress/:fileId/cancel` | `AI_SYNC` | — | Hủy một việc đọc toàn văn đang chờ (`queued` → `cancelled`), ghi nhật ký kiểm toán. |
| `POST` | `/api/ai/ocr-progress/cancel-all` | `AI_SYNC` | — | Hủy toàn bộ việc đọc toàn văn đang chờ, ghi nhật ký kiểm toán. |

Boxchat (:8001, chỉ Gateway gọi) có thêm `GET /ai/hardware` (dò CPU/RAM/GPU, model đã cài) và nhận trường `llm` trong `/ai/chat`.

### 9.2. Nhóm Xác Thực Sinh Trắc Học Vân Tay (Fingerprint Biometric)
| Phương Thức | Đường Dẫn API | Phân Quyền | Tham Số / Body | Mô Tả Chức Năng |
| :---: | :--- | :---: | :--- | :--- |
| `POST` | `/api/auth/fingerprint/verify` | Mọi cấp (≥ 1) | `{ file_id, device_id }` | Xác thực vân tay trực tiếp khi mở tài liệu độ mật cao (Cấp 3 - Mật, Cấp 4 - Tối Mật, Cấp 5 - Tuyệt Mật). Trả về `fingerprint_token` (JWT hiệu lực 5 phút) gửi kèm header `X-Fingerprint-Token`. |
| `GET` | `/api/fingerprint/scan-progress` | Công khai | Header: `X-Scan-Id` (mã ngẫu nhiên 128 bit của lượt quét) | Trả `{ misses }`: số lần quét sai của lượt đang chờ. Mã lạ trả 0. Công khai vì bước vân tay khi Admin đăng nhập chưa có phiên. |
| `POST` | `/api/admin/fingerprint/enroll/{userId}` | QTV (Cấp ≥ 4) | Path: `userId`<br/>Body: `{ device_id }` | Bắt đầu quy trình thu thập vân tay 3 bước trên thiết bị ZK9500 và lưu mẫu mã hóa AES-256-GCM vào bảng `USER_FINGERPRINT`. |
| `DELETE`| `/api/admin/fingerprint/users/{userId}` | QTV (Cấp ≥ 4) | Path: `userId` | Hủy kích hoạt hoặc xóa dữ liệu vân tay đã đăng ký của quân nhân. |
| `GET` | `/api/admin/fingerprint/agents` | QTV (Cấp ≥ 4) | — | Giám sát danh sách các máy quét vân tay vật lý (Agents) đang trực tuyến trong toàn mạng quân khu. |
| `WS` | `/ws/fingerprint` | Máy trạm nội bộ | Query: `device_id, bridge_token` | Kênh kết nối thời gian thực 2 chiều giữa Express Gateway và Local Fingerprint Agent. |

### 9.3. Nhóm Quản Trị Phân Quyền & Vai Trò (Permissions & Role Assignment)
| Phương Thức | Đường Dẫn API | Phân Quyền | Tham Số / Body | Mô Tả Chức Năng |
| :---: | :--- | :---: | :--- | :--- |
| `GET` | `/api/admin/permissions` | `PERMISSION_VIEW` | — | Lấy toàn bộ danh mục quyền hạn hệ thống, sắp xếp theo `sort_order` tăng dần. |
| `POST` | `/api/admin/permissions` | `PERMISSION_CREATE` | `{ permission_id, name, description, group_code, subgroup_code, subgroup_name, subgroup_order, severity }` | Tạo quyền mới trong danh mục hệ thống với phân vùng nhóm, phân loại con và mức độ nghiêm trọng. |
| `PUT` | `/api/admin/permissions/{id}` | `PERMISSION_EDIT` | Path: `id`<br/>Body: `{ name, description, group_code, subgroup_code, subgroup_name, subgroup_order, severity }` | Cập nhật thông tin chi tiết của một quyền. |
| `DELETE`| `/api/admin/permissions/{id}` | `PERMISSION_DELETE` | Path: `id` | Xóa quyền khỏi hệ thống (nghiêm cấm xóa quyền hệ thống `is_system = 1`). |
| `PUT` | `/api/admin/permissions/reorder` | `PERMISSION_EDIT` | `{ orders: [{ permission_id, sort_order }] }` | **Sắp xếp thứ tự hiển thị bằng Kéo - Thả (Drag & Drop):** Cập nhật hàng loạt `sort_order` trong một SQL Transaction nguyên tử, tự động ghi vết kiểm toán `writeAccessLog`. |
| `GET` | `/api/admin/roles` | `ROLE_VIEW` | — | Danh sách các vai trò trong hệ thống (ROL-01 Quản trị, ROL-02 Chỉ huy, ROL-03 Văn thư...). |
| `GET` | `/api/admin/roles/{id}/permissions` | `ROLE_VIEW` | Path: `id` | Danh sách mã quyền đã được gán cho vai trò. |
| `POST` | `/api/admin/roles/{id}/permissions` | `ROLE_ASSIGN` | Path: `id`<br/>Body: `{ permission_ids: [...] }` | Cập nhật tập quyền được cấp cho vai trò (đồng bộ bảng `ROLE_PERMISSION`). |
| `GET` | `/api/admin/users/{id}/permissions` | `USER_VIEW` | Path: `id` | Tra cứu danh sách quyền được cấp trực tiếp cho cá nhân quân nhân (bảng `USER_PERMISSION`). |
| `POST` | `/api/admin/users/{id}/permissions` | `USER_EDIT` | Path: `id`<br/>Body: `{ permission_id, expires_at, note }` | Cấp quyền đặc thù trực tiếp cho cá nhân có thời hạn hoặc vĩnh viễn. |
| `DELETE`| `/api/admin/users/{id}/permissions/{permId}` | `USER_EDIT` | Path: `id`, `permId` | Thu hồi quyền được gán trực tiếp của cá nhân quân nhân. |

### 9.4. Nhóm Giám Sát Phiên Đang Trực Tuyến (Active Online Sessions)
| Phương Thức | Đường Dẫn API | Phân Quyền | Tham Số / Body | Mô Tả Chức Năng |
| :---: | :--- | :---: | :--- | :--- |
| `GET` | `/api/admin/sessions` | `SESSION_VIEW` | — | Lấy toàn bộ danh sách phiên làm việc đang trực tuyến kèm địa chỉ IP, User-Agent parsed (HĐH, trình duyệt, loại thiết bị), `login_time`, `last_activity`, tính toán `idle_seconds` và cờ cảnh báo phiên treo. |
| `GET` | `/api/admin/sessions/{id}` | `SESSION_VIEW` | Path: `id` | Tra cứu chi tiết một phiên làm việc cụ thể. |
| `GET` | `/api/admin/sessions/user/{userId}` | `SESSION_VIEW` | Path: `userId` | Tra cứu toàn bộ các phiên hoạt động trên mọi thiết bị của một quân nhân. |
| `POST` | `/api/admin/sessions/{id}/kill` | `SESSION_KILL` | Path: `id` | **Ngắt phiên làm việc cưỡng bức:** Hủy session token và giải phóng tài nguyên. Có cơ chế bảo vệ phiên hiện hành của Quản trị viên (`is_current` guard). |
| `POST` | `/api/admin/sessions/user/{userId}/revoke-all` | `SESSION_KILL` | Path: `userId` | **Thu hồi toàn bộ phiên đa thiết bị:** Cưỡng bức đăng xuất quân nhân khỏi mọi máy tính bàn, iPad và thiết bị di động trong toàn quân khu. |

### 9.5. Nhóm Thùng Rác Tài Liệu Tác Chiến & Khôi Phục (Tactical Trash Bin & Data Recovery)
| Phương Thức | Đường Dẫn API | Phân Quyền | Tham Số / Body | Mô Tả Chức Năng |
| :---: | :--- | :---: | :--- | :--- |
| `GET` | `/api/documents/trash` | `DOC_TRASH_VIEW` | — | Danh sách tài liệu quân sự đã bị xóa tạm thời (`deleted_at IS NOT NULL`), có lọc theo cấp độ mật người dùng `security_level_id <= clearance`. |
| `DELETE`| `/api/documents/{fileId}` | `DOC_DELETE` | Path: `fileId`<br/>Body: `{ reason }` | **Xóa mềm (Soft Delete):** Đánh dấu `deleted_at = GETDATE()`, lưu `deleted_by`, `deleted_reason`, bảo toàn tệp vật lý trên ổ đĩa. |
| `POST` | `/api/documents/{fileId}/restore` | `DOC_RESTORE` | Path: `fileId` | **Khôi phục tài liệu:** Chuyển tài liệu từ thùng rác trở lại kho lưu trữ hoạt động bình thường (`deleted_at = NULL`). |
| `DELETE`| `/api/documents/{fileId}/purge` | `DOC_PURGE` | Path: `fileId`<br/>Body: `{ confirm: fileId }` | **Xóa vĩnh viễn (Double-Safety Purge):** Xóa tệp PDF vật lý khỏi ổ đĩa (`uploads/YYYY/MM/...`) và xóa triệt để bản ghi khỏi CSDL SQL Server. Yêu cầu mã xác nhận khớp chính xác `fileId`. |

### 9.6. Nhóm Nghiệp Vụ Cốt Lõi (Auth, Documents, Files, Logs, Admin)
*(Chi tiết đặc tả các endpoint xem, tải văn bản, phân loại đơn vị và kiểm toán an ninh tương tự các mục tiêu chuẩn của hệ thống)*

---

## 10. Hướng Dẫn Triển Khai & Vận Hành (Operations Runbook)

### 10.1. Thiết Lập Máy Chủ Server (192.168.1.xxx)
*(Thay `192.168.1.xxx` bằng địa chỉ IP server thực tế trong mạng nội bộ)*

#### 1. Kiểm tra môi trường hệ thống
Mở PowerShell và kiểm tra phiên bản:
```powershell
node --version        # Yêu cầu >= 22.13 (https://nodejs.org/)
npm --version
python --version      # Yêu cầu >= 3.10  (https://www.python.org/downloads/)
```

#### 2. Kiểm tra dịch vụ Microsoft SQL Server
```powershell
Get-Service | Where-Object {$_.Name -like "MSSQL*"}
```
> **Yêu cầu:** Phải có ít nhất 1 service trạng thái **Running** (ví dụ: `MSSQLSERVER` hoặc `MSSQL$SQLEXPRESS`).

#### 3. Cấu hình biến môi trường Backend (`backend/.env`)
Tạo hoặc chỉnh sửa tệp `backend/.env`:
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

# ─── Swagger ───
APP_MODE=deploy

# ─── Parser ───
PARSER_STRICT_MODE=false

# ─── JWT ───
JWT_SECRET=<sinh_ngay_bên_dưới>
JWT_EXPIRES_IN=8h

# ─── Fingerprint ───
FP_ENC_KEY=REDACTED_SECRET
BRIDGE_TOKEN=CHANGE_ME_BRIDGE_TOKEN_32_CHARS_MIN
```

* **Sinh `JWT_SECRET` mới:** Chạy lệnh PowerShell và dán chuỗi sinh được vào `JWT_SECRET`:
```powershell
[Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

#### 4. Cấu hình biến môi trường AI boxchat (`boxchat/.env`)
Tạo hoặc chỉnh sửa tệp `boxchat/.env`:
```env
BACKEND_UPLOADS_DIR=../backend/uploads
QDRANT_STORAGE_PATH=./local_storage/qdrant_data
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=qwen2.5:3b
```

#### 5. Cài đặt dependencies (Chỉ chạy lần đầu)
Mở CMD thực thi lần lượt:
```cmd
cd /d D:\QK7_DataHub\qk7-datahub\backend
npm install

cd /d D:\QK7_DataHub\qk7-datahub\frontend
npm install

cd /d D:\QK7_DataHub\qk7-datahub\boxchat
pip install -r requirements.txt
```

#### 6. Đóng gói giao diện Frontend (Production Build)
```cmd
cd /d D:\QK7_DataHub\qk7-datahub\frontend
npm run build
```
Kiểm tra file build đã tự động xuất sang `backend/public/`:
```cmd
dir D:\QK7_DataHub\qk7-datahub\backend\public\index.html
```

#### 7. Đăng nhập quản trị viên lần đầu
Tài khoản có sẵn trong bản sao lưu CSDL (`QK7_ThuVienSo.bak`). `USR-001` chưa có vân tay thì đặt tạm `ADMIN_BOOTSTRAP_NO_FP=true`, đăng nhập, đăng ký vân tay, rồi bỏ cờ. Chi tiết: [SETUP_SERVER.md mục A.7](../guides/SETUP_SERVER.md).

#### 8. Mở cổng tường lửa Windows Firewall (Server)
Chạy lệnh PowerShell (Run as Administrator) mở port 8000:
```powershell
New-NetFirewallRule -DisplayName "QK7 Backend 8000" -Direction Inbound -LocalPort 8000 -Protocol TCP -Action Allow
```

---

### 10.2. Quy Trình Khởi Động Server Hàng Ngày

1. **Khởi động hệ thống máy chủ (Backend + AI boxchat):**
   - Click đúp vào tệp `s.bat` tại thư mục `scripts/s.bat` (hoặc chạy lệnh `scripts\s.bat` từ thư mục gốc dự án).
2. **Khởi động trạm quét vân tay trên server (nếu máy server có gắn ZK9500):**
   ```cmd
   cd /d D:\QK7_DataHub\qk7-datahub\fingerprint
   python agent.py
   ```

---

### 10.3. Thiết Lập Máy Trạm Client Quét Vân Tay (192.168.1.X)

1. Trên máy chủ, trong thư mục `fingerprint`, tạo bộ cài: `python build_setup.py --server <IP_MÁY_CHỦ>`. Kết quả: `fingerprint\dist\TQSQK7AgentSetup-V2.exe`.
2. Trên máy con, cài driver ZKTeco ZK9500 bằng tay rồi cắm đầu đọc.
3. Chạy `TQSQK7AgentSetup-V2.exe`. Bộ cài không cần Python hay quyền quản trị, cài vào `%LOCALAPPDATA%\QK7Agent`. Agent không tự chạy cùng Windows; người dùng mở lối tắt khi cần quét.
4. Kiểm tra: mở `https://127.0.0.1:9001/device-id` trên máy con, thấy mã thiết bị là được.

Tệp cài chứa `BRIDGE_TOKEN`, chỉ chia sẻ trong mạng nội bộ. Cách cài thủ công bằng Python và các lỗi thường gặp: [SETUP_SERVER.md Phần C](../guides/SETUP_SERVER.md).

---

### 10.4. Kiểm Tra & Giám Sát Truy Cập Toàn Mạng
* **Cổng giao diện người dùng:** `https://192.168.1.229:8000` *(hoặc IP máy server; `http://` khi `USE_HTTPS=false`)*
* **Tài liệu Swagger API:** `https://192.168.1.229:8000/api-docs` *(khi `APP_MODE=dev`)*
* **API Trợ lý AI boxchat:** `http://127.0.0.1:8001/docs` *(chỉ mở trên máy chủ, chặn cổng 8001 từ mạng ngoài)*
* **Trạm kiểm soát vân tay nội bộ:** `https://127.0.0.1:9001/device-id`

---

## 11. Kiến Trúc Trung Tâm Kiểm Toán & Giám Sát An Ninh SOC

### 11.1. Triết Lý Thiết Kế SOC (Security Operations Center Dual-Theme)
Phân hệ **SecurityAuditLog** (`frontend/src/components/dashboard/SecurityAuditLog.tsx`) được thiết kế nhằm phục vụ kíp trực ban an ninh mạng, cán bộ giám sát tác chiến của Bộ Tư Lệnh 24/7 với 2 chế độ hiển thị chuyên biệt:
- **Dark Mode (Night Ops / Phòng tác chiến đêm):**
  - Nền phân lớp thị giác: Nền gốc `bg-slate-950` / `bg-[#0b0f19]`, thẻ card thống kê & toolbar `bg-slate-900/80` phủ hiệu ứng kính mờ `backdrop-blur-md`.
  - Đường viền và phân cách: `border-slate-800/80` kèm hiệu ứng phát sáng nhẹ (subtle glow), giảm thiểu tối đa hiện tượng lóa và mỏi mắt khi trực ca đêm kéo dài.
- **Light Mode (Day Ops / Văn phòng ban ngày):**
  - Nền `bg-slate-50`, card `bg-white/90`, viền `border-slate-200/90`, văn bản tương phản rõ ràng, bảo đảm khả năng đọc văn bản dưới ánh sáng mạnh.
- **Màu sắc hành động chủ đạo:** Tông màu Xanh Lục Quân (`#166534` Light / `#10b981` Dark, `bg-emerald-700`) đồng nhất toàn hệ thống.

### 11.2. Bốn Thẻ Chỉ Số KPI Tác Chiến Thời Gian Thực (Tactical KPI Cards)
Hệ thống tự động phân loại và tính toán 4 chỉ số KPI ngay trên dữ liệu nhật ký kiểm toán:
1. **Tổng Hoạt Động (Total Activities):** Thống kê tổng số lượng bản ghi kiểm toán trong hệ thống kèm tỷ lệ phát sinh trong 24 giờ qua.
2. **Cảnh Báo An Ninh & Vi Phạm Chính Sách (Security Alerts):** Tự động lọc và đếm các hành vi nguy cơ cao:
   > `Security Alert Actions`: `FINGERPRINT_FAIL`, `ACCESS_DENIED`, `CLEARANCE_VIOLATION`, `SUSPICIOUS_LOGIN`
3. **Thay Đổi Vai Trò & Đặc Quyền (Privilege Mutations):** Giám sát các can thiệp nhạy cảm về phân quyền quân nhân:
   > `Privilege Actions`: `ASSIGN_ROLE`, `ENROLL_FINGERPRINT`, `REVOKE_PERMISSION`, `UPDATE_USER`
4. **Truy Xuất Văn Bản Mật (Document Access Events):** Theo dõi lưu lượng xem và tải các tài liệu quân sự cấp độ Mật, Tối Mật và Tuyệt Mật.

### 11.3. Cơ Chế Giám Sát Trực Tuyến & Tự Động Làm Mới (Live SOC Monitor)
- **Tín hiệu trực tuyến Live Pulse:** Hiển thị huy hiệu `🟢 Hệ thống Trực tuyến` với hiệu ứng xung nhịp (pulse animation), cho phép kíp trực bấm nút Tạm dừng (Pause) hoặc Tiếp tục (Resume) giám sát bất cứ lúc nào.
- **Bộ đếm ngược làm mới (Auto-Refresh Countdown):**
  - Hỗ trợ các chu kỳ: **10 giây**, **30 giây**, hoặc **Tắt**.
  - Thanh tiến trình đếm ngược trực quan (Progress Bar) hiển thị thời gian còn lại trước khi tự động nạp dữ liệu mới nhất từ máy chủ, ngăn chặn việc gián đoạn thao tác của người dùng.

### 11.4. Bảng Nhật Ký SOC Thông Minh & Trích Xuất Thực Thể Mục Tiêu
- **Thời gian Monospace:** Định dạng `YYYY-MM-DD HH:mm:ss` với font chữ đơn cách, bảo đảm tính thẳng hàng và chính xác đến từng giây.
- **Quân nhân & Đơn vị:** Hiển thị Avatar dạng chữ viết tắt với màu sắc quân hàm, tên đầy đủ, chức vụ và đơn vị, cấu hình không ngắt dòng (`whitespace-nowrap`).
- **Phân loại mức độ nghiêm trọng (Severity Pills):**
  - **Critical (Cực kỳ nghiêm trọng):** Vi phạm sinh trắc học vân tay, từ chối cấp quyền, cố ý vượt cấp mật (Màu đỏ).
  - **Warning (Cảnh báo):** Thay đổi vai trò, xóa tệp, khóa tài khoản (Màu cam vàng).
  - **Info (Thông tin):** Đăng nhập thành công, xem văn bản, tải tệp thông thường (Màu xanh dương / xanh lục).
- **Smart Target Entity Extraction:** Tự động dùng biểu thức chính quy (Regex) quét trường ghi chú `note` để nhận diện các mã thực thể mục tiêu và hiển thị thành Tag nổi bật:
  - Mã quân nhân: `USR-[A-Za-z0-9_-]+` (Badge Tím)
  - Mã thiết bị: `DEV-[A-Za-z0-9_-]+` (Badge Cam)
  - Mã vai trò: `ROL-[A-Za-z0-9_-]+` (Badge Xanh lam)
  - Mã văn bản: `DOC-[A-Za-z0-9_-]+` (Badge Xanh ngọc)
- **Nhãn IP Thông Minh:** Tự động phát hiện và đánh dấu các kết nối nội bộ hoặc trạm làm việc cục bộ (`::1`, `127.0.0.1` -> Tag `Localhost`).

### 11.5. Hộp Thoại Điều Tra Sự Cố Chuyên Sâu (Deep Security Incident Inspection Drawer)
- Khi chọn bất kỳ sự kiện nào trên bảng, Drawer/Modal trượt mở từ cạnh phải, cung cấp hồ sơ toàn diện:
  - Thông tin định danh: Log ID, Unix Timestamp, ISO 8601 Timestamp.
  - Chủ thể thực hiện: Mã quân nhân, Họ tên, Đơn vị trực thuộc, Cấp bậc, Địa chỉ IP nguồn.
  - Hành động & Phân loại an ninh: Action code, Severity status, Ghi chú nguyên văn.
  - **Raw JSON Payload:** Trình diễn toàn bộ gói dữ liệu JSON thô với định dạng thụt dòng chuẩn cú pháp, kèm nút bấm **1-click sao chép Clipboard (`navigator.clipboard.writeText`)** để lập báo cáo điều tra sự cố an ninh mạng.

---

## 12. Kiến Trúc Bảng Phân Cấp Đơn Vị Quân Khu Đa Tầng

### 12.1. Thuật Toán Dựng Cây Chỉ Huy & Bảo Vệ Đơn Vị Mồ Côi (Orphan Safeguarding)
Phân hệ **UnitTreeTable** (`frontend/src/components/dashboard/UnitTreeTable.tsx`) giải quyết bài toán biểu diễn cơ cấu tổ chức lực lượng vũ trang quân khu từ bảng quan hệ phẳng `UNIT (unit_id, name, parent_id)`:
1. **Dựng cây thứ bậc đệ quy:**
   - Khởi tạo bảng tra cứu nhanh `Map<string, UnitNode>`.
   - Lặp qua danh sách đơn vị, xác định các nút Gốc (Root) có `parent_id == null` hoặc rỗng.
   - Gắn các nút con vào danh sách `children` của nút cha tương ứng và tự động tính toán tổng số đơn vị con trực thuộc (`childrenCount`).
2. **Cơ chế bảo vệ đơn vị "mồ côi" (Orphan Unit Safeguarding):**
   - Trong môi trường quân đội, khi một cơ quan cấp trên được điều động, giải thể hoặc mã cha chưa kịp đồng bộ, các đơn vị cấp dưới có nguy cơ biến mất khỏi cây thứ bậc.
   - Thuật toán tự động phát hiện những đơn vị có `parent_id` không tồn tại trong tập dữ liệu và chủ động gắn chúng vào cấp Gốc (Root) kèm nhãn chú thích, bảo toàn 100% dữ liệu hiển thị.

### 12.2. Mô Hình Phân Loại Cấp Bậc Tự Động 6 Tầng Quân Sự
Hệ thống sử dụng bộ phân loại từ khóa và biểu thức chính quy để phân loại đơn vị thành 6 cấp hành chính quân đội:

| Phân Cấp | Tiêu Chí Nhận Diện Tên Đơn Vị | Màu Sắc / Badge |
| :--- | :--- | :---: |
| **Cấp Quân Khu** | `Bộ Tư Lệnh`, `Quân Khu`, `BTL` | Xanh Lục Quân (`#166534`) |
| **Cấp Sư Đoàn** | `Sư đoàn`, `Lữ đoàn`, `F[0-9]+`, `Lữ` | Xanh Lam Đậm |
| **Cấp Trung Đoàn** | `Trung đoàn`, `E[0-9]+` | Xanh Dương |
| **Cấp Tiểu Đoàn** | `Tiểu đoàn`, `Đại đội`, `D[0-9]+`, `C[0-9]+` | Xanh Lá Cây |
| **Nhà Trường / Học Viện** | `Trường`, `Học viện`, `Trung tâm Đào tạo` | Cam Vàng |
| **Cơ Quan / Phòng Ban** | `Phòng`, `Ban`, `Trợ lý`, `Bộ phận` | Xám Tro |

### 12.3. Thanh Thống Kê Tương Tác & Tìm Kiếm Tiếng Việt Thông Minh
- **Mini KPI Stat Pills:** Thanh chỉ số tương tác nhanh hiển thị tổng số đơn vị theo từng nhóm cấp bậc. Click vào pill sẽ kích hoạt lọc nhanh và tô sáng các đơn vị thuộc nhóm đó.
- **Tìm kiếm tiếng Việt không dấu (Accent-Insensitive Search):**
  - Tự động chuẩn hóa chuỗi Unicode (NFD normalization) để loại bỏ dấu thanh, cho phép gõ "su doan" vẫn khớp "Sư đoàn".
  - **Tự động mở rộng (Auto-Expand):** Khi tìm thấy kết quả ở tầng con sâu, hệ thống tự động xác định đường dẫn ngược lên gốc và mở rộng tất cả các nút cha, giúp người chỉ huy định vị vị trí đơn vị tức thì.

---

## 13. Đặc Tả Kỹ Thuật Mô-đun Xuất Báo Cáo Kiểm Toán Quân Đội Dạng Excel

### 13.1. Động Cơ Xuất Báo Cáo Phía Client (ExcelJS Engine)
Mô-đun **exportAuditReportExcel** (`frontend/src/utils/exportAuditReportExcel.ts`) thay thế cơ chế xuất CSV giản lược bằng định dạng bảng tính nhị phân Microsoft Excel (`.xlsx`) tiêu chuẩn, tuân thủ 100% biểu mẫu công văn quy chuẩn Quân đội (`Xuất báo cáo mẫu.xlsx`).
- Biên dịch trực tiếp trên trình duyệt bằng thư viện `exceljs`, không cần tải qua trung gian máy chủ.
- Xuất file nhị phân qua `Blob` kiểu MIME:
  `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`

### 13.2. Cấu Trúc Biểu Mẫu Công Văn Hành Chính Quân Sự Chuẩn Mực

```text
Row 1:  [A1:D1] PHÒNG THAM MƯU HÀNH CHÍNH      [E1:I1] CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
Row 2:  [A2:D2] TỔ CÔNG NGHỆ THÔNG TIN         [E2:I2] Độc lập - Tự do - Hạnh phúc
Row 3:  [A3:D3] Số: ....../BC-CNTT             [E3:I3] TP. Hồ Chí Minh, ngày DD tháng MM năm YYYY
Row 4:  (Dòng trống)
Row 5:  [A5:I5] NHẬT KÝ HOẠT ĐỘNG - THƯ VIỆN SỐ (14pt BOLD, MERGE CENTER, HEIGHT 28)
Row 6:  [A6:I6] TIÊU ĐỀ 9 CỘT DỮ LIỆU (FILL #FFC000, 11pt BOLD, THIN BORDER)
Row 7+: DỮ LIỆU NHẬT KÝ (Times New Roman 11pt, Thin Border các ô)
Row N+2:                                       [H:I]   NGƯỜI LẬP (11pt BOLD)
Row N+6:                                       [H:I]   Thiếu tá QNCN Nguyễn Mạnh Nam (12pt BOLD)
```

### 13.3. Đặc Tả Kỹ Thuật 9 Cột Dữ Liệu Bảng Tính

| STT | Tên Cột | Chiều Rộng (Width) | Kiểu Dữ Liệu | Định Dạng Căn Lề | Ghi Chú |
| :---: | :--- | :---: | :---: | :---: | :--- |
| **A** | **Mã Log** | 14 | Chuỗi | Căn giữa | `LOG-xxx` hoặc mã tự tăng |
| **B** | **Thời Gian** | 22 | Thời gian | Căn giữa | Định dạng `YYYY-MM-DD HH:mm:ss` |
| **C** | **Mã Quân Nhân** | 16 | Chuỗi | Căn giữa | `USR-xxx` |
| **D** | **Họ Tên Quân Nhân** | 25 | Chuỗi | Căn trái | Tên đầy đủ quân nhân |
| **E** | **Hành Động** | 22 | Chuỗi | Căn giữa | Mã hành vi kiểm toán (`LOGIN`, `VIEW`...) |
| **F** | **Nhóm Phân Loại** | 20 | Chuỗi | Căn giữa | Xác thực, Tài liệu, An ninh, Hệ thống |
| **G** | **Đối Tượng / Văn Bản** | 22 | Chuỗi | Căn giữa | Mã tài liệu, mã quân nhân tác động |
| **H** | **Địa Chỉ IP** | 18 | Chuỗi | Căn giữa | Địa chỉ IP máy trạm phát sinh |
| **I** | **Ghi Chú** | 35 | Chuỗi | Căn trái | Nội dung diễn giải chi tiết |

- **Quy chuẩn Font & Đường viền:** Toàn bộ bảng tính sử dụng duy nhất phông chữ **Times New Roman** kích thước 11pt (riêng tiêu đề 14pt, tên người ký 12pt). Toàn bộ tiêu đề cột được đổ màu nền vàng cam **`#FFC000`**. Mọi ô dữ liệu đều áp dụng khung viền mảnh chuẩn mực (`border: { top, left, bottom, right: { style: 'thin' } }`).
- **Khối ký duyệt báo cáo:** Đặt tại cột H và I, cách 2 dòng sau bảng dữ liệu với tiêu đề `NGƯỜI LẬP` và chức danh quân nhân ký duyệt `Thiếu tá QNCN Nguyễn Mạnh Nam`.

---

## 14. Kiến Trúc Giao Diện Kép Đa Nền Tảng (Dual-Platform Desktop & iPadOS Touch UI Engine)

### 14.1. Bối Cảnh & Thách Thức Vận Hành Đa Thiết Bị Quân Khu 7
Trong môi trường công tác tại Trường Quân sự Quân khu 7:
- **80% thời gian chỉ huy & tác chiến:** Thủ trưởng, sĩ quan tác chiến sử dụng máy tính bảng **iPad Air M4 (11-inch & 13-inch)** khi cơ động tại sở chỉ huy, phòng họp tác chiến, thực địa.
- **Tại văn phòng cố định:** Cán bộ văn thư, quản trị viên sử dụng máy tính bàn (Desktop PC Widescreen tỉ lệ 16:9).
- **Thách thức:** Việc ép một layout PC co giãn thông thường (Responsive đơn thuần) khiến giao diện trên iPad bị bể nặng: Header rớt thành nhiều dòng, tên quân nhân bị cắt cụt, thanh điều hướng bị gãy đôi, và các nút bấm quá nhỏ không phù hợp thao tác ngón tay. Do đó, hệ thống đã kiến tạo kiến trúc **Dual-Platform chuyên biệt**.

### 14.2. Đặc Tả Thông Số Viewport iPad Air M4
Hệ thống được thiết kế và kiểm thử thực tế trên thiết bị iPad Air M4 thông qua 4 trình duyệt iPadOS: **Safari, Google Chrome, Google App và Cốc Cốc**:
- **Chế độ Nằm Ngang (Landscape - Chế độ thao tác chính):** Kích thước thực tế `1210 × 802 px`, tỉ lệ W/H = `1.51`.
- **Chế độ Nằm Dọc (Portrait):** Kích thước thực tế `834 × 1178 px`, tỉ lệ W/H = `0.71`.
- **Quy chuẩn Apple Human Interface Guidelines:** Vùng chạm tối thiểu (Touch Target) đạt chuẩn **≥ 44 × 44 px**, khoảng cách an toàn (padding/margin) mở rộng chống bấm nhầm ngón tay khi tác chiến khẩn trương.

### 14.3. Mô-Đun Quản Lý Trạng Thái Thiết Bị (`DeviceModeContext` & `useDeviceMode`)
- **Tự nhận diện là mặc định:** mở web là chế độ **Auto**. Gạt tay chỉ lưu trong `sessionStorage` (khoá `qk7_manual_device_mode`), mở lại web lại về Auto; chọn đúng chế độ máy đã nhận ra thì vẫn là Auto. Giá trị cũ còn trong `localStorage` được xoá khi tải trang.
- **Hook `useDeviceMode`:** Cung cấp thuộc tính `deviceMode`, `isPC`, `isIPad` và hàm `setDeviceMode` cho toàn bộ cây component React.
- **Bộ chuyển đổi thông minh `DeviceModeSwitch`:**
  - Đặt tại góc phải thanh Header (bên cạnh đồng hồ hệ thống).
  - Hỗ trợ xem nhanh Popover thông số kỹ thuật thiết bị: Viewport thực tế, DPR, Touch Area, Gestures, Định dạng tối ưu.
  - **Hỗ trợ toàn diện 2 Theme:**
    - **Light Mode:** Nền `bg-emerald-50/70`, viền `border-emerald-200/80`, nút kích hoạt đổ màu Xanh Lục Quân thương hiệu QK7 (`#166534`, `bg-[#166534] text-white`). Popover nền trắng tinh khiết `#ffffff`, viền xanh lục nhạt thanh lịch.
    - **Dark Mode:** Nền `bg-slate-900/80`, viền `border-slate-800`, nút kích hoạt tím dạ quang sang trọng.

### 14.4. Cơ Chế Điều Hướng Chuyển Trang Phân Biệt Giữa PC & iPad
Nhằm giải quyết triệt để lỗi nhảy giao diện và đáp ứng thói quen thao tác của từng thiết bị:
1. **Trên Chế Độ iPad Air M4 (`deviceMode === 'ipad'`):**
   - Sử dụng thanh điều hướng trung tâm căn giữa dạng **Segmented Navigation Bar**.
   - Thiết kế dạng viên thuốc lớn, tích hợp hiệu ứng trượt mượt mà (smooth pill glider transition) tối ưu cho việc quan sát trực quan trên máy tính bảng.
2. **Trên Chế Độ Máy Tính Bàn (`deviceMode === 'pc'`):**
   - **Loại bỏ Dynamic Sliding Pill Indicator (Hiệu ứng viên thuốc trượt):** Do mỗi trang trong hệ thống mount component Header riêng, việc dùng indicator trượt động tính theo `offsetLeft` gây hiện tượng nhảy vị trí và chớp nháy (layout shift) khi chuyển từ "Đơn vị của tôi" sang "Quản trị".
   - **Phục hồi cụm nút bấm cũ chuyển trang màu sắc chuyên biệt:**
     - Nút **Đăng tải**: Tông màu Xanh ngọc Emerald (`bg-emerald-50 text-emerald-700 border-emerald-300`).
     - Nút **Trung tâm thư viện số**: Tông màu Xanh lam Blue (`bg-blue-50 text-blue-700 border-blue-300`).
     - Nút **Đơn vị của tôi**: Tông màu Tím Violet (`bg-purple-50 text-purple-700 border-purple-300`).
     - Nút **Quản trị**: Tông màu Vàng cam Amber (`bg-amber-50 text-amber-700 border-amber-300`).
   - Cụm nút bấm độc lập giúp tốc độ chuyển trang tức thì (0ms latency), ổn định tuyệt đối và không phụ thuộc vào tọa độ DOM.

---

## 15. Phân Hệ Quản Lý Tài Liệu Đơn Vị Trực Thuộc (`MyUnitPage`) & Chuẩn Hóa Danh Xưng Thư Viện Số

### 15.1. Chuẩn Hóa Danh Xưng "Trung Tâm Thư Viện Số" Toàn Diện
Nhằm chuẩn hóa thuật ngữ hành chính quân sự của Trường Quân sự Quân khu 7:
- Toàn bộ các chữ hiển thị `"Portal"` hoặc `"PORTAL"` trên toàn bộ giao diện đã được chuyển đổi thành **`"Trung tâm thư viện số"`**:
  - Thanh Header điều hướng (Desktop nav pills & iPad segmented glider).
  - Tiêu đề và biểu ngữ phụ của trang tra cứu văn bản (`PortalPage.tsx`).
  - Huy hiệu phân loại tài khoản đăng nhập nhanh (`LoginForm.tsx`: `Cấp 3 • Trung tâm thư viện số`).
  - Menu cá nhân trong Popover đại diện người dùng (`User Profile Menu`).
  - Ngăn kéo điều hướng dành cho thiết bị di động / máy tính bảng (`Mobile Navigation Drawer`).
- **Cam kết bảo toàn hạ tầng:** Giữ nguyên 100% đường dẫn URL nội bộ (`/portal`), hằng số định tuyến `ROUTE_PATHS.PORTAL` và API endpoint backend để bảo đảm không xảy ra bất kỳ lỗi hồi quy định tuyến nào.

### 15.2. Kiến Trúc Phân Hệ "Đơn Vị Của Tôi" (`MyUnitPage` - `/my-unit`)
- **Mục tiêu phân hệ:** Đáp ứng nhu cầu phân cấp quản lý tài liệu theo chiều dọc. Mỗi cơ quan, đơn vị trực thuộc Quân Khu 7 (Sư đoàn, Lữ đoàn, Trung đoàn, Phòng ban Tham mưu...) có một không gian số riêng để quản lý, lưu trữ và khai thác các văn bản nội bộ chuyên biệt.
- **Các tính năng nòng cốt trên giao diện:**
  - **Banner nhận diện đơn vị:** Hiển thị tên cơ quan/đơn vị trực thuộc của quân nhân đang đăng nhập, cấp bậc và số lượng tài liệu đang lưu hành.
  - **Bộ lọc đa chiều thời gian thực:** Lọc tài liệu theo mức độ bảo mật (Công Khai, Nội Bộ, Mật, Tối Mật, Tuyệt Mật), loại văn kiện (Kế hoạch, Mệnh lệnh, Báo cáo, Chỉ thị, Hướng dẫn) và đơn vị phát hành.
  - **Tích hợp xác thực vân tay 2FA:** Cho phép xem trước trực tiếp (Preview Inline) và tải về tệp PDF đính kèm. Đối với tài liệu độ mật Cấp 3, 4, 5, hệ thống tự động kích hoạt `FingerprintScanModal` để bảo vệ an ninh tuyệt đối.
  - **Tương thích hoàn hảo Dual-Platform:** Giao diện lưới thẻ tài liệu (Document Grid) và bảng danh sách tự động co giãn tối ưu trên cả màn hình máy tính bàn lẫn màn hình cảm ứng iPad Air M4.

---

## 16. Kiến Trúc Giao Diện Tự Thích Ứng Chống Bể Layout Mọi Mức Phóng To (Adaptive Zoom-Proof Layout Engine)

### 16.1. Bối Cảnh & Thách Thức Khi Phóng To Màn Hình (Browser Zooming 125% – 200%)
Trong môi trường công tác thực tế tại Trường Quân sự Quân khu 7:
- Cán bộ và chỉ huy thường phóng to trình duyệt (125%, 150%, 175%, 200%) để theo dõi chi tiết văn bản hoặc sử dụng màn hình laptop có độ phân giải phổ thông (1366×768, 1536×864).
- Khi phóng to 175% trên màn hình Full HD (1920×1080), kích thước viewport thực tế co hẹp chỉ còn **~1097px** (trên màn hình 1536px chỉ còn ~877px).
- **Hệ quả của layout cũ khi chưa tối ưu:**
  - Nút điều hướng không có `whitespace-nowrap`, dẫn đến khi bị co hẹp, chữ bị ngắt dòng thành 2–3 tầng (*"Trung / tâm thư / viện số"*, *"Đơn / vị của / tôi"*).
  - Chiều rộng cố định của các thành phần vượt quá viewport khiến nút `DeviceModeSwitch` bị cắt đôi, nút `ThemeToggle` và `User Profile` bị đẩy mất khỏi mép phải màn hình.
  - Thanh tab phụ chuyển sang chế độ cuộn ẩn thanh cuộn (`no-scrollbar`) nhưng không có nút điều hướng, khiến người dùng dùng chuột máy tính không cuộn được và các tab chức năng cuối bị ẩn.

### 16.2. Giải Pháp Kiến Trúc Header Đa Tầng Thích Ứng (3-Tier Adaptive Header Engine)
Hệ thống thiết kế giải pháp phản hồi kích thước viewport theo 3 tầng trạng thái tự động:
1. **Tier 1 — Widescreen Mode (Viewport ≥ 1536px / Zoom 100%):**
   - Hiển thị đầy đủ Logo, Tên hệ thống, Phụ đề quân sự và Đồng hồ số thời gian thực (`liveClock`).
   - Cụm nút điều hướng nhanh hiển thị đầy đủ icon và nhãn dài chính quy: `Đăng tải`, `Trung tâm thư viện số`, `Đơn vị của tôi`, `Quản trị`.
   - Nút đại diện quân nhân hiển thị đầy đủ Họ tên và Cấp độ bảo mật.
2. **Tier 2 — Compact Text Mode (1280px ≤ Viewport < 1536px / Zoom 125% – 150%):**
   - Phụ đề quân sự áp dụng cơ chế `truncate max-w-[220px]`.
   - Nút điều hướng tự động rút ngắn nhãn: *"Thư viện số"*, *"Đơn vị"*, tiết kiệm hơn 120px bề ngang.
   - Giữ nguyên các thao tác trực tiếp mà không cần ẩn bớt công cụ.
3. **Tier 3 — Icon-Only Tooltip Mode (Viewport < 1280px / Zoom 175% – 200%):**
   - Ẩn phụ đề đơn vị và đồng hồ số để nhường toàn bộ không gian cho tác vụ chính.
   - Cụm điều hướng nhanh chuyển sang dạng **Icon Button chuẩn kích thước 36×36px**, tích hợp **Ant Design `<Tooltip>`** hiển thị nhãn đầy đủ khi rê chuột.
   - Cụm điều khiển trọng yếu (`DeviceModeSwitch`, `ThemeToggle`, `User Profile`) được bảo vệ bằng `shrink-0`, cam kết **100% hiển thị đầy đủ trên mọi mức phóng to (kể cả zoom 200%)**.

### 16.3. Kiến Trúc Thanh Tab Quản Trị Tương Tác Hai Chiều (Smart Horizontal Tab Strip)
- **Cơ chế cuộn bánh xe chuột (`onWheel`):** Bắt sự kiện cuộn chuột dọc trên desktop và chuyển hóa mượt mà thành cuộn ngang (`tabStripRef.current.scrollLeft += e.deltaY`).
- **Nút điều hướng hai đầu:** Bổ sung nút cuộn trái (`ChevronLeft`) và nút cuộn phải (`ChevronRight`) cho phép di chuyển tức thì 220px mỗi lần bấm (`scrollBy({ behavior: 'smooth' })`).
- **Tự động căn giữa tab kích hoạt (`scrollIntoView`):** Khi chuyển tab (bằng click hoặc từ sidebar), tab mục tiêu tự động trượt vào trung tâm khung nhìn (`inline: 'center'`).
- **Chuẩn hóa tinh gọn:** Loại bỏ nút `[ ≡ Danh mục ]` trùng lặp ở hàng thứ 2, nhường toàn bộ không gian ngang cho 10 tab chức năng quản trị.

### 16.4. Tối Ưu Hóa Giao Diện Thanh Bên Sidebar
- Loại bỏ nút toggle `< Thu gọn danh mục` ở đáy sidebar (vốn bị trùng lặp với nút gạt ở đầu header sidebar).
- Điều chỉnh khoảng đệm chân trang (`pb-4`), mang lại trải nghiệm thị giác gọn gàng, liền mạch và tập trung hoàn toàn vào 10 danh mục quản trị.

---

## 17. Kiến Trúc Phân Hệ Giám Sát Phiên Đang Trực Tuyến (Active Online Sessions Real-time Monitoring Engine)

### 17.1. Bối Cảnh Tác Chiến & Yêu Cầu An Ninh Mạng Quân Khu
Trong môi trường mạng quân sự nội bộ của Trường Quân sự Quân khu 7:
- Các cán bộ, sĩ quan và nhân viên tác chiến đồng thời kết nối vào hệ thống từ nhiều loại thiết bị: máy tính bàn văn phòng (Desktop PC Widescreen), máy tính bảng tác chiến di động (**iPad Air M4**) và thiết bị đầu cuối chuyên dụng.
- Nhằm phòng chống rủi ro chiếm đoạt phiên làm việc (Session Hijacking), tài khoản bị chia sẻ trái phép hoặc cán bộ rời vị trí quên đăng xuất, hệ thống triển khai phân hệ **Giám Sát Phiên Đang Trực Tuyến (`SessionsPage.tsx` - `/sessions`)** cung cấp bảng điều khiển trung tâm (Command Center Telemetry) cho kíp trực tác chiến mạng.

### 17.2. Chu Kỳ Thăm Dò Thời Gian Thực (Live 15s Polling) & Chỉ Báo Xung Nhịp
- **Thăm dò trực tiếp tự động:** Cứ mỗi **15 giây**, giao diện tự động gửi truy vấn `GET /api/admin/sessions` để cập nhật trạng thái các phiên đang kết nối, hiển thị nhãn trạng thái `LIVE 15s` với hiệu ứng nhấp nháy phát quang (`animate-ping`).
- **Phân loại 3 mức độ nhịp đập phiên làm việc:**
  1. 🟢 **Đang hoạt động (Active):** `idle_seconds <= 120s` (có thao tác trong vòng 2 phút). Điểm sáng nhấp nháy xanh lục, nhãn `"Đang trực"`.
  2. 🟡 **Chờ thao tác (Idle):** `120s < idle_seconds <= 7200s` (từ 2 đến 120 phút không phát sinh thao tác mới). Điểm sáng vàng kim, hiển thị số phút chờ dạng `tabular-nums`.
  3. 🔴 **Cảnh báo treo (Hanging / Warning):** `idle_seconds > 7200s` (quá 2 giờ không hoạt động). Điểm sáng đỏ nhấp nháy, cảnh báo máy trạm không người trông coi. Hệ thống tự động thu hồi phiên sau 180 phút (`sessionIdleTimeoutMinutes`).

### 17.3. Trình Bóc Tách User-Agent Quân Sự (Military User-Agent Parsing Engine)
Hệ thống tích hợp bộ phân tích chuỗi User-Agent trực tiếp tại frontend và backend:
- Loại bỏ chuỗi User-Agent kỹ thuật thô dài dòng và rối mắt (`Mozilla/5.0 (Windows NT 10.0; Win64; x64)...`).
- Chuyển đổi thành định dạng thông tin thiết bị chuẩn mực:
  - **Biểu tượng thiết bị:** Máy tính để bàn (`Monitor` / `Laptop`), Máy tính bảng iPad (`Tablet`), Điện thoại di động (`Smartphone`).
  - **Hệ điều hành nhận diện:** Windows, macOS, iPadOS, iOS, Android, Linux.
  - **Trình duyệt nhận diện:** Chrome, Microsoft Edge, Safari, Mozilla Firefox, Opera, Cốc Cốc.
  - **Hiển thị trực quan:** Định dạng `Windows • Chrome` hoặc `iPadOS • Safari` với icon minh họa rõ ràng.

### 17.4. Quy Chuẩn Typography Tabular-Nums & Cân Xứng Bảng Toàn Diện
- **Ép kiểu số liệu đơn cự ly (`font-mono tabular-nums text-sm`):** Áp dụng cho toàn bộ cột Địa chỉ IP, Thời gian đăng nhập (`login_time`), Hoạt động cuối (`last_activity`) và Thời gian chờ (`idle_time`), bảo đảm các con số luôn thẳng hàng tuyệt đối như màn hình radar quân sự.
- **Cân giữa đồng bộ 100% (`text-center`):** Toàn bộ tiêu đề cột (`<th>`) và ô dữ liệu (`<td>`) từ Trạng thái, Quân nhân, Thiết bị, IP, Thời gian đăng nhập, Hoạt động cuối, Thời gian chờ đến Thao tác đều được căn giữa, loại bỏ hoàn toàn cảm giác lệch trục thị giác.
- **Quy chuẩn độ rộng bảng an toàn (`min-w-[1280px]` & `table-auto`):** Ngăn chặn triệt để hiện tượng co ép chữ hoặc tràn mép bảng trên màn hình độ phân giải thấp và khi phóng to màn hình 150% - 200%.

### 17.5. Cơ Chế Ngắt Phiên Cưỡng Bức (Kill Session Engine) & Bảo Vệ Quản Trị Viên
- **Ngắt phiên đơn lẻ (`killSessionById`):** Gọi endpoint `POST /api/admin/sessions/:id/kill`. Quản trị viên có thể ngắt kết nối của bất kỳ phiên làm việc nào bị nghi vấn an ninh chỉ với một thao tác.
- **Thu hồi toàn bộ phiên đa thiết bị (`revokeAllUserSessions`):** Gọi endpoint `POST /api/admin/sessions/user/:userId/revoke-all` để cưỡng bức đăng xuất tài khoản quân nhân khỏi mọi máy tính và iPad trong toàn mạng quân khu khi phát hiện sự cố bảo mật nghiêm trọng.
- **Cơ chế tự bảo vệ an toàn (Self-Kill Protection):** Phiên làm việc hiện tại của chính Quản trị viên đang đăng nhập được gán cờ `is_current: true`. Hệ thống hiển thị huy hiệu `Phiên hiện tại` với icon `ShieldCheck` màu xanh ngọc và vô hiệu hóa nút hủy, ngăn chặn tuyệt đối tình huống Quản trị viên tự khóa chính mình ra khỏi hệ thống.
- **Ghi nhận vết kiểm toán:** Mọi hành vi ngắt phiên đều được ghi nhận vào `ACCESS_LOG` với hành động `SESSION_KILL` kèm IP và mã người thực hiện.

---

## 18. Kiến Trúc Thùng Rác Tài Liệu Tác Chiến & Khôi Phục Dữ Liệu An Toàn 2 Bước (Tactical Trash Bin & Double-Safety Recovery Engine)

### 18.1. Vòng Đời Xóa Mềm Tài Liệu Quân Sự (Soft Delete Lifecycle)
Tài liệu số trong Quân Khu 7 mang tính bảo mật và pháp lý cao, không thể tùy tiện xóa bỏ hoàn toàn ngay lập tức:
- Khi người dùng có thẩm quyền thực hiện thao tác xóa văn bản (`DELETE /api/documents/:fileId`), hệ thống áp dụng cơ chế **Xóa Mềm (Soft Delete)**:
  - Cập nhật bản ghi trong SQL Server: `deleted_at = GETDATE()`, `deleted_by = @uid`, `deleted_reason = @reason`.
  - Tệp tin PDF vật lý trên ổ đĩa (`uploads/YYYY/MM/...`) vẫn được bảo toàn nguyên vẹn với mã băm SHA-256.
  - Tài liệu ngay lập tức ẩn khỏi Trung tâm thư viện số (`/portal`), Bàn làm việc văn thư (`/document-desk`) và Đơn vị của tôi (`/my-unit`), đồng thời chuyển vào danh sách lưu trữ của Thùng rác tài liệu (`TrashPage.tsx` - `/trash`).
- **Kiểm soát độ mật:** Endpoint `GET /api/documents/trash` chỉ mở cho người có quyền `DOC_TRASH_VIEW` (hoặc Quản trị viên `ROL-01`) và bắt buộc lọc theo cấp độ mật: `d.security_level_id <= @clearance`.

### 18.2. Khôi Phục Tài Liệu Tác Chiến (Single & Batch Restore Actions)
- **Khôi phục đơn lẻ (`POST /api/documents/:fileId/restore`):** Đặt lại `deleted_at = NULL, deleted_by = NULL, deleted_reason = NULL`, tài liệu lập tức xuất hiện trở lại trong thư viện số, ghi log `DOC_RESTORE`.
- **Khôi phục hàng loạt (Batch Restore):** Cho phép Quản trị viên chọn checkbox nhiều tài liệu cùng lúc và khôi phục toàn bộ trong một thao tác duy nhất, tiết kiệm thời gian xử lý khi cần phục hồi nhiều hồ sơ tác chiến.

### 18.3. Cơ Chế Xóa Vĩnh Viễn An Toàn 2 Bước (Double-Safety Purge Engine)
Xóa vĩnh viễn (`DELETE /api/documents/:fileId/purge`) là hành động phá hủy dữ liệu không thể hoàn tác. Để loại trừ hoàn toàn nguy cơ bấm nhầm do thao tác vội vàng:
- **Hộp thoại cảnh báo màu Đỏ Quân Kỳ (`#b91c1c` / red-600):** Cảnh báo mức độ rủi ro tối cao, hiển thị rõ ràng mã tài liệu, trích yếu văn bản, dung lượng tệp và hậu quả không thể đảo ngược.
- **Xác nhận 2 bước nghiêm ngặt:**
  - *Bước 1:* Quản trị viên bấm nút `Xóa vĩnh viễn`. Hộp thoại an toàn xuất hiện với thông điệp cảnh báo quân sự.
  - *Bước 2:* Bắt buộc gửi mã xác nhận `confirm === fileId` (hoặc nhập chính xác từ khóa bảo vệ `XAC NHAN XOA` khi dọn sạch thùng rác). Nếu chuỗi xác nhận không khớp, Gateway lập tức từ chối `400 Bad Request`.
- **Thực thi phá hủy vật lý:** Khi xác thực hợp lệ, máy chủ xóa tệp tin PDF trên đĩa vật lý bằng `fs.unlinkSync`, sau đó xóa bản ghi khỏi bảng `DOCUMENT` trong SQL Server và ghi vết `ACCESS_LOG` với mức cảnh báo `DOC_PURGE` (Critical).

### 18.4. Loại Bỏ Tàn Dư Màu AI Mặc Định & Bố Cục Bảng Rộng Rãi
- **Đồng bộ bảng màu Quân đội:** Xóa bỏ hoàn toàn màu tím AI mặc định ở tab sidebar và nút bấm của Thùng rác, thay thế bằng bảng màu chuẩn: Xanh Lục Quân (`#166534`), Vàng Kim (`#fbbf24`), Đỏ Quân Kỳ (`#b91c1c`).
- **Bố cục bảng tối ưu:** Thiết lập `min-w-[1150px]` và `table-auto`, các cột Trích yếu, Mã hiệu, Đơn vị phát hành, Người xóa, Ngày xóa và Thao tác có khoảng đệm rộng rãi, chống hiện tượng tràn dòng hoặc đè chữ.

---

## 19. Kiến Trúc Quản Lý Phân Quyền Nâng Cao & Kéo Thả Thứ Tự Trực Quan (Granular Permissions, Subgroups & Drag-and-Drop Order Engine)

### 19.1. Mô Hình Phân Quyền Kép: Vai Trò (`ROLE_PERMISSION`) & Cá Nhân Trực Tiếp (`USER_PERMISSION`)
Hệ thống áp dụng mô hình phân quyền ma trận đáp ứng yêu cầu linh hoạt trong quân đội:
1. **Phân quyền theo Vai trò (Role-Based Access Control):** Gán tập quyền chuẩn cho các nhóm chức danh thông qua bảng `ROLE_PERMISSION` (Quản trị viên, Thủ trưởng đơn vị, Sĩ quan tác chiến, Cán bộ văn thư, Chiến sĩ độc giả).
2. **Phân quyền Trực tiếp Cá nhân (Direct User Permissions):** Cho phép chỉ định quyền đặc thù cho một cá nhân quân nhân thông qua bảng `USER_PERMISSION`. Mô hình hỗ trợ:
   - `expires_at`: Cấp quyền có thời hạn phục vụ nhiệm vụ đột xuất hoặc chiến dịch ngắn ngày, tự động hết hạn mà không cần thu hồi thủ công.
   - `note`: Ghi chú lý do phê duyệt giao quyền phục vụ công tác thanh tra.
   - Trong quá trình xác thực (`getUserPermissions`), hệ thống tự động gộp (Union) quyền từ vai trò và quyền cá nhân trực tiếp còn hiệu lực.

### 19.2. Cơ Chế Kéo - Thả (Drag & Drop) Sắp Xếp Thứ Tự Trực Quan
- **Xóa bỏ Pain-point "Sort Order":** Trước đây, việc nhập số thứ tự `Sort order tổng` thủ công trong form gây bối rối lớn cho người dùng (phải nhớ các số thứ tự cũ, dễ gây trùng lặp hoặc nhảy thứ tự lộn xộn).
- **Tích hợp cơ chế Kéo - Thả chuẩn HTML5:**
  - Mỗi hàng quyền trong Bảng danh mục quyền (`AdminDashboardPage.tsx`) được tích hợp tay cầm kéo-thả chuyên dụng (`GripVertical` icon) với tooltip hướng dẫn trực quan.
  - Hiệu ứng phản hồi trạng thái kéo: Hàng đang được kéo giảm độ mờ (`opacity-40 scale-[0.99]`), viền vàng hổ phách phát sáng, đường viền trên hàng đích hiển thị rõ vị trí thả mới.
  - **Cập nhật giao diện tức thì (Optimistic UI Update):** Thứ tự các quyền trên bảng lập tức thay đổi ngay khi nhả chuột, mang lại cảm giác mượt mà 0ms độ trễ.
  - **Đồng bộ giao dịch Backend (`PUT /api/admin/permissions/reorder`):** Gửi mảng `[{ permission_id, sort_order }]` về Gateway. Máy chủ Express mở một **SQL Transaction nguyên tử** cập nhật tuần tự toàn bộ thứ tự mới trong CSDL và ghi nhận vết `writeAccessLog`. Nếu có sự cố, hệ thống tự động rollback trạng thái trên UI và hiển thị thông báo `AnimatedToast`.

### 19.3. Tối Ưu Form Modal Thêm/Sửa Quyền (Intuitive Split Grid Modal)
Form nhập liệu quyền được tái cấu trúc hoàn toàn:
- **Lưới 2 cột (`grid grid-cols-2 gap-4`):** Bố trí gọn gàng các trường Mã quyền (`permission_id`), Tên quyền (`name`), Nhóm quyền (`group_code`) và Mức độ nghiêm trọng (`severity`).
- **Phân vùng Phân loại con (Subgroup Partition):** Được đóng khung trong một khối Fieldset chuyên biệt với viền màu hổ phách nhạt (`border-amber-500/20 bg-amber-500/5`), tiêu đề Legend rõ ràng, nhóm 3 trường: Mã phân loại con (`subgroup_code`), Tên phân loại con (`subgroup_name`) và Thứ tự trong nhóm (`subgroup_order`).
- **Loại bỏ hoàn toàn ô nhập `Sort order tổng`** trong modal để tránh gây nhầm lẫn cho cán bộ quản trị.

### 19.4. Bảng Phân Cấp Mức Độ Rủi Ro 4 Tông Màu & Huy Hiệu Nhóm Quyền Quân Sự
- **Dropdown mức độ rủi ro (`severity`) chuẩn 4 cấp:**
  - 🟢 **READ (Chỉ đọc / Xem):** Mức độ an toàn cao nhất, điểm chấm màu xanh lục Emerald.
  - 🟡 **WRITE (Ghi / Thêm mới):** Mức độ nghiệp vụ thông thường, điểm chấm màu vàng kim Amber.
  - 🟣 **SECURITY (Bảo mật / Cấu hình):** Mức độ tác động cấu hình hệ thống, điểm chấm màu tím Violet.
  - 🔴 **DELETE (Xóa / Nguy hiểm):** Mức độ rủi ro tối cao, điểm chấm màu đỏ quân đội Red.
- **Hệ thống Huy hiệu Nhóm quyền động (Dynamic Group Badges):**
  - `DOCUMENT`: Xanh lam Blue (`bg-blue-500/10 text-blue-600 border-blue-500/20`).
  - `SYSTEM`: Tím Slate (`bg-purple-500/10 text-purple-600 border-purple-500/20`).
  - `USER`: Xanh lục Emerald (`bg-emerald-500/10 text-emerald-600 border-emerald-500/20`).
  - `ROLE`: Hổ phách Amber (`bg-amber-500/10 text-amber-600 border-amber-500/20`).
  - `FINGERPRINT`: Tím Fuchsia (`bg-fuchsia-500/10 text-fuchsia-600 border-fuchsia-500/20`).
  - `AUDIT`: Đỏ Rose (`bg-rose-500/10 text-rose-600 border-rose-500/20`).

---

## 20. Kiến Trúc Header AI Slide-Over Drawer & Khám Phá Hệ Thống Tự Động (Header AI Drawer & Guided Tour Engine)

### 20.1. Ngăn Kéo Trợ Lý AI Tác Chiến Nổi (Header AI Slide-Over Drawer)
Nhằm hỗ trợ thủ trưởng và cán bộ tác chiến tra cứu nhanh điều lệnh và chỉ thị mà không cần rời khỏi màn hình làm việc hiện tại:
- **Cơ chế trượt tức thì (Slide-Over Drawer 380px):** Kích hoạt bằng nút bấm Trợ lý AI trên Header hoặc phím tắt. Ngăn kéo trượt ra êm ái nhờ cơ chế lò xo vật lý (`--ux-spring`), tích hợp lớp kính mờ `backdrop-blur-md`.
- **Tương tác đàm thoại tác chiến:** Hỗ trợ đầy đủ định dạng văn bản Markdown, hiển thị công thức, bảng biểu, danh sách tài liệu trích dẫn (`citations`) kèm số trang PDF và quá trình suy luận quân sự (`think`).
- **Gợi ý tác chiến nhanh (Quick Prompts):** Cung cấp sẵn các nút bấm câu hỏi thông dụng về phương án tác chiến, bảo mật tài liệu và hướng dẫn nghiệp vụ.

### 20.2. Cơ Chế Khám Phá Hệ Thống Tự Động (Guided Tour Engine)
Dành cho Đại biểu (`isGuest`) và, từ v1.8.163, cả cán bộ ở hai cổng (mở bằng mục "Hướng dẫn sử dụng"; màn chào `StaffWelcome` cho Trung tâm Dữ liệu số, `CommandWelcome` cho Hệ thống Quản lý Đào tạo; chỉ hiện phần đúng quyền của tài khoản, không bấm Lưu/Xoá/Duyệt). Mã nạp trễ (`TourLayer`), nội dung ở `constants/tours/`.

- **Màn chào:** `continueAsGuest` đặt cờ trong `sessionStorage`; vào trang xong thì `GuestWelcome` hiện lời chào và mời xem hướng dẫn thanh đầu trang. Cờ chỉ dùng một lần cho mỗi lần vào.
- **Bốn hướng dẫn riêng:** Thanh đầu trang, Văn bản số, Bài giảng số, Thư viện số. Nội dung và bộ chọn mục tiêu của Đại biểu nằm ở `constants/guestTours.ts`, của cán bộ ở `constants/tours/`.
- **Mở lại:** nút "Khám phá hệ thống" (`TourButton`) trên ba trang, hoặc mục "Hướng dẫn sử dụng" trong bảng tài khoản.
- **Di chuyển:** `SpotlightTour` chờ mục tiêu xuất hiện và đứng yên, sau đó cuộn trang và trượt khung sáng trong cùng một vòng lặp. `utils/spotlightLayout.ts` (hàm thuần) chọn chỗ cuộn và bên đặt thẻ để không che mục tiêu; màn hình quá thấp thì thẻ dạt sang mép che ít nhất.
- **Phòng đọc, trình xem bài giảng, giờ dạy** được giới thiệu bằng hình minh hoạ (`TourFigure`), không mở tài liệu thật để khỏi tăng lượt xem và ghi nhật ký truy cập.
- **Khi đổi giao diện:** giữ các `id` và `data-tour` bắt đầu bằng `tour-`, `lecture-`, `library-`; mất mục tiêu thì thẻ hiện ở giữa màn hình.

---
---

## 27. Kiến Trúc Lá Chắn Chống Chụp Màn Hình & Cảnh Báo An Ninh Tác Chiến (Anti-Screenshot Security Shield & Real-Time SOC Alert Engine)

### 27.1. Đánh Chặn Phím Tắt Toàn Diện (Keyboard Interception Guard)
* **Phạm vi bảo vệ:** Tự động kích hoạt khi quân nhân mở xem bất kỳ văn bản quân sự nào trong `DocumentPreviewModal` (`enabled: open && Boolean(document)`).
* **Tổ hợp phím bị chặn:**
  * `PrintScreen` (KeyCode 44, code `PrintScreen`) — phím chụp toàn màn hình truyền thống.
  * `Win + Shift + S` (hoặc `Ctrl + Shift + S`) — công cụ Windows Snipping Tool.
  * `Cmd + Shift + 3 / 4 / 5` — tổ hợp phím chụp màn hình trên máy Mac/iPadOS có kết nối bàn phím ngoài.
* **Cơ chế kích hoạt:** Bắt chặn ở cấp độ capture phase (`e.preventDefault()`, `e.stopPropagation()`), ngăn chặn hoàn toàn trình duyệt và hệ điều hành tiếp nhận mã phím.

### 27.2. Cơ Chế Che Mờ Tức Thời 0ms (Instant Blackout Engine) & Tiêu Hủy Clipboard Đa Nhịp
* **Bảo vệ trước khi OS ghi hình:** Khi người dùng kích hoạt Snipping Tool (làm cửa sổ trình duyệt mất tiêu điểm `window.blur`), hàm `applyInstantBlackout(true)` áp dụng style che đen và mờ 100% (`backdrop-filter: blur(40px)`, `visibility: hidden`) lên vùng render PDF trong 0ms trước khi công cụ chụp kịp lưu khung hình.
* **Tiêu hủy bộ nhớ tạm Clipboard (Wipe Clipboard):**
  * Hàm `wipeClipboard()` ghi đè dữ liệu rỗng và văn bản cảnh báo: `"⚠️ [AN NINH TRƯỜNG QUÂN SỰ QUÂN KHU 7] Dữ liệu hình ảnh đã bị hủy tự động do vi phạm quy chế bảo vệ bí mật nhà nước. Nghiêm cấm mọi hành vi chụp và trích xuất tài liệu quân sự!"`.
  * Kích hoạt liên tiếp 4 nhịp: **0ms, 200ms, 500ms, 1000ms** để đảm bảo triệt tiêu hoàn toàn độ trễ bất đồng bộ của luồng ghi Clipboard từ Windows Snipping Tool.
* **Chặn dán hình ảnh (Paste Blocker):** Lắng nghe sự kiện `paste` toàn cục; nếu bộ nhớ tạm chứa dữ liệu hình ảnh (`image/*`), hệ thống lập tức hủy thao tác và phát cảnh báo vi phạm.

### 27.3. Cảnh Báo Tác Chiến & Ghi Nhận SOC Thời Gian Thực
* **Gửi tín hiệu vi phạm:** Hook `useAntiScreenshot` tự động gọi POST sang `/api/security/screenshot-alert` kèm payload chứa:
  * Mã tệp (`file_id`), Số hiệu công văn (`document_code`), Trích yếu (`title`), Cấp mật (`security_name`), Đơn vị ban hành (`unit_name`), Loại phím tắt và Thời gian vi phạm.
* **Mở rộng cột `ACCESS_LOG.note`:** CSDL SQL Server nâng cấp cột `note` lên `NVARCHAR(1000)` (thay vì 255), đảm bảo lưu đầy đủ trích yếu dài và toàn bộ metadata văn bản.
* **Hiển thị trực quan tại SOC:** Component `SecurityAuditLog.tsx` nhận diện hành vi `SCREENSHOT_ATTEMPT`, render thẻ cảnh báo chuyên biệt màu đỏ tươi, hiển thị chính xác văn bản bị tác động thay vì báo `N/A`.
* **Không qua cơ chế duyệt:** `/api/security/screenshot-alert` nằm trong danh sách ngoại lệ của `approval-workflow.js`, nên cảnh báo của mọi vai trò đều được ghi kể cả khi bật `STRICT_APPROVAL`. Máy chủ chỉ gán vi phạm cho phiên đăng nhập đã xác thực.
* **Tự khóa tài khoản:** lần vi phạm thứ 4 trong 24 giờ → khóa tài khoản, thu hồi phiên, ghi `ACCOUNT_LOCKED`; Quản trị viên mở khóa. Riêng tài khoản Quản trị tối cao (`PROTECTED_ADMIN_USER_ID`) chỉ ghi nhật ký, không tự khóa.
* **Xem cảnh báo gần đây:** `GET /api/security/alerts/recent` yêu cầu quyền `AUDIT_VIEW`.
* **Công tắc kiểm thử:** *"Cho phép chụp màn hình (kiểm thử)"* trong menu người dùng, chỉ Quản trị viên được máy chủ xác nhận mới thấy và dùng được.

---

## 28. Kiến Trúc Hàng Đợi Phê Duyệt Tích Hợp Đa Nhiệm & Luồng Đề Xuất Chuẩn Hóa Văn Bản (Unified Approval Queue & Document Revision Proposal Engine)

### 28.1. Hợp Nhất Hàng Đợi Phê Duyệt Tập Trung (Unified Approval Queue Architecture)
* **Vấn đề trước đây:** Hệ thống tồn tại 2 luồng phê duyệt riêng rẽ: `APPROVAL_REQUEST` (yêu cầu mở khóa bảo vệ quyền) và `DOCUMENT_REVISION_PROPOSAL` (đề xuất chỉnh sửa văn bản của trợ lý/văn thư). Điều này khiến Quản trị viên phải tìm kiếm ở nhiều màn hình khác nhau, gây rườm rà trong công tác quản lý.
* **Kiến trúc Hợp nhất mới:**
  * Endpoint `/api/admin/approval-requests` và `/api/my-approval-requests` thực hiện hợp nhất kết quả từ cả 2 bảng `APPROVAL_REQUEST` và `DOCUMENT_REVISION_PROPOSAL`.
  * Đề xuất sửa văn bản có định danh tiền tố `PROP-*`, được gắn Badge chuyên biệt `ĐỀ XUẤT SỬA VĂN BẢN` màu ngọc bích.
  * Yêu cầu về văn bản, thư viện, bài giảng duyệt ngay trên trang đó (hộp **Đề xuất chờ duyệt**); **Quản trị > Phê duyệt yêu cầu** (`ApprovalQueuePage.tsx`, cổng Quản lý đào tạo) chỉ còn tài khoản, PIN, hệ thống, xoá cứng và khôi phục. Chuông (`NotificationBell.tsx`) liệt kê việc đang chờ.

### 28.2. Bảng Đối Chiếu Thông Tin Chuẩn Hóa 2 Cột & Phê Duyệt 1-Click
* **Giao diện đối chiếu trực quan:** Modal chi tiết hiển thị bảng 2 cột so sánh song song giữa dữ liệu hiện tại trong CSDL và dữ liệu đề xuất mới:
  * Số hiệu văn bản (Hiện tại vs Đề xuất).
  * Trích yếu nội dung (Hiện tại vs Đề xuất).
  * Đơn vị ban hành & Người ký (Hiện tại vs Đề xuất).
  * Cấp độ bảo mật (Hiện tại vs Đề xuất).
  * Lý do đề xuất của cán bộ (mặc định: *"Đề xuất chuẩn hóa thông tin văn bản"*).
* **Luồng xử lý nguyên tử (Atomic Approve/Reject):**
  * Khi bấm **"Phê Duyệt Đề Xuất"**: Gateway cập nhật bảng `DOCUMENT`, cập nhật trạng thái đề xuất thành `APPROVED`, ghi nhật ký `ACCESS_LOG`, gửi webhook đồng bộ sang microservice AI Boxchat (`:8001`) và tự động làm mới badge đếm số lượng qua `ApprovalContext`.
  * Khi bấm **"Từ Chối Đề Xuất"**: Admin nhập lý do từ chối; hệ thống cập nhật trạng thái `REJECTED` và lưu lý do giải trình.

### 28.3. Phân Hệ Theo Dõi Dành Cho Cán Bộ ("Yêu Cầu Chỉnh Sửa Của Tôi")
* Cán bộ, trợ lý, văn thư truy cập trang `MyApprovalsPage.tsx` để theo dõi trực tiếp các yêu cầu của mình:
  * Trạng thái Đang chờ duyệt (🟡 `PENDING`).
  * Trạng thái Đã phê duyệt (🟢 `APPROVED`).
  * Trạng thái Bị từ chối (🔴 `REJECTED`) kèm lý do từ chối cụ thể của Thủ trưởng/Quản trị viên.

---

## 29. Chuẩn Hóa Phân Cấp & Thứ Tự Danh Mục Đơn Vị Ban Hành Quân Sự (Military Issuing Unit Hierarchy & Priority Order Engine)

### 29.1. Quy Chuẩn Thứ Tự Ưu Tiên Hiển Thị Đơn Vị Ban Hành
Nhằm phản ánh chính xác cấu trúc tổ chức và phân cấp quản lý quân sự trong toàn Quân khu 7, danh mục đơn vị ban hành trong toàn bộ hệ thống (`PortalPage.tsx`, `DocumentFilters.tsx`) được cấu hình thứ tự ưu tiên hiển thị đồng nhất qua hàm `getIssuingUnitPriority`:

$	ext{Priority}(U) = egin{cases} 
1 & 	ext{Trường Quân sự Quân khu 7 (TQS - Đơn vị chủ quản nền tảng)} \
2 & 	ext{Quân khu 7 (QK7 - Cơ quan lãnh đạo cấp trên)} \
3 & 	ext{Bộ Tổng Tham mưu (BTTM)} \
4 & 	ext{Tổng cục Chính trị (TCCT)} \
5 & 	ext{Bộ Quốc Phòng (BQP)} \
6 & 	ext{Chính Phủ (CP)} \
7 & 	ext{Sư đoàn 5 (SD5)} \
999 & 	ext{Các cơ quan, đơn vị được bổ sung sau này (xếp ở dưới dần dần)}
end{cases}$

### 29.2. Cơ Chế Bộ Lọc Sâu Phòng Ban Trực Thuộc (Dynamic Sub-Department Filter)
* **Kích hoạt theo ngữ cảnh:**
  * Khi quân nhân chọn đơn vị ban hành là **"Trường Quân sự Quân khu 7"** (`selectedUnit === 'TQS'`), hệ thống tự động hiển thị dropdown phòng ban trực thuộc (*Ban Giám hiệu, Phòng Tham mưu - Hành chính, Phòng Chính trị, Phòng Đào tạo, Phòng Hậu cần - Kỹ thuật*) nằm ngay đối diện bên dưới để lọc sâu theo từng phòng ban.
  * Khi chọn các đơn vị khác (Quân khu 7, Bộ Quốc phòng, Sư đoàn 5...), ô chọn phòng ban tự động ẩn đi để tối ưu diện tích và đơn giản hóa trải nghiệm người dùng.
* **Đồng bộ đa nền tảng:** Áp dụng đồng nhất cho cả giao diện máy tính để bàn (PC Widescreen) và máy tính bảng iPad Air M4 Touch UI.

---

*Tài liệu kiến trúc hệ thống TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB được cập nhật và phê duyệt chính thức bởi Trường Quân sự Quân khu 7.*




---

## 21. Kiến Trúc Watermark Động & Chống Rò Rỉ Tài Liệu Quân Sự (Dynamic Military Watermark Engine)

### 21.1. Nguyên Tắc An Ninh Chống Chụp Màn Hình & Rò Rỉ Tài Liệu
Nhằm ngăn chặn việc quay phim, chụp ảnh màn hình hoặc in ấn tài liệu nội bộ trái phép, hệ thống triển khai cơ chế **Watermark Động Đa Tầng (Dynamic Security Overlay)**:
1. **Dữ liệu Watermark Nhúng Trực Tiếp:**
   * Họ và tên quân nhân (`user.full_name`).
   * Mã định danh tài khoản (`user.user_id` / `username`).
   * Địa chỉ IP trạm máy khách (`client_ip`).
   * Dấu thời gian thực (`YYYY-MM-DD HH:mm:ss`).
2. **Kỹ Thuật Phủ Lưới Ma Trận SVG/Canvas:**
   * Watermark được vẽ bằng lớp canvas/SVG trong suốt với góc nghiêng chuẩn **-45 độ**.
   * Bố trí lặp tuần hoàn theo khoảng cách toán học cố định, đảm bảo mọi vị trí chụp trên màn hình đều dính ít nhất 1 dấu ấn định danh.
   * Cưỡng chế CSS `pointer-events: none` và `user-select: none`, không cản trở thao tác đọc văn bản của quân nhân.

### 21.2. Chuẩn Hóa Typography & Cưỡng Chế Kiểu Chữ Đồng Nhất
* **Khắc phục lỗi chữ in nghiêng (Italic Bug Remediation):** Toàn bộ các lớp Watermark và vùng hiển thị văn bản PDF Markdown đều được cưỡng chế thuộc tính `font-style: normal !important`, kích thước font chuẩn hóa `13px - 14px`, loại bỏ hiện tượng chữ bị xiên vẹo hoặc lệch cỡ chữ giữa các hàng.
* **Cơ chế Chống Xóa Phần Tử (Anti-Tamper DOM Mutation Observer):** Frontend giám sát liên tục lớp DOM Watermark. Nếu người dùng mở DevTools để sửa `display: none` hoặc xóa node watermark, `MutationObserver` lập tức phát hiện và tự động render lại ngay trong 16ms, đồng thời khóa màn hình xem văn bản.

---

## 22. Kiến Trúc Chốt Chặn Cứng 3 Lớp Khi Lệch Giờ Máy Trạm (Triple-Tier Hardened Clock Authority & Anti-Tampering Engine)

### 22.1. Động Cơ Tấn Công Lệch Giờ & Rủi Ro An Ninh
Trong môi trường văn thư bảo mật, kẻ tấn công hoặc quân nhân có ý định xem trộm tài liệu thường lùi đồng hồ máy trạm cục bộ (Client System Time) nhằm:
* Gian lận thời hạn hiệu lực của `X-Fingerprint-Token` (vốn chỉ có hiệu lực 5 phút).
* Gian lận thời gian phiên đăng nhập JWT (`exp` timestamp).
* Giả mạo mốc thời gian ghi log trên hệ thống.

### 22.2. Cơ Chế Chốt Chặn Cứng 3 Lớp (Triple-Tier Clock Enforcement)
Để triệt tiêu hoàn toàn lỗ hổng trên, hệ thống thiết lập cơ chế kiểm soát thời gian chuẩn độc lập:

```mermaid
sequenceDiagram
    autonumber
    actor Client as Máy Trạm Client
    participant GW as Gateway Middleware (Express)
    participant NTP as Clock Authority Server
    participant DB as SQL Server & SOC

    Note over Client,GW: Máy trạm gửi request kèm Client-Time-Header
    GW->>NTP: Lấy mốc thời gian chuẩn đồng bộ (Google / NTP)
    GW->>GW: Tính độ lệch Delta Drift = |Time_Client - Time_Server|
    alt Delta Drift > Ngưỡng Cho Phép (60s)
        GW-->>Client: ❌ 403 FORBIDDEN (TIME_DRIFT_EXCEEDED)
        GW->>DB: Ghi ACCESS_LOG (Severity: CRITICAL)
        Note over Client: UI kích hoạt Security Alert Modal & Khóa thao tác
    else Thời gian hợp lệ
        GW->>GW: Tiếp tục kiểm tra Clearance & Token vân tay
        GW-->>Client: Cho phép truy xuất luồng tài liệu
    end
```

1. **Lớp 1 — Gateway Clock Authority Middleware (`backend/server.js`):**
   * Định kỳ mỗi 5 phút, Gateway tự động đồng bộ giờ chuẩn qua giao thức HTTP Date Header từ máy chủ thời gian tin cậy (`www.google.com` hoặc NTP nội bộ Quân đội).
   * Mọi request yêu cầu mở tệp `/api/files/:fileId/view` đều được kiểm tra độ lệch thời gian $\Delta t = |t_{\text{client}} - t_{\text{authority}}|$.
   * Nếu phát hiện lệch giờ vượt quá ngưỡng an toàn ($\pm 60$ giây) $\rightarrow$ Ngay lập tức từ chối `403 TIME_DRIFT_EXCEEDED`.
2. **Lớp 2 — Giao Diện Client UI Security Guard:**
   * Khi nhận mã lỗi `TIME_DRIFT_EXCEEDED`, giao diện hiển thị hộp thoại cảnh báo vi phạm an ninh nghiêm trọng.
   * Tạm dừng toàn bộ tác vụ đọc văn bản, yêu cầu quân nhân chỉnh lại đồng hồ máy trạm về chế độ tự động đồng bộ (Automatic Time Sync).
3. **Lớp 3 — Nhật Ký Kiểm Toán Tức Thì (SOC Incident Escalation):**
   * Hệ thống tự động ghi bản ghi vào bảng `ACCESS_LOG` với hành động `TIME_DRIFT_SECURITY_ALERT`, mức độ nghiêm trọng `CRITICAL`, kèm địa chỉ IP và độ lệch thời gian thực tế để kíp trực an ninh xử lý.
4. **Phạm Vi Bảo Vệ Toàn Diện:**
   * Chốt chặn lệch giờ được kích hoạt trên **toàn bộ 5 cấp độ tài liệu (Cấp 1 Công khai, Cấp 2 Nội bộ, Cấp 3 Mật, Cấp 4 Tối Mật, Cấp 5 Tuyệt Mật)**, không có ngoại lệ.

---

## 23. Kiến Trúc Xác Thực 2FA Sinh Trắc Học Admin & Cơ Chế Fail-Safe Khi Khởi Tạo (Admin Biometric Guard & Fail-Safe Engine)

### 23.1. Mô Hình Xác Thực Hai Lớp (2FA Biometric) Cho Quản Trị Viên
* Tài khoản Quản trị viên tối cao (`USR-001`) nắm giữ toàn quyền kiểm soát hệ thống, do đó bắt buộc phải vượt qua 2 lớp bảo vệ vật lý:
  * **Lớp 1:** Tên đăng nhập và Mật khẩu băm an toàn chuẩn bcrypt.
  * **Lớp 2:** Xác thực sinh trắc học vân tay qua máy quét quang học chuyên dụng ZKTeco ZK9500 (500 DPI).
* **Luồng Vé Tạm (Temp Ticket Protocol):**
  * Sau khi kiểm tra đúng mật khẩu lớp 1, Gateway không cấp ngay JWT chính thức mà chỉ cấp một **Vé tạm thời (`temp_ticket`)** dạng JWT có thời hạn cực ngắn (2 phút), kèm trường `purpose: 'admin_login_fp'`.
  * Vé tạm này chỉ có một quyền duy nhất: gọi endpoint `/api/auth/login/admin-fp-verify` kèm mã định danh máy quét `device_id`.
  * Sau khi ngón tay đặt lên cảm biến ZK9500 và đối sánh đạt điểm số tin cậy (Score $\ge 45$), Gateway mới phát hành JWT chính thức với đầy đủ quyền hạn.

### 23.2. Đăng Nhập Lần Đầu Khi Chưa Có Vân Tay
* **Mặc định:** mọi tài khoản có vai trò Quản trị viên mà chưa đăng ký vân tay đều bị từ chối (`403 ADMIN_FINGERPRINT_REQUIRED`) và ghi nhật ký `LOGIN_ADMIN_NO_FP_BLOCKED`.
* **Ngoại lệ duy nhất cho CSDL mới:** `USR-001`, khi chưa có vân tay và `backend/.env` đặt `ADMIN_BOOTSTRAP_NO_FP=true`. Lần đăng nhập đó ghi nhật ký `LOGIN_ADMIN_BOOTSTRAP`.
* Đăng ký vân tay xong thì 2FA bắt buộc trở lại, kể cả khi cờ còn bật. Vẫn nên xoá cờ khỏi `.env`.

---

## 24. Kiến Trúc Whitelist IP Bảo Vệ Quản Trị & Chống Spam Cảnh Báo (Admin IP Whitelist & Toast Anti-Spam Engine)

### 24.1. Danh Sách Trắng IP Dành Cho Quản Trị Viên (Admin IP Whitelist)
* **Nguyên lý thu hẹp bề mặt tấn công (Attack Surface Reduction):** Chỉ cho phép đăng nhập tài khoản có clearance Cấp 5 / Quản trị viên từ các dải địa chỉ IP nội bộ đã đăng ký trước:
  * Vòng lặp nội bộ (Loopback): `127.0.0.1`, `::1`.
  * Dải mạng cố định của phòng máy chủ và phòng chỉ huy tham mưu.
* **Cơ chế khóa IP tự động (Auto IP Blocklist):**
  * Sử dụng bảng `IP_BLOCKLIST` theo dõi số lần đăng nhập thất bại.
  * Nếu một địa chỉ IP nhập sai mật khẩu quá 5 lần hoặc cố tình dò quét tài khoản Admin, IP đó sẽ bị khóa truy cập tạm thời trong 15 phút.

### 24.2. Bộ Đệm Chống Spam Thông Báo Lỗi 403 (Toast Debounce & Throttle)
* **Vấn Đề Giao Diện:** Khi phiên làm việc hết hạn hoặc token bị thu hồi, các tác vụ nền định kỳ (Background Polling, Heartbeat, Notification check) liên tục gửi request đến Gateway và nhận về hàng loạt phản hồi `403 Forbidden`. Điều này khiến các hộp thông báo lỗi (`AnimatedToast`) nảy lên liên tục, làm giật lag trình duyệt và gây ức chế cho người dùng.
* **Giải Pháp Kỹ Thuật:**
  * Xây dựng bộ điều tốc (Throttle 2 giây) tại HTTP Client Interceptor (`frontend/src/services/http.ts`).
  * Mọi lỗi `403` xảy ra trong khoảng thời gian $\le 2000$ ms chỉ được phép phát sinh duy nhất 1 thông báo Toast cảnh báo trên màn hình.

---

## 25. Kiến Trúc Kiểm Tra Trùng Lặp & Bóc Tách Văn Kiện PDF (PDF Deduplication SHA-256 & Smart Ingestion Engine)

### 25.1. Chống Trùng Lặp Tài Liệu Bằng Mã Băm Mật Mã Học SHA-256
* **Quy Trình Upload An Toàn:**
  1. Khi quân nhân kéo-thả tệp PDF lên `DocumentDeskPage`, luồng dữ liệu binary được tính toán mã băm **SHA-256** ngay tại bộ đệm máy chủ.
  2. Gateway thực hiện truy vấn đối chiếu: `SELECT file_id, title FROM DOCUMENT WHERE file_hash = @sha256`.
  3. Nếu tìm thấy mã băm trùng khớp: Hệ thống lập tức từ chối lưu tệp mới, trả về thông báo văn bản đã tồn tại trong CSDL kèm số hiệu công văn cũ.
  4. Giúp tiết kiệm tối đa tài nguyên lưu trữ và ngăn ngừa xung đột phiên bản văn kiện tác chiến.

### 25.2. Pipeline Bóc Tách & Nạp Vector Ngữ Nghĩa Tự Động (AI Ingestion Pipeline)
* Sau khi tệp PDF được lưu trữ thành công vào thư mục `uploads/YYYY/MM/`, Gateway tự động kích hoạt luồng xử lý AI không đồng bộ (Async Trigger) sang microservice Boxchat (`:8001`):
  * `pdf_processor.py`: Trích xuất từng trang tài liệu kèm số trang gốc (`page_number`).
  * `vector_store.py`: Phân mảnh thông minh (Chunking 900 ký tự, overlap 80 ký tự), chuyển đổi embedding qua model `bge-m3` và nạp vào Qdrant Local Engine.
  * Tích hợp cờ bảo vệ độ mật: Gắn chặt metadata `security_level_id` vào từng vector chunk phục vụ lọc ngữ cảnh an toàn.

---

## 26. Quy Chuẩn Vận Hành AI Agent & Sổ Tay Khắc Phục Sự Cố (Agent Guidelines & Troubleshooting Engine)

### 26.1. Quy Trình Phối Hợp Bắt Buộc Với AI Agent (Agent Workflow Guidelines)
Toàn bộ đội ngũ kỹ sư và công cụ AI hỗ trợ lập trình (Antigravity Agent) bắt buộc phải tuân thủ nghiêm ngặt quy trình 3 bước đã được đặc tả tại [AGENT_WORKFLOW.md](../guides/AGENT_WORKFLOW.md):
1. **Bước 1 — Khởi động & Đọc tài liệu (Pre-task Context Loading):** Rà soát toàn bộ file Markdown, hiểu rõ kiến trúc 5 tầng và quy chuẩn an ninh 3 lớp trước khi gõ lệnh.
2. **Bước 2 — Thực hiện tác vụ (Execution):** Triển khai thay đổi nhỏ, bảo toàn hợp đồng API Swagger, kiểm thử TypeScript và build sạch sẽ.
3. **Bước 3 — Cập nhật tài liệu sau hoàn thành (Post-task Documentation Update):** Cập nhật đồng bộ các file tài liệu kiến trúc, nhật ký sự cố và changelog để đảm bảo tài liệu luôn là nguồn chân lý duy nhất.

### 26.2. Sổ Tay Tổng Hợp Sự Cố & Giải Pháp (Troubleshooting Catalog)
Toàn bộ danh mục sự cố kỹ thuật điển hình đã từng gặp (từ lỗi DLL ZKTeco 32/64-bit, lỗi giải mã GCM Auth Tag, lỗi Stacking Context Modal, Stale lock Qdrant, xung đột cổng mạng đến lỗi Check Constraint SQL Server) được ghi chép đầy đủ kèm mã lỗi và hướng dẫn khắc phục chi tiết tại:
👉 **[TROUBLESHOOTING_HISTORY.md](../guides/TROUBLESHOOTING_HISTORY.md)**

---
*Tài liệu kiến trúc hệ thống TRƯỜNG QUÂN SỰ QUÂN KHU 7 DATAHUB được cập nhật và phê duyệt chính thức bởi Trường Quân sự Quân khu 7.*


### 4.3. Phân Hệ OCR Microservice (:8002 PaddleOCR + VietOCR, :8003 ocr-nang-cao)
- **Vai trò:** Xử lý offload các tác vụ nhận dạng ký tự quang học nặng (OCR), tách biệt hoàn toàn khỏi luồng Event Loop của Gateway.
- **Công nghệ lõi:**
  - **Quét điền form (`ocr-service`, :8002, người dùng đang chờ):** PaddleOCR 3.7 `PP-OCRv5_mobile_det` tìm dòng chữ, VietOCR (`vgg_seq2seq`) đọc tiếng Việt; phân tích bố cục văn bản hành chính 2 cột. Không nạp được VietOCR (hoặc `USE_VIETOCR=0`) thì PaddleOCR tự đọc bằng `latin_PP-OCRv5_mobile_rec`.
  - **Đọc toàn văn ngầm (`ocr-nang-cao`, :8003, chỉ nghe 127.0.0.1):** Tesseract + PP-OCRv6 đối chiếu số + ProtonX sửa dấu. `ocr-service/dong_co_moi.py` gọi sang (biến `OCR_NC_URL`, `OCR_NC_HEALTH_TIMEOUT` mặc định 5 giây); :8003 tắt hoặc lỗi thì tự dùng lại PaddleOCR + VietOCR.
  - **Hàng đợi đọc toàn văn (`backend/src/ocr-queue.js`):** việc ở trạng thái `queued` có thể hủy từng việc hoặc hủy tất cả (trang "Tiến độ đọc toàn văn"); việc đang chạy không bị hủy, việc đã hủy không tự xếp lại khi đồng bộ kho AI.
  - **MonkeyOCRv2 đã được gỡ** (mã, thư viện `transformers`/`accelerate`/`qwen_vl_utils`, biến `OCR_ENGINE`/`MONKEY_*`, Conda env `MonkeyOCRv2Parsing`).
  - **PyMuPDF (fitz):** Render trang PDF trực tiếp ra bitmap bộ nhớ với hiệu năng C-speed và DPI tối ưu (150 DPI).
- **Định tuyến thông minh (`pdf-router.js`):** Phân loại `TextBased`, `Scanned`, `Mixed` trong vòng 7ms, chỉ gửi các trang cần bóc tách metadata (Trang 1) sang microservice OCR, giảm tải 95% thời gian tính toán.
- **Fallback an toàn:** Nếu tiến trình `:8002` không phản hồi hoặc timeout (15s), Gateway kích hoạt cơ chế dự phòng an toàn (local Tesseract) bị chặn trần tối đa trang để tránh nghẽn server.

---

## 30. Kiến Trúc Quy Trình Số Hóa Chia Đôi Màn Hình & Trình Xem Trước Cục Bộ (Split-Pane Digitization & Local Preview Engine)

### 30.1. Đặt Vấn Đề Nghiệp Vụ & Nhu Cầu Số Hóa Hành Chính - Quân Sự
Trong quy trình văn thư tác chiến, việc cán bộ phải liên tục chuyển tab trình duyệt hoặc đóng/mở popup modal để kiểm tra số hiệu, trích yếu, người ký dẫn tới nguy cơ sai lệch thông tin và giảm hiệu suất công việc. Kiến trúc **Split-Pane Side-by-Side** chuyển đổi hộp thoại tiếp nhận và hiệu chỉnh văn bản thành giao diện toàn màn hình trực quan với 2 không gian làm việc song song độc lập.

```mermaid
graph LR
    subgraph SPLIT_PANE_WORKFLOW ["GIAO DIỆN SỐ HÓA CHIA ĐÔI MÀN HÌNH (SIDE-BY-SIDE)"]
        direction LR
        subgraph LEFT_PANE ["Khung Nhập Liệu Trái (35% - 40%)"]
            Dropzone["Kéo / Thả Tệp PDF<br/>(Dropzone tương tác)"]
            MetadataForm["Biểu Mẫu Nhập Liệu<br/>• Số hiệu / Ký hiệu<br/>• Trích yếu nội dung<br/>• Người ký / Đơn vị ban hành<br/>• Độ mật bảo quản (Cấp 1-5)<br/>• Ngày ban hành / Ghi chú"]
            ActionButtons["Nút Hủy / Lưu Trữ Văn Bản"]
            Dropzone --> MetadataForm --> ActionButtons
        end

        subgraph RIGHT_PANE ["Khung PDF Đối Chiếu Phải (60% - 65%)"]
            HeaderBar["Thanh Tiêu Đề Văn Bản<br/>Badge Trạng Thái + Nút Đóng [X]"]
            ViewerContainer["Trình Xem PDF Toàn Màn Hình<br/>(PdfPagesViewer)"]
            WatermarkLayer["Sparse Dynamic Watermark<br/>(Họ tên, IP, Timestamp 45 độ)"]
            EmptyState["Empty State Trực Quan<br/>(Khi chưa chọn tệp)"]
            
            HeaderBar --> ViewerContainer
            ViewerContainer --- WatermarkLayer
        end

        Dropzone -->|URL.createObjectURL(file)<br/>0ms Real-time Local Preview| ViewerContainer
    end
```

### 30.2. Cơ Chế Real-time Local Preview & Quản Lý Vòng Đời Bộ Nhớ
1. **Local Preview Không Cần Upload:**
   - Khi người dùng kéo thả hoặc chọn tệp PDF mới tại Dropzone, hệ thống lập tức khởi tạo `blobUrl = URL.createObjectURL(selectedFile)`.
   - Trình xem `PdfPagesViewer` kết nối trực tiếp với luồng blob cục bộ, hiển thị trang tài liệu trong vòng **0ms**, không làm phát sinh request mạng tới server.
2. **Ngăn Ngừa Rò Rỉ Bộ Nhớ (Memory Leak Prevention):**
   - Sử dụng `useRef` lưu vết `previewUrlRef`.
   - Khi component unmount hoặc khi người dùng thay thế bằng một tệp khác, hook tự động gọi `URL.revokeObjectURL(prevUrl)` để giải phóng bộ đệm nhị phân khỏi RAM trình duyệt.
3. **Hiệu Chỉnh Văn Bản Với Bản Gốc Máy Chủ:**
   - Khi mở modal ở chế độ *Hiệu Chỉnh Văn Bản* (`mode = 'edit'`), hệ thống tự động fetch stream từ `/api/files/:fileId/view` với token xác thực và chuyển thành `Blob` URL nội bộ, hiển thị song song ngay khi tải form.

### 30.3. Giải Pháp Chống Nhấp Nháy PDF Canvas (Flicker-Free Canvas Rendering)
- **Vấn đề kỹ thuật:** Mỗi khi người dùng gõ một ký tự vào ô số hiệu hoặc trích yếu, component cha re-render dẫn tới việc `PdfPagesViewer` bị mount lại, canvas bị reset kích thước và gọi lại `renderTask` của PDF.js gây ra hiện tượng giật/nháy trắng trang liên tục.
- **Giải pháp tối ưu hóa hiệu năng 3 cấp:**
  1. **Memoization cấp độ Component:** Bọc `SinglePdfPage` và `PdfPagesViewer` trong `React.memo` với bộ so sánh props tùy biến, loại bỏ hoàn toàn các re-render không mong muốn khi state của form thay đổi.
  2. **Tách biệt Layer Vẽ và Layer PDF:** Phân tách canvas hiển thị nội dung PDF khỏi canvas bút vẽ/điểm nhấn (`highlighterCanvas`), đảm bảo thao tác người dùng không bao giờ can thiệp vào tiến trình render trang PDF gốc.
  3. **Cô lập Reference tệp tin (`prevSelectedFileRef` & `initializedDocIdRef`):** Sử dụng `useMemo` và `useRef` khóa chặt instance PDF Viewer trong `DocumentUploadModal.tsx`, đảm bảo viewer chỉ reload khi đối tượng tệp thực sự bị thay đổi.

### 30.4. Tuân Thủ An Ninh & Trải Nghiệm Người Dùng (UX/UI Defense)
- **Sparse Dynamic Watermark:** Luôn tự động kích hoạt watermark mờ phân tán chéo 45 độ trên khung PDF xem trước cục bộ lẫn xem trước máy chủ, đảm bảo an toàn bí mật quân sự ngay trong bước nhập liệu sơ bộ.
- **Bố cục chuẩn công thái học:** Thanh cuộn dọc của khung nhập liệu và khung tài liệu hoạt động hoàn toàn độc lập (`overflow-y-auto`); nút đóng Modal được tinh gọn thành nút `[X]` đặt tại góc trên bên phải thanh công cụ của khung tài liệu, tạo sự tập trung tối đa cho người thao tác.


---

## 31. Kiến Trúc Phân Cấp Phê Duyệt Chỉ Huy & Bảng Giám Sát Tiến Độ Phòng Ban Nhà Trường

### 31.1. Phân Cấp Phê Duyệt Thực Tế (Hierarchical Approval Workflow)
Trong cấu trúc tổ chức của Trường Quân sự Quân khu 7, các đề xuất chỉnh sửa văn bản nội bộ của từng Phòng, Ban không nhất thiết phải dồn toàn bộ lên Quản trị viên tối cao:
- **Quyền Chỉnh Sửa Cục Bộ (`Local Edit Rule`):** Quân nhân chỉ được đề xuất chỉnh sửa các văn bản thuộc đơn vị công tác của mình.
- **Hàng Đợi Phê Duyệt Phân Cấp:** Yêu cầu chỉnh sửa tài liệu của Phòng nào được đưa thẳng vào hàng đợi duyệt của Chỉ huy/Trưởng phòng đó (`Thẩm quyền duyệt: Chỉ huy cấp Phòng`). Quản trị viên hệ thống giữ vai trò giám sát vĩ mô và duyệt các văn bản cấp Trường.
- **Modal Đối Chiếu Dữ Liệu Chuẩn Hóa (Visual Diff Viewer):** Đối chiếu trực quan dữ liệu hiện tại với dữ liệu đề xuất (gạch đỏ dữ liệu cũ, xanh lục dữ liệu mới, làm mờ các trường giữ nguyên). Bố trí cụm 2 nút hành động chỉ huy dứt khoát: `[ ✖ Từ chối ]` (kèm ô nhập lý do gửi về cán bộ) và `[ ✓ Phê duyệt & Cập nhật ]`.

### 31.2. Hệ Thống Macro KPI & Radar Tiến Độ Phòng Ban Nhà Trường
Tại phân hệ "Kho dữ liệu chung" (`PortalPage`), tích hợp hệ thống đo lường tiến độ số hóa toàn trường:
1. **Nút Bật/Tắt Thống Kê Trên Banner:** Cho phép ẩn/hiện khung phân tích vĩ mô mượt mà theo nhu cầu tra cứu.
2. **Lưới 4 Thẻ KPI Vĩ Mô Toàn Trường:**
   - *Tổng kho dữ liệu:* Tổng số văn bản, dung lượng kho số hóa, số văn bản mới trong 30 ngày.
   - *Tiến độ phòng ban:* Tỷ lệ phòng ban Nhà trường đã tham gia số hóa (4/5 đơn vị = 80%), cảnh báo đơn vị chậm tiến độ.
   - *Quyền khai thác của bạn:* Tỷ lệ văn bản khả dụng theo cấp độ mật cá nhân (`15/15 khả dụng [100%]`), hiển thị số lượng tài liệu yêu cầu xác thực 2FA vân tay.
   - *Chuẩn hóa phân bổ:* Tỷ lệ gán đủ đơn vị và thể loại văn bản.
3. **Bảng Tiến Độ Số Hóa Các Phòng Ban Nhà Trường (Command Matrix):**
   - Lọc duy nhất 5 phòng ban trực thuộc Trường Quân sự Quân khu 7: Ban Giám hiệu (7 Văn bản - Đúng tiến độ), Phòng Chính trị (2 Văn bản - Cần bổ sung), Phòng Đào tạo (1 Văn bản - Cần bổ sung), Phòng Tham mưu - Hành chính (1 Văn bản - Cần bổ sung), Phòng Hậu cần - Kỹ thuật (0 Văn bản - Chậm tiến độ).
   - Tự động gộp toàn bộ văn bản do Ban Giám hiệu ký (`TQS` và `U-BGH`) về Ban Giám hiệu; loại bỏ 100% các cơ quan bên ngoài/cấp trên.
   - Thiết kế Header 2 tầng phân cấp chuẩn Command Center, chống ngắt dòng chữ "Vị" và số "7".
   - Tích hợp Click-to-filter tương tác hai chiều và đồng bộ Gateway `/api/documents`.

---

## 32. Kiến Trúc Phân Hệ Bài Giảng Số & Gói Học Liệu Tương Tác SCORM / HTML5 (Digital Lecture & SCORM/HTML5 Engine)

> **Tài liệu chuyên sâu:** Xem đầy đủ sơ đồ ERD, bảng phân quyền theo cây đơn vị, bộ thẩm định trắng gói ActivePresenter, cổng cách ly nguồn chéo `:8443`, luồng duyệt 2 tầng & Sơ đồ Radar Giảng đường tại [`docs/architecture/BAI_GIANG_SO.md`](./BAI_GIANG_SO.md).

### 32.1. Đặt Vấn Đề Nghiệp Vụ & Mô Hình Tổng Thể
Nhằm đáp ứng yêu cầu hiện đại hóa công tác giáo dục - đào tạo quân sự, phân hệ **Bài giảng số** (`LecturesPage.tsx`) chuyển từ trạng thái nghiên cứu sang **vận hành chính thức**, tạo môi trường quản trị bài giảng điện tử tương tác và các gói học liệu chuẩn quốc tế (SCORM 1.2, SCORM 2004, ActivePresenter HTML5).

```mermaid
graph TD
    Teacher["Giảng viên / Cán bộ đào tạo"] -->|Tải lên bài giảng / Gói ZIP| UploadModal["CreateLectureModal.tsx & LecturePackageDropzone.tsx"]
    UploadModal -->|Multipart Form-Data| GatewayRoute["scorm-package-routes.js / lecture-routes.js (:8000)"]
    GatewayRoute -->|Lưu ZIP tạm disk-storage| TempDir["backend/uploads/temp/"]
    GatewayRoute -->|Giải nén an toàn & Parse manifest| Helper["lecture-package-helper.js & scorm-manifest.js"]
    Helper -->|Chống Zip Slip & Zip Bomb| SafeExtract["extractZipSafely() -> backend/uploads/lectures/:lectureId/"]
    SafeExtract -->|Cập nhật CSDL| SQLDB[("MSSQL: DIGITAL_LECTURE & SCORM_PACKAGE")]
    Teacher -->|Tạo phiên giảng dạy| StartModal["StartSessionModal.tsx"]
    StartModal -->|Bắt đầu phiên| SessionRoom["LiveSessionRoom.tsx (Trình chiếu SCORM / Slide / Quiz)"]
    Commander["Chỉ huy / Ban Giám hiệu"] -->|Giám sát giảng dạy trực tiếp| Monitor["LiveMonitorPanel.tsx (Sĩ số, tiến độ %, slide hiện tại)"]
    Commander -->|Phê duyệt bài giảng| Approval["Luồng Duyệt Bài giảng: Phê duyệt / Từ chối (RejectReasonModal.tsx)"]
```

### 32.2. Thực Thể Cơ Sở Dữ Liệu Quản Trị Bài Giảng & SCORM
Hệ thống bổ sung 4 bảng dữ liệu cốt lõi trong SQL Server `QK7_ThuVienSo`:
1. **`DIGITAL_LECTURE`:** Mã bài giảng (`lecture_id`), mã định danh (`lecture_code`), tiêu đề (`title`), giảng viên biên soạn (`author_id`), đơn vị bộ môn (`unit_id`), cấp độ mật (`security_level_id`), định dạng (`content_type`: `'PDF'`, `'SCORM'`, `'HTML5'`, `'VIDEO'`), trạng thái phê duyệt (`approval_status`: `'PENDING'`, `'APPROVED'`, `'REJECTED'`), điểm khởi chạy (`scorm_entry_point`).
2. **`SCORM_PACKAGE`:** Mã gói (`package_id`), mã bài giảng (`lecture_id`), đường dẫn lưu trữ (`stored_path`), tệp entry point (`entry_point`), phiên bản (`schema_version`: `'1.2'`, `'2004'`), mã băm mật mã học (`sha256`), dung lượng (`file_size`), cấu trúc XML lược đồ (`manifest_xml`).
3. **`TEACHING_SCHEDULE`:** Phiên giảng dạy trực tiếp (`schedule_id`), giảng viên đứng lớp (`teacher_id`), lớp học (`class_name`), địa điểm (`venue`), thời gian bắt đầu (`start_time`), thời gian kết thúc (`end_time`), trạng thái (`status`: `'ACTIVE'`, `'COMPLETED'`), slide hiện tại (`slide_index`), tổng slide (`slide_total`), tiến độ SCORM (`scorm_progress`).
4. **`LECTURE_QUIZ_QUESTION` & `LECTURE_QUIZ_ATTEMPT`:** Ngân hàng câu hỏi trắc nghiệm gắn với từng slide bài giảng và kết quả kiểm tra nhận thức của học viên.

### 32.3. Quy Trình Giải Nén An Toàn Chống Lỗ Hổng (CWE-22 Zip Slip & CWE-409 Zip Bomb)
Tại `backend/src/lecture-package-helper.js`, gói ZIP SCORM/HTML5 bắt buộc phải đi qua chốt chặn `extractZipSafely`:
- **Chống Zip Slip (CWE-22):** Thẩm định từng `entryName` trong ZIP, resolve đường dẫn đích và cưỡng chế kiểm tra `destPath.startsWith(resolvedTarget + path.sep)`. Mọi tệp chứa relative traversal `../` hoặc trỏ ra ngoài thư mục đích đều bị hủy bỏ ngay lập tức và ném lỗi an ninh.
- **Chống Zip Bomb (CWE-409):** Tích lũy tổng dung lượng giải nén (`entry.header.size`). Nếu vượt ngưỡng 300MB, quá trình giải nén bị ngắt lập tức để bảo vệ tài nguyên đĩa máy chủ.
- **Lọc tệp thực thi nguy hiểm:** Cấm tuyệt đối giải nén các tệp có đuôi `.exe`, `.bat`, `.cmd`, `.sh`, `.ps1`, `.vbs`, `.py`, `.php`, `.jar`, `.com`.

### 32.4. Phân Phối Tĩnh Gói SCORM & Cách Ly Iframe Bảo Mật
- Endpoint phục vụ static assets (`/api/scorm/:lectureId/scorm/assets/*path` và `/api/scorm/:lectureId/html5/assets/*path`) tích hợp cơ chế:
  - Cưỡng chế xác thực JWT và kiểm tra quyền `LECTURE_VIEW`.
  - Tự động chèn thẻ `<base href="..." />` vào header của entry point HTML để iframe load chính xác mọi CSS, JS, hình ảnh tương đối.
  - Thiết lập nghiêm ngặt Security Headers: `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: cross-origin`, và ánh xạ đúng MIME types cho các định dạng bài giảng đa phương tiện.

### 32.5. Phòng Học Trực Tiếp & Giám Sát Thời Gian Thực
- **`LiveSessionRoom.tsx`:** Trình chiếu toàn màn hình bài giảng điện tử, nhúng SCORM/HTML5 iframe có bảo vệ, hiển thị sĩ số quân số, thời gian giảng bài và công cụ trắc nghiệm nhanh.
- **`LiveMonitorPanel.tsx`:** Bảng giám sát chỉ huy dành cho Ban Giám hiệu và Trưởng Bộ môn:
  - Hiển thị các lớp đang lên lớp trong toàn trường theo thời gian thực.
  - Chỉ số KPI trực quan: tên môn, giảng viên, địa điểm phòng học, thời lượng đã học, slide hiện tại trên tổng slide, tiến độ hoàn thành SCORM (%).
  - Phát hiện và cảnh báo treo lớp học (`is_hanging`) khi thời lượng phiên vượt quá 240 phút.

### 32.6. Vòng Đời Quản Lý & Tái Cấu Trúc Lưu Trữ Bài Giảng
- **Vòng đời Xóa mềm (Soft Delete) & Xóa vĩnh viễn (Permanent Delete):**
  - Xóa mềm: Bài giảng bị xóa chuyển vào trạng thái lưu trữ tạm thời (`deleted_at`), ẩn khỏi danh sách giảng dạy chính nhưng bảo toàn gói SCORM vật lý để phục vụ kiểm toán hoặc khôi phục (`POST /api/lectures/:id/restore`).
  - Xóa vĩnh viễn: Chỉ Chỉ huy cấp cao/Quản trị viên mới có thẩm quyền xóa vĩnh viễn (`DELETE /api/lectures/:id/purge`), giải phóng toàn bộ thư mục dữ liệu SCORM vật lý trên đĩa máy chủ và bản ghi liên quan trong CSDL.
- **Tái cấu trúc thư mục lưu trữ tập trung (`backend/src/storage-helper.js`):**
  - Quản lý tập trung các thư mục con: `uploads/lectures/`, `uploads/scorm/`, `uploads/temp/` với cơ chế kiểm tra tự động tạo thư mục an toàn và phân tách phiên bản.

---

## 33. Kiến Trúc Hệ Thống Thiết Kế UI/UX Chuẩn Kỹ Sư & Khối Thiết Kế QK7

### 33.1. Bộ Tài liệu Thiết kế Chuẩn Hóa (`docs/design/`)
Nhằm loại bỏ triệt để phong cách giao diện rập khuôn kiểu AI (lạm dụng kính mờ, glow neon, gradient cầu vồng, thẻ lặp khung vô nghĩa), toàn bộ đặc tả UX/UI được tổ chức thành hệ thống 5 tài liệu kỹ thuật đồng bộ với mã nguồn thực tế (`frontend/src/App.tsx`, `tailwind.config.js`, `index.css`):
1. **[`docs/design/README.md`](../design/README.md):** Cổng tài liệu, phân vai Khối Thiết kế và quy trình kỹ thuật 5 giai đoạn.
2. **[`docs/design/DESIGN.md`](../design/DESIGN.md):** Đặc tả thiết kế lõi (Operate/Read mode, bảng màu Triad Quân đội & 5 cấp độ mật, typography, Dual-Platform PC/iPad Air M4, phân tầng bề mặt, danh mục component thực tế).
3. **[`docs/design/TOKENS.md`](../design/TOKENS.md):** Đối chiếu Design Tokens (Ant Design v6 `ConfigProvider` + Tailwind CSS v3 + CSS custom properties) và danh sách nợ kỹ thuật CSS.
4. **[`docs/design/COMPONENTS_AND_PATTERNS.md`](../design/COMPONENTS_AND_PATTERNS.md):** Mẫu tương tác nghiệp vụ chuẩn (bảng mật độ cao, luồng 2FA ZKTeco Portal, form, trạng thái, UX copywriting tiếng Việt) và quy chế chuyển hóa từ `uiverse-galaxy`.
5. **[`docs/design/REVIEW_CHECKLIST.md`](../design/REVIEW_CHECKLIST.md):** Bảng kiểm duyệt chất lượng trước bàn giao (10 tiêu chí chống AI-slop, PC/iPad/Zoom, Light/Dark WCAG AA, Build & Bảo mật 3 tầng).

### 33.2. Nhân sự Khối Thiết kế trong Công ty Ảo (`.agents/skills/`)
- **`impeccable`:** Phê bình thiết kế (`critique`), kiểm toán kỹ thuật (`audit`), tinh chỉnh (`polish`) theo chuẩn `Operate/Read` mode.
- **`baoyu-design`:** Định hướng bố cục trực quan, vẽ sơ đồ SVG và khung màn hình.
- **`uiverse-galaxy`:** Chuyên viên vi thành phần UI quản lý kho `3,802` thành phần thủ công từ `uiverse-io/galaxy` (MIT License) chạy 100% offline kèm công cụ `search-galaxy.mjs`, sàng lọc và chuyển hóa sang token QK7.
- **`daub-ui` & `ui-ux-pro-max`:** Tham chiếu bố cục và hệ thống thành phần mở rộng.
- **`humanizer` & `gentle-ai`:** Chuẩn hóa câu chữ giao diện tiếng Việt hành chính-quân sự tự nhiên, ít tải nhận thức.
- **`senior-frontend`:** Hiện thực hóa React 18 + TypeScript + Ant Design v6 + Tailwind CSS v3 và kiểm chuẩn build.

### 33.3. Bảng Triad Màu Quân Sự & Typography Chuẩn Mực
- **Primary (Xanh Lục Quân):** `#166534` (Light) • `#10b981` (Dark) — Màu bản sắc chuẩn hóa toàn hệ thống Trung tâm Dữ liệu số Trường Quân sự Quân khu 7.
- **Secondary (Vàng Kim Quân Hiệu & Đồng Cổ):** `#d97706` (Light) • `#fbbf24` (Dark) • `#d4af37` (Accent) — Điểm nhấn điều hướng iPad, chờ duyệt, Cấp 3 Mật.
- **Accent/Alert (Đỏ Quân Kỳ):** `#b91c1c` (Light) • `#f87171` (Dark) — Cảnh báo an ninh SOC, xóa vĩnh viễn, Cấp 5 Tuyệt Mật.
- **Typography:** Thống nhất toàn hệ thống `Be Vietnam Pro` thân thiện tiếng Việt (`tabular-nums lining-nums`, tắt số `0` chấm giữa cho KPI, mã đơn vị, mã quân nhân, IP, timestamp, SHA-256; đã loại bỏ hoàn toàn `JetBrains Mono`).

---

## 34. Kiến Trúc Phân Hệ Giảng Đường, Thừa Kế Đơn Vị Con & Phân Tách PDF Bài Giảng (v1.8.1 - v1.8.2)

### 34.1. Phân Tách Tệp PDF Bài Giảng Khỏi Kho Dữ Liệu Số (`DOCUMENT`)
- **Vấn đề giải quyết:** Trước phiên bản v1.8.1, việc tải lên tệp PDF bài giảng tạo thêm một bản ghi trong bảng `DOCUMENT` (`DOC-LEC-...`), gây xung đột vòng đời, lẫn lộn chỉ mục tìm kiếm RAG và sai lệch thống kê văn bản số toàn trường.
- **Giải pháp kiến trúc:**
  - Mở rộng bảng `DIGITAL_LECTURE` với các trường lưu trữ vật lý độc lập: `pdf_path`, `pdf_name`, `pdf_size`, `pdf_sha256`.
  - Toàn bộ thao tác tải lên, cập nhật và xem PDF bài giảng chuyển giao sang endpoint chuyên trách: `GET /api/lectures/:id/pdf` và `POST /api/lectures/:id/pdf/upload`.
  - Giữ vững 3 tầng bảo mật: Văn bản bài giảng Cấp 3-5 bắt buộc token vân tay `lecture_id` hoặc giảng viên đang trong phiên giảng dạy hoạt động (`ONGOING`).
  - Hỗ trợ di chuyển an toàn với kịch bản `backend/migrations/decouple_lecture_pdf.cjs`.

### 34.2. Phân Hệ Giảng Đường Độc Lập (`ClassroomsPage.tsx` - `/monitoring`)
- **Mục tiêu:** Cung cấp không gian điều hành tập trung cho công tác quản trị giảng đường, phân bổ lớp học và điều phối ca giảng trực tiếp trên một mặt bằng tổng thể.
- **Kiến trúc định tuyến & Điều hướng:**
  - Hằng số định tuyến `ROUTE_PATHS.CLASSROOMS = '/monitoring'` trong `frontend/src/routes/routePaths.ts`.
  - Tích hợp vào hệ sinh thái định tuyến `ecosystem.routes.tsx`.
  - Bổ sung nút điều hướng trực quan "Giảng đường" (Icon `School`) trên thanh điều hướng trung tâm `Header.tsx`.
- **Giám sát Radar & Viễn trắc Telemetry:**
  - Tích hợp `LiveMonitorPanel.tsx` với khả năng co giãn linh hoạt: dạng cột bên phải trên màn hình máy tính ($\ge 1200\text{px}$) và Drawer thu gọn trên thiết bị cảm ứng / màn hình nhỏ ($< 1200\text{px}$).

### 34.3. Cơ Chế Thừa Kế Văn Bản Đơn Vị Con & Phân Cấp Quân Sự
- **Hạ tầng Dịch vụ (`backend/src/unit-scope.js`):**
  - Xây dựng hàm `getUnitWithInheritedUnits(unitId)`: Cho phép cán bộ thuộc đơn vị con (ví dụ Tổ CNTT) tự động kế thừa và khai thác văn bản do đơn vị cha trực thuộc (ví dụ Phòng Tham mưu - Hành chính) ban hành, dừng lại trước cấp Nhà trường/Quân khu.
  - Phân loại và tối ưu hóa bộ lọc Ban Giám hiệu qua tiền tố mã đơn vị `BGH-TQSQK` và `U-BGH`.
- **Giao diện Người dùng (`MyUnitPage.tsx` & `SchoolOverviewSection.tsx`):**
  - Hiển thị danh xưng đơn vị kép chuẩn quân sự (`{Tên đơn vị con} - {Tên đơn vị cha}`).
  - Bảng tổng hợp số hóa toàn trường chỉ nhóm theo các đơn vị cấp 1 trực thuộc Nhà trường, tổng hợp số liệu của toàn bộ đơn vị con cháu và sắp xếp theo trọng số quân sự `getMilitaryUnitSortWeight`.

---

## 35. Kiến Trúc Vòng Đọc Tài Liệu Tương Phản Cao & Quản Trị Mặt Bằng Giảng Đường Toàn Diện (v1.8.3)

### 35.1. Vòng Chỉ Báo Tiến Độ Đọc Tài Liệu High-Contrast Dual-Theme (`DocumentReadingRing.tsx`)
- **Nguyên lý hiển thị tương phản cao:**
  - Giải quyết triệt để lỗi chìm màu trên nền tối hoặc đè màu trên nền sáng trong giao diện xem PDF trực tuyến.
  - Sử dụng SVG vòng tròn động với `strokeDasharray` và `strokeDashoffset` theo công thức:
    $$\text{offset} = \text{circumference} \times \left(1 - \frac{\text{percent}}{100}\right)$$
  - Chuyển tiếp mượt mà qua Framer Motion: Từ vòng nét mảnh (0%) sang vòng xanh Emerald rực rỡ (1-99%) và huy hiệu hoàn tất có dấu tick trắng tinh (100%).
- **Đồng bộ trạng thái đọc đa phân hệ:**
  - Tích hợp trực tiếp tại thanh công cụ xem văn bản của `PdfPagesViewer.tsx` và `DocumentPreviewModal.tsx`.
  - Hiển thị tiến độ đọc thời gian thực trên bảng danh sách tài liệu `PortalDocumentList.tsx` và `DocumentTable.tsx`.

### 35.2. Quản Trị Mặt Bằng Giảng Đường, Tòa Nhà & Giám Sát Telemetry
- **Đại tu `BuildingManagerPanel.tsx`:** Quản trị danh mục giảng đường, khu nhà, phòng học theo sơ đồ kiến trúc mặt bằng, hỗ trợ cấu hình cảm biến viễn trắc telemetry và trạng thái bảo trì.
- **Tối ưu Bảng Radar `LiveMonitorPanel.tsx`:** Tích hợp bộ lọc đa tầng theo tòa nhà, chế độ xem toàn màn hình, hiển thị sĩ số, tiến độ slide bài giảng và trạng thái ca dạy trực tiếp thời gian thực.

### 35.3. Gia Cố An Toàn Phiên, Xóa Sạch Cookie & Phân Quyền Đại Biểu
- **Thu hồi phiên đăng xuất toàn diện:** `POST /api/auth/logout` kích hoạt `revokeAllUserSessions` để hủy bỏ toàn bộ vé JWT đang lưu hành của người dùng trên hệ thống, kết hợp dọn sạch các cookie xác thực (`qk7_session`, `qk7_token`, `token`) kèm cờ `secure: true, httpOnly: true, sameSite: 'strict'`.
- **Chống Replay Attack:** Bổ sung `jti: crypto.randomUUID()` vào JWT payload của mọi phiên đăng nhập và vé 2FA vân tay.
- **Cô lập quyền hạn Đại biểu:** Tự động gán `can_teach = false` và `peer_unit = false` trong `lecture-routes.js`, đảm bảo khách tham quan chỉ được xem nội dung Cấp 1 Công khai.

---

## 36. Kiến Trúc Bảng Đo Hiệu Năng Từng Bước (v1.8.13)

```text
Trình duyệt                               Gateway Express (:8000)
perfRecorder.ts                           perf-timing.js (đứng đầu chuỗi xử lý)
  thao tác → bước máy con                   └─ perf-trace.js: mỗi request một dấu vết
  fetch ──── X-Perf-Id ◄───────────────────      lớp xử lý · SQL · dịch vụ ngoài · tệp · băm · bcrypt
PerfMonitorPopup (chỉ ROL-01)             perf-system.js: lấy mẫu CPU/RAM/pool, đo ổ đĩa, CSDL, dịch vụ
  ── GET /api/admin/perf/* ───────────────► requireAuth + kiểm tra ROL-01
```

- Số liệu chỉ nằm trong bộ nhớ: máy chủ giữ 600 tác vụ và 500 bước nền gần nhất; trình duyệt giữ 300 tác vụ.
- CPU và bộ nhớ của một bước là mức thay đổi của **cả tiến trình** trong lúc bước chạy; khi nhiều request chạy cùng lúc thì lẫn phần của nhau. Trên Windows, thời gian CPU có độ mịn khoảng 15 ms.
- Chi phí đo trên máy phát triển (6000 request thử): thêm khoảng 0,1–0,25 ms mỗi request và khoảng 40–50 MB bộ nhớ.
- Dịch vụ AI, OCR và agent vân tay chỉ được đo từ phía Gateway (thời gian gọi, trạng thái kết nối), chưa đo từng bước bên trong.
- Trang **Sức khoẻ hệ thống** (`SystemHealthPage.tsx`, menu Quản trị, từ v1.8.148) đọc lại `GET /api/admin/perf/system` (chỉ ROL-01), `GET /api/system/services` (bộ giám sát, chuyển từ trang Tiến độ đọc toàn văn sang đây) và `GET /api/ai/ocr-progress`; tự làm mới 15 giây, không lưu lịch sử số liệu.

## 37. Kiến Trúc Phân Hệ Thư Viện Số, Phòng Đọc 3D & Tương Tác Độc Giả (v1.8.21 – v1.8.27)

> **Tài liệu chuyên sâu:** Xem đầy đủ sơ đồ ERD, bảng phân quyền, cơ chế Phòng đọc 3D, `HeartBurstButton` và KPI quản trị tại [`docs/architecture/THU_VIEN_SO.md`](./THU_VIEN_SO.md).

```text
DOCUMENT (file_id 'LIB-…', luôn Cấp 1)  ── 1:1 ──  LIBRARY_ITEM (thể loại, NXB, năm, page_count, cover_path, view_count)  ── n:1 ──  LIBRARY_CATEGORY
   ├─ LIBRARY_READING  (user_id × file_id: trang đang đọc, trang xa nhất, đã xong)
   ├─ LIBRARY_FAVORITE (user_id × file_id: sách yêu thích cá nhân)
   ├─ LIBRARY_BOOKMARK (user_id × file_id × page_number: kẹp trang kèm ghi chú ≤ 300 ký tự)
   └─ DOCUMENT_REVISION_PROPOSAL  ── 1:1 ──  LIBRARY_PROPOSAL
Tệp: backend/uploads/thu-vien-so/YYYY/MM/   |   Xem/tải: /api/files/:fileId/view   |   CRUD & Tương tác: /api/library
```

| Phương thức và đường dẫn | Quyền | Ghi chú |
| --- | --- | --- |
| `GET /api/library` | Mở cho mọi người | `q`, `category`, `unit`, `include_children`, `year`, `favorite_only=1`, `sort` (`newest` \| `most_viewed` \| `most_favorited` \| `title_asc` dùng `COLLATE Vietnamese_100_CI_AS`), `page`, `page_size` (mặc định **`30`**, tối đa `100`). Trả kèm `view_count`, `favorite_count`, `is_favorited`, `bookmark_count` |
| `GET /api/library/:id/cover` | Mở cho mọi người | Ảnh bìa JPEG (tối đa `540×765px` cho sách mới); bản chờ duyệt, thùng rác cần quyền |
| `GET /api/library/proposals/:proposalId/cover` | Người gửi, người đăng, người duyệt | Bìa của đề xuất |
| `GET /api/library/stats` | Mở cho mọi người | Số liệu bảng thống kê (`total_views`, `by_category`, `by_unit`, `by_year`, `standardized`); kèm `my_reading`, `my_favorites` khi đã đăng nhập |
| `GET /api/library/reading` | Đăng nhập (chặn `GUEST`) | Lịch sử đọc của chính `req.user.user_id` |
| `GET`, `PUT`, `DELETE /api/library/:id/reading` | Đăng nhập (chặn `GUEST`) | `PUT`: `{ page, total_pages, completed }`; miễn bộ chặn duyệt |
| `GET /api/library/favorites` | Đăng nhập (chặn `GUEST`) | Danh sách sách đã yêu thích của chính mình |
| `POST /api/library/:id/view` | Công khai / Đăng nhập | Tăng `view_count` có chống cộng dồn **30 phút / người / sách** trong bộ nhớ |
| `POST /api/library/:id/favorite` | Đăng nhập (chặn `GUEST`) | Bật/tắt yêu thích theo `req.user.user_id`, trả `{ is_favorited, favorite_count }` |
| `GET`, `PUT`, `DELETE /api/library/:id/bookmarks[/:pageNumber]` | Đăng nhập (chặn `GUEST`) | Đọc, thêm/sửa ghi chú (`≤ 300` ký tự) và xóa kẹp trang theo số trang |
| `GET /api/library/:id` | Mở cho mọi người | Bản chờ duyệt chỉ người đăng, chỉ huy, quản trị thấy |
| `POST /api/library` | `LIB_UPLOAD` | multipart: `file`, `title`, `category_id`, tùy chọn `cover` (ảnh), `cover_auto`, `document_code`, `author`, `publisher`, `publish_year`, `issuing_unit_id`, `summary`, `note`, `force_upload` |
| `PUT /api/library/:id` | `LIB_EDIT` | Lưu thẳng hoặc tạo đề xuất; trường không gửi được giữ nguyên |
| `DELETE /api/library/:id` | `LIB_DELETE` | Xóa mềm, đóng đề xuất đang chờ |
| `GET /api/library/trash` | `LIB_TRASH_VIEW` | Không gồm bản chờ duyệt |
| `POST /api/library/:id/restore` | `LIB_RESTORE` | Bản bị từ chối: chỉ chỉ huy, quản trị |
| `DELETE /api/library/:id/purge` | `LIB_PURGE` | `{ "confirm": "<id>" }` |
| `DELETE /api/library/trash` | `LIB_PURGE` | `{ "confirm": "DON-SACH-THUNG-RAC" }` |
| `POST /api/library/parse` | `LIB_PARSE` | Dùng chung bộ đọc PDF của văn bản, không lưu |
| `GET /api/library/categories` | Mở cho mọi người | Kèm số tài liệu |
| `POST`, `PUT`, `DELETE /api/library/categories[/:id]` | `LIB_CATEGORY_MANAGE` | Thể loại đang dùng không xóa được |

- **Lưu trữ & Vòng đời:** `DOCUMENT.signer` chứa **tác giả**; vòng đời (chờ duyệt, từ chối, xóa, khôi phục) theo [`document-lifecycle.js`](../../backend/src/document-lifecycle.js) dùng chung với Văn bản số; duyệt đề xuất qua `/api/documents/proposals/*` (`APPROVAL_VALIDATE`); tài liệu thư viện được nạp vào kho AI như văn bản.
- **Số trang & Ảnh bìa:** `LIBRARY_ITEM.page_count / cover_path / cover_custom` (đề xuất lưu ở `LIBRARY_PROPOSAL`), ảnh bìa xuất mới nâng lên `540×765px` ([`library-media.js`](../../backend/src/library-media.js)), nằm cạnh PDF trong `uploads/thu-vien-so`; API chỉ trả `cover_version`, không trả đường dẫn. Frontend tự dựng **Bìa cứng Quân sự QK7** (`LibraryCover.tsx`) khi thiếu bìa hoặc ảnh gốc `< 90px`.
- **Giao diện Sảnh Kệ Sách & Tủ Sách Cá Nhân (`LibraryPage`, `LibraryShelfGrid`, `LibraryReadingPage`):**
  - Lưới Desktop cố định **5 cuốn/hàng × 30 cuốn/trang** (cuốn 31 sang Trang 2), luôn mở sẵn biểu đồ phân bổ dưới 4 KPI (`LibraryOverview`), **Tem `MỚI`** tự ẩn sau đúng **7 ngày** (`NEW_BOOK_DAYS = 7`), đồng bộ live qua sự kiện `LIBRARY_ENGAGEMENT_EVENT`.
  - Thanh cuộn ngang được thay bằng cặp nút tròn `‹` / `›`: dải *Tiếp tục đọc* hiển thị chính xác **3 cuốn/khung** (`useHorizontalPager`); dải lọc thể loại **ghim cố định `Tất cả` & `♥ Yêu thích`** bên trái và phân trang gọn **5 nút thể loại/trang** (3 trên Tablet, 2 trên Mobile) để không bị che khuất.
  - Màn hình `/library/reading` chuẩn hóa tên gọi **Tủ sách cá nhân** với 4 tab (`Đang đọc | Đã đọc xong | Yêu thích | Tất cả đã đọc`).
  - Tích hợp nút yêu thích **HeartBurstButton** (Lucian UX/UI Prompt #022 — MIT License, CSS khép kín `.u022`, hệ màu QK7) đồng bộ tại 4 vị trí (`inline`, `pill`, `reader`, `icon`).
- **Phòng Đọc Sách 3D & Tập Trung (`LibraryBookReader`, `LibraryFlipbookStage`, `LibraryBookReader.css`):**
  - Tách bạch 3 chế độ: **Mở đôi 2 trang 3D** (`page-flip@2.0.7`, MIT, offline, CSS định vị tĩnh tuân thủ CSP Nonce, chống nhấp nháy thanh cuộn), **1 trang đơn lá giấy trượt mượt** (`.lbr-single-stage`, tự bật cho PDF 1 trang hoặc khổ ngang `aspect > 1.12`), và **Cuộn dọc** (`PdfPagesViewer` cô lập `scrollInitPage`).
  - Gộp **Toàn màn hình + Chế độ tập trung** thành 1 nút duy nhất (`F`, vào thẳng tức thì, nút thoát tròn `X` ở lề ngoài góc trên phải), loại bỏ hoàn toàn tiếng lật giấy, dùng **con lăn chuột zoom trực tiếp `75%–200%`** kèm Lazy LRU Bitmap Cache (`≤ 18` trang), cô lập 3 chủ đề `Sáng / Sepia / Tối` (`0` rò rỉ `dark:`) và đủ 4 ngăn kéo offline (`Mục lục`, `Lưới trang`, `Tìm kiếm tiếng Việt`, `Kẹp trang` có ghim vàng trên Scrubber).
- **Tổng Quan Hệ Thống Quản Trị (`AdminDashboardPage`):** Bổ sung **Khung 3: Tổng Quan Thư Viện Số** (nhận diện màu Vàng Kim `amber`, 4 thẻ KPI + 2 biểu đồ cân đối *Phân Bố Sách Theo Thể Loại Thư Viện* và *Top Cuốn Sách Được Đọc Nhiều Nhất* tối đa 7 cuốn).
- **Bảo mật & Tương thích ngược:** Không phân cấp mật (Cấp 1 Công khai), chặn trùng tệp Cấp 2+ (`409 CLASSIFIED_DUPLICATE`). Nếu chưa chạy `add_library_engagement.cjs`, hàm `engagementReady()` tự suy thoái an toàn; chưa có `LIBRARY_READING` trả `503 READING_NOT_INITIALIZED`; chưa chạy `create_library_module.cjs` trả `503 LIBRARY_NOT_INITIALIZED` mà không ảnh hưởng các phân hệ khác.

---

## 38. Kiến Trúc Mã PIN Xem Lại Bằng Vân Tay (v1.8.26)
- **Mã nguồn:** [`pin-vault.js`](../../backend/src/pin-vault.js) (lưu, cấp, đổi), [`pin-routes.js`](../../backend/src/pin-routes.js) (API).
- **Lưu trữ:** `USER.pin_hash` (bcrypt) dùng để kiểm tra; `USER.pin_enc` (AES-256-GCM, khóa `scrypt(FP_ENC_KEY, 'qk7-pin-salt')`, AAD = `user_id`) dùng để xem lại. `PIN_DELIVERY.pin_code` chỉ ghi loại thông báo `NEW` / `ROTATE` / `REVIEW`.
- **Nguyên tắc:** mã PIN chỉ trả cho chính chủ: lượt xem đầu của người mới được cấp, hoặc sau khi máy chủ xác minh vân tay. Người cấp không nhận mã.
- **Quên / nghi lộ (v1.8.31):** quên mã → người dùng tự quét vân tay ở trang **Gửi yêu cầu hỗ trợ** (`POST /api/pin/request` trả `409 PIN_VIEWABLE`). Nghi lộ → Quản trị viên hoặc người có quyền `USER_PIN_GENERATE` bấm "Đổi PIN mới". Yêu cầu chỉ nhận khi chưa có PIN hoặc PIN cũ không xem lại được; duyệt yêu cầu PIN cũ sẽ cấp mã mới.
- **Giới hạn tần suất:** `pin-verify`, `pin-reveal`, `pin-request` đếm riêng, mỗi loại 5 lượt/phút/người.
- **Lưu ý bảo mật:** vì PIN xem lại được bằng vân tay, người có phiên đăng nhập và vân tay của chính chủ sẽ lấy được PIN; hai yếu tố "vân tay + PIN" của tài liệu Cấp 4-5 không còn độc lập hoàn toàn.

---

## 39. Chat Hỏi Đáp Văn Bản: Theo Mục, Giữ Mạch & Cài Đặt AI

### 39.1. Câu trả lời lấy thẳng từ SQL (không cần model)
- **Theo mục lớn La Mã** (`ai-sections.js`, nối ở `ai-article.js`): "mục II là gì", "phần V nói gì", "có bao nhiêu mục lớn". Trích nguyên văn kèm số trang; văn bản không chia mục La Mã thì đi đường AI.
- **Giữ mạch** (`ai-followup.js`): sau một câu hỏi, "vậy tài liệu XYZ?" hỏi lại đúng câu đó cho văn bản XYZ. Backend nhận 20 lượt gần nhất, model chỉ nhận 6.
- **Theo người ký:** "tài liệu nào do ông A ký?" hiện 4 tài liệu mới nhất; "xem thêm" hiện toàn bộ mã số; "tiêu đề của từng tài liệu" mới hiện tiêu đề. Lọc theo cấp mật; tiêu đề cấp 3 trở lên ẩn khi chưa xác thực vân tay.

### 39.2. Chữ trong kho AI
Chữ gốc trong SQL Server không đổi. Trước khi nạp Qdrant, `pdf_processor.py` làm sạch chữ, gắn tên mục cho đoạn; vector tính trên "tên văn bản + mục + nội dung". Tài liệu nạp trước đó phải nạp lại mới có hiệu lực.

### 39.3. Cài đặt AI
- Nút **"Cài đặt AI"** trong menu tài khoản (chỉ quản trị viên). `boxchat/core/hardware.py` dò CPU, RAM, GPU, model đã cài (`GET /ai/hardware`).
- `ai-settings.js` đề xuất mức theo phần cứng; chọn "Tự động" hoặc "Tự chỉnh". Đổi máy thì tự quay về tự động. Lưu ở `backend/config/ai-settings.json` (không đưa lên git), đổi thông số có ghi nhật ký kiểm toán.
- Áp dụng từ câu hỏi kế tiếp. Số câu xử lý cùng lúc vẫn đặt bằng `OLLAMA_NUM_PARALLEL`. Mức cho máy có GPU chưa được đo trên máy thật.
- Thời gian trả lời ghi vào `backend/logs/thoi-gian-chat.log`, không ghi nội dung câu hỏi.

### 39.4. Đọc cả tài liệu (`ai-whole-doc.js`, `ai-doc-tools.js`)
Câu hỏi tự do về **một văn bản đã biết** (đang mở, nêu số hiệu hoặc tên, nhắc ở câu trước). Chỉ cấp 1–2; cấp 3 trở lên đi đường cũ có xác thực vân tay.

1. **Mã trả thẳng khi chắc chắn:** lọc hàng trong bảng theo chữ không dấu (ai ở đơn vị nào, số giấy phép của ai); câu hai vế nối bằng "và" được tách để trả lời từng vế.
2. **Văn bản ngắn** (mặc định khoảng 6.000 ký tự, tính theo `num_ctx`): đưa trọn chữ cho model.
3. **Văn bản dài:** chọn đoạn theo từ khoá và vectơ rồi mới đưa cho model.
4. **Kiểm lại:** trang trích dẫn và chức vụ người ký do mã xác định; số trong câu trả lời không có trong đoạn đã đưa thì không hiển thị.

Backend gọi thẳng Ollama (mặc định `qwen2.5:3b`, hoặc model trong Cài đặt AI), không qua chat AI cổng 8001 và hàng đợi của nó.

**Giới hạn đã biết** (đo trên máy không GPU): văn bản dài mất hơn 2 phút ở câu đầu, 20–30 giây ở câu sau; model 3b còn ghép nhầm ý giữa các đoạn nên câu trả lời có dòng nhắc đối chiếu bản gốc. Chưa thử khi nhiều người hỏi cùng lúc.

### 39.5. Cài đặt OCR (`ocr-settings.js`, `ocr-nang-cao/thiet_bi.py`)
Nút **Cài đặt OCR** ở trang Tiến độ đọc toàn văn (chỉ ROL-01), cùng kiểu Cài đặt AI. API: `GET/PUT /api/ai/ocr-settings`, lưu ở `backend/config/ocr-settings.json` (riêng từng máy, không lên git, kèm "dấu máy": chép sang máy khác thì tự về tự động).

- **Tự động:** số tài liệu đọc cùng lúc theo phần cứng (nhân vật lý chừa 1/3 cho web, SQL, AI; mỗi bộ đọc cần 4 nhân và khoảng 3 GB RAM; RAM chừa 8 GB). Ví dụ máy 8 nhân, 16 GB cho 1 bộ.
- **Tự chỉnh:** số bộ đọc (1 đến số nhân vật lý, tối đa 8) và hạn đọc một trang (60 đến 900 giây, mặc định 300). Giao diện cảnh báo, không chặn, khi vượt RAM hoặc nhân.
- **Áp dụng không cần khởi động lại:** backend báo `POST 127.0.0.1:8003/api/cau-hinh`, OCR nâng cao dựng lại nhóm bộ đọc (trang đang đọc chạy nốt, `/health` báo chưa sẵn sàng trong lúc nạp, hàng đợi tự tạm dừng). Hạn đọc một trang gửi kèm từng lượt (`timeout_seconds`), nên đổi là có hiệu lực ngay.
- **Thứ tự ưu tiên số bộ đọc:** biến `OCR_SO_BO_DOC` (nếu đặt, ép tay) > cài đặt tay > tự động. Biến `OCR_BG_REQUEST_TIMEOUT_MS` vẫn đặt được hạn mặc định cho chế độ tự động.
