const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { askModel, stripThink } = require('../src/ai-whole-doc');

test('bỏ phần suy nghĩ, kể cả thẻ bị cắt', () => {
  assert.strictEqual(stripThink('<think>nháp</think>\n{"lines":[]}'), '{"lines":[]}');
  assert.strictEqual(stripThink('nháp dở</think>Thời hạn 05 năm. [S1]'), 'Thời hạn 05 năm. [S1]');
  assert.strictEqual(stripThink('Thời hạn 05 năm.<think>bị cắt'), 'Thời hạn 05 năm.');
  assert.strictEqual(stripThink('<think>chỉ có nghĩ'), '');
  assert.strictEqual(stripThink('Câu thường [S2]'), 'Câu thường [S2]');
});

test('model chậm thì dừng theo hạn chung của lượt, không chờ hết hạn riêng', async () => {
  const slow = http.createServer(() => {}); // nhận rồi không trả lời
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  const before = process.env.OLLAMA_BASE_URL;
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${slow.address().port}`;
  let bao = 0;
  const llm = { timeout_s: 180, deadline: Date.now() + 3500, onTimeout: () => { bao += 1; } };
  const t0 = Date.now();
  await assert.rejects(askModel({ system: 's', question: 'q', llm }), { name: 'TimeoutError' });
  assert.ok(Date.now() - t0 < 6000, 'phải dừng khi tới hạn chung');
  // hết hạn rồi thì lần gọi sau bỏ ngay, không cộng dồn
  const t1 = Date.now();
  await assert.rejects(askModel({ system: 's', question: 'q', llm }), { name: 'TimeoutError' });
  assert.ok(Date.now() - t1 < 200);
  assert.strictEqual(bao, 2);
  slow.closeAllConnections(); slow.close();
  if (before === undefined) delete process.env.OLLAMA_BASE_URL; else process.env.OLLAMA_BASE_URL = before;
});
