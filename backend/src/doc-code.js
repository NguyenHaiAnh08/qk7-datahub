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
function findDocCodes(query) {
  const found = [];
  for (const m of String(query || '').match(DOC_CODE_RE) || []) {
    const code = m.replace(/\.+$/, '');
    if (/\p{L}/u.test(code)) found.push(code);
  }
  return found;
}

module.exports = { foldText, findDocCodes };
