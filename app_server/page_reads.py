"""Per-page read content from the saved store, never from the PDF text. / Nội dung đã đọc theo trang lấy từ kho đã lưu, không đọc lại chữ trong PDF."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3


def stored_pages(db, version, page=None):
    """Saved regions per page: live extraction first, then published reads, then legacy chunks.
    Vùng đã lưu theo trang: ưu tiên bản trích đang xử lý, rồi bản đã công bố, cuối cùng là đoạn của kho cũ."""
    one = '' if page is None else ' AND e.page=?'
    args = (version,) if page is None else (version, page)
    rows = db.execute(f"""SELECT e.page,e.regions,e.reviews,
            EXISTS(SELECT 1 FROM pages p WHERE p.version=e.version AND p.page=e.page)
            FROM extraction_pages e WHERE e.version=?{one} ORDER BY e.page""", args).fetchall()
    pages = [dict(page=p, regions=json.loads(raw), reviews=json.loads(reviews), complete=bool(done))
             for p, raw, reviews, done in rows]
    # Another page of the same version may still sit in extraction_pages: then this page is unread.
    # Trang khác của cùng phiên bản còn trong extraction_pages thì trang này chưa đọc.
    if pages or db.execute('SELECT 1 FROM extraction_pages WHERE version=? LIMIT 1', (version,)).fetchone():
        return pages
    one = one.replace('e.', 'p.')
    for p, raw, reviews in db.execute(f"""SELECT p.page,r.regions,p.reviews FROM pages p
            LEFT JOIN page_reads r ON r.version=p.version AND r.page=p.page
            WHERE p.version=?{one} ORDER BY p.page""", args).fetchall():
        # Stores without page_reads (older builds) keep text only in chunks. / Kho cũ không có page_reads chỉ giữ chữ trong chunks.
        regions = json.loads(raw) if raw is not None else [dict(json.loads(meta), text=text) for text, meta in db.execute(
            'SELECT raw,evidence FROM chunks WHERE version=? AND page=? ORDER BY id', (version, p))]
        pages.append(dict(page=p, regions=regions, reviews=json.loads(reviews), complete=True))
    return pages


def _cell(text):
    """One table cell on one Markdown line. / Một ô bảng nằm trên một dòng Markdown."""
    return ' '.join(str(text or '').split()).replace('|', '\\|')


def table_markdown(region):
    """Rebuild a Markdown table from saved cell positions; spans leave blank cells.
    Dựng lại bảng Markdown từ vị trí ô đã lưu; ô gộp để trống phần bị phủ."""
    cells = [c for c in region.get('cells') or [] if isinstance(c, dict)]
    if not cells:
        return _cell(region.get('text'))
    rows = max(int(c.get('row_end', c.get('row', 0) + 1)) for c in cells)
    cols = max(int(c.get('column_end', c.get('column', 0) + 1)) for c in cells)
    grid = [[''] * cols for _ in range(rows)]
    for c in cells:
        grid[int(c.get('row', 0))][int(c.get('column', 0))] = _cell(c.get('text'))
    lines = ['| ' + ' | '.join(row) + ' |' for row in grid]
    # Markdown needs a header rule; the first saved row plays the header. / Markdown cần dòng kẻ tiêu đề; hàng đầu làm tiêu đề.
    lines.insert(1, '|' + '|'.join([' --- '] * cols) + '|')
    return '\n'.join(lines)


def _plain(region):
    """Characters actually read in a region. / Số ký tự thực sự đọc được của một vùng."""
    if region.get('kind') == 'table' and region.get('cells'):
        return ''.join(str(c.get('text') or '') for c in region['cells'] if isinstance(c, dict))
    return str(region.get('text') or '')


def page_kind(regions):
    """Native text layer, OCR, both, or nothing read. / Lớp chữ gốc, OCR, cả hai, hoặc không có chữ."""
    engines = {str(r.get('engine') or '') for r in regions if _plain(r).strip()}
    if not engines:
        return 'blank'
    ocr = {e for e in engines if e.startswith('ocr')}
    return 'ocr' if ocr == engines else 'mixed' if ocr else 'text'


def page_markdown(regions):
    """Join saved regions in stored reading order; a new block starts a paragraph.
    Nối các vùng theo thứ tự đọc đã lưu; khối mới bắt đầu đoạn mới."""
    parts = []; previous = None
    for region in regions:
        if not _plain(region).strip():
            continue
        table = region.get('kind') == 'table'
        text = table_markdown(region) if table else str(region['text']).strip()
        block = ('table', id(region)) if table else region.get('block_id')
        if parts:
            parts.append('\n' if block == previous and not table else '\n\n')
        parts.append(text)
        previous = block
    return ''.join(parts)


def _open(root):
    return closing(sqlite3.connect((Path(root) / 'index.sqlite3').as_uri() + '?mode=ro', uri=True))


def _version(db, version):
    """Visible version name and original path, internal ACL only. / Tên và đường dẫn gốc của phiên bản có quyền nội bộ."""
    return db.execute("""SELECT name,original FROM versions WHERE id=? AND status<>'DELETED'
                         AND 'noi-bo' IN (SELECT value FROM json_each(acl))""", (version,)).fetchone()


def _page_count(original, stored):
    """The store keeps no page total; take it from the PDF page tree only (no text is read).
    Kho không lưu tổng số trang; lấy từ cây trang của PDF (không đọc chữ)."""
    try:
        from Luong1_Nap_Tai_Lieu.pipeline import open_document
        path = Path(original or '')
        if path.is_file():
            with open_document(path, path.suffix) as doc:
                return max(doc.page_count, stored)
    except Exception:
        # A missing or locked file must not hide what was already read. / Tệp mất hoặc khóa không được che phần đã đọc.
        pass
    return stored


def page_list(root, version):
    """GET /api/reads/<id>/pages. / Danh sách trang đã đọc."""
    with _open(root) as db:
        row = _version(db, version)
        if not row:
            return None
        saved = {p['page']: p['regions'] for p in stored_pages(db, version)}
    count = _page_count(row[1], max(saved, default=0))
    pages = []
    for number in range(1, count + 1):
        regions = saved.get(number)
        pages.append(dict(page=number, kind='unread' if regions is None else page_kind(regions),
                          chars=0 if regions is None else sum(len(_plain(r).strip()) for r in regions)))
    return dict(id=str(version), name=row[0], page_count=count, pages=pages)


def page_content(root, version, page):
    """GET /api/reads/<id>/pages/<n>; None when the version or page does not exist.
    Trả None khi phiên bản hoặc trang không tồn tại."""
    with _open(root) as db:
        row = _version(db, version)
        if not row or page < 1:
            return None
        saved = stored_pages(db, version, page)
        stored = db.execute("""SELECT max(page) FROM (SELECT page FROM extraction_pages WHERE version=?
                               UNION ALL SELECT page FROM pages WHERE version=?)""", (version, version)).fetchone()[0] or 0
    if saved:
        regions = saved[0]['regions']
        return dict(page=page, kind=page_kind(regions), markdown=page_markdown(regions))
    # Valid page not read yet versus a page number past the end. / Trang hợp lệ chưa đọc khác với số trang vượt quá.
    if page <= stored or page <= _page_count(row[1], 0):
        return dict(page=page, kind='unread', markdown='')
    return None
