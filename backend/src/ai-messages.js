// ============================================================
// ai-messages.js — Thông báo "không có" và "chưa mở khoá" của chat AI, nói đúng nguyên nhân.
//
// Quy tắc (người dùng chốt 21/12):
//  1. Không có dữ liệu (không tìm thấy văn bản, số hiệu sai/không có, không đoạn nào khớp) → "Không đủ dữ liệu: ...".
//  2. "Cần mở khoá" CHỈ khi người hỏi đủ quyền hạn thật (cấp tài khoản ≥ cấp văn bản) nhưng chưa mở khoá (vân tay/PIN).
//  3. Văn bản cao hơn cấp tài khoản thật: trả lời GIỐNG HỆT "không đủ dữ liệu" (chống oracle: không để lộ văn bản có tồn tại
//     hay không). Vì vậy câu "không đủ dữ liệu" không được nhắc tới "cấp quyền" để người dùng khỏi hiểu lầm là bị chặn quyền.
//  4. Gợi ý số hiệu gần giống chỉ lấy từ văn bản người hỏi đang được xem (cấp hiệu lực), không bao giờ từ văn bản bị ẩn.
// ============================================================
const { foldText, findDocCodes } = require('./doc-code');

const LEVEL_NAMES = { 1: 'Công khai', 2: 'Nội bộ', 3: 'Mật', 4: 'Tối mật', 5: 'Tuyệt mật' };

/** Không có nội dung phù hợp (chưa biết văn bản nào). subject: cụm nêu thứ đang tìm, có thể bỏ trống. */
function noData(salutation, subject) {
  return `${salutation}\nKhông đủ dữ liệu để trả lời${subject ? ` về ${subject}` : ''}: hệ thống không tìm thấy nội dung phù hợp trong các văn bản đồng chí đang tra cứu được.`;
}

/** Hỏi đích danh một số hiệu mà không thấy (không có, hoặc cao hơn cấp tài khoản — hai trường hợp giống hệt nhau). */
function docNotFound(salutation, code, suggestions = []) {
  const gy = suggestions.length
    ? `\nCó phải đồng chí muốn hỏi: ${suggestions.slice(0, 3).map((d) => `${d.document_code}${d.title ? ` — ${String(d.title).slice(0, 80)}` : ''}`).join('; ')}?`
    : '\nĐồng chí vui lòng kiểm tra lại số hiệu hoặc nêu tên văn bản.';
  return `${salutation}\nKhông đủ dữ liệu: không tìm thấy văn bản số hiệu "${code}" trong các văn bản đồng chí đang tra cứu được.${gy}`;
}

/** Đủ quyền hạn nhưng chưa mở khoá. */
function needsUnlock(salutation, code, level) {
  const how = level >= 4 ? 'xác thực vân tay rồi nhập mã PIN' : 'xác thực vân tay';
  return `${salutation}\nVăn bản "${code}" thuộc cấp ${level} (${LEVEL_NAMES[level] || '?'}) và chưa được mở khoá. Đồng chí có đủ quyền hạn để xem, cần ${how} để mở nội dung.`;
}

/** Số hiệu gần giống trong danh sách văn bản được phép thấy: cùng số + năm, hoặc phần số đầu lệch tối đa một chữ số. */
function suggestCodes(code, visibleDocs) {
  const head = String(code).match(/^\d+/)?.[0];
  const near = (a, b) => a && b && a.length === b.length && [...a].filter((ch, i) => ch !== b[i]).length <= 1;
  const tc = foldText(code);
  return (visibleDocs || []).filter((d) => {
    const dc = String(d.document_code || '');
    return foldText(dc).includes(tc) || (head && near(head, dc.match(/^\d+/)?.[0]));
  }).slice(0, 3);
}

/**
 * Hỏi đích danh số hiệu của văn bản ĐỦ QUYỀN HẠN nhưng chưa mở khoá → thông báo cần mở khoá; ngoài ra null.
 * realClearance: cấp thật của tài khoản; effective: cấp đang dùng để tìm (chat chung chưa mở khoá thì ≤ 2).
 */
async function lockedDocNotice({ pool, sql, query, salutation, realClearance, effective, fileId }) {
  if (fileId || effective >= realClearance) return null;
  const codes = findDocCodes(query);
  if (!codes.length) return null;
  const rows = (await pool.request().input('lo', sql.Int, effective).input('hi', sql.Int, realClearance).query(
    `SELECT TOP 2000 file_id, document_code, security_level_id FROM DOCUMENT
     WHERE deleted_at IS NULL AND security_level_id > @lo AND security_level_id <= @hi`)).recordset || [];
  for (const c of codes) {
    const tc = foldText(c);
    const hit = rows.find((d) => foldText(d.document_code).includes(tc) || foldText(d.file_id).includes(tc));
    if (hit) return { answer: needsUnlock(salutation, hit.document_code || c, Number(hit.security_level_id)), level: Number(hit.security_level_id) };
  }
  return null;
}

/** Hỏi lý do mà văn bản không viết thẳng lý do: câu cố định, không để model suy diễn. */
const NO_REASON_TEXT = 'Không đủ dữ liệu để trả lời: văn bản không nêu lý do. Đồng chí xem phần căn cứ hoặc tờ trình kèm theo.';

module.exports = { NO_REASON_TEXT, noData, docNotFound, needsUnlock, suggestCodes, lockedDocNotice, LEVEL_NAMES };
