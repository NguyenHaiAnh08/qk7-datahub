'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTree } = require('../src/clause-tree');

const trang = (...c) => c.map((content, i) => ({ page_no: i + 1, content }));
const paths = (r) => r.nodes.map((n) => n.path);

test('quy phạm: Chương > Điều > khoản > điểm, số La Mã OCR sai vẫn nhận', () => {
  const r = buildTree(trang([
    'THÔNG TƯ', 'Chương I', 'QUY ĐỊNH CHUNG', 'Điều 1. Phạm vi', 'Nội dung.', 'Điều 2. Giải thích',
    '1. Khoản một:', 'a) điểm a;', 'b) điểm b.', '2. Khoản hai.', 'Chương 11', 'Điều 3. Hiệu lực', '1. Có hiệu lực.',
  ].join('\n')));
  assert.ok(paths(r).includes('Chương 1 > Điều 2 > khoản 1 > điểm b'));
  assert.ok(paths(r).includes('Chương 2 > Điều 3 > khoản 1'));
  assert.equal(r.nodes.find((n) => n.path === 'Chương 1 > Điều 2 > khoản 2').page_no, 1);
});

test('điều được trích trong văn bản sửa đổi không thành cấu trúc', () => {
  const r = buildTree(trang([
    'Điều 1. Sửa đổi Điều 6', 'Điều 6. Thủ tục cấp giấy', '1. Nội dung được trích.', 'Điều 2. Hiệu lực', 'Điều 3. Thi hành',
  ].join('\n')));
  const dieu = r.nodes.filter((n) => n.level === 'dieu').map((n) => n.label);
  assert.deepEqual(dieu, ['Điều 1', 'Điều 2', 'Điều 3']);
});

test('Phụ lục thành đoạn riêng; thiếu chương được báo', () => {
  const r = buildTree(trang(
    ['Chương I', 'Điều 1. A', 'Điều 2. B', 'Điều 3. C', 'Chương III', 'Điều 4. D'].join('\n'),
    ['Phụ lục I', 'DANH MỤC', 'I. Nhóm một', '1. Mục', '- gạch'].join('\n'),
  ));
  assert.ok(r.warn.some((w) => /thiếu Chương 2/.test(w)));
  assert.ok(r.nodes.some((n) => n.level === 'phuluc' && n.segment_no === 2));
  assert.ok(r.nodes.some((n) => n.kind === 'hành chính' && n.level === 'lama'));
});

test('câu đứt giữa hai trang: nối thành một câu, trang đầu và trang cuối đều ghi đúng', () => {
  const { splitSentencesAt, pageAt } = require('../src/clause-tree');
  const r = buildTree(trang(
    ['Điều 1. Phạm vi', '1. Khoản dài nhất: giấy phép được cấp cho các cơ quan, đơn vị có nhu cầu sử dụng và đáp ứng đủ điều kiện', 'quy định tại Thông tư này. Câu sau nằm hoàn toàn ở trang hai và dài đủ để tách riêng.'].join('\n'),
    ['Câu thứ ba ở trang hai nối tiếp, có nội dung dài vừa đủ để không bị nối vào câu trước.', 'Điều 2. Hiệu lực', 'Điều 3. Thi hành'].join('\n'),
  ));
  const khoan = r.nodes.find((n) => n.level === 'khoan');
  const cau = splitSentencesAt(khoan.content).map((x) => ({ ...x, p1: pageAt(khoan.spans, x.at, khoan.page_no), p2: pageAt(khoan.spans, x.end, khoan.page_no) }));
  assert.ok(cau[0].text.includes('quy định tại Thông tư này'), 'hai nửa của câu phải nằm trong một câu');
  assert.ok(cau.every((x) => x.p1 === 1 || x.p1 === 2));
  const sau = cau.find((x) => x.text.startsWith('Câu thứ ba'));
  assert.equal(sau.p1, 2);
});
