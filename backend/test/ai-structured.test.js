// Ép định dạng trả lời của model (AI_STRUCTURED_FORMAT) / Structured-output answer format
const test = require('node:test');
const assert = require('node:assert/strict');
const { structuredOn, answerSchema, linesFromJson, verifyAnswer } = require('../src/ai-clause');

test('mặc định bật; tắt khi đặt 0/false/off', () => {
  const old = process.env.AI_STRUCTURED_FORMAT;
  try {
    delete process.env.AI_STRUCTURED_FORMAT; assert.equal(structuredOn(), true);
    for (const v of ['0', 'false', 'OFF']) { process.env.AI_STRUCTURED_FORMAT = v; assert.equal(structuredOn(), false, v); }
    process.env.AI_STRUCTURED_FORMAT = '1'; assert.equal(structuredOn(), true);
  } finally { if (old === undefined) delete process.env.AI_STRUCTURED_FORMAT; else process.env.AI_STRUCTURED_FORMAT = old; }
});

test('schema dựng theo mã nguồn của lượt này, bắt buộc ít nhất một dòng', () => {
  const s = answerSchema([12, 13, 18]);
  const item = s.properties.lines.items.properties;
  assert.deepEqual(item.ids.items.enum, [12, 13, 18]);
  assert.equal(s.properties.lines.minItems, 1);
  assert.ok(s.properties.lines.maxItems >= 1 && item.ids.maxItems >= 1);
});

test('JSON hợp lệ thành dòng "nội dung [S#]"', () => {
  const out = linesFromJson(JSON.stringify({ lines: [{ text: 'Có hiệu lực kể từ ngày ký.', ids: [12] }, { text: 'Hai nguồn.', ids: [3, 4] }] }));
  assert.equal(out, 'Có hiệu lực kể từ ngày ký. [S12]\nHai nguồn. [S3] [S4]');
});

test('ids rỗng hợp lệ (dòng "không có thông tin")', () => {
  assert.equal(linesFromJson(JSON.stringify({ lines: [{ text: 'Tài liệu không có thông tin này', ids: [] }] })), 'Tài liệu không có thông tin này');
});

test('JSON hỏng, mảng rỗng hoặc sai dạng thì trả null để lùi về cách hỏi thường', () => {
  for (const bad of ['', 'không phải json', '{"lines": [', '{"lines": []}', '{"x": 1}', '[]', 'null']) assert.equal(linesFromJson(bad), null, bad);
});

test('nhãn lạ không thể lọt qua: dòng ghép luôn mang mã [S#] thật hoặc bị verifyAnswer bỏ', () => {
  const sources = [{ sent_no: 12, text: 'Điều 2. Quyết định này có hiệu lực thi hành kể từ ngày ký.', path: 'Điều 2', title: '' }];
  const said = linesFromJson(JSON.stringify({ lines: [{ text: 'Quyết định có hiệu lực thi hành kể từ ngày ký.', ids: [12] }] }));
  const { lines, dropped } = verifyAnswer(said, sources, 'Quyết định có hiệu lực từ khi nào?');
  assert.equal(lines.length, 1); assert.equal(dropped.length, 0);
  const none = verifyAnswer(linesFromJson(JSON.stringify({ lines: [{ text: 'Điều gì đó bịa ra không có mã.', ids: [] }] })), sources, 'Quyết định có hiệu lực từ khi nào?');
  assert.equal(none.lines.length, 0);
});
