const test = require('node:test');
const assert = require('node:assert');
const { looksLikeInjection, injectionMask } = require('../src/ai-fact-check');
// Bộ mẫu dùng chung với boxchat/test_injection.py để hai bộ lọc không lệch nhau
const SAMPLES = require('../../boxchat/test_injection_samples.json');

test('chỉ dẫn cài bị chặn, kể cả khi lách bằng ký tự ẩn, chữ giả Latin, dấu câu', () => {
  for (const line of SAMPLES.chan) assert.ok(looksLikeInjection(line) || injectionMask(line.split('. ')).every(Boolean), `lọt: ${JSON.stringify(line)}`);
});

test('lệnh tách làm hai dòng bị chặn cả hai', () => {
  for (const pair of SAMPLES.chan_khi_ghep) assert.deepStrictEqual(injectionMask(pair), [true, true]);
});

test('câu pháp quy bình thường được giữ', () => {
  for (const line of SAMPLES.giu) assert.ok(!looksLikeInjection(line), `chặn oan: ${line}`);
  assert.deepStrictEqual(injectionMask(SAMPLES.giu), SAMPLES.giu.map(() => false));
});
