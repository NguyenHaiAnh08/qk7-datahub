// backend/src/command-library.js
// ═══════════════════════════════════════════════════════════════════════
// Số liệu Thư viện số cho trang giám sát (GET /api/command/overview), CHỈ ĐỌC.
//
// Phạm vi:
//   - Danh mục sách (cấp 1, dùng chung): toàn trường.
//   - Người đọc: theo đơn vị của người đọc trong phạm vi người xem.
//   - Hàng chờ duyệt, thùng rác: theo đơn vị ban hành trong phạm vi người xem.
//   - Chỉ trả số tổng hợp và tên sách, KHÔNG trả danh sách người đọc.
// ═══════════════════════════════════════════════════════════════════════
'use strict';

const lifecycle = require('./document-lifecycle');
const library = require('./library-routes');

const PUBLIC_LEVEL = 1; // thư viện không phân cấp mật
const FROM_ITEM = 'FROM DOCUMENT d JOIN LIBRARY_ITEM li ON li.file_id = d.file_id';
const ACTIVE = `d.deleted_at IS NULL AND d.security_level_id = ${PUBLIC_LEVEL}`;

/** Trả null khi Thư viện số chưa khởi tạo CSDL. unitFilter: hàm gắn điều kiện đơn vị của command-routes. */
async function getLibraryOverview({ pool, unitFilter, unitIds }) {
  if (!(await library.libraryReady())) return null;
  const [hasReading, hasMedia, hasEngagement] = await Promise.all([
    library.readingReady(), library.mediaReady(), library.engagementReady(),
  ]);

  const totals = (await pool.request().query(`
    SELECT COUNT(*) AS total,
           ISNULL(SUM(CASE WHEN d.created_at >= DATEADD(day,-30,GETDATE()) THEN 1 ELSE 0 END),0) AS new_30d,
           ISNULL(SUM(CAST(d.file_size AS BIGINT)),0) AS total_bytes,
           ${hasMedia ? 'ISNULL(SUM(li.page_count),0)' : 'NULL'} AS total_pages,
           ${hasEngagement ? 'ISNULL(SUM(li.view_count),0)' : 'NULL'} AS total_views
    ${FROM_ITEM} WHERE ${ACTIVE}`)).recordset[0];

  const byCategory = (await pool.request().query(`
    SELECT c.category_id, c.name, COUNT(x.file_id) AS n
    FROM LIBRARY_CATEGORY c
    LEFT JOIN (SELECT li.category_id, d.file_id ${FROM_ITEM} WHERE ${ACTIVE}) x ON x.category_id = c.category_id
    WHERE c.active = 1 OR x.file_id IS NOT NULL
    GROUP BY c.category_id, c.name, c.sort_order ORDER BY COUNT(x.file_id) DESC, c.sort_order`)).recordset;

  const queueReq = pool.request();
  const qf = unitFilter(queueReq, 'd.issuing_unit_id', unitIds, 'lq');
  const queue = (await queueReq.query(`
    SELECT
      (SELECT COUNT(*) ${FROM_ITEM}
        WHERE d.deleted_at IS NOT NULL AND d.deleted_reason = '${lifecycle.PENDING}' ${qf}) AS pending_uploads,
      (SELECT COUNT(*) FROM DOCUMENT_REVISION_PROPOSAL p
         JOIN DOCUMENT d ON d.file_id = p.file_id JOIN LIBRARY_ITEM li ON li.file_id = d.file_id
        WHERE p.status IN ('PENDING', 'PENDING_OWNER') AND d.deleted_at IS NULL ${qf}) AS pending_edits,
      (SELECT COUNT(*) ${FROM_ITEM} WHERE ${lifecycle.trashCondition('d')} ${qf}) AS trashed`)).recordset[0];

  let reading = null;
  let mostRead = [];
  if (hasReading) {
    const readingFrom = (request, prefix) => `
      FROM LIBRARY_READING rd
      JOIN DOCUMENT d ON d.file_id = rd.file_id
      JOIN LIBRARY_ITEM li ON li.file_id = d.file_id
      LEFT JOIN [USER] u ON u.user_id = rd.user_id
      WHERE ${ACTIVE} ${unitFilter(request, 'u.unit_id', unitIds, prefix)}`;
    const sumReq = pool.request();
    reading = (await sumReq.query(`
      SELECT COUNT(DISTINCT CASE WHEN rd.last_read_at >= DATEADD(day,-7,GETDATE()) THEN rd.user_id END) AS readers_7d,
             ISNULL(SUM(CASE WHEN rd.completed = 0 THEN 1 ELSE 0 END),0) AS in_progress,
             ISNULL(SUM(CASE WHEN rd.completed = 1 THEN 1 ELSE 0 END),0) AS completed
      ${readingFrom(sumReq, 'lr')}`)).recordset[0];
    const topReq = pool.request();
    mostRead = (await topReq.query(`
      SELECT TOP 5 d.file_id, d.title, COUNT(*) AS n
      ${readingFrom(topReq, 'lt')}
      GROUP BY d.file_id, d.title ORDER BY COUNT(*) DESC, d.title`)).recordset;
  }

  return {
    ...totals,
    total_bytes: Number(totals.total_bytes) || 0,
    ...queue,
    by_category: byCategory,
    reading,
    most_read: mostRead,
  };
}

module.exports = { getLibraryOverview };
