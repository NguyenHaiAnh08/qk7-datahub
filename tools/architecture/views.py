"""Architecture overview and navigation / Kiến trúc tổng quan và điều hướng."""
from .inventory import source
from .hierarchy import module_trees
from .workflows import diagrams


def candidates(data, output):
    """Keep runtime ownership explicit / Giữ rõ nơi thực thi và nơi lưu dữ liệu."""
    specs = {**module_trees(data, output), **diagrams(data, output)}
    rows = [
        ('web', 'frontend', 'Browser / WebView2', 'Giao diện', [('web/index.html', None), ('web/ui.js', None)]),
        ('http', 'security', 'Ứng dụng và HTTP', 'API + ACL', [('app_server/app_http.py', 'Handler'), ('app_server/app_access.py', 'create_server')]),
        ('worker', 'messagebus', 'Điều phối worker', 'subprocess + @flow', [('app_server/app_state.py', 'run'), ('ingestion_services/flow_worker.py', 'main')]),
        ('ingest', 'backend', 'Nạp tài liệu', 'Trang → câu → vector', [('Luong1_Nap_Tai_Lieu/pipeline.py', 'run_version')]),
        ('query', 'backend', 'Hỏi đáp có kiểm chứng', 'FTS / HNSW / nguồn', [('Luong2_Truy_Van/hoi.py', 'execute')]),
        ('models', 'backend', 'Dịch vụ model', 'IPC / llama.cpp / Ollama', [('model_services/model_runtime.py', 'start'), ('model_services/llama_runtime.py', 'stream'), ('model_services/ollama_local.py', None)]),
        ('corpus', 'database', 'Kho tài liệu cục bộ', 'SQLite + FAISS + tệp', [('Luong1_Nap_Tai_Lieu/index.py', 'publish'), ('Luong2_Truy_Van/hoi.py', 'execute'), ('app_server/feedback_store.py', None)]),
        ('delivery', 'external', 'Đóng gói và cài đặt', 'PyInstaller / Inno Setup', [('packaging/pyinstaller/application.py', 'main'), ('packaging/installer/build.py', 'main')]),
        ('tests', 'external', 'Bộ kiểm thử', 'Unit / browser / regression', [('tests/test_web_flow.py', None)]),
    ]
    groups = {'http': 'shell', 'worker': 'runtime', 'corpus': 'storage'}
    nodes = [dict(id=ident, type=kind, label=label, sublabel=sub,
                  sources=[source(data, *ref) for ref in refs],
                  href=f'module-{groups.get(ident, ident)}.html?from=architecture.html')
             for ident, kind, label, sub, refs in rows]
    # Measured repair: separate dispatch from model edges / Sửa giao tuyến giữa điều phối và model.
    positions = {'web': (430, 40), 'http': (430, 220), 'worker': (430, 400),
                 'ingest': (80, 400), 'query': (780, 400), 'models': (430, 570),
                 'corpus': (430, 740), 'delivery': (780, 220), 'tests': (80, 220)}
    for node in nodes:
        node['pos'] = list(positions[node['id']])
        node['size'] = [128 if node['id'] == 'ingest' else 176 if node['id'] == 'delivery' else 192, 72]
    edges = [('web', 'http', 'HTTP + polling'), ('http', 'worker', 'tạo tác vụ'),
             ('worker', 'ingest', 'index'), ('worker', 'query', 'query'),
             ('ingest', 'models', 'OCR / embedding'), ('query', 'models', 'vector / sinh câu'),
             ('ingest', 'corpus', 'checkpoint / READY'), ('query', 'corpus', 'đọc / lưu phiên'),
             ('delivery', 'http', 'khởi chạy app'), ('tests', 'http', 'kiểm thử API')]
    specs['architecture'] = dict(schema_version=1, diagram_type='architecture',
        meta=dict(title='Local PDF RAG · Kiến trúc chương trình', output=f'{output}/architecture.html',
                  locale='en', quality_profile='showcase', repository=data['repository'], parentHref='index.html'),
        layout=dict(mode='auto'), components=nodes,
        connections=[dict(id=f'c{i}', **{'from': a, 'to': b}, label=label) for i, (a,b,label) in enumerate(edges)],
        cards=[dict(dot='cyan', title='Mở sơ đồ con từ node chính', items=[
            'Bấm một lần vào node chính để mở sơ đồ con: file/module → class/function → hàm lồng và callback.',
            'Tầng OCR và rà soát ngôn ngữ nằm trong sơ đồ con Nạp tài liệu; không có trang mã nguồn hay inventory trong phần xem.',
            'Model listener và DB writer chạy trong ứng dụng; extraction dùng pool tiến trình; flow_worker là subprocess. llama.cpp và Ollama có thể chạy local hoặc external theo cấu hình.',
        ]), dict(dot='amber', title='Phạm vi và giới hạn', items=[
            'Chỉ mã first-party trong Git commit được chốt; loại mini_bench và OCR2docx. Luong1_Nap_Tai_Lieu/ocr2docx_adapter.py và document_core thuộc chương trình vẫn được giữ.',
            'FAISS HNSW là chỉ mục truy xuất thực tế; chromadb có trong requirements nhưng không được biểu diễn thành service đang chạy.',
            'Mũi tên là tương tác logic giữa nhóm module; không hàm ý mỗi nhóm là một tiến trình riêng.',
        ])])
    # Overview branches lead to separately checked detail flows / Nhánh tổng quan mở luồng chi tiết đã kiểm.
    steps = [('Yêu cầu người dùng', 'web/ui.js', None, 'Chọn nạp tài liệu hoặc hỏi đáp; UI dùng API và polling.'),
             ('Xác thực và điều phối', 'app_server/app_http.py', 'Handler.do_POST', 'Kiểm Origin, X-RAG, quyền và dữ liệu; tạo tác vụ phù hợp.'),
             ('Worker và sự kiện', 'app_server/app_state.py', 'run', 'Subprocess flow_worker theo chế độ index/query; parent nhận @flow và cập nhật job.'),
             ('Kết quả đã kiểm', 'app_server/app_state.py', 'record', 'Nạp dùng trạng thái DB thực tế; hỏi đáp hiển thị lời đã kiểm nguồn, lịch sử và nguồn trích.')]
    from .workflows import workflow
    specs['workflow'] = workflow(data, 'workflow', 'Local PDF RAG · Workflow tổng', steps, output,
                                 parent='index.html', branches=[(2, 'Nạp hoặc hỏi đáp', 'Mở workflow nạp hoặc workflow hỏi đáp trong các liên kết chi tiết.')])
    specs['workflow']['nodes'][2]['href'] = 'workflow-routing.html?from=workflow.html'
    specs['workflow']['nodes'][-1]['href'] = 'workflow-routing.html?from=workflow.html'
    specs['workflow-routing'] = routing(data, output)
    return specs


def routing(data, output):
    """Make each workflow choice a one-click child / Mỗi lựa chọn mở thẳng một workflow con."""
    return dict(schema_version=2, diagram_type='workflow',
        meta=dict(title='Điều phối · Nạp tài liệu hoặc hỏi đáp', locale='en', output=f'{output}/workflow-routing.html',
                  parentHref='workflow.html', repository=data['repository'], quality_profile='showcase', legend=dict(mode='hidden')),
        lanes=[dict(id='dispatch', label='Điều phối'), dict(id='index', label='Luồng 1'), dict(id='query', label='Luồng 2')],
        nodes=[dict(id='dispatch', lane='dispatch', col=0, type='messagebus', label='flow_worker.main',
                    sublabel='Chọn theo mode', sources=[source(data, 'ingestion_services/flow_worker.py', 'main')],
                    href='module-runtime.html?from=workflow-routing.html'),
               dict(id='index', lane='index', col=1, type='backend', label='Nạp tài liệu',
                    sublabel='Mở workflow nạp', sources=[source(data, 'Luong1_Nap_Tai_Lieu/pipeline.py', 'run_version')],
                    href='workflow-ingest.html?from=workflow-routing.html'),
               dict(id='query', lane='query', col=1, type='backend', label='Hỏi đáp',
                    sublabel='Mở workflow truy vấn', sources=[source(data, 'Luong2_Truy_Van/hoi.py', 'execute')],
                    href='workflow-query.html?from=workflow-routing.html')],
        edges=[dict(id='mode-index', **{'from':'dispatch', 'to':'index'}, label='mode = index'),
               dict(id='mode-query', **{'from':'dispatch', 'to':'query'}, label='mode khác index')])
