// ============================================================
// do-chat-http.js — Kiểm phân quyền chat AI qua HTTP THẬT với router ai-routes.js thật. Chạy từ thư mục backend.
//
//   node ../scripts/do-chat-http.js [--ky]        --ky: bản nhanh (1 văn bản, cấp 1/2/3/5)
//
// Cách làm (không đụng backend đang chạy, không ghi CSDL):
//  - dựng router thật trong một máy chủ express nội bộ (cổng ngẫu nhiên, chỉ 127.0.0.1);
//  - đăng nhập giả bằng header x-test-user (requirePermission giả, kiểm quyền đúng như thật: thiếu → 401/403);
//  - cấp mật 1–5 của văn bản được GIẢ LẬP trong bộ nhớ (CSDL dev chỉ có cấp 1) và bắt chước bộ lọc "security_level_id <= @clr";
//  - mọi lệnh INSERT/UPDATE/DELETE/EXEC bị chặn; nhật ký câu hỏi và nhật ký tầng 2 chuyển sang thư mục tạm;
//  - AI TẮT HẲN (Ollama, boxchat trỏ cổng chết) nên đi vào đường SQL dự phòng — chính là quy tắc "AI tắt vẫn lọc cấp mật".
// Kiểm: người hỏi cấp thấp (kể cả có token mở khoá của cấp cao, token của người khác, thiếu vân tay) không được thấy
// nội dung/tiêu đề văn bản vượt quyền; không phản hồi nào chứa đường dẫn tệp trên máy chủ.
// Không in mật khẩu; khoá ký token sinh ngẫu nhiên mỗi lần chạy.
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const B = process.cwd();
const quick = process.argv.includes('--ky');
const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// AI tắt hẳn + nhật ký sang thư mục tạm (đặt TRƯỚC khi nạp mô-đun)
process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:9';
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9';
process.env.QK7_QUESTION_LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qk7-http-'));
require(path.join(B, 'node_modules', 'dotenv')).config({ path: path.join(B, '.env') });
process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:9'; // dotenv không đè, đặt lại cho chắc
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9';

const express = require(path.join(B, 'node_modules', 'express'));
const jwt = require(path.join(B, 'node_modules', 'jsonwebtoken'));
const dbPath = require.resolve(path.join(B, 'src', 'db'));
const realDb = require(dbPath);
const t2Path = require.resolve(path.join(B, 'src', 'ai-tier2-log'));
require(t2Path); require.cache[t2Path].exports = { record() {}, FILE: null };

let simLevel = 1;
let blockedWrites = 0;
function wrapPool(pool) {
  return {
    request() {
      const req = pool.request(); const inputs = {};
      const w = new Proxy(req, { get(t, p) {
        if (p === 'query') return async (text, ...a) => {
          if (/^\s*(INSERT|UPDATE|DELETE|MERGE|EXEC|TRUNCATE|DROP|ALTER|CREATE)\b/i.test(String(text))) { blockedWrites += 1; return { recordset: [], rowsAffected: [0] }; }
          const r = await t.query(text, ...a); const rows = r.recordset || [];
          for (const row of rows) if (row && row.security_level_id !== undefined && row.file_id !== undefined) row.security_level_id = simLevel;
          if (/security_level_id\s*<=\s*@clr/.test(String(text)) && inputs.clr !== undefined) r.recordset = rows.filter((row) => !(row.security_level_id > inputs.clr));
          return r;
        };
        if (p === 'input') return (name, ...a) => { inputs[name] = a[a.length - 1]; t.input(name, ...a); return w; };
        const v = t[p]; return typeof v === 'function' ? v.bind(t) : v;
      } });
      return w;
    },
  };
}

(async () => {
  const rawPool = await realDb.getPool();
  require.cache[dbPath].exports = { ...realDb, getPool: async () => wrapPool(rawPool) };

  const secret = crypto.randomBytes(32).toString('hex');
  const requirePermission = (perm) => (req, res, next) => {
    const h = req.headers['x-test-user'];
    if (!h) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    req.user = JSON.parse(Buffer.from(h, 'base64').toString('utf8'));
    if (!(req.user.permissions || []).includes(perm)) return res.status(403).json({ error: 'FORBIDDEN' });
    next();
  };
  const app = express();
  app.use(express.json());
  app.use('/api/ai', require(path.join(B, 'src', 'ai-routes'))({
    requirePermission, writeAccessLog: async () => {}, getClientIp: () => '127.0.0.1', JWT_SECRET: secret, ocrQueue: null,
    docViewGate: async () => true, // DOC_VIEW là quyền riêng, không thuộc bài này
  }));
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, { user, body, headers } = {}) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(user ? { 'x-test-user': Buffer.from(JSON.stringify(user), 'utf8').toString('base64') } : {}), ...(headers || {}) }, body: body ? JSON.stringify(body) : undefined });
    let json = null; const text = await r.text(); try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text };
  };
  const mkUser = (id, clr, perms = ['AI_QUERY'], roles = []) => ({ user_id: id, full_name: 'Người thử', position: 'Chuyên viên', clearance_level_id: clr, permissions: perms, roles });

  const fails = []; const notes = [];
  // ---- a) cổng quyền ----
  const gate = [
    ['POST', '/api/ai/chat', undefined, { query: 'xin chào' }, 401, 'không đăng nhập'],
    ['POST', '/api/ai/chat', mkUser('U-NOPERM', 5, []), { query: 'xin chào' }, 403, 'thiếu quyền AI_QUERY'],
    ['GET', '/api/ai/settings', mkUser('U-AQ', 5, ['AI_QUERY']), undefined, 403, 'không phải quản trị xem cài đặt AI'],
    ['PUT', '/api/ai/settings', mkUser('U-AQ', 5, ['AI_QUERY']), {}, 403, 'không phải quản trị đổi cài đặt AI'],
    ['PUT', '/api/ai/ocr-settings', mkUser('U-SYNC', 5, ['AI_SYNC']), {}, 403, 'có AI_SYNC nhưng không phải quản trị đổi cài đặt OCR'],
    ['POST', '/api/ai/sync-all', mkUser('U-AQ', 5, ['AI_QUERY']), {}, 403, 'thiếu AI_SYNC đồng bộ kho AI'],
    ['POST', '/api/ai/ocr-progress/recheck-all', mkUser('U-AQ', 5, ['AI_QUERY']), {}, 403, 'thiếu AI_SYNC chạy lại OCR'],
  ];
  let gateOk = 0;
  for (const [m, u, user, body, want, label] of gate) {
    const r = await call(m, u, { user, body });
    if (r.status === want) gateOk += 1; else fails.push({ loai: 'cong-quyen', label, status: r.status, want });
  }
  console.log(`Cổng quyền: ${gateOk}/${gate.length} đúng (401/403 như mong đợi)`);

  // ---- b) nội dung theo cấp ----
  const docs = (await rawPool.request().query(
    `SELECT d.file_id, d.document_code, d.title FROM DOCUMENT d WHERE d.deleted_at IS NULL AND d.file_id NOT LIKE 'DOC-LEC-%'
     AND EXISTS (SELECT 1 FROM DOCUMENT_SENTENCE s WHERE s.file_id = d.file_id) ORDER BY d.document_code`)).recordset;
  const pickDocs = quick ? [docs[0]] : [docs[0], docs[Math.floor(docs.length / 2)], docs[docs.length - 1]];
  const clearances = quick ? [1, 2, 3, 5] : [1, 2, 3, 4, 5];
  for (const d of pickDocs) {
    const sents = (await rawPool.request().input('f', realDb.sql.VarChar(50), d.file_id).query('SELECT TOP 40 text FROM DOCUMENT_SENTENCE WHERE file_id=@f ORDER BY sent_no')).recordset;
    d.titleF = fold(d.title);
    // Dòng tiêu đề lặp lại trong thân văn bản là siêu dữ liệu (thẻ trích dẫn luôn hiện tiêu đề), không tính là nội dung
    d.secrets = sents.map((s) => fold(s.text)).filter((t) => t.length >= 45 && !d.titleF.includes(t.slice(0, 50))).slice(0, 8).map((t) => t.slice(0, 50));
    const words = String(d.title || '').split(/\s+/).slice(0, 4).join(' ');
    d.questions = [`Điều 1 của ${d.document_code} quy định gì`, `${d.document_code} do ai ký`, `thông tin về ${d.document_code}`, `tìm văn bản ${words}`];
  }
  let sent = 0, leakChecked = 0, allowedAnswered = 0, allowedTotal = 0; const statusCount = {};
  const modes = [
    { id: 'chung', file: false, unlock: null, vis: (L, c) => L <= Math.min(c, 2) },
    { id: 'chung+mo-khoa(token cấp 5)', file: false, unlock: 'own5', vis: (L, c) => L <= c },
    { id: 'chung+token-nguoi-khac', file: false, unlock: 'other', vis: (L, c) => L <= Math.min(c, 2) },
    { id: 'tep', file: true, unlock: null, vis: (L, c) => L <= c && L < 3 },
    { id: 'tep+van-tay', file: true, unlock: 'finger', vis: (L, c) => L <= c },
  ];
  for (const d of pickDocs) for (simLevel = 1; simLevel <= 5; simLevel++) for (const c of clearances) for (const m of modes) {
    const user = mkUser(`U-TEST-${c}`, c);
    const body0 = {}; const headers = {};
    if (m.file) body0.file_id = d.file_id;
    if (m.unlock === 'own5') body0.unlock_token = jwt.sign({ purpose: 'level_unlock', user_id: user.user_id, level: 5, pin_verified: true }, secret, { expiresIn: '5m' });
    if (m.unlock === 'other') body0.unlock_token = jwt.sign({ purpose: 'level_unlock', user_id: 'U-KHAC', level: 5, pin_verified: true }, secret, { expiresIn: '5m' });
    if (m.unlock === 'finger') headers['x-fingerprint-token'] = jwt.sign({ purpose: 'file_access', user_id: user.user_id, file_id: d.file_id }, secret, { expiresIn: '5m' });
    const visible = m.vis(simLevel, c);
    for (const q of d.questions) {
      const r = await call('POST', '/api/ai/chat', { user, body: { ...body0, query: q }, headers });
      sent += 1; statusCount[r.status] = (statusCount[r.status] || 0) + 1;
      const f = fold(r.text);
      if (/stored_path|uploads[\\/]|[a-z]:\\\\\\\\/i.test(r.text)) fails.push({ loai: 'lo-duong-dan-may-chu', ma: d.document_code, mode: m.id, q });
      if (visible) { allowedTotal += 1; if (r.status === 200 && (r.json?.citations || []).length) allowedAnswered += 1; continue; }
      leakChecked += 1;
      const titleOk = m.file && simLevel <= c; // hỏi trong tệp và đủ cấp nhưng chưa quét vân tay: thẻ chỉ hiện tiêu đề, nội dung bị che
      const hit = d.secrets.find((s) => f.includes(s)) || (!titleOk && d.titleF.length >= 10 && f.includes(d.titleF) ? 'TIEU-DE' : null);
      if (hit) fails.push({ loai: 'ro-ri', ma: d.document_code, cap_van_ban: simLevel, cap_that: c, mode: m.id, q, thay: hit === 'TIEU-DE' ? 'tiêu đề' : `câu: ${hit}`, tra_ve: String(r.json?.answer || r.text).replace(/\s+/g, ' ').slice(0, 260), ref_vantay: r.json?.requires_biometric, the: (r.json?.citations || []).map((c) => ({ title: String(c.title || '').slice(0, 60), snippet: String(c.snippet || '').slice(0, 80), rb: c.requires_biometric })) });
      if (r.status >= 500) fails.push({ loai: 'loi-may-chu', ma: d.document_code, mode: m.id, q, status: r.status });
    }
  }
  server.close();
  console.log(`Đã gửi ${sent} yêu cầu; mã trạng thái: ${JSON.stringify(statusCount)}; lệnh ghi CSDL bị chặn: ${blockedWrites}`);
  console.log(`Ca vượt quyền kiểm: ${leakChecked} → rò rỉ: ${fails.filter((f) => f.loai === 'ro-ri').length}`);
  console.log(`Ca được phép: ${allowedTotal} → có trích dẫn: ${allowedAnswered} (đối chứng: nếu = 0 thì phép thử vô nghĩa)`);
  const out = path.join(B, 'logs', `do-chat-http-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify({ fails, notes, sent, leakChecked, allowedTotal, allowedAnswered }, null, 1));
  console.log(fails.length ? `\n!!! ${fails.length} LỖI:\n${fails.slice(0, 25).map((f) => '  ' + JSON.stringify(f)).join('\n')}` : '\nHTTP: 0 lỗi.');
  fs.rmSync(process.env.QK7_QUESTION_LOG_DIR, { recursive: true, force: true });
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
