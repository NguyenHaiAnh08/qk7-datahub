// Chấm điểm bộ câu hỏi qua ĐƯỜNG CHAT THẬT (đăng nhập, gọi /api/ai/chat), gồm cả quyền, ngữ cảnh và AI nếu đang bật.
// Chạy (đặt tài khoản bằng biến môi trường, không viết mật khẩu vào mã):
//   QK7_USER=... QK7_PASS=... node scripts/cham-cau-hoi-http.js <thư mục có questions*.json> [--url=https://127.0.0.1:8000]
//        [--kind=numeric] [--doc=D2] [--id=Q001] [--chi-tiet] [--hoi-tiep]
// Tài liệu trong bộ phải ĐÃ nằm trong hệ thống (tải lên và OCR nếu là bản quét). Câu hỏi gửi KHÔNG kèm file_id, như người dùng hỏi chung.
// Câu "out_of_scope" đúng khi câu trả lời là kiểu "chưa có/không tìm thấy" (nhận ra bằng các cụm bên dưới).
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { foldText } = require('../backend/src/doc-code');

const dir = process.argv[2];
if (!dir) { console.error('Cách dùng: QK7_USER=.. QK7_PASS=.. node scripts/cham-cau-hoi-http.js <thư mục> [--kind=..] [--doc=..] [--id=..] [--url=..]'); process.exit(1); }
const opt = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').split('=').slice(1).join('=');
const base = new URL(opt('url') || 'https://127.0.0.1:8000');
const detail = process.argv.includes('--chi-tiet');
if (!process.env.QK7_USER || !process.env.QK7_PASS) { console.error('Thiếu biến môi trường QK7_USER / QK7_PASS.'); process.exit(1); }

const jsonName = fs.readdirSync(dir).find((f) => /^questions.*\.json$/i.test(f));
if (!jsonName) { console.error('Không thấy questions*.json'); process.exit(1); }
const bank = JSON.parse(fs.readFileSync(path.join(dir, jsonName), 'utf8'));
const squash = (s) => foldText(String(s)).replace(/[^a-z0-9%]+/g, '');
const NO_ANSWER = /chua (?:tim thay|co|duoc)|khong (?:tim thay|co thong tin|co trong)|khong the tra loi|chua tra loi duoc/;

function call(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const lib = base.protocol === 'https:' ? https : http;
    const req = lib.request({
      hostname: base.hostname, port: base.port, path: urlPath, method, rejectUnauthorized: false, timeout: 180000,
      headers: { 'Content-Type': 'application/json', ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(text) }); } catch { resolve({ status: res.statusCode, body: { raw: text } }); } });
    });
    req.on('timeout', () => req.destroy(new Error('quá thời gian chờ')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  const login = await call('POST', '/api/auth/login', { user_id: process.env.QK7_USER, password: process.env.QK7_PASS });
  if (!login.body.token) { console.error(`Đăng nhập không được (${login.status}): ${login.body.error || ''}`); process.exit(1); }
  const token = login.body.token;
  const logout = () => call('POST', '/api/auth/logout', {}, token).catch(() => {}); // tài khoản chỉ cho một phiên: trả lại khi xong
  process.on('SIGINT', () => logout().finally(() => process.exit(130)));
  const stat = {}; const bump = (k, r) => { stat[k] = stat[k] || { DUNG: 0, SAI: 0, LOI: 0 }; stat[k][r] += 1; };
  const wrong = []; let ms = 0; let n = 0;
  for (const q of bank.questions) {
    if (opt('kind') && q.kind !== opt('kind')) continue;
    if (opt('doc') && !q.docs.includes(opt('doc'))) continue;
    if (opt('id') && q.id !== opt('id')) continue;
    if (opt('gioi-han') && n >= Number(opt('gioi-han'))) break;
    const t = Date.now(); let answer = ''; let res = 'SAI';
    try {
      const r = await call('POST', '/api/ai/chat', { query: q.question, history: [] }, token);
      answer = r.body.answer || r.body.error || JSON.stringify(r.body).slice(0, 200);
      if (r.status >= 500 || r.status === 429) res = 'LOI';
      else if (!q.must.length) res = q.kind === 'out_of_scope' ? (NO_ANSWER.test(foldText(answer)) ? 'DUNG' : 'SAI') : 'DUNG';
      else res = q.must.every((m) => squash(answer).includes(squash(m))) ? 'DUNG' : 'SAI';
    } catch (e) { res = 'LOI'; answer = e.message; }
    ms += Date.now() - t; n += 1;
    bump(q.kind, res);
    if (res !== 'DUNG' || detail) wrong.push({ id: q.id, kind: q.kind, res, q: q.question, must: q.must, got: String(answer).replace(/\s+/g, ' ').slice(0, 160) });
    console.log(`[${q.id}] ${res} (${Math.round((Date.now() - t) / 1000)}s) ${q.question}${res === 'DUNG' ? '' : `\n  cần: ${JSON.stringify(q.must)}\n  được: ${String(answer).replace(/\s+/g, ' ').slice(0, 160)}`}`);
  }
  let total = 0; let right = 0;
  console.log('\nDạng câu'.padEnd(17), 'đúng  sai  lỗi');
  for (const [k, s] of Object.entries(stat)) { total += s.DUNG + s.SAI + s.LOI; right += s.DUNG; console.log(k.padEnd(16), String(s.DUNG).padStart(4), String(s.SAI).padStart(4), String(s.LOI).padStart(4)); }
  console.log(`\nĐúng ${right}/${total}; trung bình ${n ? Math.round(ms / n) : 0} ms/câu. (Câu chung chung không có "must" chỉ ghi nhận.)`);
  for (const w of wrong) console.log(`\n[${w.id}] ${w.res} (${w.kind}) ${w.q}\n  cần: ${JSON.stringify(w.must)}\n  được: ${w.got}`);
  await logout();
  process.exit(0);
})();
