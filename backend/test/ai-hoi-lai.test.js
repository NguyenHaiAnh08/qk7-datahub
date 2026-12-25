const test = require('node:test');
const assert = require('node:assert');
const { answerByClauses, verifyAnswer, cauSatNhat, dongCungNghia } = require('../src/ai-clause');
const { buildReport } = require('../src/ai-chat-log');

const S = (sent_no, text) => ({ sent_no, page_no: 2, path: 'Chương 2 > Điều 8 > khoản 1', segment_no: 1, text });
const SENT = [S(1, 'Cơ quan quản lý lưu hồ sơ.'), S(2, 'Giấy phép có thời hạn 05 năm kể từ ngày cấp.'), S(3, 'Đơn vị báo cáo hằng quý.')];

test('cauSatNhat chỉ giữ câu trùng ít nhất hai chữ với lời hỏi', () => {
  assert.deepEqual(cauSatNhat('giấy phép có thời hạn bao lâu', SENT).map((s) => s.sent_no), [2]);
});

test('kiểm theo nghĩa: chỉ nhận dòng model xác nhận đúng; lỗi thì không nhận', async () => {
  const byId = new Map(SENT.map((s) => [s.sent_no, s]));
  const dropped = [{ text: 'Văn bằng dùng được trong nửa thập niên [S2]', why: 'lech-nghia' }, { text: 'Dòng khác [S1]', why: 'so-la' }];
  assert.equal((await dongCungNghia({ dropped, byId, ask: async () => '{"ket":"DUNG"}', llm: {} })).size, 1);
  assert.equal((await dongCungNghia({ dropped, byId, ask: async () => '{"ket":"SAI"}', llm: {} })).size, 0);
  assert.equal((await dongCungNghia({ dropped, byId, ask: async () => { throw new Error('hỏng'); }, llm: {} })).size, 0);
});

test('dòng được nhận theo nghĩa vẫn bị loại nếu có số không có trong nguồn', () => {
  const line = 'Văn bằng dùng được trong 10 thập niên [S2]';
  const r = verifyAnswer(line, SENT, 'giấy phép có thời hạn bao lâu', { cungNghia: new Set([line]) });
  assert.equal(r.lines.length, 0);
});

const pool = { request: () => { const q = { input: () => q, query: async (t) => ({
  recordset: /FROM DOCUMENT_SENTENCE/.test(t) ? SENT : /FROM DOCUMENT d/.test(t) ? [{ file_id: 'F1', document_code: '1/TT', title: 'T', security_level_id: 1 }] : [],
}) }; return q; } };
const base = { pool, sql: { Int: 1, VarChar: () => 1, NVarChar: () => 1 }, query: 'giấy phép có thời hạn bao lâu', history: [], clearance: 2, fileId: 'F1', salutation: 'Báo cáo.', isUnlocked: () => false, llm: {}, embed: null };

test('AI_RETRY: lần đầu không đạt thì hỏi lại trên ít câu hơn, kiểm như cũ', async () => {
  let n = 0;
  process.env.AI_RETRY = '1';
  try {
    const r = await answerByClauses({ ...base, ask: async () => (++n < 2 ? 'Giấy phép có thời hạn 10 năm [S2]' : 'Giấy phép có thời hạn 05 năm kể từ ngày cấp [S2]') });
    assert.equal(r.how, 'model');
    assert.match(r.answer, /05 năm/);
  } finally { delete process.env.AI_RETRY; }
});

test('báo sai không chép nội dung trả lời do trình duyệt gửi', () => {
  const e = buildReport({ req: { user: { user_id: 'U1' }, body: { query: 'câu hỏi', answer: 'NỘI DUNG MẬT', citations: [{ file_id: 'F1', page: 3, snippet: 'MẬT' }] } } });
  assert.doesNotMatch(JSON.stringify(e), /MẬT/);
  assert.deepEqual(e.trich_dan, [{ file_id: 'F1', trang: 3 }]);
});
