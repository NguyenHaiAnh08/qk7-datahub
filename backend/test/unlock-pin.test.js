// Kiểm tra bậc mở khoá PIN (cấp 4-5) của chat AI / Tests for the PIN unlock step (levels 4-5)
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { createUnlockPinHandler } = require('../src/unlock-pin');
const { unlockedLevelFromToken } = require('../src/ai-guard');

const secret = 'k'.repeat(40);
const hash = bcrypt.hashSync('123456', 4);
const logs = [];

function setup({ pinHash = hash } = {}) {
  logs.length = 0;
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: [{ pin_hash: pinHash }] }) }) };
  return createUnlockPinHandler({ jwt, secret, getPool: async () => pool, sql: { VarChar: () => null }, bcrypt,
    writeAccessLog: async (e) => { logs.push(e); }, getClientIp: () => '127.0.0.1', pinVault: null, expiresIn: '5m' });
}
async function call(handler, user, body) {
  let out = {};
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; out.status ||= 200; return this; } };
  await handler({ user, body, headers: {} }, res);
  return out;
}
const fp = (userId, level = 3) => jwt.sign({ user_id: userId, level, purpose: 'level_unlock' }, secret, { expiresIn: '5m' });
const lv5 = { user_id: 'U1', clearance_level_id: 5 };

test('vân tay cấp 3 + PIN đúng thì cấp 5 (đến cấp thật), token mới mở được 4-5', async () => {
  const r = await call(setup(), lv5, { pin: '123456', unlock_token: fp('U1') });
  assert.equal(r.status, 200);
  assert.equal(r.body.level, 5);
  assert.equal(unlockedLevelFromToken({ jwt, secret, token: r.body.unlock_token, userId: 'U1', realClearance: 5 }), 5);
  assert.equal(logs.at(-1).action, 'PIN_OK');
});

test('tài khoản cấp 4 chỉ lên tới cấp 4', async () => {
  const r = await call(setup(), { user_id: 'U1', clearance_level_id: 4 }, { pin: '123456', unlock_token: fp('U1') });
  assert.equal(r.body.level, 4);
});

test('không có token vân tay thì không đi tắt từ cấp 1-2 lên 4-5', async () => {
  for (const token of [undefined, 'rác', fp('U2'), jwt.sign({ user_id: 'U1', file_id: 'F', purpose: 'file_access' }, secret)]) {
    const r = await call(setup(), lv5, { pin: '123456', unlock_token: token });
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'FP_REQUIRED');
  }
});

test('PIN sai bị từ chối và ghi nhật ký', async () => {
  const r = await call(setup(), lv5, { pin: '000000', unlock_token: fp('U1') });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'PIN_INVALID');
  assert.equal(r.body.unlock_token, undefined);
  assert.equal(logs.at(-1).action, 'PIN_FAIL');
  assert.equal(logs.at(-1).fileId, null);
});

test('PIN sai định dạng, chưa có PIN, tài khoản dưới cấp 4', async () => {
  assert.equal((await call(setup(), lv5, { pin: '12', unlock_token: fp('U1') })).body.code, 'PIN_INVALID_FORMAT');
  assert.equal((await call(setup({ pinHash: null }), lv5, { pin: '123456', unlock_token: fp('U1') })).body.code, 'PIN_NOT_SET');
  const low = await call(setup(), { user_id: 'U1', clearance_level_id: 3 }, { pin: '123456', unlock_token: fp('U1') });
  assert.equal(low.status, 403);
  assert.equal(low.body.code, 'NO_HIGHER_LEVEL');
});
