const test = require('node:test');
const assert = require('node:assert');
const { bookHoursOpen, isBook } = require('../src/ocr-queue');

test('nhận tệp sách kể cả đường dẫn kiểu Windows', () => {
  assert.ok(isBook('uploads/thu-vien-so/2026/12/a.pdf'));
  assert.ok(isBook('uploads\\thu-vien-so\\2026\\12\\a.pdf'));
  assert.ok(!isBook('uploads/van-ban-so/2026/12/a.pdf'));
});

test('giờ đọc sách: trống thì luôn mở; khung qua đêm', () => {
  assert.ok(bookHoursOpen('', 10));
  assert.ok(bookHoursOpen('sai', 10));
  assert.ok(bookHoursOpen('18-6', 23));
  assert.ok(bookHoursOpen('18-6', 5));
  assert.ok(!bookHoursOpen('18-6', 6));
  assert.ok(!bookHoursOpen('18-6', 10));
  assert.ok(bookHoursOpen('8-17', 8));
  assert.ok(!bookHoursOpen('8-17', 17));
});
