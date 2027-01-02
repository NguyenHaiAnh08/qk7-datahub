// Bước 1 của phép đo reranker: xuất 24 câu ứng viên của từng câu hỏi (đúng như chat chọn) kèm điểm cosine bge-m3 và đáp án chuẩn.
// Bước 2 (Python): scripts/do-reranker-cham.py chấm điểm bằng bge-reranker-v2-m3 và so Recall@1/@3/@6. Chỉ ĐỌC SQL.
//   Chạy từ backend:  node ../scripts/do-reranker-xuat.js <tệp-ra.json>
const path = require('path');
const fs = require('fs');
const B = process.cwd();
require(path.join(B, 'node_modules', 'dotenv')).config({ path: path.join(B, '.env') });
const { sql, getPool } = require(path.join(B, 'src', 'db'));
const C = require(path.join(B, 'src', 'ai-clause'));
const V = require(path.join(B, 'src', 'ai-sentence-vec'));
const { embedCached } = require(path.join(B, 'src', 'ai-semantic'));
const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const bank = [];
for (const n of ['9-tai-lieu', 'mo-rong', 'bo-sung']) {
  for (const t of JSON.parse(fs.readFileSync(path.join(B, '..', 'scripts', 'bo-cau-hoi', `questions-da-cach-noi-${n}.json`), 'utf8')).tai_lieu) {
    const c = bank.find((x) => x.van_ban === t.van_ban);
    if (c) c.items.push(...t.items); else bank.push({ ...t, items: [...t.items] });
  }
}
(async () => {
  const pool = await getPool();
  const out = [];
  for (const tl of bank) {
    const d = (await pool.request().input('c', sql.NVarChar(100), tl.van_ban).query('SELECT file_id FROM DOCUMENT WHERE deleted_at IS NULL AND document_code=@c')).recordset[0];
    if (!d) continue;
    const s = (await pool.request().input('f', sql.VarChar(50), d.file_id).query('SELECT s.sent_no,s.page_no,s.text,c.path FROM DOCUMENT_SENTENCE s JOIN DOCUMENT_CLAUSE c ON c.file_id=s.file_id AND c.seq=s.clause_seq WHERE s.file_id=@f ORDER BY s.sent_no')).recordset;
    const h = (await pool.request().input('f', sql.VarChar(50), d.file_id).query("SELECT path,LEFT(content,110) head FROM DOCUMENT_CLAUSE WHERE file_id=@f AND level='dieu'")).recordset;
    const T = new Map(h.map((y) => [y.path, String(y.head).replace(/^Điều\s*\d+[a-z]?\s*[.:]\s*/u, '')]));
    for (const x of s) { const p = x.path.split(' > '); const a = p.findIndex((z) => /^Điều /.test(z)); x.title = a >= 0 ? T.get(p.slice(0, a + 1).join(' > ')) || '' : ''; x.titleWords = [...new Set(fold(x.title).split(' ').filter((w) => w.length >= 2))]; }
    const vm = await V.loadVectors(pool, sql, d.file_id, s);
    for (const it of tl.items) {
      const an = it.neo.map(fold);
      const gold = s.filter((x) => an.some((a) => fold(x.text).includes(a))).map((x) => x.sent_no);
      if (!gold.length) continue;
      for (const q of it.hoi) {
        const sq = V.expandAbbrev(q.q);
        const sel = await C.selectCandidates({ sentences: s, question: sq, vecMap: V.hasDiacritics(q.q) ? vm : null, embed: embedCached });
        if (!sel.pool.length) continue;
        let cos = null;
        if (sel.vecMap) {
          const [qv] = await embedCached([sq]);
          cos = sel.pool.map((c) => (sel.vecMap.get(c.sent_no) ? V.dot(qv, sel.vecMap.get(c.sent_no)) : 0) + c.score * 0.02);
        }
        const base = (await C.rerank(sel.pool, sq, embedCached, sel.vecMap ? (c) => sel.vecMap.get(c.sent_no) : null)).map((x) => x.sent_no);
        out.push({ vb: tl.van_ban, id: it.id, kieu: q.kieu, q: q.q, gold, base6: base,
          cands: sel.pool.map((c, i) => ({ no: c.sent_no, text: `${c.path}: ${c.text}`.slice(0, 600), cos: cos ? cos[i] : null, kw: c.score })) });
      }
    }
  }
  fs.writeFileSync(path.resolve(process.argv[2]), JSON.stringify(out));
  console.log('Đã xuất', out.length, 'câu');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
