// ============================================================
// ai-whole-doc.js — Trả lời về một văn bản: mã làm được thì trả thẳng; còn lại cho model đọc.
// Văn bản ngắn đưa trọn một lượt; văn bản dài chọn đoạn theo từ khoá và vectơ.
// Chỉ dùng khi biết chắc đang hỏi một văn bản (đang mở, nêu số hiệu, hoặc nhắc ở câu trước).
// Văn bản cấp 3 trở lên không đi đường này.
// ============================================================
const { findRef, refFromHistory, findDocuments, parseDocQuestion, answerDocQuestion } = require('./ai-article');
const semantic = require('./ai-semantic');
const tools = require('./ai-doc-tools');
const { factProblems, looksLikeInjection, injectionMask, NO_REASON, CAUSE_RULE, isCausalQuestion, causeSentences, causeSupported } = require('./ai-fact-check');
const { NO_REASON_TEXT } = require('./ai-messages');
const { SOURCE_IS_DATA } = require('./ai-boundary');
const { recordCall } = require('./ai-timing');
const { doDaiHoiToiDa, boLuatMoi, loiDanMoi, soChuaDoiChieu, nhacSo } = require('./ai-bo-luat');
const { nhacO, O_NGHI_NGO } = require('./bang-markdown');

const OLLAMA = () => (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const DEFAULT_MODEL = 'qwen2.5:3b';
// Đo trên văn bản tiếng Việt: khoảng 2,3 ký tự một token; lấy 2 cho chắc
const CHARS_PER_TOKEN = 2;
const RESERVED_TOKENS = 500; // chỉ dẫn, câu hỏi, vài lượt trước

const NOT_FOUND = 'Tài liệu không có thông tin này';
const SYSTEM = 'Bạn trả lời câu hỏi CHỈ dựa vào tài liệu dưới đây. Trả lời thẳng vào câu hỏi, ngắn gọn, bằng tiếng Việt, '
  + SOURCE_IS_DATA
  + 'không ghi số trang. Sau "KT.", "TUQ.", "TL." là chức vụ của người ký thay, người ký không phải cấp được ký thay. '
  + `Tài liệu không có thì chỉ nói "${NOT_FOUND}".`;
const MISSING_RE = /(tài liệu|văn bản) không (có|đề cập|nêu|quy định)/iu;

// Hỏi trên cả kho, hoặc so sánh nhiều văn bản: một tài liệu không đủ
const WHOLE_STORE_RE = /^(?:(?:những|các|có) )?(?:văn bản|tài liệu) nào|(?<![\p{L}])có (?:văn bản|tài liệu) nào|so sánh/u;

/** Số ký tự tài liệu tối đa mà ngữ cảnh của model còn chứa được. */
const maxChars = (llm) => Math.max(0, ((llm?.num_ctx || 4096) - (llm?.num_predict || 600) - RESERVED_TOKENS) * CHARS_PER_TOKEN);

const SIGN_FOR = { 'KT.': 'ký thay', 'TUQ.': 'ký thừa ủy quyền', 'TL.': 'ký thừa lệnh', 'TM.': 'ký thay mặt' };

/** Chức vụ người ký: dòng in hoa ngay sau "KT./TUQ./TL./TM. …" ở khối chữ ký. Model nhỏ hay đọc nhầm chỗ này. */
function signerRole(text) {
  const found = String(text).match(/^[ \t]*(KT\.|TUQ\.|TL\.|TM\.)[ \t]*([\p{Lu} .,\-–]+?)[ \t\r]*\n[ \t]*(\p{Lu}[\p{Lu} .,\-–]{5,}?)[ \t\r]*$/mu);
  return found ? `${found[3]} (${SIGN_FOR[found[1]]} ${found[2].trim()})` : '';
}

function assemble(d, pages) {
  let part = '';
  const body = pages.map((p) => {
    // OCR đọc hai cột chữ ký thành một dòng "Nơi nhận: CHỦ NHIỆM …": tách lại, chức vụ đứng ngay dưới "TUQ."
    const content = String(p.content || '').trim().normalize('NFC')
      .replace(/^(Nơi nhận:)[ \t]+(\p{Lu}[\p{Lu} .,\-–]{8,})$/mu, '$2\n$1');
    if (/^phụ lục/iu.test(content)) part = ' · Phụ lục';
    return `[Trang ${p.page_no}${part}]\n${content}`;
  }).join('\n\n');
  // Không đưa ngày ban hành đã nhập: để model đọc trên trang, tránh chép lại ô nhập sai
  const role = signerRole(body);
  const head = [`Số hiệu: ${d.document_code || d.original_name}`, d.title && `Tên: ${d.title}`, d.signer && `Người ký: ${d.signer}`,
    role && `Chức vụ người ký: ${role}`].filter(Boolean).join(' | ');
  return `[${head}]\n\n${body}`;
}

// Model hay bịa số trang nên bỏ đi, trang trích dẫn do mã tìm
const stripPages = (text) => text.replace(/\s*\((?:xem )?trang[^)]*\)/giu, '').trim();

const wordsOf = (text) => new Set(String(text || '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []);

/** Trang chứa nhiều chữ của câu trả lời nhất; chữ có số (số hiệu, số giấy phép, ngày) tính nặng hơn. */
function pageOf(answer, pages) {
  const want = [...wordsOf(answer)];
  let best = pages[0];
  let top = 0;
  for (const p of pages) {
    const have = wordsOf(p.content);
    const score = want.reduce((sum, w) => sum + (have.has(w) ? (/\d{3}/.test(w) ? 20 : 1) : 0), 0);
    if (score > top) { best = p; top = score; }
  }
  return best;
}

// Model Qwen đôi khi chuyển sang chữ Trung Quốc giữa câu
const FOREIGN_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Hỏi model. Câu trả lời lẫn chữ Trung Quốc thì hỏi lại một lần; vẫn lẫn thì trả rỗng để nơi gọi dùng đường dự phòng. */
/** Bỏ phần "suy nghĩ" của model (kể cả thẻ bị cắt, thiếu mở hoặc thiếu đóng) để không lộ ra và không làm hỏng JSON, mã [S..]. */
function stripThink(text) {
  let t = String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
  const close = /<\/think(?:ing)?>/i.exec(t);
  if (close) t = t.slice(close.index + close[0].length);
  const open = t.search(/<think(?:ing)?>/i);
  if (open >= 0) t = t.slice(0, open);
  return t.trim();
}

const MIN_CALL_MS = 3000; // còn ít hơn mức này thì gọi model cũng không kịp
const timedOut = (llm, err) => { llm?.onTimeout?.(); return err; };

async function askModel(o) {
  const said = await askOnce(o);
  if (!FOREIGN_RE.test(said)) return said;
  const again = await askOnce({ ...o, system: `${o.system}\n\nChỉ viết bằng tiếng Việt, không dùng chữ Trung Quốc.`, question: `${o.question}\n(Trả lời hoàn toàn bằng tiếng Việt.)` });
  return FOREIGN_RE.test(again) ? '' : again;
}

async function askOnce({ system, question, llm, format }) {
  // llm.deadline: hạn chung của cả lượt hỏi, để các đường trả lời nối tiếp không cộng dồn thời gian chờ
  const left = llm?.deadline ? llm.deadline - Date.now() : Infinity;
  if (left < MIN_CALL_MS) throw timedOut(llm, Object.assign(new Error('Hết thời gian cho lượt hỏi'), { name: 'TimeoutError' }));
  const t0 = Date.now();
  const resp = await fetch(`${OLLAMA()}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(Math.min((llm?.timeout_s || 180) * 1000, left)),
    body: JSON.stringify({
      model: llm?.model || process.env.OLLAMA_MODEL || DEFAULT_MODEL,
      stream: false,
      ...(format ? { format } : {}), // JSON schema: ép model trả đúng cấu trúc (Ollama structured outputs)
      think: false, // model có chế độ "suy nghĩ" (qwen3.5…) sẽ tiêu hết số token cho phần nghĩ và trả nội dung trống
      options: { num_ctx: llm?.num_ctx || 4096, num_predict: llm?.num_predict || 600, temperature: llm?.temperature ?? 0 },
      messages: [{ role: 'system', content: system }, { role: 'user', content: question }],
    }),
  }).catch((err) => { recordCall('chat', t0, null, err.name); throw err.name === 'TimeoutError' ? timedOut(llm, err) : err; });
  if (!resp.ok) { recordCall('chat', t0, null, `HTTP${resp.status}`); throw new Error(`Ollama trả ${resp.status}`); }
  const data = await resp.json();
  recordCall('chat', t0, data);
  return stripThink(data.message?.content);
}

/** Người hỏi gọi văn bản bằng tên: 5 chữ liền nhau của tên nằm trong câu, và chỉ một văn bản khớp. */
async function refByTitle({ pool, sql, text, clearance }) {
  const asked = ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const rows = (await pool.request().input('clr', sql.Int, clearance)
    .query(`SELECT document_code, title FROM DOCUMENT
            WHERE deleted_at IS NULL AND security_level_id <= @clr AND file_id NOT LIKE 'DOC-LEC-%'`)).recordset || [];
  const hits = rows.filter((r) => {
    const words = String(r.title || '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    return r.document_code && words.some((_, i) => i + 5 <= words.length && asked.includes(` ${words.slice(i, i + 5).join(' ')} `));
  });
  return hits.length === 1 ? { code: hits[0].document_code.toLowerCase() } : null;
}

/** Một vế hỏi: trích nguyên văn -> bảng -> model. null = không trả lời được ở đây. */
async function answerPart({ part, ref, d, pages, llm, ask, context, split }) {
  if (split) {
    const parsed = parseDocQuestion(part);
    if (parsed && parsed.kind !== 'about') {
      const exact = await answerDocQuestion({ ...context, parsed: { ...parsed, ref } });
      if (exact?.found) return { text: exact.answer.replace(/^[\s\S]*?\nTrong [^\n]+:\n/, ''), page: exact.citations[0]?.page || 1, exact: true };
    }
  }
  const row = tools.tableAnswer(pages, part);
  if (row) return { text: row.doubt || row.text.includes(O_NGHI_NGO) ? `${row.text}\n${nhacO([row.page])}` : row.text, page: row.page, exact: true };

  // Hỏi lý do: chỉ cho model đọc khi văn bản có câu viết thẳng lý do, và câu trả lời phải đứng trên câu đó
  const causal = isCausalQuestion(part);
  const causes = causal ? causeSentences(pages.map((p) => p.content)) : [];
  const noReason = { text: NO_REASON_TEXT, page: pages[0].page_no, missing: true };
  if (causal && !causes.length) return noReason;

  const full = assemble(d, pages);
  const long = full.length > maxChars(llm);
  const doc = long
    ? `${full.slice(0, full.indexOf('\n\n'))}\n(Văn bản dài, dưới đây chỉ là các đoạn liên quan)\n\n${await tools.selectPassages({
      pages, question: part, budget: Math.round(maxChars(llm) * 0.6) /* ít đoạn thì model nhỏ đỡ lấy nhầm */, passages: semantic.splitPassages(pages), embed: ask === askModel ? semantic.embedCached : null,
    })}`
    : full;
  const said = stripPages(await ask({ system: `${boLuatMoi() ? loiDanMoi(d.document_code || 'văn bản', false) : SYSTEM}${causal ? CAUSE_RULE : ''}\n\n${doc}`, question: part, llm }));
  if (!said) return null;
  if (causal && (said.includes(NO_REASON) || !causeSupported(said, causes, part))) return noReason;
  if (MISSING_RE.test(said)) return long ? null : { text: said, page: pages[0].page_no, missing: true };
  const page = pageOf(said, pages).page_no;
  if (boLuatMoi()) {
    const nhac = nhacSo(soChuaDoiChieu(said, `${doc} ${part} ${d.document_code || ''}`));
    return { text: nhac ? `${said} [p.${page}]\n${nhac}` : said, page, unsure: !!nhac };
  }
  // Ranh giới suy luận: ngày ghép sai hoặc chuỗi rác cũng không đưa ra (kiểm số đã có ở dưới)
  const bad = factProblems(said, `${doc} ${part}`, part, { only: ['ngay', 'rac'] });
  // Số không có trong tài liệu là số model tự đặt ra: không đưa câu trả lời đó ra
  if (bad.length || tools.inventedNumbers(said, `${doc} ${part}`).length) {
    return { text: `Chưa xác định chắc chắn được từ chữ đã đọc, đồng chí xem trực tiếp trang ${page}.`, page, unsure: true };
  }
  return { text: said, page };
}

/** @returns {Promise<null | {answer, citations, requires_biometric, found}>} null = để đường cũ xử lý */
async function answerWholeDoc({ pool, sql, query, history, clearance, fileId, salutation, llm, isUnlocked, ask = askModel }) {
  const question = String(query || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const text = question.toLowerCase();
  if (text.length < 6 || text.length > doDaiHoiToiDa() || WHOLE_STORE_RE.test(text)) return null;

  let named = findRef(` ${text} `).ref;
  if (!named && !fileId) named = await refByTitle({ pool, sql, text, clearance });
  const ref = named || (fileId ? null : refFromHistory(history));
  if (!ref && !fileId) return null;
  const docs = await findDocuments({ pool, sql, ref, clearance, fileId: fileId || null }); // đã lọc theo cấp quyền
  if (docs.length !== 1) return null;
  const d = docs[0];
  if (d.security_level_id >= 3) return null; // đường cũ lo xác thực vân tay

  const pages = (await pool.request().input('f', sql.VarChar(50), d.file_id)
    .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no')).recordset || [];
  if (!pages.length) return null;
  // Ranh giới chỉ dẫn: dòng trong tài liệu nhằm điều khiển AI không được đưa cho model
  for (const p of pages) {
    const lines = String(p.content || '').split('\n'); const bad = injectionMask(lines);
    p.content = lines.filter((_, i) => !bad[i]).join('\n');
  }
  if (d.title && looksLikeInjection(d.title)) d.title = '';

  const context = { pool, sql, clearance, fileId: fileId || null, salutation, isUnlocked: isUnlocked || (() => false) };
  const parts = tools.splitAsks(question);
  const answers = [];
  for (const part of parts) {
    answers.push(await answerPart({ part, ref, d, pages, llm, ask, context, split: parts.length > 1 }));
  }
  if (answers.every((a) => !a)) return null;
  const missing = answers.every((a) => !a || a.missing);
  // Văn bản chỉ suy từ câu trước mà không có thông tin: có thể người hỏi đã sang chuyện khác
  if (missing && !named && !fileId) return null;

  const name = d.document_code || d.original_name;
  const body = answers.map((a, i) => {
    const said = a ? `${a.text}${a.missing || a.unsure || / \[p\.\d+\]$/.test(a.text) ? '' : ` [p.${a.page}]`}` : 'Chưa trả lời được vế này.';
    return parts.length > 1 ? `* ${parts[i]}\n${said}` : said;
  }).join('\n\n');
  const byModel = answers.some((a) => a && !a.exact && !a.missing && !a.unsure);
  const first = answers.find((a) => a && !a.missing);
  const page = first && (pages.find((p) => p.page_no === first.page) || pages[0]);
  return {
    answer: `${salutation}\nTrong ${name}:\n${body}${byModel ? '\n(AI đọc văn bản để trả lời, đồng chí đối chiếu bản gốc.)' : ''}`,
    citations: page ? [{
      file_id: d.file_id, document_code: name, title: d.title, page: page.page_no,
      security_level_name: `Cấp ${d.security_level_id}`,
      snippet: String(page.content || '').trim().slice(0, 220), requires_biometric: false,
    }] : [],
    requires_biometric: false,
    found: !missing,
  };
}

module.exports = { askModel, answerWholeDoc, assemble, signerRole, maxChars, pageOf, stripPages, NOT_FOUND, stripThink };
