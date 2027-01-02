'use strict';
// Khoá nội bộ giữa backend và kho AI (boxchat, cổng 8001).
// Tuỳ chọn: chỉ bật khi đặt biến môi trường AI_INTERNAL_KEY (cùng giá trị ở cả hai phía).
// Khi bật, mọi lời gọi tới kho AI kèm header X-Internal-Key; boxchat từ chối lời gọi thiếu khoá.
function aiHeaders(extra) {
  const h = { ...(extra || {}) };
  const k = process.env.AI_INTERNAL_KEY;
  if (k) h['X-Internal-Key'] = k;
  return h;
}
module.exports = { aiHeaders };
