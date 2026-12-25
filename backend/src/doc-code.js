// ============================================================
// doc-code.js — Nhận diện số hiệu văn bản trong câu hỏi AI (khớp với boxchat/core/agent_tutor.py)
// ============================================================

// Bỏ dấu tiếng Việt (Đ thành D) và chữ hoa/thường: "ND" và "NĐ" coi như nhau.
function foldText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

const DOC_CODE_RE = /\d[\d.]*(?:[/\-_][\p{L}\p{N}_.]+)+/gu;

// Số hiệu như 880/KH, 39-KH/ĐU, 42/2022/NĐ-CP. Chuỗi chỉ có số (ngày 15/12/2026, trang 10/20) không tính.
// "NĐ 14/2026", "Quyết định số 14/2026": số/năm có loại văn bản đứng trước (không có chữ này thì "12/2026" có thể là tháng/năm)
const KIND = '(?:văn bản hợp nhất|vbhn|nghị định|nghị quyết|quyết định|thông tư|chỉ thị|kế hoạch|công văn|pháp lệnh|luật|văn bản|nđ|nd|nq|qđ|qd|tt|ct|kh|cv|vb)';
const KIND_NUM_YEAR_RE = new RegExp(`${KIND}\\s*(?:số|so)?\\s*(\\d{1,5})\\s*/\\s*((?:19|20)\\d\\d)(?![\\d/])`, 'giu');

function findDocCodes(query) {
  const found = [];
  const text = String(query || '');
  for (const m of text.match(DOC_CODE_RE) || []) {
    const code = m.replace(/\.+$/, '');
    if (/\p{L}/u.test(code)) found.push(code);
  }
  // Chỉ thêm khi chưa có số hiệu đầy đủ chứa nó (14/2026/NĐ-CP đã đủ thì thôi)
  for (const m of text.matchAll(KIND_NUM_YEAR_RE)) {
    const code = `${m[1]}/${m[2]}`;
    if (!found.some((f) => f.includes(code))) found.push(code);
  }
  return found;
}

// Người đăng (hoặc máy đọc) để lại chữ giữ chỗ thay cho thông tin chưa đọc được: coi là chưa có, đừng đọc ra như tên người hay tên văn bản
const PLACEHOLDER_RE = /^(?:khong (?:doc )?(?:duoc|ro|co|biet|xac dinh)|chua (?:ro|co|biet|xac dinh)|n\/?a|null|undefined|none|[\s.\-_?…]*)$/;

/** Giá trị thật của người ký, tên văn bản…; null khi ô trống hoặc chỉ có chữ giữ chỗ. */
function realValue(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return PLACEHOLDER_RE.test(foldText(text).replace(/[.!]+$/, '')) ? null : text;
}

// Cách viết tắt hay gõ kèm số. "TT5", "QD6984" viết liền thì để nguyên vì có thể là tên tệp
const TYPE_ABBR = { tt: 'thông tư', nđ: 'nghị định', nd: 'nghị định', qđ: 'quyết định', qd: 'quyết định', cv: 'công văn', vbhn: 'văn bản hợp nhất' };
const TYPE_ABBR_RE = /(?<![\p{L}\p{N}/-])(tt|nđ|nd|qđ|qd|cv|vbhn) (?=(?:số )?\d{2,5}(?![\p{N}]))/giu;

// Số hiệu gõ nhầm chỗ dấu gạch: "1/62023/NĐ-CP" → "16/2023/NĐ-CP", "73/2023N/Đ-CP" và "73/2023NĐ-CP" → "73/2023/NĐ-CP"
const fixSlashes = (text) => text
  .replace(/(?<![\p{L}\p{N}/])(\d{1,4})\/(\d{1,2})((?:19|20)\d\d)(?=\/\p{L})/gu, '$1$2/$3')
  .replace(/(?<![\p{L}\p{N}/])(\d{1,5}\/(?:19|20)\d\d)(\p{L})\/?(\p{L}{1,3}-\p{L})/gu, '$1/$2$3');

/** "TT 137 ai ký" → "thông tư 137 ai ký", để mọi bước sau chỉ phải hiểu một cách gọi. */
function expandTypeAbbr(query) {
  return fixSlashes(String(query || '').normalize('NFC')).replace(TYPE_ABBR_RE, (m, abbr) => `${TYPE_ABBR[abbr.toLowerCase()]} `);
}

module.exports = { foldText, findDocCodes, realValue, expandTypeAbbr };
