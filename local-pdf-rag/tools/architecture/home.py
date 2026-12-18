"""Offline diagram workspace, without source payloads / Trang chủ sơ đồ offline, không chứa mã ứng dụng."""
from html import escape
from pathlib import Path
import shutil


ICONS = {
    'grid': '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    'flow': '<rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="15" y="15" width="6" height="6" rx="1.5"/><path d="M6 9v9h9M12 6h6v6m-3-3 3 3 3-3"/>',
    'folder': '<path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9H3Z"/>',
    'check': '<path d="m8 12 3 3 5-6"/><rect x="3" y="3" width="18" height="18" rx="5"/>',
    'arrow': '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    'search': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    'theme': '<path d="M20.5 13A8.5 8.5 0 0 1 11 3.5 8.5 8.5 0 1 0 20.5 13Z"/>',
    'layers': '<path d="m12 3 10 5-10 5L2 8Zm-9 10 9 5 9-5M3 18l9 5 9-5"/>',
}
DESCRIPTIONS = {
    'module-shell': 'Điểm vào ứng dụng, HTTP API và kiểm soát truy cập.',
    'module-ingest': 'Từ đọc tài liệu, OCR và rà soát đến công bố chỉ mục.',
    'module-query': 'Lập kế hoạch hỏi, truy xuất và kiểm chứng bằng chứng.',
    'module-document': 'Đọc trang, xử lý ảnh, bố cục và nhận dạng văn bản.',
    'module-language': 'Luật, mô hình và các bước rà soát tiếng Việt.',
    'module-models': 'Dịch vụ model, embedding và bộ sinh câu trả lời.',
    'module-storage': 'SQLite, chỉ mục vector, cache và lịch sử phản hồi.',
    'module-runtime': 'Worker, hàng đợi và điều phối tài nguyên dùng chung.',
    'module-web': 'Các module giao diện cùng function và callback.',
    'module-delivery': 'Đóng gói executable và chuẩn bị bộ cài đặt.',
    'workflow-startup': 'Khởi động dịch vụ và quản lý vòng đời tài nguyên.',
    'workflow-ingest': 'Theo dõi tài liệu từ tiếp nhận đến trạng thái READY.',
    'workflow-query': 'Theo dõi câu hỏi đến đáp án đã kiểm chứng nguồn.',
    'workflow-review': 'Rà soát, phê duyệt và xử lý lại nguồn tài liệu.',
    'workflow-build': 'Các bước chuẩn bị runtime và tạo bản cài.',
    'workflow-routing': 'Phân nhánh tác vụ nạp tài liệu hoặc hỏi đáp.',
}


def icon(name, css=''):
    """Use bundled SVG icons, no remote assets / Icon SVG nội bộ, không tải tài nguyên ngoài."""
    return f'<svg class="icon {css}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{ICONS[name]}</svg>'


def category(slug):
    """Keep filters consistent with diagram ownership / Bộ lọc theo nhóm trách nhiệm của sơ đồ."""
    if slug.startswith('module-tests'):
        return 'tests'
    return 'workflow' if slug.startswith('workflow') else 'modules'


def preview(spec, kind):
    """Show a thumbnail from the actual overview topology / Hình thu nhỏ lấy từ quan hệ thật của sơ đồ tổng."""
    if kind == 'architecture':
        nodes = spec.get('components', [])
        positions = {n['id']: n.get('pos', [i * 170, 0]) for i, n in enumerate(nodes)}
        points = {key: (30 + value[0] / 3, 10 + value[1] / 6) for key, value in positions.items()}
        edges = spec.get('connections', [])
    else:
        ids = spec.get('mainPath', [])
        points = {key: (34 + i * 100, 80) for i, key in enumerate(ids)}
        edges = [dict(from_=a, to=b) for a, b in zip(ids, ids[1:])]
    lines = ''.join(f'<path d="M{points[e.get("from", e.get("from_"))][0]} {points[e.get("from", e.get("from_"))][1]} L{points[e["to"]][0]} {points[e["to"]][1]}"/>'
                    for e in edges if e.get('from', e.get('from_')) in points and e['to'] in points)
    boxes = ''.join(f'<rect x="{x-21}" y="{y-10}" width="42" height="20" rx="5"/><path class="mini-line" d="M{x-11} {y}h22"/>' for x,y in points.values())
    return f'<svg class="preview" viewBox="0 0 400 165" aria-hidden="true"><g class="preview-edges">{lines}</g><g class="preview-nodes">{boxes}</g></svg>'


def featured(slug, title, detail, spec, number):
    """Make the two entry diagrams prominent / Làm nổi bật hai sơ đồ bắt đầu."""
    return f'''<a class="featured featured-{slug}" href="{slug}.html?from=index.html">
<div class="featured-head"><span class="eyebrow">{number} / SƠ ĐỒ TỔNG</span>{icon('arrow')}</div>
{preview(spec, slug)}<div class="featured-copy"><h2>{title}</h2><p>{detail}</p>
<span class="card-action">Mở {slug.capitalize()} {icon('arrow')}</span></div></a>'''


def write_index(data, specs, target, review):
    """Render navigation metadata only, never code or inventory / Chỉ render điều hướng, không mã hay inventory."""
    entries = {k:v for k,v in specs.items() if k not in {'architecture', 'workflow'}}
    counts = {key: sum(category(slug) == key for slug in entries) for key in ('workflow', 'modules', 'tests')}
    labels = {'all': 'Tất cả', 'workflow': 'Workflow', 'modules': 'Module', 'tests': 'Kiểm thử'}
    symbols = sum(len(f['symbols']) for f in data['files'])
    nav = ''.join(f'<a class="nav-item {"active" if key == "all" else ""}" href="{"#main" if key == "all" else "#library"}" data-filter="{key}" {"aria-current=\"page\"" if key == "all" else ""}>{icon(name)}<span>{label}</span><span class="nav-count">{len(specs) if key == "all" else counts[key]}</span></a>'
                  for key,label,name in [('all','Tổng quan','grid'),('workflow','Workflow','flow'),('modules','Module & function','folder'),('tests','Kiểm thử','check')])
    tabs = ''.join(f'<button type="button" class="filter {"active" if key == "all" else ""}" data-filter="{key}" aria-pressed="{str(key == "all").lower()}">{label}<span>{len(entries) if key == "all" else counts[key]}</span></button>' for key,label in labels.items())
    cards = []
    for slug, spec in entries.items():
        kind = category(slug)
        title = spec['meta']['title'].split(' · ')[0]
        detail = DESCRIPTIONS.get(slug, 'Mở nhóm kiểm thử để xem các file và function tương ứng.' if kind == 'tests' else 'Khám phá cấu trúc file, module và function trong nhóm.')
        count = len(spec.get('nodes', spec.get('components', [])))
        cards.append(f'''<a class="diagram-card" href="{slug}.html?from=index.html" data-category="{kind}" data-search="{escape(title + ' ' + detail + ' ' + slug, quote=True)}">
<div class="card-top"><span class="card-icon">{icon('flow' if kind == 'workflow' else 'check' if kind == 'tests' else 'folder')}</span><span class="kind-label">{labels[kind]}</span></div>
<h3>{escape(title)}</h3><p>{escape(detail)}</p><div class="card-bottom"><span>{count} node</span><span>Mở sơ đồ {icon('arrow')}</span></div></a>''')
    revision = escape(data['revision'][:12])
    status = 'Cần rà lại workflow' if review['required'] else 'Workflow đã đối chiếu'
    status_class = 'needs-review' if review['required'] else ''
    primary = ''.join(featured(slug, title, detail, specs[slug], number) for slug,title,detail,number in [
        ('architecture','Cấu trúc hệ thống','Các thành phần chính và cách chúng kết nối.','01'),
        ('workflow','Luồng xử lý','Lần theo từng bước nạp tài liệu và hỏi đáp.','02')]
        if slug in specs)
    html = f'''<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Local PDF RAG · Không gian sơ đồ</title>
<link rel="stylesheet" href="home.css"><script src="home.js" defer></script></head><body>
<a class="skip-link" href="#main">Đến nội dung chính</a>
<aside class="sidebar"><a class="brand" href="index.html"><span class="brand-mark">{icon('layers')}</span><span>Local PDF RAG<small>KHÔNG GIAN SƠ ĐỒ</small></span></a>
<p class="nav-label">KHÁM PHÁ HỆ THỐNG</p><nav aria-label="Điều hướng chính">{nav}</nav>
<div class="sidebar-foot"><span class="offline-dot"></span> Hoạt động offline<p>Snapshot <code>{revision}</code></p></div></aside>
<div class="workspace"><header class="topbar"><span>Tài liệu hệ thống <b>/</b> Tổng quan</span><div class="topbar-actions"><span class="review-status {status_class}"><i></i>{status}</span><button id="theme" class="icon-button" type="button" aria-label="Bật giao diện tối" aria-pressed="false">{icon('theme')}</button></div></header>
<main id="main"><section class="intro"><div><p class="eyebrow">LOCAL PDF RAG / ARCHITECTURE ATLAS</p><h1>Kiến trúc & luồng xử lý</h1><p class="intro-copy">Từ tổng quan hệ thống đến từng module và function.<br>Chọn một sơ đồ để bắt đầu khám phá.</p></div><span class="snapshot-label">COMMIT <code>{revision}</code></span></section>
<section class="stats" aria-label="Phạm vi sơ đồ"><div><strong>{len(specs):,}</strong><span>Sơ đồ tương tác</span></div><div><strong>{len(data['files']):,}</strong><span>File trong chương trình</span></div><div><strong>{symbols:,}</strong><span>Class & function</span></div><div class="stat-scope"><strong>{icon('check')} Mã đã commit</strong><span>Phạm vi được chốt theo snapshot</span></div></section>
<section class="featured-grid" aria-label="Sơ đồ tổng quan">{primary}</section>
<section id="library" class="library"><div class="library-heading"><div><p class="eyebrow">ĐI SÂU VÀO HỆ THỐNG</p><h2>Thư viện sơ đồ</h2></div><label class="search">{icon('search')}<span class="sr-only">Tìm sơ đồ</span><input id="search" type="search" placeholder="Tìm sơ đồ, module hoặc workflow…" autocomplete="off"><kbd>/</kbd></label></div>
<div class="library-toolbar"><div class="filters" role="group" aria-label="Lọc theo nhóm">{tabs}</div><p id="result-count" aria-live="polite">{len(entries)} sơ đồ</p></div>
<div class="diagram-grid">{''.join(cards)}</div><div id="empty" class="empty" hidden>{icon('search')}<h3>Không tìm thấy sơ đồ</h3><p>Thử từ khóa khác hoặc chọn lại nhóm.</p><button type="button" id="reset">Xóa bộ lọc</button></div></section>
<footer class="page-foot"><span>Bấm node chính để mở sơ đồ con. Bung nhánh file để xem function.</span><span>Archify · Local PDF RAG v4</span></footer>
</main></div></body></html>'''
    (target / 'index.html').write_text(html, encoding='utf-8')
    for name in ('home.css', 'home.js'):
        shutil.copyfile(Path(__file__).with_name(name), target / name)
