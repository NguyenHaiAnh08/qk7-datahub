// Thử nhúng vector từng câu (bge-m3) cho vài tài liệu, đo tốc độ nhúng thật và so 3 cách xếp hạng:
//   từ khoá (hiện tại) · vector · gộp hạng RRF. Có thêm câu hỏi ÂM TÍNH (văn bản không nêu) để xem điểm cosine nhóm đúng và nhóm âm tính.
// Chỉ ĐỌC SQL, vector giữ trong bộ nhớ (tuỳ chọn --cache <tệp> để dùng lại). Không ghi vào SQL, không sửa mã sản phẩm.
// Chạy từ thư mục backend:
//   node ../scripts/do-vector-cau.js [--tai-lieu 216/2026/TT-BQP,5997/TSQS-QHNT] [--bo a.json,b.json (mặc định: bộ 9 tài liệu + bộ mở rộng)] [--lo 16] [--cache tệp.json] [--out kq.json]
const path = require('path');
const fs = require('fs');
const Module = require('module');
const BACKEND = path.resolve(process.cwd());
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { sql, getPool } = require(path.join(BACKEND, 'src', 'db'));
const { embedCached } = require(path.join(BACKEND, 'src', 'ai-semantic'));

function loadClause() {
  const file = path.join(BACKEND, 'src', 'ai-clause.js');
  const src = fs.readFileSync(file, 'utf8') + '\nmodule.exports.__t = { contentWords, POOL_K, TOP_K, MIN_SCORE };\n';
  const m = new Module(file, module);
  m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(src, file);
  return m.exports;
}

const args = process.argv.slice(2);
const val = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]; return s; };
const pctl = (arr, p) => { if (!arr.length) return NaN; const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(3) : '—');

// Câu hỏi âm tính lấy từ scripts/bo-cau-hoi/cau-am-tinh.json ('xa' áp cho mọi tài liệu, 'gan' theo tài liệu)
const AM = JSON.parse(fs.readFileSync(path.join(__dirname, 'bo-cau-hoi', 'cau-am-tinh.json'), 'utf8'));
const amTinhCua = (code) => [...AM.xa.map((q) => ({ kieu: 'xa', q })), ...((AM.gan[code] || []).map((q) => ({ kieu: 'gan', q })))];

(async () => {
  const docs = String(val('--tai-lieu', '216/2026/TT-BQP,65/2026/VBHN-NĐ-BQP,5041/QĐ-BQP,159/2026/TT-BQP,137/2026/TT-BQP,56/2026/VBHN-NĐ-BQP,5834/QĐ-BQP,5997/TSQS-QHNT,14/2026/NĐ-CP')).split(',').map((s) => s.trim());
  const bankFiles = String(val('--bo', path.join(__dirname, 'bo-cau-hoi', 'questions-da-cach-noi-9-tai-lieu.json') + ',' + path.join(__dirname, 'bo-cau-hoi', 'questions-da-cach-noi-mo-rong.json') + ',' + path.join(__dirname, 'bo-cau-hoi', 'questions-da-cach-noi-bo-sung.json'))).split(',');
  const bank = {}; // van_ban -> items
  for (const bf of bankFiles) {
    const bo = JSON.parse(fs.readFileSync(path.resolve(bf), 'utf8'));
    for (const tl of bo.tai_lieu || [{ van_ban: bo.van_ban, items: bo.items }]) (bank[tl.van_ban] ||= []).push(...tl.items);
  }
  const C = loadClause(); const T = C.__t;
  const pool = await getPool();
  const cacheFile = val('--cache', null);
  const cache = cacheFile && fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
  const lo = Number(val('--lo', 16));
  const nhan = []; // mọi câu hỏi kèm nhãn
  const ketQua = { nhung: [], hoi: [] };

  for (const code of docs) {
    const d = (await pool.request().input('c', sql.NVarChar(100), code).query('SELECT file_id FROM DOCUMENT WHERE deleted_at IS NULL AND document_code=@c')).recordset[0];
    if (!d) { console.log(`Không có ${code}`); continue; }
    const sentences = (await pool.request().input('f', sql.VarChar(50), d.file_id)
      .query(`SELECT s.sent_no, s.text, c.path FROM DOCUMENT_SENTENCE s JOIN DOCUMENT_CLAUSE c ON c.file_id=s.file_id AND c.seq=s.clause_seq WHERE s.file_id=@f ORDER BY s.sent_no`)).recordset;
    const heads = (await pool.request().input('f', sql.VarChar(50), d.file_id).query("SELECT path, LEFT(content,110) AS head FROM DOCUMENT_CLAUSE WHERE file_id=@f AND level='dieu'")).recordset;
    const titleOf = new Map(heads.map((h) => [h.path, String(h.head).replace(/^Điều\s*\d+[a-z]?\s*[.:]\s*/u, '')]));
    for (const s of sentences) {
      const parts = s.path.split(' > ');
      const at = parts.findIndex((x) => /^Điều /.test(x));
      s.title = at >= 0 ? titleOf.get(parts.slice(0, at + 1).join(' > ')) || '' : '';
      s.titleWords = [...new Set(C.__t.contentWords(s.title))];
    }

    // 1) Nhúng vector từng câu (cùng dạng chữ với bước xếp lại hiện tại: "đường dẫn: câu", cắt 600 ký tự)
    const texts = sentences.map((c) => `${c.path}: ${c.text}`.slice(0, 600));
    let vecs = cache[code] && cache[code].length === sentences.length ? cache[code] : null;
    if (!vecs) {
      vecs = [];
      const t0 = Date.now(); const lanTg = [];
      for (let i = 0; i < texts.length; i += lo) {
        const a = Date.now();
        const v = await embedCached(texts.slice(i, i + lo));
        lanTg.push(Date.now() - a);
        vecs.push(...v);
      }
      const ms = Date.now() - t0;
      const kyTu = texts.reduce((n, t) => n + t.length, 0);
      ketQua.nhung.push({ code, cau: sentences.length, giay: +(ms / 1000).toFixed(1), cauMoiGiay: +(sentences.length / (ms / 1000)).toFixed(2), kyTuTB: Math.round(kyTu / sentences.length), lo, loMax: Math.max(...lanTg), loMin: Math.min(...lanTg), chieu: vecs[0].length, MB: +(sentences.length * vecs[0].length * 4 / 1048576).toFixed(2) });
      cache[code] = vecs;
    }

    // 2) Câu hỏi: đúng (có đáp án) và âm tính
    const hoi = [];
    for (const item of bank[code] || []) {
      const anchors = item.neo.map(fold);
      const gold = new Set(sentences.filter((s) => anchors.some((a) => fold(s.text).includes(a))).map((s) => s.sent_no));
      if (!gold.size) continue;
      for (const h of item.hoi) hoi.push({ loai: 'dung', kieu: h.kieu, q: h.q, id: item.id, gold });
    }
    for (const h of amTinhCua(code)) hoi.push({ loai: 'am', kieu: h.kieu, q: h.q, id: '-', gold: new Set() });
    const qv = await embedCached(hoi.map((h) => h.q));

    for (let k = 0; k < hoi.length; k += 1) {
      const h = hoi[k];
      const lex = require(path.join(BACKEND, 'src', 'ai-clause.js')).rankSentences(sentences, h.q);
      const lexRank = new Map(lex.map((s, i) => [s.sent_no, i + 1]));
      const cos = sentences.map((s, i) => ({ no: s.sent_no, c: dot(qv[k], vecs[i]) })).sort((a, b) => b.c - a.c);
      const vecRank = new Map(cos.map((x, i) => [x.no, i + 1]));
      const RRF = 60, BIG = sentences.length + 1;
      const fused = sentences.map((s) => ({ no: s.sent_no, v: 1 / (RRF + (lexRank.get(s.sent_no) || BIG)) + 1 / (RRF + vecRank.get(s.sent_no)) }))
        .sort((a, b) => b.v - a.v);
      const fusedRank = new Map(fused.map((x, i) => [x.no, i + 1]));
      const best = (m) => (h.gold.size ? Math.min(...[...h.gold].map((g) => m.get(g) || BIG)) : null);
      ketQua.hoi.push({
        code, id: h.id, loai: h.loai, kieu: h.kieu, q: h.q,
        hangTuKhoa: best(lexRank), hangVector: best(vecRank), hangGop: best(fusedRank),
        cosTop1: cos[0].c, cosTop2: cos[1].c, cosGold: h.gold.size ? Math.max(...[...h.gold].map((g) => cos.find((x) => x.no === g).c)) : null,
        topVectorLaDung: h.gold.size ? h.gold.has(cos[0].no) : null,
        topVector: `S${cos[0].no} ${sentences.find((s) => s.sent_no === cos[0].no).text.slice(0, 70)}`
      });
    }
  }
  if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(cache));

  // ---- Báo cáo ----
  console.log('\n=== TỐC ĐỘ NHÚNG (bge-m3 qua Ollama, CPU) ===');
  if (!ketQua.nhung.length) console.log('(dùng vector đã lưu trong --cache, không nhúng lại)');
  for (const n of ketQua.nhung) console.log(`${n.code}: ${n.cau} câu trong ${n.giay} s = ${n.cauMoiGiay} câu/giây · dài TB ${n.kyTuTB} ký tự · lô ${n.lo}: nhanh nhất ${n.loMin} ms, chậm nhất ${n.loMax} ms · vector ${n.chieu} chiều = ${n.MB} MB`);
  const tong = ketQua.nhung.reduce((a, n) => ({ c: a.c + n.cau, s: a.s + n.giay }), { c: 0, s: 0 });
  if (tong.c) console.log(`Tổng: ${tong.c} câu / ${tong.s.toFixed(1)} s. Suy ra 9 tài liệu (~6.200 câu): khoảng ${Math.round((6200 / (tong.c / tong.s)) / 60)} phút.`);

  const dung = ketQua.hoi.filter((r) => r.loai === 'dung');
  const am = ketQua.hoi.filter((r) => r.loai === 'am');
  const pc = (a, b) => (b ? `${Math.round((100 * a) / b)}% (${a}/${b})` : '—');
  console.log(`\n=== RECALL (${dung.length} câu hỏi có đáp án, ${[...new Set(dung.map((r) => r.code))].join(' + ')}) ===`);
  const dong = (ten, f) => {
    const g = dung.filter(f);
    const h = (key, k) => g.filter((r) => r[key] <= k).length;
    console.log(`${ten.padEnd(12)} ${String(g.length).padStart(3)} câu | từ khoá: @24 ${pc(h('hangTuKhoa', 24), g.length)} @6 ${pc(h('hangTuKhoa', 6), g.length)} @1 ${pc(h('hangTuKhoa', 1), g.length)} | vector: @24 ${pc(h('hangVector', 24), g.length)} @6 ${pc(h('hangVector', 6), g.length)} @1 ${pc(h('hangVector', 1), g.length)} | gộp RRF: @24 ${pc(h('hangGop', 24), g.length)} @6 ${pc(h('hangGop', 6), g.length)} @1 ${pc(h('hangGop', 1), g.length)}`);
  };
  dong('tất cả', () => true);
  dong('CÓ DẤU', (r) => r.kieu !== 'khong-dau');
  for (const k of [...new Set(dung.map((r) => r.kieu))]) dong(k, (r) => r.kieu === k);
  for (const code of docs) dong(code.slice(0, 12), (r) => r.code === code);

  console.log('\n=== ĐIỂM COSINE (câu có điểm cao nhất theo vector) ===');
  const ph = (ten, arr) => console.log(`${ten.padEnd(34)} n=${String(arr.length).padStart(3)}  min ${f2(Math.min(...arr))}  p25 ${f2(pctl(arr, 0.25))}  trung vị ${f2(pctl(arr, 0.5))}  p75 ${f2(pctl(arr, 0.75))}  max ${f2(Math.max(...arr))}`);
  ph('Câu ĐÚNG: cosine của câu đáp án', dung.map((r) => r.cosGold));
  ph('Câu ĐÚNG: cosine top 1', dung.map((r) => r.cosTop1));
  ph('Câu ĐÚNG: top1 - top2', dung.map((r) => r.cosTop1 - r.cosTop2));
  ph('ÂM TÍNH (tất cả): cosine top 1', am.map((r) => r.cosTop1));
  ph('ÂM TÍNH xa chủ đề: cosine top 1', am.filter((r) => r.kieu === 'xa').map((r) => r.cosTop1));
  ph('ÂM TÍNH gần chủ đề: cosine top 1', am.filter((r) => r.kieu === 'gan').map((r) => r.cosTop1));
  ph('ÂM TÍNH (tất cả): top1 - top2', am.map((r) => r.cosTop1 - r.cosTop2));
  console.log('\nThử đặt ngưỡng cosine top 1 (trả lời nếu top 1 ≥ ngưỡng):');
  for (const t of [0.40, 0.45, 0.50, 0.55, 0.60, 0.65]) {
    const giuDung = dung.filter((r) => r.cosTop1 >= t).length;
    const chanAm = am.filter((r) => r.cosTop1 < t).length;
    console.log(`  ≥ ${t.toFixed(2)}: giữ lại ${pc(giuDung, dung.length)} câu đúng · chặn được ${pc(chanAm, am.length)} câu âm tính (xa: ${pc(am.filter((r) => r.kieu === 'xa' && r.cosTop1 < t).length, am.filter((r) => r.kieu === 'xa').length)}, gần: ${pc(am.filter((r) => r.kieu === 'gan' && r.cosTop1 < t).length, am.filter((r) => r.kieu === 'gan').length)})`);
  }
  console.log(`\nTop 1 theo vector đúng là câu đáp án: ${pc(dung.filter((r) => r.topVectorLaDung).length, dung.length)}`);

  console.log('\n=== CÂU ÂM TÍNH: câu vector chọn ===');
  for (const r of am) console.log(`[${r.kieu}] cos ${f2(r.cosTop1)} (cách top2 ${f2(r.cosTop1 - r.cosTop2)}) ${r.q}\n     → ${r.topVector}`);

  const roi = dung.filter((r) => r.hangGop > 24 || r.hangTuKhoa > 24);
  console.log(`\n=== Câu ĐÚNG mà từ khoá hoặc gộp RRF vẫn ngoài 24 (${roi.length}) — hạng: từ khoá / vector / gộp ===`);
  for (const r of roi) console.log(`${r.id} [${r.kieu}] ${r.q}\n     ${r.hangTuKhoa} / ${r.hangVector} / ${r.hangGop}`);
  if (val('--out', null)) fs.writeFileSync(path.resolve(val('--out')), JSON.stringify(ketQua, null, 2));
  process.exit(0);
})().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
