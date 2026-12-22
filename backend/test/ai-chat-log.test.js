'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qk7-chatlog-'));
process.env.QK7_QUESTION_LOG_DIR = dir;
const log = require('../src/ai-chat-log');

const req = (q, clr = 5) => ({ body: { query: q }, user: { user_id: 'U1', clearance_level_id: clr, token: 'BI-MAT', password: 'x' } });

test('cấp hiệu lực ≤ 2: ghi nguyên văn câu trả lời', () => {
  const e = log.buildEntry({ req: req('Ai ký?'), body: { answer: 'Thủ trưởng ký.', citations: [{ file_id: 'A', security_level_name: 'Cấp 1' }] }, effectiveClearance: 2, status: 200, ms: 5 });
  assert.strictEqual(e.tra_loi, 'Thủ trưởng ký.');
  assert.strictEqual(e.tra_loi_bi_an, false);
  assert.strictEqual(e.cap_that, 5);
});
test('cấp hiệu lực ≥ 3 và có trích dẫn cấp 3+ hoặc không rõ cấp: ẩn câu trả lời', () => {
  for (const cites of [[{ file_id: 'A', security_level_name: 'Cấp 3' }], [{ file_id: 'A' }], [{ file_id: 'A', security_level_name: 'Cấp 1', requires_biometric: true }]]) {
    const e = log.buildEntry({ req: req('hỏi'), body: { answer: 'NỘI DUNG MẬT', citations: cites }, effectiveClearance: 5, status: 200, ms: 1 });
    assert.ok(e.tra_loi.startsWith(log.HIDDEN), JSON.stringify(cites));
    assert.ok(!JSON.stringify(e).includes('NỘI DUNG MẬT'));
  }
});
test('cấp hiệu lực ≥ 3 nhưng mọi trích dẫn đều cấp 1-2: vẫn ghi', () => {
  const e = log.buildEntry({ req: req('hỏi'), body: { answer: 'Công khai.', citations: [{ file_id: 'A', security_level_name: 'Cấp 2' }] }, effectiveClearance: 5, status: 200, ms: 1 });
  assert.strictEqual(e.tra_loi, 'Công khai.');
});
test('không ghi token, mật khẩu; gắn cờ không trả lời / báo vượt quyền', () => {
  const e = log.buildEntry({ req: req('x'), body: { answer: 'Không đủ dữ liệu để trả lời: hệ thống không tìm thấy nội dung phù hợp.', citations: [] }, effectiveClearance: 2, status: 200, ms: 1 });
  const s = JSON.stringify(e);
  assert.ok(!s.includes('BI-MAT') && !s.includes('password'));
  assert.strictEqual(e.khong_tra_loi, true);
  assert.strictEqual(e.bao_vuot_quyen, false, '"không đủ dữ liệu" không phải báo vượt quyền');
  const u = log.buildEntry({ req: req('x'), body: { answer: 'Văn bản "5834/QĐ-BQP" thuộc cấp 3 và chưa được mở khoá.', citations: [] }, effectiveClearance: 2, status: 200, ms: 1 });
  assert.strictEqual(u.bao_vuot_quyen, true);
});
test('lỗi HTTP: không có nội dung trả lời', () => {
  const e = log.buildEntry({ req: req('x'), body: { error: 'lỗi' }, effectiveClearance: 2, status: 500, ms: 1 });
  assert.strictEqual(e.tra_loi, null);
});
test('attach ghi một dòng JSON vào tệp theo ngày; QK7_CHAT_LOG=off thì không ghi', async () => {
  const mk = () => { const res = new EventEmitter(); res.statusCode = 200; res.json = (b) => b; return res; };
  const res = mk(); log.attach(req('Câu thử'), res, { effectiveClearance: 1, fileId: null });
  res.json({ answer: 'Trả lời thử', citations: [] }); res.emit('finish');
  await new Promise((r) => setTimeout(r, 200));
  const d = log.logDir();
  const files = fs.readdirSync(d).filter((n) => /^chat-\d{4}-\d{2}-\d{2}\.jsonl$/.test(n));
  assert.strictEqual(files.length, 1);
  const lines = fs.readFileSync(path.join(d, files[0]), 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].cau_hoi, 'Câu thử');
  process.env.QK7_CHAT_LOG = 'off';
  const res2 = mk(); log.attach(req('Không ghi'), res2, { effectiveClearance: 1 });
  res2.json({ answer: 'x', citations: [] }); res2.emit('finish');
  await new Promise((r) => setTimeout(r, 150));
  assert.strictEqual(fs.readFileSync(path.join(d, files[0]), 'utf8').trim().split('\n').length, 1);
  delete process.env.QK7_CHAT_LOG;
});
