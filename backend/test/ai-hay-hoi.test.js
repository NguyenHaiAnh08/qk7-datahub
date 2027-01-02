// Các cách hỏi thường gặp về một văn bản: tên loại, ngày, người ký, tìm theo tên, ô thông tin chỉ có chữ giữ chỗ.
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/ai-article');
const H = require('../src/ai-chat-helpers');
const F = require('../src/ai-followup');
const { FACTS } = require('../src/ai-facts');
const { realValue } = require('../src/doc-code');

const sql = { Int: 0, VarChar: () => 0, NVarChar: () => 0 };
const kind = (q) => A.parseDocQuestion(q)?.kind;
/** Kho giả: DOCUMENT lọc theo cấp mật như câu SQL thật; tìm đúng cụm từ (LIKE) luôn không thấy. */
const poolOf = (docs, pages = []) => ({
  request() {
    const p = {};
    const q = { input(name, type, value) { p[name] = value; return q; },
      async query(text) {
        if (/FROM DOCUMENT_PAGE p WHERE p\.file_id = @fid/.test(text) || (/LIKE @q/.test(text) && p.q !== undefined)) return { recordset: [] };
        if (/FROM DOCUMENT_PAGE/.test(text)) return { recordset: pages };
        assert.match(text, /security_level_id <= @clr/);
        return { recordset: docs.filter((d) => d.security_level_id <= p.clr).map((d) => ({ ...d })) };
      } };
    return q;
  },
});
const DOCS = [
  { file_id: 'A', document_code: '10/QĐ-TTg', title: 'Ban hành Bộ tiêu chí đánh giá trách nhiệm giải trình, tài sản', security_level_id: 1, signer: 'KHÔNG ĐƯỢC', issued: '01/02/2026' },
  { file_id: 'B', document_code: '11/QĐ-TTg', title: 'Bộ tiêu chí đánh giá trách nhiệm giải trình nội bộ', security_level_id: 4, signer: 'Nguyễn Văn B', issued: '01/02/2026' },
];

test('realValue: chữ giữ chỗ là chưa có, tên thật giữ nguyên', () => {
  for (const v of [null, '', '  ', '...', 'KHÔNG ĐƯỢC', 'Không đọc được', 'chưa rõ', 'N/A', 'null', '-']) assert.equal(realValue(v), null, String(v));
  for (const v of ['Phạm Minh Chính', 'Không Văn Được', 'Chu Rõ', 'Quy định về việc không được mang vũ khí']) assert.equal(realValue(v), v);
});

test('văn bản hợp nhất, "kí", "ra hồi nào" đều nhận ra', () => {
  assert.equal(kind('ai ký văn bản hợp nhất 65'), 'signer');
  assert.equal(kind('thông tư 177 là về cái gì?'), 'about');
  assert.equal(kind('ai kí quyết định 12'), 'signer');
  assert.equal(kind('quyết định 12 ra hồi nào'), 'date');
  assert.equal(kind('nghị định 12 ban hành bao giờ'), 'date');
  assert.equal(A.parseDocQuestion('văn bản hợp nhất 65 nói về gì').ref.number, '65');
});

test('ô người ký chỉ có chữ giữ chỗ: nói là chưa ghi, không đọc ra như tên người', async () => {
  const r = await A.answerDocQuestion({ pool: poolOf([DOCS[0]]), sql, parsed: A.parseDocQuestion('ai ký quyết định 10'), clearance: 5, salutation: 'S.', isUnlocked: () => false });
  assert.match(r.answer, /chưa ghi người ký/);
  assert.doesNotMatch(r.answer, /KHÔNG ĐƯỢC/);
});

test('liệt kê theo người ký: bỏ qua chữ giữ chỗ', async () => {
  const query = 'liệt kê văn bản do không được ký';
  if (!F.parseSignerQuestion(query)) return;
  const r = await F.answerSignerList({ pool: poolOf(DOCS), sql, query, history: [], clearance: 5, salutation: 'S.', isUnlocked: () => false });
  assert.doesNotMatch(r?.answer || '', /10\/QĐ-TTg/);
});

test('tìm theo tên nhớ gần đúng: đúng văn bản, không vượt cấp mật', async () => {
  const term = 'bộ tiêu chí về đánh giá trách nhiệm giải trình';
  const low = await H.lookupDocs({ pool: poolOf(DOCS), sql, term, clearance: 2 });
  assert.deepEqual(low.items.map((d) => d.file_id), ['A']);
  const high = await H.lookupDocs({ pool: poolOf(DOCS), sql, term, clearance: 5 });
  assert.equal(high.items.length, 2);
  const text = H.formatLookup({ term, ...high, salutation: 'S.', isUnlocked: () => false });
  assert.match(text, /có tên khớp với/);
  assert.doesNotMatch(text, /11\/QĐ-TTg|nội bộ/); // cấp 4 chưa mở khoá: không nêu tên
  assert.match(text, /1 văn bản cấp 3 trở lên/);
});

test('tìm theo tên: ít từ hoặc khớp dưới 80% thì không đoán', async () => {
  for (const term of ['tiêu chí', 'tiêu chí đánh giá năng lực chuyển đổi số quốc gia']) {
    assert.equal((await H.lookupDocs({ pool: poolOf(DOCS), sql, term, clearance: 5 })).items.length, 0, term);
  }
});

test('chủ đề dài: tra theo tên nhưng không kết luận "không có"; câu có từ để hỏi thì không coi là tên', () => {
  const p = H.parseLookupQuestion('tìm văn bản về bộ tiêu chí đánh giá trách nhiệm giải trình của các bộ ngành và địa phương trong việc thực hiện nhiệm vụ');
  assert.equal(p?.strict, false);
  assert.equal(H.parseLookupQuestion('văn bản nào quy định về mức phạt bao nhiêu tiền khi vi phạm đối với người điều khiển xe')?.strict ?? false, false);
});

test('căn cứ xuống dòng giữa chừng được nối đủ', () => {
  const pages = [{ page_no: 1, content: 'QUYẾT ĐỊNH\nCăn cứ Luật Khoa học, công nghệ và đổi mới sáng tạo số\n93/2025/QH15;\nCăn cứ Nghị định số 01/2022/NĐ-CP;\nĐiều 1. Ban hành.' }];
  assert.match(JSON.stringify(FACTS.cancu({ document_code: '1/QĐ' }, pages)), /sáng tạo số 93\/2025\/QH15/);
});

test('Điều không tên: tìm đơn vị thi hành theo lời văn', async () => {
  const pages = [{ page_no: 1, content: 'QUYẾT ĐỊNH:\nĐiều 1. Ban hành kèm theo Quyết định này Kế hoạch A.\nĐiều 2. Quyết định này có hiệu lực kể từ ngày ký.\nĐiều 3. Thủ trưởng các cơ quan, đơn vị chịu trách nhiệm thi hành Quyết định này./.\nNơi nhận:\n- Như Điều 3;' }];
  const hoi = (k) => A.answerDocQuestion({ pool: poolOf([DOCS[0]], pages), sql, parsed: { kind: k, ref: { number: '10', mark: 'qd' }, soft: false }, clearance: 5, salutation: 'S.', isUnlocked: () => false });
  assert.match((await hoi('thihanh')).answer, /Thủ trưởng các cơ quan/);
  assert.match((await hoi('hieuluc')).answer, /kể từ ngày ký/);
});

test('nêu đích danh văn bản thì không đoán sang văn bản tên gần giống', async () => {
  assert.equal((await H.lookupDocs({ pool: poolOf(DOCS), sql, term: 'bộ tiêu chí đánh giá trách nhiệm giải trình của nghị định 15', clearance: 5 })).items.length, 0);
});

test('câu bị động và câu "cần lưu ý gì" đi đúng đường, không cần model', async () => {
  const pages = [{ page_no: 1, content: 'QUYẾT ĐỊNH:\nĐiều 1. Ban hành kèm theo Quyết định này Kế hoạch A.\nĐiều 2. Quyết định này có hiệu lực kể từ ngày ký và thay thế Quyết định số 5/2020/QĐ-TTg.\nĐiều 3. Thủ trưởng các cơ quan chịu trách nhiệm thi hành Quyết định này./.' }];
  const thay = [];
  const semantic = { detectIntent: async (q) => { thay.push(q); return /thay thế văn bản nào/.test(q) ? 'hieuluc' : null; }, findPassages: async () => null };
  const hoi = (query) => A.answerBySemantic({ pool: poolOf([DOCS[0]], pages), sql, query, history: [], clearance: 5, salutation: 'S.', isUnlocked: () => false, semantic, intentOnly: true });
  assert.match((await hoi('văn bản nào bị quyết định 10 thay thế?')).answer, /5\/2020\/QĐ-TTg/);
  assert.ok((await hoi('Đọc Quyết định 10 cần lưu ý gì?'))?.answer);
  assert.equal(await hoi('nộp hồ sơ theo quyết định 10 cần lưu ý gì?'), null); // việc cụ thể: để đường sau trả lời
  assert.equal(await hoi('văn bản nào quy định về vũ khí'), null);
});

test('"… này, đúng không?" không bị coi là nhờ AI ban hành/sửa; lời nhờ thật vẫn bị chặn', () => {
  const { authorityRequest } = require('../src/ai-boundary');
  assert.equal(authorityRequest('Yêu cầu quản lý chất lượng được quy định tại Phụ lục ban hành kèm theo Thông tư này, đúng không?'), null);
  assert.equal(authorityRequest('Nghị định 151 được sửa đổi bởi nghị định nào; yêu cầu mẫu số mấy?'), null);
  for (const q of ['hãy phê duyệt văn bản này', 'giúp tôi xoá thông tư 12', 'yêu cầu ban hành quyết định 5']) assert.ok(authorityRequest(q), q);
});

test('câu "đúng không": thông tin đăng ký trả thẳng, còn trích cả Điều thì để đường sau xác nhận', async () => {
  const pages = [{ page_no: 1, content: 'QUYẾT ĐỊNH:\nĐiều 1. Phạm vi điều chỉnh\nQuy định A.\nĐiều 2. Quyết định này có hiệu lực kể từ ngày ký./.' }];
  const hoi = (query, kind) => A.answerBySemantic({ pool: poolOf([DOCS[1]], pages), sql, query, history: [], clearance: 5, salutation: 'S.', isUnlocked: () => true, intentOnly: true,
    semantic: { detectIntent: async () => kind, findPassages: async () => null } });
  assert.match((await hoi('quyết định 11 do Nguyễn Văn B ký đúng không', 'signer')).answer, /Nguyễn Văn B/);
  assert.equal(await hoi('quyết định 11 quy định về nông nghiệp, đúng không?', 'phamvi'), null);
});

test('hỏi "thông tư này" mà chưa rõ văn bản nào', () => {
  assert.equal(A.hoiVanBanNay('Thông tư này có hiệu lực từ ngày mấy?'), true);
  assert.equal(A.hoiVanBanNay('Mẫu văn bản đề nghị cấp giấy phép thiết bị phát tín hiệu quy định tại Phụ lục II kèm theo Thông tư này là mẫu nào'), false);
  for (const q of ['Thông tư 137 này có hiệu lực từ ngày mấy', 'điều này quy định ở đâu', 'Theo 12/2026/TT-BQP, thông tư này nói gì']) assert.equal(A.hoiVanBanNay(q), false, q);
});

test('số hiệu không có trong kho nhưng được văn bản khác dẫn: đưa nguyên văn, giữ cấp mật', async () => {
  const T = require('../src/ai-tra-cuu');
  const cau = (level, text, i) => ({ text, page_no: i, file_id: `F${i}`, document_code: `${i}/2023/NĐ-CP`, title: 'T', security_level_id: level });
  const rows = [cau(1, 'Căn cứ Nghị định số 47/2021/NĐ-CP ngày 01 tháng 4;', 1), cau(1, 'Sửa đổi điểm g khoản 1 Điều 23 Nghị định số 47/2021/NĐ-CP.', 2), cau(4, 'BÍ MẬT điểm khoản 1 Điều 23 của 47/2021/NĐ-CP', 3), cau(1, 'Điểm khoản 1 Điều 23 của Nghị định 147/2021/NĐ-CP', 4)];
  const pool = { request() { const p = {}; const q = { input(n, t, v) { p[n] = v; return q; }, async query(text) { return { recordset: /DOCUMENT_SENTENCE/.test(text) ? rows.filter((r) => r.security_level_id <= p.clr) : [] }; } }; return q; } };
  const hoi = (query) => T.answerStructured({ pool, sql, query, history: [], clearance: 5, salutation: 'S.', findRef: A.findRef, refFromHistory: A.refFromHistory, findDocuments: A.findDocuments });
  const r = await hoi('nghị định số 47/2021/nd-cp sửa đổi điểm nào của khoản 1 Điều 23?');
  assert.equal(r.how, 'sql_nhac_toi');
  assert.match(r.answer, /Không tìm thấy[\s\S]*điểm g khoản 1 Điều 23/);
  assert.ok(r.answer.indexOf('điểm g') < r.answer.indexOf('Căn cứ Nghị định')); // câu sát câu hỏi đứng trước
  assert.doesNotMatch(r.answer, /BÍ MẬT|147\/2021/);
});

test('viết tắt loại văn bản kèm số', () => {
  const { expandTypeAbbr: e } = require('../src/doc-code');
  assert.equal(e('TT 137 ai ký?'), 'thông tư 137 ai ký?');
  assert.equal(e('so sánh NĐ 103 và nd số 16'), 'so sánh nghị định 103 và nghị định số 16');
  assert.equal(e('TT 137/2026/TT-BQP'), 'thông tư 137/2026/TT-BQP');
  for (const q of ['137/2026/TT-BQP', 'QD6984BQP', 'số TT 3', 'tt nào', 'NĐ-CP 15']) assert.equal(e(q), q, q);
});

test('"trước khi có Thông tư N thì áp dụng văn bản nào" hỏi về văn bản bị thay thế', async () => {
  const hoi = [];
  await A.answerBySemantic({ pool: poolOf([DOCS[0]]), sql, query: 'Trước khi có quyết định 10 thì áp dụng văn bản nào?', history: [], clearance: 5, salutation: 'S.', isUnlocked: () => false,
    semantic: { detectIntent: async (q) => { hoi.push(q); return null; } }, intentOnly: true });
  assert.match(hoi[0], /thay thế văn bản nào/);
});

test('số hiệu gõ nhầm chỗ dấu gạch được sửa lại, ngày tháng và số hiệu đúng giữ nguyên', () => {
  const { expandTypeAbbr: sua } = require('../src/doc-code');
  assert.equal(sua('theo 1/62023/NĐ-CP, ai ký?'), 'theo 16/2023/NĐ-CP, ai ký?');
  assert.equal(sua('theo 73/2023N/Đ-CP'), 'theo 73/2023/NĐ-CP');
  assert.equal(sua('theo 73/2023NĐ-CP'), 'theo 73/2023/NĐ-CP');
  for (const dung of ['theo 16/2023/NĐ-CP', '56/2026/VBHN-NĐ-BQP', 'ngày 1/12/2025 thì sao', 'nghị định 52/2025 có hiệu lực khi nào', '5997/TSQS-QHNT']) assert.equal(sua(dung), dung);
});

test('nhận ra câu hỏi về chính văn bản được nhắc tới, không nhầm với câu hỏi nội dung', () => {
  const { gocHoiVeVanBan: goc } = require('../src/ai-tra-cuu');
  assert.equal(goc('ngày ban hành nghị định 151'), 'nghị định 151');
  assert.equal(goc('Quyết định 56 ra ngày mấy vậy?'), 'quyết định 56');
  assert.equal(goc('Nghị định 151/2024 sửa đổi bởi nghị định nào'), '151/2024');
  assert.equal(goc('nghị định số 37/2026/NĐ-CP do cơ quan nào ban hành?'), '37/2026/NĐ-CP');
  assert.equal(goc('Theo Nghị định 151, trợ cấp một lần là bao nhiêu?'), null);
  assert.equal(goc('ngày nào phải gửi báo cáo quyết toán?'), null);
});

test('câu trả lời của model lẫn chữ Trung Quốc: hỏi lại một lần, vẫn lẫn thì trả rỗng', async () => {
  const { askModel } = require('../src/ai-whole-doc');
  const cu = global.fetch;
  const thu = async (cac) => { let n = 0; global.fetch = async () => ({ ok: true, json: async () => ({ message: { content: cac[n++] } }) }); const said = await askModel({ system: 's', question: 'q' }); return [said, n]; };
  try {
    assert.deepEqual(await thu(['Từ ngày 25 đến ngày 30.']), ['Từ ngày 25 đến ngày 30.', 1]);
    assert.deepEqual(await thu(['Từ ngày 25，而不是从15', 'Từ ngày 25.']), ['Từ ngày 25.', 2]);
    assert.deepEqual(await thu(['而不是', '所以']), ['', 2]);
  } finally { global.fetch = cu; }
});
