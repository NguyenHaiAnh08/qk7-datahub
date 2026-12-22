// ============================================================
// do-nhan-y.js — Đo bộ nhận ý hỏi (detectIntent trong backend/src/ai-semantic.js) TRƯỚC khi sửa gì.
// Chỉ đọc: không ghi CSDL, không sửa ai-intents.json, không đụng backend đang chạy. Cần Ollama có model nhúng (mặc định bge-m3).
//
// Chạy từ thư mục backend:
//   node ../scripts/do-nhan-y.js [--ra <thu-muc>] [--chi-tiet]
//
// Bộ câu hỏi đo: (1) mọi "cách hỏi khác nhau" ở Phần A của docs/guides/BO_CAU_HOI_CHAT.md (nhóm lấy từ cột Nhóm),
// (2) thêm câu soạn tay ở EXTRA (câu nội dung, câu dễ nhầm giữa hai nhóm), (3) mỗi câu có thêm bản không dấu.
// Câu trùng nguyên văn với câu mẫu trong ai-intents.json bị gắn "trong_mau" và tính riêng: chỉ số trên câu chưa nằm
// trong mẫu mới phản ánh đúng khả năng nhận câu lạ.
//
// Đầu ra: tóm tắt trên màn hình, và (nếu có --ra) nhan-y-dong.json (từng câu: top1, top2, chênh lệch, đúng/sai),
// nhan-y-ma-tran.json (ma trận nhầm), nhan-y-nguong.json (thử các ngưỡng vùng xám).
// ============================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'backend', 'src');
require(path.join(ROOT, 'backend', 'node_modules', 'dotenv')).config({ path: path.join(ROOT, 'backend', '.env'), quiet: true });
const semantic = require(path.join(SRC, 'ai-semantic.js'));
const INTENTS = require(path.join(SRC, 'ai-intents.json'));
const { foldText } = require(path.join(SRC, 'doc-code.js'));

const args = process.argv.slice(2);
const outDir = args.includes('--ra') ? args[args.indexOf('--ra') + 1] : null;
const verbose = args.includes('--chi-tiet');
const INTENT_MIN = 0.75; // phải trùng INTENT_MIN trong ai-semantic.js

// Giống hệt hàm generic() trong ai-semantic.js (không được xuất ra): đổi tên loại văn bản thành "văn bản"
const TYPE_WORDS = /(?<![\p{L}])(?:thông tư liên tịch|thông tư|nghị định|quyết định|nghị quyết|chỉ thị|kế hoạch|công văn|thông báo)(?![\p{L}])/giu;
const generic = (q) => (/(?<![\p{L}])hay(?![\p{L}])/u.test(q) ? q : q.replace(TYPE_WORDS, 'văn bản').replace(/(văn bản)(?:\s+văn bản)+/giu, '$1'));

// ---- bộ câu hỏi ----
const EXTRA = [
  // nội dung trong lời văn: phải KHÔNG rơi vào nhóm metadata (đúng khi là noidung hoặc không nhóm nào đủ điểm)
  ['noidung', 'Bộ Tổng Tham mưu có trách nhiệm gì?'],
  ['noidung', 'Chế độ nghỉ hưu của sĩ quan được tính như thế nào?'],
  ['noidung', 'Hồ sơ đề nghị gồm những giấy tờ gì?'],
  ['noidung', 'Thủ tục thành lập trung tâm bị bãi bỏ theo văn bản nào?'],
  ['noidung', 'Mã CAS của Sarin là gì?'],
  ['noidung', 'Tờ trình nào đề nghị ban hành quyết định này?'],
  ['noidung', 'Quyết định này bãi bỏ những thủ tục nào?'],
  ['noidung', 'Binh chủng Hóa học có nhiệm vụ gì?'],
  ['noidung', 'Mức phạt khi sử dụng hóa chất cấm là bao nhiêu?'],
  ['noidung', 'Thời hạn giải quyết hồ sơ là bao nhiêu ngày?'],
  // câu dễ nhầm giữa hai nhóm
  ['hieuluc', 'Quyết định này thay thế quyết định nào?'],
  ['hieuluc', 'Văn bản có hiệu lực kể từ ngày ký không?'],
  ['hieuluc', 'Quy định nào hết hiệu lực khi thông tư này có hiệu lực?'],
  ['date', 'Văn bản được ký ban hành vào ngày nào?'],
  ['signer', 'Ai chịu trách nhiệm ký ban hành?'],
  ['phamvi', 'Thông tư này điều chỉnh lĩnh vực gì?'],
  ['about', 'Tên gọi đầy đủ của quyết định này là gì?'],
  ['agency', 'Bộ nào ban hành quyết định này?'],
  ['cancu', 'Quyết định này dựa vào những luật nào?'],
  ['thihanh', 'Đơn vị nào có trách nhiệm tổ chức thực hiện quyết định này?'],
  ['doituong', 'Quyết định này áp dụng cho những ai?'],
  ['table', 'Bảng ở phụ lục có mấy cột?'],
  ['phuluc', 'Phụ lục nằm ở trang nào?'],
];

function readDocQuestions() {
  const md = fs.readFileSync(path.join(ROOT, 'docs', 'guides', 'BO_CAU_HOI_CHAT.md'), 'utf8');
  const start = md.indexOf('## Phần A.');
  const end = md.indexOf('## Phần B.');
  const out = [];
  for (const line of md.slice(start, end).split(/\r?\n/)) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    const m = /^`(\w+)`$/.exec(cells[0] || '');
    if (!m || !INTENTS[m[1]]) continue;
    const cell = cells.slice(1).filter((c) => c !== 'Trực tiếp' && c !== 'Theo nghĩa' && c !== 'AI')
      .sort((a, b) => (b.match(/ · /g) || []).length - (a.match(/ · /g) || []).length || b.length - a.length)[0];
    if (!cell) continue;
    for (const part of cell.split(' · ')) {
      const q = part.replace(/\([^)]*\)/g, '').replace(/[“”"]/g, '').trim();
      if (q.length >= 6) out.push([m[1], q]);
    }
  }
  return out;
}

function buildCases() {
  const norm = (t) => generic(t).toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const sampleKeys = new Set(Object.entries(INTENTS).filter(([k]) => !k.startsWith('_'))
    .flatMap(([, list]) => list.map((t) => norm(t))));
  const seen = new Set();
  const cases = [];
  for (const [src, list] of [['tai-lieu', readDocQuestions()], ['soan-tay', EXTRA]]) {
    for (const [expected, q] of list) {
      for (const variant of ['co-dau', 'khong-dau']) {
        const text = variant === 'co-dau' ? q : foldText(q);
        const key = `${expected}|${variant}|${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const inSample = sampleKeys.has(norm(text));
        cases.push({ id: `C${String(cases.length + 1).padStart(3, '0')}`, expected, question: text, nguon: src, dang: variant, trong_mau: inSample });
      }
    }
  }
  return cases;
}

// ---- xếp hạng nhóm: điểm của nhóm = câu mẫu gần nhất (đúng cách detectIntent chấm) ----
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

async function main() {
  // Dùng đúng danh sách câu mẫu của mã chạy thật (đã gồm bản không dấu tự sinh)
  const samples = semantic.SAMPLES;
  const vectors = await semantic.warmUp();
  if (vectors.length !== samples.length) throw new Error('Số vectơ câu mẫu không khớp');
  console.log(`Câu mẫu: ${samples.length}`);
  const cases = buildCases();
  const qv = await semantic.embedCached(cases.map((c) => generic(c.question)));

  const rows = [];
  let different = 0;
  for (const [i, c] of cases.entries()) {
    const best = new Map();
    samples.forEach((s, j) => { const sc = dot(qv[i], vectors[j]); if (!best.has(s.intent) || sc > best.get(s.intent)) best.set(s.intent, sc); });
    const ranked = [...best.entries()].map(([intent, score]) => ({ intent, score })).sort((a, b) => b.score - a.score);
    const [t1, t2] = ranked;
    const predicted = t1.score >= INTENT_MIN ? (t1.intent === 'noidung' ? 'noidung' : t1.intent) : 'KHONG';
    // Đúng: nhóm khớp; câu nội dung đúng khi không bị nhận vào nhóm metadata (noidung hoặc không đủ điểm)
    const ok = c.expected === 'noidung' ? (predicted === 'noidung' || predicted === 'KHONG') : predicted === c.expected;
    rows.push({ ...c, top1: t1.intent, score1: +t1.score.toFixed(4), top2: t2.intent, score2: +t2.score.toFixed(4), margin: +(t1.score - t2.score).toFixed(4), du_diem: t1.score >= INTENT_MIN, du_doan: predicted, dung: ok });
  }
  // đối chiếu với detectIntent thật cho một phần câu: bảo đảm script chấm cùng cách với mã chạy thật
  const probe = rows.filter((_, i) => i % 5 === 0);
  for (const r of probe) {
    const real = await semantic.detectIntent(r.question);
    const mine = r.du_doan === 'noidung' || r.du_doan === 'KHONG' ? null : r.du_doan;
    if ((real || null) !== mine) different += 1;
  }

  const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '—');
  const stat = (list) => `${list.filter((r) => r.dung).length}/${list.length} (${pct(list.filter((r) => r.dung).length, list.length)})`;
  const lạ = rows.filter((r) => !r.trong_mau);
  console.log(`Số câu đo: ${rows.length} (trong mẫu ${rows.length - lạ.length}, chưa nằm trong mẫu ${lạ.length}). Model nhúng: ${process.env.AI_EMBED_MODEL || 'bge-m3'}`);
  console.log(`Đối chiếu với detectIntent thật trên ${probe.length} câu: lệch ${different}`);
  console.log(`Độ đúng chung: ${stat(rows)}`);
  console.log(`  câu trong mẫu: ${stat(rows.filter((r) => r.trong_mau))} (chỉ để tham khảo, đã thuộc bài)`);
  console.log(`  câu chưa trong mẫu: ${stat(lạ)}  <- số chính`);
  console.log(`    có dấu: ${stat(lạ.filter((r) => r.dang === 'co-dau'))} · không dấu: ${stat(lạ.filter((r) => r.dang === 'khong-dau'))}`);
  console.log(`    câu tài liệu: ${stat(lạ.filter((r) => r.nguon === 'tai-lieu'))} · câu soạn tay: ${stat(lạ.filter((r) => r.nguon === 'soan-tay'))}`);

  // ma trận nhầm (chỉ các ô ngoài đường chéo)
  const matrix = {};
  for (const r of lạ) { matrix[r.expected] ??= {}; matrix[r.expected][r.du_doan] = (matrix[r.expected][r.du_doan] || 0) + 1; }
  const wrong = lạ.filter((r) => !r.dung);
  const pairs = {};
  for (const r of wrong) { const k = `${r.expected} -> ${r.du_doan}`; pairs[k] = (pairs[k] || 0) + 1; }
  console.log('\nCác cặp nhầm (câu chưa trong mẫu), nhiều nhất trước:');
  for (const [k, n] of Object.entries(pairs).sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${String(n).padStart(3)}  ${k}`);

  // theo nhóm
  console.log('\nTheo nhóm (câu chưa trong mẫu):');
  const byGroup = {};
  for (const r of lạ) { (byGroup[r.expected] ??= []).push(r); }
  for (const [g, list] of Object.entries(byGroup).sort((a, b) => a[0].localeCompare(b[0]))) console.log(`  ${g.padEnd(11)} ${stat(list)}`);

  // chênh lệch: câu đúng so với câu sai
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
  const okM = lạ.filter((r) => r.dung && r.du_diem).map((r) => r.margin);
  const badM = wrong.filter((r) => r.du_diem).map((r) => r.margin);
  console.log(`\nChênh lệch Top-1 − Top-2 (chỉ câu đủ điểm ≥ ${INTENT_MIN}): trung vị câu đúng ${med(okM).toFixed(3)} (n=${okM.length}), câu sai ${med(badM).toFixed(3)} (n=${badM.length})`);
  console.log(`Câu sai nhưng vẫn đủ điểm (sai mà tự tin): ${wrong.filter((r) => r.du_diem).length}/${wrong.length}`);

  // thử ngưỡng vùng xám: margin < m → chuyển AI (không trả lời cứng). Mất = câu đúng bị chuyển; bắt = câu sai được chuyển
  const sweep = [];
  for (const m of [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.07, 0.1]) {
    const gray = (r) => r.du_diem && r.margin < m;
    const lostRight = lạ.filter((r) => r.dung && r.du_diem && gray(r)).length;
    const caughtWrong = wrong.filter((r) => gray(r)).length;
    sweep.push({ margin_min: m, bat_cau_sai: caughtWrong, mat_cau_dung: lostRight });
  }
  console.log('\nThử ngưỡng chênh lệch (câu chưa trong mẫu): bắt = câu sai được chuyển sang AI, mất = câu đúng bị chuyển oan');
  console.table(sweep);

  if (verbose) {
    console.log('\nCâu sai chi tiết:');
    for (const r of wrong) console.log(`  ${r.id} [${r.expected} -> ${r.du_doan}] ${r.score1}/${r.score2} m=${r.margin} top2=${r.top2}  ${r.question}`);
  }
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'nhan-y-dong.json'), JSON.stringify(rows, null, 2));
    fs.writeFileSync(path.join(outDir, 'nhan-y-ma-tran.json'), JSON.stringify(matrix, null, 2));
    fs.writeFileSync(path.join(outDir, 'nhan-y-nguong.json'), JSON.stringify(sweep, null, 2));
    console.log(`\nĐã ghi 3 tệp vào ${outDir}`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
