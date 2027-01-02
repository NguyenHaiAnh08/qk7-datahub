'use strict';
/**
 * xoa-sach.js — Tài liệu đã xoá VĨNH VIỄN thì không được còn nội dung ở đâu.
 *
 * CSDL: DOCUMENT_PAGE, OCR_JOB... xoá theo nhờ khoá ngoại sẵn có. Ba bảng chữ tạo sau (Điều/Khoản, câu, vectơ)
 * được gắn khoá ngoại ON DELETE CASCADE ở đây, nên mọi đường xoá DOCUMENT đều kéo theo.
 * Ngoài CSDL: tệp bản sửa đề xuất, nhật ký chat. Kho AI do syncToAI('delete') và ai-don-kho.js lo.
 */
const fs = require('fs');
const path = require('path');

const DA_XOA = '[đã xoá: tài liệu bị xoá vĩnh viễn]';

// Dọn dòng mồ côi (kể cả bảng sao lưu *_BAK_*) rồi gắn khoá ngoại còn thiếu. Chạy lại nhiều lần được.
const SQL_KHOA = `
IF OBJECT_ID(N'dbo.DOCUMENT', N'U') IS NOT NULL
BEGIN
  DECLARE @s NVARCHAR(MAX) = N'';
  SELECT @s += N'DELETE x FROM dbo.' + QUOTENAME(t.name) + N' x WHERE NOT EXISTS (SELECT 1 FROM dbo.DOCUMENT d WHERE d.file_id = x.file_id);'
    FROM sys.tables t
   WHERE t.schema_id = SCHEMA_ID(N'dbo') AND COL_LENGTH(N'dbo.' + t.name, 'file_id') IS NOT NULL
     AND (t.name IN (N'DOCUMENT_CLAUSE', N'DOCUMENT_SENTENCE', N'DOCUMENT_SENTENCE_VEC')
          OR t.name LIKE N'DOCUMENT[_]%BAK[_]%' OR t.name LIKE N'OCR[_]JOB[_]BAK[_]%');
  EXEC sys.sp_executesql @s;

  SET @s = N'';
  SELECT @s += N'ALTER TABLE dbo.' + QUOTENAME(t.name) + N' ADD CONSTRAINT ' + QUOTENAME(N'FK_' + t.name + N'_DOCUMENT')
             + N' FOREIGN KEY (file_id) REFERENCES dbo.DOCUMENT (file_id) ON DELETE CASCADE;'
    FROM sys.tables t
   WHERE t.schema_id = SCHEMA_ID(N'dbo') AND t.name IN (N'DOCUMENT_CLAUSE', N'DOCUMENT_SENTENCE', N'DOCUMENT_SENTENCE_VEC')
     AND NOT EXISTS (SELECT 1 FROM sys.foreign_keys f
                      WHERE f.parent_object_id = t.object_id AND f.referenced_object_id = OBJECT_ID(N'dbo.DOCUMENT'));
  EXEC sys.sp_executesql @s;
END`;

async function donVaKhoa(pool) {
  await pool.request().query(SQL_KHOA);
}

/** Đường dẫn các bản tệp khác của một tài liệu (đề xuất sửa, phiên bản). Gọi TRƯỚC khi xoá DOCUMENT. */
async function tepPhu(pool, sql, fileId) {
  const r = await pool.request().input('fid', sql.VarChar(50), fileId).query(`
    SELECT new_stored_path AS p FROM DOCUMENT_REVISION_PROPOSAL WHERE file_id = @fid AND new_stored_path IS NOT NULL
    IF OBJECT_ID('DOCUMENT_VERSION') IS NOT NULL
      SELECT stored_path AS p FROM DOCUMENT_VERSION WHERE file_id = @fid AND stored_path IS NOT NULL`);
  return (r.recordsets || [r.recordset || []]).flat().map((x) => x.p).filter(Boolean);
}

/** Tệp còn bản ghi nào đang dùng không (văn bản khác hoặc đề xuất đang chờ). */
async function conDung(pool, sql, relPath) {
  const r = await pool.request().input('p', sql.NVarChar(500), relPath).query(`
    SELECT (SELECT COUNT(*) FROM DOCUMENT WHERE stored_path = @p)
         + (SELECT COUNT(*) FROM DOCUMENT_REVISION_PROPOSAL WHERE new_stored_path = @p
              AND status IN ('PENDING', 'PENDING_OWNER')) AS n`);
  return r.recordset[0].n > 0;
}

/** Che câu hỏi và câu trả lời trong nhật ký .jsonl có dính tới tài liệu. Trả số dòng đã che. */
function cheTep(file, ids) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return 0; }
  let n = 0;
  const out = text.split('\n').map((line) => {
    if (!ids.some((id) => line.includes(id))) return line;
    let row;
    try { row = JSON.parse(line); } catch { n += 1; return ''; }
    for (const k of ['cau_hoi', 'tra_loi', 'query']) if (row[k]) row[k] = DA_XOA;
    for (const t of row.trich_dan || []) if (ids.includes(t.file_id)) t.so_hieu = null;
    if (row.document_code) row.document_code = null;
    n += 1;
    return JSON.stringify(row);
  });
  if (n) {
    fs.writeFileSync(`${file}.tam`, out.join('\n'));
    fs.renameSync(`${file}.tam`, file);
  }
  return n;
}

function cheNhatKy(ids, dirs) {
  const chatDir = dirs?.chat ?? require('./ai-chat-log').logDir();
  const logs = dirs?.logs ?? path.join(__dirname, '..', 'logs');
  const files = [path.join(logs, 'tang2.jsonl'), path.join(logs, 'tang2.jsonl.cu')];
  if (chatDir) {
    try {
      for (const f of fs.readdirSync(chatDir)) if (/^(chat|bao-sai)-.*\.jsonl$/.test(f)) files.push(path.join(chatDir, f));
    } catch { /* chưa có thư mục nhật ký */ }
  }
  return files.reduce((n, f) => n + cheTep(f, ids), 0);
}

/** Gọi SAU khi đã xoá DOCUMENT. Lỗi dọn thêm không được làm hỏng lệnh xoá đã xong, chỉ ghi cảnh báo. */
async function sauKhiXoa(pool, fileId) {
  try { await donVaKhoa(pool); } catch (e) { console.warn('[xoá sạch] CSDL:', e.message); }
  try { cheNhatKy([fileId]); } catch (e) { console.warn('[xoá sạch] nhật ký:', e.message); }
  require('./ai-sentence-vec').forget(fileId);
}

/**
 * Xoá mọi tệp của một bài giảng theo MÃ, không theo tiêu đề: đổi tên bài thì thư mục cũ vẫn mang đuôi mã.
 * Dọn bai-giang-so/YYYY/MM/<tên>_<mã> và gói chờ duyệt pending/<loại>/<mã>_*. Trả số mục đã xoá.
 */
function xoaTepBaiGiang(lectureId, goc = path.join(__dirname, '..', 'uploads', 'bai-giang-so')) {
  const id = String(lectureId || '');
  if (!/^[A-Za-z0-9-]+$/.test(id)) return 0;
  const con = (dir) => {
    try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  };
  let n = 0;
  const xoa = (p) => {
    try { fs.rmSync(p, { recursive: true, force: true }); n += 1; } catch (e) { console.warn('[xoá sạch] bài giảng:', e.message); }
  };
  for (const nam of con(goc).filter((d) => d.isDirectory() && /^\d{4}$/.test(d.name))) {
    for (const thang of con(path.join(goc, nam.name)).filter((d) => d.isDirectory())) {
      const dir = path.join(goc, nam.name, thang.name);
      for (const d of con(dir)) if (d.name === id || d.name.endsWith(`_${id}`)) xoa(path.join(dir, d.name));
    }
  }
  for (const loai of con(path.join(goc, 'pending')).filter((d) => d.isDirectory())) {
    const dir = path.join(goc, 'pending', loai.name);
    for (const f of con(dir)) if (f.name.startsWith(`${id}_`)) xoa(path.join(dir, f.name));
  }
  return n;
}

module.exports = { donVaKhoa, tepPhu, conDung, cheNhatKy, sauKhiXoa, xoaTepBaiGiang, DA_XOA };
