const test = require('node:test');
const assert = require('node:assert');
const { applyViewScope, VIEW_APPROVAL_TEXT } = require('../src/ai-guard');
const { isNoAnswer } = require('../src/ai-chat-helpers');
const msg = require('../src/ai-messages');

const LOI_CHAO = 'Báo cáo đồng chí.';
const scope = (files = [], list = false) => ({ list, files: new Set(files) });
const loc = (body, sc, contextFiles) => applyViewScope({ body, scope: sc, contextFiles, isNoAnswer });
const bi = (r) => r.retrieval_mode === 'view_locked' && r.answer.includes(VIEW_APPROVAL_TEXT) && !r.citations.length;
const coTrich = (...ids) => ({ answer: `${LOI_CHAO}\nnội dung bí mật`, citations: ids.map((file_id) => ({ file_id })), retrieval_mode: 'sql_clause' });

test('không khoá quyền xem thì giữ nguyên câu trả lời', () => {
  const body = coTrich('DOC-1');
  assert.strictEqual(loc(body, null), body);
});

test('mọi văn bản được trích đã được duyệt thì cho qua', () => {
  const body = coTrich('DOC-1', 'DOC-2');
  assert.strictEqual(loc(body, scope(['DOC-1', 'DOC-2'])), body);
});

test('thiếu duyệt một văn bản thì bỏ cả câu, không lộ nội dung', () => {
  const r = loc(coTrich('DOC-1', 'DOC-2'), scope(['DOC-1']));
  assert.ok(bi(r));
  assert.ok(!r.answer.includes('bí mật'));
  assert.ok(r.answer.startsWith(LOI_CHAO));
});

test('đoạn đã đưa cho model mà không được trích cũng phải được duyệt', () => {
  assert.ok(bi(loc(coTrich('DOC-1'), scope(['DOC-1']), ['DOC-9'])));
  assert.ok(bi(loc({ answer: 'nội dung', citations: [] }, scope(['DOC-1']), ['DOC-9'])));
});

test('duyệt trang danh sách không mở được nội dung văn bản', () => {
  assert.ok(bi(loc(coTrich('DOC-1'), scope([], true))));
});

test('trả lời không kèm văn bản (danh sách, gợi ý số hiệu) cần duyệt trang danh sách', () => {
  const list = { answer: `${LOI_CHAO}\n1. 12/QĐ — Quyết định`, citations: [], retrieval_mode: 'sql_signer' };
  assert.ok(bi(loc(list, scope())));
  assert.strictEqual(loc(list, scope([], true)), list);
  const goiY = { answer: msg.docNotFound(LOI_CHAO, '99/QĐ', [{ document_code: '98/QĐ', title: 'Tên' }]), citations: [], retrieval_mode: 'sql_fallback' };
  assert.ok(bi(loc(goiY, scope())));
});

test('câu từ chối, hỏi lại, ranh giới thẩm quyền vẫn trả bình thường', () => {
  for (const body of [
    { answer: msg.noData(LOI_CHAO), citations: [], retrieval_mode: 'sql_fallback' },
    { answer: `${LOI_CHAO}\nĐồng chí đang hỏi văn bản nào?`, citations: [], retrieval_mode: 'hoi_lai' },
    { answer: 'AI chỉ tra cứu', citations: [], retrieval_mode: 'boundary' },
  ]) assert.strictEqual(loc(body, scope()), body);
});

test('sách thư viện không bị khoá theo quyền xem văn bản; lỗi HTTP giữ nguyên', () => {
  const sach = coTrich('LIB-001');
  assert.strictEqual(loc(sach, scope()), sach);
  const loi = { error: 'AI_TIMEOUT', message: 'quá giờ' };
  assert.strictEqual(loc(loi, scope()), loi);
});
