'use strict';
// ============================================================
// ai-sentence-vec.js — Vectơ (bge-m3) cho từng câu của văn bản, lưu SQL, dùng để tìm câu theo nghĩa.
//  Bảng DOCUMENT_SENTENCE_VEC(file_id, sent_hash, model, vec) — khoá theo BĂM NỘI DUNG câu, không theo sent_no,
//  vì saveTree xoá rồi ghi lại cả DOCUMENT_SENTENCE; câu không đổi thì vectơ cũ vẫn dùng được, không nhúng lại.
//  Nhúng chạy NỀN, từng lô nhỏ, nghỉ giữa các lô để chat và đăng nhập không bị chặn (AI_SENTENCE_VEC=off để tắt).
//  Chỉ ĐỌC trong phạm vi MỘT văn bản đã qua kiểm quyền (answerByClauses); không có đường API nào trả vectơ ra ngoài.
// ============================================================
const crypto = require('crypto');
const { ollamaNgoai } = require('./ollama-ngoai');

const MODEL = () => process.env.AI_EMBED_MODEL || 'bge-m3';
const ENABLED = () => String(process.env.AI_SENTENCE_VEC || 'on').toLowerCase() !== 'off';
const BATCH = Number(process.env.AI_SENTENCE_VEC_BATCH) > 0 ? Number(process.env.AI_SENTENCE_VEC_BATCH) : 8;
const PAUSE_MS = process.env.AI_SENTENCE_VEC_PAUSE_MS !== undefined && Number(process.env.AI_SENTENCE_VEC_PAUSE_MS) >= 0 ? Number(process.env.AI_SENTENCE_VEC_PAUSE_MS) : 800;
const CACHE_MS = 10 * 60 * 1000;

/** Chữ đem nhúng: đường dẫn + câu, cắt 600 ký tự (cùng dạng với bước xếp lại cũ). */
const embedText = (s) => `${s.path}: ${s.text}`.slice(0, 600);
const hashOf = (s) => crypto.createHash('sha1').update(embedText(s)).digest('hex');

function encode(vec) {
  const f = Float32Array.from(vec);
  return Buffer.from(f.buffer, f.byteOffset, f.byteLength);
}
function decode(buf) {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(ab);
}
function dot(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) s += a[i] * b[i];
  return s;
}

let tableReady = null;
function ensureTable(pool) {
  if (!tableReady) {
    tableReady = pool.request().query(`
      IF OBJECT_ID(N'dbo.DOCUMENT_SENTENCE_VEC', N'U') IS NULL
      CREATE TABLE dbo.DOCUMENT_SENTENCE_VEC (
        file_id    VARCHAR(50)    NOT NULL,
        sent_hash  CHAR(40)       NOT NULL,
        model      VARCHAR(60)    NOT NULL,
        vec        VARBINARY(8000) NOT NULL,
        created_at DATETIME2      NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT PK_DOCUMENT_SENTENCE_VEC PRIMARY KEY (file_id, sent_hash)
      )`).then(() => require('./xoa-sach').donVaKhoa(pool)).catch((err) => { tableReady = null; throw err; });
  }
  return tableReady;
}

const loaded = new Map(); // file_id -> { at, byHash }
async function loadByHash(pool, sql, fileId) {
  const hit = loaded.get(fileId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.byHash;
  await ensureTable(pool);
  const rows = (await pool.request().input('f', sql.VarChar(50), fileId).input('m', sql.VarChar(60), MODEL())
    .query('SELECT sent_hash, vec FROM DOCUMENT_SENTENCE_VEC WHERE file_id = @f AND model = @m')).recordset || [];
  const byHash = new Map(rows.map((r) => [r.sent_hash, decode(r.vec)]));
  loaded.set(fileId, { at: Date.now(), byHash });
  return byHash;
}

/** Map sent_no -> Float32Array cho các câu đã có vectơ. Rỗng nếu tắt hoặc chưa nhúng. */
async function loadVectors(pool, sql, fileId, sentences) {
  if (!ENABLED()) return new Map();
  const byHash = await loadByHash(pool, sql, fileId);
  const out = new Map();
  for (const s of sentences) {
    const v = byHash.get(hashOf(s));
    if (v) out.set(s.sent_no, v);
  }
  return out;
}

async function readSentences(pool, sql, fileId) {
  return (await pool.request().input('f', sql.VarChar(50), fileId)
    .query(`SELECT s.sent_no, s.text, c.path FROM DOCUMENT_SENTENCE s
            JOIN DOCUMENT_CLAUSE c ON c.file_id = s.file_id AND c.seq = s.clause_seq
            WHERE s.file_id = @f ORDER BY s.sent_no`)).recordset || [];
}

/**
 * Nhúng các câu chưa có vectơ của một văn bản (từng lô nhỏ, nghỉ giữa lô), xoá vectơ của câu không còn.
 * @param {(texts:string[])=>Promise<number[][]>} embed hàm nhúng thô (không qua bộ nhớ đệm)
 */
async function embedMissing({ pool, sql }, fileId, embed, opts = {}) {
  const batch = opts.batch || BATCH;
  const pause = opts.pauseMs ?? PAUSE_MS;
  // Ollama ở ngoài mạng: câu của văn bản cấp 3 trở lên không được gửi sang để nhúng
  if (ollamaNgoai()) {
    const cap = (await pool.request().input('f', sql.VarChar(50), fileId)
      .query('SELECT security_level_id FROM DOCUMENT WHERE file_id = @f')).recordset?.[0]?.security_level_id;
    if (Number(cap) >= 3) return { sentences: 0, embedded: 0, removed: 0 };
  }
  await ensureTable(pool);
  const sentences = await readSentences(pool, sql, fileId);
  const have = new Set((await pool.request().input('f', sql.VarChar(50), fileId).input('m', sql.VarChar(60), MODEL())
    .query('SELECT sent_hash FROM DOCUMENT_SENTENCE_VEC WHERE file_id = @f AND model = @m')).recordset.map((r) => r.sent_hash));
  const keep = new Set();
  const todo = [];
  const seen = new Set();
  for (const s of sentences) {
    const h = hashOf(s);
    keep.add(h);
    if (!have.has(h) && !seen.has(h)) { seen.add(h); todo.push({ h, text: embedText(s) }); }
  }
  let done = 0;
  for (let i = 0; i < todo.length; i += batch) {
    const part = todo.slice(i, i + batch);
    const vecs = await embed(part.map((x) => x.text));
    for (let k = 0; k < part.length; k += 1) {
      await pool.request().input('f', sql.VarChar(50), fileId).input('h', sql.Char(40), part[k].h)
        .input('m', sql.VarChar(60), MODEL()).input('v', sql.VarBinary(8000), encode(vecs[k]))
        .query(`IF NOT EXISTS (SELECT 1 FROM DOCUMENT_SENTENCE_VEC WHERE file_id = @f AND sent_hash = @h)
                  INSERT INTO DOCUMENT_SENTENCE_VEC (file_id, sent_hash, model, vec) VALUES (@f, @h, @m, @v)`);
      done += 1;
    }
    if (pause > 0 && i + batch < todo.length) await new Promise((r) => setTimeout(r, pause));
  }
  // Câu không còn trong văn bản (đã sửa chữ, dựng lại cây): bỏ vectơ cũ
  const orphans = [...have].filter((h) => !keep.has(h));
  for (let i = 0; i < orphans.length; i += 200) {
    const part = orphans.slice(i, i + 200);
    const req = pool.request().input('f', sql.VarChar(50), fileId);
    part.forEach((h, k) => req.input(`h${k}`, sql.Char(40), h));
    await req.query(`DELETE FROM DOCUMENT_SENTENCE_VEC WHERE file_id = @f AND sent_hash IN (${part.map((_, k) => `@h${k}`).join(',')})`);
  }
  loaded.delete(fileId);
  return { sentences: sentences.length, embedded: done, removed: orphans.length };
}

// ---------- Hàng đợi nền: một việc một lúc ----------
const queue = new Set();
let running = false;
let deps = null;

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.size) {
      const fileId = queue.values().next().value;
      queue.delete(fileId);
      try {
        const embed = require('./ai-semantic').embedRaw;
        const r = await embedMissing(deps, fileId, embed);
        if (r.embedded || r.removed) console.log(`[vectơ câu] ${fileId}: nhúng ${r.embedded}/${r.sentences} câu, bỏ ${r.removed} vectơ cũ`);
      } catch (err) {
        console.warn(`[vectơ câu] ${fileId}: chưa nhúng được (${err.message}); thử lại ở lần quét sau`);
      }
    }
  } finally { running = false; }
}

/** Xếp một văn bản vào hàng đợi nhúng nền. Gọi sau khi saveTree ghi xong câu. */
function scheduleEmbed(d, fileId) {
  if (!ENABLED() || !fileId) return false;
  deps = d;
  queue.add(fileId);
  setImmediate(() => { pump().catch(() => {}); });
  return true;
}

/** Quét: văn bản còn hiệu lực mà số vectơ chưa đủ số câu thì xếp vào hàng đợi. */
async function sweepAll(d) {
  if (!ENABLED()) return 0;
  deps = d;
  const { pool, sql } = d;
  await ensureTable(pool);
  const rows = (await pool.request().input('m', sql.VarChar(60), MODEL()).query(`
    SELECT s.file_id, COUNT(*) AS n, (SELECT COUNT(*) FROM DOCUMENT_SENTENCE_VEC v WHERE v.file_id = s.file_id AND v.model = @m) AS nv
    FROM DOCUMENT_SENTENCE s JOIN DOCUMENT d ON d.file_id = s.file_id
    WHERE d.deleted_at IS NULL GROUP BY s.file_id`)).recordset || [];
  let queued = 0;
  for (const r of rows) if (r.nv < r.n) { queue.add(r.file_id); queued += 1; }
  if (queued) { console.log(`[vectơ câu] ${queued} văn bản có thể thiếu vectơ, kiểm tra và nhúng nền`); setImmediate(() => { pump().catch(() => {}); }); }
  return queued;
}

// ---------- Mở rộng viết tắt hẹp & chọn nhánh ----------
// Chỉ dùng khi TÌM câu (từ khoá và vectơ). Câu hỏi gốc vẫn dùng cho model và bước kiểm.
const ABBR = {
  GP: 'giấy phép', QS: 'quân sự', BQP: 'Bộ Quốc phòng', KVBG: 'khu vực biên giới', TXM: 'tổ xác minh', TSTN: 'tài sản thu nhập',
  TSQS: 'tuyển sinh quân sự', ATKT: 'an toàn kỹ thuật', BVMT: 'bảo vệ môi trường', UBND: 'Ủy ban nhân dân', HĐND: 'Hội đồng nhân dân',
  ĐH: 'đại học', BTTM: 'Bộ Tổng Tham mưu', TCHC: 'Tổng cục Hậu cần',
};
const ABBR_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${Object.keys(ABBR).join('|')})(?![\\p{L}\\p{N}])`, 'gu'); // chỉ chữ HOA, đúng như viết tắt

function expandAbbrev(question) {
  return String(question || '').replace(ABBR_RE, (m) => `${m} ${ABBR[m]}`);
}

const VN_MARKS = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/giu;
/** Câu hỏi có dấu tiếng Việt (từ 2 ký tự có dấu trở lên). Không dấu: vectơ gần như không hiểu, chỉ dùng từ khoá. */
const hasDiacritics = (question) => (String(question || '').match(VN_MARKS) || []).length >= 2;

/** Gộp hai bảng xếp hạng (mảng câu đã sắp, có sent_no) theo RRF; trả về sent_no theo điểm giảm dần. */
function fuse(lists, k = 60) {
  const score = new Map();
  for (const list of lists) list.forEach((s, i) => score.set(s.sent_no, (score.get(s.sent_no) || 0) + 1 / (k + i + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([no]) => no);
}

/** Bỏ vectơ đang giữ trong bộ nhớ của tài liệu vừa bị xoá. */
function forget(fileId) {
  loaded.delete(fileId);
  queue.delete(fileId);
}

module.exports = { forget, loadVectors, embedMissing, scheduleEmbed, sweepAll, expandAbbrev, hasDiacritics, fuse, dot, hashOf, embedText, encode, decode, ENABLED };
