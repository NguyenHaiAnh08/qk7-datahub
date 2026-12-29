// ============================================================
// ai-article.js — Trả lời thẳng từ CSDL, không cần model:
//  - "Điều 2 của QD6984BQP", "khoản 1 Điều 3 quyết định 6984": lấy đúng đoạn trong toàn văn, kèm số trang
//  - "6984/QĐ-BQP là gì / ngày ban hành / ai ký": lấy từ thông tin đã đăng ký của văn bản
// Chỉ nhận khi MỌI từ trong câu đều thuộc nhóm đã biết; câu cần suy luận (tóm tắt, so sánh…) để AI trả lời.
// ============================================================
const { foldText, findDocCodes, realValue } = require('./doc-code');
const { FACTS } = require('./ai-facts');
const { romanToInt, intToRoman, findSections, sectionBody } = require('./ai-sections');
const { ollamaNgoai } = require('./ollama-ngoai');

const ARTICLE_LIMIT = 4000;
const NOT_ENOUGH = 'Chưa tìm thấy đủ bằng chứng để trả lời câu hỏi này.';

// Loại văn bản người dùng hay gõ kèm số ("quyết định 6984") và ký hiệu tương ứng trong số hiệu
const TYPES = [['văn bản hợp nhất', 'vbhn'], ['vbhn', 'vbhn'], ['thông tư liên tịch', 'ttlt'], ['thông tư', 'tt'], ['quyết định', 'qd'], ['nghị định', 'nd'], ['nghị quyết', 'nq'],
  ['chỉ thị', 'ct'], ['kế hoạch', 'kh'], ['công văn', ''], ['thông báo', 'tb'], ['hướng dẫn', 'hd'], ['tài liệu', ''], ['văn bản', ''], ['số', '']];

const ALLOWED = new Set(('của trong tại ở tài liệu văn bản quyết định thông tư liên tịch nghị chỉ thị kế hoạch công báo hướng dẫn số ' +
  'hợp nhất vbhn cái vào hồi ' +
  'là gì nội dung quy nói về cho tôi biết xem hỏi đồng chí trợ lý ạ thế nào như ghi hãy giúp đọc nêu vậy nhé xin điều khoản còn thì sao nó này đó kia').split(' '));
const INFO_WORDS = new Set('ngày ban hành ký ai người trích yếu được do khi lúc hôm bao giờ ra đời từ nhiêu'.split(' '));
const INTENTS = [
  ['date', /(ngày (ban hành|ký)|ban hành ngày|ký ngày|(ban hành|ký|ra đời|ra) (từ |vào )?(khi nào|ngày nào|hồi nào|lúc nào|hôm nào|bao giờ))/],
  ['signer', /(người ký|ai ký|do ai ký)/],
  ['about', /(là gì|trích yếu|(?:nói|là) về (gì|cái gì|việc gì)|về việc gì|là (tài liệu|văn bản) gì)/],
];

// Hỏi cả văn bản: "gồm mấy điều", "gồm những gì", "các điều"
const ALL_RE = /(?:(?:mấy|bao nhiêu) điều|gồm (?:có )?(?:những )?(?:gì|mấy điều|(?:các )?điều (?:nào|gì)|các điều)|(?:những|có) điều (?:nào|gì)|(?:tất cả|toàn bộ|các) (?:các )?điều)/u;
const LIST_WORDS = new Set('gồm mấy bao nhiêu những các tất cả toàn bộ có ra đây rõ ghi liệt kê đầy đủ và với'.split(' '));
// "điều 1 2 3", "điều 1, 2 và điều 3", "điều 1 đến 3"
const ARTICLES_RE = /(?<![\p{L}])điều\s+\d{1,3}(?:\s*(?:,|và|&|đến|-)?\s*(?:điều\s+)?\d{1,3})*(?![\p{N}])/u;
const MAX_ARTICLES = 20;
// "mục II", "phần III" (số La Mã); và "có bao nhiêu mục lớn", "gồm mấy phần", "các mục chính"
const SECTION_RE = /(?<![\p{L}])(?:mục|phần)\s+([ivx]{1,4})(?![\p{L}\p{N}])/u;
const SECTIONS_RE = /(?:(?:mấy|bao nhiêu) (?:mục|phần)(?: lớn| chính)?|gồm (?:có )?(?:những |các |mấy )?(?:mục|phần)(?: lớn| chính)?|(?:những|các) (?:mục|phần)(?: lớn| chính)?)/u;
const SECTION_WORDS = new Set('có gồm mấy bao nhiêu những các lớn chính'.split(' '));

/** @returns {{numbers:number[], cut:boolean}} cut = người hỏi xin nhiều hơn MAX_ARTICLES Điều nên đã bị cắt. */
function articleNumbers(phrase) {
  const out = [];
  let cut = false;
  for (const [, link, n] of phrase.matchAll(/(đến|-)?\s*(?:điều\s+)?(\d{1,3})/gu)) {
    const last = out[out.length - 1];
    if (link && last !== undefined) {
      for (let i = last + 1; i <= Number(n); i += 1) {
        if (out.length >= MAX_ARTICLES) { cut = true; break; }
        out.push(i);
      }
    } else out.push(Number(n));
  }
  const unique = [...new Set(out)];
  return { numbers: unique.slice(0, MAX_ARTICLES), cut: cut || unique.length > MAX_ARTICLES };
}

// "kí" và "ký" là một chữ
const sameSpelling = (text) => text.replace(/(?<![\p{L}])kí(?![\p{L}])/gu, 'ký');

const squash = (text) => foldText(text).replace(/[^a-z0-9]/g, '');

/** Tách cách gọi văn bản ra khỏi câu: số hiệu đầy đủ, tên tệp kiểu QD6984BQP, hoặc "quyết định 6984". */
function findRef(input) {
  let text = input;
  const code = findDocCodes(text)[0];
  if (code) return { ref: { code }, text: text.replace(code, ' ') };
  for (const [word, mark] of TYPES) {
    const found = text.match(new RegExp(`(?<![\\p{L}])${word} (?:số )?(\\d{2,6})(?![\\p{N}])`, 'iu'));
    if (found) return { ref: { number: found[1], mark }, text: text.replace(found[0], ` ${word} `) };
  }
  // Xét sau "quyết định 6820": chữ kèm số trong câu có thể là tên chất, tên máy (CP52, PM25) chứ không phải tên tệp
  const name = text.match(/(?<![\p{L}\p{N}])[a-zđ]{1,5}\d{2,6}[a-zđ0-9_-]*(?![\p{L}\p{N}])/iu);
  if (name) return { ref: { name: name[0] }, text: text.replace(name[0], ' ') };
  return { ref: null, text };
}

/**
 * Văn bản được nói tới gần nhất: trong câu của người dùng, hoặc ở dòng đầu "Trong <số hiệu>:" của câu trả lời.
 * Không lấy số hiệu nằm trong nội dung trả lời vì đó là văn bản khác được dẫn.
 */
function refFromHistory(history) {
  for (const turn of [...(history || [])].reverse()) {
    let said = String(turn?.content || '').normalize('NFC');
    if (turn?.role === 'assistant') said = said.match(/^Trong (.{3,120}):\r?$/m)?.[1] || '';
    else if (turn?.role !== 'user') continue;
    const { ref } = findRef(` ${said.toLowerCase()} `);
    if (ref) return ref;
  }
  return null;
}

/** @returns {null | {kind:'article'|'date'|'signer'|'about', article?:number, clause?:number, ref:null|object}} */
function parseDocQuestion(query) {
  let text = sameSpelling(` ${String(query || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()} `);
  if (text.length > 160) return null;

  // 1) Văn bản được nhắc tới
  const found = findRef(text);
  const { ref } = found;
  text = found.text;

  const article = text.match(ARTICLES_RE);
  const { numbers, cut } = article ? articleNumbers(article[0]) : { numbers: [], cut: false };
  const clause = text.match(/(?<![\p{L}])khoản (\d{1,2})(?![\p{N}])/u);
  const point = article && text.match(/(?<![\p{L}])điểm ([a-zđ])(?![\p{L}\p{N}])/u);
  if (article) text = text.replace(article[0], ' ');
  if (clause) text = text.replace(clause[0], ' ');
  if (point) text = text.replace(point[0], ' ');

  // Hỏi theo mục lớn La Mã: chỉ nhận khi cả câu chỉ có từ đã biết, câu nhiều ý để AI xử lý
  const section = !article && text.match(SECTION_RE);
  const sections = !article && !section && text.match(SECTIONS_RE);
  if (section || sections) {
    const roman = section ? romanToInt(section[1].toUpperCase()) : 0;
    if (section && !roman) return null;
    const rest = text.replace((section || sections)[0], ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
    if (rest.some((w) => !ALLOWED.has(w) && !SECTION_WORDS.has(w))) return null;
    return section ? { kind: 'section', roman, ref } : { kind: 'sections', ref };
  }

  const all = !article && ALL_RE.test(text);
  const intent = article || all ? null : INTENTS.find(([, re]) => re.test(text))?.[0];
  if (!article && !intent && !all) return null; // thiếu tên văn bản thì nơi gọi lấy từ câu hỏi trước
  if ((clause || point) && numbers.length !== 1) return null;
  const words = text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  const listing = all || numbers.length > 1;
  if (words.some((w) => !ALLOWED.has(w) && !(intent && INFO_WORDS.has(w)) && !(listing && LIST_WORDS.has(w)))) return null;

  if (all) return { kind: 'all', ref };
  if (numbers.length > 1) return { kind: 'articles', articles: numbers, ref, cut };
  return article
    ? { kind: 'article', article: numbers[0], clause: clause ? Number(clause[1]) : null, ...(point ? { point: point[1] } : {}), ref }
    : { kind: intent, ref };
}

/** Văn bản khớp cách gọi, trong phạm vi cấp quyền của người hỏi. fileId: đang hỏi trong một tài liệu. */
async function findDocuments({ pool, sql, ref, clearance, fileId }) {
  const request = pool.request().input('clr', sql.Int, clearance);
  let where = `d.deleted_at IS NULL AND d.security_level_id <= @clr AND d.file_id NOT LIKE 'DOC-LEC-%'`;
  if (fileId) {
    where += ' AND d.file_id = @fid';
    request.input('fid', sql.VarChar(50), fileId);
  }
  const rows = (await request.query(
    `SELECT TOP 2000 d.file_id, d.document_code, d.original_name, d.title, d.security_level_id, d.signer,
            CONVERT(varchar(10), d.issued_date, 103) AS issued
     FROM DOCUMENT d WHERE ${where} ORDER BY d.issued_date DESC`
  )).recordset || [];
  for (const d of rows) { d.signer = realValue(d.signer); d.title = realValue(d.title); }
  if (fileId || !ref) return fileId ? rows : [];

  if (ref.code) {
    const want = foldText(ref.code);
    const exact = rows.filter((d) => foldText(d.document_code) === want);
    return exact.length ? exact : rows.filter((d) => foldText(d.document_code).startsWith(want));
  }
  if (ref.name) {
    const want = squash(ref.name);
    const fileName = (d) => squash(String(d.original_name || '').replace(/\.[^.]+$/, ''));
    const exact = rows.filter((d) => fileName(d) === want);
    return exact.length ? exact : rows.filter((d) => fileName(d).startsWith(want));
  }
  return rows.filter((d) => {
    const c = foldText(d.document_code);
    return new RegExp(`^${ref.number}(?!\\d)`).test(c) && (!ref.mark || c.split(/[^a-z]+/).includes(ref.mark));
  });
}

// Chỗ một Điều chắc chắn đã hết: Điều/Chương/Mục kế tiếp, khối chữ ký, nơi nhận, dấu kết thúc văn bản
const STOP_LINE = /^\s*(?:Điều\s*\d{1,3}\s*[.:]|Chương\s+[IVXLC\d]+|Mục\s+\d+|Nơi nhận|KT\.|TM\.|TL\.|BỘ TRƯỞNG|THỨ TRƯỞNG|PHỤ LỤC|DANH MỤC|\[Dấu đỏ)/;

const flatLines = (pages) => pages.flatMap((p) => String(p.content || '').normalize('NFC').split(/\r?\n/).map((line) => ({ line, page: p.page_no })));

/** Nội dung một Điều bắt đầu từ dòng `from`, dừng ở chỗ chắc chắn đã hết Điều. */
function bodyFrom(lines, from) {
  const body = [];
  for (let i = from; i < lines.length && body.join('\n').length < ARTICLE_LIMIT; i += 1) {
    const { line } = lines[i];
    if (i > from && STOP_LINE.test(line)) break;
    const end = line.indexOf('./.'); // "./." là hết phần nội dung, phía sau là rác của con dấu, chữ ký
    body.push(end >= 0 ? line.slice(0, end + 3) : line);
    if (end >= 0) break;
  }
  return body.map((l) => l.trim()).filter(Boolean).join('\n').slice(0, ARTICLE_LIMIT);
}

// Tên Điều chuẩn của văn bản quy phạm. So khớp trên chữ đã bỏ dấu và bỏ khoảng trắng, chịu được lỗi OCR
// (ký tự lạ chen giữa chữ như "Hiê•u lu•c", khoảng trắng thừa như "G iải")
const TITLE_KINDS = {
  phamvi: /ph.{0,2}mvi(?:dieuchin|apdung)/,
  doituong: /doitu.{0,3}ngapdung/,
  giaithich: /giaithichtu/,
  nguyentac: /nguyentac/,
  hieuluc: /hi.{1,3}ul.{1,3}c/,
  thihanh: /trachnhi.{1,3}m.{0,25}thihanh|tochucthuchien/,
  chuyentiep: /chuyentiep/,
  kinhphi: /kinhphi/,
  xuly: /xulyvipham/,
  khenthuong: /khenthuong/,
};

/** Điều đầu tiên có tên khớp nhóm (tên nằm trên dòng "Điều N. <tên>"). @returns {null | {index, number}} */
function findArticleByTitle(lines, kind) {
  const re = TITLE_KINDS[kind];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].line.match(/^\s*Điều\s*(\d{1,3})\s*[.:]\s*(.*)$/u);
    if (m && re.test(foldText(m[2].slice(0, 90)).replace(/\s+/g, ''))) return { index: i, number: Number(m[1]) };
  }
  return null;
}

// Văn bản ngắn không đặt tên cho Điều ("Điều 3. Thủ trưởng các cơ quan… chịu trách nhiệm thi hành Quyết định này"): nhận theo lời văn
const BODY_KINDS = {
  thihanh: /chịu\s+trách\s+nhiệm\s+(?:tổ\s+chức\s+|hướng\s+dẫn\s+)?(?:thi\s+hành|thực\s+hiện)\s+(?:[\p{L}]+\s+){1,3}này/iu,
  hieuluc: /này\s+có\s+hiệu\s+lực\s+(?:thi\s+hành\s+)?(?:kể\s+)?từ/iu,
};

/** Điều cuối cùng trước khối chữ ký có lời văn thuộc nhóm (Điều trích dẫn trong văn bản sửa đổi nằm phía trên). */
function findArticleByBody(lines, kind) {
  const re = BODY_KINDS[kind];
  if (!re) return null;
  const from = lines.findIndex((l) => /^\s*Điều\s*\d{1,3}\s*[.:]/u.test(l.line));
  if (from < 0) return null;
  const sign = lines.findIndex((l, i) => i > from && /^\s*(?:Nơi nhận|KT\.|TM\.|TL\.)/u.test(l.line));
  for (let i = (sign < 0 ? lines.length : sign) - 1; i >= from; i -= 1) {
    const m = lines[i].line.match(/^\s*Điều\s*(\d{1,3})\s*[.:]/u);
    if (m && re.test(bodyFrom(lines, i))) return { index: i, number: Number(m[1]) };
  }
  return null;
}

/** pages: [{page_no, content}]. @returns {null | {text, page, others:number[]}} */
function extractArticle(pages, number, clause) {
  const lines = flatLines(pages);
  const head = new RegExp(`^\\s*Điều\\s*${number}\\s*[.:]`);
  const starts = lines.flatMap((l, i) => (head.test(l.line) ? [i] : []));
  if (!starts.length) return null;

  const bodyAt = (from) => bodyFrom(lines, from);
  // Mục lục cũng có dòng "Điều N. Tên điều" nhưng chỉ một dòng rồi tới Điều kế tiếp: lấy lần xuất hiện có nội dung
  const bodies = starts.map(bodyAt);
  const real = bodies.findIndex((b) => b.includes('\n') || b.length > 160 || b.includes('./.'));
  const chosen = real >= 0 ? real : 0;
  const first = starts[chosen];
  let text = bodies[chosen];

  if (clause) {
    const rows = text.split('\n');
    const from = rows.findIndex((l) => new RegExp(`^${clause}[.)]\\s`).test(l));
    if (from < 0) return null;
    const to = rows.findIndex((l, i) => i > from && /^\d{1,2}[.)]\s/.test(l));
    text = `Khoản ${clause} Điều ${number}: ${rows.slice(from, to < 0 ? undefined : to).join('\n').replace(/^\d{1,2}[.)]\s*/, '')}`;
  }
  const shown = lines[first].page;
  return { text, page: shown, others: [...new Set(starts.filter((_, k) => k > chosen).map((i) => lines[i].page))].filter((pg) => pg !== shown) };
}

/** Các Điều của phần chính: từ Điều 1 đánh số tăng dần; Điều đánh lại từ đầu (phụ lục, quy chế kèm theo) không tính. */
function mainArticles(pages) {
  const numbers = [];
  for (const p of pages) {
    for (const [, n] of String(p.content || '').normalize('NFC').matchAll(/^\s*Điều\s*(\d{1,3})\s*[.:]/gmu)) {
      if (Number(n) > (numbers[numbers.length - 1] || 0)) numbers.push(Number(n));
    }
  }
  return numbers;
}

/** Trả nhiều Điều một lượt; quá dài thì mỗi Điều chỉ nêu dòng đầu. */
function listArticles(pages, numbers, whole) {
  const found = numbers.map((n) => ({ n, a: extractArticle(pages, n) }));
  const have = found.filter((x) => x.a);
  if (!have.length) return null;
  const long = have.reduce((sum, x) => sum + x.a.text.length, 0) > ARTICLE_LIMIT * 1.5;
  const lines = have.map(({ a }) => `${long ? `${a.text.split('\n')[0].slice(0, 200)}…` : a.text} [p.${a.page}]`);
  const missing = whole
    ? Array.from({ length: numbers[numbers.length - 1] }, (_, i) => i + 1).filter((n) => !numbers.includes(n))
    : found.filter((x) => !x.a).map((x) => x.n);
  if (whole) lines.unshift(`Gồm ${numbers[numbers.length - 1]} Điều:`);
  if (missing.length) lines.push(`(Chưa thấy Điều ${missing.join(', ')} trong chữ đã đọc.)`);
  if (long) lines.push('(Nội dung dài nên chỉ nêu dòng đầu, đồng chí hỏi từng Điều để xem đủ.)');
  return { body: lines.join('\n'), page: have[0].a.page, snippet: have[0].a.text.slice(0, 220) };
}

const shorten = (text, max) => (text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text);

/** Tóm tắt theo bố cục, toàn nguyên văn: trích yếu, căn cứ, câu đầu mỗi Điều, bảng kèm theo, nơi nhận. Không viết lại ý. */
function summarizeStructure(d, pages) {
  const lines = pages.flatMap((p) => String(p.content || '').normalize('NFC').split(/\r?\n/).map((l) => ({ line: l.trim(), page: p.page_no })))
    .filter((l) => l.line);
  const out = [];
  const title = cleanTitle(d.title);
  if (title) out.push(`${title}${d.issued ? ` (ban hành ngày ${d.issued}${d.signer ? `, người ký: ${d.signer}` : ''})` : ''}.`);

  const grounds = lines.filter((l) => /^Căn cứ/.test(l.line));
  if (grounds.length) {
    out.push(`Căn cứ (${grounds.length}): ${shorten(grounds[0].line, 150)} [p.${grounds[0].page}]${grounds.length > 1 ? ` và ${grounds.length - 1} căn cứ khác` : ''}`);
  }
  const proposal = lines.find((l) => /^(Theo đề nghị|Xét đề nghị)/.test(l.line));
  if (proposal) out.push(`Đề nghị: ${shorten(proposal.line, 200)} [p.${proposal.page}]`);

  const numbers = mainArticles(pages);
  if (numbers.length) {
    out.push(`Gồm ${numbers[numbers.length - 1]} Điều:`);
    for (const n of numbers.slice(0, 15)) {
      const a = extractArticle(pages, n);
      if (a) out.push(`- ${shorten(a.text.split('\n')[0], 220)} [p.${a.page}]`);
    }
    if (numbers.length > 15) out.push(`- … và ${numbers.length - 15} Điều nữa, đồng chí hỏi từng Điều để xem.`);
  } else {
    const heads = lines.filter((l) => /^(?:[IVX]{1,4}|\d{1,2})[.)]\s+\p{Lu}/u.test(l.line)).slice(0, 10);
    if (heads.length) out.push(`Các mục chính:\n${heads.map((h) => `- ${shorten(h.line, 160)} [p.${h.page}]`).join('\n')}`);
    else out.push('Văn bản không chia Điều hay mục rõ ràng nên chưa tóm tắt được theo bố cục.');
  }

  const rows = lines.filter((l) => l.line.startsWith('|'));
  const data = rows.filter((r) => !/^\|[\s:|-]+\|$/.test(r.line)).slice(1);
  if (rows.length) {
    const header = rows[0].line.split('|').map((c) => c.trim()).filter(Boolean).join(', ');
    out.push(`Bảng kèm theo: ${data.length} dòng; cột: ${shorten(header, 200)} [p.${rows[0].page}]`);
  }

  const at = lines.findIndex((l) => /^Nơi nhận/.test(l.line));
  if (at >= 0) {
    const to = [];
    for (let i = at + 1; i < lines.length && to.length < 5; i += 1) {
      if (/^[.,;\s]+$/.test(lines[i].line)) continue; // dấu chấm rơi lẻ do OCR
      if (!/^[-•]/.test(lines[i].line)) break;
      to.push(lines[i].line.replace(/^[-•]\s*/, '').replace(/[;.]$/, ''));
    }
    if (to.length) out.push(`Nơi nhận: ${to.join('; ')} [p.${lines[at].page}]`);
  }
  out.push('(Tóm tắt theo bố cục, trích nguyên văn. Muốn AI diễn giải bằng lời, đồng chí hỏi "AI tóm tắt chi tiết".)');
  return out.join('\n');
}

const cleanTitle = (title) => String(title || '').replace(/\s+(?:BỘ TRƯỞNG|THỨ TRƯỞNG)[^\p{Ll}]*$/u, '').trim();

/**
 * @returns {Promise<null | {answer, citations, requires_biometric, found}>} null: để đường xử lý khác (AI) trả lời.
 */
async function answerDocQuestion({ pool, sql, parsed, clearance, fileId, salutation, isUnlocked }) {
  if (!parsed.ref && !fileId) return null;
  const docs = await findDocuments({ pool, sql, ref: parsed.ref, clearance, fileId });
  const reply = (body, citations = [], found = false) => ({
    answer: `${salutation}\n${body}`, citations, requires_biometric: citations.some((c) => c.requires_biometric), found,
  });
  // Không có và cao hơn cấp tài khoản trả lời giống nhau, không để lộ văn bản có tồn tại hay không
  if (!docs.length) {
    const said = parsed.ref?.code || parsed.ref?.name?.toUpperCase() || parsed.ref?.number || 'được hỏi';
    return reply(`Không đủ dữ liệu: không tìm thấy văn bản "${said}" trong các văn bản đồng chí đang tra cứu được. Đồng chí vui lòng kiểm tra lại số hiệu hoặc tên văn bản.`);
  }

  const locked = (d) => d.security_level_id >= 3 && !isUnlocked(d);
  const cite = (d, page, snippet) => ({
    file_id: d.file_id,
    document_code: d.document_code || d.file_id,
    title: locked(d) ? 'Văn bản bảo mật' : cleanTitle(d.title),
    page: locked(d) ? 1 : page,
    security_level_name: `Cấp ${d.security_level_id}`,
    snippet: locked(d) ? '[Nội dung Mật - Yêu cầu xác thực vân tay ZK9500 để xem chi tiết]' : snippet,
    requires_biometric: locked(d),
  });

  if (docs.length > 1) {
    return reply('Có nhiều văn bản khớp, đồng chí ghi rõ số hiệu đầy đủ giúp: ' +
      `${docs.slice(0, 5).map((d) => d.document_code || d.original_name).join(', ')}.`);
  }
  const d = docs[0];
  const name = d.document_code || d.original_name;
  if (locked(d)) {
    return reply('Nội dung thuộc văn bản cấp 3 trở lên, đồng chí cần xác thực vân tay để xem.', [cite(d, 1, '')]);
  }

  if (TITLE_KINDS[parsed.kind]) {
    const pages = (await pool.request().input('f', sql.VarChar(50), d.file_id)
      .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no')).recordset || [];
    const lines = flatLines(pages);
    const hit = findArticleByTitle(lines, parsed.kind) || findArticleByBody(lines, parsed.kind);
    // Không có Điều mang tên đó (ví dụ quyết định ngắn): để nơi gọi tìm theo nghĩa
    if (!hit) return parsed.soft ? null : reply(`Không thấy Điều nào mang tên này trong ${name}.`, [cite(d, 1, cleanTitle(d.title))]);
    const text = bodyFrom(lines, hit.index);
    return reply(`Trong ${name}:\n${text} [p.${lines[hit.index].page}]`, [cite(d, lines[hit.index].page, text.slice(0, 220))], true);
  }
  if (FACTS[parsed.kind]) {
    const pages = (await pool.request().input('f', sql.VarChar(50), d.file_id)
      .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no')).recordset || [];
    if (!pages.length) return reply(`${name} chưa được đọc toàn văn nên chưa trích được thông tin này.`);
    const fact = FACTS[parsed.kind](d, pages);
    if (!fact) return reply(`Chưa thấy thông tin này trong chữ đã đọc của ${name} (có thể do chữ trên ảnh chưa đọc được).`, [cite(d, 1, cleanTitle(d.title))]);
    return reply(`Trong ${name}:\n${fact.text}`, [cite(d, fact.page, fact.text.slice(0, 220))], true);
  }
  if (parsed.kind === 'section' || parsed.kind === 'sections') {
    const pages = (await pool.request().input('f', sql.VarChar(50), d.file_id)
      .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no')).recordset || [];
    const lines = flatLines(pages);
    const found = findSections(lines);
    // Văn bản không chia mục La Mã, hoặc không có mục được hỏi: để đường tìm theo nghĩa và AI trả lời như trước
    if (!found.length) return null;
    if (parsed.kind === 'sections') {
      const list = found.map((s) => `- ${s.roman}. ${shorten(s.title, 160)} [p.${s.page}]`).join('\n');
      return reply(`Trong ${name}:\nGồm ${found.length} mục lớn:\n${list}`, [cite(d, found[0].page, found[0].title)], true);
    }
    const k = found.findIndex((s) => s.n === parsed.roman);
    if (k < 0) {
      return reply(`Trong ${name}:\nChỉ thấy ${found.length} mục lớn (${found.map((s) => s.roman).join(', ')}), không có mục ${intToRoman(parsed.roman)}.`,
        [cite(d, found[0].page, found[0].title)], true);
    }
    const body = sectionBody(lines, found, k, ARTICLE_LIMIT);
    const span = body.lastPage > found[k].page ? ` (mục này kéo dài đến trang ${body.lastPage})` : '';
    const note = body.cut ? '\n(Mục dài nên chỉ lấy phần đầu, đồng chí hỏi từng ý để xem tiếp.)' : '';
    return reply(`Trong ${name}:\n${body.text} [p.${found[k].page}]${span}${note}`, [cite(d, found[k].page, body.text.slice(0, 220))], true);
  }
  if (!['article', 'articles', 'all', 'summary'].includes(parsed.kind)) {
    const value = {
      date: d.issued && `Ban hành ngày ${d.issued}.`,
      signer: d.signer && `Người ký: ${d.signer}.`,
      about: cleanTitle(d.title) && `${cleanTitle(d.title)}${d.issued ? ` (ban hành ngày ${d.issued})` : ''}.`,
    }[parsed.kind];
    if (!value && !parsed.soft && parsed.kind === 'signer') {
      return reply(`${name} chưa ghi người ký trong hệ thống. Đồng chí xem chữ ký ở trang cuối phần thân văn bản, hoặc nhờ người đăng bổ sung.`, [cite(d, 1, cleanTitle(d.title))]);
    }
    return reply(value ? `Trong ${name}:\n${value}` : NOT_ENOUGH, value ? [cite(d, 1, cleanTitle(d.title))] : [], Boolean(value));
  }

  const pages = (await pool.request().input('f', sql.VarChar(50), d.file_id)
    .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no')).recordset || [];
  if (!pages.length) return reply(`${name} chưa được đọc toàn văn nên chưa trích được nội dung.`);
  if (parsed.kind === 'summary') {
    return reply(`Trong ${name}:\n${summarizeStructure(d, pages)}`, [cite(d, 1, cleanTitle(d.title))], true);
  }
  if (parsed.kind !== 'article') {
    const numbers = parsed.kind === 'all' ? mainArticles(pages) : parsed.articles;
    const list = numbers.length && listArticles(pages, numbers, parsed.kind === 'all');
    if (list && parsed.cut) list.body += `\n(Chỉ lấy ${MAX_ARTICLES} Điều đầu theo yêu cầu, đồng chí hỏi tiếp các Điều còn lại.)`;
    if (list) return reply(`Trong ${name}:\n${list.body}`, [cite(d, list.page, list.snippet)], true);
    // Văn bản không chia Điều (kế hoạch, công văn) thì "gồm những gì" để AI tóm tắt
    return parsed.kind === 'all' ? null : reply(`Chưa tìm thấy các Điều được hỏi trong ${name}.`, [cite(d, 1, cleanTitle(d.title))]);
  }
  // Có cây điều khoản đã lưu thì lấy đúng nút (Điều, khoản, điểm); chưa có hoặc không thấy thì đọc chữ như cũ
  const viaTree = await require('./ai-clause').articleFromTree({ pool, sql, fileId: d.file_id, article: parsed.article, clause: parsed.clause, point: parsed.point })
    .catch(() => null);
  const article = viaTree || (parsed.point ? null : extractArticle(pages, parsed.article, parsed.clause));
  if (!article) {
    const what = `${parsed.point ? `điểm ${parsed.point} ` : ''}${parsed.clause ? `khoản ${parsed.clause} ` : ''}Điều ${parsed.article}`;
    return reply(`Chưa tìm thấy ${what} trong ${name}.`, [cite(d, 1, cleanTitle(d.title))]);
  }
  const more = article.others.length ? `\n(Điều ${parsed.article} còn xuất hiện ở trang ${article.others.join(', ')}.)` : '';
  return reply(`Trong ${name}:\n${article.text} [p.${article.page}]${more}`, [cite(d, article.page, article.text.slice(0, 220))], true);
}

// Câu cần suy luận thì để model, không trích đoạn thay cho câu trả lời
const SUMMARY_RE = /(tóm tắt|tóm lược|khái quát|sơ lược|tổng quan|nói (?:những )?gì chính|những gì chính|nội dung (?:chính|chủ yếu|cơ bản)|ý chính|(?:điểm|nội dung|gì|điều) (?:nào |gì )?(?:đáng|cần) (?:chú ý|lưu ý|quan tâm)|điểm (?:chính|nổi bật|quan trọng)|có gì (?:nổi bật|quan trọng))/u;
// Muốn model diễn giải thì đi đường AI
const WANTS_MODEL = /((?<![\p{L}])ai(?![\p{L}])|diễn giải|chi tiết|bằng lời|ngắn gọn hơn|dễ hiểu)/u;
const NEEDS_MODEL = /(tóm tắt|so sánh|giải thích(?! từ ngữ)|phân tích|đánh giá|soạn|viết giúp|vì sao|tại sao)/u;
// Điểm tối thiểu: người hỏi nêu tên văn bản / chỉ suy từ câu trước (câu lạc đề đo được cao nhất 0,36)
const MIN_NAMED = 0.45;
const MIN_CONTEXT = 0.48;
const YES_NO_MIN = 0.57; // đo: câu có/không đúng ≥ 0,58; câu hỏi điều văn bản không có ≤ 0,56

// "Đọc Nghị định N cần lưu ý gì?": hỏi cả văn bản. Có thêm việc cụ thể ("nộp hồ sơ theo … cần lưu ý gì") thì không phải tóm tắt
const WHOLE_NOTE_RE = /^(?:khi )?(?:(?:đọc|xem|tìm hiểu|nghiên cứu|với|về|đối với) )?(?:(?:văn bản hợp nhất|vbhn|nghị định|thông tư|quyết định|công văn|kế hoạch|chỉ thị|hướng dẫn|văn bản|tài liệu)(?: này| đó)? )?(?:thì )?(?:tôi )?(?:cần|nên|phải) (?:chú ý|lưu ý|nắm|biết) (?:những |các )?(?:gì|điều gì|điểm gì|điểm nào|nội dung gì|nội dung nào)\s*\??$/u;

const REGISTRY_KINDS = new Set(['date', 'signer', 'code', 'kind', 'agency', 'place', 'signtime', 'pagecount']);

/** "văn bản nào bị Thông tư N thay thế" hỏi về Thông tư N, không phải tìm trên cả kho: đổi sang câu chủ động. */
function toActive(text) {
  const m = text.match(/^(?:những |các )?(?:văn bản|tài liệu|nghị định|thông tư|quyết định)(?: cũ)? nào (?:đã |sẽ )?(?:bị|được) (.*\d.*?) (thay thế|bãi bỏ|thay)\s*\??$/u);
  if (m) return `${m[1]} ${m[2] === 'thay' ? 'thay thế' : m[2]} văn bản nào`;
  // "trước khi có Thông tư N thì áp dụng văn bản nào"
  const before = text.match(/^trước (?:khi có |khi ban hành )?((?:văn bản|nghị định|thông tư|quyết định).*\d\S*) (?:thì )?(?:áp dụng|dùng|thực hiện|theo)(?: theo)? (?:văn bản|quy định|nghị định|thông tư|quyết định) nào\s*\??$/u);
  return before ? `${before[1]} thay thế văn bản nào` : text;
}

/**
 * Câu hỏi tự do về một văn bản đã biết (nêu tên, đang mở, hoặc nhắc ở câu trước): hiểu theo nghĩa.
 * @returns {Promise<null | {answer, citations, requires_biometric, found}>}
 */
async function answerBySemantic({ pool, sql, query, history, clearance, fileId, salutation, isUnlocked, semantic, intentOnly, onMiss }) {
  const text = toActive(sameSpelling(String(query || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()));
  if (!text || text.length > 200) return null;
  const wantsSummary = (SUMMARY_RE.test(text) || WHOLE_NOTE_RE.test(findRef(` ${text} `).text.replace(/\s+/g, ' ').trim())) && !WANTS_MODEL.test(text) && !/(so sánh|giải thích(?! từ ngữ)|phân tích|đánh giá)/u.test(text);
  if (!wantsSummary && NEEDS_MODEL.test(text)) return null;
  // Hỏi tìm trên cả kho ("văn bản nào có…", "có tài liệu nào…"), khác với "được quy định tại văn bản nào" (hỏi trong văn bản đang nói)
  if (/^(?:(?:những|các|có) )?(?:văn bản|tài liệu) nào|(?<![\p{L}])có (?:văn bản|tài liệu) nào/u.test(text)) return null;
  const named = findRef(` ${text} `);
  const remembered = fileId ? null : refFromHistory(history);
  let ref = named.ref || remembered;
  let question = named.text.replace(/\s+/g, ' ').trim();
  if (!ref && !fileId) return null;
  let docs = await findDocuments({ pool, sql, ref, clearance, fileId });
  // Chữ giống tên tệp (S130, QD6984) nhưng không phải văn bản nào: quay về văn bản đang nói tới
  if (!docs.length && named.ref && remembered && !fileId) {
    ref = remembered;
    question = text;
    docs = await findDocuments({ pool, sql, ref, clearance, fileId });
  }
  if (docs.length !== 1) return null;
  const d = docs[0];
  if (question.length < 6) return null;

  const context = { pool, sql, clearance, fileId, salutation, isUnlocked };
  if (wantsSummary) return answerDocQuestion({ ...context, parsed: { kind: 'summary', ref } });
  const asksConfirm = /(?<![\p{L}])(?:đúng|phải) không\s*\??$/u.test(text);
  let intent = await semantic.detectIntent(question);
  // "…, đúng không?" cần xác nhận hay bác bỏ: chỉ trả thẳng khi đó là thông tin đăng ký, còn trích cả một Điều thì chưa phải câu trả lời
  if (intent && !REGISTRY_KINDS.has(intent) && asksConfirm) intent = null;
  if (intent) {
    const reply = await answerDocQuestion({ ...context, parsed: { kind: intent, ref, soft: true } });
    if (reply) return reply;
  }
  if (intentOnly || asksConfirm) return null;

  // đường AI sẽ yêu cầu vân tay; Ollama ở ngoài mạng thì không gửi đoạn cấp 3 trở lên sang để tìm
  if (d.security_level_id >= 3 && (ollamaNgoai() || !isUnlocked(d))) return null;
  const pages = (await pool.request().input('f', sql.VarChar(50), d.file_id)
    .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no')).recordset || [];
  let passages = await semantic.findPassages({ pages, question, minScore: named.ref ? MIN_NAMED : MIN_CONTEXT });
  // "có … không?": đoạn sát nghĩa yếu thì không đủ để trả lời có hay không, để AI xét
  if (passages && /không\s*\??$/u.test(text) && passages[0].score < YES_NO_MIN) passages = null;
  if (!passages) {
    if (onMiss) onMiss(question);
    return null;
  }
  const name = d.document_code || d.original_name;
  return {
    answer: `${salutation}\nTrong ${name}:\n${passages.map((x) => `${x.shown} [p.${x.page}]`).join('\n\n')}`,
    citations: passages.slice(0, 1).map((x) => ({
      file_id: d.file_id, document_code: name, title: cleanTitle(d.title), page: x.page,
      security_level_name: `Cấp ${d.security_level_id}`, snippet: x.text.slice(0, 220), requires_biometric: false,
    })),
    requires_biometric: false,
    found: true,
  };
}

/** Câu nói "thông tư này", "văn bản này" mà không nêu số hiệu hay tên nào để biết là văn bản nào. */
function hoiVanBanNay(query) {
  const text = ` ${String(query || '').normalize('NFC').toLowerCase()} `;
  if (text.trim().split(/\s+/).length > 14 || /kèm theo (?:thông tư|nghị định|quyết định|văn bản) này/u.test(text)) return false; // câu dài tự nó đã đủ chi tiết để tìm
  return /(?<![\p{L}])(?:thông tư|nghị định|quyết định|công văn|kế hoạch|chỉ thị|văn bản|tài liệu) (?:này|đó)(?![\p{L}])/u.test(text) && !/\d+\s*\/\s*[\p{L}\d]/u.test(text) && !findRef(text).ref;
}

module.exports = { TYPES, TITLE_KINDS, hoiVanBanNay, findArticleByTitle, flatLines, parseDocQuestion, findRef, refFromHistory, answerBySemantic, findDocuments, extractArticle, mainArticles, answerDocQuestion };
