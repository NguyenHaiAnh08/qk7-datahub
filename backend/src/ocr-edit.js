/* Sửa tay chữ OCR: thay đúng đoạn tương ứng trong chữ của trang (DOCUMENT_PAGE.content).
   Chữ của trang và chữ từng dòng được sửa dấu riêng nên có thể lệch nhau vài từ, vì vậy dò gần đúng theo từ. */

// Khoá so sánh bỏ gạch, dấu câu ở hai đầu từ ("——mu" khớp "mu"): chữ của trang đã được làm sạch, chữ từng dòng thì còn nguyên rác
const core = (token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || token;
const words = (text) => [...String(text).matchAll(/[^\s|]+/g)].map((m) => ({ w: core(m[0]), from: m.index, to: m.index + m[0].length }));

/** Số từ chung theo đúng thứ tự */
function common(a, b) {
  let row = new Array(b.length + 1).fill(0);
  for (const x of a) {
    const next = [0];
    b.forEach((y, j) => next.push(x === y ? row[j] + 1 : Math.max(row[j + 1], next[j])));
    row = next;
  }
  return row[b.length];
}

/**
 * Thay `oldText` bằng `newText` trong `content`. nth: đoạn này là lần xuất hiện thứ mấy (từ 0).
 * Trả về chữ mới, hoặc null khi không xác định chắc được vị trí.
 */
function replaceLine(content, oldText, newText, nth = 0) {
  const target = words(oldText).map((t) => t.w);
  const all = words(content);
  if (!target.length) return null;
  const found = [];
  const n = target.length;
  for (let size = Math.max(1, n - 2); size <= n + 2; size += 1) {
    for (let i = 0; i + size <= all.length; i += 1) {
      const slice = all.slice(i, i + size);
      const from = slice[0].from;
      const to = slice[size - 1].to;
      if (content.slice(from, to).includes('|')) continue; // không được lấn sang ô bảng khác
      const score = (2 * common(target, slice.map((t) => t.w))) / (n + size);
      if (score >= 0.6) found.push({ from, to, score });
    }
  }
  if (!found.length) return null;
  const best = Math.max(...found.map((f) => f.score));
  const places = found.filter((f) => f.score === best).sort((a, b) => a.from - b.from);
  const place = places[Math.min(nth, places.length - 1)];
  return content.slice(0, place.from) + newText + content.slice(place.to);
}

module.exports = { replaceLine };
