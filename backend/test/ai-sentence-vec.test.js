'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../src/ai-sentence-vec');
const { selectCandidates } = require('../src/ai-clause');

test('viết tắt hẹp: chỉ chữ HOA đứng riêng được mở rộng, giữ nguyên chữ gốc', () => {
  assert.equal(V.expandAbbrev('Ai cấp GP sử dụng thiết bị của xe QS?'), 'Ai cấp GP giấy phép sử dụng thiết bị của xe QS quân sự?');
  assert.equal(V.expandAbbrev('TXM TSTN gồm những ai?'), 'TXM tổ xác minh TSTN tài sản thu nhập gồm những ai?');
  assert.equal(V.expandAbbrev('gp quân sự'), 'gp quân sự'); // chữ thường không đổi
  assert.equal(V.expandAbbrev('BQPX và xGP'), 'BQPX và xGP'); // nằm trong chữ khác thì không đổi
});

test('nhận câu hỏi có dấu: cần từ 2 ký tự có dấu', () => {
  assert.equal(V.hasDiacritics('Thời hạn giấy phép là bao lâu?'), true);
  assert.equal(V.hasDiacritics('thoi han giay phep la bao lau'), false);
  assert.equal(V.hasDiacritics('xe mo to lap coi o dau'), false);
  assert.equal(V.hasDiacritics('Xe có dau'), false); // chỉ 1 ký tự có dấu
});

test('gộp hạng RRF: câu đứng cao ở cả hai bảng lên đầu', () => {
  const a = [{ sent_no: 1 }, { sent_no: 2 }, { sent_no: 3 }];
  const b = [{ sent_no: 3 }, { sent_no: 2 }, { sent_no: 9 }];
  const out = V.fuse([a, b]);
  assert.deepEqual([...out.slice(0, 2)].sort(), [2, 3]); // 2 và 3 có mặt ở cả hai bảng, 1 và 9 chỉ ở một bảng
  assert.ok(out.includes(1) && out.includes(9));
});

test('mã hoá vectơ nhị phân đi và về giữ nguyên giá trị', () => {
  const v = [0.1, -0.25, 0.5, 0];
  const back = V.decode(V.encode(v));
  assert.equal(back.length, 4);
  v.forEach((x, i) => assert.ok(Math.abs(back[i] - x) < 1e-6));
});

test('băm câu theo nội dung và đường dẫn: đổi chữ thì băm đổi, đổi sent_no thì không', () => {
  const a = { sent_no: 1, path: 'Điều 1', text: 'Nội dung A.' };
  assert.equal(V.hashOf(a), V.hashOf({ ...a, sent_no: 99 }));
  assert.notEqual(V.hashOf(a), V.hashOf({ ...a, text: 'Nội dung B.' }));
  assert.equal(V.hashOf(a).length, 40);
});

const SENTS = [
  { sent_no: 1, path: 'Điều 8', text: 'Giấy phép nộp lại khi xe bị hư hỏng.', title: '', titleWords: [] },
  { sent_no: 2, path: 'Điều 9', text: 'Thời hạn giấy phép không quá 05 năm.', title: '', titleWords: [] },
  { sent_no: 3, path: 'Điều 10', text: 'Hồ sơ gửi về Cục Quân huấn.', title: '', titleWords: [] },
];
const VEC = new Map([[1, [1, 0]], [2, [0, 1]], [3, [0.6, 0.8]]]);

test('chọn ứng viên: có dấu + có vectơ thì vào được câu không trùng chữ', async () => {
  // câu hỏi trùng nghĩa với câu 1 (vectơ [1,0]) nhưng không có chữ nào trùng trong câu 1
  const embed = async () => [[1, 0]];
  const r = await selectCandidates({ sentences: SENTS, question: 'Trường hợp phải trả lại?', vecMap: VEC, embed });
  assert.equal(r.mode, 'rrf');
  assert.equal(r.pool[0].sent_no, 1);
});

test('chọn ứng viên: không dấu thì chỉ dùng từ khoá, không gọi nhúng', async () => {
  let called = 0;
  const embed = async () => { called += 1; return [[1, 0]]; };
  const r = await selectCandidates({ sentences: SENTS, question: 'thoi han giay phep', vecMap: VEC, embed });
  assert.equal(r.mode, 'tu-khoa');
  assert.equal(called, 0);
  assert.equal(r.pool[0].sent_no, 2);
});

test('chọn ứng viên: thiếu vectơ (dưới 90% số câu) hoặc nhúng lỗi thì lùi về từ khoá', async () => {
  const thieu = new Map([[1, [1, 0]]]);
  const r1 = await selectCandidates({ sentences: SENTS, question: 'Thời hạn giấy phép là bao lâu?', vecMap: thieu, embed: async () => [[1, 0]] });
  assert.equal(r1.mode, 'tu-khoa');
  const r2 = await selectCandidates({ sentences: SENTS, question: 'Thời hạn giấy phép là bao lâu?', vecMap: VEC, embed: async () => { throw new Error('Ollama tắt'); } });
  assert.equal(r2.mode, 'tu-khoa');
  assert.equal(r2.pool[0].sent_no, 2);
});
