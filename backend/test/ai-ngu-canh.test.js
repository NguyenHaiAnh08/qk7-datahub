'use strict';
// Bộ luật mới: model phải thấy đủ văn bản ngắn; thấy một phần mà báo thiếu thì không chốt. Ollama ngoài mạng: không gửi cấp 3+.
const test = require('node:test');
const assert = require('node:assert/strict');
const { answerByClauses } = require('../src/ai-clause');
const { ollamaNgoai } = require('../src/ollama-ngoai');

const cau = (n, fill) => Array.from({ length: n }, (_, i) => ({ sent_no: i + 1, page_no: 1, path: 'Phụ lục > nội dung', text: `Tên hóa chất: chất số ${i + 1}; ${fill} Mã số CAS: ${1000 + i}-00-0` }));
const poolOf = (sentences, level = 1) => ({ request: () => { const q = { input: () => q, query: async (t) => ({
  recordset: /FROM DOCUMENT_SENTENCE/.test(t) ? sentences.map((s) => ({ ...s })) : (/FROM DOCUMENT d/.test(t) ? [{ file_id: 'F1', document_code: '1/QĐ', title: 'T', security_level_id: level }] : []) }) }; return q; } });
const hoi = (pool, ask, llm = {}) => answerByClauses({ pool, sql: { Int: 1, VarChar: () => 1, NVarChar: () => 1 }, query: 'mã số CAS của chất số 40 là gì', history: [], clearance: 5, fileId: 'F1', salutation: 'Báo cáo.', isUnlocked: () => true, llm, ask, embed: null });
const voiEnv = async (env, fn) => {
  const cu = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try { return await fn(); } finally {
    for (const [k, v] of Object.entries(cu)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
};

test('luật mới, văn bản vừa ngữ cảnh: model nhận mọi câu và "chưa đủ căn cứ" là câu trả lời thật', () => voiEnv({ AI_BO_LUAT: 'moi' }, async () => {
  let system = '';
  const r = await hoi(poolOf(cau(45, '')), async (o) => { system = o.system; return 'Chưa đủ căn cứ.'; }, { num_ctx: 8192 });
  for (let i = 1; i <= 45; i++) assert.ok(system.includes(`[S${i}] `), `thiếu câu S${i}`);
  assert.equal(system.split('(Phụ lục > nội dung)').length, 2); // nhãn nhóm chỉ ghi một lần
  assert.match(r.answer, /Chưa đủ căn cứ/);
}));

test('luật mới, văn bản dài: lấp đầy ngữ cảnh; model báo thiếu thì trả null cho đường khác', () => voiEnv({ AI_BO_LUAT: 'moi' }, async () => {
  let system = '';
  const dai = cau(200, 'ghi chú thêm '.repeat(20));
  assert.equal(await hoi(poolOf(dai), async (o) => { system = o.system; return 'Chưa đủ căn cứ.'; }), null);
  assert.ok(system.includes('[S40] '), 'câu được hỏi phải có trong nguồn');
  assert.ok(system.split('[S').length > 8, 'phải nhiều hơn mức chọn lọc 6 câu');
  assert.ok(system.length < (4096 - 900) * 2.8, `lời dặn và nguồn quá dài cho num_ctx 4096: ${system.length}`);
}));

test('Ollama ngoài mạng: nhận đúng địa chỉ trong và ngoài', () => voiEnv({ OLLAMA_NOI_BO: '' }, async () => {
  for (const u of ['http://127.0.0.1:11434', 'http://localhost:11434', 'http://192.168.1.5:11434', 'http://172.20.0.3', 'http://may-ai:11434', 'http://ai.local']) assert.equal(ollamaNgoai(u), false, u);
  for (const u of ['https://abc.trycloudflare.com', 'http://34.12.1.9:11434', 'http://172.32.0.1', 'hỏng']) assert.equal(ollamaNgoai(u), true, u);
}));

test('Ollama ngoài mạng: văn bản cấp 3 đã xác thực vân tay vẫn không được gửi sang model', () => voiEnv({ AI_BO_LUAT: 'moi', OLLAMA_NOI_BO: '', OLLAMA_BASE_URL: 'https://abc.trycloudflare.com' }, async () => {
  let goi = 0;
  assert.equal(await hoi(poolOf(cau(45, ''), 3), async () => { goi += 1; return 'x'; }), null);
  assert.equal(goi, 0);
}));

test('câu có cả "quyết định 6820" và tên chất CP52 thì tìm theo quyết định 6820', () => {
  const { findRef } = require('../src/ai-article');
  assert.deepStrictEqual(findRef(' theo quyết định 6820, mã cas của cp52 là gì? ').ref, { number: '6820', mark: 'qd' });
  assert.deepStrictEqual(findRef(' tóm tắt qd6984bqp ').ref, { name: 'qd6984bqp' });
});
