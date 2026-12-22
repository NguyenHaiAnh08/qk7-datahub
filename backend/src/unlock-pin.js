// unlock-pin.js — Bậc mở khoá thứ hai của chat AI: nhập PIN để thêm cấp 4-5.
// Second unlock step of the AI chat: PIN adds levels 4-5 on top of an existing fingerprint unlock.
//
// Chuỗi bậc: mặc định cấp 1-2 → vân tay: thêm cấp 3 (token level_unlock cấp 3) → PIN: thêm cấp 4-5.
// Bậc PIN bắt buộc phải có token vân tay còn hạn của chính người đó; không có thì không đi tắt từ cấp 1-2 lên 4-5.

function createUnlockPinHandler({ jwt, secret, getPool, sql, bcrypt, writeAccessLog, getClientIp, pinVault, expiresIn, sessionExpiresIn }) {
  const fail = (res, status, code, error, extra = {}) => res.status(status).json({ error, code, ...extra });

  return async function unlockPin(req, res) {
    try {
      const { pin, unlock_token } = req.body || {};
      const userId = req.user.user_id;
      const clearance = req.user.clearance_level_id || 1;

      const pinStr = String(pin ?? '').trim();
      if (!/^\d{6}$/.test(pinStr)) {
        return fail(res, 400, 'PIN_INVALID_FORMAT', 'Mã PIN phải gồm đúng 6 chữ số');
      }
      // Tài khoản dưới cấp 4 không có tài liệu cấp 4-5 để mở
      if (clearance < 4) {
        return fail(res, 403, 'NO_HIGHER_LEVEL', 'Tài khoản không có tài liệu cấp 4-5 để mở khoá.');
      }

      // Phải đã mở khoá cấp 3 bằng vân tay (token còn hạn, đúng người, đúng mục đích)
      let decoded = null;
      try {
        decoded = jwt.verify(String(unlock_token || ''), secret);
      } catch (e) {
        decoded = null;
      }
      if (!decoded || decoded.purpose !== 'level_unlock' || decoded.user_id !== userId || Number(decoded.level) < 3) {
        return fail(res, 401, 'FP_REQUIRED', 'Cần quét vân tay mở khoá cấp 3 trước khi nhập PIN (phiên mở khoá đã hết hạn?).');
      }

      const pool = await getPool();
      const found = await pool.request().input('uid', sql.VarChar(50), userId).query('SELECT pin_hash FROM [USER] WHERE user_id = @uid');
      const pinHash = found.recordset[0]?.pin_hash;
      if (!pinHash) {
        return fail(res, 403, 'PIN_NOT_SET',
          'Tài khoản chưa được cấp PIN. Vui lòng liên hệ Quản trị viên hoặc Nhân viên IT.', { needs_admin_pin: true });
      }

      if (!(await bcrypt.compare(pinStr, pinHash))) {
        await writeAccessLog({ userId, fileId: null, action: 'PIN_FAIL', ip: getClientIp(req),
          note: 'Sai mã PIN khi mở khoá chat AI cấp 4-5' });
        return fail(res, 401, 'PIN_INVALID', 'Mã PIN không đúng. Vui lòng kiểm tra lại.');
      }

      // PIN cấp theo cơ chế cũ chỉ có hash: nhập đúng một lần là xem lại được về sau
      if (pinVault && typeof pinVault.rememberPin === 'function') {
        Promise.resolve(pinVault.rememberPin(userId, pinStr, pinHash)).catch(() => {});
      }

      const level = Math.min(5, clearance);
      // Gắn với phiên đăng nhập: không hết hạn theo giờ, đăng xuất hoặc đăng nhập lại là mất
      const sid = req.user?.jti;
      const token = jwt.sign({ user_id: userId, level, purpose: 'level_unlock', pin_verified: true, ...(sid ? { sid } : {}) }, secret,
        { expiresIn: sid && sessionExpiresIn ? sessionExpiresIn : expiresIn });
      await writeAccessLog({ userId, fileId: null, action: 'PIN_OK', ip: getClientIp(req),
        note: `Mở khoá chat AI đến cấp ${level} bằng PIN` });
      return res.json({ success: true, unlock_token: token, level, expires_in: sid ? null : expiresIn });
    } catch (err) {
      console.error('[POST /api/auth/unlock/pin]', err);
      return res.status(500).json({ error: 'Không xác thực được mã PIN' });
    }
  };
}

module.exports = { createUnlockPinHandler };
