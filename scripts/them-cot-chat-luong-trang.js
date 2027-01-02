// Thêm 2 cột nhãn chất lượng trang vào DOCUMENT_PAGE. Chạy lại nhiều lần được: node scripts/them-cot-chat-luong-trang.js
//   quality      VARCHAR(12)   NULL : clean | needs_review | failed
//   quality_note NVARCHAR(300) NULL : lý do ngắn
// Chỉ thêm cột cho phép NULL, không đổi dữ liệu cũ. Thiếu cột thì hệ thống vẫn chạy (chỉ không có nhãn).
// Trang đã đọc trước đây để NULL; muốn có nhãn thì đọc lại tài liệu.
'use strict';

const { getPool, closePool } = require('../backend/src/db');

const COT = [
  ['quality', 'VARCHAR(12) NULL'],
  ['quality_note', 'NVARCHAR(300) NULL'],
];

(async () => {
  const pool = await getPool();
  for (const [ten, kieu] of COT) {
    const r = await pool.request().query(`
      IF OBJECT_ID(N'dbo.DOCUMENT_PAGE', N'U') IS NULL SELECT 'khong-co-bang' AS kq
      ELSE IF COL_LENGTH(N'dbo.DOCUMENT_PAGE', N'${ten}') IS NOT NULL SELECT 'da-co' AS kq
      ELSE BEGIN EXEC(N'ALTER TABLE dbo.DOCUMENT_PAGE ADD ${ten} ${kieu}'); SELECT 'da-them' AS kq END`);
    console.log(`DOCUMENT_PAGE.${ten}: ${r.recordset[0].kq}`);
  }
  await closePool();
})().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
