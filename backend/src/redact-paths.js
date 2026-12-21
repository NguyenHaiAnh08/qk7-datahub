// ============================================================
// redact-paths.js — Không trả đường dẫn tệp trên máy chủ cho trình duyệt (CLAUDE.md, mục bảo mật).
// Gỡ các khoá đường dẫn khỏi mọi phản hồi JSON, giữ lại phần giao diện thật sự cần:
//   stored_path      → file_module (tên kho: "van-ban-so", "thu-vien-so"… không có đường dẫn)
//   new_stored_path  → has_new_file (có tệp mới hay không)
//   khoá đường dẫn khác (old_/final_stored_path, file_path, abs_path, disk_path) → bỏ hẳn
// Không sửa đối tượng gốc (có thể đang được dùng chỗ khác); chỉ tạo bản sao khi có khoá cần gỡ.
// ============================================================
const STORED = /^(?:[a-z]+_)?stored_path$/;
const OTHER = /^(?:file|abs|absolute|disk)_path$/;

const moduleOf = (p) => String(p || '').replace(/\\/g, '/').split('/')[1] || '';

function redactServerPaths(value, seen = new WeakSet()) {
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    return value.map((v) => redactServerPaths(v, seen));
  }
  if (!value || typeof value !== 'object') return value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value; // Date, Buffer…
  if (seen.has(value)) return value;
  seen.add(value);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (STORED.test(k)) {
      if (k === 'stored_path') { if (!('file_module' in value)) out.file_module = moduleOf(v); }
      else if (k === 'new_stored_path') out.has_new_file = Boolean(v);
      continue;
    }
    if (OTHER.test(k)) continue;
    out[k] = redactServerPaths(v, seen);
  }
  return out;
}

/** Middleware: mọi res.json đi qua redactServerPaths. */
const redactJsonPaths = (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => json(redactServerPaths(body));
  next();
};

module.exports = { redactServerPaths, redactJsonPaths };
