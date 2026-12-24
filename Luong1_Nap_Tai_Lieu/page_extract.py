"""Collect native, OCR and layout candidates, then resolve physical ownership. / Thu ứng viên native, OCR và bố cục rồi xác định chủ vùng vật lý."""
from collections import defaultdict
from pathlib import Path
import subprocess
import tempfile
import pymupdf

from .source_fusion import candidate, classify_page, clipped_box, fuse_candidates, stable_id, union_box, iom
from .ocr2docx_adapter import recover_page, paint_classification, malformed_text
from .source_layout.blocks import split_wide_lines
from .source_layout.decorations import decorative_text, resolve_ornament_reviews
from .source_layout.review_settle import settle_reviews
from .source_layout import page_marks
from .source_layout.native_screen import screen_hidden_native, screen_broken_visible, trusted_native_wins
from .source_layout.orientation_retry import upright_retry
from .source_layout.native_tables import native_tables
from .source_layout.ink_tails import trim, trim_readings


def native_candidates(page):
    """Retain native line and word coordinates in rotated page space. / Giữ tọa độ dòng/từ native trong hệ tọa độ trang đã xoay."""
    from storage.source_records import box, region, quality
    width, height = page.rect.width, page.rect.height
    def project(rect):
        return clipped_box(box(pymupdf.Rect(rect)*page.rotation_matrix, width, height))
    images = []
    for item in page.get_image_info():
        try:
            images.append(project(item['bbox']))
        except ValueError:
            continue  # An image can be completely outside the visible page. / Ảnh có thể nằm hoàn toàn ngoài vùng trang nhìn thấy.
    words = defaultdict(list)
    for x0, y0, x1, y1, text, block_no, line_no, _ in page.get_text('words'):
        try:
            words[(block_no,line_no)].append(dict(text=text, box=project((x0,y0,x1,y1))))
        except ValueError:
            continue
    lines = []
    flags = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES
    for block in page.get_text('dict', flags=flags)['blocks']:
        for line_no, line in enumerate(block.get('lines', [])):
            spans = line['spans']
            text = ''.join(span['text'] for span in spans)
            if not text.strip():
                continue
            try:
                bounds = project(line['bbox'])
            except ValueError:
                continue
            visible = all(s.get('alpha',255) and s.get('char_flags',16)&48 for s in spans)
            # A visible decorative glyph is known, not an OCR error.
            # Dấu trang trí nhìn thấy rõ không phải lỗi OCR.
            reliable = bool(visible) and (decorative_text(text) or (quality(text) and not malformed_text(text)))
            dominant = max(spans, key=lambda span: len(span['text'].strip()))
            # Keep typographic clues separate from source text. / Tách dấu hiệu kiểu chữ khỏi nguyên văn.
            prefix = ''
            for span in spans:
                if span['text'].strip() and not span['flags'] & 18:
                    break
                prefix += span['text']
            lines.append(region(text, bounds, 'pdf', 1. if reliable else .35,
                                font_size=dominant['size'], font=dominant['font'],
                                bold=bool(dominant['flags'] & 16), italic=bool(dominant['flags'] & 2),
                                emphasized_prefix=prefix.strip(),
                                block_id=block.get('number'), line_id=line_no,
                                word_boxes=words.get((block.get('number'),line_no), []),
                                native_visible=bool(visible), raw_text=text))
    return split_wide_lines(lines,(width,height)), images


def _layout_reader(vision, image):
    """Reuse the existing Docling / Paddle layout selection. / Dùng lại lựa chọn bố cục Docling/Paddle hiện có."""
    choice = vision.selection.get('layout','auto')
    if choice == 'vl-layout':
        return vision.optional_read('PP-DocLayoutV3', vision.read_vl, image, True) or []
    if choice == 'off':
        return []
    if 'docling' in vision.config.get('runners',{}):
        return vision.optional_read('Docling', vision.external, 'docling', image) or []
    return vision.optional_read('Docling', vision.read_layout, image) or []


def _save_words(image, lines):
    """Hand our own words to the layout model beside the image; False when nothing was read. / Trao các từ đã đọc cho model bố cục cạnh ảnh; False khi chưa đọc được gì."""
    import json
    from .layout import words_file
    words = [[w['text'], w['box'], float(w.get('score', r.get('score', 1.)))] for r in lines
             for source in (r.get('cells') or [r]) for w in source.get('word_boxes') or [] if w.get('text', '').strip()]
    if words:
        words_file(image).write_text(json.dumps(words, ensure_ascii=False), encoding='utf-8')
    return bool(words)


def _order_text(vision, choice, layout, image):
    """Reading order text; automatic mode reuses the layout pass. / Chữ theo thứ tự đọc; chế độ tự động dùng lại lượt bố cục."""
    if choice=='off':
        return None
    if choice not in ('auto','local'):
        # A reader the user picked explicitly. / Bộ đọc người dùng chọn rõ.
        ordered = vision.optional_read('Reading order',vision.read_choice,choice,image) or []
        return '\n'.join(r['text'] for r in ordered)
    # Layout readers already return regions in reading order, so no extra model is loaded. / Bộ bố cục đã trả vùng theo thứ tự đọc nên không cần nạp thêm model.
    lines = [r['text'] for r in layout if r.get('text','').strip()]
    return '\n'.join(lines) if lines else None


def _ocr_reader(vision, image, pix):
    choice = vision.selection.get('scan','auto')
    if choice not in ('auto','vie','eng','vie+eng'):
        return vision.optional_read(choice, vision.read_choice, choice, image) or []
    try:
        return vision.tesseract(image,pix.width,pix.height)
    except (OSError, subprocess.SubprocessError):
        return []


def _alternate_ocr(vision, image, pix):
    """Optional contrast pass; not a replacement for OCR2DOCX gap recovery. / Lượt tăng tương phản tùy chọn không thay khôi phục khoảng thiếu OCR2DOCX."""
    from PIL import Image, ImageOps
    if vision.selection.get('scan','auto') not in ('auto','vie','eng','vie+eng'):
        return []
    with tempfile.TemporaryDirectory(dir=image.parent) as tmp:
        path = Path(tmp)/'contrast.png'
        with Image.open(image) as raster:
            ImageOps.autocontrast(ImageOps.grayscale(raster), cutoff=1).save(path)
        try:
            return vision.tesseract(path,pix.width,pix.height)
        except (OSError, subprocess.SubprocessError):
            return []


def append_ink_reviews(selected,reviews,unresolved,page_no):
    """Keep every unresolved ink region reviewable, without creating duplicate text. / Giữ mọi vùng mực chưa rõ để xác minh, không tạo chữ trùng."""
    for word in unresolved:
        hits=[r for r in selected if iom(r['box'],word['box'])>=.65]
        owners={r['owner_id'] for r in hits}
        if len(owners)==1:
            owner=next(iter(owners))
            members=[r for r in selected if r.get('owner_id')==owner]
            existing=next((r for r in reviews if r.get('owner_id')==owner),None)
            if existing is None:
                existing=dict(box=union_box(r['box'] for r in members),owner_id=owner,
                              readings=[dict(text=r['text'],engine=r['engine'],box=r['box'],score=r['score']) for r in members],
                              status='PENDING',code='UNOWNED_INK',blocking=True)
                reviews.append(existing)
            for r in members: r['pending']=True
            existing['box']=union_box([existing['box'],word['box']])
            existing['readings'].append(dict(text='',engine='ocr2docx-gap',box=word['box'],score=word['score']))
            existing.setdefault('unresolved_words',[]).append(word)
        else:
            # Multiple owners cannot be resolved by replacing the whole union with text. / Không giải quyết nhiều chủ vùng bằng cách thay cả vùng hợp bằng một chuỗi chữ.
            owner=stable_id(page_no,'UNOWNED_INK',word['box'])
            if any(r.get('owner_id')==owner for r in reviews): continue
            reviews.append(dict(box=word['box'],owner_id=owner,readings=[dict(text='',engine='ocr2docx-gap',box=word['box'],score=word['score'])],
                                unresolved_words=[word],status='PENDING',code='UNOWNED_INK',blocking=True,
                                standalone=True,overlapping_owners=sorted(owners)))


def validate_ownership(candidates,selected,reviews):
    """Check that every candidate survives as a selected or alternative reading. / Kiểm tra mỗi ứng viên còn được giữ dưới dạng bản chọn hoặc phương án khác."""
    expected={r['candidate_id'] for r in candidates if r['text'].strip()}
    represented=[]
    for r in selected:
        represented.append(r['candidate_id'])
        represented.extend(a['candidate_id'] for a in r.get('alternatives',[]))
    if set(represented)!=expected or len(represented)!=len(set(represented)):
        raise ValueError('EXTRACTION_OWNERSHIP_INVENTORY_MISMATCH')
    pending={r.get('owner_id') for r in reviews if r.get('status')=='PENDING'}
    if any(r.get('pending') and r.get('owner_id') not in pending for r in selected):
        raise ValueError('UNREPORTED_PENDING_SOURCE')


HEADER_BAND = .2


def body_columns(pairs):
    """Separate body columns from administrative header and signature pairs. / Tách cột thân bài khỏi cặp quốc hiệu và khối chữ ký."""
    # Header pairs (issuer | national motto, number | date) are ordered correctly by native blocks. / Cặp tiêu đề (cơ quan | quốc hiệu, số | ngày) đã đúng thứ tự theo khối native.
    rows = sorted({round(min(a['box'][1], b['box'][1]), 2) for a, b in pairs
                   if min(a['box'][1], b['box'][1]) >= HEADER_BAND})
    return len(rows) >= 3 and rows[-1]-rows[0] >= .15


def structured_table(table):
    """Tell data grids from framed text boxes. / Phân biệt lưới dữ liệu với khung chữ trình bày."""
    if table.col_count >= 3:
        return True
    if table.col_count < 2 or table.row_count < 2:
        return False
    try:
        cells = [c for row in table.extract() for c in row]
    except (ValueError, RuntimeError):
        return True
    # Framed paragraphs leave one column empty in most rows. / Đoạn văn đóng khung để trống một cột ở hầu hết các hàng.
    return sum(1 for c in cells if c and c.strip()) >= .75*len(cells)


def prepare_page(vision, page, folder, page_no):
    """CPU/native preparation; no optional AI inference for supported scan modes. / Chuẩn bị CPU/native, không suy luận AI tùy chọn ở chế độ quét được hỗ trợ."""
    from storage.source_records import region
    from ingestion_services.flow_metrics import stage, report
    native, images = native_candidates(page)
    page_type = classify_page(native, images)
    candidates = []
    unresolved = []
    recovery = vision.config.get('ocr2docx',{})
    enhanced = recovery.get('enabled',True)
    valid = [r for r in native if r['score'] >= .55]
    adaptive = vision.config.get('adaptive_layout', True)
    pairs = [(a, b) for a in valid[:300] for b in valid[:300]
             if a['box'][2]+.035 < b['box'][0] and abs(a['box'][1]-b['box'][1]) < .012]
    try:
        tables = page.find_tables().tables
    except (ValueError, RuntimeError):
        tables = []
    needs_ocr = bool(images or len(native)!=len(valid) or not valid)
    columns = bool(pairs)
    table = bool(tables)
    if adaptive and not needs_ocr:
        # A reliable native layer already gives exact text; call layout AI only for real body columns or grids. / Lớp chữ native tin cậy đã cho chữ chính xác; chỉ gọi AI bố cục khi có cột thân bài hoặc lưới bảng thật.
        columns = body_columns(pairs)
        table = any(structured_table(t) for t in tables)
        if (columns, table) != (bool(pairs), bool(tables)):
            report('Adaptive layout', {'page_type': page_type, 'layout_skipped': True,
                                       'column_pairs': len(pairs), 'body_columns': columns,
                                       'native_tables': len(tables), 'structured_tables': table})
    # Ruled PDF tables with exact text need no AI grid. / Bảng PDF có đường kẻ và chữ chính xác không cần AI dựng lưới.
    structured = [t for t in tables if structured_table(t)]
    exact_tables = native_tables(page, structured, native)
    candidates.extend(candidate(r, 'native:table', page_no) for r in exact_tables)
    if structured and len(exact_tables) == len(structured):
        table = False
    # A truly blank electronic page has no physical text to recover. / Trang điện tử thực sự trắng không có chữ vật lý cần khôi phục.
    if not native and not images and not table and not page.get_drawings():
        return {"blank": True}
    scan=[]
    deferred_primary=False
    profile=str(vision.config.get("processing_profile","balanced")).lower()
    if needs_ocr or columns or table:
        width,height = page.rect.width,page.rect.height
        dpi = float(recovery.get('ocr_dpi',240)) if enhanced else 240
        limit = int(recovery.get('max_page_pixels',8_500_000)) if enhanced else 8_500_000
        if not 72<=dpi<=400 or not 100_000<=limit<=20_000_000:
            raise ValueError('INVALID_OCR_RENDER_BUDGET')
        zoom = min(dpi/72, (limit/(width*height))**.5)
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom,zoom),alpha=False)
        image = folder/f'{page_no}.png'
        pix.save(image)
        if enhanced and recovery.get('verify_paint_order',True):
            with stage('PDF paint order verification'):
                page_type, proof = paint_classification(page,native,page_type,pix,zoom)
            report('PDF paint order',{'page_type':page_type,'text_removal_pixels_unchanged':proof})
        # Readers see the page without seal, signature and watermark pixels. / Bộ đọc nhận trang đã bỏ điểm ảnh dấu, chữ ký, watermark.
        with stage('Image layer separation'):
            marks = page_marks.prepare_render(vision.config, image, folder, page_no)
        report('Image layers',{k:len(v) if isinstance(v,list) else v for k,v in marks.items()})
        if needs_ocr:
            scan_choice=vision.selection.get('scan','auto')
            use_core=enhanced and scan_choice in ('auto','vie','eng','vie+eng')
            if use_core:
                # A failure is explicit, not a silent fall back to an incomplete index. / Báo lỗi rõ ràng, không âm thầm chuyển sang chỉ mục thiếu dữ liệu.
                # Upside-down or sideways scans get one upright re-read. / Bản quét lộn ngược/nằm ngang được đọc lại một lần sau khi dựng thẳng.
                scan,unresolved,_ = upright_retry(vision,page,image,folder,page_no,
                                                  recover_page(vision,page,image,folder,page_no),recover_page)
            elif scan_choice in ('auto','vie','eng','vie+eng'):
                scan = _ocr_reader(vision,image,pix)
            else:
                # Explicit neural primary OCR is deferred to the document AI stage. / OCR neural được chỉ định riêng sẽ chạy ở bước AI tài liệu.
                deferred_primary=True
            scan=split_wide_lines(scan,(width,height))
            candidates.extend(candidate(r,'primary',page_no) for r in scan)
            if not use_core and vision.config.get('ocr_contrast_retry',False) and (not scan or any(r['score']<.76 for r in scan)):
                extra = split_wide_lines(_alternate_ocr(vision,image,pix),(width,height))
                candidates.extend(candidate(r,'retry:contrast',page_no) for r in extra)
    elif images:
        # Exact text, but embedded images may hold a seal / Chữ chuẩn nhưng ảnh nhúng có thể chứa dấu.
        page_marks.detect_native(vision.config, page, folder, page_no)
    return dict(native=native, candidates=candidates, unresolved=unresolved, scan=scan,
                page_type=page_type, columns=columns, table=table, needs_ocr=needs_ocr,
                profile=profile,deferred_primary=deferred_primary)


def finish_page(vision, page, folder, page_no, prepared):
    """Resolve optional AI readers and ownership after CPU extraction. / Xử lý bộ đọc AI tùy chọn và chủ vùng sau khi trích CPU."""
    from .special import reading_order
    from ingestion_services.flow_metrics import stage, report
    if prepared.get('blank'):
        return [], []
    native = prepared['native']
    candidates = prepared['candidates']
    unresolved = prepared['unresolved']
    scan = prepared['scan']
    page_type = prepared['page_type']
    columns, table, needs_ocr = (prepared[k] for k in ('columns','table','needs_ocr'))
    profile = prepared['profile']
    layout, order_text = [], None
    if needs_ocr or columns or table:
        image = folder/f'{page_no}.png'
        if needs_ocr:
            if prepared.get('deferred_primary'):
                scan = split_wide_lines(_ocr_reader(vision,image,None),(page.rect.width,page.rect.height))
                candidates.extend(candidate(r,'primary',page_no) for r in scan)
        # Searchable scans can contain raster tables that PyMuPDF cannot detect. / Bản quét có lớp chữ vẫn có thể chứa bảng ảnh PyMuPDF không nhận ra.
        from .source_fusion import _table_valid
        # Only skip automatic layout if the primary table is fully structured. / Chỉ bỏ phân tích bố cục tự động khi bảng chính đã đầy đủ cấu trúc.
        core_tables=[r for r in scan if r.get('kind')=='table']
        table_good=bool(core_tables) and all(_table_valid(r) and not r.get('pending') and r.get('score',0)>=.76 for r in core_tables)
        weak_text=not scan or bool(unresolved) or any(r.get('pending') or r.get('score',1)<.76 for r in scan)
        explicit_layout=vision.selection.get('layout','auto') not in ('auto','off') or vision.selection.get('tables','auto') not in ('auto','off')
        layout_needed=(columns or (table and not table_good) or
                       (needs_ocr and vision.config.get('scan_layout',True) and weak_text and not table_good))
        if explicit_layout or (profile=='deep' and (needs_ocr or columns or table)) or (profile!='fast' and layout_needed):
            shared_words = _save_words(image, [*scan, *native] if needs_ocr else native)
            layout = split_wide_lines(_layout_reader(vision,image),(page.rect.width,page.rect.height))
            # Docling repeats the words it was given, so its plain lines are layout, not a second opinion. / Docling lặp lại các từ được trao, nên dòng chữ thường của nó là bố cục, không phải ý kiến thứ hai.
            candidates.extend(candidate(r,'layout',page_no) for r in layout
                              if not (shared_words and r.get('engine')=='docling') or r.get('kind') in ('table','formula'))
            tables = vision.selection.get('tables','auto')
            if vision.selection.get('layout') in ('vl-layout','off') and tables in ('FAST','ACCURATE'):
                additional = vision.optional_read('TableFormer',vision.read_layout,image) or []
                candidates.extend(candidate(r,'layout:tableformer',page_no) for r in additional if r.get('kind')=='table')
            formula = vision.selection.get('formula','auto')
            targets = [r for r in layout if r.get('kind') in ('table','formula')]
            for i,target in enumerate(targets if profile=='deep' else targets[:1]):
                # Automatic OXR is reserved for formulas in every profile; tables have their own readers. / OXR tự động chỉ dùng cho công thức ở mọi chế độ; bảng đã có bộ đọc riêng.
                if target['kind']=='table' and tables=='auto':
                    continue
                choice = tables if target['kind']=='table' and tables not in ('auto','off','FAST','ACCURATE') else formula
                if choice=='off' or (choice in ('auto','local','FAST','ACCURATE') and not (
                        'oxr' in vision.config.get('runners',{}) or vision.config.get('oxr_port') or (vision.config.get('oxr_local')
                        # OXR is an optional install component. / OXR là thành phần cài đặt tùy chọn.
                        and (vision.models / 'OXR-1.0' / 'model.safetensors').is_file()))):
                    continue
                extra = vision.optional_read('Read table/formula',vision.crop_read,'oxr',page,folder,
                                             page_no,target['box'],choice,target['kind']) or []
                candidates.extend(candidate(r,f'retry:special:{i}',page_no) for r in extra)
        if columns:
            choice = vision.selection.get('order','auto')
            if choice=='auto' and profile!='deep' and not weak_text:
                choice='off'
            order_text = _order_text(vision,choice,layout,image)
    # Drop scanner text layers clearly worse than our OCR (lost accents, garbage). / Bỏ lớp chữ máy quét rõ ràng kém hơn OCR (mất dấu, chữ rác).
    if needs_ocr:
        with stage('Scanner text layer screen'):
            native, dropped = screen_hidden_native(native, candidates)
        if dropped:
            report('Scanner text layer screen', {'dropped': len(dropped),
                                                 'reasons': sorted({d['reason'] for d in dropped})})
    # Digital page whose font lost Vietnamese glyphs: OCR replaces broken lines, exact lines stay native. / Trang số có font mất chữ tiếng Việt: OCR thay dòng hỏng, dòng chính xác giữ native.
    if needs_ocr and page_type == 'DIGITAL':
        native, broken = screen_broken_visible(native, candidates)
        if broken:
            candidates = trusted_native_wins(native, candidates)
            report('Broken font layer', {'dropped': len(broken)})
    # Hidden PDF text is not a perfect visible reading / Lớp chữ ẩn không phải bản đọc nhìn thấy tuyệt đối.
    for item in native:
        if item.get('native_hidden'):
            item.update(raw_score=item['score'],score=min(.35,item['score']))
    if needs_ocr and native:
        # Handwriting past the end of the PDF text is not text. / Nét tay vượt quá cuối lớp chữ PDF không phải chữ.
        for i, item in enumerate(candidates):
            found = None if item.get('kind') == 'table' or item['origin'].startswith('native') else trim(item, native)
            if found:
                text, bounds, tail = found
                base = {k: v for k, v in item.items() if k not in ('candidate_id', 'origin', 'page', 'raw_text')}
                words = [w for w in base.get('word_boxes') or [] if (w['box'][0]+w['box'][2])/2 <= bounds[2]]
                candidates[i] = candidate(dict(base, text=text, box=bounds, word_boxes=words, ink_tail=tail),
                                          item['origin'], page_no)
    # Text inside red seals and stamps is not document content. / Chữ trong dấu đỏ không phải nội dung văn bản.
    seals = page_marks.load(folder, page_no)
    native, candidates = page_marks.outside_seals(native, seals), page_marks.outside_seals(candidates, seals)
    candidates.extend(candidate(r,'native',page_no) for r in native)
    with stage('Source fusion'):
        selected,reviews = fuse_candidates(candidates,page_type)
        append_ink_reviews(selected,reviews,unresolved,page_no)
        validate_ownership(candidates,selected,reviews)
    if needs_ocr and not selected and not reviews:
        # Preserve unread ink before retry / Giữ vùng chưa đọc trước khi thử lại.
        reviews.append(dict(box=[0.,0.,1.,1.],owner_id=stable_id(page_no,'NO_TEXT_READ'),readings=[],
                            status='PENDING',code='NO_TEXT_READ',blocking=True,standalone=True))
    resolve_ornament_reviews(selected,reviews)
    # Margin text, specks and closing blocks need no card or retry. / Chữ lề, vết mực, khối kết thúc không cần thẻ hay đọc lại.
    settle_reviews(selected,reviews)
    # Doubtful numbers and names join the same re-read. / Con số và tên đáng ngờ cũng vào cùng lượt đọc lại.
    from .source_layout.doubtful_fields import close_doubts, open_doubts
    if needs_ocr and vision.config.get('source_retry',{}).get('enabled',True):
        from .source_layout.suspect_text import load_pairs
        dictionary = vision.config.get('word_pairs_path')
        doubtful = open_doubts(selected,reviews,load_pairs(dictionary) if dictionary else None)
    else:
        doubtful = 0
    # Re-read uncertain regions before creating human review cards. / Đọc lại trước khi tạo thẻ.
    from .source_layout.retry import retry_pending
    with stage('Source targeted retry'):
        retry_pending(vision,page,folder,page_no,selected,reviews)
    if doubtful:
        report('Doubtful fields',{'page':page_no,'opened':doubtful,'cleared':close_doubts(selected,reviews)})
    # Only scanned ink that OCR could not settle reaches the image model. / Chỉ vùng quét mà OCR chưa giải quyết được mới tới model đọc ảnh.
    if needs_ocr:
        from .source_layout.image_reread import reread_images
        reread_images(vision,page,folder,page_no,selected,reviews)
    if needs_ocr and native:
        for review in reviews:
            trim_readings(review.get('readings', []), native)
    # Reading order may rearrange selected regions but never add a second text source. / Sắp thứ tự đọc chỉ đổi vị trí vùng đã chọn, không thêm nguồn chữ thứ hai.
    if order_text:
        selected = reading_order(order_text,selected)
    for item in selected:
        item['page_type'] = page_type
        item['columns'] = bool(columns)
        item['page_size'] = [round(page.rect.width),round(page.rect.height)]
    for i,review in enumerate(reviews):
        review.update(page_type=page_type,columns=bool(columns),page_size=[round(page.rect.width),round(page.rect.height)])
        review['image']=vision.crop(page,folder/f'{page_no}-review-{i}.png',review['box']).name
    # Seals, signatures and PDF signatures ride along as non-blocking entries. / Dấu, chữ ký và chữ ký số đi kèm dưới dạng mục không chặn.
    reviews.extend(page_marks.mark_reviews(page_marks.load(folder,page_no),page_marks.digital_signatures(page)))
    report('Source fusion',{'page_type':page_type,'candidates':len(candidates),
                            'selected':len(selected),'conflicts':len(reviews)})
    return selected,reviews


def extract_page(vision, page, folder, page_no):
    """Standalone compatibility path; the application uses the shared CPU pool. / Đường chạy riêng để tương thích; ứng dụng dùng pool CPU chung."""
    return finish_page(vision,page,folder,page_no,prepare_page(vision,page,folder,page_no))
