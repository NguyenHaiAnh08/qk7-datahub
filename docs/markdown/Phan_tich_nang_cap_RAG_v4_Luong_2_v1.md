# Bất cập quan trọng: Luồng 1 tạo được dữ liệu cấu trúc, nhưng Luồng 2 chưa khai thác hết
Giải pháp: xây dựng một Evidence Renderer chuyên biệt, truyền được cấu trúc điều khoản, bảng, tiêu đề cột, trang nguồn và quan hệ giữa các đoạn. Phân biệt phần nguyên văn với metadata bổ sung, không trình bày cả hai như văn bản trích nguyên gốc.
Để cải thiện tổng thời gian nạp, nên ưu tiên:
- Tối ưu inference encoder và phân tích thời gian chờ hàng đợi.
- Incremental Indexing: chỉ tạo lại vector của những câu thực sự thay đổi sau xác minh.
- Tái sử dụng vector theo fingerprint model, tokenizer, nội dung tìm kiếm và ACL.
- Benchmark ONNX/INT8 hoặc GPU với cùng yêu cầu chất lượng retrieval.
Ngoài ra, auto_source_review hiện bị loại khỏi signature của một lần ingestion, dù việc bật hoặc tắt chính sách này có thể thay đổi nội dung được xác nhận. Cần đưa chính sách này vào revision ảnh hưởng nội dung để tránh trộn các checkpoint không tương thích.

# Phân tích câu hỏi — Question Routing
## Những hạn chế
Hệ thống đang dựa nhiều vào regex và từ khóa bề mặt. Ví dụ:
- Câu hỏi về thời hạn có chứa một ngày ISO có thể bị hiểu thành bộ lọc ngày metadata của văn bản.
- Câu hỏi so sánh bị chia tại từ “và”, dù từ đó có thể thuộc tên riêng hoặc một cụm danh từ.
- Câu hỏi nhiều vế chỉ được tách tối đa hai phần theo cơ chế hiện tại.
- Tên tài liệu không khớp hoàn toàn có thể khiến hệ thống không xác định được đúng phạm vi.
Phương hướng nâng cấp: QueryPlan
Thay vì bổ sung ngày càng nhiều regex rời rạc, nên tổ chức bộ phân tích câu hỏi thành đối tượng có cấu trúc.

## Kiểm tra phạm vi dữ liệu — Document Scope
Cần bổ sung CorpusSnapshot — ảnh chụp logic của phạm vi truy vấn — để giải quyết tình huống tài liệu được cập nhật, xóa hoặc thay đổi quyền trong lúc LLM đang sinh câu trả lời.
Không nên giữ transaction SQLite kéo dài suốt inference. Thay vào đó, giữ ID phiên bản bất biến, hash nguồn và ACL epoch; kiểm tra lại ngay trước khi công bố câu trả lời.

## Quản lý ngữ cảnh hội thoại
Nguy cơ mất ngữ cảnh. Câu hỏi tiếp theo không nhất thiết khớp bộ từ khóa nối tiếp. Hệ thống chưa lưu thực thể “cơ quan X” như một đối tượng hội thoại có cấu trúc.
Giải pháp: Entity-aware Session Context

## Kiểm tra bộ luật trả lời
File LUAT_TRA_LOI.txt chỉ được nạp khi có tham số --rules. Trong khi đó, HTTP API hiện tại không truyền tham số này. Như vậy, các yêu cầu quan trọng về lựa chọn nguồn mới nhất, phân biệt ngày hiệu lực, ngày xác nhận và kỳ dữ liệu trong file luật chưa được áp dụng đầy đủ một cách mặc định qua giao diện chatbot.
Đề xuất chuyển luật thành hai tầng:
Tầng	Phương thức thực thi
Mandatory Policy	Thuật toán backend, bắt buộc kiểm tra
Generation Guidance	Prompt hướng dẫn văn phong và cách trình bày

## BM25 và SQLite FTS5
Nên kết hợp tìm kiếm từ khóa với các trường có trọng số. Có thể bổ sung phrase search, exact-match index và bộ tách từ tiếng Việt, nhưng phải đo lại Recall@K và độ trễ trước khi thay thế tokenizer hiện tại.

## Query Embedding
Vấn đề tranh chấp với ingestion. Embedding câu hỏi chỉ có thời gian chờ 15 giây, trong khi embedding tài liệu có timeout mặc định lớn hơn nhiều. Cả hai cùng có thể đi qua EmbeddingScheduler.

## FAISS HNSW — Một nút thắt tiềm ẩn khi kho lớn
Khi kho dữ liệu tăng lên hàng trăm hoặc hàng nghìn phiên bản active, số lượt mở file và tìm kiếm có thể tăng đáng kể.
Giải pháp: Resident Index Registry

## Hybrid Search và Reciprocal Rank Fusion
Chương trình có khả năng bỏ qua dense retrieval nếu câu hỏi đơn giản, phạm vi chỉ có một tài liệu và lexical match đủ mạnh.
Đề xuất giữ cơ chế fast path, nhưng bổ sung kiểm tra coverage của các trường cần trả lời. Nếu từ khóa khớp tốt nhưng dữ kiện cần thiết chưa xuất hiện, hệ thống phải chuyển sang hybrid search hoặc reranking.

# Chính sách phân bổ ngân sách hiện tại
Trên laptop có GPU khoảng 4 GiB VRAM, hệ thống có thể chọn Light Profile và không sử dụng BGE trong tuyến thông thường.
Đề xuất Adaptive Reranking. Không nên quyết định rerank chỉ dựa trên độ dài câu hỏi hoặc phần cứng.

## Evidence Expansion — Mở rộng bằng chứng
Evidence Set: S2 → S8
Đề xuất Hierarchical Retrieval. Nên mở rộng dữ liệu Luồng 1 bằng section_path và quan hệ giữa các đơn vị. Chưa cần xây dựng Knowledge Graph toàn kho ở thời điểm này. Một cây cấu trúc tài liệu và các liên kết same_section, next_sentence, table_header, next_page đã có thể cải thiện đáng kể khả năng tập hợp bằng chứng.

## Hạn chế của quy trình tóm tắt
Tầng cache L6 hiện có hàm summary() tạo danh sách đoạn đại diện, nhưng trong hoi.py đang được import mà chưa được gọi trong quy trình thực thi chính. Đây cũng là một thành phần có thể phát triển tiếp.

# Đóng gói ngữ cảnh cho LLM
Một prompt đầy đủ gồm:
Luật trả lời
+ Câu hỏi
+ Các vế cần giải đáp
+ Metadata tài liệu
+ Bằng chứng truy xuất
+ Chỉ dẫn riêng
+ Ngân sách câu trả lời

# Direct Facts — Trả lời không cần LLM
Nên phát triển facts.py thành hệ thống Typed Fact Extraction. Không nên chuyển mọi tài liệu thành cơ sở dữ liệu fact ngay lập tức. Chỉ cần ưu tiên các nhóm dữ kiện thường xuyên được hỏi và có giá trị nghiệp vụ cao.

# Model sinh câu trả lời hiện tại
Đây là một trong những điểm nghẽn tiềm ẩn lớn nhất của Luồng 2. Mỗi lượt sinh câu có thể phải chịu thêm chi phí khởi động server và nạp trọng số model. Tham số cache_prompt=true không giúp duy trì cache xuyên suốt các process đã bị đóng.
Phương án: Resident LLM Service

Ngân sách đầu ra hiện tại chưa phù hợp mọi loại câu hỏi
Nên sử dụng Adaptive Output Budget

# KIỂM CHỨNG CÂU TRẢ LỜI — VẤN ĐỀ NGHIÊM TRỌNG NHẤT
## Kiến trúc kiểm chứng đề xuất — Claim-grounded Verification
Thay vì kiểm tra câu trả lời dưới dạng văn bản tự do, nên phân tích từng phát biểu thành một atomic claim — một mệnh đề dữ kiện có thể kiểm tra độc lập.
+ Structured Output - Model không chỉ trả một câu văn và mã nguồn, mà còn cần trả cấu trúc dữ kiện.
+ Deterministic Validation - Những điều có thể kiểm tra bằng thuật toán thì không giao cho LLM tự quyết định.
Đối với số liệu, có thể tận dụng Decimal trong kiem.py, mở rộng kiểm tra theo chủ thể, quan hệ, đơn vị và kỳ thống kê.
+ Semantic Entailment - NLI — Natural Language Inference — là bài toán xác định mối quan hệ giữa một đoạn nguồn và mệnh đề cần kiểm chứng.

## Nâng cấp hệ thống trích dẫn
Trích dẫn hiện tại đã hỗ trợ tài liệu, version và nhiều trang. Tuy nhiên, nhiều mệnh đề cùng sử dụng một tài liệu có thể được gom chung dưới một số trích dẫn.
Đề xuất chuyển sang Claim-level Citations.

# CACHE, QUẢN LÝ PHIÊN BẢN VÀ HIỆU LỰC VĂN BẢN
Sau khi nâng cấp bộ kiểm chứng claim, cần vô hiệu hóa các câu trả lời L5 và ánh xạ L1 được tạo bởi verifier cũ.
Không đề xuất triển khai Semantic Answer Cache ngay. Hai câu hỏi gần nghĩa nhau về mặt embedding vẫn có thể khác thời điểm, đối tượng hoặc từ phủ định. Hai câu hỏi có thể rất gần nhau trong không gian vector nhưng yêu cầu câu trả lời hoàn toàn khác nhau.
Có thể sử dụng semantic similarity để tái sử dụng gợi ý nguồn truy xuất, không mặc định tái sử dụng nguyên câu trả lời.

# Vấn đề lựa chọn văn bản đúng thời điểm
## Document Registry đề xuất
Trường metadata	Ý nghĩa
document_number	Số hiệu văn bản
issuer	Cơ quan ban hành
issued_at	Ngày ban hành
effective_from	Thời điểm bắt đầu hiệu lực
effective_to	Thời điểm kết thúc hiệu lực
confirmed_at	Ngày xác nhận hoặc cập nhật
data_period	Kỳ dữ liệu
authority	Giá trị và thẩm quyền nguồn
scope	Phạm vi áp dụng
relation_type	Sửa đổi, bổ sung, thay thế, bãi bỏ
target_document_id	Văn bản có liên quan
verification_status	Trạng thái xác minh metadata

Các trường không xác định được phải giữ null hoặc trạng thái chưa xác minh, không tự suy diễn từ ngày tải lên. Khi hai nguồn mâu thuẫn, hệ thống phải phân biệt mốc thời gian và phạm vi áp dụng trước khi quyết định. Nếu chưa đủ căn cứ, nên trình bày sự khác biệt có dẫn nguồn.

# TỐI ƯU HIỆU NĂNG LUỒNG 2
## Phân tích Critical Path
Ưu tiên đo ba đại lượng:
- Time to First Token (TTFT): Thời gian từ lúc bắt đầu yêu cầu model đến token đầu tiên.
- Time to First Verified Output (TTFV): Thời gian đến khi người dùng thấy ý đầu tiên đã được kiểm chứng.
- End-to-End Latency: Tổng thời gian đến khi hoàn thành câu trả lời.
Ba chỉ số này phải được tách riêng.

## Global Resource Scheduler

# Sơ đồ kiến trúc mục tiêu
Kiến trúc đề xuất: Adaptive, Claim-verified and Resource-aware RAG.
Các thành phần nên được kế thừa:
Mã nguồn hiện tại	Phương án
kho.py	Tái sử dụng truy xuất SQL, FTS5 và FAISS
evidence.py	Mở rộng thành Structured Evidence Builder
facts.py	Phát triển Typed Fact Registry
kiem.py	Tận dụng Decimal, quote verification
query_helpers.py	Tách router, scope, citations và prompt
models_local.py	Giữ adapter model
llama_runtime.py	Phát triển Resident Service
source_locator.py	Mở rộng citation tới vùng nguồn cụ thể
rag_cache.py	Bổ sung fingerprint và invalidation
flow_metrics.py	Bổ sung telemetry theo query và claim

Tiếp tục duy trì Python 3.13.17, module hóa, mỗi file tối đa 500 dòng, comment ngắn gọn bằng tiếng Anh và toàn bộ inference chạy offline.

# ĐÁNH GIÁ CHẤT LƯỢNG VÀ KIỂM THỬ
## Không chỉ đánh giá Retrieval Accuracy
+ Recall và Precision
+ Claim Support Rate
+ False Accept Rate

## Bộ kiểm thử hồi quy cần xây dựng
Nhóm kiểm thử	Nội dung bắt buộc
Retrieval	Số hiệu, tên riêng, từ đồng nghĩa, câu hỏi diễn đạt khác nguồn
Negative Cases	Phủ định, ngoại lệ, dữ kiện không tồn tại
Numeric	Số thập phân, số âm, đơn vị, tỷ lệ, khoảng giá trị
Table	Đúng hàng, cột, đối tượng và kỳ thống kê
Temporal	Hiệu lực, sửa đổi và thay thế văn bản
Multi-hop	Kết nối nhiều đoạn và nhiều trang
Conversation	Tham chiếu thực thể từ câu hỏi trước
Cache	Thay đổi revision, model, quyền và nguồn
Security	Prompt injection từ tài liệu, truy xuất ngoài quyền
Concurrency	Nạp tài liệu đồng thời với hỏi đáp
Performance	Cold start, warm start, queue và P95
UI	Tiến trình trả lời và mở đúng nguồn

Nên xây dựng tập benchmark ban đầu khoảng 100–200 câu hỏi được xác nhận đáp án và nguồn

# KẾT LUẬN CHUYÊN MÔN
Những kỹ thuật đã đầu tư vào Luồng 1 như OCR2DOCX, Source Ownership, V5, Sentence-aware Chunking và Sliding Assembly Window là những thành phần đáng giữ lại.
Tuy nhiên, các vấn đề trọng tâm cần giải quyết hiện nay là:
Thứ tự	Vấn đề	Mức độ ảnh hưởng
1	Kiểm chứng câu trả lời chưa bảo đảm đúng nghĩa	Rất cao
2	Chưa khai thác đầy đủ dữ liệu cấu trúc từ Luồng 1	Rất cao
3	Chưa quản lý đầy đủ hiệu lực văn bản	Rất cao
4	Khởi động lại model và đọc lại FAISS	Cao
5	Tranh chấp tài nguyên giữa truy vấn và ingestion	Cao
6	Chưa có Incremental Indexing đầy đủ	Cao
7	Hội thoại và xử lý nhiều vế còn đơn giản	Cao
8	Chưa có benchmark chất lượng câu trả lời toàn diện	Cao

Phương hướng đề xuất là phát triển hệ thống từ Evidence-grounded RAG thành Claim-verified RAG.