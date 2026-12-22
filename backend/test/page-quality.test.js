'use strict';
const test = require('node:test');
const assert = require('node:assert');
const pq = require('../src/page-quality');

test('trang lớp chữ PDF sạch là clean, có ghi chú động cơ thì needs_review', () => {
  assert.strictEqual(pq.gradePage({ source: 'text', text: 'abc' }).quality, 'clean');
  assert.strictEqual(pq.gradePage({ source: 'text', text: 'abc', issues: ['ghi chú'] }).quality, 'needs_review');
});

test('trang OCR: tốt → clean; cần kiểm / độ tin cậy thấp / ô đọc không được → needs_review; kém → failed', () => {
  assert.strictEqual(pq.gradePage({ source: 'ocr', confidence: 0.97, grade: 'tốt', text: 'x', review_count: 0 }).quality, 'clean');
  assert.strictEqual(pq.gradePage({ source: 'ocr', confidence: 0.97, grade: 'cần kiểm', text: 'x' }).quality, 'needs_review');
  assert.strictEqual(pq.gradePage({ source: 'ocr', confidence: 0.8, text: 'x' }).quality, 'needs_review');
  assert.strictEqual(pq.gradePage({ source: 'ocr', confidence: 0.99, text: 'giá [?] đồng' }).quality, 'needs_review');
  assert.strictEqual(pq.gradePage({ source: 'ocr', confidence: 0.99, text: 'x', review_count: 2 }).quality, 'needs_review');
  assert.strictEqual(pq.gradePage({ source: 'ocr', confidence: 0.3, text: 'x' }).quality, 'failed');
  assert.strictEqual(pq.gradePage({ source: 'ocr', confidence: 0.9, grade: 'kém', text: 'x' }).quality, 'failed');
});

test('thiếu trang khác hẳn đủ trang nhưng vài trang cần kiểm', () => {
  const rows = (n, review = []) => Array.from({ length: n }, (_, i) => ({ page_no: i + 1, quality: review.includes(i + 1) ? 'needs_review' : 'clean' }));
  const thieu = pq.summarize(rows(7), 10);
  const du = pq.summarize(rows(10, [3, 8]), 10);
  const sach = pq.summarize(rows(10), 10);
  assert.strictEqual(thieu.level, 'incomplete');
  assert.strictEqual(thieu.missing, 3);
  assert.strictEqual(du.level, 'checked_with_notes');
  assert.deepStrictEqual(du.review, [3, 8]);
  assert.strictEqual(du.missing, 0);
  assert.strictEqual(sach.level, 'full');
  assert.match(pq.describe(thieu), /7\/10 trang \(thiếu 3 trang\)/);
  assert.doesNotMatch(pq.describe(thieu), /cần người kiểm/);
  assert.match(pq.describe(du), /đủ 10 trang; trang 3, 8 cần người kiểm/);
  assert.doesNotMatch(pq.describe(du), /thiếu/);
  assert.strictEqual(pq.describe(sach), '');
});

test('có trang đọc kém thì mức partial; chưa biết tổng trang thì không kết luận', () => {
  const rows = [{ page_no: 1, quality: 'clean' }, { page_no: 2, quality: 'failed' }];
  assert.strictEqual(pq.summarize(rows, 2).level, 'partial');
  assert.match(pq.describe(pq.summarize(rows, 2)), /trang 2 đọc kém/);
  assert.strictEqual(pq.summarize(rows, null).level, 'unknown');
  assert.strictEqual(pq.describe(pq.summarize(rows, null)), '');
});

test('noticeFor không làm hỏng câu trả lời khi CSDL lỗi', async () => {
  const pool = { request() { throw new Error('mất kết nối'); } };
  assert.strictEqual(await pq.noticeFor({ pool, sql: {} }, ['a']), '');
});
