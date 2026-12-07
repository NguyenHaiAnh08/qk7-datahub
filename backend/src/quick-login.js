// backend/src/quick-login.js — Chọn nhanh tài khoản trên trang đăng nhập (CHỈ để thử nghiệm)
// Công tắc trong backend/.env:
//   QUICK_LOGIN=true            hiện phần chọn nhanh
//   QUICK_LOGIN=false (hoặc bỏ) tắt: máy chủ không trả về tên tài khoản hay mật khẩu nào  ← bản chạy thật
//   QUICK_LOGIN_PASSWORD=...    mật khẩu được điền sẵn khi bấm chọn
'use strict';

const ENABLED = String(process.env.QUICK_LOGIN || '').trim().toLowerCase() === 'true';
const PASSWORD = process.env.QUICK_LOGIN_PASSWORD || '12345678';

// Tên đăng nhập và họ tên lấy từ CSDL theo user_id, không viết cứng ở đây
const ACCOUNTS = [
  { key: 'chihuy', userId: 'USR-002', title: 'Chỉ huy', subtitle: 'Cấp 5 • Tuyệt Mật', training: true },
  { key: 'coyeu', userId: 'USR-003', title: 'Cơ yếu', subtitle: 'Cấp 5 • Tuyệt Mật' },
  { key: 'troly', userId: 'USR-004', title: 'Trợ lý', subtitle: 'Cấp 2 • Nội bộ' },
  { key: 'vanthu', userId: 'USR-005', title: 'Văn thư', subtitle: 'Cấp 3 • Mật' },
  { key: 'it', userId: 'USR-006', title: 'Nhân viên IT', subtitle: 'Cấp 5 • Kỹ thuật, Toàn quyền', training: true },
  { key: 'admin', userId: 'USR-001', title: 'Quản trị viên', subtitle: 'Toàn quyền Admin', training: true },
];

module.exports = function registerQuickLogin(app, { sql, getPool }) {
  if (ENABLED) console.warn('[quick-login] ⚠️  QUICK_LOGIN=true — trang đăng nhập đang hiện tài khoản thử nghiệm. Tắt khi chạy thật.');

  app.get('/api/auth/quick-accounts', async (req, res) => {
    if (!ENABLED) return res.json({ enabled: false });
    try {
      const r = await (await getPool()).request()
        .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ACCOUNTS.map((a) => a.userId)))
        .query(`SELECT user_id, username, full_name FROM [USER]
                WHERE status = 'active' AND user_id IN (SELECT value FROM OPENJSON(@ids))`);
      const byId = new Map(r.recordset.map((u) => [u.user_id, u]));
      const accounts = ACCOUNTS.filter((a) => byId.has(a.userId)).map(({ userId, ...a }) => ({
        ...a,
        training: Boolean(a.training),
        code: userId.replace(/^USR-/, ''),
        username: byId.get(userId).username,
        full_name: byId.get(userId).full_name,
      }));
      res.json({ enabled: true, password: PASSWORD, accounts });
    } catch (err) {
      console.error('[quick-login]', err.message);
      res.json({ enabled: false });
    }
  });
};
