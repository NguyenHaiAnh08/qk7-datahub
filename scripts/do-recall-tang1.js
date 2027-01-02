// Đo recall của tầng 1 (xếp hạng từ khoá) trong đường đọc câu của chat, với bộ câu hỏi nhiều cách nói.
// Không gọi model sinh chữ, không cần đăng nhập. Chỉ ĐỌC dữ liệu SQL (DOCUMENT, DOCUMENT_CLAUSE, DOCUMENT_SENTENCE).
// Chạy từ thư mục backend:
//   node ../scripts/do-recall-tang1.js [--bo <tệp.json>] [--nghia] [--khong-ten] [--chi-tiet] [--out kq.json]
//     --nghia      thêm tầng 2 (xếp lại bằng bge-m3 qua Ollama) để đo cả "có nằm trong 6 câu cuối không"
//     --khong-ten  không nối "theo thông tư ..." vào câu hỏi (mặc định có, giống người dùng hỏi trong chat)
//     --chi-tiet   in từng cách hỏi, không chỉ các ca trượt
// Chỉ số: nằm trong 24 câu ứng viên của tầng 1 (POOL_K) · đứng đầu tầng 1 · nằm trong 6 câu cuối sau tầng 2 · tầng 1 đủ tự tin (điểm đầu ≥ MIN_SCORE).
const path = require('path');
const fs = require('fs');
const Module = require('module');
const BACKEND = path.resolve(process.cwd());
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { sql, getPool } = require(path.join(BACKEND, 'src', 'db'));

// Lấy các hàm nội bộ của ai-clause.js mà KHÔNG sửa tệp sản phẩm: biên dịch lại mã nguồn kèm một dòng xuất thêm
function loadClause() {
  const file = path.join(BACKEND, 'src', 'ai-clause.js');
  const src = fs.readFileSync(file, 'utf8') + '\nmodule.exports.__t = { words, contentWords, rerank, POOL_K, TOP_K, MIN_SCORE };\n';
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(src, file);
  return m.exports;
}

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const boFiles = String(val('--bo', path.join(__dirname, 'bo-cau-hoi', 'questions-da-cach-noi-9-tai-lieu.json') + ',' + path.join(__dirname, 'bo-cau-hoi', 'questions-da-cach-noi-mo-rong.json'))).split(',').map((x) => path.resolve(x));
const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

(async () => {
  const dsTaiLieu = [];
  for (const bf of boFiles) {
    const bo = JSON.parse(fs.readFileSync(bf, 'utf8'));
    for (const tl of bo.tai_lieu || [{ van_ban: bo.van_ban, ten_goi: bo.ten_goi, items: bo.items }]) {
      const co = dsTaiLieu.find((x) => x.van_ban === tl.van_ban);
      if (co) co.items.push(...tl.items); else dsTaiLieu.push({ ...tl, items: [...tl.items] });
    }
  }
  const C = loadClause();
  const T = C.__t;
  const pool = await getPool();
  let embed = null;
  if (flag('--nghia')) embed = require(path.join(BACKEND, 'src', 'ai-semantic')).embedCached;

  const rows = [];
  const tomTat = [];
  for (const tl of dsTaiLieu) {
    const docRow = (await pool.request().input('c', sql.NVarChar(100), tl.van_ban)
      .query('SELECT file_id, document_code FROM DOCUMENT WHERE deleted_at IS NULL AND document_code = @c')).recordset[0];
    if (!docRow) { console.log(`Không có tài liệu ${tl.van_ban} (đang hiệu lực) trong SQL, bỏ qua.`); continue; }
    // Tải câu và tên Điều đúng như answerByClauses
    const sentences = (await pool.request().input('f', sql.VarChar(50), docRow.file_id)
      .query(`SELECT s.sent_no, s.page_no, s.page_end, s.text, c.path FROM DOCUMENT_SENTENCE s
              JOIN DOCUMENT_CLAUSE c ON c.file_id = s.file_id AND c.seq = s.clause_seq
              WHERE s.file_id = @f ORDER BY s.sent_no`)).recordset;
    const heads = (await pool.request().input('f', sql.VarChar(50), docRow.file_id)
      .query("SELECT path, LEFT(content, 110) AS head FROM DOCUMENT_CLAUSE WHERE file_id = @f AND level = 'dieu'")).recordset;
    const titleOf = new Map(heads.map((h) => [h.path, String(h.head).replace(/^Điều\s*\d+[a-z]?\s*[.:]\s*/u, '')]));
    for (const s of sentences) {
      const parts = s.path.split(' > ');
      const at = parts.findIndex((x) => /^Điều /.test(x));
      s.title = at >= 0 ? titleOf.get(parts.slice(0, at + 1).join(' > ')) || '' : '';
      s.titleWords = [...new Set(T.contentWords(s.title))];
    }
    const foldedText = sentences.map((s) => fold(s.text));
    tomTat.push(`${docRow.document_code}: ${sentences.length} câu`);

    for (const item of tl.items) {
      const anchors = item.neo.map(fold);
      const gold = new Set(sentences.filter((_, i) => anchors.some((a) => foldedText[i].includes(a))).map((s) => s.sent_no));
      for (const h of item.hoi) {
        const q = flag('--khong-ten') ? h.q : `${h.q} ${tl.ten_goi}`;
        const row = { vb: tl.van_ban, id: item.id, chu_de: item.chu_de, kieu: h.kieu, q, gold: gold.size, hang: null, trongPool: false, dau: false, tuTin: false, trong6: null, hang6: null };
        if (!gold.size) { row.loi = 'KHÔNG CÓ CÂU NÀO CHỨA ĐÁP ÁN (kiểm tra neo)'; rows.push(row); continue; }
        const ranked = C.rankSentences(sentences, q);
        row.tuTin = ranked.length > 0 && ranked[0].score >= T.MIN_SCORE;
        const idx = ranked.findIndex((s) => gold.has(s.sent_no));
        row.hang = idx >= 0 ? idx + 1 : null;
        row.trongPool = idx >= 0 && idx < T.POOL_K;
        row.dau = idx === 0;
        row.diemDau = ranked.length ? Math.round(ranked[0].score * 10) / 10 : 0;
        if (embed && ranked.length) {
          try {
            const picked = await T.rerank(ranked.slice(0, T.POOL_K), q, embed);
            const j = picked.findIndex((s) => gold.has(s.sent_no));
            row.trong6 = j >= 0 && j < T.TOP_K;
            row.hang6 = j >= 0 ? j + 1 : null;
          } catch (err) { row.trong6 = null; row.loi = `tầng 2 lỗi: ${err.message}`; }
        }
        row.dauTop = ranked.slice(0, 1).map((s) => `S${s.sent_no} ${s.path.replace(/^Chương \d+ > /, '')}: ${s.text.slice(0, 60)}`)[0] || '';
        rows.push(row);
      }
    }
  }

  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}% (${a}/${b})` : '—');
  const hop = rows.filter((r) => r.gold > 0);
  console.log(`\n${tomTat.join(' · ')}\n${new Set(rows.map((r) => r.id)).size} câu chuẩn · ${rows.length} cách hỏi · ${flag('--khong-ten') ? 'không nối tên văn bản' : 'có nối tên văn bản'}${embed ? ' · có tầng 2' : ''}\n`);
  const bucket = (name, f) => {
    const g = hop.filter(f);
    const line = [name.padEnd(12), `trong ${T.POOL_K} câu tầng 1: ${pct(g.filter((r) => r.trongPool).length, g.length)}`.padEnd(40),
      `đứng đầu: ${pct(g.filter((r) => r.dau).length, g.length)}`.padEnd(26), `điểm đầu ≥ ${T.MIN_SCORE}: ${pct(g.filter((r) => r.tuTin).length, g.length)}`.padEnd(30)];
    if (embed) line.push(`trong ${T.TOP_K} câu cuối: ${pct(g.filter((r) => r.trong6).length, g.length)}`);
    console.log(line.join(' '));
  };
  console.log('--- Theo kiểu cách hỏi ---');
  ['goc', 'nguoi', 'khong-dau', 'dong-nghia', 'dao'].forEach((k) => bucket(k, (r) => r.kieu === k));
  console.log('--- Theo tài liệu ---');
  for (const tl of dsTaiLieu) bucket(tl.van_ban.slice(0, 12), (r) => r.vb === tl.van_ban);
  console.log('--- Tổng ---');
  bucket('tất cả', () => true);
  console.log('\n--- Theo câu chuẩn (trong tầng 1 / số cách hỏi) ---');
  for (const tl of dsTaiLieu) for (const item of tl.items) {
    const g = hop.filter((r) => r.vb === tl.van_ban && r.id === item.id);
    console.log(`${item.id} ${tl.van_ban.slice(0, 10).padEnd(10)} ${item.chu_de.padEnd(36)} ${g.filter((r) => r.trongPool).length}/${g.length}${embed ? `  cuối${T.TOP_K}: ${g.filter((r) => r.trong6).length}/${g.length}` : ''}${g.length ? '' : '  (không có câu đáp án — sửa neo)'}`);
  }
  const miss = rows.filter((r) => r.loi || !r.trongPool || (embed && !r.trong6));
  console.log(`\n--- Ca trượt (${miss.length}) ---`);
  for (const r of (flag('--chi-tiet') ? rows : miss)) {
    console.log(`${r.id} [${r.kieu}] ${r.q}\n   hạng tầng 1: ${r.hang ?? 'không có'}${embed ? ` · hạng sau tầng 2: ${r.hang6 ?? 'ngoài 24'}` : ''} · điểm đầu: ${r.diemDau}${r.loi ? ` · ${r.loi}` : ''}\n   câu đứng đầu: ${r.dauTop || '(không có)'}`);
  }
  if (val('--out', null)) { fs.writeFileSync(path.resolve(val('--out')), JSON.stringify(rows, null, 2)); console.log(`\nĐã ghi ${val('--out')}`); }
  process.exit(0);
})().catch((err) => { console.error('Lỗi:', err.message); process.exit(1); });
