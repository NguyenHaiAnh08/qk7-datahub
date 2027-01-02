// Nhúng (hoặc nạp sẵn) vectơ từng câu vào bảng DOCUMENT_SENTENCE_VEC. Chạy từ thư mục backend:
//   node ../scripts/nhung-vector-cau.js                    nhúng các câu chưa có vectơ của mọi văn bản còn hiệu lực (qua Ollama, chậm: ~4 câu/giây trên CPU)
//   node ../scripts/nhung-vector-cau.js --nap-tu cache.json nạp vectơ đã nhúng sẵn (cache của do-vector-cau.js: mã văn bản -> mảng vectơ theo sent_no)
//   --tai-lieu a,b   chỉ các mã văn bản này     --kiem-tra   chỉ đếm số câu / số vectơ, không ghi
// Chỉ ghi bảng DOCUMENT_SENTENCE_VEC (tự tạo nếu chưa có). Không sửa DOCUMENT_SENTENCE.
const path = require('path');
const fs = require('fs');
const BACKEND = path.resolve(process.cwd());
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { sql, getPool } = require(path.join(BACKEND, 'src', 'db'));
const V = require(path.join(BACKEND, 'src', 'ai-sentence-vec'));
const { embedRaw } = require(path.join(BACKEND, 'src', 'ai-semantic'));

const args = process.argv.slice(2);
const val = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);

(async () => {
  const pool = await getPool();
  const only = val('--tai-lieu', null) ? String(val('--tai-lieu')).split(',').map((s) => s.trim()) : null;
  const docs = (await pool.request().query(`SELECT file_id, document_code FROM DOCUMENT WHERE deleted_at IS NULL AND file_id IN (SELECT DISTINCT file_id FROM DOCUMENT_SENTENCE)`)).recordset
    .filter((d) => !only || only.includes(d.document_code));
  const napTu = val('--nap-tu', null) ? JSON.parse(fs.readFileSync(path.resolve(val('--nap-tu')), 'utf8')) : null;
  const model = process.env.AI_EMBED_MODEL || 'bge-m3';
  for (const d of docs) {
    const t0 = Date.now();
    if (args.includes('--kiem-tra')) {
      const r = (await pool.request().input('f', sql.VarChar(50), d.file_id).query(`SELECT (SELECT COUNT(*) FROM DOCUMENT_SENTENCE WHERE file_id=@f) n, (SELECT COUNT(*) FROM DOCUMENT_SENTENCE_VEC WHERE file_id=@f) nv`).catch(() => ({ recordset: [{ n: '?', nv: 'chưa có bảng' }] }))).recordset[0];
      console.log(`${d.document_code}: ${r.n} câu, ${r.nv} vectơ`);
      continue;
    }
    if (napTu) {
      const vecs = napTu[d.document_code];
      const sentences = (await pool.request().input('f', sql.VarChar(50), d.file_id)
        .query(`SELECT s.sent_no, s.text, c.path FROM DOCUMENT_SENTENCE s JOIN DOCUMENT_CLAUSE c ON c.file_id=s.file_id AND c.seq=s.clause_seq WHERE s.file_id=@f ORDER BY s.sent_no`)).recordset;
      if (!vecs || vecs.length !== sentences.length) { console.log(`${d.document_code}: bỏ qua (cache ${vecs ? vecs.length : 'không có'} / ${sentences.length} câu)`); continue; }
      await pool.request().query(`IF OBJECT_ID(N'dbo.DOCUMENT_SENTENCE_VEC', N'U') IS NULL CREATE TABLE dbo.DOCUMENT_SENTENCE_VEC (file_id VARCHAR(50) NOT NULL, sent_hash CHAR(40) NOT NULL, model VARCHAR(60) NOT NULL, vec VARBINARY(8000) NOT NULL, created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(), CONSTRAINT PK_DOCUMENT_SENTENCE_VEC PRIMARY KEY (file_id, sent_hash))`);
      let n = 0;
      for (let i = 0; i < sentences.length; i += 1) {
        const r = await pool.request().input('f', sql.VarChar(50), d.file_id).input('h', sql.Char(40), V.hashOf(sentences[i]))
          .input('m', sql.VarChar(60), model).input('v', sql.VarBinary(8000), V.encode(vecs[i]))
          .query(`IF NOT EXISTS (SELECT 1 FROM DOCUMENT_SENTENCE_VEC WHERE file_id=@f AND sent_hash=@h) BEGIN INSERT INTO DOCUMENT_SENTENCE_VEC (file_id, sent_hash, model, vec) VALUES (@f,@h,@m,@v) SELECT 1 AS ins END ELSE SELECT 0 AS ins`);
        n += r.recordset[0].ins;
      }
      console.log(`${d.document_code}: nạp ${n}/${sentences.length} vectơ (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    } else {
      const r = await V.embedMissing({ pool, sql }, d.file_id, embedRaw, { pauseMs: 0 });
      console.log(`${d.document_code}: nhúng ${r.embedded}/${r.sentences} câu, bỏ ${r.removed} cũ (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    }
  }
  process.exit(0);
})().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
