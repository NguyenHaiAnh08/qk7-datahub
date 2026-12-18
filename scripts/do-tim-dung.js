/**
 * Đo xem chat AI có lấy đúng Điều khi trả lời về một văn bản dài không. Chỉ đọc CSDL, không gọi model trả lời.
 * Câu hỏi được tạo tự động từ tiêu đề từng Điều, nên dễ hơn câu người thật hỏi: đây là mức sàn để so trước và sau khi sửa.
 * Chạy: node scripts/do-tim-dung.js [--file <file_id>] [--out <tệp.json>]
 */
const fs = require('fs');
const path = require('path');

const src = (name) => require(path.join(__dirname, '..', 'backend', 'src', name));
const { getPool, sql } = src('db');
const semantic = src('ai-semantic');
const tools = src('ai-doc-tools');
const aiSettings = src('ai-settings');
const { assemble, maxChars } = src('ai-whole-doc');

const argOf = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const HEAD = /^\s*Điều\s*(\d{1,3}[a-zđ]?)\s*[.:]\s*(\S.*)$/u;
const STOP = /^\s*(?:Điều\s*\d{1,3}[a-zđ]?\s*[.:]|Chương\s+[IVXLC\d]+|Mục\s+\d+|Nơi nhận|KT\.|TM\.|PHỤ LỤC)/u;

/** Các Điều ngoài phụ lục và biểu mẫu: số, tên, trang, các dòng nội dung. */
function articlesOf(pages) {
  const parts = tools.partNames(pages);
  const lines = pages.filter((p) => !parts.get(p.page_no))
    .flatMap((p) => String(p.content || '').normalize('NFC').split(/\r?\n/).map((line) => ({ line: line.trim(), page: p.page_no })));
  const out = [];
  lines.forEach(({ line, page }, i) => {
    const m = line.match(HEAD);
    if (!m) return;
    const body = [];
    for (let j = i + 1; j < lines.length && !STOP.test(lines[j].line); j += 1) body.push(lines[j].line);
    const long = body.filter((l) => l.length >= 30);
    if (long.length) out.push({ number: m[1], title: m[2].replace(/[.:;\s]+$/, ''), page, body: long });
  });
  return out;
}

/** Phần nội dung Điều có mặt trong đoạn đưa cho model (0..1). */
function coverage(article, context) {
  const hay = tools.squash(context);
  const found = article.body.filter((l) => hay.includes(tools.squash(l).slice(0, 50))).length;
  return found / article.body.length;
}

let embedErrors = 0;
const embed = async (texts) => {
  try { return await semantic.embedCached(texts); } catch (err) { embedErrors += 1; throw err; }
};

async function llmSettings() {
  let hardware = null;
  try { hardware = await (await fetch('http://127.0.0.1:8001/ai/hardware', { signal: AbortSignal.timeout(8000) })).json(); } catch { /* dùng mặc định */ }
  return aiSettings.effective(aiSettings.load(), Array.isArray(hardware?.models) ? hardware : null);
}

/** Đúng đoạn mà answerWholeDoc đưa cho model. */
async function contextFor(d, pages, question, llm) {
  const full = assemble(d, pages);
  if (full.length <= maxChars(llm)) return full;
  return tools.selectPassages({ pages, question, budget: Math.round(maxChars(llm) * 0.6), passages: semantic.splitPassages(pages), embed });
}

(async () => {
  const pool = await getPool();
  const llm = await llmSettings();
  const only = argOf('--file');
  const docs = (await pool.request().input('f', sql.VarChar(50), only)
    .query(`SELECT file_id, document_code, title, signer, original_name FROM DOCUMENT
            WHERE deleted_at IS NULL AND security_level_id <= 2 AND (@f IS NULL OR file_id = @f) ORDER BY document_code`)).recordset;
  const rows = [];
  for (const d of docs) {
    const pages = (await pool.request().input('f', sql.VarChar(50), d.file_id)
      .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no')).recordset;
    if (!pages.length || assemble(d, pages).length <= maxChars(llm)) continue; // văn bản ngắn đưa trọn, luôn đủ
    const articles = articlesOf(pages);
    for (const a of articles) {
      const question = `Theo ${d.document_code}, ${a.title.toLowerCase()} được quy định thế nào?`;
      const context = await contextFor(d, pages, question, llm);
      rows.push({ doc: d.document_code, article: a.number, title: a.title, page: a.page, cover: coverage(a, context) });
    }
    const mine = rows.filter((r) => r.doc === d.document_code);
    console.log(`${d.document_code}: ${mine.length} Điều, lấy đúng ${mine.filter((r) => r.cover >= 0.5).length}, trượt hẳn ${mine.filter((r) => r.cover === 0).length}`);
  }
  const hit = rows.filter((r) => r.cover >= 0.5).length;
  const miss = rows.filter((r) => r.cover === 0).length;
  const pct = (n) => (rows.length ? Math.round((n * 100) / rows.length) : 0);
  console.log(`\nTổng ${rows.length} câu: lấy được từ nửa Điều trở lên ${hit} (${pct(hit)}%), một phần dưới nửa ${rows.length - hit - miss} (${pct(rows.length - hit - miss)}%), trượt hẳn ${miss} (${pct(miss)}%)`);
  console.log(`Ngữ cảnh model: ${maxChars(llm)} ký tự; lỗi nhúng vectơ: ${embedErrors} (có lỗi thì câu đó chỉ tìm theo từ khoá)`);
  if (argOf('--out')) fs.writeFileSync(argOf('--out'), JSON.stringify(rows, null, 1));
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
