// backend/migrations/add_portal_support.cjs
// ═══════════════════════════════════════════════════════════════════════
// Hỗ trợ 2 cổng đăng nhập (Trung tâm dữ liệu số / Quản lý đào tạo):
//   1. Bảng ROLE_PORTAL(role_id, portal): vai trò nào được vào cổng nào.
//      Cổng 'training' (Hệ Thống Quản Lý Đào Tạo) CHỈ cho phép 3 vai trò:
//        - ROL-01 (Admin / Quản trị viên)
//        - ROL-02 (Chỉ huy)
//        - ROL-06 (Nhân viên IT)
//      Toàn bộ vai trò Giảng viên (ROL-07) và các vai trò khác đăng nhập tại
//      cổng 'datahub' (Trung Tâm Dữ Liệu Số).
//   2. Cột USER_SESSION.portal: mỗi phiên gắn với 1 cổng (để 1 tài khoản có thể đăng nhập
//      đồng thời mỗi cổng 1 phiên — 2 tab). Phiên cũ (portal NULL) được coi là 'datahub'.
//
// Chạy:  node backend/migrations/add_portal_support.cjs
// IDEMPOTENT. Backend chạy được cả khi CHƯA chạy migration (tự dùng mặc định ROL-01/ROL-02/ROL-06
// và bỏ qua cột portal), nhưng phải chạy migration thì mới có phiên riêng cho từng cổng.
// ═══════════════════════════════════════════════════════════════════════
const path = require('path');
require('dotenv').config({
  path: [path.join(__dirname, '..', '..', '.env'), path.join(__dirname, '..', '.env')],
});
const { getPool, closePool, sql } = require('../src/db');

(async () => {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).query(`
      IF OBJECT_ID('ROLE_PORTAL', 'U') IS NULL
        CREATE TABLE ROLE_PORTAL (
          role_id VARCHAR(50) NOT NULL,
          portal  VARCHAR(20) NOT NULL,
          CONSTRAINT PK_ROLE_PORTAL PRIMARY KEY (role_id, portal),
          CONSTRAINT CK_ROLE_PORTAL_PORTAL CHECK (portal IN ('datahub', 'training'))
        );
    `);
    console.log('= Bảng ROLE_PORTAL sẵn sàng');

    const ALLOWED_TRAINING_ROLES = ['ROL-01', 'ROL-02', 'ROL-06'];

    for (const role of ALLOWED_TRAINING_ROLES) {
      const exists = await new sql.Request(tx).input('r', sql.VarChar(50), role)
        .query(`SELECT 1 AS ok FROM [ROLE] WHERE role_id = @r`);
      if (!exists.recordset.length) { console.log(`! Bỏ qua ${role}: không có trong bảng ROLE`); continue; }
      const r = await new sql.Request(tx).input('r', sql.VarChar(50), role)
        .query(`IF NOT EXISTS (SELECT 1 FROM ROLE_PORTAL WHERE role_id = @r AND portal = 'training')
                  INSERT INTO ROLE_PORTAL (role_id, portal) VALUES (@r, 'training')`);
      console.log(`${r.rowsAffected[0] ? '+ Thêm' : '= Đã có'} ${role} → training`);
    }

    // Gỡ toàn bộ vai trò không thuộc nhóm được phép (bao gồm ROL-07 Giáo viên/Giảng viên) khỏi cổng training:
    // Hệ Thống Quản Lý Đào Tạo chỉ cho phép Admin (ROL-01), Chỉ huy (ROL-02) và Nhân viên IT (ROL-06).
    const removed = await new sql.Request(tx)
      .query(`DELETE FROM ROLE_PORTAL WHERE portal = 'training' AND role_id NOT IN ('ROL-01', 'ROL-02', 'ROL-06')`);
    if (removed.rowsAffected[0]) {
      console.log(`- Đã gỡ ${removed.rowsAffected[0]} vai trò không thuộc Admin/Chỉ huy/IT (gồm ROL-07) khỏi cổng training`);
    }

    await new sql.Request(tx).query(`
      IF COL_LENGTH('USER_SESSION', 'portal') IS NULL
        ALTER TABLE USER_SESSION ADD portal VARCHAR(20) NULL;
    `);
    console.log('= Cột USER_SESSION.portal sẵn sàng');

    // Thu hồi ngay mọi phiên đang mở ở cổng training của tài khoản không còn quyền vào cổng này
    const revoked = await new sql.Request(tx).query(`
      IF COL_LENGTH('USER_SESSION', 'portal') IS NOT NULL
      BEGIN
        UPDATE s
        SET revoked_at = GETDATE(),
            revoked_reason = 'PORTAL_POLICY_UPDATED'
        FROM USER_SESSION s
        WHERE s.portal = 'training'
          AND s.revoked_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM USER_ROLE ur
            WHERE ur.user_id = s.user_id
              AND ur.role_id IN ('ROL-01', 'ROL-02', 'ROL-06')
              AND (ur.expires_at IS NULL OR ur.expires_at > GETDATE())
          );
      END
    `);
    if (revoked.rowsAffected[0]) {
      console.log(`- Đã thu hồi ${revoked.rowsAffected[0]} phiên cổng training không còn hợp lệ`);
    }

    await tx.commit();
  } catch (e) {
    await tx.rollback();
    console.error('LỖI, đã hoàn tác:', e.message);
    process.exitCode = 1;
  }
  await closePool();
})();
