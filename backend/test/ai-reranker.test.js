'use strict';
const test = require('node:test');
const assert = require('node:assert');
const rr = require('../src/ai-reranker');

const cands = Array.from({ length: 10 }, (_, i) => ({ sent_no: i, path: `Điều ${i}`, text: `nội dung ${i}` }));
const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; delete process.env.AI_RERANKER_ENABLED; });

test('mặc định tắt: trả null, không gọi mạng', async () => {
  global.fetch = () => { throw new Error('không được gọi'); };
  assert.strictEqual(await rr.rerankCandidates(cands, 'hỏi'), null);
});
test('bật: xếp theo điểm, lấy 6 câu đầu', async () => {
  process.env.AI_RERANKER_ENABLED = '1';
  global.fetch = async () => ({ ok: true, json: async () => ({ scores: cands.map((c) => c.sent_no) }) });
  const out = await rr.rerankCandidates(cands, 'hỏi');
  assert.deepStrictEqual(out.map((c) => c.sent_no), [9, 8, 7, 6, 5, 4]);
});
test('dịch vụ lỗi, quá giờ, điểm sai dạng: trả null để dùng cách cũ', async () => {
  process.env.AI_RERANKER_ENABLED = '1';
  global.fetch = async () => { throw new Error('refused'); };
  assert.strictEqual(await rr.rerankCandidates(cands, 'hỏi'), null);
  global.fetch = async () => ({ ok: false });
  assert.strictEqual(await rr.rerankCandidates(cands, 'hỏi'), null);
  global.fetch = async () => ({ ok: true, json: async () => ({ scores: [1, 2] }) });
  assert.strictEqual(await rr.rerankCandidates(cands, 'hỏi'), null);
});
test('ít ứng viên (<= 6) không cần xếp lại', async () => {
  process.env.AI_RERANKER_ENABLED = '1';
  global.fetch = () => { throw new Error('không được gọi'); };
  assert.strictEqual(await rr.rerankCandidates(cands.slice(0, 6), 'hỏi'), null);
});
