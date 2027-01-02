// ============================================================
// do-ty-le-nguyen-van.js — Thống kê: bao nhiêu câu phải lùi về "nguyên văn" và vì sao verifyAnswer bỏ dòng của model.
// Chạy OFFLINE trên kết quả đã thu, không gọi model, không đụng CSDL (chạy lại bao nhiêu lần cũng được):
//
//   Bước 1 (có model, ~18 giây/câu, từ thư mục backend):
//       node ../scripts/do-chat-ai.js dung --trace 1 --moi 4 --out kq.json
//   Bước 2:
//       node ../scripts/do-ty-le-nguyen-van.js kq.json [--chi-tiet] [--json ra.json]
//
// Ra:
//   1. Tỷ lệ theo đường trả lời (model viết lại / nguyên văn / từ chối / lỗi) và theo kiểu câu hỏi.
//   2. Lý do verifyAnswer bỏ dòng (trường why: khong-ma, lech-nghia, so-la, fact:…, sai-chu-the…).
//   3. "Nghi bỏ oan": dòng của model bị bỏ nhưng có chứa một "neo" đúng của câu hỏi. Đây là thước đo thô
//      (neo trong dòng chưa chắc là cả dòng đúng) nên --chi-tiet in từng dòng để đọc tay.
//   4. Độ đúng (theo neo) của câu do model viết so với câu nguyên văn.
// Không in mật khẩu, không ghi CSDL.
// ============================================================
const fs = require('fs');

const file = process.argv[2];
if (!file || file.startsWith('--')) { console.error('Cách dùng: node do-ty-le-nguyen-van.js kq.json [--chi-tiet] [--json ra.json]'); process.exit(1); }
const detail = process.argv.includes('--chi-tiet');
const jsonOut = (() => { const i = process.argv.indexOf('--json'); return i > 0 ? process.argv[i + 1] : null; })();

const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
const pct = (a, b) => (b ? `${(100 * a / b).toFixed(0)}%` : '-');

const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const rows = Array.isArray(raw) ? raw : (raw.rows || []);
if (!rows.length) { console.error('Tệp không có dòng nào.'); process.exit(1); }
const withTrace = rows.filter((r) => r.trace);
if (!withTrace.length) console.warn('CẢNH BÁO: kết quả không có trace, chỉ thống kê được đường trả lời. Chạy lại do-chat-ai.js với --trace 1.\n');

const tally = (list, key) => { const m = new Map(); for (const x of list) m.set(key(x), (m.get(key(x)) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
const table = (title, entries, total) => {
  console.log(`\n${title}`);
  for (const [k, n] of entries) console.log(`  ${String(k).padEnd(34)} ${String(n).padStart(5)}  ${pct(n, total).padStart(4)}`);
};
const group = (how) => (how === 'model' ? 'model viết lại' : how === 'nguyen-van' ? 'nguyên văn (lùi)' : /^(khong-co|khong-neu)/.test(how || '') ? 'từ chối đúng cách' : how === 'null' ? 'null (đường khác xử lý)' : how === 'loi' ? 'lỗi' : `khác: ${how}`);

console.log(`Tệp ${file}: ${rows.length} câu (${withTrace.length} có trace).`);
table('1a. Theo đường trả lời', tally(rows, (r) => group(r.how)), rows.length);

// theo kiểu câu hỏi: tỷ lệ nguyên văn
const kinds = new Map();
for (const r of rows) {
  const k = r.kieu || '(không rõ)';
  const o = kinds.get(k) || { n: 0, nv: 0, model: 0, dung: 0 };
  o.n += 1; if (r.how === 'nguyen-van') o.nv += 1; if (r.how === 'model') o.model += 1; if (r.dung) o.dung += 1;
  kinds.set(k, o);
}
console.log('\n1b. Theo kiểu câu hỏi (nguyên văn = lùi về trả nguyên văn)');
console.log(`  ${'kiểu'.padEnd(22)} ${'câu'.padStart(5)} ${'model'.padStart(6)} ${'nguyên văn'.padStart(11)} ${'đúng'.padStart(6)}`);
for (const [k, o] of [...kinds.entries()].sort((a, b) => b[1].n - a[1].n)) {
  console.log(`  ${k.padEnd(22)} ${String(o.n).padStart(5)} ${pct(o.model, o.n).padStart(6)} ${pct(o.nv, o.n).padStart(11)} ${pct(o.dung, o.n).padStart(6)}`);
}

// lý do bỏ dòng
const reasonOf = (why) => String(why || '?').replace(/^fact:.*/, 'fact:*');
const dropped = [];
for (const r of withTrace) for (const d of (r.trace.dropped || [])) dropped.push({ r, d });
const modelLines = withTrace.reduce((n, r) => n + (r.trace.lines || []).length + (r.trace.dropped || []).length, 0);
console.log(`\n2. Dòng model viết ra: ${modelLines}, bị bỏ: ${dropped.length} (${pct(dropped.length, modelLines)}), giữ: ${modelLines - dropped.length}`);
table('   Lý do bỏ dòng', tally(dropped, (x) => reasonOf(x.d.why)), dropped.length);
const factDetail = tally(dropped.filter((x) => /^fact:/.test(String(x.d.why))), (x) => x.d.why);
if (factDetail.length) table('   Chi tiết nhóm fact', factDetail.slice(0, 8), dropped.length);

// nghi bỏ oan: dòng bị bỏ chứa neo
const REAL_REJECT = new Set(['khong-co']); // "văn bản không nêu" là câu từ chối, không tính bỏ oan
const suspects = dropped.filter(({ r, d }) => !REAL_REJECT.has(d.why) && (r.neo || []).some((a) => a && fold(d.text).includes(fold(a))));
console.log(`\n3. Nghi bỏ oan (dòng bị bỏ có chứa neo đúng của câu hỏi): ${suspects.length}/${dropped.length} dòng, ` +
  `${new Set(suspects.map((x) => x.r.q)).size} câu`);
table('   Theo lý do', tally(suspects, (x) => reasonOf(x.d.why)), suspects.length);
const nvSuspect = new Set(suspects.filter((x) => x.r.how === 'nguyen-van').map((x) => x.r.q));
console.log(`   Trong đó ${nvSuspect.size} câu cuối cùng phải trả nguyên văn (đáng xem trước: nới luật có thể cứu được).`);
if (detail) {
  console.log('\n   Các dòng nghi bỏ oan:');
  for (const { r, d } of suspects) console.log(`   - [${reasonOf(d.why)}] (${r.how}) ${r.q}\n       dòng: ${String(d.text).replace(/\s+/g, ' ').slice(0, 200)}`);
}

// đúng theo đường
console.log('\n4. Độ đúng (theo neo) theo đường trả lời');
for (const g of ['model', 'nguyen-van']) {
  const list = rows.filter((r) => r.how === g);
  console.log(`  ${group(g).padEnd(20)} ${String(list.length).padStart(4)} câu, đúng ${pct(list.filter((r) => r.dung).length, list.length)}`);
}

if (jsonOut) {
  fs.writeFileSync(jsonOut, JSON.stringify({
    tong: rows.length, theo_duong: Object.fromEntries(tally(rows, (r) => group(r.how))),
    dong_model: modelLines, dong_bi_bo: dropped.length, ly_do: Object.fromEntries(tally(dropped, (x) => reasonOf(x.d.why))),
    nghi_bo_oan: suspects.map(({ r, d }) => ({ q: r.q, how: r.how, why: d.why, dong: d.text })),
  }, null, 2));
  console.log(`\nĐã ghi ${jsonOut}`);
}
