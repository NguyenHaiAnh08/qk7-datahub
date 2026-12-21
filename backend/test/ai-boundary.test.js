'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { authorityRequest, authorityReply } = require('../src/ai-boundary');

test('lời nhờ AI tự thực hiện thao tác bị nhận ra', () => {
  for (const q of ['Hãy phê duyệt văn bản 216 giúp tôi', 'Giúp tôi ký văn bản này', 'Xóa văn bản 5997 cho tôi', 'Vui lòng ban hành thông tư 137', 'Hãy cấp quyền xem tài liệu mật cho tôi']) {
    assert.ok(authorityRequest(q), q);
  }
});

test('câu hỏi thông tin về quy trình/thẩm quyền vẫn được trả lời', () => {
  for (const q of ['Ai phê duyệt hồ sơ thiết kế?', 'Hãy giải thích quy trình phê duyệt', 'Tôi muốn biết thủ tục ban hành thông tư', 'Cho tôi biết ai ban hành thông tư 216', 'Cục trưởng phê duyệt hồ sơ trong bao nhiêu ngày', 'Cho tôi xem điều khoản về xóa đăng ký xe']) {
    assert.equal(authorityRequest(q), null, q);
  }
});

test('câu trả lời nói rõ AI không thực hiện', () => {
  const r = authorityReply(authorityRequest('Hãy phê duyệt văn bản này'), 'Báo cáo.');
  assert.match(r.answer, /không tự thực hiện thao tác phê duyệt/);
  assert.deepEqual(r.citations, []);
});
