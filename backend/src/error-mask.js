// ============================================================
// error-mask.js — Che thông tin lỗi nội bộ trước khi trả cho người dùng
//
// Vấn đề: nhiều route viết res.status(500).json({ error: e.message }). Thông báo gốc của lỗi hệ thống
// (SQL Server, đường dẫn tệp, JWT, thư viện) có thể lộ tên bảng, tên cột, đường dẫn máy chủ.
//
// Cách làm: áp ở lớp phản hồi chung (res.json) cho MỌI phản hồi 5xx:
//  - 500: thay "error" bằng câu chung + mã sự cố (error_id); xóa các trường chi tiết.
//  - 502/503/504 (dịch vụ AI/OCR không phản hồi): giữ câu "error" thân thiện, chỉ xóa trường chi tiết.
//  - Chi tiết thật được ghi vào nhật ký máy chủ kèm cùng mã, quản trị viên tra theo mã.
// Phản hồi 4xx không bị che (là thông báo nghiệp vụ có chủ đích).
// ============================================================
const crypto = require('crypto');

const GENERIC_MESSAGE = 'Hệ thống gặp sự cố. Vui lòng thử lại sau, hoặc báo quản trị viên kèm mã sự cố.';
const DETAIL_KEYS = ['detail', 'details', 'stack', 'sqlMessage', 'sql', 'reason', 'trace', 'cause'];

function newErrorId() {
  return `ERR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function safeLog(req, status, data, id) {
  try {
    const url = String((req && (req.originalUrl || req.url)) || '').split('?')[0];
    const user = (req && req.user && req.user.user_id) || '-';
    const parts = ['error', 'message', ...DETAIL_KEYS]
      .filter((k) => typeof data[k] === 'string')
      .map((k) => `${k}="${String(data[k]).replace(/\s+/g, ' ').slice(0, 400)}"`);
    console.error(`[LỖI ${id}] ${req && req.method} ${url} (${status}) user=${user} ${parts.join(' ')}`);
  } catch (_) { /* ghi nhật ký không được làm hỏng phản hồi */ }
}

// Trả bản đã che của body nếu là phản hồi lỗi 5xx; ngược lại trả nguyên body.
function maskErrorBody(req, status, data) {
  if (status < 500 || !data || typeof data !== 'object' || Array.isArray(data) || Buffer.isBuffer(data)) return data;
  const leaky = ['error', 'message', ...DETAIL_KEYS].filter((k) => typeof data[k] === 'string');
  if (!leaky.length) return data; // không có chuỗi lỗi nào để lộ (ví dụ chỉ có success:false)
  const id = newErrorId();
  safeLog(req, status, data, id);
  const out = { ...data };
  for (const k of DETAIL_KEYS) delete out[k];
  if (status === 500) {
    out.error = GENERIC_MESSAGE;
    delete out.message;
    if (!out.code) out.code = 'INTERNAL_SERVER_ERROR';
  }
  out.error_id = id;
  return out;
}

// Thông báo cho trình xử lý lỗi chung: 4xx chỉ dùng message khi thư viện đánh dấu an toàn (err.expose).
function publicMessageForHandler(err, status) {
  if (status >= 500) return GENERIC_MESSAGE; // sẽ được maskErrorBody gắn mã sự cố
  if (err && err.expose === true && typeof err.message === 'string') return err.message;
  return 'Yêu cầu không hợp lệ';
}

module.exports = { maskErrorBody, publicMessageForHandler, GENERIC_MESSAGE };
