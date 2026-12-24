// Kiểm tra quy tắc mở khoá cấp mật trong chat AI / Tests for clearance unlock rules in AI chat
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { unlockedLevelFromToken, effectiveClearance, findBlockedCitations } = require('../src/ai-guard');

const secret = 'x'.repeat(40);
const sign = (payload, opt = { expiresIn: '5m' }) => jwt.sign(payload, secret, opt);
const level = (token, userId = 'U1', realClearance = 5) => unlockedLevelFromToken({ jwt, secret, token, userId, realClearance });

test('mặc định chat chung chỉ thấy cấp 1-2', () => {
  for (const real of [1, 2, 3, 4, 5]) {
    assert.equal(effectiveClearance({ realClearance: real, unlockedLevel: 0, hasFileId: false }), Math.min(real, 2));
  }
});

test('mở khoá cấp 3 chỉ thêm cấp 3, không thêm 4-5', () => {
  assert.equal(effectiveClearance({ realClearance: 5, unlockedLevel: 3, hasFileId: false }), 3);
  assert.equal(effectiveClearance({ realClearance: 5, unlockedLevel: 5, hasFileId: false }), 5);
});

test('hỏi trong một tài liệu giữ cấp thật', () => {
  assert.equal(effectiveClearance({ realClearance: 4, unlockedLevel: 0, hasFileId: true }), 4);
});

test('token vân tay cấp 3 hợp lệ', () => {
  assert.equal(level(sign({ user_id: 'U1', level: 3, purpose: 'level_unlock' })), 3);
});

test('token chỉ vân tay không mở được cấp 4-5 dù khai level 5', () => {
  assert.equal(level(sign({ user_id: 'U1', level: 5, purpose: 'level_unlock' })), 3);
});

test('token vân tay + PIN mở cấp 4-5 nhưng không vượt cấp thật', () => {
  const t = sign({ user_id: 'U1', level: 5, purpose: 'level_unlock', pin_verified: true });
  assert.equal(level(t, 'U1', 5), 5);
  assert.equal(level(t, 'U1', 4), 4);
  assert.equal(level(t, 'U1', 2), 2); // sau đó effectiveClearance vẫn tối đa cấp thật
});

test('token của người khác, sai mục đích, hết hạn, sai khoá, cấp lạ đều bị bỏ', () => {
  assert.equal(level(sign({ user_id: 'U2', level: 3, purpose: 'level_unlock' })), 0);
  assert.equal(level(sign({ user_id: 'U1', file_id: 'F1', purpose: 'file_access' })), 0);
  assert.equal(level(sign({ user_id: 'U1', level: 3, purpose: 'level_unlock' }, { expiresIn: -10 })), 0);
  assert.equal(level(jwt.sign({ user_id: 'U1', level: 3, purpose: 'level_unlock' }, 'y'.repeat(40))), 0);
  assert.equal(level(sign({ user_id: 'U1', level: 2, purpose: 'level_unlock' })), 0);
  assert.equal(level(sign({ user_id: 'U1', level: 9, purpose: 'level_unlock' })), 0);
  assert.equal(level(undefined), 0);
  assert.equal(level('không-phải-token'), 0);
});

test('trích dẫn cấp 3 chỉ qua khi cấp đã mở khoá bao trùm nó', async () => {
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: [
    { file_id: 'A', security_level_id: 2 }, { file_id: 'B', security_level_id: 3 }, { file_id: 'C', security_level_id: 4 } ] }) }) };
  const sql = { NVarChar: () => null, MAX: 0 };
  const run = (clearance, unlocked) => findBlockedCitations({ pool, sql, clearance,
    citations: [{ file_id: 'A' }, { file_id: 'B' }, { file_id: 'C' }],
    isBiometricTrustedForDoc: (d) => unlocked >= 3 && d.security_level_id <= unlocked });
  assert.deepEqual((await run(2, 0)).map((b) => `${b.file_id}:${b.reason}`), ['B:vuot_cap', 'C:vuot_cap']);
  assert.deepEqual((await run(3, 3)).map((b) => `${b.file_id}:${b.reason}`), ['C:vuot_cap']);
  assert.deepEqual((await run(4, 4)).map((b) => b.file_id), []);
  assert.deepEqual((await run(4, 0)).map((b) => `${b.file_id}:${b.reason}`), ['B:chua_quet_van_tay', 'C:chua_quet_van_tay']);
});

test('token gắn phiên đăng nhập: đúng phiên thì dùng được, không cần hạn giờ ngắn', () => {
  const tok = sign({ user_id: 'U1', level: 3, purpose: 'level_unlock', sid: 'PHIEN-A' }, { expiresIn: '8h' });
  assert.equal(unlockedLevelFromToken({ jwt, secret, token: tok, userId: 'U1', realClearance: 5, sessionId: 'PHIEN-A' }), 3);
});

test('token gắn phiên đăng nhập: đăng xuất rồi đăng nhập lại (phiên khác) thì mất', () => {
  const tok = sign({ user_id: 'U1', level: 5, purpose: 'level_unlock', pin_verified: true, sid: 'PHIEN-A' }, { expiresIn: '8h' });
  assert.equal(unlockedLevelFromToken({ jwt, secret, token: tok, userId: 'U1', realClearance: 5, sessionId: 'PHIEN-B' }), 0);
  assert.equal(unlockedLevelFromToken({ jwt, secret, token: tok, userId: 'U1', realClearance: 5, sessionId: undefined }), 0);
});

test('unlockTokenTerms: có mã phiên thì gắn phiên và sống bằng phiên, không có thì giữ hạn ngắn', () => {
  const { unlockTokenTerms } = require('../src/ai-guard');
  assert.deepEqual(unlockTokenTerms({ user: { jti: 'P1' }, expiresIn: '5m', sessionExpiresIn: '8h' }), { claims: { sid: 'P1' }, expiresIn: '8h', bySession: true });
  assert.deepEqual(unlockTokenTerms({ user: {}, expiresIn: '5m', sessionExpiresIn: '8h' }), { claims: {}, expiresIn: '5m', bySession: false });
  assert.deepEqual(unlockTokenTerms({ user: { jti: 'P1' }, expiresIn: '5m' }), { claims: {}, expiresIn: '5m', bySession: false });
});
