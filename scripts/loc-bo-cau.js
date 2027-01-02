// Bộ lọc chất lượng cho bộ câu tự sinh (tao-bo-cau-tu-dong.js dùng chung): loại đáp án/câu hỏi dính rác OCR hoặc quá ngắn để chấm.
// Dùng riêng:  node scripts/loc-bo-cau.js <vào.json> [ra.json]   (ra mặc định: <vào>-loc.json, in lý do loại)
const fs = require('fs');

const CUM_RAC = /không hiển thị|gin qua|hính sách|kiến2/i;           // lỗi OCR đã gặp ở văn bản thật
const MA_RAC = /\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,}\b/;  // mã lẫn chữ hoa và số: "UYD9ÂA033"
const DINH_CHU_SO = /\p{L}\d|\d\p{L}{2,}/u;                           // chữ dính số giữa một từ: "kiến2" (cho phép "5a")

// Trả về lý do loại hoặc null. t: một chuỗi (câu hỏi hoặc đáp án) cần soát.
function lyDoRac(t) {
  const s = String(t || '');
  if (CUM_RAC.test(s)) return 'cum-rac-ocr';
  if (MA_RAC.test(s)) return 'ma-rac';
  if (DINH_CHU_SO.test(s)) return 'chu-dinh-so';
  return null;
}
// Đáp án phải đủ dài để chấm: "0", "4" đứng một mình khớp bừa vào mọi câu trả lời
function lyDoDapAn(a) {
  const s = String(a || '').replace(/\s/g, '');
  if (s.length <= 2 && !/\p{L}{2}/u.test(s)) return 'dap-an-qua-ngan';
  return lyDoRac(a);
}
const hoiKin = (q) => /đúng không\??\s*$/i.test(q);

function lyDoLoai(x) {
  for (const e of [].concat(x.can || [])) for (const v of String(e).split('|')) { const r = lyDoDapAn(v); if (r) return r; }
  const r = lyDoRac(x.q); if (r) return r;
  if (x.loai === 'doi-thuong' && hoiKin(x.q)) return 'doi-thuong-hoi-kin';
  return null;
}
const khoaNguon = (x) => (x.nguon && !Array.isArray(x.nguon) && x.nguon.file_id != null) ? `${x.nguon.file_id}:${x.nguon.sent_no}` : null;

// Một câu bị loại thì loại cả nhóm cùng câu nguồn (các biến thể chung đáp án); câu ghép nhiều nguồn chỉ loại chính nó
function loc(cau) {
  const hong = new Map();
  for (const x of cau) { const r = lyDoLoai(x); const k = khoaNguon(x); if (r && r !== 'doi-thuong-hoi-kin' && k && !hong.has(k)) hong.set(k, r); }
  const giu = [], bo = [];
  for (const x of cau) { const k = khoaNguon(x); const r = lyDoLoai(x) || (k && hong.get(k)); (r ? bo : giu).push(r ? { ...x, ly_do: r } : x); }
  return { giu, bo };
}

module.exports = { lyDoRac, lyDoDapAn, lyDoLoai, loc };

if (require.main === module) {
  const vao = process.argv[2]; if (!vao) { console.log('Dùng: node scripts/loc-bo-cau.js <vào.json> [ra.json]'); process.exit(1); }
  const ra = process.argv[3] || vao.replace(/\.json$/, '-loc.json');
  const j = JSON.parse(fs.readFileSync(vao, 'utf8')); const { giu, bo } = loc(j.cau);
  fs.writeFileSync(ra, JSON.stringify({ ...j, mo_ta: `${j.mo_ta || ''} Đã lọc rác OCR/đáp án ngắn: giữ ${giu.length}, bỏ ${bo.length}.`, cau: giu }, null, 1));
  const dem = {}; for (const x of bo) dem[x.ly_do] = (dem[x.ly_do] || 0) + 1;
  console.log(`${vao}: giữ ${giu.length}, bỏ ${bo.length}`, dem);
}
