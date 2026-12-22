'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { replaceLine } = require('../src/ocr-edit');

const PAGE = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nmu Độc lập - Tự do - Hạnh phúc\nsố: 6984/QĐ-BQP';

test('dòng còn gạch rác ở đầu từ vẫn tìm được trong chữ trang đã làm sạch', () => {
  const out = replaceLine(PAGE, '——mu', 'mẫu', 0);
  assert.strictEqual(out, 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nmẫu Độc lập - Tự do - Hạnh phúc\nsố: 6984/QĐ-BQP');
});

test('xoá dòng rác (chữ mới rỗng) cũng được', () => {
  const out = replaceLine(PAGE, '——mu', '', 0);
  assert.ok(out !== null);
  assert.doesNotMatch(out, /mu /);
  assert.match(out, /Độc lập - Tự do - Hạnh phúc/);
});

test('sửa dòng thường vẫn giữ nguyên hành vi, dấu câu cuối không nhân đôi', () => {
  assert.strictEqual(replaceLine('a b\nHạnh phúc;\nc', 'Hạnh phúc;', 'Hạnh phúc.', 0), 'a b\nHạnh phúc.\nc');
});

test('dòng không có trong trang thì vẫn trả null', () => {
  assert.strictEqual(replaceLine(PAGE, 'zzz qqq', 'x', 0), null);
});
