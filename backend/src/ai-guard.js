// ============================================================
// ai-guard.js — Hậu kiểm câu trả lời của AI theo cấp mật trong CSDL
// Kho AI là bản sao, có thể lệch CSDL (nạp sai cấp, đổi cấp hoặc xóa khi AI đang tắt).
// CSDL quyết định: một trích dẫn không đạt thì bỏ cả câu trả lời, vì nội dung đã trộn vào đó.
// ============================================================

// citations: mảng trích dẫn AI trả về. Trả về danh sách trích dẫn không được phép (rỗng = đạt).
async function findBlockedCitations({ pool, sql, citations, clearance, isBiometricTrustedForDoc }) {
  const list = Array.isArray(citations) ? citations : [];
  const ids = [...new Set(list.map((c) => String(c?.file_id || '')).filter(Boolean))];
  const levels = new Map();

  if (ids.length) {
    // Cả danh sách mã đi trong một tham số JSON, câu SQL là chữ cố định
    const r = await pool.request()
      .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
      .query(
        `SELECT file_id, security_level_id FROM DOCUMENT
         WHERE deleted_at IS NULL AND file_id IN (SELECT id FROM OPENJSON(@ids) WITH (id VARCHAR(100) '$'))`
      );
    for (const d of r.recordset) levels.set(String(d.file_id), d.security_level_id);
  }

  const blocked = [];
  for (const c of list) {
    const fileId = String(c?.file_id || '');
    const level = levels.get(fileId);
    let reason = null;
    if (level === undefined) reason = 'khong_co_trong_csdl';
    else if (!(level <= clearance)) reason = 'vuot_cap';
    else if (level >= 3 && !c.requires_biometric && !isBiometricTrustedForDoc({ file_id: fileId })) reason = 'chua_quet_van_tay';
    if (reason) blocked.push({ file_id: fileId, reason });
  }
  return blocked;
}

module.exports = { findBlockedCitations };
