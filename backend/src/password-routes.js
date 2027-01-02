// backend/src/password-routes.js — Nhắc đổi mật khẩu mặc định (người dùng được bỏ qua)
// Đặt dưới /api/auth/ nên không đi qua bộ chặn duyệt; mỗi người chỉ đổi được mật khẩu của chính mình.
'use strict';
const bcrypt = require('./bcrypt-lib');

// Phải trùng DEFAULT_USER_PASSWORD ở frontend/src/components/users/UserFormModal.tsx
const DEFAULT_PASSWORD = process.env.DEFAULT_USER_PASSWORD || '123456789';
const MIN_LENGTH = 8;
const MAX_BYTES = 72; // bcrypt bỏ qua phần vượt quá 72 byte

module.exports = function registerPasswordRoutes(app, {
  sql, getPool, requireAuth, writeAccessLog, getClientIp, revokeAllUserSessions,
}) {
  const fail = (res, tag, err) => {
    console.error(`[${tag}]`, err);
    res.status(500).json({ error: 'Không xử lý được mật khẩu, vui lòng thử lại.' });
  };

  async function usesDefaultPassword(userId) {
    const r = await (await getPool()).request()
      .input('uid', sql.VarChar(50), userId)
      .query('SELECT password_hash FROM [USER] WHERE user_id = @uid');
    const hash = r.recordset[0]?.password_hash;
    return Boolean(hash) && bcrypt.compare(DEFAULT_PASSWORD, hash);
  }

  app.get('/api/auth/password-status', requireAuth, async (req, res) => {
    try {
      res.json({ is_default: await usesDefaultPassword(req.user.user_id) });
    } catch (err) {
      fail(res, 'GET password-status', err);
    }
  });

  app.post('/api/auth/change-default-password', requireAuth, async (req, res) => {
    try {
      const { new_password: pw, confirm_password: confirm } = req.body || {};
      const bad = (error) => res.status(400).json({ error });
      if (typeof pw !== 'string' || pw.length < MIN_LENGTH) return bad(`Mật khẩu mới cần ít nhất ${MIN_LENGTH} ký tự.`);
      if (Buffer.byteLength(pw, 'utf8') > MAX_BYTES) return bad('Mật khẩu mới quá dài.');
      if (pw !== confirm) return bad('Hai lần nhập mật khẩu không khớp.');
      if (pw === DEFAULT_PASSWORD) return bad('Mật khẩu mới không được trùng mật khẩu mặc định.');

      const userId = req.user.user_id;
      // Chỉ dùng được khi đang còn mật khẩu mặc định (không hỏi mật khẩu cũ nên không mở rộng hơn)
      if (!(await usesDefaultPassword(userId))) {
        return res.status(409).json({ error: 'Tài khoản không còn dùng mật khẩu mặc định. Liên hệ Quản trị viên để đặt lại.' });
      }

      await (await getPool()).request()
        .input('uid', sql.VarChar(50), userId)
        .input('hash', sql.VarChar(255), await bcrypt.hash(pw, 10))
        .query('UPDATE [USER] SET password_hash = @hash WHERE user_id = @uid');

      // Đăng xuất mọi phiên khác (có thể là người đã dùng mật khẩu mặc định), giữ phiên đang đổi
      await revokeAllUserSessions(userId, userId, 'PASSWORD_CHANGED', null, req.user.raw_token);
      await writeAccessLog({
        userId, fileId: null, action: 'PASSWORD_CHANGED', ip: getClientIp(req),
        note: 'Tự đổi mật khẩu mặc định',
      });
      res.json({ success: true });
    } catch (err) {
      fail(res, 'POST change-default-password', err);
    }
  });
};
