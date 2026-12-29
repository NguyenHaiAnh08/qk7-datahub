'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { soChuaDoiChieu, loiDanMoi } = require('../src/ai-bo-luat');
const { answerByClauses } = require('../src/ai-clause');

const SENT = [{ sent_no: 1, page_no: 6, path: 'Chương 2 > Điều 16 > khoản 4', text: 'Trong thời hạn 15 ngày kể từ ngày nhận được yêu cầu, cơ quan thông báo và ấn định thời hạn là 15 ngày kể từ ngày ra thông báo để người được cấp thẻ có ý kiến.' }];
const pool = { request: () => { const q = { input: () => q, query: async (t) => ({ recordset: /FROM DOCUMENT_SENTENCE/.test(t) ? SENT : (/FROM DOCUMENT d/.test(t) ? [{ file_id: 'F1', document_code: '15/2026/NĐ-CP', title: 'T', security_level_id: 1 }] : []) }) }; return q; } };
const base = { pool, sql: { Int: 1, VarChar: () => 1, NVarChar: () => 1 }, query: 'thời hạn để người được cấp thẻ có ý kiến là bao nhiêu ngày', history: [], clearance: 2, fileId: 'F1', salutation: 'Báo cáo.', isUnlocked: () => false, llm: {}, embed: null };

test('số chưa đối chiếu: nhận phép cộng viết ra, bỏ qua số đánh chặng; số bịa và cộng sai bị nêu', () => {
  const src = 'thời hạn 15 ngày';
  assert.deepEqual(soChuaDoiChieu('Tối đa 30 ngày: chặng 1 là 15 ngày, chặng 2 là 15 ngày. 15 + 15 = 30', src), []);
  assert.deepEqual(soChuaDoiChieu('Tối đa 45 ngày. 15 + 15 = 45', src), ['45']);
});

test('bộ luật mới: không xoá câu trả lời, gắn trang theo mã, nhắc con số lạ; tắt biến thì về luật cũ', async () => {
  const ask = async () => 'Tối đa 99 ngày. [S1]';
  process.env.AI_BO_LUAT = 'moi';
  try {
    const r = await answerByClauses({ ...base, ask });
    assert.match(r.answer, /Tối đa 99 ngày\. \[p\.6 · Chương 2 > Điều 16 > khoản 4\]/);
    assert.match(r.answer, /chưa đối chiếu được với văn bản: 99\./);
  } finally { delete process.env.AI_BO_LUAT; }
  const cu = await answerByClauses({ ...base, ask });
  assert.doesNotMatch(cu.answer, /99/);
  assert.match(loiDanMoi('X', true), /dạng \[S12\]/);
});
