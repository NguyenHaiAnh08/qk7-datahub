"""Re-read upside-down or sideways scans only when the first OCR looks like garbage. / Chỉ đọc lại bản quét lộn ngược hoặc nằm ngang khi OCR lần đầu ra chữ vô nghĩa."""

from language_core.vietnamese_syllables import plausibility

LOW = .5         # Below this share of valid syllables, check orientation / Dưới tỷ lệ âm tiết hợp lệ này thì kiểm tra hướng trang.
GAIN = .15       # A turned page must read clearly better, not a little. / Trang xoay phải đọc tốt hơn rõ rệt, không chỉ nhỉnh hơn.
CONFIDENT = 2.   # Minimum Tesseract OSD orientation confidence / Độ tin cậy hướng tối thiểu của Tesseract OSD.


def reading_score(scan):
    """Plausibility of the OCR text; an empty reading counts as 0. / Độ hợp lý của chữ OCR; không đọc được chữ nào tính là 0."""
    text = '\n'.join(r.get('text', '') for r in scan)
    return plausibility(text) if text.strip() else 0.


def upright_retry(vision, page, image, folder, page_no, result, recover):
    """Return the better of the first reading and an upright re-read. / Trả bản đọc tốt hơn giữa lần đầu và lần đọc lại sau khi dựng trang.

    result is recover_page's (scan, unresolved, metrics); recover is recover_page itself. / result là kết quả recover_page; recover là chính hàm recover_page.
    """
    from document_core.page_cleanup import orientation
    from ingestion_services.flow_metrics import stage, report
    before = reading_score(result[0])
    tesseract, tessdata = vision.config.get('tesseract'), vision.config.get('tessdata')
    if before >= LOW or not tesseract or not tessdata:
        return result
    # Cheap OSD only on suspect pages; normal pages pay nothing. / Chỉ chạy OSD trên trang đáng ngờ; trang bình thường không tốn thêm.
    with stage('Page orientation check'):
        rotation, confidence = orientation(image, tesseract, vision.models / tessdata)
    info = dict(plausibility=round(before, 3), rotation=rotation, confidence=confidence, applied=False)
    if rotation and confidence >= CONFIDENT:
        retried = recover(vision, page, image, folder, page_no, rotation=rotation)
        after = reading_score(retried[0])
        info['plausibility_after'] = round(after, 3)
        # OSD also reports 180° on upright pages, and reversed text can beat a poor reading by chance: demand real words.
        # OSD cũng báo 180° với trang thẳng, và chữ ngược có thể nhỉnh hơn bản đọc kém do ngẫu nhiên: phải ra từ có nghĩa.
        if after >= LOW and after >= before+GAIN:
            result, info['applied'] = retried, True
    report('Page orientation', info)
    return result
