// ============================================================
// ai-followup.js — Giữ mạch hội thoại và liệt kê tài liệu theo người ký, trả thẳng từ CSDL (không cần model):
//  - "vậy tài liệu xyz?"            : hỏi lại câu trước cho văn bản xyz
//  - "tài liệu nào do ông A ký?"    : 4 tài liệu mới nhất, còn lại "xem thêm"
//  - "xem thêm"                     : toàn bộ, chỉ mã số
//  - "tiêu đề của từng tài liệu"    : lúc đó mới hiện tiêu đề
// Trạng thái không lưu ở máy chủ: đọc lại từ dòng tiêu đề danh sách trong lịch sử trò chuyện,
// rồi truy vấn lại theo cấp mật hiện tại của người hỏi (lịch sử do trình duyệt gửi nên không được tin).
// ============================================================
const { foldText, realValue } = require('./doc-code');
const { findRef, refFromHistory, parseDocQuestion, findDocuments } = require('./ai-article');

const FIRST_PAGE = 4;
const MAX_CODES = 200;
const MAX_TITLES = 50;

const normalize = (q) => String(q || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').replace(/[\s?.!]+$/u, '').trim();

// ─── "vậy tài liệu xyz?" ────────────────────────────────────
const SWITCH_WORDS = new Set('vậy còn thế thì sao tài liệu văn bản quyết định thông tư nghị chỉ thị kế hoạch công báo hướng dẫn số ạ nhé đó kia với của hỏi cả'.split(' '));

/** Câu chỉ nêu một văn bản khác (không hỏi gì thêm) -> ref của văn bản đó, ngược lại null. */
function switchRef(query) {
  const { ref, text } = findRef(` ${normalize(query)} `);
  if (!ref) return null;
  const words = text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  return words.every((w) => SWITCH_WORDS.has(w)) ? ref : null;
}

const isListTurn = (query) => {
  const text = normalize(query);
  return MORE_RE.test(text) || TITLES_RE.test(text) || Boolean(parseSignerQuestion(query));
};

/** @returns {null | object} câu hỏi trước đó áp cho văn bản mới; null = để đường khác xử lý */
function parseSwitchQuestion(query, history) {
  const ref = switchRef(query);
  if (!ref) return null;
  for (const turn of [...(history || [])].reverse()) {
    // Bỏ qua câu đổi văn bản và câu liệt kê (theo người ký, "xem thêm", "tiêu đề"): chúng không hỏi về một văn bản
    if (turn?.role !== 'user' || switchRef(turn.content) || isListTurn(turn.content)) continue;
    const before = parseDocQuestion(turn.content);
    // Câu trước là câu hỏi tự do thì không đoán, để AI xử lý
    return before ? { ...before, ref } : null;
  }
  return { kind: 'about', ref };
}

// ─── Liệt kê theo người ký ──────────────────────────────────
const MORE_RE = /^(?:(?:vậy|thế) )?(?:cho (?:tôi )?)?(?:xem thêm|xem tất cả|xem hết|liệt kê (?:hết|tất cả|toàn bộ)|hiện (?:hết|tất cả|toàn bộ))(?: (?:đi|nhé|ạ|tài liệu|văn bản|các tài liệu|các văn bản))*$/u;
const TITLES_RE = /^(?:(?:vậy|thế) )?(?:(?:cho (?:tôi )?|xem |hiện |liệt kê )+(?:xem )?)?(?:các )?tiêu đề(?: (?:của )?(?:(?:từng|các|những|mỗi) )?(?:tài liệu|văn bản)(?: (?:đó|này|trên))?)?(?: (?:là gì|đi|nhé|ạ))?$/u;
const HEADER_RE = /^Có (\d+) tài liệu do (.+?) ký \(trong phạm vi cấp quyền\)/mu;
const ASKS_LIST = /(?<![\p{L}])(?:nào|những|các|mấy|bao nhiêu|liệt kê|danh sách)(?![\p{L}])/u;
const BY_SIGNER = [
  /(?<![\p{L}])(?:do|của) (.+?) (ký ban hành|ban hành|ký)(?: (?:không|vậy|ạ|thế|nhỉ))*$/u,
  /^(?:(?:vậy|còn|thế) )?(.+?) (?:đã )?(ký ban hành|ký) (?:những |các )?(?:tài liệu|văn bản) (?:nào|gì)$/u,
];
const HONORIFIC = /^(?:(?:đồng chí|đ\/c|ông|bà|ô\.?|anh|chị) )+/u;
const PRONOUN = /^(?:ấy|đó|này|trên|người (?:đó|này|ấy|trên)(?: ký)?)$/u;

/** @returns {null | {name:string, verb:string}} name rỗng = đại từ ("ông ấy"), lấy từ văn bản đang nói tới */
function parseSignerQuestion(query) {
  const text = normalize(query);
  if (text.length > 160 || !/(tài liệu|văn bản)/u.test(text) || !ASKS_LIST.test(text)) return null;
  for (const re of BY_SIGNER) {
    const m = text.match(re);
    if (!m) continue;
    const name = m[1].replace(HONORIFIC, '').trim();
    if (!name || PRONOUN.test(name)) return { name: '', verb: m[2] };
    if (name === 'ai' || name.length < 2 || name.split(' ').length > 8) return null;
    return { name, verb: m[2] };
  }
  return null;
}

async function signedDocuments({ pool, sql, clearance }) {
  return ((await pool.request().input('clr', sql.Int, clearance).query(
    `SELECT TOP 5000 file_id, document_code, original_name, title, security_level_id, signer,
            CONVERT(varchar(10), issued_date, 103) AS issued
     FROM DOCUMENT
     WHERE deleted_at IS NULL AND security_level_id <= @clr AND file_id NOT LIKE 'DOC-LEC-%' AND signer IS NOT NULL
     ORDER BY issued_date DESC, file_id DESC`
  )).recordset || []).filter((d) => realValue(d.signer));
}

/** Khớp người ký theo từ trọn vẹn, không phân biệt dấu cách thừa và hoa thường. */
const bySigner = (docs, names) => {
  const wants = names.map((n) => ` ${foldText(n).replace(/\s+/g, ' ').trim()} `);
  return docs.filter((d) => {
    const signer = ` ${foldText(d.signer).replace(/\s+/g, ' ').trim()} `;
    return wants.some((w) => signer.includes(w));
  });
};

const codeOf = (d) => d.document_code || d.original_name || d.file_id;

/**
 * @returns {Promise<null | {answer:string, citations:[], requires_biometric:false}>} null: không phải câu thuộc nhóm này
 */
async function answerSignerList({ pool, sql, query, history, clearance, salutation, isUnlocked }) {
  const text = normalize(query);
  const reply = (body) => ({ answer: `${salutation}\n${body}`, citations: [], requires_biometric: false });

  // "xem thêm" / "tiêu đề": chỉ có nghĩa khi ngay trước đó đã có một danh sách
  const wantsMore = MORE_RE.test(text);
  const wantsTitles = !wantsMore && TITLES_RE.test(text);
  if (wantsMore || wantsTitles) {
    const header = [...(history || [])].reverse()
      .map((t) => (t?.role === 'assistant' ? String(t.content || '').normalize('NFC').match(HEADER_RE) : null))
      .find(Boolean);
    if (!header) return null;
    const signer = header[2];
    const docs = bySigner(await signedDocuments({ pool, sql, clearance }), signer.split(' / '));
    if (!docs.length) return reply('Không đủ dữ liệu: không còn tài liệu nào thuộc danh sách này.');
    const head = `Có ${docs.length} tài liệu do ${signer} ký (trong phạm vi cấp quyền):`;
    if (wantsMore) {
      const lines = docs.slice(0, MAX_CODES).map((d) => `- ${codeOf(d)}`);
      if (docs.length > MAX_CODES) lines.push(`(Chỉ hiện ${MAX_CODES} tài liệu mới nhất.)`);
      return reply(`${head}\n${lines.join('\n')}\nMuốn xem tiêu đề, đồng chí hỏi "tiêu đề của từng tài liệu".`);
    }
    const lines = docs.slice(0, MAX_TITLES).map((d) => {
      const hidden = d.security_level_id >= 3 && !isUnlocked(d);
      return `- ${codeOf(d)} — ${hidden ? 'Văn bản bảo mật (cần xác thực vân tay)' : (d.title || 'chưa có tiêu đề')}`;
    });
    if (docs.length > MAX_TITLES) lines.push(`(Chỉ hiện tiêu đề ${MAX_TITLES} tài liệu mới nhất.)`);
    return reply(`${head}\n${lines.join('\n')}`);
  }

  const asked = parseSignerQuestion(query);
  if (!asked) return null;
  let { name } = asked;
  if (!name) {
    const ref = refFromHistory(history);
    const found = ref ? await findDocuments({ pool, sql, ref, clearance }) : [];
    if (found.length !== 1) return reply('Đồng chí nêu rõ tên người ký giúp.');
    if (!found[0].signer) return reply(`${codeOf(found[0])} chưa có thông tin người ký.`);
    name = String(found[0].signer);
  }
  const docs = bySigner(await signedDocuments({ pool, sql, clearance }), [name]);
  if (!docs.length) {
    // "do Bộ Quốc phòng ban hành" là hỏi cơ quan, không phải người ký: để đường khác trả lời
    return asked.verb === 'ban hành' ? null : reply(`Không đủ dữ liệu: không có tài liệu nào do "${name}" ký trong các văn bản đồng chí đang tra cứu được.`);
  }
  const signers = [...new Set(docs.map((d) => String(d.signer).trim()))];
  const lines = docs.slice(0, FIRST_PAGE).map((d) => `- ${codeOf(d)}${d.issued ? ` (ngày ${d.issued})` : ''}`);
  if (docs.length > FIRST_PAGE) lines.push(`Còn ${docs.length - FIRST_PAGE} tài liệu nữa. Đồng chí gõ "xem thêm" để xem toàn bộ mã số.`);
  lines.push('Muốn xem tiêu đề, đồng chí hỏi "tiêu đề của từng tài liệu".');
  return reply(`Có ${docs.length} tài liệu do ${signers.join(' / ')} ký (trong phạm vi cấp quyền):\n${lines.join('\n')}`);
}

module.exports = { parseSwitchQuestion, parseSignerQuestion, answerSignerList };
