"""Use OCR2DOCX recovery algorithms without its Word rendering or desktop state. / Dùng thuật toán khôi phục OCR2DOCX, không dùng kết xuất Word hay trạng thái desktop."""
from collections import defaultdict
import math
from pathlib import Path
import shutil

from ingestion_services.ocr_settings import settings_for

from PIL import Image, ImageChops
import pymupdf

from document_core.beautify import straighten
from document_core.layout_base import malformed_text
from document_core.ocr_recognition import recognize, word_rows
from document_core.scan_tables import detect_grid
from document_core.page_classifier import page_evidence, classify_page as classify_paint, hidden_candidates
from .table_layout.ruled_grid import ruled_grids
from .source_fusion import area, clipped_box, compact, intersection, iom, union_box, stable_id


class RasterMapping:
    """Invert the exact PIL rotation and expansion into original page coordinates. / Đảo chính xác phép xoay và mở rộng PIL về tọa độ trang gốc."""
    def __init__(self, source_size, working_size, angle):
        self.source_size, self.working_size = source_size, working_size
        radians = math.radians(angle)
        self.cos, self.sin = math.cos(radians), math.sin(radians)

    def polygon(self, rect):
        sw, sh = self.source_size
        ww, wh = self.working_size
        x0, y0, x1, y1 = rect
        result = []
        for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1)):
            dx, dy = x-ww/2, y-wh/2
            result.append([(self.cos*dx-self.sin*dy+sw/2)/sw,
                           (self.sin*dx+self.cos*dy+sh/2)/sh])
        return result

    def box(self, rect):
        corners = self.polygon(rect)
        return clipped_box([min(p[0] for p in corners), min(p[1] for p in corners),
                            max(p[0] for p in corners), max(p[1] for p in corners)])


def paint_classification(page, native, provisional, pix, zoom):
    """Prove hidden text using a disposable copy; never redact the stored PDF. / Chứng minh chữ ẩn trên bản sao tạm; không xóa chữ trong PDF đã lưu."""
    if not native or provisional not in ('SEARCHABLE_SCAN', 'HYBRID'):
        return provisional, False
    evidence = page_evidence(page)
    if not evidence['has_image'] or not evidence['has_text']:
        return provisional, False
    # Test the entire text layer, including malformed spans skipped by native OCR. / Kiểm tra toàn bộ lớp chữ, kể cả span lỗi bị bộ đọc native bỏ qua.
    before = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    with pymupdf.open() as copy:
        copy.insert_pdf(page.parent, from_page=page.number, to_page=page.number)
        p = copy[0]
        bounds = p.rect * p.derotation_matrix
        p.add_redact_annot(bounds, fill=False, cross_out=False)
        p.apply_redactions(images=0, graphics=0, text=0)
        if p.get_text().strip():
            return 'HYBRID', False
        # Reuse the exact render scale; pixel dimensions alone are rounded. / Dùng đúng tỷ lệ kết xuất; kích thước pixel riêng lẻ đã bị làm tròn.
        after_pix = p.get_pixmap(matrix=pymupdf.Matrix(zoom,zoom), alpha=False)
        after = Image.frombytes('RGB',(after_pix.width,after_pix.height),after_pix.samples)
    if before.size != after.size:
        return 'HYBRID', False
    unchanged = ImageChops.difference(before, after).getbbox() is None
    mode = classify_paint(evidence, before, after)
    if unchanged and provisional == 'SEARCHABLE_SCAN':
        # Invisible OCR text can be drawn either before or after the raster. / Chữ OCR ẩn có thể được vẽ trước hoặc sau ảnh.
        mode = 'SEARCHABLE_SCAN'
    if mode == 'SEARCHABLE_SCAN':
        for item in native:
            item['native_hidden'] = True
    elif evidence['late_image']:
        width, height = page.rect.width,page.rect.height
        boxes = [{'bbox':[v*s for v,s in zip(r['box'],(width,height)*2)]} for r in native]
        for i in hidden_candidates(boxes,evidence,before,after,page.rect):
            native[i]['native_hidden'] = True
    return mode, unchanged


def _word_record(word, initial, mapping):
    """Retain the recognized spelling, retry trace and original physical geometry. / Giữ cách viết đã nhận dạng, dấu vết đọc lại và tọa độ vật lý gốc."""
    if not word.text.strip() and word.tight is None:
        return None
    rect = word.rect if word.text.strip() else word.tight
    try:
        bounds = mapping.box(rect)
    except ValueError:
        return None
    return dict(text=word.text.strip(),box=bounds,polygon=mapping.polygon(rect),
                raster_box=list(rect),score=max(0.,min(1.,word.confidence/100)),
                source=word.source,agreed=word.agreed,accepted=bool(word.paper and word.text.strip()),
                original_readings=initial)


def _line_region(words, key, page_no, *, origin='primary'):
    """Emit one reading per OCR line or cell, not one vector per word. / Tạo một bản đọc cho mỗi dòng hoặc ô OCR, không một vector cho mỗi từ."""
    values = [w for w in words if w['text']]
    if not values:
        return None
    text = ' '.join(w['text'] for w in values)
    pending = any(not w['accepted'] for w in words)
    return dict(text=text,raw_text=text,box=union_box(w['box'] for w in words),
                engine='ocr2docx',score=min(w['score'] for w in values),
                word_boxes=values,unresolved_words=[w for w in words if not w['accepted']],
                pending=pending,block_id='ocr2docx:'+':'.join(map(str,key[:2])),
                line_id=':'.join(map(str,key)),ocr_origin=origin,page=page_no)


def _raster_center(word):
    a,b,c,d = word['raster_box']
    return (a+c)/2,(b+d)/2


def _inside(rect, point):
    a,b,c,d = rect
    return a<=point[0]<c and b<=point[1]<d


def _grid_table(grid, line_records, mapping, page_no):
    """Convert regular or merged header cells to the existing RAG table schema. / Chuyển ô thường hoặc tiêu đề gộp sang schema bảng RAG hiện có."""
    rects = list(grid.cells())
    if not rects:
        return None, set()
    xs = sorted({x for a,_,b,_ in rects for x in (a,b)})
    ys = sorted({y for _,a,_,b in rects for y in (a,b)})
    if len(xs)*len(ys)>10000:
        raise ValueError('OCR_GRID_TOO_LARGE')
    consumed = set()
    cells=[]
    for rect in rects:
        left,top,right,bottom = rect
        words=[]
        # Preserve line order inside each cell; never join adjacent cells. / Giữ thứ tự dòng trong từng ô, không nối các ô cạnh nhau.
        for key, group in line_records.items():
            inside=[w for w in group if _inside(rect,_raster_center(w))]
            if inside:
                words.extend(inside)
                consumed.update(id(w) for w in inside)
        # Group again by baseline using OCR2DOCX's layout helper (not text rewriting). / Gom lại theo đường chân chữ bằng tiện ích bố cục OCR2DOCX, không viết lại chữ.
        from document_core.beautify import group_rows
        geometries=[dict(x=w['raster_box'][0],baseline=w['raster_box'][3],
                         width=w['raster_box'][2]-w['raster_box'][0],
                         size=max(1,w['raster_box'][3]-w['raster_box'][1]),text=w['text'],word=w)
                    for w in words]
        ordered=[b['word'] for row in group_rows(geometries) for b in row.boxes]
        text=' '.join(w['text'] for w in ordered if w['text'])
        cells.append(dict(row=ys.index(top),column=xs.index(left),row_end=ys.index(bottom),
                          column_end=xs.index(right),box=mapping.box(rect),polygon=mapping.polygon(rect),
                          text=text,word_boxes=[w for w in ordered if w['text']],
                          unresolved_words=[w for w in ordered if not w['accepted']]))
    if not any(c['text'] for c in cells):
        return None,set()
    rows=defaultdict(list)
    for c in cells: rows[c['row']].append(c)
    text='\n'.join(' | '.join(c['text'] for c in sorted(row,key=lambda c:c['column'])) for _,row in sorted(rows.items()))
    unresolved=[w for c in cells for w in c['unresolved_words']]
    return dict(text=text,raw_text=text,kind='table',engine='ocr2docx-grid',
                box=mapping.box((xs[0],ys[0],xs[-1],ys[-1])),cells=cells,
                score=min((w['score'] for c in cells for w in c['word_boxes']),default=0.),
                pending=bool(unresolved),unresolved_words=unresolved,page=page_no),consumed


def _pass_evidence(rows, mapping):
    """Convert TSV words from each pass to bounded, source-addressable evidence. / Chuyển từ TSV của mỗi lượt thành bằng chứng có giới hạn và truy được vị trí nguồn."""
    records=[]
    for row, rect in word_rows(rows):
        try:
            records.append(dict(text=row['text'].strip(),box=mapping.box(rect),
                                raster_box=list(rect),score=max(0.,float(row['conf'])/100),
                                source=row.get('source','OCR_PRIMARY')))
        except ValueError:
            continue
    return records


def recover_page(vision, page, image, folder, page_no, rotation=0):
    """Run the original multi-pass, retry, gap and cell recovery on one page. / Chạy lại quy trình OCR nhiều lượt, khôi phục khoảng thiếu và ô trên một trang.

    rotation: clockwise degrees (0/90/180/270) that turn the page upright. / Số độ xoay theo chiều kim đồng hồ để dựng trang thẳng đứng.
    """
    from ingestion_services.flow_metrics import stage, report
    options=settings_for(vision)
    language=vision.selection.get('scan','auto')
    if language not in ('vie','eng','vie+eng'): language='vie'  # Default OCR is Vietnamese. / OCR mặc định là tiếng Việt.
    with Image.open(image) as opened:
        original=opened.convert('RGB')
    # Turn an upside-down or sideways page upright first; PIL rotates counter-clockwise. / Dựng trang lộn ngược hoặc nằm ngang trước; PIL xoay ngược chiều kim đồng hồ.
    upright=original.rotate(-rotation,expand=True) if rotation else original
    # Brighten dim or stained paper and sharpen soft scans; geometry is unchanged. / Làm sáng nền tối, ố và làm nét bản mờ; không đổi hình học.
    from document_core.page_cleanup import clean_page
    upright,cleanup=clean_page(upright,deskew=False)
    if cleanup['flattened'] or cleanup['sharpened']:
        report('Scan cleanup',{'flattened':cleanup['flattened'],'sharpened':cleanup['sharpened']})
    with stage('OCR2DOCX deskew and grid'):
        grid=detect_grid(upright) if options.get('tables',True) else None
        # Do not rotate a detected grid: preserve exact cell boundaries for citation. / Không xoay lưới đã phát hiện; giữ chính xác biên ô để dẫn nguồn.
        raster,angle=straighten(upright,exact_angle=True) if options.get('deskew',True) and grid is None else (upright,0.)
        if grid is None and options.get('tables',True) and angle:
            grid=detect_grid(raster)
        # Faint, broken or few-row rules: one logical grid per table block. / Đường kẻ mờ, đứt hoặc ít hàng: mỗi khối bảng một lưới logic.
        extra=[]
        if grid is None and options.get('tables',True):
            found=ruled_grids(raster)
            grid,extra=(found[0],found[1:]) if found else (None,[])
    # Both rotations turn about the image centre, so they add up into one exact mapping. / Hai phép xoay quanh tâm ảnh cộng lại thành một phép ánh xạ chính xác.
    mapping=RasterMapping(original.size,raster.size,angle-rotation)
    with stage('OCR2DOCX multi-pass and recovery'):
        lines, initial, first_pass, second_pass, metrics=recognize(
            raster,page,Path(folder),language,options,[],grid,return_readings=True)
    records={}
    for key, readings in lines.items():
        before=initial.get(key,[])
        group=[]
        for word in readings:
            # Match retry inputs by physical position, not by mutable list index. / Ghép đầu vào đọc lại theo vị trí vật lý, không theo chỉ số danh sách dễ đổi.
            original_reads=[dict(text=t,raster_box=list(b),confidence=c,source=s)
                            for t,b,c,s in before if tuple(b)==tuple(word.rect) or (word.tight and tuple(b)==tuple(word.tight))]
            rec=_word_record(word,original_reads,mapping)
            if rec is not None: group.append(rec)
        if group: records[key]=group
    # Preserve both pass readings by location; do not add matched words a second time. / Giữ hai lượt đọc theo vị trí, không thêm từ đã khớp lần nữa.
    pass_words=_pass_evidence(first_pass,mapping)+_pass_evidence(second_pass,mapping)
    all_words=[w for group in records.values() for w in group]
    bands=defaultdict(list)
    for w in all_words:
        for band in range(int(w['box'][1]*100),int(w['box'][3]*100)+1): bands[band].append(w)
    ignored=[]
    for reading in pass_words:
        candidates={id(w):w for band in range(int(reading['box'][1]*100),int(reading['box'][3]*100)+1) for w in bands[band]}
        hits=[w for w in candidates.values() if iom(w['box'],reading['box'])>=.5]
        if hits:
            # Store alternatives on the best matching physical word only. / Chỉ lưu phương án khác trên từ vật lý khớp nhất.
            best=max(hits,key=lambda w:intersection(w['box'],reading['box']))
            best.setdefault('pass_readings',[]).append(reading)
        elif reading['score']>=options['minimum_confidence']/100:
            # An uncovered reading may be a missed word, or a false OCR hit. Review it. / Bản đọc chưa được phủ có thể là từ sót hoặc OCR nhầm; cần xác minh.
            recovered=dict(reading,accepted=False,agreed=False,polygon=mapping.polygon(reading['raster_box']),original_readings=[])
            key=('unmatched-pass',len(records))
            records[key]=[recovered]
            for band in range(int(recovered['box'][1]*100),int(recovered['box'][3]*100)+1): bands[band].append(recovered)
        else:
            ignored.append(reading)  # Unmatched weak alternatives remain audit-only. / Phương án yếu chưa khớp chỉ được giữ để kiểm toán.
    table,consumed=_grid_table(grid,records,mapping,page_no) if grid else (None,set())
    regions=[]
    if table: regions.append(table)
    # Other tables on the page take their own cells; only the largest grid cleans rules before OCR. / Bảng khác trên trang lấy ô riêng; chỉ lưới lớn nhất được xóa đường kẻ trước OCR.
    for other in extra:
        more,used=_grid_table(other,{k:[w for w in g if id(w) not in consumed] for k,g in records.items()},mapping,page_no)
        if more:
            regions.append(more); consumed|=used
    unresolved=[]
    for key,group in records.items():
        remaining=[w for w in group if id(w) not in consumed]
        if not remaining: continue
        line=_line_region(remaining,key,page_no)
        if line:
            regions.append(line)
        else:
            unresolved.extend(remaining)
    if regions and ignored:
        regions[0]['unindexed_weak_pass_readings']=ignored
    metrics.update(angle=round(angle,2),grid_cells=len(table['cells']) if table else 0,
                   word_count=len(all_words),weak_pass_audit=len(ignored),unowned_ink=len(unresolved),regions=len(regions))
    report('OCR2DOCX recovery',metrics)
    return regions, unresolved, metrics
