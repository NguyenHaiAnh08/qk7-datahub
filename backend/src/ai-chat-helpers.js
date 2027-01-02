// ============================================================
// ai-chat-helpers.js — Phần xử lý câu hỏi của trợ lý AI không cần đến model
//  - Câu hỏi đếm / liệt kê tài liệu: trả lời thẳng từ SQL Server
//  - Đường dự phòng khi AI không trả lời được: tách từ khoá để tra cứu
//  - Nhận biết câu trả lời "không có" để không kèm trích dẫn
//  - Câu hỏi tra cứu (tên người, từ khoá): chỉ đưa ra văn bản thật sự chứa cụm từ đó
// ============================================================

const { foldText, realValue } = require('./doc-code');

const LEVEL_NAMES = { 1: 'Công khai', 2: 'Nội bộ', 3: 'Mật', 4: 'Tối mật', 5: 'Tuyệt mật' };
const LIST_LIMIT = 20;

/** Chữ thường, chuẩn NFC, bỏ dấu câu, đệm khoảng trắng hai đầu để thay theo cả từ. */
const clean = (text) => ` ${String(text || '').normalize('NFC').toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()} `;

/** Bỏ các cụm từ (theo đúng ranh giới từ); trả về chuỗi mới và cờ có cụm nào xuất hiện. */
function take(text, phrases) {
  let found = false;
  let out = text;
  for (const p of phrases) {
    while (out.includes(` ${p} `)) {
      out = out.replace(` ${p} `, ' | ');
      found = true;
    }
  }
  return { out, found };
}

const COUNT_WORDS = ['bao nhiêu', 'có mấy', 'tổng số', 'số lượng', 'tổng cộng', 'thống kê', 'đếm', 'mấy'];
const LIST_WORDS = ['liệt kê', 'danh sách', 'kể tên', 'kể ra', 'nào'];
// Hỏi theo ngày ĐĂNG TẢI lên hệ thống (khác ngày ban hành); cụm dài xét trước
const UPLOAD_WORDS = ['được đăng tải gần đây nhất', 'được đăng tải gần nhất', 'được đăng tải mới nhất', 'được tải lên gần nhất', 'được tải lên mới nhất',
  'được thêm gần nhất', 'được thêm mới nhất', 'đăng tải gần đây nhất', 'đăng tải gần nhất', 'đăng tải mới nhất', 'tải lên gần nhất', 'tải lên mới nhất',
  'thêm gần nhất', 'thêm mới nhất', 'mới được đăng tải', 'mới được tải lên', 'mới đăng tải', 'mới tải lên', 'vừa đăng tải', 'vừa tải lên', 'mới đăng', 'mới thêm'];
// Số viết bằng chữ, chỉ đổi khi đứng ngay trước danh từ tài liệu ("mười tài liệu")
const SO_CHU = { 'hai mươi': 20, 'mười lăm': 15, 'mười hai': 12, 'mười': 10, 'chín': 9, 'tám': 8, 'bảy': 7, 'sáu': 6, 'năm': 5, 'bốn': 4, 'ba': 3, 'hai': 2, 'một': 1 };
const SO_CHU_RE = new RegExp(` (${Object.keys(SO_CHU).join('|')}) (?=(?:tài liệu|văn bản|đầu sách|cuốn sách|quyển sách|cuốn|quyển|sách) )`);
const NEWEST_WORDS = ['mới ban hành nhất', 'gần đây nhất', 'mới đây nhất', 'mới nhất', 'gần nhất', 'vừa mới ban hành', 'vừa ban hành', 'mới ban hành'];
const DOC_NOUNS = ['tài liệu', 'văn bản', 'đầu sách', 'cuốn sách', 'quyển sách', 'sách', 'cuốn', 'quyển'];
const FILLERS = new Set(('trong ở tại của có là các những hiện nay đang hệ thống kho tất cả toàn bộ cho tôi biết xem được ' +
  'giúp hãy xin vậy thế nhé ạ ơi đồng chí trợ lý thuộc loại mức độ cấp mật tổng và đã ra số | ' +
  'phân mục gồm về mặt ban hành ngày ký đó đấy đi ra được').split(' '));
// "về" chỉ được coi là từ đệm khi không còn nội dung nào khác đi kèm (câu hỏi theo chủ đề luôn còn chữ)

/**
 * Chỉ nhận là câu hỏi đếm/liệt kê khi MỌI từ trong câu đều thuộc nhóm đã biết.
 * Còn sót một từ nội dung ("an ninh mạng"...) thì trả null để AI xử lý như bình thường.
 */
function parseStatsQuestion(query) {
  let text = clean(query);
  if (text.trim().length > 200) return null;
  let level = null;
  let year = null;
  let module = null;

  const y = text.match(/ năm (20\d\d) /);
  if (y) { year = Number(y[1]); text = text.replace(y[0], ' '); }

  const n = text.match(/ cấp(?: độ)?(?: mật)? ([1-5]) /);
  if (n) { level = Number(n[1]); text = text.replace(n[0], ' '); }

  if (text.includes(' văn bản số ')) module = 'vanban';
  if (text.includes(' thư viện số ')) module = module ? null : 'sach';
  text = take(text, ['văn bản số', 'thư viện số']).out;

  // Tên cấp mật; cụm dài xét trước để "tối mật" không bị hiểu là "mật"
  for (const [name, lv] of [['tuyệt mật', 5], ['tối mật', 4], ['công khai', 1], ['nội bộ', 2], ['cấp mật', null], ['cấp độ mật', null], ['mật', 3]]) {
    const r = take(text, [name]);
    if (r.found) {
      text = r.out;
      if (lv && !level) level = lv;
    }
  }

  // "đăng tải gần nhất": theo ngày đưa lên hệ thống. "mới nhất / gần nhất": theo ngày ban hành
  const upload = take(text, UPLOAD_WORDS);
  const newest = take(upload.out, NEWEST_WORDS);
  text = newest.out.replace(SO_CHU_RE, (m, chu) => ` ${SO_CHU[chu]} `);
  // "liệt kê 5 tài liệu", "5 văn bản": số lượng muốn xem (tối đa LIST_LIMIT)
  let limit = null;
  const nm = text.match(/ (?:liệt kê|kể tên|cho xem|xem|top) (\d{1,2}) /) || text.match(/ (\d{1,2}) (?=(?:tài liệu|văn bản|đầu sách|cuốn sách|quyển sách|sách) )/);
  if (nm) { limit = Math.min(LIST_LIMIT, Math.max(1, Number(nm[1]))); text = text.replace(nm[1], ' '); }

  const count = take(text, COUNT_WORDS);
  const list = take(count.out, LIST_WORDS);
  const nouns = take(list.out, DOC_NOUNS);
  const hasNoun = nouns.found || module !== null;
  if (!hasNoun || !(count.found || list.found || newest.found || upload.found)) return null;
  if (!module && /sách|cuốn|quyển/.test(clean(query).replaceAll(' danh sách ', ' '))) module = 'sach';
  if (nouns.out.split(' ').some((w) => w && !FILLERS.has(w))) return null;

  if (upload.found) return { kind: 'newest', by: 'upload', module, level, year, limit: limit || 10 };
  if (newest.found && !count.found) return { kind: 'newest', module, level, year, limit: limit || 1 };
  // Vừa hỏi số lượng vừa hỏi "là những tài liệu nào": liệt kê (câu trả lời liệt kê luôn kèm tổng số)
  return { kind: list.found ? 'list' : 'count', module, level, year, limit };
}

// "đó là những tài liệu nào", "liệt kê các tài liệu đó": hỏi tiếp câu đếm ngay trước
const FOLLOW_RE = /^ (?:(?:vậy|thế) )?(?:(?:đó|đấy) (?:là )?(?:những |các )?(?:tài liệu|văn bản|cuốn sách|sách)? ?(?:nào|gì)|(?:là )?(?:những|các) (?:tài liệu|văn bản|cuốn sách|sách) (?:nào|gì)(?: vậy| thế)?|(?:liệt kê|kể tên|kể ra|cho (?:tôi )?xem) (?:ra |giúp )?(?:(?:chúng|những|các)(?: (?:tài liệu|văn bản|cuốn sách|sách))?(?: (?:đó|đấy|này))?)?(?: (?:ra|đi))?) (?:(?:đi|nhé|ạ) )?$/u;

/** Câu hỏi nối tiếp câu đếm: liệt kê 10 tài liệu đăng tải gần nhất, cùng phạm vi (kho, năm, cấp) với câu đếm. */
function parseFollowList(query, history) {
  if (!FOLLOW_RE.test(clean(query))) return null;
  // Chỉ xét câu người hỏi ngay trước (khung chat có thể gửi kèm chính câu đang hỏi trong lịch sử)
  const truoc = [...(history || [])].reverse().find((t) => t?.role === 'user' && clean(t.content) !== clean(query));
  const q = truoc ? parseStatsQuestion(truoc.content) : null;
  if (!q || q.kind === 'newest') return null;
  return { ...q, kind: 'newest', by: 'upload', limit: 10 };
}

/** Lấy số liệu đúng theo quy tắc hiển thị của hai trang danh sách. */
async function queryStats({ pool, sql, parsed, clearance, modules }) {
  const out = [];
  for (const module of modules) {
    const scope = module === 'sach'
      // Thư viện số chỉ hiển thị sách công khai
      ? `FROM DOCUMENT d JOIN LIBRARY_ITEM li ON li.file_id = d.file_id
         WHERE d.deleted_at IS NULL AND d.security_level_id = 1 AND d.security_level_id <= @clr`
      : `FROM DOCUMENT d WHERE d.deleted_at IS NULL AND d.security_level_id <= @clr
         AND d.file_id NOT LIKE 'DOC-LEC-%' AND d.file_id NOT LIKE 'LIB-%'`;
    const filters = `${parsed.level ? ' AND d.security_level_id = @lv' : ''}${parsed.year ? ' AND YEAR(d.issued_date) = @year' : ''}`;
    const request = () => {
      const r = pool.request().input('clr', sql.Int, clearance);
      if (parsed.level) r.input('lv', sql.Int, parsed.level);
      if (parsed.year) r.input('year', sql.Int, parsed.year);
      return r;
    };
    const levels = (await request().query(
      `SELECT d.security_level_id AS lv, COUNT(*) AS n ${scope}${filters} GROUP BY d.security_level_id ORDER BY d.security_level_id`
    )).recordset;
    let items = [];
    if (parsed.kind === 'list') {
      // Tên văn bản cấp 3 trở lên không liệt kê trong khung chat
      const top = Math.min(LIST_LIMIT, Math.max(1, Number(parsed.limit) || LIST_LIMIT));
      items = (await request().query(
        `SELECT TOP ${top} d.document_code, d.title ${scope}${filters} AND d.security_level_id <= 2
         ORDER BY d.issued_date DESC, d.document_code`
      )).recordset;
    } else if (parsed.kind === 'newest' && parsed.by === 'upload') {
      const top = Math.min(LIST_LIMIT, Math.max(1, Number(parsed.limit) || 10));
      items = (await request().query(
        `SELECT TOP ${top} d.document_code, d.title, d.created_at ${scope}${filters} AND d.security_level_id <= 2
         ORDER BY d.created_at DESC, d.document_code`
      )).recordset;
    } else if (parsed.kind === 'newest') {
      // Mới nhất theo NGÀY BAN HÀNH (không phải ngày đăng tải); văn bản chưa có ngày ban hành thì bỏ qua
      const top = Math.min(LIST_LIMIT, Math.max(1, Number(parsed.limit) || 1));
      items = (await request().query(
        `SELECT TOP ${top} d.document_code, d.title, d.issued_date ${scope}${filters} AND d.security_level_id <= 2 AND d.issued_date IS NOT NULL
         ORDER BY d.issued_date DESC, d.document_code`
      )).recordset;
    }
    out.push({ module, levels, items, total: levels.reduce((a, r) => a + r.n, 0) });
  }
  return out;
}

function formatStats({ parsed, results, salutation }) {
  const scopeText = [
    parsed.level ? `cấp ${parsed.level} - ${LEVEL_NAMES[parsed.level]}` : '',
    parsed.year ? `ban hành năm ${parsed.year}` : '',
  ].filter(Boolean).join(', ');
  const lines = [salutation, 'Số liệu lấy trực tiếp từ cơ sở dữ liệu, trong phạm vi cấp quyền của đồng chí:'];
  for (const r of results) {
    const name = r.module === 'sach' ? 'Thư viện số' : 'Văn bản số';
    const noun = r.module === 'sach' ? 'cuốn sách/tài liệu' : 'tài liệu';
    if (parsed.kind === 'newest') {
      const fmtDate = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '?' : `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`; };
      if (parsed.by === 'upload') {
        lines.push(`\n**${name}**: ${r.total} ${noun}${scopeText ? ` ${scopeText}` : ''}.${r.items.length ? ` ${r.items.length} tài liệu đăng tải gần nhất:` : ''}`);
        r.items.forEach((d, i) => lines.push(`${i + 1}. ${d.document_code || '(chưa có số hiệu)'} — ${d.title} (đăng tải ${fmtDate(d.created_at)})`));
        const open = r.total - r.levels.filter((x) => x.lv >= 3).reduce((a2, x) => a2 + x.n, 0);
        if (open > r.items.length) lines.push(`(Còn ${open - r.items.length} tài liệu nữa, xem tại trang ${name}.)`);
      } else if (!r.items.length) {
        lines.push(`\n**${name}**: Không đủ dữ liệu: chưa có ${noun} nào có ngày ban hành${scopeText ? ` ${scopeText}` : ''} để so sánh.`);
      } else {
        lines.push(`\n**${name}** — ${r.items.length === 1 ? 'tài liệu có ngày ban hành mới nhất' : `${r.items.length} tài liệu có ngày ban hành mới nhất`}${scopeText ? ` (${scopeText})` : ''}:`);
        r.items.forEach((d, i) => lines.push(`${i + 1}. ${d.document_code || '(chưa có số hiệu)'} — ${d.title} (ban hành ${fmtDate(d.issued_date)})`));
      }
      const secretNew = r.levels.filter((x) => x.lv >= 3).reduce((a2, x) => a2 + x.n, 0);
      if (secretNew) lines.push(`(${secretNew} văn bản cấp 3 trở lên không xét ở đây, xem tại trang ${name}.)`);
      continue;
    }
    let line = `\n**${name}**: ${r.total} ${noun}${scopeText ? ` ${scopeText}` : ''}.`;
    if (!parsed.level && r.levels.length > 1) {
      line += ` Trong đó: ${r.levels.map((x) => `${LEVEL_NAMES[x.lv] || `cấp ${x.lv}`} ${x.n}`).join(', ')}.`;
    }
    lines.push(line);
    if (parsed.kind === 'list') {
      r.items.forEach((d, i) => lines.push(`${i + 1}. ${d.document_code || '(chưa có số hiệu)'} — ${d.title}`));
      const secret = r.levels.filter((x) => x.lv >= 3).reduce((a, x) => a + x.n, 0);
      const open = r.total - secret;
      if (open > r.items.length) lines.push(`(Còn ${open - r.items.length} tài liệu nữa, xem tại trang ${name}.)`);
      if (secret) lines.push(`(${secret} văn bản cấp 3 trở lên không liệt kê tại đây, xem tại trang ${name}.)`);
    }
  }
  return lines.join('\n');
}

// Những từ hỏi và từ đệm bị bỏ khi tra cứu dự phòng
const QUESTION_PHRASES = [
  'văn bản số', 'thư viện số', 'tài liệu nào', 'văn bản nào', 'sách nào', 'tài liệu', 'văn bản',
  'như thế nào', 'thế nào', 'là gì', 'làm sao', 'bao nhiêu', 'liên quan đến', 'liên quan tới', 'liên quan',
  'nói về', 'đề cập đến', 'đề cập', 'viết về', 'quy định về', 'được định nghĩa', 'định nghĩa',
  'có thông tin về', 'thông tin về', 'có chứa', 'nhắc đến', 'nhắc tới',
  'cho tôi biết', 'cho biết', 'đồng chí', 'trợ lý', 'nội dung', 'tìm kiếm', 'tìm', 'tra cứu',
  'trong', 'nào', 'gì', 'có', 'là', 'về', 'của', 'các', 'những', 'hãy', 'xin', 'giúp', 'tôi', 'không', 'ạ', 'nhé',
];

/** phrase: cụm từ dài nhất còn lại sau khi bỏ từ hỏi; words: mọi từ còn lại. */
function extractKeywords(query) {
  const segments = take(clean(query), QUESTION_PHRASES).out.split('|').map((s) => s.trim()).filter(Boolean);
  const phrase = segments.slice().sort((a, b) => b.split(' ').length - a.split(' ').length)[0] || '';
  const words = [...new Set(segments.join(' ').split(' ').filter((w) => w.length > 1))].slice(0, 8);
  return { phrase, words };
}

// ─── Tra cứu: "văn bản nào nói về X", hoặc chỉ gõ một cái tên / từ khoá ───

const LOOKUP_LIMIT = 10;
// Cụm nối đứng ngay trước nội dung cần tìm; cụm dài xét trước
const LOOKUP_LINKS = ['có liên quan đến', 'có liên quan tới', 'liên quan đến', 'liên quan tới', 'có thông tin về', 'thông tin về',
  'có nói về', 'nói về', 'đề cập đến', 'đề cập tới', 'đề cập', 'nhắc đến', 'nhắc tới', 'viết về', 'quy định về',
  'có chứa', 'có nhắc', 'có từ khoá', 'có từ khóa', 'có từ', 'về'];
// Có một trong các từ này thì là câu hỏi thật sự, để AI trả lời
const QUESTION_WORDS = new Set(('gì nào sao thế bao nhiêu mấy ai đâu khi không chưa là làm hãy cho tôi mình bạn chào cảm ơn ' +
  'tóm tắt giải thích so sánh hỏi giúp được phải nên cần vậy này đó kia còn thì như').split(' '));

// Từ để hỏi thật sự; các từ khác trong QUESTION_WORDS (không, được, cần…) vẫn có thể nằm trong tên văn bản
const ASK_WORDS = new Set('gì nào sao bao nhiêu mấy ai đâu'.split(' '));

/**
 * strict = true: người dùng hỏi thẳng "văn bản nào có X" nên không tìm thấy thì nói không thấy.
 * strict = false: chỉ gõ một cụm từ ngắn; không khớp chữ nào thì để AI xử lý tiếp.
 */
function parseLookupQuestion(query) {
  const text = clean(query).trim().replace(/ (không|ạ|nhé|vậy|thế)$/, '')
    .replace(/ (?:thì )?(?:nằm |quy định )?(?:phải |cần |nên )?(?:đọc|xem|tìm|tra|ở|trong)(?: ở| trong)? (?:văn bản|tài liệu) nào$/, ' ở văn bản nào');
  if (!text || text.length > 260) return null;
  const isTerm = (t) => t.length > 1 && t.split(' ').length <= 8 && !t.split(' ').some((w) => QUESTION_WORDS.has(w));
  // Số hiệu văn bản có nhánh xử lý riêng
  if (/\d+\s*[/-]\s*[\p{L}\d]/u.test(String(query))) return null;

  const who = text.match(/^(.+?) là ai$/);
  if (who && isTerm(who[1])) return { term: who[1], strict: true };

  if (/(^| )(tài liệu|văn bản|sách)( |$)/.test(text) && /(^| )(nào|những|các|tìm|có)( |$)/.test(text)) {
    for (const link of LOOKUP_LINKS) {
      const at = ` ${text} `.indexOf(` ${link} `);
      if (at < 0) continue;
      const term = ` ${text} `.slice(at + link.length + 2).trim().replace(/ ở văn bản nào$/, '');
      if (isTerm(term)) return { term, strict: true };
      // Chủ đề dài, chép gần đúng tên văn bản: tìm theo tên; không thấy thì để AI xử lý chứ không kết luận là không có
      const words = term.split(' ');
      return words.length >= 4 && words.length <= 40 && !words.some((w) => ASK_WORDS.has(w)) ? { term, strict: false } : null;
    }
    return null;
  }

  const found = text.match(/^(?:tìm kiếm|tra cứu|tìm) (.+)$/);
  const bare = found ? found[1] : text;
  return isTerm(bare) && bare.split(' ').length >= 2 ? { term: bare, strict: false } : null;
}

/** Có dấu thì so đúng dấu; gõ không dấu thì so bỏ dấu. */
const collationFor = (term) => (/[^\x00-\x7f]/.test(term) ? '' : ' COLLATE Latin1_General_100_CI_AI');
// Câu hỏi đã bỏ dấu câu (clean) nên cột cũng phải bỏ: "tài sản, thu nhập" khớp "tài sản thu nhập"
const flatColumn = (col) => `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${col}, CHAR(13), ' '), CHAR(10), ' '), ',', ' '), ';', ' '), ':', ' '), '  ', ' ')`;
const likeText = (v) => `%${String(v).replace(/[\\%_[]/g, '\\$&')}%`;

function excerpt(content, term) {
  const flat = String(content || '').normalize('NFC').replace(/\s+/g, ' ');
  const fold = (v) => v.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
  const at = fold(flat).indexOf(fold(term));
  // Bỏ dấu không làm đổi số ký tự của chuỗi NFC tiếng Việt
  const start = Math.max(0, at - 70);
  return `${start ? '…' : ''}${flat.slice(start, start + 200).trim()}…`;
}

const LINK_WORDS = new Set('về của các những trong và với đối theo cho từ tại thuộc một số việc là được có thì bị do ở'.split(' '));
/**
 * Không văn bản nào chứa đúng cụm: tìm theo TÊN văn bản, người hỏi nhớ gần đúng ("bộ tiêu chí đánh giá trách nhiệm giải trình").
 * Cần từ 3 từ có nghĩa trở lên và khớp ít nhất 80% số từ đó. Vẫn chỉ trong phạm vi cấp mật của người hỏi.
 */
async function byTitleWords({ pool, sql, term, clearance }) {
  const marked = /[^\x00-\x7f]/.test(term); // người hỏi gõ có dấu thì so đúng dấu
  const norm = (v) => ` ${(marked ? String(v || '').normalize('NFC').toLowerCase() : foldText(v)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  // Đã nêu đích danh văn bản ("… của nghị định 15") thì không đoán sang văn bản khác tên gần giống
  if (/(?:hợp nhất|nghị định|thông tư|quyết định|công văn|kế hoạch|chỉ thị|văn bản) (?:số )?\d/u.test(term) || /(?:hop nhat|nghi dinh|thong tu|quyet dinh|cong van|ke hoach|chi thi|van ban) (?:so )?\d/.test(foldText(term))) return [];
  const wants = [...new Set(norm(term).trim().split(' '))].filter((w) => w.length > 1 && !LINK_WORDS.has(w));
  if (wants.length < 3) return [];
  const rows = (await pool.request().input('clr', sql.Int, clearance).query(
    `SELECT TOP 5000 d.file_id, d.document_code, d.title, d.summary, d.security_level_id, d.signer, 0 AS signer_match
     FROM DOCUMENT d WHERE d.deleted_at IS NULL AND d.security_level_id <= @clr AND d.file_id NOT LIKE 'DOC-LEC-%' ORDER BY d.issued_date DESC`
  )).recordset || [];
  const scored = rows.map((d) => { const t = norm(d.title); return { d, hit: wants.filter((w) => t.includes(` ${w} `)).length / wants.length }; })
    .filter((x) => x.hit >= 0.8).sort((a, b) => b.hit - a.hit);
  return scored.filter((x) => x.hit >= scored[0].hit - 0.1).slice(0, 5).map((x) => x.d);
}

/**
 * Văn bản có chứa đúng cụm từ, ở số hiệu / tên / trích yếu / người ký / chữ trong trang.
 * Chữ trong trang chỉ dò ở cấp 1-2: khớp nội dung văn bản mật cũng là lộ thông tin.
 */
async function lookupDocs({ pool, sql, term, clearance }) {
  const coll = collationFor(term);
  const like = (col) => `${col}${coll} LIKE @q ESCAPE '\\'`;
  const title = flatColumn('d.title');
  const pageMatch = like(flatColumn('p.content'));
  const request = () => pool.request().input('clr', sql.Int, clearance).input('q', sql.NVarChar(500), likeText(term));
  const rows = (await request().query(
    `SELECT TOP ${LOOKUP_LIMIT + 1} d.file_id, d.document_code, d.title, d.summary, d.security_level_id, d.signer,
       CASE WHEN ${like('d.signer')} THEN 1 ELSE 0 END AS signer_match
     FROM DOCUMENT d
     WHERE d.deleted_at IS NULL AND d.security_level_id <= @clr AND d.file_id NOT LIKE 'DOC-LEC-%'
       AND (${like('d.document_code')} OR ${like(title)} OR ${like('d.summary')} OR ${like('d.signer')}
         OR (d.security_level_id <= 2 AND EXISTS (SELECT 1 FROM DOCUMENT_PAGE p WHERE p.file_id = d.file_id AND ${pageMatch})))
     ORDER BY signer_match DESC, d.issued_date DESC`
  )).recordset || [];

  const items = rows.length ? rows.slice(0, LOOKUP_LIMIT) : await byTitleWords({ pool, sql, term, clearance });
  for (const d of items) {
    d.title = realValue(d.title) || '(chưa có tên văn bản)';
    d.pages = [];
    d.snippet = d.summary || '';
    if (d.security_level_id > 2) continue;
    const pages = (await request().input('fid', sql.VarChar(50), d.file_id).query(
      `SELECT p.page_no, p.content FROM DOCUMENT_PAGE p WHERE p.file_id = @fid AND ${pageMatch} ORDER BY p.page_no`
    )).recordset || [];
    d.pages = pages.map((p) => p.page_no);
    if (pages.length) d.snippet = excerpt(pages[0].content, term);
  }
  return { items, more: rows.length > LOOKUP_LIMIT };
}

/** Câu trả lời tra cứu; văn bản cấp 3 trở lên chưa mở khoá thì không nêu tên. */
function formatLookup({ term, items, more, salutation, isUnlocked }) {
  if (!items.length) {
    return `${salutation}\nKhông đủ dữ liệu: không có văn bản nào chứa "${term}" trong các văn bản đồng chí đang tra cứu được.`;
  }
  const open = items.filter((d) => d.security_level_id <= 2 || isUnlocked(d));
  const locked = items.length - open.length;
  const lines = [salutation];
  const byName = open.every((d) => !d.pages.length && !d.signer_match);
  if (open.length) lines.push(`Có ${open.length} văn bản ${byName ? 'có tên khớp với' : 'chứa'} "${term}":`);
  open.forEach((d, i) => {
    const where = [];
    if (d.signer_match) where.push(`người ký: ${d.signer}`);
    if (d.pages.length) where.push(`trang ${d.pages.slice(0, 10).join(', ')}${d.pages.length > 10 ? ` và ${d.pages.length - 10} trang nữa` : ''}`);
    if (!where.length) where.push('ở tên hoặc trích yếu');
    lines.push(`${i + 1}. **${d.document_code || d.file_id}** — ${d.title} (${where.join('; ')})`);
  });
  if (locked) lines.push(`Có ${locked} văn bản cấp 3 trở lên liên quan, cần xác thực vân tay để xem.`);
  if (more) lines.push(`(Còn văn bản khác cũng khớp, đồng chí hỏi cụ thể hơn để thu hẹp.)`);
  return lines.join('\n');
}

const NO_ANSWER_RE = /(nội dung này không có trong các văn bản thuộc phạm vi cấp quyền( hiện tại)?|chưa tìm thấy đủ bằng chứng để trả lời câu hỏi này|không đủ dữ liệu để trả lời[^.]*\.)/i;

/** Câu trả lời chỉ gồm lời chào và câu "không có trong các văn bản..." */
function isNoAnswer(answer) {
  const text = String(answer || '').normalize('NFC');
  if (!NO_ANSWER_RE.test(text)) return false;
  const rest = text.replace(NO_ANSWER_RE, ' ').replace(/báo cáo[^,.:\n]*[,.:]?/i, ' ');
  return rest.replace(/[^\p{L}\p{N}]/gu, '').length < 30;
}

module.exports = { parseStatsQuestion, parseFollowList, queryStats, formatStats, extractKeywords, isNoAnswer, parseLookupQuestion, lookupDocs, formatLookup };
