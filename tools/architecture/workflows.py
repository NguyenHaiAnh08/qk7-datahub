"""Reviewed semantic workflows, anchored to real symbols / Luồng đã rà, neo vào hàm thật."""
from .inventory import source


# Each step owns its decisions and references / Mỗi bước giữ điều kiện và dẫn chiếu.
FLOWS = {
    'startup': ('Khởi động và tài nguyên', [
        ('Mở ứng dụng', 'app.py', None, 'Đọc cấu hình; chọn HTTP trong browser hoặc cửa sổ pywebview.'),
        ('Kiểm soát truy cập', 'app_server/app_access.py', 'create_server', 'Local loopback hoặc LAN HTTPS có xác thực và ACL; LAN chỉ đọc nguồn và hỏi đáp.'),
        ('Writer dùng chung', 'storage/database_writer.py', 'start', 'Listener IPC có authkey; tuần tự hóa ghi index.sqlite3 trong luồng phục vụ.'),
        ('Model thường trú', 'model_services/model_runtime.py', 'start', 'Tạo listener, EmbeddingScheduler, CPU semaphore, GPU lock, circuit breaker và ResidentGenerator.'),
        ('Pool trích trang', 'ingestion_services/global_extraction.py', 'start', 'Pool tiến trình spawn dùng chung; admission giới hạn số trang và bộ nhớ.'),
        ('llama-server khi cần', 'model_services/llama_embedding.py', 'ResidentEncoder.endpoint', 'Không khởi động sẵn: server embedding và server trả lời mở ở lần dùng đầu, tự nhả trọng số sau 5 phút rảnh; tối đa 4 luồng mỗi server, --no-repack.'),
        ('Phục hồi công việc', 'app_server/app_state.py', 'schedule', 'Đọc trạng thái DB; READY/NEEDS_REVIEW có cách xử lý riêng. Worker là subprocess flow_worker.py.'),
        ('Phục vụ và đóng', 'app.py', None, 'HTTP/browser hoặc WebView2; khi đóng: dừng worker, executor, CPU pool, model, writer và các llama-server.'),
    ]),
    'ingest': ('Nạp tài liệu đến công bố READY', [
        ('Nhận PDF hoặc ảnh', 'app_server/app_http.py', 'Handler.do_POST', 'Kiểm tra Origin, X-RAG, quyền local, kích thước và phần mở rộng; enqueue ghi QUEUED.'),
        ('Xếp lịch tài liệu', 'app_server/app_state.py', 'schedule', 'Điều phối document slots; run tạo subprocess flow_worker.py index và nhận sự kiện @flow.'),
        ('Khóa và chọn bản', 'Luong1_Nap_Tai_Lieu/__main__.py', 'process', 'Bỏ READY/DELETED/PAUSED; NEEDS_REVIEW chỉ chạy khi gọi đúng mã (chạy tiếp sau xác minh). version_lock và worker_lock bảo vệ xử lý.'),
        ('Đối chiếu checkpoint', 'Luong1_Nap_Tai_Lieu/pipeline.py', 'run_version', 'Kiểm revision embedding, bind_run, checkpoint trang và extraction_pages; chuyển RUNNING có điều kiện.'),
        ('Đọc trang có giới hạn', 'Luong1_Nap_Tai_Lieu/assembly_window.py', 'streaming_pages', 'Producer riêng đọc PDF/DB; hỗ trợ checkpoint và trích trang dùng pool chung hoặc fallback cục bộ. Dev (thử nghiệm, mặc định tắt): qwen3.5:2b (server riêng) soát thẻ còn chờ, chỉ nhận khi trùng một bản đọc có sẵn.'),
        ('Hợp nhất nguồn trang', 'Luong1_Nap_Tai_Lieu/vision.py', 'Vision.extract', 'Chọn native/OCR/layout theo cấu hình; bảng PDF chữ số dựng ô từ PDF. Thứ tự đọc tự động lấy từ bố cục; OXR chỉ cho công thức. Mã QR, dấu mộc, chữ ký tách thành lớp ảnh.'),
        ('Cổng chất lượng sớm', 'Luong1_Nap_Tai_Lieu/pipeline.py', 'run_version', 'strict = block_pending_review AND early_quality_gate. Trang có PENDING blocking bị bỏ qua khi strict, các trang đã xác minh vẫn được lưu.'),
        ('Ghép và rà câu', 'Luong1_Nap_Tai_Lieu/pipeline.py', 'normalize', 'assembled_pages ghép qua trang; apply_language_approvals, annotate và LanguageReview.review; chia câu giữ độ phủ.'),
        ('Embedding và tái dùng', 'Luong1_Nap_Tai_Lieu/pipeline.py', 'Embedder.encode', 'matching_vectors/encode_missing tái dùng vector; encoder GGUF trên llama-server (hoặc checkpoint cục bộ) theo cấu hình; tối đa một batch chờ.'),
        ('Ghi từng trang', 'Luong1_Nap_Tai_Lieu/index.py', 'checkpoint', 'Lưu chunks, FTS, vector, reviews và nguồn; check_pause trước mỗi checkpoint. Có writer IPC thì dùng writer chung, CLI độc lập dùng local guard.'),
        ('Passage và xác minh', 'Luong1_Nap_Tai_Lieu/pipeline.py', 'run_version', 'Nếu strict và còn pending thì NeedsReview. Kiểm approvals, pause; tạo passage khi embedder là Embedder.'),
        ('Công bố nguyên tử', 'Luong1_Nap_Tai_Lieu/index.py', 'publish', 'block_pending kiểm phiếu chờ; verify_index_provenance, đủ trang, FTS, SHA-256 và kích thước vector. Ghi/đọc lại FAISS HNSW và manifest; READY + active trong cùng transaction.'),
    ]),
    'query': ('Hỏi đáp, kiểm chứng và lưu phiên', [
        ('Gửi câu hỏi', 'app_server/app_http.py', 'Handler.do_POST', 'POST /api/chat; kiểm quyền và phiên; tạo job, gọi app_state.run trong reader executor.'),
        ('Lập kế hoạch hỏi', 'Luong2_Truy_Van/query_plan.py', 'QueryPlan.build', 'Phân loại search/count/image/mixed, câu nhiều vế và mốc thời gian; ask_split tách các vế hỏi nối bằng “và”. Image cần ảnh hợp lệ và bỏ qua Kho.'),
        ('Giới hạn nguồn', 'Luong2_Truy_Van/kho.py', 'Kho.scope', 'Chỉ phiên bản READY đang active, đúng ACL, bộ lọc và hiệu lực; lịch sử khóa theo user + session + ACL.'),
        ('Nhánh trả lời sớm', 'Luong2_Truy_Van/hoi.py', 'execute', 'count gọi inventory_answer; tên tài liệu chưa xác định hoặc scope rỗng (trừ mixed) trả thông báo. --open chỉ mở nguồn có quyền.'),
        ('Cache còn hợp lệ?', 'Luong2_Truy_Van/hoi.py', 'execute', 'Search mới bật Cache khi không dùng external llama host. L1/L5 chỉ replay nếu tất cả dòng qua verified_prose; L2 vector, L3 pool, L4 context có kiểm lại nguồn.'),
        ('Tra cứu theo từng vế', 'Luong2_Truy_Van/kho.py', 'Kho.search', 'FTS trước; dữ kiện trực tiếp chỉ khi search, một vế, không overview, không rules và không multi_ask. Dense khi câu phức tạp, nhiều tài liệu hoặc lexical yếu; lỗi embedding tiếp tục FTS.'),
        ('Xếp hạng bằng chứng', 'Luong2_Truy_Van/evidence.py', 'gather', 'Hợp nhất lexical/HNSW, rerank có điều kiện, ghép vùng/đề mục và passage; check_evidence kiểm lại trước khi tạo prompt.'),
        ('Chọn dạng và ngân sách', 'Luong2_Truy_Van/evidence_plan.py', 'plan_evidence', 'Dữ kiện rõ, trích đề mục mục đích hoặc prompt theo loại câu hỏi; câu “ai ký” ưu tiên khối chữ ký và attach_signers gắn bằng chứng cho đúng vế. pack_prompt/adapt_budget giới hạn context và output.'),
        ('Sinh khi cần', 'Luong2_Truy_Van/models_local.py', 'Models.stream', 'Chỉ stream khi có evidence hoặc ảnh, không có facts và không bật extract_section. Model client dùng runtime chung hoặc local/external llama.cpp theo cấu hình.'),
        ('Đối chiếu từng ý', 'Luong2_Truy_Van/kiem.py', 'verify', 'verified_prose dùng verify: quyền, nguồn trích, số liệu, ảnh và hỗ trợ ngữ nghĩa; rebase/split/anchored/cover_points kiểm ý liên quan.'),
        ('Ghép đáp án đã kiểm', 'Luong2_Truy_Van/answer_composer.py', 'compose', 'Chỉ đưa ý qua kiểm tra; facts tính lại trên nguồn publication. Thiếu bằng chứng/lỗi sinh báo rõ, không dùng đoạn không liên quan làm đáp án.'),
        ('Tái kiểm rồi lưu phiên', 'Luong2_Truy_Van/hoi.py', 'execute', 'Trước công bố kiểm corpus.rows_are_current; nguồn đổi thì yêu cầu hỏi lại. Cache L1/L5 chỉ ghi khi đủ và sạch; ghi phien.sqlite3 + remember rồi print đáp án.'),
        ('Hiển thị và mở nguồn', 'web/ui-chat.js', None, 'Browser poll /api/task/<id>, renderAnswer/answerTyper; mở excerpt hoặc preview qua API đúng quyền. Feedback ghi bởi feedback_store.'),
    ]),
    'review': ('Rà soát và phê duyệt nguồn', [
        ('Mở phiếu nguồn', 'app_server/app_documents.py', 'document_reads', 'Đọc page_reads, trang và review; UI cho xem nguồn gốc và vấn đề cần duyệt.'),
        ('Chọn phạm vi rà', 'language_core/review_pipeline.py', 'LanguageReview.review', 'mode off đánh dấu DISABLED; rules chạy luật. Rà đoạn OCR hoặc opt-in/deep; bảo vệ từ được chấp nhận.'),
        ('Chạy luật và model', 'language_core/review_pipeline.py', 'LanguageReview._run', 'Scanner chạy backend local/llama.cpp theo cấu hình; thiếu model ngữ pháp thì giữ đề xuất theo luật và báo degraded.'),
        ('Nhận quyết định duyệt', 'app_server/app_documents.py', 'approve_source', 'Chỉ trạng thái NEEDS_REVIEW/FAILED/READY; kiểm revision phiếu và trang, khóa worker trước khi cập nhật.'),
        ('Áp dụng theo lô', 'Luong1_Nap_Tai_Lieu/batch_approval.py', None, 'Giữ nguồn, quyết định, sửa vùng và gợi ý ngôn ngữ; làm lại phần bị ảnh hưởng, không bỏ cổng chất lượng.'),
        ('Nạp lại có kiểm soát', 'Luong1_Nap_Tai_Lieu/pipeline.py', 'run_version', 'Áp approvals đúng issue_id; nếu approvals không khớp thì lỗi. NEEDS_REVIEW chưa đủ điều kiện vẫn không công bố READY.'),
    ]),
    'build': ('Đóng gói và chạy bản cài', [
        ('Chuẩn bị runtime', 'packaging/installer/build.py', 'main', 'Yêu cầu Python 3.13 trong .venv, VC CRT và ISCC (trừ --prepare-runtime).'),
        ('Tạo executable', 'packaging/pyinstaller/build.py', 'main', 'PyInstaller --onefile --windowed đóng launcher application.py; tạo tệp tạm rồi thay EXE.'),
        ('Gom Python và thư viện', 'packaging/installer/build.py', 'stage_runtime', 'Chép Python runtime, site-packages và DLL cần thiết, loại cache/test/tool đóng gói.'),
        ('Biên dịch bộ cài', 'packaging/installer/TroLyVanThu.iss', None, 'Inno Setup lấy PythonRuntime; --prepare-runtime chỉ chuẩn bị, không chạy ISCC.'),
        ('Launcher chạy app', 'packaging/pyinstaller/application.py', 'main', 'Launcher tìm Python và app.py của bản cài, khởi chạy ứng dụng.'),
    ]),
}


# Default models per step: (step index, [(role, model names)], path, symbol). / Model mặc định theo bước: (chỉ số bước, [(vai trò, tên model)], file, hàm).
MODELS = {
    'startup': [(3, [('Sinh câu trả lời', 'qwen3.5:4b'), ('Xếp hạng lại', 'bge-reranker-v2-m3 · int8')],
                 'model_services/llama_runtime.py', 'automatic_name'),
                (5, [('llama.cpp khi cần', 'qwen3-embedding:0.6b · qwen3.5:4b')], 'model_services/llama_embedding.py', 'ResidentEncoder.endpoint')],
    'ingest': [(5, [('OCR và sửa chữ', 'Tesseract vie · protonx-tc-v1.4'),
                    ('Bố cục, thứ tự, bảng', 'docling-layout-heron · TableFormer fast'),
                    ('Vùng khó, công thức', 'PaddleOCR-VL-1.6 · OXR-1.0 (chỉ công thức)')],
                'Luong1_Nap_Tai_Lieu/vision.py', 'Vision.crop_read'),
               (7, [('Rà chính tả, ngữ pháp', 'protonx-tc-v1.4 · qwen3.5:4b (llama.cpp, dùng chung)')], 'language_core/llm_client.py', 'request_model'),
               (8, [('Embedding', 'qwen3-embedding:0.6b (llama.cpp)')], 'Luong1_Nap_Tai_Lieu/pipeline.py', 'Embedder.encode')],
    'query': [(5, [('Vector câu hỏi', 'qwen3-embedding:0.6b (llama.cpp)')], 'Luong2_Truy_Van/models_local.py', 'Models.vector'),
              (6, [('Xếp hạng lại', 'bge-reranker-v2-m3 · ONNX int8')], 'model_services/model_loaders.py', 'ranker'),
              (8, [('Sinh câu trả lời', 'qwen3.5:4b (llama.cpp)')], 'model_services/llama_runtime.py', 'automatic_name'),
              (9, [('Không model sinh', 'Luật đối chiếu · Tesseract cho ảnh')], 'Luong2_Truy_Van/kiem.py', 'verify')],
    'review': [(2, [('Rà ngôn ngữ', 'protonx-tc-v1.4 · qwen3.5:4b (llama.cpp)')],
                'language_core/review_pipeline.py', 'LanguageReview._run')],
}


def workflow(data, slug, title, steps, output, parent='workflow.html', branches=None, models=None):
    """Compile step lanes with explicit conditional exits / Dựng lane bước và nhánh có điều kiện."""
    lanes, nodes, edges = [], [], []
    for i, (label, path, symbol, explanation) in enumerate(steps):
        lane, ident = f'l{i}', f'n{i}'
        lanes.append(dict(id=lane, label=f'{i + 1:02}'))
        kind = 'security' if any(x in label.lower() for x in ['kiểm', 'cổng', 'quyền', 'đối chiếu']) else 'backend'
        nodes.append(dict(id=ident, lane=lane, col=0, type=kind, label=label,
                          sublabel=Path_name(path), explanation=explanation,
                          href=f"module-{next(f['group'] for f in data['files'] if f['path'] == path)}.html?from={slug}.html",
                          sources=[source(data, path, symbol)]))
        if i:
            edges.append(dict(id=f'e{i}', **{'from': f'n{i-1}', 'to': ident}))
    used = {}
    for owner, entries, path, symbol in models or []:
        # Models used by this step, chained beside it. / Các model bước này dùng, nối cạnh bước.
        previous = f'n{owner}'
        for k, (role, names) in enumerate(entries):
            ident = f'm{owner}_{k}'
            nodes.append(dict(id=ident, lane=f'l{owner}', col=2 + k, type='external', label=role, sublabel=names,
                              explanation=f'Model mặc định: {names}', width=max(200, int(4.2 * len(names)) + 40),
                              sources=[source(data, path, symbol)], href=nodes[owner]['href']))
            edges.append(dict(id=f'model{owner}_{k}', **{'from': previous, 'to': ident}, label='dùng' if not k else 'và'))
            previous = ident
        used[owner] = len(entries)
    for owner, label, detail in branches or []:
        ident = f'b{owner}'
        nodes.append(dict(id=ident, lane=f'l{owner}', col=2 + used.get(owner, 0), type='security', label=label,
                          explanation=detail, sources=nodes[owner]['sources'], href=nodes[owner]['href']))
        edges.append(dict(id=f'branch{owner}', **{'from': f'n{owner}', 'to': ident},
                          label='Có điều kiện', role='branch', variant='security'))
    return dict(schema_version=2, diagram_type='workflow',
                meta=dict(title=title, locale='en', output=f'{output}/{slug}.html',
                          parentHref=parent, repository=data['repository'], quality_profile='showcase',
                          legend=dict(mode='hidden')),
                lanes=lanes, nodes=nodes, edges=edges,
                mainPath=[f'n{i}' for i in range(len(steps))],
                cards=[dict(dot='amber', title='Cách đọc', items=[
                    'Đường dọc là thứ tự logic; nhánh ngang ghi trường hợp rẽ hoặc kết thúc sớm. Mở node để xem điều kiện và dẫn chiếu.',
                    'Bấm node mở sơ đồ con file/module/function, không mở trang mã nguồn. Nhãn Viewer có phần dùng tiếng Anh.',
                ])])


def Path_name(path):
    """Keep code labels concise / Giữ tên mã ngắn gọn."""
    return path.rsplit('/', 1)[-1]


def diagrams(data, output):
    """Return all reviewed workflows / Trả toàn bộ workflow đã rà."""
    branches = {
        'ingest': [(6, 'Chờ xác minh nguồn', 'Chỉ khi strict và có PENDING blocking; tiếp tục lưu phần đã kiểm, cuối lượt chuyển NEEDS_REVIEW.'),
                   (9, 'PAUSED hoặc DELETED', 'check_pause dừng khi trạng thái không còn RUNNING. Chỉ tiếp tục từ checkpoint nếu phiên bản vẫn còn.'),
                   (11, 'Dọn passage khi xóa', 'Khi phiên bản chuyển sang DELETED hoặc bị xóa khỏi bảng versions lúc đặt lại kho, trigger SQLite dọn passage_members và passages của phiên bản đó. Khi nâng cấp kho cũ, initialize_cleanup cũng dọn dữ liệu mồ côi.')],
        'query': [(3, 'Đếm hoặc báo thiếu', 'count, unresolved hoặc scope rỗng trả sớm theo điều kiện trong execute; không gọi sinh câu.'),
                  (4, 'Phát lại đã kiểm', 'Chỉ nếu values không rỗng và all(values) sau verified_prose; bỏ truy xuất và sinh, vẫn kiểm corpus và lưu lịch sử.'),
                  (7, 'Dữ kiện / đề mục', 'facts hoặc extract_section đi qua đối chiếu và publication; bỏ Models.stream.')],
    }
    specs = {f'workflow-{key}': workflow(data, f'workflow-{key}', title, steps, output,
                                       branches=branches.get(key), models=MODELS.get(key))
            for key, (title, steps) in FLOWS.items()}
    # Cleanup follows version deletion, independently of publication / Dọn theo thao tác xóa phiên bản.
    cleanup = next(n for n in specs['workflow-ingest']['nodes'] if n['id'] == 'b11')
    cleanup['sources'] = [source(data, 'Luong1_Nap_Tai_Lieu/passage_builder.py'),
                          source(data, 'app_server/app_documents.py', 'delete_document'),
                          source(data, 'app_server/app_documents.py', 'reset_databases')]
    return specs
