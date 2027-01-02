const test = require('node:test');
const assert = require('node:assert/strict');
const { pick } = require('../src/console-mau');

test('console-mau: chọn màu theo mức và nhãn', () => {
  assert.equal(pick('error', 'Lỗi gì đó'), '91');
  assert.equal(pick('error', '[SECURITY] thử vào cấp cao'), '1;91');
  assert.equal(pick('warn', '[AI chat] Hỏi model lỗi'), '93');
  assert.equal(pick('warn', '[FATAL] mất CSDL'), '1;91');
  assert.equal(pick('log', '[PERF] Top 10 API'), '96');
  assert.equal(pick('log', '[DB] OK ket noi 127.0.0.1'), '92');
  assert.equal(pick('log', 'dòng thường'), null);
});
