"""Say in plain Vietnamese why a card needs a person. / Nói rõ vì sao thẻ cần người duyệt."""

IMAGE = {
    'NO_IMAGE_MODEL': 'chưa có model đọc ảnh phù hợp',
    'BUDGET_LIMIT': 'đã hết lượt đọc ảnh của trang',
    'MODEL_FAILED': 'model đọc ảnh gặp lỗi',
    'NO_READING': 'model đọc ảnh không đọc được chữ',
    'IMAGE_READING_UNREADABLE': 'model đọc ảnh cho chữ không có nghĩa',
    'NO_INDEPENDENT_SUPPORT': 'model đọc ảnh và OCR đọc khác nhau',
    'CONTENT_LOSS': 'bản đọc ảnh thiếu nội dung',
    'CRITICAL_NEEDS_PERSON': 'nội dung có số, tên hoặc từ phủ định',
}
RETRY = {
    'NO_READING': 'đọc lại ở 300 dpi không ra chữ',
    'STILL_DISPUTED': 'đọc lại vẫn khác nhau',
    'UNCHANGED': 'đọc lại cho kết quả như cũ',
    'BUDGET_LIMIT': 'chưa kịp đọc lại trong thời gian cho phép',
    'UNAVAILABLE': 'chưa có bộ OCR để đọc lại',
    'CRITICAL_NEEDS_PERSON': 'nội dung có số, tên hoặc từ phủ định',
}


def card_reason(review):
    """One short sentence built from what the machine tried. / Một câu ngắn dựng từ những gì máy đã thử."""
    parts = []
    if review.get('doubts'):
        parts.append('chưa chắc ở '+', '.join(f"“{d['text']}”" for d in review['doubts'][:4]))
    if any(d.get('why') == 'rare-spelling' for d in review.get('doubts') or ()):
        parts.append('nơi khác thường viết '+', '.join(f"“{w}”" for w in review.get('rivals', [])[:4]))
    for key, names in (('retry_status', RETRY), ('image_status', IMAGE)):
        if names.get(review.get(key)) and names[review[key]] not in parts:
            parts.append(names[review[key]])
    return 'Cần đồng chí xem: '+'; '.join(parts)+'.' if parts else None
