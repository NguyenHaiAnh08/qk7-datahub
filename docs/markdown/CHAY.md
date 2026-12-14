# Chạy giao diện v4

Từ thư mục v4, chạy `.\.venv\Scripts\python.exe app.py` để mở một cửa sổ WebView2. Khi cần mở bằng trình duyệt, chạy `.\.venv\Scripts\python.exe app.py --browser --port 8501` và mở địa chỉ cục bộ được in ra. Cài các phụ thuộc giao diện trong môi trường dự án bằng `python -m pip install pywebview psutil` nếu máy chưa có.

Cột trái ghi tài liệu vào hàng đợi SQLite trước khi mở lại nút chọn tệp. Cột phải sử dụng phiên chat riêng và ACL `noi-bo`. Nút **Thông số** mở bảng từng tác vụ; kéo tiêu đề để di chuyển, kéo góc dưới bên phải để đổi kích thước. Thời gian là tổng các lần gọi của cùng công đoạn, kể cả khi các công đoạn lồng nhau. CPU và I/O được đo cho cả tiến trình, RAM là giá trị RSS cao nhất ghi nhận ở cuối các lần gọi. GPU là mức sử dụng toàn thiết bị do NVIDIA báo tại thời điểm lấy mẫu. Dấu gạch ngang biểu thị thiếu mẫu GPU. Kiểm tra model ở footer kiểm tra runtime, tệp hoặc dịch vụ tương ứng.

## Cập nhật dự án hiện có

Bấm đúp `LocalPDFRAG-v<phiên bản>.exe` (ví dụ `LocalPDFRAG-v4.0.1.exe`, số lấy từ `packaging\VERSION`) trong thư mục v4 để mở WebView2. EXE dùng `app.py` và `.venv` cùng thư mục. Các tài nguyên tiếp tục được đọc từ cấu hình v4 và các thư mục dùng chung. Khi cần tạo lại EXE, chạy `.\.venv\Scripts\python.exe packaging\pyinstaller\build.py` trong môi trường đã có PyInstaller.

## Bộ cài Windows

Giữ `TroLyVanThu_setup.exe` và tệp dữ liệu `TroLyVanThu_setup-1.bin` cùng thư mục rồi chạy EXE. Bộ cài dùng Python 3.13 và các thư viện trong thư mục ứng dụng, kèm các checkpoint dùng trực tiếp và Tesseract. Kho mới được tạo khi khởi động. WebView2 Runtime cần có trên Windows.

Cài và mở Ollama riêng. Sau khi cài model hỗ trợ trả lời trong Ollama, mở **Cài đặt → Model trả lời**, bấm **Làm mới** và chọn model. Lựa chọn áp dụng từ câu hỏi tiếp theo và được giữ khi mở lại ứng dụng.

Trong **Cài đặt**, bật **Dev mode** và mở **Model theo công đoạn** để chọn bộ đọc scan, hiệu chỉnh OCR, bố cục, cấu trúc bảng, đọc lại vùng khó, thứ tự nhiều cột, bảng và công thức, embedding hoặc xếp hạng lại. Danh sách embedding lấy thêm các model Ollama công bố khả năng embedding. Luồng nạp và truy vấn dùng chung lựa chọn embedding. Đổi embedding khi kho đang trống để dữ liệu mới dùng cùng không gian vector. Các lựa chọn được lưu cho tác vụ mới, còn model sinh câu trả lời dùng bộ chọn **Model trả lời**.

### Đánh giá trong Dev mode

Mở **Cài đặt → Bản chuẩn đánh giá**, tải mẫu JSON và nạp bản đã điền. Tài liệu ở mục `ocr` dùng tên tệp hoặc SHA-256, trang bắt đầu từ 1. Mỗi trang có thể khai báo văn bản `text`, thứ tự `order` là danh sách văn bản các khối và `tables` là danh sách bảng theo thứ tự xuất hiện. Tọa độ ô đếm từ 0. Có thể thêm `row_end` và `column_end` là cận trên để ghi ô gộp. TEDS dùng cây bảng chuẩn hóa với hàng, ô, nội dung và vùng gộp. Bảng thiếu cấu trúc hoặc quá lớn để chấm TEDS được đếm riêng.

Mục `retrieval` dùng câu hỏi gốc và danh sách nguồn theo khóa tài liệu `doc`, số trang `page` và mức liên quan `grade`. Khóa tài liệu thường là tên tệp hoặc đường dẫn tương đối khi nạp thư mục. Điểm 0 là không liên quan. K áp dụng cho các chỉ số Top K, còn nDCG dùng 10. MRR và tỷ lệ đủ nguồn là trung bình các lượt có bản chuẩn phù hợp trong phiên. Lượt trả lời bằng cache hoặc câu đếm không sinh mẫu truy xuất.

Mở **Thông số** ở từng khung để xem và lưu JSON. CER, WER, Exact Match, độ đúng ô, TEDS và lỗi thứ tự đọc đều là tỷ số. Lỗi thứ tự đọc tính trên các cặp khối ghép được và hiển thị riêng số khối chưa ghép. Giây/trang và trang/phút OCR tính trên thời gian phân tích các trang thực sự gọi OCR. Đoạn embedding/giây chỉ dùng thời gian mã hóa. Độ trễ truy xuất tính từ lúc bắt đầu tìm đến khi gom xong bằng chứng, trước sinh câu trả lời. p95 dùng tối đa 256 lượt truy xuất gần nhất có giao thời gian với một tác vụ nạp trong phiên.

Máy build cần Inno Setup 6.5.2 trở lên trong dòng 6, PyInstaller trong `.venv` và thư mục VC CRT x64 từ Visual Studio. Từ thư mục v4, chạy `.\.venv\Scripts\python.exe packaging\installer\build.py` để tạo EXE ứng dụng, chuẩn bị runtime và chạy ISCC. Có thể chỉ định `--iscc` và `--crt` nếu công cụ ở vị trí khác.

Để biên dịch trong cửa sổ Inno Setup Compiler, chạy `.\.venv\Scripts\python.exe packaging\installer\build.py --prepare-runtime` nếu chưa có `packaging\installer\runtime`. Sau đó mở `packaging\installer\TroLyVanThu.iss` và chọn **Build → Compile**. Hai tệp phát hành nằm trong `packaging\installer\dist`.

Giữ cấu trúc dự án khi build. `Local_PDF_RAG_v4`, `branding`, `models` và `tools` là các thư mục ngang cấp trong `Local_PDF_RAG`.

Đặt Luong1_Nap_Tai_Lieu và Luong2_Truy_Van trong Local_PDF_RAG_v4. Thư mục models dùng chung nằm bên cạnh Local_PDF_RAG_v4. Khi chép mã mới, giữ file config.json đang dùng nếu đã tùy chỉnh. Gói chỉ chứa mã, cấu hình mẫu và luật. Kho và lịch sử hiện có dùng được. Chạy từ thư mục Local_PDF_RAG_v4 bằng Python trong .venv.

    python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json status
    python Luong2_Truy_Van/hoi.py "Có bao nhiêu tài liệu?" --acl noi-bo
    python Luong2_Truy_Van/hoi.py "Nội dung chính là gì?" --doc vanban-57 --acl noi-bo
    python Luong2_Truy_Van/hoi.py "Đối chiếu ảnh với văn bản" --mode mixed --image mau.png --acl noi-bo
    python Luong2_Truy_Van/hoi.py "Mở nguồn" --open 12 --acl noi-bo

Tham số --open nhận ID đoạn đã hiển thị, kiểm lại quyền và mở PDF gốc ở trang tương ứng. CLI tin cậy người vận hành nhập ACL. Bộ lọc --date dùng đúng giá trị metadata, --number dùng đúng số hiệu; --mode count đếm trong phạm vi metadata. Phép tính hỗ trợ hai toán hạng, bốn phép cơ bản, kết quả chính xác theo Decimal. Ảnh dùng bbox chuẩn hóa và Tesseract vie+eng trong thư mục tools dùng chung để đối chiếu chữ. Đồ họa thuần hình có thể trả thiếu bằng chứng. Kiểm tra trích dẫn không đảm bảo mọi suy luận ngôn ngữ đều đúng.

## Ollama cho hai luồng

Hai CLI dùng chung dịch vụ Ollama tại `OLLAMA_HOST` (mặc định `http://127.0.0.1:11434`). Trỏ `OLLAMA_MODELS` của dịch vụ vào thư mục `models/ollama` dùng chung. Luồng 2 dùng `qwen3.5:4b` ở profile `dev`. Có thể chỉ định một tag Ollama bằng `--model tên:tag`.

Cấu hình mặc định dùng `"ollama_embedding": "qwen3-embedding:0.6b"` (GGUF Q8, vector khớp bản gốc với cosine khoảng 0,999 và nhanh hơn nhiều trên CPU chỉ có AVX2). `"embedding_gpu": "auto"` chỉ đưa embedding lên GPU NVIDIA khi VRAM trống từ 1,5 GB; khi model trả lời đang chiếm VRAM hoặc máy không có GPU, embedding chạy trên CPU. Đặt `"on"` hoặc `"off"` để cố định. `"serial_embedding": true` cho các tài liệu chạy song song lần lượt dùng bộ mã hóa theo từng lô. `"cpu_model_slots": "auto"` tạo tối đa 2 suất model CPU theo `active_documents` và chia đều lõi cho từng suất. Nếu bỏ `ollama_embedding`, encoder Sentence Transformers được nạp ở float32 trên CPU và float16 trên CUDA.

`"adaptive_layout": true` chỉ gọi Docling trên trang PDF có lớp chữ native tin cậy khi trang có cột thân bài thật hoặc bảng dữ liệu. Cặp quốc hiệu, số và ngày, khối chữ ký và khung chữ trình bày dùng thẳng lớp chữ native. Trang quét, trang lai và trang cần OCR giữ nguyên luồng cũ. `language_review.llm_scope: "ocr"` chỉ cho LLM tìm chữ bị thiếu ở đoạn đọc bằng OCR hoặc có độ tin cậy thấp. Quy tắc và ProtonX vẫn rà mọi đoạn đáng nghi. Đặt `"all"` để LLM rà cả chữ native.

Tài liệu đã lập chỉ mục bằng Sentence Transformers vẫn tìm được qua FTS5, còn tìm vector cần nạp lại hoặc bỏ `ollama_embedding` khỏi cấu hình. Để lập kho bằng Ollama, sao chép cấu hình Luồng 1, đặt `data` sang thư mục kho mới và thêm `"ollama_embedding": "qwen3-embedding:0.6b"`. Dùng cùng file `--config` khi nạp và truy vấn. Phiên bản embedding ghi trong chỉ mục bao gồm backend và tag Ollama. Nạp lại tài liệu vào kho mới để chuyển backend.

### Lightweight Adaptive RAG

Ứng dụng mặc định chọn cấu hình theo VRAM NVIDIA phát hiện được và RAM hệ thống. Có thể chỉ định `RAG_PROFILE=cpu`, `light` hoặc `balanced`. Với laptop không có GPU hoặc muốn kiểm tra CPU-only, chạy trong PowerShell:

    $env:RAG_PROFILE = "cpu"
    .\.venv\Scripts\python.exe app.py --browser

`cpu` tắt GPU cho model sinh Ollama và checkpoint sinh cục bộ. `light` dùng cửa sổ 4.096 token và thử lại trên CPU khi Ollama báo lỗi GPU trước khi sinh chữ. `balanced` dùng cửa sổ 6.144 token và có thể xếp hạng lại tối đa 12 ứng viên cho câu phức tạp. Muốn để hệ thống tự chọn lại, chạy `Remove-Item Env:RAG_PROFILE`.

Luồng hỏi đáp bắt đầu từ SQLite và FTS5. Câu đếm, lọc và các dữ kiện có mẫu trích xuất rõ có thể trả lời bằng dữ liệu nguồn. Câu phức tạp hoặc bằng chứng từ khóa yếu dùng thêm embedding và HNSW. Nếu thiếu model embedding, chỉ mục vector hỏng hoặc có phiên bản embedding khác cấu hình, dữ liệu vẫn tìm được qua FTS5. Ollama và Redis chỉ được truy cập qua loopback. Mặc định các model nạp theo nhu cầu. Có thể bật nạp nền lại với `RAG_PREWARM=1` khi máy đủ tài nguyên.

**Đề xuất chuẩn bị nếu máy đích chưa có:** chỉ cần Ollama cục bộ và một model instruct lượng tử hóa phù hợp nếu muốn sinh câu bằng Ollama. Với CPU hoặc VRAM thấp, ưu tiên thử model instruct đa ngôn ngữ cỡ 1,5–3B, lượng tử hóa 4-bit, rồi so lại bộ câu hỏi chuẩn tiếng Việt trước khi chọn mặc định. Kho đang dùng tiếp tục dùng encoder hiện có. Redis và BGE reranker là tùy chọn. Bản ứng dụng desktop có giao diện WebView yêu cầu WebView2 Runtime, còn chế độ trình duyệt dùng trình duyệt sẵn có. Các thay đổi này không yêu cầu tải thêm trên máy phát triển đã có runtime và model phù hợp.

## Duyệt kết quả OCR

    python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json reviews 1
    python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json approve 1 3 0 "Nội dung xác nhận"
    python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json run

Ví dụ duyệt vùng thứ nhất (index 0), trang 3, phiên bản 1. Xem ảnh cắt trước khi xác nhận. Bản sửa được xử lý thành phiên bản mới. Các bản READY cũ không tự tái OCR khi cập nhật phần mềm.

## Dịch vụ OCR nâng cao

Bật ovis_port trong config.json bằng số cổng của vLLM trên loopback phục vụ checkpoint ATH-MaaS/OvisOCR2 dưới tên OvisOCR2. Bật oxr_port bằng số cổng API parse OXR trên loopback (thường 8000), cài CLI somark vào PATH. Dùng runner đã cấu hình nếu có. Khi để null, Docling/TableFormer xử lý bố cục và bảng. OXR cần runtime riêng của nhà phát hành. Cấu hình tham khảo:

    "ovis_port": 8100,
    "oxr_port": 8000

Runtime Ovis: https://huggingface.co/ATH-MaaS/OvisOCR2
Runtime OXR và CLI: https://huggingface.co/SoMarkAI/OXR-1.0

Mỗi lô embedding nhường tài nguyên ở ranh giới lô. Khóa điều phối hai tiến trình không giải phóng VRAM đã chứa trọng số. Chạy --profile gx10 hoặc --model TÊN_THƯ_MỤC để đổi checkpoint sinh. Runtime chính nhắm Python 3.13.17. Chọn wheel torch phù hợp GPU và wheel cp313 khi chuẩn bị cài offline.
