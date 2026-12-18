// ============================================================
// ocr-settings.js — Cài đặt OCR (quản trị viên chỉnh ở trang Tiến độ đọc toàn văn), cùng kiểu với Cài đặt AI.
// Lưu ở backend/config/ocr-settings.json (riêng từng máy, không đưa lên git).
//  - mode "auto"  : số tài liệu đọc cùng lúc theo phần cứng máy (OCR nâng cao tự dò), hạn đọc một trang mặc định
//  - mode "manual": dùng đúng số quản trị nhập. Lưu kèm "dấu máy"; chép sang máy khác thì tự quay về tự động
// Số tài liệu đọc cùng lúc do OCR nâng cao (ocr-nang-cao/thiet_bi.py) đọc cùng tệp này khi khởi động và khi được báo đổi.
// Hạn đọc một trang do hàng đợi đọc ngầm (ocr-queue.js) đọc mỗi lần gửi trang, nên đổi là có hiệu lực ngay.
// ============================================================
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'config', 'ocr-settings.json');

// [nhỏ nhất, lớn nhất, mặc định]
const LIMITS = {
  so_bo_doc: [1, 8, 1],
  page_timeout_s: [60, 900, 300],
};
const ENV_TIMEOUT_S = () => {
  const ms = Number(process.env.OCR_BG_REQUEST_TIMEOUT_MS);
  return Number.isFinite(ms) && ms >= 90000 ? Math.round(ms / 1000) - 30 : null;
};
const defaultTimeout = () => ENV_TIMEOUT_S() || LIMITS.page_timeout_s[2];

const clamp = (key, value) => {
  const [min, max, fallback] = LIMITS[key];
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

function sanitize(input) {
  const out = { mode: input?.mode === 'manual' ? 'manual' : 'auto' };
  for (const key of Object.keys(LIMITS)) out[key] = clamp(key, input?.[key]);
  out.hardware_key = String(input?.hardware_key || '').slice(0, 100);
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

/** Cài đặt tay còn dùng được không: phải khớp dấu máy hiện tại (info.dau_may, do OCR nâng cao báo). */
const manualApplies = (settings, info) => settings.mode === 'manual' && Boolean(info?.dau_may) && settings.hardware_key === info.dau_may;

/** Giá trị đang có hiệu lực. info = null khi OCR nâng cao chưa chạy (chưa biết máy). */
function effective(settings, info) {
  const manual = manualApplies(settings, info);
  return {
    so_bo_doc: manual ? Math.min(settings.so_bo_doc, info.toi_da || settings.so_bo_doc) : (info?.goi_y ?? null),
    page_timeout_s: manual ? settings.page_timeout_s : defaultTimeout(),
    manual,
  };
}

/** Hạn đọc một trang (giây) cho hàng đợi. Đọc tệp tối đa 5 giây một lần. */
let cached = { at: 0, value: null };
function pageTimeoutS(file = FILE) {
  if (Date.now() - cached.at > 5000) {
    const s = load(file);
    // hardware_key không đối chiếu ở đây (không có thông tin máy): cài tay đã được OCR nâng cao đối chiếu khi lưu
    cached = { at: Date.now(), value: s.mode === 'manual' && s.hardware_key ? s.page_timeout_s : defaultTimeout() };
  }
  return cached.value;
}
const resetCache = () => { cached = { at: 0, value: null }; };

/** Cảnh báo (không chặn) khi số bộ đọc dễ làm máy quá tải. */
function warnings(so, info) {
  if (!info || !so) return [];
  const out = [];
  const ramNeed = info.ram_chua_gb + so * info.ram_moi_bo_gb;
  if (info.ram_gb && ramNeed > info.ram_gb) {
    out.push(`${so} bộ đọc cần khoảng ${ramNeed} GB RAM (gồm ${info.ram_chua_gb} GB chừa cho web, SQL, AI), máy có ${info.ram_gb} GB: dễ đầy bộ nhớ và đứng máy.`);
  }
  if (so * info.nhan_moi_bo > info.nhan_that) {
    out.push(`${so} bộ đọc cần ${so * info.nhan_moi_bo} nhân, máy có ${info.nhan_that} nhân thật: đọc sẽ chậm và web, AI bị giành CPU.`);
  }
  return out;
}

function view(settings, info) {
  const eff = effective(settings, info);
  return {
    settings,
    limits: LIMITS,
    hardware: info || null,
    recommended: info ? {
      so_bo_doc: info.goi_y,
      page_timeout_s: defaultTimeout(),
      reason: `${info.nhan_that} nhân thật, ${info.ram_gb ?? '?'} GB RAM${info.gpu ? ', có GPU' : ', chạy bằng CPU'}: `
        + `chừa nhân cho web, SQL, AI; mỗi bộ đọc cần ${info.nhan_moi_bo} nhân và khoảng ${info.ram_moi_bo_gb} GB RAM.`,
    } : null,
    effective: eff,
    source: info?.nguon || null,   // tu-dong | cai-dat-tay | bien-moi-truong
    running: info?.dang_dung ?? null,
    ready: info ? info.san_sang : false,
    device_changed: Boolean(settings.mode === 'manual' && info && !manualApplies(settings, info)),
    warnings: warnings(eff.so_bo_doc, info),
  };
}

module.exports = { LIMITS, sanitize, load, save, effective, manualApplies, pageTimeoutS, resetCache, warnings, view, defaultTimeout };
