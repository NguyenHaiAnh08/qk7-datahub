// Chuyển các tác vụ model nặng (LLM + nhúng vectơ) sang máy Kaggle, hệ thống vẫn chạy ở máy này.
//   node scripts/kaggle/doi-sang-kaggle.js --thu https://xxxx.trycloudflare.com [model]     chỉ thử kết nối, không đổi gì
//   node scripts/kaggle/doi-sang-kaggle.js https://xxxx.trycloudflare.com [model]           thử, đạt thì trỏ backend + boxchat sang Kaggle
//   node scripts/kaggle/doi-sang-kaggle.js --ve-may-nay                                     trả về cấu hình cũ
//   node scripts/kaggle/doi-sang-kaggle.js --xem                                            xem đang trỏ đâu
// Sửa backend/.env, boxchat/.env và backend/config/ai-settings.json (cả ba nằm trong .gitignore).
// KHÔNG khởi động lại dịch vụ: sau khi đổi phải tự khởi động lại backend và boxchat. Không in nội dung .env.
// Câu hỏi và đoạn văn bản sẽ đi qua máy Kaggle: chỉ dùng với tài liệu thử, không mật.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const BACKEND = path.join(ROOT, 'backend', '.env');
const BOX = path.join(ROOT, 'boxchat', '.env');
const SETTINGS = path.join(ROOT, 'backend', 'config', 'ai-settings.json'); // màn "Cài đặt AI": chế độ thủ công ép model, đè lên .env
const SAVE = path.join(ROOT, 'backend', 'logs', '.truoc-kaggle.json'); // chỉ lưu giá trị cũ của các khoá bên dưới, không có bí mật
const DEFAULT_MODEL = 'qwen4:35b-a3b';
const EMBED_MODEL = 'bge-m3';
// Đường hầm trycloudflare cắt câu trả lời không stream sau khoảng 100 giây (lỗi 524)
const TIMEOUT_S = 95;
// Kaggle 2 GPU đủ chỗ: ngữ cảnh rộng để model đọc trọn văn bản. Phải bằng NUM_CTX trong chay-ollama-kaggle.py
const NUM_CTX = 8192;
// Bộ luật trả lời mới viết cho model lớn chạy trên Kaggle: sang Kaggle thì bật luôn ở cả hai dịch vụ
const BO_LUAT = 'moi';
const BACKEND_KEYS = ['OLLAMA_BASE_URL', 'OLLAMA_MODEL', 'AI_BO_LUAT'];
const boxValues = (url, model) => ({
  OLLAMA_BASE_URL: url,
  OLLAMA_MODEL: model,
  AI_BO_LUAT: BO_LUAT,
  OLLAMA_NUM_CTX: String(NUM_CTX),
  OLLAMA_KEEP_ALIVE: '24h', // mặc định 3m: model lớn bị nhả ra, lượt sau nạp lại mất vài phút
  OLLAMA_EMBED_KEEP_ALIVE: '24h',
  OLLAMA_QUERY_EMBED_KEEP_ALIVE: '24h', // mặc định boxchat nhả bge-m3 sau mỗi câu hỏi (=0)
  OLLAMA_NUM_GPU: '-1', // để Ollama trên Kaggle tự chia 2 GPU; ép 99 khác với backend nên model bị nạp lại
  OLLAMA_EMBED_CONNECT_TIMEOUT: '10', // mặc định 1,5 giây chỉ đủ khi Ollama chạy cùng máy
  OLLAMA_TIMEOUT: String(TIMEOUT_S),
});

const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const eol = (t) => (t.includes('\r\n') ? '\r\n' : '\n');
function get(t, k) { const m = t.match(new RegExp(`^${k}=(.*)$`, 'm')); return m ? m[1].replace(/\r$/, '') : null; }
function set(t, k, v) {
  if (v === null) return t.replace(new RegExp(`^${k}=.*(\\r?\\n)?`, 'm'), '');
  const nl = eol(t); const re = new RegExp(`^${k}=[^\\r\\n]*`, 'm');
  return re.test(t) ? t.replace(re, () => `${k}=${v}`) : `${t}${t && !t.endsWith('\n') ? nl : ''}${k}=${v}${nl}`;
}
const setAll = (t, values) => Object.entries(values).reduce((acc, [k, v]) => set(acc, k, v), t);
const readSettings = () => { try { return JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch { return null; } };
const writeSettings = (v) => fs.writeFileSync(SETTINGS, `${JSON.stringify(v, null, 2)}\n`);

async function call(url, route, body, seconds) {
  const t0 = Date.now();
  const resp = await fetch(`${url}${route}`, {
    signal: AbortSignal.timeout(seconds * 1000),
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!resp.ok) {
    const hint = resp.status === 403 ? ' (Ollama từ chối tên miền lạ: thêm "--http-host-header", "localhost:11434" vào lệnh cloudflared)'
      : resp.status === 524 || resp.status === 530 || resp.status === 502 ? ' (đường hầm hoặc phiên Kaggle đã tắt, hay model trả lời quá lâu)' : '';
    throw new Error(`${route} trả mã ${resp.status}${hint}`);
  }
  return { data: await resp.json(), s: ((Date.now() - t0) / 1000).toFixed(1) };
}

/** Thử đúng ba việc hệ thống cần: danh sách model, sinh câu trả lời, nhúng vectơ. Ném lỗi nếu một việc hỏng. */
async function probe(url, model) {
  const tags = await call(url, '/api/tags', null, 15);
  const names = (tags.data.models || []).map((m) => m.name);
  console.log(`1/3 Kết nối được (${tags.s}s). Model trên máy đó: ${names.join(', ') || '(không có)'}`);
  for (const need of [model, EMBED_MODEL]) {
    if (!names.some((n) => n === need || n === `${need}:latest`)) throw new Error(`Máy đó chưa có model ${need}`);
  }
  const chat = await call(url, '/api/chat', {
    model, stream: false, think: false, keep_alive: '24h', options: { num_ctx: NUM_CTX, num_predict: 60, temperature: 0 },
    messages: [{ role: 'user', content: 'Thủ đô Việt Nam là gì? Trả lời một câu ngắn.' }],
  }, 300);
  const d = chat.data;
  const answer = String(d.message?.content || '').trim();
  if (!answer) throw new Error('Model trả lời rỗng');
  const speed = d.eval_count && d.eval_duration ? `, ${(d.eval_count / (d.eval_duration / 1e9)).toFixed(1)} token/giây` : '';
  console.log(`2/3 Model trả lời (${chat.s}s${speed}): ${answer}`);
  const emb = await call(url, '/api/embed', { model: EMBED_MODEL, input: ['thử kết nối'], keep_alive: '24h', options: { num_ctx: 2048 } }, 120);
  const dim = emb.data.embeddings?.[0]?.length || 0;
  if (dim !== 1024) throw new Error(`Vectơ ${EMBED_MODEL} có ${dim} chiều, cần 1024`);
  console.log(`3/3 Nhúng vectơ được (${emb.s}s, ${dim} chiều).`);
}

async function main() {
  const args = process.argv.slice(2);
  const onlyTest = args[0] === '--thu';
  if (onlyTest) args.shift();
  const a = args[0];
  if (!a) throw new Error('Dùng: doi-sang-kaggle.js [--thu] <url> [model] | --ve-may-nay | --xem');
  const b = read(BACKEND), x = read(BOX);
  if (a === '--xem') {
    console.log(`backend : ${get(b, 'OLLAMA_BASE_URL')}  model ${get(b, 'OLLAMA_MODEL')}`);
    console.log(`boxchat : ${get(x, 'OLLAMA_BASE_URL') || '(chưa đặt: dùng Ollama cục bộ)'}  model ${get(x, 'OLLAMA_MODEL') || '(mặc định)'}`);
    const s = readSettings();
    console.log(`Cài đặt AI: ${s?.mode === 'manual' ? `thủ công, model ${s.model || '(theo .env)'}` : 'tự động'}`);
    return;
  }

  if (a === '--ve-may-nay') {
    if (!fs.existsSync(SAVE)) throw new Error('Không có bản lưu cấu hình cũ (chưa từng đổi sang Kaggle bằng script này).');
    const old = JSON.parse(fs.readFileSync(SAVE, 'utf8'));
    fs.writeFileSync(BACKEND, setAll(b, old.backend));
    const nx = setAll(x, old.box);
    if (nx.trim()) fs.writeFileSync(BOX, nx); else if (fs.existsSync(BOX)) fs.unlinkSync(BOX);
    const s = readSettings();
    if (old.settings === 'khong-co') fs.rmSync(SETTINGS, { force: true });
    else if (s && old.settings) {
      const truoc = { ...old.settings };
      if (truoc.model) {
        const names = await call(old.backend.OLLAMA_BASE_URL || 'http://127.0.0.1:11434', '/api/tags', null, 5)
          .then((r) => (r.data.models || []).map((m) => m.name), () => null);
        if (names && !names.includes(truoc.model)) {
          console.log(`"Cài đặt AI" trước đây ép model ${truoc.model} nhưng máy này chưa cài: để theo .env.`);
          truoc.model = '';
        }
      }
      writeSettings({ ...s, ...truoc });
    }
    fs.unlinkSync(SAVE);
    console.log('Đã trả về cấu hình cũ. Khởi động lại backend và boxchat để có hiệu lực.');
    return;
  }

  const url = a.replace(/\/$/, ''); const model = args[1] || DEFAULT_MODEL;
  if (!/^(https:\/\/[a-z0-9.-]+|http:\/\/127\.0\.0\.1:\d+)$/i.test(url)) throw new Error('Địa chỉ phải dạng https://xxxx.trycloudflare.com');
  await probe(url, model);
  if (onlyTest) { console.log('Đạt. Chưa đổi cấu hình nào.'); return; }

  if (!fs.existsSync(BACKEND)) throw new Error('Chưa có backend/.env');
  const boxNew = boxValues(url, model);
  const s = readSettings();
  // Đổi địa chỉ lần hai trở đi: giữ giá trị đã lưu lần đầu, chỉ bổ sung khoá chưa có
  const old = fs.existsSync(SAVE) ? JSON.parse(fs.readFileSync(SAVE, 'utf8')) : {};
  const now = (t, keys) => Object.fromEntries(keys.map((k) => [k, get(t, k)]));
  const settingsNow = s ? { mode: s.mode, model: s.model, num_ctx: s.num_ctx, timeout_s: s.timeout_s } : 'khong-co';
  fs.mkdirSync(path.dirname(SAVE), { recursive: true });
  fs.writeFileSync(SAVE, JSON.stringify({
    backend: { ...now(b, BACKEND_KEYS), ...old.backend },
    box: { ...now(x, Object.keys(boxNew)), ...old.box },
    settings: old.settings === 'khong-co' || !old.settings ? (old.settings || settingsNow) : { ...settingsNow, ...old.settings },
  }));
  fs.writeFileSync(BACKEND, setAll(b, { OLLAMA_BASE_URL: url, OLLAMA_MODEL: model, AI_BO_LUAT: BO_LUAT }));
  fs.writeFileSync(BOX, setAll(x, boxNew));
  // Chế độ tự động đo GPU của máy này (không phải máy Kaggle) và cho hạn chờ quá 100 giây: ép thủ công, model rỗng = theo .env
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
  writeSettings({ ...s, mode: 'manual', model: '', num_ctx: NUM_CTX, timeout_s: TIMEOUT_S });
  console.log(`Đã trỏ backend + boxchat sang ${url} (model ${model}). Khởi động lại backend và boxchat để có hiệu lực.`);
  console.log('Trả về cũ: node scripts/kaggle/doi-sang-kaggle.js --ve-may-nay');
}

main().catch((err) => {
  console.error(`LỖI: ${err.cause?.code ? `không kết nối được (${err.cause.code})` : err.message}. Chưa đổi cấu hình nào.`);
  process.exitCode = 1;
});
