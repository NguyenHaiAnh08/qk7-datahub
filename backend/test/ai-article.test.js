// Kiểm thử đường trả lời thẳng từ CSDL (không cần SQL Server, không cần Ollama). Chạy: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/ai-article');
const { FACTS } = require('../src/ai-facts');
const S = require('../src/ai-semantic');

const sql = { Int: 0, VarChar: () => 0 };
const page = (page_no, content) => ({ page_no, content });
const body = [
  page(1, 'Ký bởi: BỘ QUỐC PHÒNG\nNgày ký: 28-11-2026 14:14:18 +07:00\nBỘ QUỐC PHÒNG CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc\nsố: 12/QĐ-BQP Hà Nội, ngày 28 tháng 11 năm 2026\nQUYẾT ĐỊNH\nVề việc mật\n' +
    'Căn cứ Nghị định số 01/2022/NĐ-CP;\nCăn cứ Quyết định số 10/2025/QĐ-TTg;\nTheo đề nghị của Tổng Tham mưu trưởng.\nQUYẾT ĐỊNH:\n' +
    'Điều 1. Công bố danh mục kèm theo.\nĐiều 2. Có hiệu lực kể từ ngày ký.\nBãi bỏ 03 thủ tục.\n' +
    'Điều 3. Quy định chung.\n1. Khoản một nội dung BÍ MẬT.\n2. Khoản hai nội dung.\ntiếp dòng của khoản hai.\n3. Khoản ba.\n' +
    'Điều 4. Hiệu lực./. rác\nKT. BỘ TRƯỞNG\nNơi nhận:\n- Các Bộ;\n- UBND các tỉnh;\n'),
  page(2, 'PHỤ LỤC\nDANH MỤC THỦ TỤC BỊ BÃI BỎ\n(Kèm theo Quyết định số 12/QĐ-BQP)\n| TT | Mã | Tên |\n|---|---|---|\n| 1 | A1 | Thành lập trung tâm |\n| 2 | A2 | Giải thể trung tâm |\nĐiều 3. Điều của phụ lục.'),
];
// Văn bản quy phạm: có chương, tên Điều chuẩn, chữ OCR nhiễu
const regulation = [
  page(1, 'THÔNG TƯ\nChương I\nQUY ĐỊNH CHUNG\nĐiều 1. Pham vi điều chỉnh\nThông tư này quy định việc A.\nĐiều 2. Đối tuọng áp dụng\n1. Cơ quan, đơn vị X.\nĐiều 3. G iải thích từ ngữ\nTrong Thông tư này: 1. Xe quân sự là xe Y.\nChương II\nNHIỆM VỤ\nĐiều 4. Bộ Tổng Tham mưu\nChỉ đạo việc Z.'),
  page(2, 'Chương III ĐIỀU KHOẢN THI HÀNH\nĐiều 5. Hiê•u lu•c thi hành\nThông tư này có hiệu lực từ ngày 01/01/2027. Thay thế Thông tư số 1/2018/TT-BQP.\nĐiều 6. Trách nhiệm thi hành\nTổng Tham mưu trưởng chịu trách nhiệm thi hành.'),
];
const doc = (level) => ({ file_id: 'F', document_code: '12/QĐ-BQP', original_name: 'QD12.pdf', title: 'Về việc mật BỘ TRƯỞNG BỘ QUỐC PHÒNG', security_level_id: level, signer: 'Thượng tướng A', issued: '28/11/2026' });
const poolOf = (level, clearance, pages = body) => ({
  request() {
    const q = { input: () => q, async query(text) { return { recordset: /FROM DOCUMENT_PAGE/.test(text) ? pages : (level <= clearance ? [doc(level)] : []) }; } };
    return q;
  },
});
const ask = (query, { level = 1, clearance = 5, open = false, history, pages } = {}) => {
  const parsed = A.parseDocQuestion(query);
  if (parsed && !parsed.ref && history) parsed.ref = A.refFromHistory(history);
  return A.answerDocQuestion({ pool: poolOf(level, clearance, pages), sql, parsed, clearance, salutation: 'S.', isUnlocked: () => open });
};
const kindOf = (kind, pages, soft = false) => A.answerDocQuestion({
  pool: poolOf(1, 5, pages), sql, parsed: { kind, ref: { number: '12', mark: 'qd' }, soft }, clearance: 5, salutation: 'S.', isUnlocked: () => false,
});

test('parseDocQuestion: nhận Điều, khoản, nhiều Điều, cả văn bản, thông tin đăng ký', () => {
  assert.deepEqual(A.parseDocQuestion('Điều 2 của 6984/QĐ-BQP'), { kind: 'article', article: 2, clause: null, ref: { code: '6984/qđ-bqp' } });
  assert.equal(A.parseDocQuestion('khoản 2 Điều 3 quyết định 12').clause, 2);
  assert.deepEqual(A.parseDocQuestion('điều 1 2 3 của QD6984BQP').articles, [1, 2, 3]);
  assert.deepEqual(A.parseDocQuestion('điều 2 đến 4 quyết định 12').articles, [2, 3, 4]);
  assert.equal(A.parseDocQuestion('quyết định 12 gồm mấy điều').kind, 'all');
  assert.equal(A.parseDocQuestion('ai ký quyết định 12').kind, 'signer');
  assert.equal(A.parseDocQuestion('ngày ban hành quyết định 12').kind, 'date');
});

test('parseDocQuestion: câu lạ hoặc cần suy luận thì không nhận (để AI/ngữ nghĩa)', () => {
  assert.equal(A.parseDocQuestion('hãy so sánh điều 2 và điều 3 quyết định 12'), null);
  assert.equal(A.parseDocQuestion('thời tiết hôm nay thế nào'), null);
  assert.equal(A.parseDocQuestion('khoản 2 điều 3 và điều 4 quyết định 12'), null); // khoản chỉ hỏi cho một Điều
});

test('parseDocQuestion: xin quá nhiều Điều thì đánh dấu đã cắt', () => {
  const parsed = A.parseDocQuestion('điều 1 đến 50 quyết định 12');
  assert.equal(parsed.articles.length, 20);
  assert.equal(parsed.cut, true);
  assert.equal(A.parseDocQuestion('điều 1 đến 3 quyết định 12').cut, false);
});

test('refFromHistory: lấy từ câu người dùng hoặc dòng "Trong …:" của câu trả lời, bỏ qua số hiệu dẫn trong nội dung', () => {
  const user = [{ role: 'user', content: 'Điều 1 của 6984/QĐ-BQP' }, { role: 'assistant', content: 'Điều 2 dẫn Quyết định số 2153/QĐ-BQP ...' }];
  assert.deepEqual(A.refFromHistory(user), { code: '6984/qđ-bqp' });
  const answered = [{ role: 'user', content: 'còn điều 2' }, { role: 'assistant', content: 'S.\nTrong 6984/QĐ-BQP:\nĐiều 2. Bãi bỏ theo 2153/QĐ-BQP' }];
  assert.deepEqual(A.refFromHistory(answered), { code: '6984/qđ-bqp' });
  assert.equal(A.refFromHistory([{ role: 'assistant', content: 'Xin chào, tôi giúp được gì' }]), null);
  assert.equal(A.refFromHistory(undefined), null);
});

test('extractArticle: khoản, hết Điều ở "./.", Điều lặp ở phụ lục', () => {
  assert.match(A.extractArticle(body, 3, 2).text, /^Khoản 2 Điều 3: Khoản hai nội dung\.\ntiếp dòng/);
  assert.equal(A.extractArticle(body, 4).text, 'Điều 4. Hiệu lực./.');
  assert.deepEqual(A.extractArticle(body, 3).others, [2]);
  assert.equal(A.extractArticle(body, 9), null);
});

test('extractArticle: không lấy nhầm dòng mục lục', () => {
  const withToc = [page(1, 'MỤC LỤC\nĐiều 1. Phạm vi\nĐiều 2. Đối tượng\nĐiều 3. Hiệu lực'),
    page(2, 'Điều 1. Phạm vi\nQuy định việc A.\nĐiều 2. Đối tượng\nÁp dụng với cơ quan X.\nĐiều 3. Hiệu lực\nTừ ngày ký, thay thế văn bản cũ.')];
  const a = A.extractArticle(withToc, 2);
  assert.equal(a.page, 2);
  assert.match(a.text, /Áp dụng với cơ quan X/);
  assert.deepEqual(A.mainArticles(withToc), [1, 2, 3]);
});

test('answerDocQuestion: Điều, nhiều Điều và cả văn bản có dòng "Trong <số hiệu>:"', async () => {
  const one = await ask('Điều 2 quyết định 12');
  assert.match(one.answer, /Trong 12\/QĐ-BQP:\nĐiều 2\. Có hiệu lực/);
  assert.equal(one.found, true);
  const many = await ask('điều 1 đến 3 quyết định 12');
  assert.match(many.answer, /Điều 1[\s\S]*Điều 2[\s\S]*Điều 3/);
  assert.match((await ask('quyết định 12 gồm mấy điều')).answer, /Gồm 4 Điều/);
  assert.match((await ask('điều 1 đến 50 quyết định 12')).answer, /Chỉ lấy 20 Điều/);
});

test('phân quyền: văn bản cấp 3 chưa vân tay không lộ nội dung; vượt cấp quyền trả như không có', async () => {
  const locked = await ask('Điều 3 quyết định 12', { level: 3 });
  assert.match(locked.answer, /xác thực vân tay/);
  assert.doesNotMatch(locked.answer, /BÍ MẬT|Khoản một/);
  assert.equal(locked.requires_biometric, true);
  assert.equal(locked.citations[0].title, 'Văn bản bảo mật');
  const opened = await ask('khoản 1 Điều 3 quyết định 12', { level: 3, open: true });
  assert.match(opened.answer, /BÍ MẬT/);
  const above = await ask('Điều 3 quyết định 12', { level: 4, clearance: 2, open: true });
  assert.match(above.answer, /Không đủ dữ liệu: không tìm thấy văn bản/);
  assert.doesNotMatch(above.answer, /vượt|mở khoá|cấp quyền/i); // cao hơn cấp tài khoản: giống hệt "không có", không nói vượt quyền
  assert.equal(above.citations.length, 0);
  assert.doesNotMatch(above.answer, /BÍ MẬT|Quy định chung/);
  const lockedSummary = await A.answerDocQuestion({ pool: poolOf(3, 5), sql, parsed: { kind: 'summary', ref: { number: '12', mark: 'qd' } }, clearance: 5, salutation: 'S.', isUnlocked: () => false });
  assert.doesNotMatch(lockedSummary.answer, /BÍ MẬT|Khoản một/);
});

test('phân quyền: câu hỏi theo tên Điều và chương cũng bị khoá với văn bản cấp 3 chưa vân tay', async () => {
  const locked = await A.answerDocQuestion({ pool: poolOf(3, 5, regulation), sql, parsed: { kind: 'hieuluc', ref: { number: '12', mark: 'qd' } }, clearance: 5, salutation: 'S.', isUnlocked: () => false });
  assert.match(locked.answer, /xác thực vân tay/);
  assert.doesNotMatch(locked.answer, /01\/01\/2027/);
});

test('tóm tắt theo bố cục: trích yếu, căn cứ, câu đầu mỗi Điều, bảng, nơi nhận', async () => {
  const r = await kindOf('summary', body);
  assert.match(r.answer, /Gồm 4 Điều:/);
  assert.match(r.answer, /Căn cứ \(2\)/);
  assert.match(r.answer, /Đề nghị: Theo đề nghị của Tổng Tham mưu trưởng/);
  assert.match(r.answer, /Bảng kèm theo: 2 dòng/);
  assert.match(r.answer, /Nơi nhận: Các Bộ; UBND các tỉnh/);
});

test('thông tin bố cục (ai-facts)', () => {
  const d = doc(1);
  assert.match(FACTS.code(d, body).text, /Số hiệu: 12\/QĐ-BQP[\s\S]*QĐ là Quyết định/);
  assert.match(FACTS.kind(d).text, /Quyết định/);
  assert.match(FACTS.agency(d, body).text, /BỘ QUỐC PHÒNG/);
  assert.match(FACTS.place(d, body).text, /Hà Nội/);
  assert.match(FACTS.signtime(d, body).text, /14:14:18 \+07:00.*\+07:00/);
  assert.match(FACTS.quochieu(d, body).text, /Độc lập - Tự do - Hạnh phúc/);
  assert.match(FACTS.pagecount(d, body).text, /2 trang/);
  assert.match(FACTS.cancu(d, body).text, /Có 2 căn cứ[\s\S]*Đề nghị: Theo đề nghị của Tổng Tham mưu trưởng/);
  assert.match(FACTS.table(d, body).text, /3 cột[\s\S]*2 dòng dữ liệu/);
  assert.match(FACTS.phuluc(d, body).text, /trang 2[\s\S]*DANH MỤC THỦ TỤC BỊ BÃI BỎ/);
  assert.equal(FACTS.luu(d, body), null); // không có dòng Lưu thì không bịa
});

test('chương: liệt kê chương và tên (tên ở cùng dòng hoặc dòng sau); văn bản không chia chương thì nói rõ', () => {
  const r = FACTS.chuong(doc(1), regulation);
  assert.match(r.text, /Gồm 3 Chương/);
  assert.match(r.text, /Chương I: QUY ĐỊNH CHUNG/);
  assert.match(r.text, /Chương II: NHIỆM VỤ/);
  assert.match(r.text, /Chương III: ĐIỀU KHOẢN THI HÀNH/);
  assert.match(FACTS.chuong(doc(1), body).text, /không chia Chương/);
});

test('trả lời theo tên Điều (chịu lỗi OCR): phạm vi, đối tượng, giải thích từ ngữ, hiệu lực, thi hành', async () => {
  const pick = async (kind) => (await kindOf(kind, regulation)).answer;
  assert.match(await pick('phamvi'), /Điều 1\. Pham vi điều chỉnh[\s\S]*quy định việc A/);
  assert.match(await pick('doituong'), /Điều 2\. Đối tuọng áp dụng/);
  assert.match(await pick('giaithich'), /Điều 3\. G iải thích từ ngữ[\s\S]*Xe quân sự là xe Y/);
  assert.match(await pick('hieuluc'), /Điều 5\. Hiê•u lu•c thi hành[\s\S]*Thay thế Thông tư số 1\/2018/);
  assert.match(await pick('thihanh'), /Điều 6\. Trách nhiệm thi hành/);
  const lines = A.flatLines(regulation);
  assert.equal(A.findArticleByTitle(lines, 'kinhphi'), null);
});

test('theo tên Điều: văn bản không có Điều mang tên đó thì để nơi gọi tìm theo nghĩa (soft), không nói "không thấy"', async () => {
  const plain = [page(1, 'Điều 1. Công bố danh mục kèm theo.\nĐiều 2. Quy định chung.')];
  assert.equal(await kindOf('hieuluc', plain, true), null);
  assert.match((await kindOf('hieuluc', plain, false)).answer, /Không thấy Điều nào mang tên này/);
  // Quyết định ngắn có "Điều 2. … có hiệu lực kể từ ngày ký" thì chính Điều đó là câu trả lời
  assert.match((await kindOf('hieuluc', body, true)).answer, /Điều 2\. Có hiệu lực kể từ ngày ký/);
});

test('trả lời "chưa thấy" khi chữ đã đọc không có mục được hỏi', async () => {
  const r = await kindOf('luu', body);
  assert.match(r.answer, /Chưa thấy thông tin này/);
  assert.equal(r.found, false);
});

test('answerBySemantic: "giải thích từ ngữ" không bị coi là cần model; "giải thích" thật vẫn để AI', async () => {
  const semantic = { detectIntent: async () => 'giaithich', findPassages: async () => null };
  const common = { pool: poolOf(1, 5, regulation), sql, history: [{ role: 'user', content: 'quyết định 12' }], clearance: 5, fileId: null, salutation: 'S.', isUnlocked: () => false, semantic };
  const direct = await A.answerBySemantic({ ...common, query: 'giải thích từ ngữ trong văn bản' });
  assert.match(direct.answer, /Điều 3\. G iải thích từ ngữ/);
  assert.equal(await A.answerBySemantic({ ...common, query: 'hãy giải thích vì sao có quy định này' }), null);
});

test('ngữ nghĩa: chia đoạn bỏ phần quốc hiệu, tách "Theo đề nghị", gắn tên Điều, bảng chỉ giữ dòng khớp', () => {
  const passages = S.splitPassages(body);
  assert.ok(passages.some((p) => p.label === 'Đề nghị ban hành văn bản'));
  assert.ok(passages.some((p) => p.label === 'Điều khoản' && /^Điều 2/.test(p.text) && /^Điều 2/.test(p.title)));
  assert.ok(!passages.some((p) => /CỘNG HÒA XÃ HỘI/.test(p.text)));
  const table = '| TT | Mã | Tên |\n|---|---|---|\n| 1 | A1 | Thành lập trung tâm |\n| 2 | A2 | Giải thể trung tâm |';
  const shown = S.tableRowsFor(table, 'thủ tục giải thể trung tâm');
  assert.match(shown, /Giải thể/);
  assert.doesNotMatch(shown, /Thành lập/);
});
