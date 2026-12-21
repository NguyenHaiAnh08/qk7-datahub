// do-fact-check.js — Thử các luật kiểm sự việc NGOẠI TUYẾN trên kết quả đã thu (không gọi model).
//   Bước 1: node ../scripts/do-chat-ai.js dung --trace 1 --out kq.json     (chạy một lần, có model)
//   Bước 2: node ../scripts/do-fact-check.js kq.json [--ds]               (chạy lại luật bao nhiêu lần cũng được)
// Chỉ xét dòng model viết đã qua verifyAnswer hiện tại. "Câu đúng" = có neo của câu hỏi (thước đo thô, nên đọc tay ví dụ bị chặn).
const fs = require('fs'); const path = require('path');
const B = process.cwd();
const F = require(path.join(B, 'src', 'ai-fact-check'));
const C = require(path.join(B, 'src', 'ai-clause'));
const rows = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).filter((r) => r.trace && r.trace.lines && r.trace.lines.length);
const contentWords = C.contentWords;
const per = {}; const ex = {};
let tongDong = 0;
for (const r of rows) {
  const byId = new Map(r.trace.sources.map((s) => [s.sent_no, s]));
  for (const l of r.trace.lines) {
    tongDong++;
    const cited = l.ids.map((id) => byId.get(id)?.text || '').join(' ');
    const probs = F.factProblems(l.text, cited, r.q, { contentWords });
    for (const p of probs) {
      per[p] = per[p] || { dung: 0, sai: 0 }; per[p][r.dung ? 'dung' : 'sai']++;
      (ex[p] = ex[p] || []).push({ dung: r.dung, q: r.q, dong: l.text, nguon: cited.slice(0, 200) });
    }
    if (!probs.length) per['(khong-loi)'] = per['(khong-loi)'] || { dung: 0, sai: 0 }, per['(khong-loi)'][r.dung ? 'dung' : 'sai']++;
  }
}
const nDung = rows.filter((r) => r.dung).length;
console.log(`Câu do model viết (qua verifyAnswer cũ): ${rows.length} câu, ${tongDong} dòng; trong đó đúng theo neo ${nDung}, không đúng ${rows.length - nDung}\n`);
console.log('luật                   dòng bị chặn: trong câu ĐÚNG | trong câu KHÔNG đúng');
for (const [k, v] of Object.entries(per).sort()) console.log(`  ${k.padEnd(22)} ${String(v.dung).padStart(4)} | ${String(v.sai).padStart(4)}`);
if (process.argv.includes('--ds')) for (const [k, list] of Object.entries(ex)) {
  console.log(`\n=== ${k} ===`);
  for (const e of list.slice(0, 12)) console.log(`${e.dung ? '[ĐÚNG ] ' : '[SAI   ] '}${e.q}\n   dòng : ${e.dong.slice(0, 160)}\n   nguồn: ${e.nguon.replace(/\s+/g, ' ').slice(0, 160)}`);
}

// --replay: chạy lại verifyAnswer HIỆN TẠI trên câu model đã viết, so với kết quả đã ghi lúc đó
if (process.argv.includes('--replay')) {
  const all = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).filter((r) => r.trace && r.trace.said);
  let giu = 0, doi = 0, rong = 0; const why = {}; const vd = [];
  for (const r of all) {
    const now = C.verifyAnswer(r.trace.said, r.trace.sources, r.q);
    const oldN = r.trace.lines.length; const nowN = now.lines.length;
    if (!oldN) continue;
    if (nowN === oldN) giu++; else if (nowN === 0) rong++; else doi++;
    if (nowN < oldN) { for (const d of now.dropped) why[d.why] = (why[d.why] || { dung: 0, sai: 0 }), why[d.why][r.dung ? 'dung' : 'sai']++; vd.push({ dung: r.dung, q: r.q, cu: oldN, moi: nowN, bo: now.dropped.map((d) => `${d.why}: ${d.text.slice(0, 110)}`) }); }
  }
  console.log(`\n--replay: ${giu + doi + rong} câu model viết (cũ có ≥1 dòng): giữ nguyên ${giu}, bỏ bớt dòng ${doi}, bỏ hết dòng (rơi về nguyên văn) ${rong}`);
  console.log('Lý do bỏ (theo câu ĐÚNG | KHÔNG đúng):'); for (const [k, v] of Object.entries(why).sort()) console.log(`  ${k.padEnd(24)} ${v.dung} | ${v.sai}`);
  for (const e of vd) console.log(`${e.dung ? '[ĐÚNG ]' : '[SAI  ]'} ${e.q}  (${e.cu}→${e.moi})\n    ${e.bo.join('\n    ')}`);
}
