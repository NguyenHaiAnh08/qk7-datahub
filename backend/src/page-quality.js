'use strict';

/**
 * Nhãn chất lượng một trang đã đọc: clean | needs_review | failed.
 * Chỉ gắn nhãn, KHÔNG chặn nạp: trang needs_review/failed vẫn lưu, vẫn tìm được; chat dùng nhãn để báo mức chắc chắn.
 * Đầu vào lấy từ kết quả OCR của một trang: source, confidence (0-1), text, grade, issues[], review_count.
 */
const CLEAN = 'clean';
const REVIEW = 'needs_review';
const FAILED = 'failed';
const VALID = [CLEAN, REVIEW, FAILED];

function gradePage(item) {
  const text = String(item?.text || '');
  const issues = Array.isArray(item?.issues) ? item.issues.filter(Boolean).map(String) : [];
  const notes = [];
  if (item?.source !== 'ocr') {
    // lấy thẳng từ lớp chữ PDF: coi là sạch, trừ khi động cơ có ghi chú
    if (issues.length) return { quality: REVIEW, note: issues.join('; ').slice(0, 300) };
    return { quality: CLEAN, note: null };
  }
  const confidence = Number.isFinite(item?.confidence) ? item.confidence : null;
  if (item.grade === 'kém' || (confidence !== null && confidence < 0.5)) {
    notes.push(item.grade === 'kém' ? 'động cơ OCR chấm kém' : `tỷ lệ chữ hợp lệ thấp (${Math.round(confidence * 100)}%)`);
    return { quality: FAILED, note: [...notes, ...issues].join('; ').slice(0, 300) };
  }
  if (item.grade === 'cần kiểm') notes.push('động cơ OCR đánh dấu cần kiểm');
  if (Number(item.review_count) > 0) notes.push(`${item.review_count} chỗ máy nghi sai`);
  if (confidence !== null && confidence < 0.9) notes.push(`tỷ lệ chữ hợp lệ ${Math.round(confidence * 100)}%`);
  if (text.includes('[?]')) notes.push('có ô đọc không được');
  notes.push(...issues);
  if (notes.length) return { quality: REVIEW, note: notes.join('; ').slice(0, 300) };
  return { quality: CLEAN, note: null };
}

/**
 * Tóm tắt mức chắc chắn của cả tài liệu từ các hàng DOCUMENT_PAGE (page_no, quality) và tổng số trang.
 * Tách riêng "thiếu trang" (chưa đọc) khỏi "đủ trang nhưng vài trang cần kiểm".
 */
function summarize(rows, totalPages) {
  const total = Number(totalPages) || 0;
  const read = rows.length;
  const review = rows.filter((r) => r.quality === REVIEW).map((r) => r.page_no);
  const failed = rows.filter((r) => r.quality === FAILED).map((r) => r.page_no);
  const unknown = rows.filter((r) => !VALID.includes(r.quality)).length; // chưa gắn nhãn (đọc trước khi có cột)
  const missing = total > read ? total - read : 0;
  let level;
  if (!total || read === 0) level = 'unknown';
  else if (missing > 0) level = 'incomplete';
  else if (failed.length) level = 'partial';
  else if (review.length) level = 'checked_with_notes';
  else level = 'full';
  return { total, read, missing, review, failed, unknown, level };
}

/** Câu một dòng cho người dùng; rỗng nếu đọc đủ và sạch. */
function describe(summary) {
  const { level, total, read, missing, review, failed } = summary;
  const pages = (list) => list.slice(0, 6).join(', ') + (list.length > 6 ? '…' : '');
  if (level === 'incomplete') return `Lưu ý: văn bản mới đọc ${read}/${total} trang (thiếu ${missing} trang), nên câu trả lời có thể chưa đủ căn cứ.`;
  if (level === 'partial') return `Lưu ý: đã đọc đủ ${total} trang nhưng trang ${pages(failed)} đọc kém, nên nội dung ở các trang này có thể sai hoặc thiếu.`;
  if (level === 'checked_with_notes') return `Lưu ý: đã đọc đủ ${total} trang; trang ${pages(review)} cần người kiểm lại, các trang còn lại đọc sạch.`;
  return '';
}

/**
 * Nhãn mức chắc chắn cho câu trả lời, lấy thẳng từ DOCUMENT_PAGE + OCR_JOB (không để model tự đoán).
 * Chỉ xét văn bản được trích dẫn trong câu trả lời (đã lọc cấp mật từ trước). Lỗi gì cũng trả '' để không phá câu trả lời.
 */
async function noticeFor({ pool, sql }, fileIds) {
  try {
    const ids = [...new Set((fileIds || []).filter(Boolean))].slice(0, 3);
    const lines = [];
    for (const id of ids) {
      const hasQ = (await pool.request().query("SELECT COL_LENGTH(N'dbo.DOCUMENT_PAGE', N'quality') AS n")).recordset[0]?.n;
      const rows = (await pool.request().input('f', sql.VarChar(50), id)
        .query(`SELECT page_no${hasQ ? ', quality' : ", CAST(NULL AS VARCHAR(12)) AS quality"} FROM DOCUMENT_PAGE WHERE file_id = @f`)).recordset;
      const job = (await pool.request().input('f', sql.VarChar(50), id)
        .query('SELECT TOP 1 total_pages FROM OCR_JOB WHERE file_id = @f ORDER BY job_id DESC')).recordset[0];
      const line = describe(summarize(rows, job?.total_pages));
      if (line) lines.push(ids.length > 1 ? `${line} (văn bản ${id})` : line);
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

module.exports = { gradePage, summarize, describe, noticeFor, CLEAN, REVIEW, FAILED };
