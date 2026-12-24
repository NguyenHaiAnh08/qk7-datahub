# Kiến trúc và workflow

[Mở trang chủ sơ đồ](../../diagrams/index.html).
**Bấm một lần vào node chính để mở sơ đồ con Archify**, rồi bung nhánh
file/module → class/function → hàm lồng, lambda và callback ngay trên sơ đồ.
Node workflow cũng mở sơ đồ con, không mở danh mục hay trang mã nguồn.
Sơ đồ con Nạp tài liệu gồm cả `document_core` và `language_core`.
Trên cây dùng nút thu/bung nhánh, Finder tìm tên file/hàm và Back quay về sơ đồ trước.
Cây kiểm thử được chia theo nhóm trách nhiệm; bấm node nhóm để mở cây file/function tương ứng.

Trang chủ có hai lối vào Architecture/Workflow, tìm kiếm, bộ lọc nhóm và giao diện sáng/tối.
Thư mục `diagrams/` nằm ngay gốc worktree, chứa sơ đồ HTML, trang chủ và CSS/JS nội bộ.
Đây phải là thư mục thật. Bộ sinh từ chối junction trỏ sang worktree khác và từ chối `--out` trỏ đến nơi khác.
Không nhúng thân mã nguồn, docstring hoặc inventory trong các trang xem.
Phân tích, JSON đầu vào và kết quả kiểm chứng nằm riêng ở `.archify/current/`.
Archify giữ tệp `*.delivery.json` cạnh từng HTML. Trang xem không liên kết đến các tệp nội bộ này.
**Không khởi chạy HTTP server**.
Mỗi snapshot có commit thật và dẫn chiếu tên file/số dòng đã kiểm.

Phạm vi là mã first-party **đã commit** của chương trình, web, kiểm thử, đóng gói và công cụ;
loại `mini_bench/`, `OCR2docx/`, thư viện vendor/runtime đóng gói, binary, dữ liệu và cache.
Giữ `Luong1_Nap_Tai_Lieu/ocr2docx_adapter.py` và `document_core/` vì là mã của ứng dụng.
Import/call site là phân tích tĩnh, không khẳng định mọi lời gọi đều xảy ra lúc chạy.
Khi repo không có remote, URL `https://local.invalid/...` chỉ là định danh đáp ứng
schema Archify, không phải máy chủ thật; `local-only` tắt liên kết forge, dẫn chiếu
được kiểm bằng Git cục bộ và commit thật. Phân tích nội bộ ghi rõ cờ định danh tổng hợp này.
Bộ kiểm dùng clone bằng object store cục bộ trong snapshot và đặt origin tổng hợp
chỉ trên clone đó; không sửa remote của repo thật, không kết nối máy chủ tổng hợp.
Nội dung sơ đồ bằng tiếng Việt; các nút điều khiển Viewer Archify dùng tiếng Anh.
Sơ đồ workflow ghi thứ tự logic; nạp trang, rà soát và embedding có thể chạy chồng nhau.

## Chạy và cập nhật

Yêu cầu: Git, Node.js và skill `archify` đã cài; Python có phụ thuộc parser trong
`tools/architecture/requirements.txt` (môi trường hiện tại đã có). Bộ sinh không nạp model hay DB ứng dụng.

```powershell
.venv\Scripts\python.exe -B -m tools.architecture.update
.venv\Scripts\python.exe -B -m tools.architecture.install_hook
```

Chỉ cập nhật giao diện trang chủ của snapshot đã kiểm: `.venv\Scripts\python.exe -B -m tools.architecture.update --home-only`.

Nếu skill ở nơi khác, đặt `ARCHIFY_CLI` trỏ tới `bin/archify.mjs`, hoặc dùng `--archify`.
Hook chạy sau mỗi commit, giữ hook shell trước đó và tôn trọng `core.hooksPath`.
Hook dùng đúng Python đã cài; trên clone/máy mới chạy lại lệnh cài hook.
Không tự tạo commit, amend, stage hay push; không sửa file mã ứng dụng.
Sau commit có thay đổi mã, bộ sinh cập nhật thẳng phiên bản trong `diagrams/` và qua đủ các cổng
`finalize` (validate, deliver, check, browser-check). Nếu lỗi, khôi phục bản hoàn chỉnh trước đó.
Không tạo các thư mục phiên bản theo ngày/commit. Chỉ giữ receipt hiện hành.
Commit chỉ đổi tài liệu/sơ đồ sẽ tái dùng bản có hash và nguồn đã kiểm, tránh tạo vòng lặp cập nhật.
`--inventory-only` ghi phân tích tạm vào `.archify/analysis.json`, giữ nguyên trang xem và bằng chứng đã kiểm.

Log: `.archify/architecture-update.log`. Trạng thái lần chạy gần nhất:
`.archify/last-update.json`. Mốc nguồn và kết quả kiểm: `.archify/current/status.json`.
Nếu có lỗi, commit vẫn tồn tại; hook báo lỗi và khôi phục bản đạt trước đó.
Sửa nguyên nhân rồi chạy lại lệnh update. Nếu bị ngắt để lại `.archify/.update.lock`, kiểm tra PID
trong file đã dừng trước khi xóa riêng file khóa đó. Hook không tự bỏ khóa chưa xác minh.
Gỡ hook: nếu có `post-commit.before-architecture`, khôi phục nó thành `post-commit`;
nếu không có hook trước đó, chỉ xóa hook có marker `local-pdf-rag-architecture`.

## Rà lại ý nghĩa khi mã thay đổi

Các node file/function và số dòng được lấy tự động từ Git, không đọc working tree.
Workflow lấy mô tả đã rà từ `tools/architecture/workflows.py` và `views.py`; neo hàm
bị đổi tên/xóa làm bộ sinh thất bại để tránh dẫn chiếu sai.
File khác mốc `reviewed_revision` được liệt kê trong `.archify/current/status.json` dưới
`semantic_review`. Trạng thái này có nghĩa **cần rà lại mô tả và nhánh xử lý**;
không được hiểu là workflow đã tự suy luận đầy đủ hành vi mới.
Nếu clone nhánh nhập lại không có commit mốc, `baseline_unavailable` đánh dấu cần rà thay vì dừng bộ sinh.

Khi cập nhật logic, đọc diff, sửa các bước/điều kiện/quan hệ trong hai module trên,
kiểm tra trực tiếp sơ đồ rồi xác nhận mốc đã rà:

```powershell
.venv\Scripts\python.exe -B -m tools.architecture.update --accept-workflows
.venv\Scripts\python.exe -B -m pytest tests/test_architecture_docs.py -q
```

Commit cả bộ sinh và `docs/architecture/settings.json` để clone sau tái tạo được.
`--accept-workflows` là xác nhận do người rà chủ động chạy, không được hook tự gọi.
Commit `diagrams/` cùng công cụ và hướng dẫn. Không commit `.archify/`, inventory hoặc clone kiểm chứng.
