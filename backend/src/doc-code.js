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
const KIND = '(?:nghị định|nghị quyết|quyết định|thông tư|chỉ thị|kế hoạch|công văn|pháp lệnh|luật|văn bản|nđ|nd|nq|qđ|qd|tt|ct|kh|cv|vb)';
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

module.exports = { foldText, findDocCodes };
