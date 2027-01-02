// Cập nhật quyền theo vai trò khi tách hai cổng (chạy lại nhiều lần được). Chạy từ backend: node ../scripts/cap-quyen-tach-cong.js [--xem]
const path = require('path');
const BE = path.resolve(__dirname, '..', 'backend');
require(path.join(BE, 'node_modules', 'dotenv')).config({ path: path.join(BE, '.env') });
const { sql, getPool } = require(path.join(BE, 'src', 'db'));

const THEM = {
  'ROL-02': ['LECTURE_CREATE', 'LECTURE_DELETE', 'LIB_DELETE'],
  'ROL-03': ['DOC_DELETE'],
  'ROL-04': ['DOC_UPLOAD', 'DOC_EDIT', 'DOC_DELETE', 'DOC_DOWNLOAD', 'DOC_PARSE', 'LIB_VIEW', 'LIB_DOWNLOAD'],
};
const BOT = { 'ROL-07': ['LECTURE_APPROVE'] };

(async () => {
  const pool = await getPool();
  const xem = process.argv.includes('--xem');
  const chay = async (role, code, cau) => {
    const r = await pool.request().input('r', sql.VarChar(50), role).input('c', sql.VarChar(100), code).query(cau);
    return xem ? r.recordset[0].n : r.rowsAffected[0];
  };
  const tim = 'FROM PERMISSION p WHERE p.code = @c';
  const coRoi = 'EXISTS (SELECT 1 FROM ROLE_PERMISSION x WHERE x.role_id = @r AND x.permission_id = p.permission_id)';
  for (const [role, codes] of Object.entries(THEM)) for (const code of codes) {
    const n = await chay(role, code, xem ? `SELECT COUNT(*) n ${tim} AND NOT ${coRoi}`
      : `INSERT INTO ROLE_PERMISSION (role_id, permission_id) SELECT @r, p.permission_id ${tim} AND NOT ${coRoi}`);
    if (n) console.log(`${xem ? 'sẽ thêm' : 'đã thêm'}  ${role}  ${code}`);
  }
  for (const [role, codes] of Object.entries(BOT)) for (const code of codes) {
    const where = `WHERE x.role_id = @r AND x.permission_id IN (SELECT permission_id ${tim})`;
    const n = await chay(role, code, xem ? `SELECT COUNT(*) n FROM ROLE_PERMISSION x ${where}` : `DELETE x FROM ROLE_PERMISSION x ${where}`);
    if (n) console.log(`${xem ? 'sẽ bỏ' : 'đã bỏ'}    ${role}  ${code}`);
  }
  process.exit(0);
})().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
