// Kiểm thử phân loại ý hỏi bằng model nhúng thật (bge-m3 qua Ollama). Cần Ollama chạy và có model.
// Chạy: npm run test:y-hoi   (không nằm trong `npm test` vì cần Ollama; Ollama tắt thì bỏ qua)
// Mục đích: sau mỗi lần thêm câu mẫu vào ai-intents.json, câu cũ không được nhảy sang nhóm khác.
// Thêm ca mới: ghi [nhóm đúng, câu hỏi]. Nhóm null = câu hỏi nội dung, phải đi tìm trong lời văn, KHÔNG được nhận nhầm là nhóm có sẵn.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/ai-semantic');
const INTENTS = require('../src/ai-intents.json');

// Ca hồi quy: mọi câu mẫu hiện có phải còn rơi đúng nhóm của nó.
const OWN = Object.entries(INTENTS)
  .filter(([k, v]) => !k.startsWith('_') && k !== 'noidung' && Array.isArray(v))
  .flatMap(([k, list]) => list.map((q) => [k, q]));

// Cách nói khác, không trùng câu mẫu: thể hiện người dùng thật hỏi thế nào.
const PHRASING = [
  ['date', 'ngày ký ban hành là ngày nào'],
  ['date', 'ngày thông qua văn bản'],
  ['date', 'ngày ghi trên văn bản là ngày gì'],
  ['date', 'van ban ban hanh ngay nao'],
  ['signer', 'chức danh của người ký là gì'],
  ['signer', 'ai ký thừa ủy quyền'],
  ['signer', 'người ký có quân hàm gì'],
  ['signer', 'ai ky van ban nay'],
  ['about', 'tên văn bản là gì'],
  ['about', 'mục đích ban hành văn bản'],
  ['code', 'văn bản số mấy'],
  ['code', 'số hiệu ghi ở đâu'],
  ['code', 'ký hiệu loại văn bản là gì'],
  ['agency', 'cơ quan chủ trì soạn thảo là ai'],
  ['agency', 'cơ quan trình ban hành là gì'],
  ['agency', 'đơn vị nào ban hành'],
  ['place', 'nơi ký văn bản'],
  ['place', 'địa điểm ban hành ghi ở đâu'],
  ['signtime', 'ký số vào thời gian nào'],
  ['signtime', 'thời điểm ký số ghi thế nào'],
  ['quochieu', 'quốc hiệu ghi gì'],
  ['quochieu', 'tiêu ngữ ghi gì'],
  ['cancu', 'căn cứ theo nghị định nào'],
  ['cancu', 'căn cứ vào văn bản nào'],
  ['cancu', 'có mấy căn cứ'],
  ['hieuluc', 'văn bản hết hiệu lực khi nào'],
  ['hieuluc', 'bị bãi bỏ từ ngày nào'],
  ['hieuluc', 'thay thế quy định nào'],
  ['thihanh', 'đầu mối chịu trách nhiệm thi hành'],
  ['thihanh', 'cơ quan nào hướng dẫn thực hiện'],
  ['phuluc', 'có mẫu đơn nào kèm theo'],
  ['phuluc', 'mẫu biểu nằm ở phụ lục nào'],
  ['table', 'bảng có tiêu đề gì'],
  ['table', 'bảng liệt kê những nội dung nào'],
];

// Câu KHÔNG được đưa vào ai-intents.json: đo khả năng hiểu cách nói mới, không phải thuộc lòng câu mẫu.
// Đừng chép các câu này vào câu mẫu; khi cần ca mới thì thêm câu khác vào đây.
const HELDOUT = [
  ['date', 'văn bản ra ngày mấy'],
  ['date', 'ngày tháng ký là gì'],
  ['signer', 'ai là người ký tên'],
  ['signer', 'người ký là lãnh đạo nào'],
  ['signer', 'ai ký quyết định này'],
  ['about', 'văn bản này tên gì'],
  ['about', 'văn bản này nhằm mục đích gì'],
  ['code', 'cho tôi số hiệu'],
  ['code', 'số ký hiệu của văn bản'],
  ['code', 'văn bản này mang số nào'],
  ['agency', 'ai là cơ quan soạn thảo'],
  ['agency', 'văn bản do cơ quan nào ban hành'],
  ['agency', 'bộ nào ban hành văn bản này'],
  ['place', 'ký tại đâu'],
  ['place', 'ban hành tại địa phương nào'],
  ['signtime', 'chữ ký số được ký lúc nào'],
  ['cancu', 'dựa trên những văn bản nào'],
  ['cancu', 'có bao nhiêu căn cứ pháp lý'],
  ['hieuluc', 'khi nào văn bản hết hiệu lực'],
  ['hieuluc', 'văn bản cũ nào bị bãi bỏ'],
  ['thihanh', 'ai tổ chức thực hiện văn bản'],
  ['phuluc', 'có biểu mẫu nào đính kèm không'],
];

// Câu hỏi nội dung: phải trả null (đi tìm trong lời văn), không nhận nhầm là ngày, người ký, trích yếu…
const CONTENT = [
  'văn bản này giải quyết việc gì',
  'văn bản sửa đổi, bổ sung nội dung gì',
  'văn bản công bố danh mục gì',
  'quân nhân bị kỷ luật thì được hưởng chế độ gì',
  'mức phụ cấp thâm niên là bao nhiêu phần trăm',
  'điều kiện để được thăng quân hàm là gì',
  'văn bản này quy định thế nào về chế độ nghỉ phép',
];

const alive = () => fetch(`${(process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);

async function failures(cases, want) {
  const bad = [];
  for (const [intent, q] of cases) {
    const got = await S.detectIntent(q);
    if (got !== want(intent)) bad.push(`${q}  → ${got}  (cần ${want(intent)})`);
  }
  return bad;
}

test('ý hỏi: mọi câu mẫu hiện có còn đúng nhóm', async (t) => {
  if (!(await alive())) return t.skip('Ollama tắt');
  assert.deepEqual(await failures(OWN, (i) => i), []);
});

test('ý hỏi: cách nói khác vẫn rơi đúng nhóm', async (t) => {
  if (!(await alive())) return t.skip('Ollama tắt');
  assert.deepEqual(await failures(PHRASING, (i) => i), []);
});

test('ý hỏi: cách nói chưa có trong câu mẫu (đo khả năng tổng quát)', async (t) => {
  if (!(await alive())) return t.skip('Ollama tắt');
  assert.deepEqual(await failures(HELDOUT, (i) => i), []);
});

test('ý hỏi: câu hỏi nội dung không bị nhận nhầm sang nhóm có sẵn', async (t) => {
  if (!(await alive())) return t.skip('Ollama tắt');
  assert.deepEqual(await failures(CONTENT.map((q) => [null, q]), () => null), []);
});

// Giới hạn đã biết (chưa đạt, cố ý không thêm câu mẫu riêng để khỏi học thuộc đề). Đạt thì test này báo "todo đã qua", lúc đó chuyển sang các nhóm trên.
test('ý hỏi: giới hạn đã biết', { todo: true }, async (t) => {
  if (!(await alive())) return t.skip('Ollama tắt');
  assert.deepEqual(await failures([['about', 'nội dung trích yếu ghi gì']], (i) => i), []); // hiện trả null (thấp hơn ngưỡng 0.75), rơi về đường cũ
  assert.deepEqual(await failures([[null, 'văn bản cho phép làm những gì']], () => null), []); // hiện nhận nhầm là phamvi
});
