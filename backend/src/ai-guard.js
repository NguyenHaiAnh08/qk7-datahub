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
    else if (level >= 3 && !c.requires_biometric && !isBiometricTrustedForDoc({ file_id: fileId, security_level_id: level })) reason = 'chua_quet_van_tay';
    if (reason) blocked.push({ file_id: fileId, reason });
    // Cờ "đang chờ vân tay" do chat AI gửi về: không tin vào đoạn trích đi kèm, backend tự che
    else if (level >= 3 && !isBiometricTrustedForDoc({ file_id: fileId, security_level_id: level })) c.snippet = DOAN_BI_CHE;
  }
  return blocked;
}

// Cấp đã mở khoá trong token (0 = không hợp lệ). Token do server cấp: vân tay → cấp 3, vân tay + PIN → cấp 4-5.
// Không bao giờ vượt cấp thật của tài khoản; token của người khác hoặc sai mục đích đều bị bỏ.
function unlockedLevelFromToken({ jwt, secret, token, userId, realClearance, sessionId }) {
  if (!userId || !token || typeof token !== 'string') return 0;
  try {
    const decoded = jwt.verify(token, secret);
    const level = Number(decoded?.level);
    if (decoded?.purpose !== 'level_unlock' || decoded.user_id !== userId || ![3, 4, 5].includes(level)) return 0;
    // Token gắn với phiên đăng nhập (sid) chỉ có giá trị trong đúng phiên đó
    if (decoded.sid && decoded.sid !== sessionId) return 0;
    const allowed = decoded.pin_verified === true ? level : Math.min(level, 3);
    return Math.min(allowed, realClearance);
  } catch (e) {
    return 0;
  }
}

/**
 * Hạn và mã phiên của token mở khoá chat. Người đăng nhập có mã phiên (jti) thì token gắn phiên đó (sid) và sống bằng phiên,
 * đăng xuất hoặc đăng nhập lại là mất; không có mã phiên (phiên cũ) thì giữ hạn ngắn như trước.
 * @returns {{claims: object, expiresIn: string, bySession: boolean}}
 */
function unlockTokenTerms({ user, expiresIn, sessionExpiresIn }) {
  const sid = user?.jti;
  return sid && sessionExpiresIn
    ? { claims: { sid }, expiresIn: sessionExpiresIn, bySession: true }
    : { claims: {}, expiresIn, bySession: false };
}

// Cấp dùng để tìm kiếm trong chat chung: mặc định 1-2, chỉ cao hơn khi đã mở khoá. Hỏi trong một tài liệu giữ cấp thật.
function effectiveClearance({ realClearance, unlockedLevel, hasFileId }) {
  if (hasFileId) return realClearance;
  return Math.min(realClearance, Math.max(2, unlockedLevel || 0));
}

// Câu trả lời không chứa nội dung hay tên văn bản nào, nên không cần phê duyệt xem
const NO_CONTENT_MODES = new Set(['boundary', 'hoi_lai', 'sql_locked', 'verify_failed']);
const VIEW_APPROVAL_TEXT = 'Quyền xem văn bản đang được khoá bảo vệ nên chưa thể trả lời nội dung này. Đồng chí mở văn bản cần hỏi ở trang Văn bản số để gửi yêu cầu xem, được cấp trên duyệt rồi hỏi lại.';

/**
 * Lọc câu trả lời chat khi quyền xem văn bản đang bị khoá (scope từ viewScope; null = không hạn chế).
 * Mọi văn bản được trích hoặc đã đưa cho model phải đã được duyệt xem; một cái không đạt thì bỏ cả câu trả lời.
 * Trả lời không kèm văn bản nào (danh sách, thống kê, gợi ý số hiệu) thì cần được duyệt xem trang danh sách.
 * Sách thư viện (LIB-) mở cho mọi người, giống đường mở tệp.
 */
function applyViewScope({ body, scope, contextFiles = [], isNoAnswer }) {
  if (!scope || !body || typeof body.answer !== 'string') return body;
  // Câu nhiều vế: từng vế đã đi qua bộ lọc này
  if (body.retrieval_mode === 'nhieu_ve') return body;
  const ids = [...(Array.isArray(body.citations) ? body.citations.map((c) => c?.file_id) : []), ...contextFiles]
    .map((id) => String(id || '')).filter(Boolean);
  if (ids.length) {
    if (ids.every((id) => /^LIB-/i.test(id) || scope.files.has(id))) return body;
  } else if (scope.list || NO_CONTENT_MODES.has(body.retrieval_mode) || isNoAnswer(body.answer)) {
    return body;
  }
  const first = body.answer.split('\n')[0];
  return {
    answer: `${/^Báo cáo/u.test(first) ? `${first.replace(/[,:]\s*$/, '.')}\n` : ''}${VIEW_APPROVAL_TEXT}`,
    citations: [], requires_biometric: false,
    retrieval_mode: 'view_locked', synthesis_mode: 'view_locked',
  };
}

const DOAN_BI_CHE = '[Nội dung Mật - Yêu cầu xác thực vân tay để xem chi tiết]';

module.exports = { applyViewScope, VIEW_APPROVAL_TEXT, findBlockedCitations, unlockedLevelFromToken, unlockTokenTerms, effectiveClearance };
