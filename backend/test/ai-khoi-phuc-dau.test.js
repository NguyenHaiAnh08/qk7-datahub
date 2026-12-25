const test = require('node:test'); const assert = require('node:assert');
const { buildModel, restoreText, needsRestore, restoreDiacritics } = require('../src/ai-khoi-phuc-dau');
const KHO = Array(30).fill('Thời hạn của giấy phép sử dụng thiết bị là 05 năm. Bộ Quốc phòng quy định thời hạn nộp hồ sơ trong 07 ngày làm việc.');
const m = buildModel([...KHO, 'Sô liệu', 'số liệu', ...Array(200).fill('nghị định số 10/2025/NĐ-CP')]);

test('khôi phục dấu theo ngữ cảnh', () => {
  assert.equal(restoreText(m, 'thoi han cua giay phep la bao lau?'), 'thời hạn của giấy phép là bao lâu?');
  assert.equal(restoreText(m, 'Bo Quoc phong quy dinh thoi han nop ho so'), 'Bộ Quốc phòng quy định thời hạn nộp hồ sơ');
});
test('số hiệu: chỉ đổi nd/qd, giữ số và chữ hoa', () => {
  assert.equal(restoreText(m, 'nghi dinh so 16/2023/nd-cp'), 'nghị định số 16/2023/nđ-cp');
  assert.equal(restoreText(m, 'theo 6820/QD-BQP'), 'theo 6820/QĐ-BQP');
  assert.equal(restoreText(m, 'theo 216/2026/TT-BQP trong 07 ngay'), 'theo 216/2026/TT-BQP trong 07 ngày');
});
test('từ lạ và từ đã có dấu giữ nguyên', () => {
  assert.equal(restoreText(m, 'thoi han xyzabc'), 'thời hạn xyzabc');
  assert.equal(restoreText(m, 'thời han giay phep'), 'thời hạn giấy phép');
});
test('câu đã có dấu không bị đụng tới, lỗi CSDL thì trả câu gốc', async () => {
  assert.equal(needsRestore('Thời hạn giấy phép là bao lâu?'), false);
  const pool = { request: () => { throw new Error('mất CSDL'); } };
  assert.equal(await restoreDiacritics(pool, 'Thời hạn giấy phép là bao lâu?'), 'Thời hạn giấy phép là bao lâu?');
  assert.equal(await restoreDiacritics(pool, 'thoi han giay phep'), 'thoi han giay phep');
});
