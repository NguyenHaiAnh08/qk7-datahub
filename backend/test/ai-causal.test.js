const test = require('node:test');
const assert = require('node:assert');
const { isCausalQuestion, causeSentences, causeSupported, NO_REASON } = require('../src/ai-fact-check');
const { verifyAnswer } = require('../src/ai-clause');
const { answerWholeDoc } = require('../src/ai-whole-doc');

const Q = 'Vì sao phải bãi bỏ các thủ tục hành chính về giáo dục quốc phòng?';
const BASIS = 'BỘ TRƯỞNG BỘ QUỐC PHÒNG Căn cứ Nghị định số 385/2026/NĐ-CP ngày 09 tháng 10 năm 2026 về kiểm soát thủ tục hành chính; Theo đề nghị của Tổng Tham mưu trưởng.';
const WHY = 'Bãi bỏ thủ tục nhằm giảm giấy tờ cho trung tâm giáo dục quốc phòng.';

test('nhận câu hỏi lý do, không nhận nhầm câu thường', () => {
  assert.ok(isCausalQuestion(Q));
  assert.ok(isCausalQuestion('Quyết định này nhằm mục đích gì?'));
  assert.ok(!isCausalQuestion('Đơn vị nào chịu trách nhiệm thi hành?'));
});

test('dòng Căn cứ, Theo đề nghị không phải lý do', () => {
  assert.deepStrictEqual(causeSentences([BASIS]), []);
  assert.strictEqual(causeSentences([BASIS, WHY]).length, 1);
  assert.ok(causeSupported('Nhằm giảm giấy tờ cho trung tâm.', [WHY], Q));
  assert.ok(!causeSupported('Do Nghị định 385 quy định kiểm soát thủ tục nên phải bãi bỏ.', [WHY], Q));
});

test('verifyAnswer bỏ dòng lý do suy diễn, giữ dòng bám câu nêu lý do', () => {
  const nguon = [{ sent_no: 1, text: BASIS, path: '' }, { sent_no: 2, text: WHY, path: '' }];
  const suyDien = verifyAnswer('Việc bãi bỏ thực hiện theo Nghị định số 385/2026/NĐ-CP về kiểm soát thủ tục hành chính. [S1]', nguon, Q);
  assert.strictEqual(suyDien.lines.length, 0);
  assert.strictEqual(suyDien.dropped[0].why, 'ly-do-suy-dien');
  assert.strictEqual(verifyAnswer('Nhằm giảm giấy tờ cho trung tâm giáo dục quốc phòng. [S2]', nguon, Q).lines.length, 1);
});

const pool = (content) => ({ request: () => ({ input() { return this; }, query: async (q) => ({ recordset: /DOCUMENT_PAGE/.test(q)
  ? [{ page_no: 1, content }] : [{ file_id: 'DOC-1', document_code: '1/QĐ-BQP', title: 'Bãi bỏ thủ tục', security_level_id: 1 }] }) }) });
const hoi = (content, ask) => answerWholeDoc({ pool: pool(content), sql: { Int: 1, VarChar: () => 1, NVarChar: () => 1 }, query: Q, history: [], clearance: 2, fileId: 'DOC-1', salutation: 'Báo cáo đồng chí.', ask });

test('đọc cả văn bản: không có lý do thì không hỏi model; model suy diễn thì bị chặn', async () => {
  let goi = 0;
  const r = await hoi(BASIS, async () => { goi += 1; return 'bịa'; });
  assert.strictEqual(goi, 0);
  assert.match(r.answer, /văn bản không nêu lý do/);
  for (const noi of ['Do Nghị định 385 quy định kiểm soát thủ tục hành chính mới.', NO_REASON]) {
    assert.match((await hoi(`${BASIS}\n${WHY}`, async () => noi)).answer, /văn bản không nêu lý do/);
  }
  assert.match((await hoi(`${BASIS}\n${WHY}`, async () => 'Nhằm giảm giấy tờ cho trung tâm.')).answer, /Nhằm giảm giấy tờ/);
});
