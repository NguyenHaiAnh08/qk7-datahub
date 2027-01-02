const test = require('node:test');
const assert = require('node:assert');
const createGuard = require('../src/protected-admin-guard');

const guard = createGuard({
  sql: { VarChar: () => null },
  getPool: async () => ({ request: () => ({ input() { return this; }, query: async () => ({ recordset: [{ clearance_level_id: 5 }] }) }) }),
  writeAccessLog: async () => {},
});

async function goi(caller, method, url, body = {}) {
  let status = 200;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  await guard({ method, originalUrl: url, body, user: { user_id: caller, is_authenticated: true } }, res, () => {});
  return status;
}
const HO_SO = { full_name: 'Người mới', rank_name: 'Đại tá', position: 'Trưởng ban', unit_id: 'U1', status: 'active', clearance_level_id: 5 };

test('chính chủ sửa được hồ sơ, giữ nguyên trạng thái và cấp mật', async () => {
  assert.equal(await goi('USR-001', 'PUT', '/api/admin/users/USR-001', HO_SO), 200);
  assert.equal(await goi('USR-001', 'PUT', '/api/admin/users/USR-001', { full_name: 'A' }), 200);
});
test('chính chủ không được tự khoá, tự đổi cấp mật, tự xoá hay đổi vai trò', async () => {
  for (const body of [{ ...HO_SO, status: 'locked' }, { ...HO_SO, status: ['locked'] }, { ...HO_SO, clearance_level_id: 1 }, { ...HO_SO, clearance_level_id: null }]) {
    assert.equal(await goi('USR-001', 'PUT', '/api/admin/users/USR-001', body), 403, JSON.stringify(body));
  }
  assert.equal(await goi('USR-001', 'DELETE', '/api/admin/users/USR-001'), 403);
  assert.equal(await goi('USR-001', 'PUT', '/api/admin/users/USR-001/roles', { roles: [] }), 403);
});
test('người khác vẫn không sửa được hồ sơ tài khoản tối cao', async () => {
  assert.equal(await goi('USR-006', 'PUT', '/api/admin/users/USR-001', HO_SO), 403);
  assert.equal(await goi('USR-006', 'PUT', '/api/admin/users/usr-001%20', HO_SO), 403);
});
