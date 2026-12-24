const test = require('node:test');
const assert = require('node:assert');
const { kiemTraNgay } = require('../src/ngay-hop-le');

test('kiemTraNgay: rỗng là hợp lệ, giá trị null', () => {
  for (const v of [undefined, null, '', '  ']) assert.deepStrictEqual(kiemTraNgay(v), { ok: true, value: null });
});
test('kiemTraNgay: ngày đúng, kể cả năm nhuận', () => {
  assert.strictEqual(kiemTraNgay('2024-02-29').value, '2024-02-29');
  assert.strictEqual(kiemTraNgay(' 2026-12-23 ').value, '2026-12-23');
});
test('kiemTraNgay: ngày sai bị từ chối, không tự đổi thành ngày khác', () => {
  for (const v of ['2026-10-99', '2026-02-30', '2025-02-29', '2026-13-01', '1800-01-01', '23/12/2026', 'abc']) {
    const r = kiemTraNgay(v);
    assert.strictEqual(r.ok, false, v);
    assert.strictEqual(r.value, null);
    assert.match(r.error, /YYYY-MM-DD/);
  }
});
