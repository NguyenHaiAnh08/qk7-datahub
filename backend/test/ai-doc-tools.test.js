// Dữ liệu trong tệp này đều là giả.
const test = require('node:test');
const assert = require('node:assert/strict');
const { rowByOrdinal, tableAnswer } = require('../src/ai-doc-tools');

const pages = [
  { page_no: 1, content: 'Phụ lục\n| TT | Tên chất | Tên tiếng Anh | Mã |\n|---|---|---|---|\n| 1 | Chất A | Substance A | 111 |\n| 12 | Chất B | Substance B | 222 |\n| 13 | Chất C | Substance C | 333 |\n| | Ví dụ: | Example: | |\n| | CX: Chất C1 | CX: Substance C1 | 444 |\n| 14 | 1,3-Bis (2-clo) propan | 1,3-Bis propane | 555 |' },
];

test('hỏi theo số thứ tự: lấy đúng hàng, không lẫn với "1,3-" trong tên chất', () => {
  const r = tableAnswer(pages, 'Hóa chất số thứ tự 13 là gì?');
  assert.equal(r.page, 1);
  assert.match(r.text, /^Mục số thứ tự 13: Tên chất: Chất C;/);
  assert.match(r.text, /Mã: 333/);
  assert.doesNotMatch(r.text, /1,3-Bis/);
});

test('hàng con (ô số thứ tự trống) đi kèm hàng cha, dừng ở hàng có số kế tiếp', () => {
  const r = rowByOrdinal(pages, 'cho tôi biết STT 13');
  assert.match(r.text, /- Tên chất: Ví dụ:/);
  assert.match(r.text, /- Tên chất: CX: Chất C1/);
  assert.doesNotMatch(r.text, /Chất B|555/);
});

test('không có số đó, số trùng ở nhiều bảng, hoặc không hỏi theo số thứ tự thì null', () => {
  assert.equal(rowByOrdinal(pages, 'số thứ tự 99'), null);
  assert.equal(rowByOrdinal(pages, 'Điều 13 quy định gì'), null);
  assert.equal(rowByOrdinal([...pages, { page_no: 2, content: '| TT | Tên |\n| 13 | Khác |' }], 'số thứ tự 13'), null);
  assert.equal(rowByOrdinal([{ page_no: 1, content: '| Họ tên | Mã |\n| 13 | x |' }], 'số thứ tự 13'), null); // cột đầu không phải số thứ tự
});
