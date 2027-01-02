// ============================================================
// ai-chat-log.js — Nhật ký MỌI câu hỏi và câu trả lời của chat AI (mỗi ngày một tệp .jsonl).
//
// Mục đích: xem người dùng thật hỏi gì, câu nào không trả lời được hoặc báo sai quyền, rồi đưa lại vào bộ hỏi thử
// (scripts/hoi-thu.js) và bộ câu mẫu. Thư mục ghi: ngoài mã nguồn, qk7-nhat-ky-chat/chat (xem resolveLogDir).
//
// Bảo mật (câu trả lời có thể chứa nội dung tài liệu mật nên không được chép nguyên vào tệp thường):
//  - Cấp hiệu lực của lượt hỏi ≤ 2: mọi nguồn đều cấp 1-2, ghi nguyên văn câu trả lời.
//  - Cấp hiệu lực ≥ 3 (đã mở khoá hoặc hỏi trong tệp): chỉ ghi nguyên văn khi MỌI thẻ trích dẫn đều biết rõ là cấp 1-2
//    và không có thẻ chờ vân tay; còn lại thay bằng "[ẩn: có thể chứa nội dung cấp 3+]" kèm số ký tự.
//  - Câu hỏi luôn ghi nguyên văn (cắt 1000 ký tự); không ghi token, mật khẩu, header, đường dẫn tệp máy chủ.
//  - Ghi lỗi không bao giờ được làm hỏng câu trả lời. QK7_CHAT_LOG=off tắt hẳn. Giữ QK7_CHAT_LOG_DAYS ngày (mặc định 90).
// Tệp nhật ký không nằm trong thư mục web; chưa có API đọc (chỉ quản trị máy chủ đọc trực tiếp hoặc dùng scripts/xem-nhat-ky-chat.js).
// ============================================================
const fs = require('fs');
const path = require('path');

/**
 * Thư mục gốc của nhật ký, dùng được ở mọi nơi (đổi nhánh git, bản sao, máy chủ tạm đều ghi về CÙNG MỘT chỗ).
 * Ưu tiên: biến QK7_QUESTION_LOG_DIR; thư mục "qk7-nhat-ky-chat" cạnh thư mục dự án; backend/logs.
 */
function resolveLogDir(env = process.env) {
  const candidates = [
    env.QK7_QUESTION_LOG_DIR,
    path.join(path.dirname(path.resolve(__dirname, '..', '..')), 'qk7-nhat-ky-chat'),
    path.join(__dirname, '..', 'logs'),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch { /* thử nơi kế tiếp */ }
  }
  return null;
}

const MAX_Q = 1000;
const MAX_A = 4000;
const HIDDEN = '[ẩn: có thể chứa nội dung cấp 3+]';
const REFUSE_RE = /(không có trong các văn bản|chưa tìm thấy đủ bằng chứng|không đủ (dữ liệu|thông tin|căn cứ)|không tìm thấy|chưa trả lời được|không có thông tin)/i;
const OVERRIGHT_RE = /(vượt (quá )?(cấp|quyền|thẩm quyền)|không thuộc (phạm vi|thẩm quyền)|ngoài (phạm vi|thẩm quyền)|không có quyền|chưa được mở khoá|xác thực vân tay)/i;

const enabled = () => String(process.env.QK7_CHAT_LOG || '').toLowerCase() !== 'off';
const keepDays = () => Math.max(1, Number(process.env.QK7_CHAT_LOG_DAYS) || 90);
const dayOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let dirCache = null; let lastPrune = 0;
function logDir() {
  if (dirCache && dirCache.base === (process.env.QK7_QUESTION_LOG_DIR || '')) return dirCache.dir;
  const base = resolveLogDir();
  if (!base) return null;
  const dir = path.join(base, 'chat');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { return null; }
  dirCache = { base: process.env.QK7_QUESTION_LOG_DIR || '', dir };
  return dir;
}

/** Xoá tệp quá hạn giữ (chạy tối đa mỗi 6 giờ). */
function prune(dir) {
  if (Date.now() - lastPrune < 6 * 3600 * 1000) return;
  lastPrune = Date.now();
  const limit = Date.now() - keepDays() * 86400 * 1000;
  fs.readdir(dir, (err, names) => {
    if (err) return;
    for (const n of names) {
      const m = n.match(/^(?:chat|bao-sai)-(\d{4}-\d{2}-\d{2})\.jsonl$/);
      if (!m) continue;
      const t = Date.parse(m[1]);
      if (t && t < limit) fs.unlink(path.join(dir, n), () => {});
    }
  });
}

const levelOf = (c) => { const m = String(c?.security_level_name || c?.security_level || '').match(/([1-5])/); return m ? Number(m[1]) : null; };

/** Dựng bản ghi từ một lượt hỏi/đáp (hàm thuần, dễ thử). */
function buildEntry({ req, body, effectiveClearance, fileId, status, ms }) {
  const q = String(req?.body?.query || '').slice(0, MAX_Q);
  const answer = typeof body?.answer === 'string' ? body.answer : '';
  const cites = Array.isArray(body?.citations) ? body.citations : [];
  const eff = Number(effectiveClearance) || 1;
  const knownLow = cites.every((c) => { const l = levelOf(c); return l !== null && l <= 2 && !c.requires_biometric; });
  const showAnswer = eff <= 2 || (knownLow && !body?.requires_biometric);
  return {
    ts: new Date().toISOString(),
    user_id: req?.user?.user_id || null,
    cap_that: Number(req?.user?.clearance_level_id) || 1,
    cap_hieu_luc: eff,
    file_id: fileId || null,
    cau_hoi: q,
    tra_loi: status === 200 ? (showAnswer ? answer.slice(0, MAX_A) : `${HIDDEN} (${answer.length} ký tự)`) : null,
    tra_loi_bi_an: status === 200 && !showAnswer,
    duong: body?.retrieval_mode || body?.synthesis_mode || body?.how || (/AI chưa trả lời được lúc này/.test(answer) ? 'sql_fallback' : null),
    ma_http: status,
    ms,
    trich_dan: cites.slice(0, 8).map((c) => ({ file_id: c.file_id, so_hieu: c.document_code || null, trang: c.page || null, cap: levelOf(c), cho_van_tay: Boolean(c.requires_biometric) })),
    cho_van_tay: Boolean(body?.requires_biometric),
    // Dấu hiệu để lọc nhanh các câu cần xem lại
    khong_tra_loi: status === 200 && (REFUSE_RE.test(answer) || (!cites.length && !body?.requires_biometric && answer.length < 40)),
    bao_vuot_quyen: status === 200 && OVERRIGHT_RE.test(answer),
  };
}

function write(entry) {
  if (!enabled()) return;
  try {
    const dir = logDir();
    if (!dir) return;
    fs.appendFile(path.join(dir, `chat-${dayOf()}.jsonl`), `${JSON.stringify(entry)}\n`, () => {});
    prune(dir);
  } catch { /* nhật ký lỗi không được làm hỏng câu trả lời */ }
}

/** Gắn vào response của POST /chat: khi trả xong thì ghi một dòng. effectiveClearance truyền vào sau khi đã tính. */
function attach(req, res, { effectiveClearance, fileId }) {
  if (!enabled()) return;
  const started = Date.now();
  let body = null;
  const json = res.json.bind(res);
  res.json = (b) => { body = b; return json(b); };
  res.on('finish', () => write(buildEntry({ req, body, effectiveClearance, fileId, status: res.statusCode, ms: Date.now() - started })));
}

/**
 * Người dùng bấm "Báo sai". Chỉ ghi câu hỏi và mã văn bản được trích; nội dung trả lời đã có trong nhật ký chat
 * (theo đúng quy tắc che cấp 3+ ở trên) nên không chép lại dữ liệu do trình duyệt gửi lên.
 */
function buildReport({ req }) {
  const cites = Array.isArray(req?.body?.citations) ? req.body.citations : [];
  return {
    ts: new Date().toISOString(),
    user_id: req?.user?.user_id || null,
    cau_hoi: String(req?.body?.query || '').slice(0, MAX_Q),
    trich_dan: cites.slice(0, 8).map((c) => ({ file_id: String(c?.file_id || '').slice(0, 50), trang: Number(c?.page) || null })),
  };
}

function report(req) {
  const dir = logDir();
  if (!dir) return false;
  fs.appendFileSync(path.join(dir, `bao-sai-${dayOf()}.jsonl`), `${JSON.stringify(buildReport({ req }))}\n`);
  return true;
}

module.exports = { buildReport, report, attach, buildEntry, write, logDir, resolveLogDir, HIDDEN };
