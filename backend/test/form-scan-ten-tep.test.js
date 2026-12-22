'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { codeNameMismatch: m } = require('../src/form-scan');

test('số hiệu khớp tên tệp thì không cảnh báo', () => {
  assert.strictEqual(m('5834/QĐ-BQP', 'QD5834BQP.pdf'), null);
  assert.strictEqual(m('137/2026/TT-BQP', 'TT137.2026BQP.pdf'), null);
  assert.strictEqual(m('14/2026/NĐ-CP', '14-2026-ND-CP.pdf'), null);
});

test('lệch số hoặc lệch năm thì cảnh báo, kèm hai số', () => {
  const a = m('5839/QĐ-BQP', 'QD5834BQP.pdf');
  assert.deepStrictEqual([a.file_number, a.code_number], ['5834', '5839']);
  assert.match(a.message, /5834.*5839/);
  assert.ok(m('216/2026/TT-BQP', 'TT216.2025BQP.pdf'));
});

test('tên tệp không có dạng số hiệu thì không so (tránh báo nhầm)', () => {
  assert.strictEqual(m('14/2026/NĐ-CP', 'scan_001.pdf'), null);
  assert.strictEqual(m('14/2026/NĐ-CP', 'Nghi dinh.pdf'), null);
  assert.strictEqual(m(null, 'QD5834BQP.pdf'), null);
});
