'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { redactServerPaths } = require('../src/redact-paths');

test('gỡ stored_path, giữ tên kho; new_stored_path thành has_new_file', () => {
  const r = redactServerPaths({ success: true, file_id: 'F1', stored_path: 'uploads/van-ban-so/2026/a.pdf', sha256: 'x',
    items: [{ stored_path: 'uploads/thu-vien-so/b.pdf', new_stored_path: 'uploads/van-ban-so/c.pdf', title: 'T' }, { new_stored_path: null }] });
  assert.equal(r.stored_path, undefined);
  assert.equal(r.file_module, 'van-ban-so');
  assert.equal(r.items[0].file_module, 'thu-vien-so');
  assert.equal(r.items[0].has_new_file, true);
  assert.equal(r.items[1].has_new_file, false);
  assert.ok(!JSON.stringify(r).includes('uploads/'));
});

test('khoá đường dẫn khác bị bỏ; không sửa đối tượng gốc; Date và null giữ nguyên', () => {
  const d = new Date('2026-01-01');
  const src = { file_path: 'C:\\x\\y.pdf', abs_path: '/srv/y', old_stored_path: 'uploads/z', final_stored_path: 'uploads/w', when: d, n: null, ok: 1 };
  const r = redactServerPaths(src);
  assert.deepEqual(Object.keys(r).sort(), ['n', 'ok', 'when']);
  assert.equal(r.when, d);
  assert.equal(src.file_path, 'C:\\x\\y.pdf');
});

test('vòng tham chiếu không làm treo', () => {
  const a = { name: 'a' }; a.self = a;
  assert.doesNotThrow(() => redactServerPaths(a));
});
