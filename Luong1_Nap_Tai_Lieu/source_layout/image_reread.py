"""Last machine step for a scanned region: a local model that looks at the picture reads the same line once more.
Bước máy cuối cho vùng quét: model cục bộ biết nhìn ảnh đọc lại đúng dòng đó thêm một lần.

It runs only after the targeted OCR re-read left the region unsettled, never on a good text layer. Its reading is
added beside the others and settles a card only when an independent OCR reading says the same and nothing critical is
in it; otherwise the person decides with the image, every reading and the reason on the card.
Chỉ chạy khi đọc lại bằng OCR chưa giải quyết được, không bao giờ chạy trên lớp chữ tốt. Bản đọc được thêm cạnh các bản
khác và chỉ khép thẻ khi có bản OCR độc lập đọc giống và không chứa nội dung quan trọng; còn lại người dùng quyết định
với ảnh, mọi bản đọc và lý do trên thẻ.
"""
import json
from pathlib import Path
import tempfile
from time import monotonic

from storage.source_records import compact, valid_box

from .line_render import page_angle, render_strip
from .page_marks import clean_crop
from .reading_quality import content_loss, garbled, has_critical, undecided

ENGINE = 'image-model'
STAGE = 'Image re-reading'


def sees_images(folder):
    """True when local weights really take pictures: a vision part, an image processor and weights on disk.
    Đúng khi trọng số cục bộ thật sự nhận ảnh: có phần thị giác, bộ xử lý ảnh và tệp trọng số."""
    folder = Path(folder)
    try:
        config = json.loads((folder/'config.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return False
    return bool(config.get('vision_config')) and (folder/'preprocessor_config.json').is_file() and any(folder.glob('*.safetensors'))


def reader_for(vision):
    """The image reader to use, or None: a text-only model must never guess at a picture.
    Bộ đọc ảnh sẽ dùng, hoặc None: model chỉ biết chữ không bao giờ được đoán nội dung ảnh."""
    choice = vision.selection.get('weak', 'auto')
    if choice == 'off' or str(vision.config.get('processing_profile', 'balanced')).lower() == 'fast' and choice == 'auto':
        return None
    if choice not in ('auto', 'local', 'vl', 'paddle_vl'):
        return lambda path: vision.read_choice(choice, path, 'text')
    recognizer = vision.config.get('vl_rec')
    if 'paddle_vl' in vision.config.get('runners', {}) or (recognizer and sees_images(vision.models/recognizer)):
        return lambda path: vision.external('paddle_vl', path)
    return None


def _settle(review, text):
    """Reason the card stays open, or None when an independent OCR reading backs harmless text.
    Lý do thẻ còn mở, hoặc None khi có bản OCR độc lập ủng hộ phần chữ không quan trọng."""
    others = [r for r in review['readings'] if r.get('engine') != ENGINE and (r.get('text') or '').strip()]
    if garbled(text):
        return 'IMAGE_READING_UNREADABLE'
    if has_critical(text) or any(has_critical(r['text']) for r in others):
        return 'CRITICAL_NEEDS_PERSON'
    if not any(r['engine'].startswith('retry:region:') and compact(r['text']) == compact(text) for r in others):
        return 'NO_INDEPENDENT_SUPPORT'
    if any(content_loss(r['text'], text) for r in others):
        return 'CONTENT_LOSS'
    return None


def reread_images(vision, page, folder, page_no, regions, reviews):
    """Read the worst unsettled regions of one scanned page; returns how many times the model was called.
    Đọc các vùng còn treo tệ nhất của một trang quét; trả số lần gọi model."""
    from ingestion_services.flow_metrics import report
    options = vision.config.get('image_reread', {})
    if not options.get('enabled', True):
        return 0
    grids = {r.get('owner_id') for r in regions if r.get('kind') == 'table'}
    targets = [r for r in reviews if undecided(r) and r.get('owner_id') not in grids and not r.get('overlapping_owners')
               and valid_box(r.get('box')) and not r.get('retry_consensus')]
    if not targets:
        return 0
    read = reader_for(vision)
    if read is None:
        for review in targets:
            review['image_status'] = 'NO_IMAGE_MODEL'
        report(STAGE, {'page': page_no, 'called': 0, 'waiting': len(targets), 'reason': 'NO_IMAGE_MODEL'})
        return 0
    # Unreadable regions gain most from another kind of reader. / Vùng OCR không đọc được cần loại bộ đọc khác nhất.
    targets.sort(key=lambda r: (r.get('retry_status') != 'NO_READING',
                                not any(garbled(v.get('text')) for v in r.get('readings', []))))
    limit = max(0, min(32, int(options.get('max_regions', 2))))
    budget = max(1., min(600., float(options.get('page_seconds', 12))))
    angle, called, settled, longest = page_angle(page), 0, 0, 0.
    started = monotonic()
    deadline = started+budget
    for review in targets:
        # A running call cannot be interrupted, so one that would not fit is not begun; the first always runs.
        # Không ngắt được lần gọi đang chạy, nên lần nào không kịp thì không bắt đầu; lần đầu luôn được chạy.
        if called >= limit or called and monotonic()+longest > deadline:
            review['image_status'] = 'BUDGET_LIMIT'
            continue
        called += 1
        begun = monotonic()
        found = vision.optional_read(STAGE, _read, read, page, folder, page_no, review['box'], angle)
        longest = max(longest, monotonic()-begun)
        if found is None:
            review['image_status'] = 'MODEL_FAILED'
            deadline = 0.    # The same model would fail again. / Cùng model đó sẽ lại lỗi.
            continue
        text = ' '.join(r['text'].strip() for r in found if r.get('text', '').strip())
        if not text:
            review['image_status'] = 'NO_READING'
            continue
        review['readings'].append(dict(text=text, engine=ENGINE, box=list(review['box']), score=min(r['score'] for r in found)))
        review['image_status'] = _settle(review, text) or 'SUPPORTED'
        if review['image_status'] == 'SUPPORTED' and not review.get('standalone') and not review.get('unresolved_words'):
            review['image_consensus'] = text
            settled += 1
    spent = monotonic()-started
    # The overrun is reported, never hidden: the first call may outlast the whole budget. / Phần vượt được báo ra, không giấu: riêng lần đầu có thể lâu hơn cả ngân sách.
    report(STAGE, {'page': page_no, 'called': called, 'supported': settled, 'waiting': len(targets)-called,
                   'seconds': round(spent, 1), 'budget_seconds': budget, 'over_budget_seconds': round(max(0., spent-budget), 1)})
    return called


def _read(read, page, folder, page_no, bounds, angle):
    """Same 300 dpi upright, mark-free crop the OCR re-read used. / Cùng ảnh cắt 300 dpi đã nắn thẳng, bỏ dấu như lượt OCR đọc lại."""
    import pymupdf
    size = (page.rect.width, page.rect.height)*2
    strip = render_strip(page, pymupdf.Rect([v*s for v, s in zip(bounds, size)]) & page.rect, 300/72, angle, False,
                         lambda image, box: clean_crop(image, box, Path(folder), page_no))
    with tempfile.TemporaryDirectory(dir=folder) as scratch:
        path = Path(scratch)/f'{page_no}.png'
        strip.image.save(path)
        return read(path) or []
