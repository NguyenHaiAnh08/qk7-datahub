"""Re-chunk READY versions from their stored page reads, without OCR. / Chia đoạn lại các phiên bản READY từ bản đọc trang đã lưu, không OCR lại."""
import json

from .ingestion_state import PIPELINE_REVISION, reindex


def stale_versions(db):
    """Active versions built by an older chunking revision. / Phiên bản đang phục vụ được dựng bằng cách chia đoạn cũ."""
    rows = db.execute("SELECT v.id, v.metadata FROM versions v JOIN active a ON a.version=v.id "
                      "WHERE v.status='READY' ORDER BY v.id").fetchall()
    return [vid for vid, meta in rows if json.loads(meta).get("ingestion_revision") != PIPELINE_REVISION]


def clone_reads(db, version, config, dictionary):
    """New version whose extraction is the source's verified page reads. / Phiên bản mới dùng bản đọc trang đã xác minh của bản nguồn."""
    source = db.execute("SELECT metadata FROM versions WHERE id=? AND status='READY'", (version,)).fetchone()
    if source is None:
        raise ValueError("READY_VERSION_REQUIRED")
    if json.loads(source[0]).get("language_approvals"):
        # Approved V5 edits are tied to old paragraph offsets. / Sửa V5 đã duyệt gắn với offset đoạn cũ.
        raise ValueError("LANGUAGE_APPROVALS_NEED_FULL_REINDEX")
    pages = db.execute("SELECT count(*) FROM pages WHERE version=?", (version,)).fetchone()[0]
    reads = db.execute("SELECT count(*) FROM page_reads WHERE version=?", (version,)).fetchone()[0]
    if not pages or pages != reads:
        raise ValueError("PAGE_READS_INCOMPLETE")
    created = reindex(db, version, config, dictionary)
    with db:
        # Stored regions already carry the user's verified choices. / Vùng đã lưu đã mang lựa chọn người dùng đã xác minh.
        db.execute("INSERT OR IGNORE INTO extraction_pages SELECT ?, r.page, r.regions, p.reviews FROM page_reads r "
                   "JOIN pages p ON p.version=r.version AND p.page=r.page WHERE r.version=?", (created["id"], version))
    return created["id"]
