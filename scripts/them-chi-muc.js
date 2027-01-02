// Thêm chỉ mục còn thiếu và dọn chỉ mục trùng. Chạy lại nhiều lần được: node scripts/them-chi-muc.js
// Không đụng dữ liệu.
'use strict';

require('./khong-dau');
const { getPool, closePool } = require('../backend/src/db');

const THEM = [
  // Chấm đỏ nút chuông: trình duyệt hỏi định kỳ
  ['PIN_DELIVERY', 'IX_PIN_DELIVERY_USER', '(user_id, is_read, expires_at)'],
  // Danh sách và chi tiết bài giảng tra ca dạy theo bài; màn giám sát lọc theo trạng thái
  ['TEACHING_SCHEDULE', 'IX_SCHEDULE_LECTURE', '(lecture_id, status, start_time)'],
  ['TEACHING_SCHEDULE', 'IX_SCHEDULE_STATUS', '(status, start_time)'],
];

// USER_SESSION.token bị tạo ràng buộc duy nhất nhiều lần: giữ đúng một, bỏ phần thừa (ghi phiên nhanh hơn)
const DON_TRUNG = `
  DECLARE @sql NVARCHAR(MAX) = N'';
  WITH uq AS (
    SELECT i.name, ROW_NUMBER() OVER (ORDER BY i.index_id) AS thu_tu
    FROM sys.indexes i
    WHERE i.object_id = OBJECT_ID('USER_SESSION') AND i.is_unique_constraint = 1
      AND (SELECT COUNT(*) FROM sys.index_columns ic
           WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id) = 1
      AND EXISTS (SELECT 1 FROM sys.index_columns ic
                  JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                  WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND c.name = 'token')
  )
  SELECT @sql += N'ALTER TABLE USER_SESSION DROP CONSTRAINT ' + QUOTENAME(name) + N';' FROM uq WHERE thu_tu > 1;
  IF EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('USER_SESSION') AND name = 'IX_SESS_TOKEN')
     AND EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('USER_SESSION') AND is_unique_constraint = 1)
    SET @sql += N'DROP INDEX IX_SESS_TOKEN ON USER_SESSION;';
  EXEC sp_executesql @sql;
  SELECT @sql AS da_chay;
`;

(async () => {
  const pool = await getPool();
  for (const [bang, ten, cot] of THEM) {
    const r = await pool.request().query(`
      IF OBJECT_ID('${bang}') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('${bang}') AND name = '${ten}')
      BEGIN CREATE INDEX ${ten} ON ${bang} ${cot}; SELECT 1 AS tao END
      ELSE SELECT 0 AS tao`);
    console.log(`${r.recordset[0].tao ? 'Đã thêm' : 'Đã có  '} ${ten} trên ${bang}`);
  }
  const r = await pool.request().query(DON_TRUNG);
  console.log(r.recordset[0].da_chay ? `Đã dọn: ${r.recordset[0].da_chay}` : 'Không còn chỉ mục trùng.');
  await closePool();
})().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
