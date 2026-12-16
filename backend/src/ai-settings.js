// ============================================================
// ai-settings.js — Thông số model của chat AI, chỉnh từ màn hình "Cài đặt AI" (quản trị viên).
// Lưu ở backend/config/ai-settings.json (riêng từng máy, không đưa lên git) và gửi kèm mỗi câu hỏi sang chat AI,
// nên đổi là có hiệu lực ngay, không phải khởi động lại.
//  - mode "auto"  : chọn mức theo cấu hình máy chạy AI (chat AI tự dò CPU, RAM, GPU)
//  - mode "manual": dùng đúng các số quản trị viên nhập. Lưu kèm "dấu máy"; chép sang máy khác thì tự quay về tự động
// Máy không có GPU đủ lớn: tự chỉnh số đoạn, độ dài, thời gian chờ; model vẫn theo .env.
// ============================================================
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'config', 'ai-settings.json');

const LIMITS = {
  num_ctx: [2048, 32768, 4096],
  top_k: [3, 15, 5],
  temperature: [0, 1, 0],
  num_predict: [200, 2000, 600],
  timeout_s: [30, 600, 70],
};

// Điểm khởi đầu, cần đo lại trên máy thật. size: số tỷ tham số tối đa của model được chọn tự động
const TIERS = [
  { key: 'may_chu', label: 'Máy chủ (GPU từ 40GB)', minVram: 40, size: 72, num_ctx: 16384, top_k: 10, num_predict: 1000, timeout_s: 120 },
  { key: 'manh', label: 'Mạnh (GPU 20–40GB)', minVram: 20, size: 14, num_ctx: 8192, top_k: 8, num_predict: 900, timeout_s: 120 },
  { key: 'vua', label: 'Vừa (GPU 7–20GB)', minVram: 7, size: 7, num_ctx: 8192, top_k: 7, num_predict: 800, timeout_s: 90 },
  // Không GPU: chia theo RAM. Máy 16GB thường báo khoảng 15,8GB nên lấy mốc 15
  { key: 'cpu_16', label: 'Không GPU, RAM từ 16GB', minVram: 0, minRam: 15, size: 3, num_ctx: 4096, top_k: 5, num_predict: 600, timeout_s: 150,
    reason: 'Chạy bằng CPU nên chậm; giữ 5 đoạn và cho chờ lâu để model kịp trả lời.' },
  { key: 'yeu', label: 'Yếu (không GPU, RAM dưới 16GB)', minVram: 0, size: 3, num_ctx: 4096, top_k: 4, num_predict: 400, timeout_s: 180,
    reason: 'Máy yếu: đọc ít đoạn và trả lời ngắn hơn cho nhanh, cho chờ lâu để không bị bỏ giữa chừng.' },
];

const tierFor = (hardware) => TIERS.find((t) => (hardware?.vram_gb || 0) >= t.minVram && (hardware?.ram_gb || 0) >= (t.minRam || 0))
  || TIERS[TIERS.length - 1];

/** Dấu nhận máy chạy AI: đổi CPU, RAM hoặc GPU thì khác đi. */
const hardwareKey = (hw) => (hw ? `${hw.cpu_cores}|${Math.round(hw.ram_gb)}|${hw.gpu || '-'}|${Math.round(hw.vram_gb || 0)}` : '');

/** Cài đặt tự chỉnh được lưu trên một máy khác với máy đang chạy. */
const deviceChanged = (settings, hw) => Boolean(settings.mode === 'manual' && settings.hardware_key && hw
  && settings.hardware_key !== hardwareKey(hw));

const isEmbedding = (name) => /embed|bge|minilm|nomic/i.test(name);
const sizeOf = (name) => Number(String(name).match(/:(\d+(?:\.\d+)?)b/i)?.[1] || 0);

/** Model Qwen đã cài lớn nhất nhưng không vượt mức của máy. */
function pickModel(models, maxSize) {
  return (models || [])
    .filter((m) => !isEmbedding(m) && /qwen/i.test(m) && sizeOf(m) > 0 && sizeOf(m) <= maxSize)
    .sort((a, b) => sizeOf(b) - sizeOf(a))[0] || null;
}

const clamp = (key, value) => {
  const [min, max, fallback] = LIMITS[key];
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, key === 'temperature' ? n : Math.round(n))) : fallback;
};

function sanitize(input) {
  const out = { mode: input?.mode === 'manual' ? 'manual' : 'auto', model: String(input?.model || '').slice(0, 100) };
  for (const key of Object.keys(LIMITS)) out[key] = clamp(key, input?.[key]);
  out.hardware_key = String(input?.hardware_key || '').slice(0, 200);
  return out;
}

function load(file = FILE) {
  try { return sanitize(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return sanitize({}); }
}

function save(input, file = FILE) {
  const value = sanitize(input);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return value;
}

/** Thông số nên dùng cho máy này. null = chưa dò được máy. model rỗng = theo .env. */
function recommend(hardware) {
  if (!hardware) return null;
  const tier = tierFor(hardware);
  const model = tier.minVram > 0 ? pickModel(hardware.models, tier.size) : null;
  const { num_ctx, top_k, num_predict, timeout_s } = tier;
  return {
    model: model || '', num_ctx, top_k, temperature: 0, num_predict, timeout_s,
    reason: tier.reason || (model ? `GPU đủ lớn để chạy ${model} và đọc nhiều đoạn hơn.`
      : 'GPU đủ lớn để đọc nhiều đoạn hơn; muốn model mạnh hơn thì cài thêm bằng ollama pull.'),
  };
}

/** Thông số gửi sang chat AI cho một câu hỏi. null = để chat AI dùng thông số của nó. */
function effective(settings, hardware) {
  if (settings.mode === 'manual' && !deviceChanged(settings, hardware)) {
    const { mode, model, hardware_key: _key, ...numbers } = settings;
    return model ? { model, ...numbers } : numbers;
  }
  const best = recommend(hardware);
  if (!best) return null;
  const { reason, model, ...numbers } = best;
  return model ? { model, ...numbers } : numbers;
}

module.exports = { LIMITS, TIERS, tierFor, hardwareKey, deviceChanged, recommend, pickModel, sanitize, load, save, effective, isEmbedding };
