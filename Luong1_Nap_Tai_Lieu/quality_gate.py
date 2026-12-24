"""Early source quality gate; do not spend inference on blocked versions. / Kiểm tra chất lượng nguồn sớm, không suy luận phiên bản bị chặn."""
import json

class NeedsReview(ValueError):
    def __init__(self, count):
        self.count = count
        super().__init__(f'PENDING_SOURCE_REVIEW: {count} regions; inspect reviews and approve a new version')

def pending_count(db, version, skip=None):
    """Blocking cards left, `skip` leaves one page out. / Số thẻ chặn còn lại, `skip` bỏ qua một trang."""
    count = 0
    # Materialize one page at a time; no cursor survives a model call. / Đọc từng trang, không giữ cursor qua lời gọi model.
    from .ingestion_state import extracted_pages
    for page, _, reviews in extracted_pages(db, version):
        if page == skip: continue
        count += sum(r.get('status')=='PENDING' and r.get('blocking',True) for r in reviews)
    return count
