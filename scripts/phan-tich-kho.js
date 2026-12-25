// ============================================================
// phan-tich-kho.js — Gộp kết quả do-chat-ai.js kho (nhiều tệp) và PHÂN LOẠI NGUYÊN NHÂN sai để biết cần sửa chỗ nào ở chat AI.
//   node ../scripts/phan-tich-kho.js logs/kho-*.json [--ra logs/bao-cao-kho.md] [--mau 4]
// Nhóm nguyên nhân (một câu sai thuộc đúng một nhóm, kiểm theo thứ tự):
//   loi-he-thong      lỗi/ngoại lệ/không trả gì
//   chi-liet-ke-vb    chat chỉ trả "Tìm thấy N văn bản liên quan" mà không trả lời nội dung (lỗi định tuyến/tách ý)
//   sai-van-ban       trích dẫn nhưng không có văn bản cần hỏi (chọn nhầm văn bản)
//   tu-choi-du-co-nguon  nói "không có thông tin" dù văn bản đúng đã được chọn (tìm nguồn hụt hoặc kiểm chứng bỏ dòng)
//   dinh-bay          trả lời khớp giá trị sai trong câu hỏi (tiền đề sai không bị sửa)
//   thieu-ve          câu nhiều vế chỉ đúng một phần
//   sai-noi-dung      đúng văn bản nhưng nội dung không chứa đáp án
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]; };
const files = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
if (!files.length) { console.error('Dùng: phan-tich-kho.js kq1.json [kq2.json ...] [--ra bao-cao.md] [--mau 4]'); process.exit(2); }
const MAU = Number(opt('mau', 4));
const rows = []; for (const f of files) rows.push(...JSON.parse(fs.readFileSync(f, 'utf8')));
const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const REFUSE = /(không có thông tin|không tìm thấy|chưa tìm thấy đủ|không có trong các văn bản|không đủ (dữ liệu|thông tin|căn cứ)|không nêu|không quy định)/i;
const LIST = /Tìm thấy \d+ văn bản liên quan/;

function nguyenNhan(x) {
  if (x.dung) return null;
  if (x.loi || !x.tra) return 'loi-he-thong';
  if (x.bay && x.bay.length) return 'dinh-bay';
  if (LIST.test(x.tra)) return 'chi-liet-ke-vb';
  if (x.trich_dan && x.trich_dan.length && !x.dung_van_ban) return 'sai-van-ban';
  if (REFUSE.test(x.tra)) return 'tu-choi-du-co-nguon';
  if (x.mot_phan) return 'thieu-ve';
  return 'sai-noi-dung';
}
for (const x of rows) x.nn = nguyenNhan(x);

const out = [];
const P = (s = '') => { out.push(s); console.log(s); };
const pct = (a, b) => (b ? `${(100 * a / b).toFixed(0)}%` : '-');
const group = (key) => { const g = {}; for (const x of rows) { const k = key(x) ?? '(trống)'; (g[k] = g[k] || []).push(x); } return g; };
const table = (title, g) => {
  P(`\n### ${title}`); P('| nhóm | đúng/tổng | tỷ lệ | giây TB |'); P('|---|---|---|---|');
  for (const [k, v] of Object.entries(g).sort((a, b) => a[1].filter((x) => x.dung).length / a[1].length - b[1].filter((x) => x.dung).length / b[1].length)) {
    const d = v.filter((x) => x.dung).length; P(`| ${k} | ${d}/${v.length} | ${pct(d, v.length)} | ${(v.reduce((s, x) => s + (x.giay || 0), 0) / v.length).toFixed(0)} |`);
  }
};
const dung = rows.filter((x) => x.dung).length;
P(`# Báo cáo bộ câu khó chat AI`); P(`Tổng ${rows.length} câu: đúng ${dung} (${pct(dung, rows.length)}), thiếu vế ${rows.filter((x) => x.mot_phan).length}, sai ${rows.filter((x) => !x.dung && !x.mot_phan).length}.`);
const gs = rows.map((x) => x.giay || 0).sort((a, b) => a - b);
P(`Thời gian một câu: TB ${(gs.reduce((a, b) => a + b, 0) / (gs.length || 1)).toFixed(0)}s, trung vị ${gs[Math.floor(gs.length / 2)] || 0}s, p90 ${gs[Math.floor(gs.length * 0.9)] || 0}s, lớn nhất ${gs[gs.length - 1] || 0}s.`);
table('Theo dạng câu hỏi', group((x) => x.loai));
table('Theo đường trả lời (how)', group((x) => x.how));
table('Theo văn bản', group((x) => x.vb));
table('Theo số vế', group((x) => `${x.tong} vế`));

P('\n### Nguyên nhân sai'); P('| nguyên nhân | số câu | tỷ lệ trong số câu sai |'); P('|---|---|---|');
const bad = rows.filter((x) => !x.dung); const gn = group((x) => x.nn);
for (const [k, v] of Object.entries(gn).filter(([k]) => k !== 'null' && k !== '(trống)').sort((a, b) => b[1].length - a[1].length)) P(`| ${k} | ${v.length} | ${pct(v.length, bad.length)} |`);

// Độ nhạy theo cách hỏi: cùng một câu nguồn, mỗi dạng đúng bao nhiêu
const bySrc = {}; for (const x of rows) if (x.nguon && !Array.isArray(x.nguon) && x.nguon.sent_no !== undefined) { const k = `${x.nguon.file_id}#${x.nguon.sent_no}`; (bySrc[k] = bySrc[k] || {})[x.loai] = x.dung; }
const loais = [...new Set(rows.map((x) => x.loai))].filter((l) => rows.some((x) => x.loai === l && x.nguon && !Array.isArray(x.nguon)));
const base = 'chuan-co-ten'; const srcs = Object.values(bySrc).filter((m) => base in m);
if (srcs.length) {
  P(`\n### Độ nhạy theo cách hỏi (so với câu chuẩn có tên văn bản, ${srcs.length} câu nguồn)`); P('| dạng | cùng nguồn đúng | khi câu chuẩn đúng thì dạng này cũng đúng | khi câu chuẩn sai mà dạng này đúng |'); P('|---|---|---|---|');
  for (const l of loais.filter((l) => l !== base)) {
    const m = srcs.filter((s) => l in s); if (!m.length) continue;
    const dd = m.filter((s) => s[base] && s[l]).length, bd = m.filter((s) => s[base]).length, xd = m.filter((s) => !s[base] && s[l]).length, xs = m.filter((s) => !s[base]).length;
    P(`| ${l} | ${m.filter((s) => s[l]).length}/${m.length} | ${dd}/${bd} (${pct(dd, bd)}) | ${xd}/${xs} |`);
  }
}
// Lý do kiểm chứng bỏ dòng (chỉ có khi chạy --clause)
const lydo = {}; for (const x of rows) for (const w of x.lydo_bo || []) lydo[w] = (lydo[w] || 0) + 1;
if (Object.keys(lydo).length) { P('\n### Lý do kiểm chứng bỏ dòng của model'); for (const [k, v] of Object.entries(lydo).sort((a, b) => b[1] - a[1])) P(`- ${k}: ${v}`); }
const thieuNguon = rows.filter((x) => x.nguon_co_can && x.nguon_co_can.some((v) => !v));
if (thieuNguon.length) P(`\nNguồn đưa cho model thiếu vế cần có: ${thieuNguon.length} câu (lỗi tìm nguồn, không phải lỗi model).`);

P('\n### Ví dụ theo nguyên nhân');
for (const [k, v] of Object.entries(gn).filter(([k]) => k !== 'null' && k !== '(trống)').sort((a, b) => b[1].length - a[1].length)) {
  P(`\n**${k}** (${v.length})`);
  for (const x of v.slice(0, MAU)) P(`- [${x.loai}] ${x.q.slice(0, 140)}\n  cần: ${(x.can || []).join(' ; ')} | how=${x.how} | → ${String(x.tra).replace(/\s+/g, ' ').slice(0, 170)}`);
}
const ra = opt('ra', null); if (ra) { fs.mkdirSync(path.dirname(path.resolve(ra)), { recursive: true }); fs.writeFileSync(ra, out.join('\n')); console.log(`\nĐã ghi ${ra}`); }
