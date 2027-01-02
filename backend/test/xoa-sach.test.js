const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cheNhatKy, xoaTepBaiGiang, DA_XOA } = require('../src/xoa-sach');

test('xoá tệp bài giảng theo mã: cả thư mục tên cũ và gói chờ duyệt, không đụng bài khác', () => {
  const goc = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-'));
  const tao = (rel) => {
    fs.mkdirSync(path.dirname(path.join(goc, rel)), { recursive: true });
    fs.writeFileSync(path.join(goc, rel), 'x');
  };
  tao('2026/11/ten_cu_LEC-1-ab/goi/index.html');
  tao('2026/12/ten_moi_LEC-1-ab/a.pdf');
  tao('pending/html5/LEC-1-ab_123.zip');
  tao('2026/12/bai_khac_LEC-1-abc/a.pdf');
  tao('pending/html5/LEC-1-abc_123.zip');
  assert.strictEqual(xoaTepBaiGiang('LEC-1-ab', goc), 3);
  assert.ok(!fs.existsSync(path.join(goc, '2026/11/ten_cu_LEC-1-ab')));
  assert.ok(!fs.existsSync(path.join(goc, 'pending/html5/LEC-1-ab_123.zip')));
  assert.ok(fs.existsSync(path.join(goc, '2026/12/bai_khac_LEC-1-abc/a.pdf')));
  assert.ok(fs.existsSync(path.join(goc, 'pending/html5/LEC-1-abc_123.zip')));
  assert.strictEqual(xoaTepBaiGiang('..', goc), 0);
  fs.rmSync(goc, { recursive: true, force: true });
});

test('che nhật ký: chỉ che dòng dính tới tài liệu đã xoá vĩnh viễn', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xoa-'));
  const file = path.join(dir, 'chat-2026-12-29.jsonl');
  const rows = [
    { file_id: 'DOC-1', cau_hoi: 'hỏi a', tra_loi: 'nội dung mật a', trich_dan: [] },
    { file_id: null, cau_hoi: 'hỏi b', tra_loi: 'trích b', trich_dan: [{ file_id: 'DOC-1', so_hieu: '1/TT' }] },
    { file_id: 'DOC-2', cau_hoi: 'hỏi c', tra_loi: 'giữ nguyên', trich_dan: [] },
  ];
  fs.writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  assert.strictEqual(cheNhatKy(['DOC-1'], { chat: dir, logs: dir }), 2);
  const after = fs.readFileSync(file, 'utf8');
  assert.ok(!after.includes('nội dung mật a') && !after.includes('trích b') && !after.includes('1/TT'));
  const last = JSON.parse(after.trim().split('\n')[2]);
  assert.strictEqual(last.tra_loi, 'giữ nguyên');
  assert.strictEqual(JSON.parse(after.split('\n')[0]).tra_loi, DA_XOA);
  fs.rmSync(dir, { recursive: true, force: true });
});
