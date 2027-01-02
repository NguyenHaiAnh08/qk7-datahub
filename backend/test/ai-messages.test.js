'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/ai-messages');

const sql = { Int: 'int' };
const poolOf = (rows) => ({ request() { const inp = {}; return { input(n, t, v) { inp[n] = v; return this; }, async query() { return { recordset: rows.filter((r) => r.security_level_id > inp.lo && r.security_level_id <= inp.hi) }; } }; } });
const docs = [{ file_id: 'D3', document_code: '5834/QĐ-BQP', security_level_id: 3 }, { file_id: 'D5', document_code: '77/QĐ-BQP', security_level_id: 5 }];

test('đủ quyền hạn nhưng chưa mở khoá: báo cần mở khoá, nêu đúng cách mở', async () => {
  const r = await M.lockedDocNotice({ pool: poolOf(docs), sql, query: 'nội dung 5834/QĐ-BQP', salutation: 'S.', realClearance: 5, effective: 2, fileId: null });
  assert.match(r.answer, /chưa được mở khoá/);
  assert.match(r.answer, /xác thực vân tay/);
  assert.doesNotMatch(r.answer, /PIN/); // cấp 3 chỉ cần vân tay
  const r5 = await M.lockedDocNotice({ pool: poolOf(docs), sql, query: 'xem 77/QĐ-BQP', salutation: 'S.', realClearance: 5, effective: 2, fileId: null });
  assert.match(r5.answer, /PIN/);
});
test('cao hơn cấp tài khoản thật: KHÔNG có thông báo riêng (rơi về "không đủ dữ liệu" giống văn bản không tồn tại)', async () => {
  const r = await M.lockedDocNotice({ pool: poolOf(docs), sql, query: 'nội dung 5834/QĐ-BQP', salutation: 'S.', realClearance: 2, effective: 2, fileId: null });
  assert.strictEqual(r, null);
  const r2 = await M.lockedDocNotice({ pool: poolOf(docs), sql, query: 'nội dung 77/QĐ-BQP', salutation: 'S.', realClearance: 4, effective: 2, fileId: null });
  assert.strictEqual(r2, null); // cấp 5 > cấp thật 4
});
test('đang hỏi trong một tệp hoặc đã mở khoá đủ cấp: không báo', async () => {
  assert.strictEqual(await M.lockedDocNotice({ pool: poolOf(docs), sql, query: '5834/QĐ-BQP', salutation: 'S.', realClearance: 5, effective: 2, fileId: 'D3' }), null);
  assert.strictEqual(await M.lockedDocNotice({ pool: poolOf(docs), sql, query: '5834/QĐ-BQP', salutation: 'S.', realClearance: 5, effective: 5, fileId: null }), null);
});
test('"không đủ dữ liệu" không nhắc cấp quyền; gợi ý số hiệu chỉ từ văn bản được thấy', () => {
  const visible = [{ document_code: '5834/QĐ-BQP', title: 'Ban hành Quy trình' }];
  const m = M.docNotFound('S.', '5839/QĐ-BQP', M.suggestCodes('5839/QĐ-BQP', visible));
  assert.match(m, /Không đủ dữ liệu/);
  assert.match(m, /5834\/QĐ-BQP/);
  assert.doesNotMatch(m, /cấp quyền|vượt/i);
  assert.deepStrictEqual(M.suggestCodes('5839/QĐ-BQP', []), []); // văn bản bị ẩn không được gợi ý
  assert.doesNotMatch(M.noData('S.', 'abc'), /cấp quyền|vượt/i);
});
