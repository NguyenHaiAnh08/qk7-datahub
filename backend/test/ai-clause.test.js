'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { splitSentences } = require('../src/clause-tree');
const { verifyAnswer, rankSentences, answerByClauses, answerMoneyMissing } = require('../src/ai-clause');
const { parseDocQuestion } = require('../src/ai-article');

const SENT = [
  { sent_no: 1, page_no: 1, path: 'Chương 1 > Điều 1', text: 'Thông tư này quy định quản lý thiết bị phát tín hiệu của xe quân sự.' },
  { sent_no: 2, page_no: 2, path: 'Chương 2 > Điều 8 > khoản 1', text: 'Giấy phép sử dụng thiết bị có thời hạn 05 năm kể từ ngày cấp.' },
  { sent_no: 3, page_no: 3, path: 'Chương 4 > Điều 12', text: 'Cục Tài chính bảo đảm ngân sách quốc phòng thường xuyên cho Bộ Tổng Tham mưu.' },
];

test('tách câu: không cắt số 5.000, nối mảnh quá ngắn', () => {
  const r = splitSentences('Mức hỗ trợ là 5.000.000 đồng cho mỗi người. Áp dụng từ ngày 01 tháng 7 năm 2026; Hết hiệu lực khi có văn bản mới thay thế.');
  assert.equal(r.length, 3);
  assert.ok(r[0].includes('5.000.000'));
  // tiêu đề Điều là một câu riêng; số "Điều 3." đứng một mình thì dính vào chữ sau
  assert.deepEqual(splitSentences('Điều 3. Hiệu lực. Có hiệu lực kể từ ngày ký ban hành văn bản này.'), ['Điều 3. Hiệu lực.', 'Có hiệu lực kể từ ngày ký ban hành văn bản này.']);
  // mỗi dòng là một khối; danh sách viện dẫn sau dấu ; không bị cắt, mục a) b) tách riêng
  assert.equal(splitSentences('Điều 18. Trách nhiệm thi hành\nBộ trưởng chịu trách nhiệm thi hành.').length, 2);
  assert.equal(splitSentences('a) Thay cụm từ A tại khoản 2 Điều 8; khoản 1 Điều 10; khoản 1 Điều 19;\nb) Bãi bỏ điểm c.').length, 2);
});

test('hỏi điểm, khoản, Điều', () => {
  const p = parseDocQuestion('điểm a khoản 2 Điều 5 của thông tư 216/2026/TT-BQP');
  assert.equal(p.kind, 'article'); assert.equal(p.article, 5); assert.equal(p.clause, 2); assert.equal(p.point, 'a');
  assert.equal(parseDocQuestion('khoản 2 Điều 5 thông tư 216/2026/TT-BQP').point, undefined);
});

test('kiểm câu trả lời: mã lạ, số lạ, lạc nghĩa, thiếu mã đều bị bỏ', () => {
  const q = 'giấy phép có thời hạn bao lâu';
  const r = verifyAnswer([
    'Giấy phép có thời hạn 05 năm kể từ ngày cấp [S2]',      // đúng
    'Giấy phép có thời hạn 10 năm [S2]',                      // số bịa
    'Giấy phép có thời hạn 05 năm [S9]',                      // mã không được đưa cho model
    'Giấy phép có thời hạn 05 năm',                           // thiếu mã
    'Cục Tài chính bảo đảm ngân sách quốc phòng cho Bộ Tổng Tham mưu [S2]', // trích sai nguồn: a hỏi b
    '[S2]',                                                   // chỉ có mã, không có nội dung
    'Thông tin về giấy phép có thời hạn được ghi [S2]',        // chỉ lặp lại câu hỏi, không có ý mới
  ].join('\n'), SENT, q);
  assert.equal(r.lines.length, 1);
  assert.deepEqual(r.dropped.map((x) => x.why).sort(), ['khong-ma', 'lech-nghia', 'ma-la', 'rong', 'rong-y', 'so-la']);
});

test('xếp hạng đưa câu về thời hạn giấy phép lên đầu', () => {
  const r = rankSentences(SENT, 'giấy phép có thời hạn bao lâu');
  assert.equal(r[0].sent_no, 2);
});

function fakePool(rows) {
  return { request: () => { const q = { input: () => q, query: async (text) => {
    if (/FROM DOCUMENT_SENTENCE/.test(text)) return { recordset: SENT };
    if (/FROM DOCUMENT d/.test(text)) return { recordset: rows };
    return { recordset: [] };
  } }; return q; } };
}
const sql = { Int: 1, VarChar: () => 1, NVarChar: () => 1 };
const base = { sql, query: 'giấy phép có thời hạn bao lâu', history: [], clearance: 2, fileId: 'F1', salutation: 'Báo cáo.', isUnlocked: () => false, llm: {}, embed: null };

test('trả lời có mã được kiểm; trang và đường dẫn do mã gắn', async () => {
  const pool = fakePool([{ file_id: 'F1', document_code: '1/TT', title: 'T', security_level_id: 1 }]);
  const r = await answerByClauses({ ...base, pool, ask: async () => 'Giấy phép có thời hạn 05 năm kể từ ngày cấp [S2]' });
  assert.equal(r.how, 'model');
  assert.match(r.answer, /\[p\.2 · Chương 2 > Điều 8 > khoản 1\]/);
  assert.doesNotMatch(r.answer, /\[S2\]/);
});

test('model trả lời bịa thì lùi về nguyên văn các câu liên quan', async () => {
  const pool = fakePool([{ file_id: 'F1', document_code: '1/TT', title: 'T', security_level_id: 1 }]);
  const r = await answerByClauses({ ...base, pool, ask: async () => 'Giấy phép có thời hạn 10 năm [S2]' });
  assert.equal(r.how, 'nguyen-van');
  assert.match(r.answer, /05 năm/);
  assert.doesNotMatch(r.answer, /10 năm/);
});

test('văn bản cấp 3 chưa xác thực: không đi đường này', async () => {
  const pool = fakePool([{ file_id: 'F1', document_code: '1/TT', title: 'T', security_level_id: 3 }]);
  const r = await answerByClauses({ ...base, pool, clearance: 3, ask: async () => { throw new Error('không được gọi model'); } });
  assert.equal(r, null);
});

test('model nói không có thì để đường khác xử lý', async () => {
  const pool = fakePool([{ file_id: 'F1', document_code: '1/TT', title: 'T', security_level_id: 1 }]);
  assert.equal(await answerByClauses({ ...base, pool, ask: async () => 'Tài liệu không có thông tin này' }), null);
});

test('dòng nhận xét về nguồn và câu dẫn bỏ lửng không được coi là câu trả lời', () => {
  const src = [{ sent_no: 2, page_no: 2, path: 'Điều 8', title: '', text: 'Nhóm 2 gồm các học viện:' }];
  const r = verifyAnswer('Nhóm 2 gồm các học viện: [S2]\nKhông có câu nào chỉ rõ thời điểm cụ thể [S2]', src, 'Nhóm 2 gồm học viện nào');
  assert.equal(r.lines.length, 0);
  assert.deepEqual(r.dropped.map((x) => x.why).sort(), ['ban-ve-nguon', 'dan-cut']);
});

test('câu hỏi "cơ quan nào": chủ thể phải đứng sát động từ ở câu nguồn, không lấy cơ quan chỉ được nhắc tới', () => {
  const src = [
    { sent_no: 10, page_no: 5, path: 'Điều 8 > khoản 2 > điểm a', title: 'Cấp mới giấy phép', text: 'Hồ sơ gửi về Bộ Tổng Tham mưu qua Cục Quân huấn bằng mạng truyền số liệu quân sự hoặc quân bưu trong thời hạn 03 ngày làm việc kể từ ngày nhận đủ hồ sơ, báo cáo Tổng Tham mưu trưởng quyết định cấp mới giấy phép.' },
    { sent_no: 11, page_no: 6, path: 'Điều 10 > khoản 2', title: 'Bộ Tổng Tham mưu', text: 'Quyết định cấp, thu hồi giấy phép sử dụng thiết bị cho các cơ quan, đơn vị trong toàn quân.' },
  ];
  const q = 'Cơ quan nào cấp mới giấy phép sử dụng thiết bị?';
  assert.equal(verifyAnswer('Bộ Tổng Tham mưu cấp mới giấy phép [S10]', src, q).lines.length, 0);
  assert.equal(verifyAnswer('Bộ Tổng Tham mưu quyết định cấp giấy phép [S11]', src, q).lines.length, 1);
});

function moneyPool(pagesText) {
  return { request: () => { const q = { input: () => q, query: async (text) => {
    if (/FROM DOCUMENT d/.test(text)) return { recordset: [{ file_id: 'F1', document_code: '216/TT', title: 'T', security_level_id: 1 }] };
    if (/FROM DOCUMENT_PAGE/.test(text)) return { recordset: [{ page_no: 1, content: pagesText }] };
    if (/FROM DOCUMENT_CLAUSE/.test(text)) return { recordset: [{ label: 'Điều 15', page_no: 8, head: 'Điều 15. Khen thưởng và xử lý vi phạm' }] };
    return { recordset: [] };
  } }; return q; } };
}

test('hỏi mức phạt tiền mà văn bản không có số tiền: nói rõ không nêu', async () => {
  const base2 = { sql, history: [], clearance: 2, fileId: 'F1', salutation: 'Báo cáo.', isUnlocked: () => false };
  const r = await answerMoneyMissing({ ...base2, pool: moneyPool('Điều 15. Xử lý vi phạm theo quy định.'), query: 'Mức phạt tiền khi vi phạm là bao nhiêu?' });
  assert.match(r.answer, /không nêu mức tiền/);
  assert.match(r.answer, /Điều 15/);
  // "Điều" viết tắt Đ và "02 đồng chí" không phải số tiền
  assert.match((await answerMoneyMissing({ ...base2, pool: moneyPool('Xem Mục 6 Điều 4. Có 02 đồng chí lãnh đạo.'), query: 'Mức phạt là bao nhiêu?' })).answer, /không nêu mức tiền/);
  // văn bản có số tiền thì không chặn
  assert.equal(await answerMoneyMissing({ ...base2, pool: moneyPool('Phạt tiền từ 5.000.000 đồng đến 10.000.000 đồng.'), query: 'Mức phạt tiền là bao nhiêu?' }), null);
  // không phải câu hỏi số tiền
  assert.equal(await answerMoneyMissing({ ...base2, pool: moneyPool('abc'), query: 'Điều 15 nói gì?' }), null);
});

// ---- Thuộc tính đặc thù mà cả văn bản không có, và độ phủ của nhánh nguyên văn ----
const { missingAttribute, coverage } = require('../src/ai-clause');
const DOC = [
  { sent_no: 1, path: 'Điều 9 > khoản 2', title: 'Giấy phép', text: 'Thời hạn của giấy phép không quá 05 năm, kể từ ngày cấp.' },
  { sent_no: 2, path: 'Điều 10', title: 'Hồ sơ', text: 'Hồ sơ gửi về Cục Quân huấn trong thời hạn 03 ngày làm việc.' },
];

test('thuộc tính đặc thù: hỏi "bảo hành" mà văn bản không có chữ đó thì báo không nêu', () => {
  assert.equal(missingAttribute('Thời gian bảo hành của thiết bị là bao lâu?', DOC), 'bảo hành');
  assert.equal(missingAttribute('Người được xác minh có được thuê luật sư không?', DOC), 'luật sư / người bào chữa');
});

test('thuộc tính đặc thù: văn bản có chữ đó thì không chặn; câu hỏi không nhắc thì không chặn', () => {
  const co = [...DOC, { sent_no: 3, path: 'Điều 11', title: '', text: 'Thiết bị được bảo hành 12 tháng.' }];
  assert.equal(missingAttribute('Thời gian bảo hành là bao lâu?', co), null);
  assert.equal(missingAttribute('Thời hạn của giấy phép là bao lâu?', DOC), null);
  assert.equal(missingAttribute('Giấy phép thu hồi khi nào?', DOC), null); // từ đồng nghĩa (nộp lại/thu hồi) không nằm trong danh sách
});

test('độ phủ: chữ hiếm của câu hỏi không có trong câu chọn thì độ phủ thấp', () => {
  assert.ok(coverage('Thời hạn của giấy phép là bao lâu?', [DOC[0]], DOC) > 0.5);
  assert.ok(coverage('Hồ sơ bồi thường tai nạn xe quân sự', [DOC[0]], DOC) < 0.4);
  assert.equal(coverage('', [DOC[0]], DOC), 0);
});

// ---- Câu đứng liền sau câu dẫn kết thúc bằng dấu hai chấm ----
const { followersOf, expandLeads } = require('../src/ai-clause');
const LIST = [
  { sent_no: 10, path: '3. > -', text: '- Nhóm 2 gồm các học viện:', score: 4 },
  { sent_no: 11, path: '3. > -', text: 'Kỹ thuật quân sự, Quân y, Khoa học quân sự.', score: 0 },
  { sent_no: 12, path: '3. > -', text: 'Thí sinh đủ điều kiện sơ tuyển ở nhóm nào thì được đăng ký.', score: 0 },
  { sent_no: 13, path: '3. > -', text: '- Nhóm 3 gồm các học viện:', score: 0 },
  { sent_no: 14, path: '4.', text: '4. Hình thức đăng ký', score: 0 },
];

test('câu liền sau câu dẫn ":" cùng mục được lấy kèm, dừng ở gạch đầu dòng/mục mới', () => {
  const f = followersOf(LIST[0], LIST);
  assert.deepEqual(f.map((s) => s.sent_no), [11, 12]); // dừng trước "- Nhóm 3 …" (gạch đầu dòng và cũng là câu dẫn)
});

test('câu liền sau: không vượt qua mục khác, không lấy quá 4 câu', () => {
  const nhieu = [{ sent_no: 1, path: 'a', text: 'Gồm các ý:' }, ...Array.from({ length: 9 }, (_, i) => ({ sent_no: i + 2, path: 'a', text: `Ý số ${i + 2} nội dung dài.` }))];
  assert.equal(followersOf(nhieu[0], nhieu).length, 4);
  assert.deepEqual(followersOf({ sent_no: 14, path: '4.' }, LIST), []);
});

test('mở rộng câu dẫn: thêm câu liền sau vào danh sách, không trùng', () => {
  const out = expandLeads([LIST[0], LIST[1]], LIST);
  const ids = out.map((s) => s.sent_no);
  assert.deepEqual(ids.sort((a, b) => a - b), [10, 11, 12]);
});

test('tham chiếu chéo: lấy đúng khoản được dẫn, bỏ Điều của văn bản khác', () => {
  const { crossRefs, capSources } = require('../src/ai-clause');
  const s = [
    { sent_no: 1, path: 'Điều 2', text: 'Doanh nghiệp quy định tại khoản 1 Điều 5 của Nghị định này nộp hồ sơ.' },
    { sent_no: 2, path: 'Điều 5 > khoản 1', text: 'Doanh nghiệp được thành lập hợp pháp.' },
    { sent_no: 3, path: 'Điều 5 > khoản 2', text: 'Có phương án kinh doanh.' },
    { sent_no: 4, path: 'Điều 9', text: 'Xác minh theo quy định tại Điều 5 Luật Phòng, chống tham nhũng.' },
  ];
  assert.deepEqual(crossRefs([s[0]], s).map((x) => x.sent_no), [2]);
  assert.deepEqual(crossRefs([s[3]], s), []);
  assert.equal(capSources(s, 150).length, 1);
});

test('mã thủ tục: nhận đúng dạng 1.013646, không nhận số thập phân khác; chỉ nhận khi đúng một văn bản chứa mã', async () => {
  const { PROC_CODE_RE, fileOfProcCode } = require('../src/ai-clause');
  assert.deepEqual('Phân biệt 1.013646 và 1.013647 ở đâu?'.match(PROC_CODE_RE), ['1.013646', '1.013647']);
  assert.equal('Giá 12.345678 đồng, số 1.0136469 và 1.01364'.match(PROC_CODE_RE), null);
  const seen = [];
  const fakePool = (rows) => ({ request: () => { const r = { input: (n, t, v) => { seen.push([n, v]); return r; }, query: async () => ({ recordset: rows }) }; return r; } });
  const sql = { Int: 'int', NVarChar: () => 'nv' };
  assert.equal(await fileOfProcCode(fakePool([{ file_id: 'DOC-A' }]), sql, ['1.013646'], 2), 'DOC-A');
  assert.equal(await fileOfProcCode(fakePool([{ file_id: 'DOC-A' }, { file_id: 'DOC-B' }]), sql, ['1.013646'], 2), null); // mơ hồ thì không đoán
  assert.equal(await fileOfProcCode(fakePool([]), sql, ['1.013646'], 2), null);
  assert.equal(await fileOfProcCode(fakePool([{ file_id: 'DOC-A' }]), sql, [], 2), null);
  assert.ok(seen.some(([n, v]) => n === 'c0' && v === '%1.013646%'));
});

test('thời hạn nhiều bước: nhận số bằng tổng cùng đơn vị, loại số cộng sai', () => {
  const steps = [
    { sent_no: 42, page_no: 2, path: 'Điều 3', text: 'Trong thời hạn 01 ngày làm việc kể từ ngày nhận được hồ sơ, cơ quan có thẩm quyền gửi thông báo.' },
    { sent_no: 44, page_no: 2, path: 'Điều 3', text: 'Trong thời hạn 11 ngày làm việc, cơ quan có thẩm quyền đánh giá hồ sơ.' },
    { sent_no: 46, page_no: 3, path: 'Điều 3', text: 'Trong thời hạn 04 ngày làm việc, người có thẩm quyền phê duyệt hồ sơ.' },
  ];
  const q = 'phê duyệt hồ sơ chậm nhất bao nhiêu ngày làm việc';
  const ok = verifyAnswer('Chậm nhất là 16 ngày làm việc để phê duyệt hồ sơ [S42] [S44] [S46]', steps, q);
  assert.equal(ok.lines.length, 1);
  assert.deepEqual(ok.lines[0].sums, [{ n: 16, unit: 'ngày làm việc', parts: ['01', '11', '04'] }]);
  for (const bad of [
    'Chậm nhất là 17 ngày làm việc để phê duyệt hồ sơ [S42] [S44] [S46]', // cộng sai
    'Chậm nhất là 16 tháng để phê duyệt hồ sơ [S42] [S44] [S46]',         // sai đơn vị
    'Chậm nhất là 16 ngày làm việc để phê duyệt hồ sơ [S44] [S46]',       // thiếu câu nguồn của một bước
  ]) assert.equal(verifyAnswer(bad, steps, q).lines.length, 0, bad);
});

test('số đánh thứ tự ý (1) (2) không bị coi là số bịa; số lẻ trong ngoặc vẫn bị kiểm', () => {
  const s = [{ sent_no: 1, page_no: 1, path: 'Điều 3', text: 'Cơ quan gửi thông báo trong 05 ngày. Hội đồng đánh giá hồ sơ trong 07 ngày.' }];
  const q = 'thời hạn xử lý hồ sơ';
  assert.equal(verifyAnswer('Trình tự: (1) Trong 05 ngày cơ quan gửi thông báo; (2) Trong 07 ngày hội đồng đánh giá hồ sơ [S1]', s, q).lines.length, 1);
  assert.equal(verifyAnswer('Hội đồng đánh giá hồ sơ: (30) ngày cơ quan gửi thông báo [S1]', s, q).lines.length, 0);
  assert.equal(verifyAnswer('Cơ quan gửi thông báo một (1) ngày, hội đồng đánh giá hồ sơ hai (2) ngày [S1]', s, q).lines.length, 0);
});
