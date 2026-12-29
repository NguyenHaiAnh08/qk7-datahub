const test = require('node:test');
const assert = require('node:assert');
const { tachBang, laCauHang, catCau, catDoan, kemNhacO } = require('../src/bang-markdown');
const { capSources } = require('../src/ai-clause');
const { tableAnswer } = require('../src/ai-doc-tools');

const dai = (x, n) => Array(n).fill(x).join(' ');
const hang = `STT: 1; Tên: Máy ủi; Thông số: ${dai('chiều cao lưỡi ủi', 30)}; Đơn vị: mm`;

test('nhận hàng bảng, không nhận nhầm văn xuôi', () => {
  assert.ok(laCauHang(tachBang('| STT | Tên | Đơn vị |\n| 1 | Máy ủi | mm |').khoi[0].text));
  assert.ok(!laCauHang('Điều 5. Trách nhiệm: đơn vị phải báo cáo; cơ quan kiểm tra; chỉ huy phê duyệt.'));
  assert.ok(!laCauHang('Gồm: a) máy ủi; b) máy xúc.'));
});

test('hàng bảng dài hơn trần câu vẫn giữ cột cuối; văn xuôi vẫn cắt như cũ', () => {
  assert.ok(hang.length > 380);
  assert.strictEqual(catCau(hang, 'đơn vị của máy ủi', 380), hang);
  assert.strictEqual(catCau(dai('chữ', 200), 'gì', 380).length, 380);
});

test('hàng quá dài thì bỏ cả cột ít liên quan, giữ cột khoá và cột được hỏi', () => {
  const rat = `STT: 1; Tên: Máy ủi; Ghi chú: ${dai('abc', 250)}; Mô tả: ${dai('xyz', 250)}; Đơn vị: mm`;
  const out = catCau(rat, 'đơn vị của máy ủi', 380);
  assert.ok(out.length <= 1230 && out.startsWith('STT: 1; Tên: Máy ủi') && out.includes('Đơn vị: mm') && /\(còn \d cột\)$/.test(out));
});

test('tính ngân sách nguồn theo đúng độ dài sẽ gửi', () => {
  assert.strictEqual(capSources([{ text: hang }, { text: hang }], hang.length + 100, 'x').length, 1);
});

test('cắt đoạn không cắt giữa hàng bảng', () => {
  const bang = `${'| a | b |\n'.repeat(3)}| ${dai('dài', 40)} | cuối |\n| sau | sau |`;
  assert.ok(catDoan(bang, 60).endsWith('| cuối |'));
  assert.strictEqual(catDoan(dai('chữ', 100), 50).length, 50);
});

test('nhắc đối chiếu khi có ô [?], chỉ một lần', () => {
  const a = kemNhacO('Số thứ tự: [?]', [25, 25]);
  assert.match(a, /đối chiếu bản gốc trang 25\./);
  assert.strictEqual(kemNhacO(a, [25]), a);
  assert.strictEqual(kemNhacO('Đơn vị: mm', [1]), 'Đơn vị: mm');
});
