// Dựng (hoặc dựng lại) cây Chương - Mục - Điều - khoản - điểm và GHI vào bảng DOCUMENT_CLAUSE.
// Dùng cho tài liệu đã đọc xong từ trước khi có bảng này; tài liệu mới được ghi tự động khi đọc ngầm xong.
// Tạo bảng nếu chưa có. Mỗi tài liệu được thay trọn trong một giao dịch; không động tới DOCUMENT_PAGE.
// Chạy từ thư mục backend:
//   node ../scripts/dung-cay-dieu-khoan.js                 (mọi tài liệu chưa xóa, đã có chữ)
//   node ../scripts/dung-cay-dieu-khoan.js --file <mã hoặc số hiệu>
//   node ../scripts/dung-cay-dieu-khoan.js --kiem-tra      (chỉ đếm số dòng đã lưu, không ghi)
const path = require('path');
const BACKEND = path.resolve(process.cwd());
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { sql, getPool } = require(path.join(BACKEND, 'src', 'db'));
const { saveTree, ensureTable } = require(path.join(BACKEND, 'src', 'clause-tree'));

const args = process.argv.slice(2);
const want = args.includes('--file') ? args[args.indexOf('--file') + 1] : null;

(async () => {
  const pool = await getPool();
  await ensureTable(pool);
  const rows = (await pool.request().query(`
    SELECT d.file_id, d.document_code, (SELECT COUNT(*) FROM DOCUMENT_PAGE p WHERE p.file_id = d.file_id) AS trang,
           (SELECT COUNT(*) FROM DOCUMENT_CLAUSE c WHERE c.file_id = d.file_id) AS nut
    FROM DOCUMENT d WHERE d.deleted_at IS NULL ORDER BY d.document_code`)).recordset
    .filter((r) => !want || r.file_id === want || r.document_code === want);
  if (args.includes('--kiem-tra')) {
    rows.forEach((r) => console.log(`${String(r.document_code).padEnd(24)} ${r.trang} trang, ${r.nut} nút đã lưu`));
    process.exit(0);
  }
  let ok = 0, bo = 0;
  for (const r of rows) {
    if (!r.trang) { bo += 1; console.log(`${r.document_code}: chưa có chữ, bỏ qua`); continue; }
    const res = await saveTree({ pool, sql }, r.file_id);
    ok += 1;
    console.log(`${String(r.document_code).padEnd(24)} ${res.nodes} nút, ${res.segments} đoạn${res.warn.length ? `, ${res.warn.length} cảnh báo` : ''}`);
  }
  console.log(`Xong: ${ok} tài liệu ghi, ${bo} bỏ qua.`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
