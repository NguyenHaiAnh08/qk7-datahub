'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { setCell, removeLine, moveIntoCell } = require('../src/ocr-edit');

const cell = (x, y, t) => ({ b: [x, y, x + 99, y + 19], t, cell: true });
const line = (y, t) => ({ b: [0, y, 90, y + 10], t });
// bảng 3 hàng x 2 cột; hàng giữa trống nên chữ của trang không ghi hàng đó
const layout = () => ({
  w: 600, h: 800,
  items: [
    line(10, 'Tiêu đề trang'),
    line(80, 'Ghi chú lạc'),
    cell(0, 100, 'STT'), cell(100, 100, 'Tên'),
    cell(0, 120, ''), cell(100, 120, ''),
    cell(0, 140, '2'), cell(100, 140, 'Máy in'),
  ],
});
const CONTENT = 'Tiêu đề trang\nGhi chú lạc\n\n| STT | Tên |\n|---|---|\n| 2 | Máy in |\n\nCuối trang';

test('gõ chữ vào ô trống ở hàng trống: thêm đúng hàng vào bảng', () => {
  assert.strictEqual(setCell(CONTENT, layout(), 5, () => 'Máy tính'),
    'Tiêu đề trang\nGhi chú lạc\n\n| STT | Tên |\n|---|---|\n|  | Máy tính |\n| 2 | Máy in |\n\nCuối trang');
});

test('sửa một ô không đụng ô khác', () => {
  assert.match(setCell(CONTENT, layout(), 7, (old) => `${old} màu`), /\| 2 \| Máy in màu \|/);
});

test('không tìm được đúng bảng thì trả null', () => {
  assert.strictEqual(setCell('chỉ có chữ thường', layout(), 7, () => 'x'), null);
});

test('bỏ dòng ngoài bảng, không đụng chữ trong ô', () => {
  assert.strictEqual(removeLine('Máy in\n| Máy in |\n|---|', 'Máy in'), '| Máy in |\n|---|');
});

test('chuyển dòng ngoài ô vào ô: chữ trang không trùng, dòng rời mất khỏi bản dựng', () => {
  const data = layout();
  const out = moveIntoCell(CONTENT, data, [1], 7);
  assert.strictEqual(out, 'Tiêu đề trang\n\n| STT | Tên |\n|---|---|\n| 2 | Ghi chú lạc Máy in |\n\nCuối trang');
  assert.strictEqual(data.items.length, 7);
  const moved = data.items.find((i) => i.t === 'Ghi chú lạc Máy in');
  assert.deepStrictEqual(moved.n, [9, 5]);
  assert.strictEqual(moved.o, 'Máy in');
});

test('chuyển vào ô trống', () => {
  const out = moveIntoCell(CONTENT, layout(), [1], 4);
  assert.match(out, /\|---\|---\|\n\| Ghi chú lạc \|  \|\n\| 2 \| Máy in \|/);
});

test('đích không phải ô, hoặc nguồn là ô, thì không chuyển', () => {
  assert.strictEqual(moveIntoCell(CONTENT, layout(), [1], 0), null);
  assert.strictEqual(moveIntoCell(CONTENT, layout(), [2], 7), null);
});

test('ô đang hiện ảnh cắt: chuyển chữ vào thì bỏ ảnh, chữ máy đoán không lẫn vào', () => {
  const data = layout();
  Object.assign(data.items[4], { img: true, t: 'rác' });
  const out = moveIntoCell(CONTENT, data, [1], 4);
  assert.match(out, /\| Ghi chú lạc \|  \|/);
  const target = data.items.find((i) => i.t === 'Ghi chú lạc');
  assert.strictEqual(target.img, undefined);
});
