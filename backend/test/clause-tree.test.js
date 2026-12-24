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

test('splitSentencesAt: hàng bảng Markdown là một câu kèm tên cột, không xé ở dấu hai chấm', () => {
  const { splitSentencesAt } = require('../src/clause-tree');
  const text = [
    'Danh mục kèm theo. Áp dụng từ ngày ký.',
    '| TT | Tên | Mã |',
    '| 11 | Chất A: Cơ chất A-1 | 0000-00-0 |',
    '| TT | Tên | Mã | |',            // tiêu đề lặp lại ở trang sau, thừa một cột rỗng
    '| 12 | Chất B | 1111-11-1 | |',
    'Ghi chú: Bảng trên chỉ để thử.',
  ].join('\n');
  const out = splitSentencesAt(text);
  assert.deepStrictEqual(out.map((x) => x.text), [
    'Danh mục kèm theo.', 'Áp dụng từ ngày ký.',
    'TT: 11; Tên: Chất A: Cơ chất A-1; Mã: 0000-00-0',
    'TT: 12; Tên: Chất B; Mã: 1111-11-1',
    'Ghi chú: Bảng trên chỉ để thử.',
  ]);
  // vị trí trỏ đúng dòng gốc (để tra số trang)
  const row = out[2];
  assert.ok(text.slice(row.at, row.end + 1).startsWith('| 11 |'));
  assert.ok(text.slice(out[4].at).startsWith('Ghi chú'));
});

test('splitSentencesAt: bảng chỉ có một hàng vẫn giữ chữ', () => {
  const { splitSentencesAt } = require('../src/clause-tree');
  assert.deepStrictEqual(splitSentencesAt('| Nơi nhận | Bộ trưởng |').map((x) => x.text), ['Nơi nhận | Bộ trưởng']);
});

test('quy phạm: trích dẫn mất dấu đóng ” không nuốt các Điều sau (văn bản hợp nhất)', () => {
  const r = buildTree(trang([
    'Điều 1. Phạm vi', 'Nội dung một.', 'Điều 2. Đối tượng', 'Nội dung hai.',
    'Điều 3. Tiền lương', '1. Tiền lương để tính hưởng.',
    '"Thông tư số 176 có căn cứ ban hành như sau:', 'Căn cứ Nghị định số 01.',
    'Điều 4. Chế độ nghỉ hưu', '1. Sĩ quan nghỉ hưu.', 'Điều 5. Chuyên ngành', 'Nội dung năm.',
  ].join('\n')));
  const dieu = r.nodes.filter((n) => n.level === 'dieu').map((n) => n.label);
  assert.deepStrictEqual(dieu, ['Điều 1', 'Điều 2', 'Điều 3', 'Điều 4', 'Điều 5']);
});
