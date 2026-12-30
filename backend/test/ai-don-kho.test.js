const test = require('node:test'); const assert = require('node:assert');
const { cleanStaleDocuments } = require('../src/ai-don-kho');

function kho(ids, { sql = [], boxchat = true, xoaLoi = false } = {}) {
  const con = new Set(ids);
  return { con, deps: {
    aiUrl: 'http://ai',
    getPool: async () => ({ request: () => ({ query: async () => ({ recordset: sql.map((file_id) => ({ file_id })) }) }) }),
    fetchFn: async (url, o) => {
      if (!boxchat) throw new Error('ECONNREFUSED');
      if (o.method === 'GET') return { ok: true, json: async () => ({ file_ids: [...con] }) };
      if (xoaLoi) return { ok: false, status: 500 };
      con.delete(decodeURIComponent(url.split('/').pop())); return { ok: true };
    } } };
}

test('gỡ đúng tài liệu không còn trong CSDL', async () => {
  const k = kho(['A', 'CU/1', 'B'], { sql: ['A', 'B', 'C'] });
  assert.deepEqual((await cleanStaleDocuments(k.deps)).removed, ['CU/1']);
  assert.deepEqual([...k.con], ['A', 'B']);
});
test('hệ thống không còn tài liệu nào thì dọn sạch kho', async () => {
  const k = kho(['A', 'B'], { sql: [] });
  assert.deepEqual((await cleanStaleDocuments(k.deps)).removed, ['A', 'B']);
  assert.equal(k.con.size, 0);
});
test('truy vấn CSDL lỗi thì không xoá gì', async () => {
  const k = kho(['A', 'B']);
  k.deps.getPool = async () => { throw new Error('mất kết nối'); };
  await assert.rejects(cleanStaleDocuments(k.deps), /mất kết nối/);
  assert.equal(k.con.size, 2);
});
test('boxchat tắt thì bỏ qua, sống lại thì dọn bù', async () => {
  assert.match((await cleanStaleDocuments(kho(['CU'], { sql: ['A'], boxchat: false }).deps)).skipped, /không gọi được/);
  assert.deepEqual((await cleanStaleDocuments(kho(['CU'], { sql: ['A'] }).deps)).removed, ['CU']);
});
test('xoá lỗi thì không báo là đã gỡ', async () => {
  assert.deepEqual((await cleanStaleDocuments(kho(['CU'], { sql: ['A'], xoaLoi: true }).deps)).removed, []);
});
