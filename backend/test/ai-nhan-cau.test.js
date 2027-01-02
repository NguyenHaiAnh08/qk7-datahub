'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseStatsQuestion, formatStats } = require('../src/ai-chat-helpers');
const { findDocCodes } = require('../src/doc-code');

test('số hiệu: "NĐ 14/2026", "Quyết định số 14/2026" được nhận; ngày/tháng/trang thì không', () => {
  assert.deepStrictEqual(findDocCodes('Cho mình xin ngày ban hành của NĐ 14/2026.'), ['14/2026']);
  assert.deepStrictEqual(findDocCodes('Quyết định số 14/2026 quy định gì'), ['14/2026']);
  assert.deepStrictEqual(findDocCodes('thông tư 12/2026/TT-BQP'), ['12/2026/TT-BQP']); // đã đủ thì không thêm bản rút gọn
  for (const q of ['ngày 15/12/2026', 'tháng 12/2026', 'trang 10/20', 'họp lúc 8/2026']) assert.deepStrictEqual(findDocCodes(q), [], q);
  assert.deepStrictEqual(findDocCodes('văn bản 39-KH/ĐU'), ['39-KH/ĐU']); // dạng cũ vẫn nhận
});
test('liệt kê N: nhận số lượng, tối đa 20; không có số thì như cũ', () => {
  assert.strictEqual(parseStatsQuestion('liệt kê 5 tài liệu của văn bản số').limit, 5);
  assert.strictEqual(parseStatsQuestion('liệt kê 3 sách').limit, 3);
  assert.strictEqual(parseStatsQuestion('liệt kê 99 tài liệu').limit, 20);
  assert.strictEqual(parseStatsQuestion('liệt kê tài liệu của văn bản số').limit, null);
  assert.strictEqual(parseStatsQuestion('văn bản số 5 là gì'), null); // "5" không phải số lượng muốn liệt kê
});
test('mới nhất / gần nhất theo ngày ban hành', () => {
  const p = parseStatsQuestion('tài liệu có ngày ban hành gần nhất là tài liệu nào ?');
  assert.strictEqual(p.kind, 'newest'); assert.strictEqual(p.limit, 1);
  assert.strictEqual(parseStatsQuestion('5 văn bản mới nhất').limit, 5);
  assert.strictEqual(parseStatsQuestion('tài liệu mới nhất của thư viện số').module, 'sach');
  assert.strictEqual(parseStatsQuestion('văn bản mới nhất về an ninh mạng'), null); // còn nội dung → để AI
});
test('trả lời "mới nhất": nêu ngày ban hành; không có ngày thì nói không đủ dữ liệu', () => {
  const parsed = { kind: 'newest', module: 'vanban', level: null, year: null, limit: 1 };
  const t = formatStats({ parsed, salutation: 'S.', results: [{ module: 'vanban', levels: [{ lv: 1, n: 3 }], total: 3, items: [{ document_code: '216/2026/TT-BQP', title: 'Quy định A', issued_date: new Date(Date.UTC(2026, 11, 5)) }] }] });
  assert.match(t, /ban hành 05\/12\/2026/);
  assert.match(t, /mới nhất/);
  const e = formatStats({ parsed, salutation: 'S.', results: [{ module: 'vanban', levels: [], total: 0, items: [] }] });
  assert.match(e, /Không đủ dữ liệu/);
});
