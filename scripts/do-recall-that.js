// Đo recall "thật": chạy đúng hàm chọn câu của chat (selectCandidates + rerank, vectơ câu đọc từ SQL, mở rộng viết tắt, rẽ nhánh có dấu/không dấu).
// So với mốc từ khoá cũ (rankSentences cắt 24 + rerank không vectơ lưu sẵn). Cần Ollama chạy (nhúng câu hỏi). Chỉ ĐỌC SQL.
// Chạy từ backend:  node ../scripts/do-recall-that.js [--khong-ten] [--out kq.json] [--bo a.json,b.json]
const path = require('path');
const fs = require('fs');
const BACKEND = path.resolve(process.cwd());
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { sql, getPool } = require(path.join(BACKEND, 'src', 'db'));
const clause = require(path.join(BACKEND, 'src', 'ai-clause'));
const V = require(path.join(BACKEND, 'src', 'ai-sentence-vec'));
const { embedCached } = require(path.join(BACKEND, 'src', 'ai-semantic'));
const { foldText } = require(path.join(BACKEND, 'src', 'doc-code'));

const args = process.argv.slice(2);
const val = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const bankFiles = String(val('--bo', ['9-tai-lieu', 'mo-rong', 'bo-sung'].map((n) => path.join(__dirname, 'bo-cau-hoi', `questions-da-cach-noi-${n}.json`)).join(','))).split(',');
const words = (t) => foldText(t).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const STOP_LEN = 2;

(async () => {
  const pool = await getPool();
  const bank = [];
  for (const bf of bankFiles) for (const tl of JSON.parse(fs.readFileSync(path.resolve(bf), 'utf8')).tai_lieu) {
    const co = bank.find((x) => x.van_ban === tl.van_ban);
    if (co) co.items.push(...tl.items); else bank.push({ ...tl, items: [...tl.items] });
  }
  const rows = [];
  for (const tl of bank) {
    const d = (await pool.request().input('c', sql.NVarChar(100), tl.van_ban).query('SELECT file_id FROM DOCUMENT WHERE deleted_at IS NULL AND document_code=@c')).recordset[0];
    if (!d) continue;
    const sentences = (await pool.request().input('f', sql.VarChar(50), d.file_id)
      .query(`SELECT s.sent_no, s.page_no, s.page_end, s.text, c.path FROM DOCUMENT_SENTENCE s JOIN DOCUMENT_CLAUSE c ON c.file_id=s.file_id AND c.seq=s.clause_seq WHERE s.file_id=@f ORDER BY s.sent_no`)).recordset;
    const heads = (await pool.request().input('f', sql.VarChar(50), d.file_id).query("SELECT path, LEFT(content,110) AS head FROM DOCUMENT_CLAUSE WHERE file_id=@f AND level='dieu'")).recordset;
    const titleOf = new Map(heads.map((h) => [h.path, String(h.head).replace(/^Điều\s*\d+[a-z]?\s*[.:]\s*/u, '')]));
    const stop = null; void stop;
    for (const s of sentences) {
      const parts = s.path.split(' > ');
      const at = parts.findIndex((x) => /^Điều /.test(x));
      s.title = at >= 0 ? titleOf.get(parts.slice(0, at + 1).join(' > ')) || '' : '';
      s.titleWords = [...new Set(words(s.title).filter((w) => w.length >= STOP_LEN))]; // gần đúng contentWords: đủ cho điểm cộng tên Điều
    }
    const vecMap = await V.loadVectors(pool, sql, d.file_id, sentences);
    const folded = sentences.map((s) => fold(s.text));
    for (const item of tl.items) {
      const anchors = item.neo.map(fold);
      const gold = new Set(sentences.filter((_, i) => anchors.some((a) => folded[i].includes(a))).map((s) => s.sent_no));
      if (!gold.size) continue;
      for (const h of item.hoi) {
        const q = args.includes('--khong-ten') || true ? h.q : `${h.q} ${tl.ten_goi}`;
        const searchQ = V.expandAbbrev(q);
        // mốc cũ: từ khoá + xếp lại không vectơ lưu sẵn
        const ranked = clause.rankSentences(sentences, searchQ);
        const oldPool = ranked.slice(0, 24);
        const oldTop = await clause.rerank(oldPool, searchQ, embedCached);
        // mới: đúng hàm của chat
        const sel = await clause.selectCandidates({ sentences, question: searchQ, vecMap, embed: embedCached });
        const newTop = await clause.rerank(sel.pool, searchQ, embedCached, sel.vecMap ? (c) => sel.vecMap.get(c.sent_no) : null);
        const hit = (arr, k) => arr.slice(0, k).some((x) => gold.has(x.sent_no));
        rows.push({ vb: tl.van_ban, id: item.id, kieu: h.kieu, q, dau: V.hasDiacritics(q), mode: sel.mode,
          cu24: hit(oldPool, 24), cu6: hit(oldTop, 6), cu1: hit(oldTop, 1), moi24: hit(sel.pool, 24), moi6: hit(newTop, 6), moi1: hit(newTop, 1) });
      }
    }
  }
  const pc = (n, m) => (m ? `${Math.round((100 * n) / m)}% (${n}/${m})` : '—');
  const line = (ten, f) => {
    const g = rows.filter(f);
    const c = (k) => g.filter((r) => r[k]).length;
    console.log(`${ten.padEnd(12)} ${String(g.length).padStart(3)} câu | CŨ @24 ${pc(c('cu24'), g.length)} @6 ${pc(c('cu6'), g.length)} @1 ${pc(c('cu1'), g.length)} | MỚI @24 ${pc(c('moi24'), g.length)} @6 ${pc(c('moi6'), g.length)} @1 ${pc(c('moi1'), g.length)}`);
  };
  console.log(`\nCũ = từ khoá cắt 24 rồi xếp lại bge-m3 (không dùng vectơ lưu sẵn). Mới = đúng hàm selectCandidates + rerank của chat. Không nối tên văn bản.`);
  line('TẤT CẢ', () => true);
  line('CÓ DẤU', (r) => r.dau);
  line('KHÔNG DẤU', (r) => !r.dau);
  for (const k of [...new Set(rows.map((r) => r.kieu))]) line(k, (r) => r.kieu === k);
  for (const tl of bank) line(tl.van_ban.slice(0, 12), (r) => r.vb === tl.van_ban);
  const roi = rows.filter((r) => !r.moi24 || !r.moi6);
  console.log(`\nCòn trượt ở bản MỚI (@24 hoặc @6): ${roi.length}`);
  for (const r of roi) console.log(`  ${r.id} [${r.kieu}${r.dau ? '' : ', không dấu'}] ${r.moi24 ? '' : '(ngoài 24) '}${r.q}`);
  if (val('--out', null)) fs.writeFileSync(path.resolve(val('--out')), JSON.stringify(rows, null, 2));
  process.exit(0);
})().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
