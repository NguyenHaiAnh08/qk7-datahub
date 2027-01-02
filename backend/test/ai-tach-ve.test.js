const test = require('node:test'); const assert = require('node:assert');
const { tachVe, ghepTraLoi, noiLichSu, chayMotVe } = require('../src/ai-tach-ve');
const hoi = (q) => tachVe(q)?.ve.map((v) => v.hoi) ?? null;

test('ghép 2-3 vế, văn bản nêu đầu câu áp cho mọi vế', () => {
  assert.deepEqual(hoi('Theo 137/2026/TT-BQP, hồ sơ được duyệt trong bao nhiêu ngày, và hội đồng do ai thành lập?'),
    ['Theo 137/2026/TT-BQP, hồ sơ được duyệt trong bao nhiêu ngày?', 'Theo 137/2026/TT-BQP, hội đồng do ai thành lập?']);
  assert.equal(hoi('Theo 126/2026/TT-BQP: (1) Nghị định 37 do cơ quan nào ban hành; (2) hiệu lực từ ngày nào; (3) ai chịu trách nhiệm thi hành?').length, 3);
  assert.deepEqual(hoi('Theo 15/2026/NĐ-CP, kế hoạch lập trong bao lâu; còn theo 16/2023/NĐ-CP, ai có quyền kiểm tra doanh nghiệp?'),
    ['Theo 15/2026/NĐ-CP, kế hoạch lập trong bao lâu?', 'theo 16/2023/NĐ-CP, ai có quyền kiểm tra doanh nghiệp?']);
});
test('vế sau thiếu chủ ngữ thì mượn của vế trước', () => {
  assert.deepEqual(hoi('Quyết định 6984 có hiệu lực từ khi nào và bãi bỏ bao nhiêu thủ tục hành chính?'),
    ['Quyết định 6984 có hiệu lực từ khi nào?', 'Quyết định 6984 bãi bỏ bao nhiêu thủ tục hành chính?']);
  assert.equal(hoi('Giấy phép thiết bị ưu tiên có thời hạn tối đa bao lâu và phải nộp lại trong bao nhiêu ngày?')[1], 'Giấy phép thiết bị ưu tiên phải nộp lại trong bao nhiêu ngày?');
});
test('so sánh', () => {
  assert.deepEqual(hoi('So sánh hai quy định trong 126/2026/TT-BQP: một bên phí là bao nhiêu, bên kia hồ sơ nộp ở đâu?'),
    ['Theo 126/2026/TT-BQP, phí là bao nhiêu?', 'Theo 126/2026/TT-BQP, hồ sơ nộp ở đâu?']);
  assert.deepEqual(hoi('Chế độ phiếu mời giữa nhóm điểm a, b và nhóm điểm d, đ khác nhau thế nào về tần suất?'),
    ['Chế độ phiếu mời về tần suất đối với nhóm điểm a, b là gì?', 'Chế độ phiếu mời về tần suất đối với nhóm điểm d, đ là gì?']);
});
test('không tách câu một vế', () => {
  for (const q of ['Cơ quan nào và đơn vị nào chịu trách nhiệm thi hành thông tư?', 'Trách nhiệm của cơ quan, đơn vị và cá nhân là gì?',
    'Căn cứ vào điểm nào, khoản nào, Điều nào của Luật Phòng, chống tham nhũng?', 'Điều 5 và Điều 6 của 6984/QĐ-BQP nói gì?',
    'Họ cần biết phải xử lý như thế nào. Ai có thể giúp họ xử lý hồ sơ?', 'So sánh 6984/QĐ-BQP và 6820/QĐ-BQP về hiệu lực thi hành',
    'Nếu hồ sơ hợp lệ và đủ điều kiện thì cấp phép trong mấy ngày?', 'Thời hạn hướng dẫn là bao lâu? Thời hạn là 05 ngày, đúng không?']) assert.equal(hoi(q), null, q);
});
test('ghép: bỏ lời chào lặp, đánh lại số trích dẫn', () => {
  const S = 'Báo cáo Đồng chí A - B.'; const c = (f) => ({ file_id: f, document_code: f, page: 1 });
  const r = ghepTraLoi({ salutation: S, ve: [{ hien: 'Một?' }, { hien: 'Hai?' }, { hien: 'Ba?' }], ketQua: [
    { answer: `${S}\nTrong X:\n05 năm [p.2]`, citations: [c('X')] }, { answer: `${S}\n10 ngày [p.4:2]`, citations: [c('Y'), c('Z')], requires_biometric: true }, null] });
  assert.match(r.answer, /05 năm \[p\.2:1\]/); assert.match(r.answer, /10 ngày \[p\.4:3\]/); assert.match(r.answer, /Chưa trả lời được vế này/);
  assert.equal(r.answer.split(S).length, 2); assert.equal(r.citations.length, 3); assert.equal(r.requires_biometric, true);
});
test('vế không nêu văn bản nối theo văn bản vế trước, trừ khi AI tắt', () => {
  const cit = [{ file_id: 'X', document_code: '137/2026/TT-BQP' }];
  assert.match(noiLichSu([], { hoi: 'Hạn mấy ngày?' }, { answer: '7 ngày', citations: cit })[1].content, /^Trong 137\/2026\/TT-BQP:\n/);
  assert.equal(noiLichSu([], { hoi: 'Hạn mấy ngày?' }, { answer: '(Trợ lý AI chưa trả lời được lúc này)', citations: cit }).length, 0);
});
test('chạy một vế: giữ người dùng, chỉ thay câu hỏi, giữ mã lỗi', async () => {
  const req = { user: { user_id: 'U' }, headers: { h: 1 }, body: { query: 'gốc' } };
  const r = await chayMotVe(async (q, s) => s.status(403).json({ u: q.user.user_id, h: q.headers.h, c: q.body.query, v: q.laVe }), req, { query: 'vế' });
  assert.deepEqual(r, { status: 403, body: { u: 'U', h: 1, c: 'vế', v: true } }); assert.equal(req.body.query, 'gốc'); assert.equal(req.laVe, undefined);
});
