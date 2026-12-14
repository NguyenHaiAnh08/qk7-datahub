# RAG_v4 — Bản nâng cấp bố cục, đọc lại nguồn và Luồng 2

Ngày: 11/12/2026. Đây là mã nguồn đầy đủ cập nhật từ chính `RAG_v4.zip`, không phải bản vá Completion v3 được tái dựng. Hai tài liệu đánh giá được dùng làm ma trận yêu cầu, còn `OCR2DOCX.zip` được đối chiếu để tái sử dụng thuật toán OCR đã có trong `document_core`. Không thay framework, không thêm dịch vụ cloud, không thay trọng số model.

## 1. Cách sử dụng và di trú

1. Dừng ứng dụng và các worker. Sao lưu mã nguồn, thư mục data và config đang sử dụng (bao gồm DB, bản PDF gốc, checkpoint và FAISS). Không ghi đè cấu hình đường dẫn model của máy đích bằng config mẫu nếu chúng khác nhau.
2. Giải nén thư mục `RAG_v4` vào thư mục riêng. Giữ môi trường Python và các model offline của bản cũ. Cấu hình `data`, `models`, `tesseract`, `tessdata` theo máy đích. Bản gốc dùng Python 3.13; mục tiêu báo cáo là 3.13.17, kiểm thử tại đây chạy Python 3.13.5.
3. Khởi chạy bằng lệnh hiện hữu `python app.py --config Luong1_Nap_Tai_Lieu/config.json` (hoặc chỉ định config thực tế; `--browser` nếu cần). Không tự mở LAN; dùng cấu hình HTTPS và token đã triển khai trong bản gốc nếu thực sự cần phục vụ LAN.
4. **Tạo revision mới cho tài liệu cũ** cần áp dụng phân vùng và retry. Không xóa kho, không reset dữ liệu để nâng cấp. Ví dụ (chạy trong thư mục dự án):

```bash
python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json status
python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json reindex 123
python -m Luong1_Nap_Tai_Lieu --config Luong1_Nap_Tai_Lieu/config.json run --version 124
```

`123` là ID phiên bản cũ cần tái lập chỉ mục; thay `124` bằng ID phiên bản thực trả về từ `reindex`. Chạy khi app/worker tương ứng đã dừng. Không chạy lệnh với ID ví dụ một cách máy móc. `reindex` giữ bản READY đang phục vụ đến khi bản mới được publish thành công. Checkpoint của pipeline cũ không được trộn vào pipeline mới. Các thẻ cũ đã tạo không tự biến mất chỉ bằng việc thay code; tạo revision mới để áp dụng quy tắc lựa chọn mới.

## 2. Những thay đổi mới — Luồng 1

### 2.1. Tách khối hành chính thay vì ghép dòng trái/phải

`Luong1_Nap_Tai_Lieu/source_layout/blocks.py` dùng các word bbox thật để phát hiện khoảng cách ngang, tách vùng hai cột và giữ nội dung gốc. Nếu thiếu tọa độ từ hoặc văn bản không thể ánh xạ chính xác thì không tự cắt. Bộ nhận diện vai trò sử dụng marker tiếng Việt, vùng trang và tính liên tục hình học, không suy ra tên hoặc chức vụ ngoài nguồn.

| block_role | Ý nghĩa |
|---|---|
| issuer | Cơ quan ban hành |
| national_heading | Quốc hiệu hoặc tiêu đề Đảng |
| motto | Tiêu ngữ |
| document_number | Số/ký hiệu |
| issued_place_date | Địa danh, ngày tháng |
| document_title | Tên loại văn bản |
| subject | Trích yếu |
| recipients | Nơi nhận |
| addressee | Kính gửi |
| notes | Ghi chú/chú thích |
| signature | Khối chức vụ ký |
| signature_name | Họ tên người ký được in/nhận dạng |
| header_left, header_right | Khối đầu trang chưa xác định cụ thể |

Khối hành chính được lập chỉ mục thành `administrative_block`, có `parent_id`, `block_role`, `block_label`, `source_refs`; không nối sang câu nội dung hoặc qua trang. Một khối dài có thể có nhiều chunk với cùng parent. Bảng vẫn dùng lưới ô và `table_row`. Body nhiều cột chỉ được đổi thứ tự khi thấy các cột song song lặp lại; đoạn thông thường có thể nối tối đa ba trang trong điều kiện an toàn. Đây là phân vùng heuristic, không phải model layout đã được huấn luyện trên bộ ảnh hành chính của người dùng; không xác thực chữ ký tay hoặc con dấu.

### 2.2. Đọc lại vùng nguồn chưa rõ

`source_layout/retry.py` lấy crop PDF/ảnh từ bbox thật, dùng `normalize_paper`, `monochrome`, `scan_rows`, TSV và confidence từ OCR2DOCX. Một vòng phục hồi dùng PSM 6 và PSM 11. Hai lượt phải đồng thuận, điểm từ 90, đủ độ phủ và không xung đột dữ kiện được bảo vệ; nếu có vùng nguồn cũ thì bản đọc cần khớp ít nhất một ứng viên đã có. Với ô bảng, giữ lưới và đọc lại từng ô, không dùng văn bản phẳng để thay lưới. Các nguồn và kết quả retry được lưu audit, không đưa mọi lần đọc thành chunk trùng.

Cấu hình mặc định trong hai config:

```json
{
  "auto_source_review": true,
  "source_retry": {"enabled": true, "max_regions": 128, "page_seconds": 180}
}
```

Đây là giới hạn số vùng/ô và thời gian trên một trang, không phải độ trễ đã đo. Vùng quá ngân sách ghi `BUDGET_LIMIT`, không có thiết lập OCR ghi `UNAVAILABLE`, thất bại không có bản đọc ghi `NO_READING`, có đọc ghi `READ_AGAIN`; bản đủ điểm tuyệt đối có thể ghi `EXACT_SCORE`. Cấu hình retry/auto-review nằm trong chữ ký nội dung pipeline. Tắt optional auto-review không tắt quy tắc điểm tuyệt đối.

### 2.3. Quy tắc 100/100

`source_layout/selection.py` và `auto_source_review.py`: chỉ `score == 1.0` mới là 100/100; chọn tự động ở checkpoint, không yêu cầu xác minh thủ công lại một bản đọc đủ vùng và đúng ownership. Đồng điểm tuyệt đối chọn theo thứ tự chính sách fusion ổn định, giữ các bản còn lại trong audit và ghi `perfect_conflict` khi khác nội dung. Không làm tròn 99.99 thành 100. Điểm không phải xác suất chính xác tuyệt đối; lớp text ẩn của PDF không được giả định có độ tin cậy nhìn thấy tuyệt đối.

**Ngoại lệ cấu trúc cố ý giữ:** một bản chữ điểm 100 nhưng không phủ vùng, chồng chủ sở hữu hoặc không có lưới bảng hợp lệ không được dùng để ghi đè vùng dữ liệu. Bản đọc điểm tuyệt đối bị loại khỏi lựa chọn thẻ khi có cờ `perfect_structural_block`; người dùng vẫn có thể cần xác nhận phần cấu trúc/ảnh/ô bảng chưa hợp lệ. Không tắt `blocking` để ép READY. Đây là lựa chọn bảo toàn nguồn, không phải yêu cầu người dùng chọn lại một nguồn 100 hợp lệ.

## 3. Đối chiếu các đề mục trong hai báo cáo

Ký hiệu: **Mới** = thay đổi trong bản này; **Kế thừa** = đã có trong ZIP gốc và được giữ; **Một phần** = chưa đầy đủ theo đề xuất; **Chưa nghiệm thu** = thiếu điều kiện chạy thực tế.

| Đề mục PDF / nhóm MD | Trạng thái và bằng chứng mã nguồn |
|---|---|
| II.4–7 Vòng đời, chunk, checkpoint, ingestion | **Mới**: `source_layout`, `sentence_chunker`, `source_integrity`, `ingestion_state`, `assembly_window`. **Kế thừa**: native/OCR2DOCX, V5, staging, active READY, writer IPC, sliding window, incremental vector reuse (`incremental_vectors.py`, `vector_store.py`). Cần đo CER/WER và false auto-accept trên tài liệu thật. |
| III.8–9 HTTP, routing, phạm vi | **Kế thừa** `QueryPlan`, route CLI/HTTP. **Mới**: required fields, nhận diện nhu cầu trường thời gian, người, địa điểm, số liệu, kiểm tra coverage vế đơn, dùng câu đã rewrite trong retrieval. **Một phần**: phân tích thực thể/multi-hop chưa phải semantic parser tổng quát. |
| III.10–11 ACL, snapshot, lịch sử, luật | **Kế thừa** `CorpusSnapshot`, `Kho.scope/chunks`, `session_context`, kiểm ACL lại, luật mặc định `LUAT_TRA_LOI.txt`, TLS/auth LAN. **Mới**: đồng bộ câu rewrite với plan. **Một phần**: chưa chứng minh mọi tình huống cạnh tranh ACL và multi-tenant. |
| IV.12–15 BM25, embedding, HNSW, RRF | **Kế thừa** weighted FTS, exact/phrase, RRF, registry FAISS, embedding fingerprint và broker ưu tiên query. **Mới**: normalize vector Ollama, lazy load tokenizer/backend. **Một phần**: chưa đánh giá tokenizer tiếng Việt, weighted RRF, recall hoặc fan-out thực. |
| V.16–19 Reranking, expansion, summary, prompt | **Mới**: rerank với heading, section, cell labels, block labels; renderer truyền vai trò và provenance, lấy mục đích cuối trang, tính lại ngân sách trên prompt render (`pack_prompt`). **Kế thừa**: section/parent expansion, L6 representative source IDs, structured evidence. **Một phần**: summary vẫn là chọn nguồn đại diện, không phải hierarchical synthesis đầy đủ; mục đích qua nhiều trang và coverage ledger cần hoàn thiện; tokenizer GGUF/ảnh thật chưa đối chiếu. |
| VI.20–23 Direct facts, runtime, budget, generation | **Mới** `administrative_facts` lấy trường có kiểu từ duy nhất tài liệu được cấp quyền, từ chối khi nhiều block cạnh tranh; không tự xóa địa chỉ nghi OCR lỗi. **Kế thừa** typed table/effective facts, resident generator, adaptive output budget, JSON claim protocol. **Một phần**: chưa có bộ typed fact cho mọi loại pháp lý, phép tính hoặc quan hệ. |
| VII.24–27 Claim verification, coverage, citations | **Kế thừa** JSON claim, exact statement check, NLI local tùy chọn, image quote validation và citation theo claim. **Mới**: kiểm version và offset nếu claim cung cấp, giữ dấu âm/thập phân, coverage bổ sung, nguồn hành chính có ID riêng. **Một phần**: extractive gate bảo thủ; chưa nghiệm thu paraphrase/entailment tiếng Việt hoặc mọi điều kiện/ngoại lệ. |
| VIII.28–30 Cache, registry, status | **Kế thừa** L1–L6, registry hiệu lực, trạng thái NEEDS_REVIEW/PAUSING, latest/active. **Mới**: cache key namespace mới để không phát lại L1/L5 cũ; không tái sử dụng cache persistent trong search khi external llama host chưa có identity đáng tin; pipeline signature chứa auto-review/retry. **Một phần**: purge đầy đủ history/cache/vector sau delete, ACL epoch và lifecycle retention cần triển khai tiếp; không coi đổi namespace là xóa bảo mật. |
| IX.31–34 Runtime, resource scheduler, LAN, Dev Mode | **Kế thừa** resident LLM/FAISS, query priority, bounded embedding microbatch, HTTPS read-only LAN, telemetry và verified preview. **Một phần**: chưa có global resource scheduler duy nhất cho mọi model, chưa đo RAM/VRAM/KV, TTFT/TTFV và cold/warm P95 trên phần cứng đích. |
| X.35–36 Pipeline mục tiêu | **Mới**: OCR block → administrative metadata → retrieval/rerank → typed direct fact/structured evidence → claim gate. **Kế thừa**: snapshot, scope, verified citation. **Một phần**: chưa thành semantic fact engine tổng quát, không tự chọn tài liệu có hiệu lực khi metadata không đủ. |
| XI.37–38 Benchmark | **Mới**: 10 test tập trung layout, score, OCR crop, scope, span, provenance. **Kế thừa**: `tests/rag_regression/questions.tsv` 100 câu hỏi và các script benchmark. **Chưa nghiệm thu**: bộ gold PDF/model không nằm trong ZIP, không có kết quả retrieval/answer/hardware thật mới. |
| XII.39–42 P0–P4 | Bản này xử lý các khoảng trống mã nguồn đã nêu; **không** tuyên bố hoàn tất toàn bộ P0–P4 hoặc nghiệm thu production. Các mục còn lại được liệt kê dưới đây. |

## 4. Kiểm thử thực sự thực hiện

- `python -m compileall -q .`: thành công.
- 10 test mới chạy thành công (gồm crop OCR bằng Tesseract thật trên PDF fixture tiếng Anh; các vùng hành chính tiếng Việt là fixture tọa độ mô phỏng theo ảnh đã cung cấp, không phải OCR toàn bộ ảnh người dùng).
- Chạy hồi quy được chọn: **83 passed, 6 deselected**, 7.10 s trong môi trường này. Xem `UPGRADE_TESTS.txt` để biết lệnh và stdout. Thời gian là thời gian pytest, không phải benchmark chatbot.
- Toàn bộ bộ test không chạy trọn vẹn: collect-only có 199 ca thu thập được trước khi bổ sung ca nối ba trang, và 8 module test legacy lỗi import `web.server` hoặc `settings` (không có trong ZIP gốc). Một ca `test_claim_quality` thử chạy lỗi vì thiếu PDF mẫu; các ca yêu cầu sample/model được loại khỏi lượt hồi quy được chọn. Không xóa các test legacy. Hai kỳ vọng cũ được cập nhật: auto-review phải ảnh hưởng signature và không tự xóa chữ/số nhà nghi lỗi OCR.
- Không có FAISS/Ollama cài sẵn trong sandbox và không có trọng số NLI/embedding/GGUF, 9 PDF mẫu, môi trường Windows/WebView2 và GPU đích. Không có benchmark E2E mới, không tuyên bố recall/P95, tỷ lệ giảm thẻ hoặc tỷ lệ hallucination thực tế. `tests/rag_regression/RESULTS.md` là kết quả cũ có sẵn, không phải kết quả của lần này.

## 5. Các việc chưa hoàn tất / điều kiện nghiệm thu

1. P0: thử NLI tiếng Việt thật và tập hard negatives rộng hơn, đo precision/recall claim và false accept; audit các trường hợp ACL/temporal thay đổi đồng thời.
2. P1: hierarchical summary toàn mục có ledger, section qua nhiều trang, router semantic nhiều vế, conflict resolution và typed facts tổng quát. Kiểm tra layout ảnh thực (chữ viết tay, con dấu, bố cục không chuẩn, bảng nhiều tầng) bằng ground truth.
3. P2: global admission toàn runtime; purge/retention cache/history/vector trên delete/reset, fingerprint external backend và đối chiếu actual tokenizer/vision budget. Thử ONNX/INT8 trên encoder đích sau khi kiểm chất lượng retrieval.
4. P3: browser/WebView2, LAN concurrent, cancellation, TLS, phân quyền và UI evidence drawer trên môi trường triển khai thật.
5. P4: chạy lại 100–200 câu gold có PDF gốc và model thực, benchmark lạnh/ấm, concurrency 1/2/4/8; thiết lập ngưỡng nghiệm thu trên baseline. Chưa có đủ dữ liệu để báo mức giảm số thẻ hoặc mức tăng tốc.

## 6. Tổ chức mã nguồn

Giữ API hiện hữu, nhóm logic bố cục/đọc lại/lựa chọn trong `Luong1_Nap_Tai_Lieu/source_layout/`; nhóm Luồng 2 trong `Luong2_Truy_Van/`. Không di chuyển tùy tiện module gốc làm hỏng import. Các logic mới có chú thích ngắn Anh–Việt, giữ lại các comment cũ (không dịch toàn bộ comment legacy). Kiểm tra toàn bộ file mã nguồn Python/JS/CSS/HTML/CJS: không file nào vượt 500 dòng. File dài nhất là `Luong2_Truy_Van/hoi.py` (494 dòng). Không đóng gói cache thực thi, trọng số model, font, PDF nghiệp vụ hoặc database mới.
