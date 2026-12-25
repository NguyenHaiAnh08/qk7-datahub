// Chuyển các tác vụ model nặng (LLM + nhúng vectơ) sang máy Kaggle, hệ thống vẫn chạy ở máy này.
//   node scripts/kaggle/doi-sang-kaggle.js https://xxxx.trycloudflare.com [qwen2.5:14b]   trỏ backend + boxchat sang Kaggle
//   node scripts/kaggle/doi-sang-kaggle.js --ve-may-nay                                    trả về Ollama cục bộ
//   node scripts/kaggle/doi-sang-kaggle.js --xem                                           xem đang trỏ đâu
// Chỉ sửa backend/.env (OLLAMA_BASE_URL, OLLAMA_MODEL) và boxchat/.env (cả hai tệp nằm trong .gitignore).
// KHÔNG khởi động lại dịch vụ: sau khi đổi phải tự khởi động lại backend và boxchat. Không in nội dung .env.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const BACKEND = path.join(ROOT, 'backend', '.env');
const BOX = path.join(ROOT, 'boxchat', '.env');
const SAVE = path.join(ROOT, 'backend', 'logs', '.truoc-kaggle.json'); // chỉ lưu URL và tên model cũ, không có bí mật
const BOX_KEYS = ['OLLAMA_BASE_URL', 'OLLAMA_MODEL', 'OLLAMA_EMBED_KEEP_ALIVE', 'OLLAMA_QUERY_EMBED_KEEP_ALIVE'];

const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const eol = (t) => (t.includes('\r\n') ? '\r\n' : '\n');
function get(t, k) { const m = t.match(new RegExp(`^${k}=(.*)$`, 'm')); return m ? m[1].replace(/\r$/, '') : null; }
function set(t, k, v) {
  const nl = eol(t) ; const re = new RegExp(`^${k}=.*$`, 'm');
  if (v === null) return t.replace(new RegExp(`^${k}=.*(\\r?\\n)?`, 'm'), '');
  return re.test(t) ? t.replace(re, `${k}=${v}`) : `${t}${t && !t.endsWith('\n') ? nl : ''}${k}=${v}${nl}`;
}

const a = process.argv[2];
if (!a) { console.error('Dùng: doi-sang-kaggle.js <url> [model] | --ve-may-nay | --xem'); process.exit(2); }
const b = read(BACKEND), x = read(BOX);
if (a === '--xem') {
  console.log(`backend : ${get(b, 'OLLAMA_BASE_URL')}  model ${get(b, 'OLLAMA_MODEL')}`);
  console.log(`boxchat : ${get(x, 'OLLAMA_BASE_URL') || '(chưa đặt: dùng Ollama cục bộ)'}  model ${get(x, 'OLLAMA_MODEL') || '(mặc định)'}`);
  process.exit(0);
}
if (!fs.existsSync(BACKEND)) { console.error('Chưa có backend/.env'); process.exit(1); }

if (a === '--ve-may-nay') {
  if (!fs.existsSync(SAVE)) { console.error('Không có bản lưu cấu hình cũ (chưa từng đổi sang Kaggle bằng script này).'); process.exit(1); }
  const old = JSON.parse(fs.readFileSync(SAVE, 'utf8'));
  fs.writeFileSync(BACKEND, set(set(b, 'OLLAMA_BASE_URL', old.url), 'OLLAMA_MODEL', old.model));
  let nx = x; for (const k of BOX_KEYS) nx = set(nx, k, null);
  if (nx.trim()) fs.writeFileSync(BOX, nx); else if (fs.existsSync(BOX)) fs.unlinkSync(BOX);
  fs.unlinkSync(SAVE);
  console.log('Đã trả về Ollama cục bộ. Khởi động lại backend và boxchat để có hiệu lực.');
  process.exit(0);
}

const url = a.replace(/\/$/, ''); const model = process.argv[3] || 'qwen2.5:14b';
if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) { console.error('Địa chỉ phải dạng https://xxxx.trycloudflare.com'); process.exit(2); }
if (!fs.existsSync(SAVE)) { fs.mkdirSync(path.dirname(SAVE), { recursive: true }); fs.writeFileSync(SAVE, JSON.stringify({ url: get(b, 'OLLAMA_BASE_URL'), model: get(b, 'OLLAMA_MODEL') })); }
fs.writeFileSync(BACKEND, set(set(b, 'OLLAMA_BASE_URL', url), 'OLLAMA_MODEL', model));
let nx = x;
nx = set(nx, 'OLLAMA_BASE_URL', url); nx = set(nx, 'OLLAMA_MODEL', model);
nx = set(nx, 'OLLAMA_EMBED_KEEP_ALIVE', '24h'); nx = set(nx, 'OLLAMA_QUERY_EMBED_KEEP_ALIVE', '24h'); // mặc định boxchat nhả bge-m3 sau mỗi câu hỏi (=0): trên Kaggle sẽ phải nạp lại mỗi lượt
fs.writeFileSync(BOX, nx);
console.log(`Đã trỏ backend + boxchat sang ${url} (model ${model}). Khởi động lại backend và boxchat để có hiệu lực.`);
console.log('Trả về cục bộ: node scripts/kaggle/doi-sang-kaggle.js --ve-may-nay');
