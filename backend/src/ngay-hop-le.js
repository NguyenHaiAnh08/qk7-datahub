// Kiểm tra ngày YYYY-MM-DD. Không dùng new Date(v) để kiểm tra: "2026-02-30" tự thành 02/03 mà không báo lỗi.
function kiemTraNgay(v) {
  if (v === undefined || v === null || String(v).trim() === '') return { ok: true, value: null };
  const s = String(v).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const [y, mo, d] = m.slice(1).map(Number);
    const t = new Date(Date.UTC(y, mo - 1, d));
    if (y >= 1900 && t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d) {
      return { ok: true, value: s };
    }
  }
  return { ok: false, value: null, error: `Ngày "${s.slice(0, 40)}" không hợp lệ, cần dạng YYYY-MM-DD` };
}

module.exports = { kiemTraNgay };
