'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseStatsQuestion, parseFollowList } = require('../src/ai-chat-helpers');
const { findBlockedCitations } = require('../src/ai-guard');

const q = (s) => parseStatsQuestion(s);

test('vừa đếm vừa hỏi là những tài liệu nào thì liệt kê', () => {
  for (const s of ['văn bản số có bao nhiêu tài liệu và đó là những tài liệu nào', 'có bao nhiêu văn bản, liệt kê ra']) assert.equal(q(s)?.kind, 'list', s);
  assert.equal(q('văn bản số có bao nhiêu tài liệu').kind, 'count');
});

test('đăng tải gần nhất theo ngày tải lên, số viết bằng chữ', () => {
  const a = q('liệt kê mười tài liệu được đăng tải gần nhất');
  assert.deepStrictEqual([a.kind, a.by, a.limit], ['newest', 'upload', 10]);
  assert.equal(q('liệt kê 20 tài liệu đăng tải gần nhất').limit, 20);
  const b = q('liệt kê hai mươi văn bản mới nhất');
  assert.deepStrictEqual([b.kind, b.by, b.limit], ['newest', undefined, 20]);
});

test('hỏi tiếp câu đếm thì liệt kê 10 tài liệu đăng tải gần nhất, cùng phạm vi', () => {
  const lichSu = [{ role: 'user', content: 'văn bản số có bao nhiêu tài liệu năm 2026' }, { role: 'assistant', content: '...' }];
  for (const s of ['đó là những tài liệu nào', 'đó là những tài liệu nào?', 'liệt kê các tài liệu đó', 'là những văn bản gì vậy']) {
    const r = parseFollowList(s, [...lichSu, { role: 'user', content: s }]);
    assert.deepStrictEqual([r?.by, r?.limit, r?.module, r?.year], ['upload', 10, 'vanban', 2026], s);
  }
  assert.equal(parseFollowList('đó là những tài liệu nào', [{ role: 'user', content: 'Thông tư 135 quy định gì' }]), null);
  assert.equal(parseFollowList('những tài liệu nào nói về bảo hiểm', lichSu), null);
});

test('cờ chờ vân tay không giữ được đoạn trích của văn bản cấp 3', async () => {
  const pool = { request: () => ({ input() { return this; }, async query() { return { recordset: [{ file_id: 'B', security_level_id: 3 }] }; } }) };
  const c = { file_id: 'B', requires_biometric: true, snippet: 'CANARY' };
  const blocked = await findBlockedCitations({ pool, sql: { NVarChar: () => null, MAX: 0 }, clearance: 3, citations: [c], isBiometricTrustedForDoc: () => false });
  assert.deepStrictEqual(blocked, []);
  assert.ok(!c.snippet.includes('CANARY'));
});
