// Đọc thử cây đề mục của văn bản từ chữ OCR đã lưu. CHỈ ĐỌC: không ghi gì vào CSDL.
// Luật dựng cây nằm ở backend/src/clause-tree.js (cùng mã mà luồng đọc ngầm dùng để ghi DOCUMENT_CLAUSE).
// Chạy từ thư mục backend:
//   node ../scripts/doc-thu-cay-dieu-khoan.js                    (3 tài liệu mẫu)
//   node ../scripts/doc-thu-cay-dieu-khoan.js --file <mã hoặc số hiệu> [--cay] [--sau] [--out x.json]
//   node ../scripts/doc-thu-cay-dieu-khoan.js --tat-ca           (tóm tắt mọi tài liệu)
const path = require('path');
const BACKEND = path.resolve(process.cwd());
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { sql, getPool } = require(path.join(BACKEND, 'src', 'db'));
const { buildTree, duyet, SUA_DOI, fold } = require(path.join(BACKEND, 'src', 'clause-tree'));

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const SAMPLE = ['14/2026/NĐ-CP', '216/2026/TT-BQP', '56/2026/VBHN-NĐ-BQP'];
const TEN = {
  phan: 'Phần', chuong: 'Chương', muc: 'Mục', dieu: 'Điều', khoan: 'khoản', diem: 'điểm',
  lama: 'I.', so: '1.', chu: 'a)', gach: '-', tp: 'thập phân',
};
const tomTat = (dem) => Object.keys(dem).map((l) => `${TEN[l] || l} ${dem[l]}`).join(' | ') || 'không có nút';

(async () => {
  const pool = await getPool();
  const want = opt('--file');
  const rows = (await pool.request().query('SELECT file_id, document_code FROM DOCUMENT WHERE deleted_at IS NULL ORDER BY document_code')).recordset;
  let pick;
  if (args.includes('--tat-ca')) pick = rows;
  else {
    const keys = want ? [want] : SAMPLE;
    pick = rows.filter((r) => keys.some((k) => r.file_id === k || r.document_code === k));
  }
  if (!pick.length) { console.log('Không tìm thấy tài liệu.'); process.exit(1); }

  const out = [], bang = [];
  for (const d of pick) {
    const pages = (await pool.request().input('f', sql.VarChar(50), d.file_id)
      .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id=@f ORDER BY page_no')).recordset;
    const { segments } = buildTree(pages);
    console.log(`\n=== ${d.document_code} (${d.file_id}) — ${pages.length} trang — ${segments.length} đoạn`);
    let tong = 0, gan = 0, soCanhBao = 0;
    for (const sg of segments) {
      const dem = {}; let g = 0;
      duyet(sg.roots, (n) => { dem[n.level] = (dem[n.level] || 0) + 1; g += n.len; });
      tong += sg.chars; gan += g; soCanhBao += sg.warn.length;
      console.log(`  [t${sg.page}] ${sg.ten.slice(0, 70)} — kiểu ${sg.kieu}, ${sg.chars} ký tự: ${tomTat(dem)}${sg.quoted ? ` (trích ${sg.quoted})` : ''}`);
      if (sg.warn.length) console.log(`      cảnh báo (${sg.warn.length}): ` + sg.warn.slice(0, 5).join('; ') + (sg.warn.length > 5 ? ' …' : ''));
      const dai = [];
      duyet(sg.roots, (n) => { if (n.level === 'dieu' && !n.children.length && n.len > 900 && !SUA_DOI.test(fold(n.title))) dai.push(n); });
      if (dai.length) console.log('      Điều dài mà không có khoản/điểm (nghi sót): ' + dai.slice(0, 6).map((n) => `${n.label} t${n.page} (${n.len})`).join(', '));
      if (args.includes('--cay')) {
        duyet(sg.roots, (n, dp) => {
          if (n.level === 'diem' || n.level === 'gach' || (n.level === 'khoan' && !args.includes('--sau'))) return;
          console.log('    ' + '  '.repeat(dp) + `${n.label} [t${n.page}] ${n.text.slice(0, 70)}${n.text.length > 70 ? '…' : ''}`);
        });
      }
    }
    const pct = Math.round((gan / Math.max(1, tong)) * 100);
    console.log(`  → ${pct}% chữ nằm trong nút của cây; cảnh báo ${soCanhBao}`);
    bang.push({ ma: d.document_code, doan: segments.length, pct, cb: soCanhBao, kieu: [...new Set(segments.map((k) => k.kieu))].join('+') });
    out.push({ ma: d.document_code, doan: segments.map((s) => ({ ten: s.ten, kieu: s.kieu, ky_tu: s.chars, canh_bao: s.warn })) });
  }

  if (args.includes('--tat-ca')) {
    console.log('\n--- Tóm tắt ---');
    bang.forEach((b) => console.log(`${String(b.ma).padEnd(24)} ${String(b.kieu).padEnd(24)} đoạn ${b.doan} | chữ trong cây ${b.pct}% | cảnh báo ${b.cb}`));
  }
  const o = opt('--out');
  if (o) require('fs').writeFileSync(o, JSON.stringify(out, null, 2));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
