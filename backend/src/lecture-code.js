// backend/src/lecture-code.js
// Mã bài giảng tự sinh và kiểm tra bài giảng trùng.
//   Mã = <mã đơn vị người đăng>-<chữ đầu mỗi từ trong tiêu đề>-<số thứ tự>
//   Số thứ tự là MỘT dãy chung cho toàn bộ bài giảng, đã cấp thì không dùng lại.
//   "Trùng" = cùng khoa (hoặc cùng phòng/tiểu đoàn/trung tâm) và cùng tên bài hoặc cùng nội dung tệp.
'use strict';
const { sql, getPool } = require('./db');
const { TOP_LEVEL_PARENT_TYPES } = require('./lecture-scope');

const CODE_MAX = 100; // DIGITAL_LECTURE.lecture_code NVARCHAR(100)
const TOP_TYPES_SQL = TOP_LEVEL_PARENT_TYPES.map((t) => `'${t}'`).join(',');

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      const pool = await getPool();
      await pool.request().query(`
        IF OBJECT_ID(N'dbo.LECTURE_CODE_COUNTER', N'U') IS NULL
          CREATE TABLE dbo.LECTURE_CODE_COUNTER (id INT NOT NULL PRIMARY KEY, last_no INT NOT NULL);
        IF NOT EXISTS (SELECT 1 FROM dbo.LECTURE_CODE_COUNTER WHERE id = 1)
          INSERT INTO dbo.LECTURE_CODE_COUNTER (id, last_no) VALUES (1, 0);
        IF COL_LENGTH(N'dbo.DIGITAL_LECTURE', N'package_sha256') IS NULL
          ALTER TABLE dbo.DIGITAL_LECTURE ADD package_sha256 CHAR(64) NULL;
      `);
    })().catch((err) => { schemaReady = null; throw err; });
  }
  return schemaReady;
}

// Chữ đầu của mọi từ, viết hoa, bỏ dấu (giữ Đ); từ bắt đầu bằng số thì giữ nguyên cụm số
function acronym(title) {
  return String(title || '')
    .normalize('NFC')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => {
      const digits = word.match(/^\p{N}+/u);
      if (digits) return digits[0];
      return word[0].toUpperCase().normalize('NFD').replace(/\p{M}/gu, '');
    })
    .join('');
}

function buildCode(unitId, title, number) {
  const no = String(number).padStart(2, '0');
  const room = CODE_MAX - unitId.length - no.length - 2;
  const middle = acronym(title).slice(0, Math.max(0, room));
  return middle ? `${unitId}-${middle}-${no}` : `${unitId}-${no}`;
}

// Mã mới khi đổi tên: giữ mã đơn vị và số, chỉ đổi phần chữ đầu. Mã kiểu cũ (tự đặt) → giữ nguyên (null).
function renamedCode(currentCode, unitId, title) {
  const code = String(currentCode || '');
  if (!unitId || !code.startsWith(`${unitId}-`)) return null;
  const tail = code.match(/-(\d+)$/);
  return tail ? buildCode(unitId, title, Number(tail[1])) : null;
}

const normalizeTitle = (title) => String(title || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

// Chạy work() trong giao dịch đang giữ khoá dòng đếm: hai người lưu cùng lúc sẽ lần lượt từng người,
// người sau thấy được bài của người trước khi kiểm tra trùng. work() lỗi → hoàn tác, không mất số.
async function withCodeLock(work) {
  await ensureSchema();
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).query('UPDATE dbo.LECTURE_CODE_COUNTER SET last_no = last_no WHERE id = 1');
    const result = await work(tx);
    await tx.commit();
    return result;
  } catch (err) {
    try { await tx.rollback(); } catch (_) { /* giao dịch đã bị máy chủ huỷ */ }
    throw err;
  }
}

async function takeNumber(tx) {
  const r = await new sql.Request(tx).query(
    'UPDATE dbo.LECTURE_CODE_COUNTER SET last_no = last_no + 1 OUTPUT inserted.last_no WHERE id = 1');
  return r.recordset[0].last_no;
}

async function peekNumber() {
  await ensureSchema();
  const pool = await getPool();
  const r = await pool.request().query('SELECT last_no FROM dbo.LECTURE_CODE_COUNTER WHERE id = 1');
  return (r.recordset[0]?.last_no || 0) + 1;
}

// Bài chưa xoá trong cùng khoa/phòng trùng tên (title) hoặc trùng nội dung tệp (fileHash)
async function findDuplicates(tx, { unitId, title, fileHash, excludeId }) {
  const request = new sql.Request(tx)
    .input('u', sql.NVarChar(50), unitId)
    .input('x', sql.VarChar(50), excludeId || '')
    .input('h', sql.Char(64), fileHash || null);
  const r = await request.query(`
    WITH up AS (
      SELECT unit_id, parent_id, 0 AS depth FROM UNIT WHERE unit_id = @u
      UNION ALL
      SELECT p.unit_id, p.parent_id, up.depth + 1 FROM UNIT p JOIN up ON p.unit_id = up.parent_id WHERE up.depth < 10
    ),
    root AS (
      SELECT TOP 1 up.unit_id FROM up
      LEFT JOIN UNIT pa ON pa.unit_id = up.parent_id
      WHERE pa.unit_id IS NULL OR pa.unit_type IN (${TOP_TYPES_SQL})
      ORDER BY up.depth
    ),
    down AS (
      SELECT unit_id, 0 AS depth FROM root
      UNION ALL
      SELECT c.unit_id, down.depth + 1 FROM UNIT c JOIN down ON c.parent_id = down.unit_id WHERE down.depth < 10
    )
    SELECT l.lecture_id, l.lecture_code, l.title, l.status, l.security_level_id, a.full_name AS author_name
    FROM DIGITAL_LECTURE l
    LEFT JOIN [USER] a ON a.user_id = l.author_id
    WHERE l.status <> 'DELETED' AND l.lecture_id <> @x
      AND (l.faculty_unit_id IN (SELECT unit_id FROM down) OR l.faculty_unit_id = @u)
      ${fileHash ? 'AND (l.pdf_sha256 = @h OR l.package_sha256 = @h)' : ''}
  `);
  if (fileHash) return r.recordset;
  const wanted = normalizeTitle(title);
  return r.recordset.filter((l) => normalizeTitle(l.title) === wanted);
}

// Lỗi mang theo danh sách trùng; bài vượt cấp mật của người hỏi thì chỉ báo là có, không lộ tên/mã/tác giả
function duplicateError(reason, rows, clearance) {
  const err = new Error(reason === 'FILE'
    ? 'Tệp này đã có trong một bài giảng khác của khoa/đơn vị'
    : 'Tên bài giảng này đã có trong khoa/đơn vị');
  err.duplicate = {
    error: err.message,
    code: 'LECTURE_DUPLICATE',
    reason,
    duplicates: rows.slice(0, 5).map((l) => (l.security_level_id > (clearance || 1)
      ? { hidden: true }
      : { lecture_code: l.lecture_code, title: l.title, status: l.status, author_name: l.author_name })),
  };
  return err;
}

const isConfirmed = (value) => value === true || value === 1 || value === '1' || value === 'true';

module.exports = {
  ensureSchema, acronym, buildCode, renamedCode, normalizeTitle,
  withCodeLock, takeNumber, peekNumber, findDuplicates, duplicateError, isConfirmed,
};
