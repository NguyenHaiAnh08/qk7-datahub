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
  const place = findLine(content, oldText, nth);
  return place && content.slice(0, place.from) + newText + content.slice(place.to);
}

/** Vị trí {from, to} của `oldText` trong `content`, hoặc null. min: tỷ lệ từ khớp tối thiểu. */
function findLine(content, oldText, nth = 0, min = 0.6) {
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
      if (score >= min) found.push({ from, to, score });
    }
  }
  if (!found.length) return null;
  const best = Math.max(...found.map((f) => f.score));
  const places = found.filter((f) => f.score === best).sort((a, b) => a.from - b.from);
  return places[Math.min(nth, places.length - 1)];
}

/**
 * Dòng chỉ còn trên bản dựng: xoá (hoặc đổi thành ký hiệu) được mà không đụng chữ của trang.
 * Đúng khi chữ mới không có chữ, số nào và không từ nào của dòng cũ còn trong chữ trang (rác "——mu" đã được làm sạch).
 */
function overlayOnly(content, oldText, newText) {
  if (/[\p{L}\p{N}]/u.test(newText)) return false;
  const inPage = new Set(words(content).map((t) => t.w.toLowerCase()));
  return words(oldText).every((t) => !/[\p{L}\p{N}]/u.test(t.w) || !inPage.has(t.w.toLowerCase()));
}

/* Ô bảng: chữ của trang ghi bảng theo hàng "| a | b |" (ocr-nang-cao/bang.py to_markdown), ô được định vị bằng tọa độ. */
// OCR gộp mép ở 21 pixel (5,04 point); tọa độ lưu làm tròn 0,1 nên lấy ngưỡng giữa 21 và 22 pixel
const EDGE_GAP = 5.15;
const TOUCH = 4; // point: hai ô cách nhau không quá mức này thì cùng một bảng

const edges = (values) => values.sort((a, b) => a - b).reduce((out, v) => (out.length && v - out[out.length - 1] <= EDGE_GAP ? out : [...out, v]), []);
const slot = (list, v) => list.reduce((at, edge, i) => (edge <= v ? i : at), 0);
const splitRow = (line) => line.trim().split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
const isRule = (line) => /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line);
const joinRow = (cells) => `| ${cells.join(' | ')} |`;

/** Lưới của bảng chứa ô `index`: số cột, chữ từng ô, vị trí của ô đó. */
function tableOf(layout, index) {
  const cells = layout.items.map((item, i) => ({ item, i })).filter((c) => c.item.cell);
  const near = (a, b) => a[0] <= b[2] + TOUCH && b[0] <= a[2] + TOUCH && a[1] <= b[3] + TOUCH && b[1] <= a[3] + TOUCH;
  const group = cells.filter((c) => c.i === index);
  if (!group.length) return null;
  for (let at = 0; at < group.length; at += 1) {
    for (const c of cells) if (!group.includes(c) && near(group[at].item.b, c.item.b)) group.push(c);
  }
  group.sort((a, b) => a.i - b.i);
  const cols = edges(group.map((c) => c.item.b[0]));
  const rows = edges(group.map((c) => c.item.b[1]));
  const grid = rows.map(() => cols.map(() => ''));
  for (const { item } of group) {
    const r = slot(rows, item.b[1]);
    const c = slot(cols, item.b[0]);
    grid[r][c] = `${grid[r][c]} ${item.img ? '' : item.t}`.trim() // vùng hình chưa có chữ trong trang.replace(/\|/g, '\\|');
  }
  const target = layout.items[index];
  return { grid, row: slot(rows, target.b[1]), col: slot(cols, target.b[0]), cols: cols.length };
}

/**
 * Đổi chữ của một ô bảng trong chữ của trang. change(chữ đang có) -> chữ mới.
 * Phải gọi trước khi sửa layout.items[index].t. Trả về chữ trang mới, hoặc null khi không tìm được đúng bảng.
 */
function setCell(content, layout, index, change) {
  const table = tableOf(layout, index);
  if (!table) return null;
  const { grid, row, col, cols } = table;
  const filled = (cells) => cells.some(Boolean);
  const expected = grid.filter((cells, r) => r === 0 || filled(cells));
  const lines = String(content || '').split('\n');
  const tokens = (list) => words(list.join(' ')).map((t) => t.w);
  const wanted = tokens(expected.flat());

  let best = null;
  for (let start = 0; start < lines.length; start += 1) {
    if (!lines[start].trim().startsWith('|')) continue;
    let end = start;
    while (end < lines.length && lines[end].trim().startsWith('|')) end += 1;
    // bỏ dòng ngăn "|---|" và hàng trống (trừ hàng đầu) để khớp với lưới dựng từ layout
    const body = [];
    for (let i = start; i < end; i += 1) {
      if (!isRule(lines[i]) && (i === start || filled(splitRow(lines[i])))) body.push(i);
    }
    if (splitRow(lines[start]).length === cols && body.length === expected.length) {
      const got = tokens(body.flatMap((i) => splitRow(lines[i])));
      const score = wanted.length || got.length ? (2 * common(wanted, got)) / (wanted.length + got.length) : 1;
      if (score >= 0.5 && (!best || score > best.score)) best = { score, body, start };
    }
    start = end - 1;
  }
  if (!best) return null;

  const at = grid.slice(1, row).filter(filled).length + (row ? 1 : 0); // thứ tự của hàng trong các hàng có chữ
  const exists = row === 0 || filled(grid[row]);
  const current = exists ? splitRow(lines[best.body[at]]) : new Array(cols).fill('');
  current[col] = change(current[col].replace(/\\\|/g, '|')).replace(/\|/g, '\\|');
  if (exists) lines[best.body[at]] = joinRow(current);
  else lines.splice(at < best.body.length ? best.body[at] : best.body[best.body.length - 1] + 1, 0, joinRow(current));
  return lines.join('\n');
}

/** Bỏ một dòng chữ (ngoài bảng) khỏi chữ của trang. Trả về chữ mới, hoặc null khi không xác định chắc được. */
function removeLine(content, text, nth = 0) {
  // che các hàng bảng để không bỏ nhầm chữ trong ô
  const masked = String(content || '').split('\n').map((line) => (line.trim().startsWith('|') ? '|'.repeat(line.length) : line)).join('\n');
  const place = findLine(masked, text, nth, 0.8);
  if (!place) return overlayOnly(masked, text, '') ? content : null;
  const start = content.lastIndexOf('\n', place.from - 1) + 1;
  const stop = content.indexOf('\n', place.to);
  const end = stop < 0 ? content.length : stop;
  const rest = `${content.slice(start, place.from)}${content.slice(place.to, end)}`.replace(/ {2,}/g, ' ').trim();
  if (/[\p{L}\p{N}]/u.test(rest)) return content.slice(0, start) + rest + content.slice(end);
  return content.slice(0, start) + content.slice(Math.min(content.length, end + 1));
}

const charCount = (text) => text.replace(/\s+/g, '').length;

/**
 * Chuyển các dòng nằm ngoài ô vào ô `to`. Sửa trực tiếp layout (bỏ các dòng đó).
 * sources: vị trí trong layout.items. Trả về chữ trang mới, hoặc null khi không xác định chắc được vị trí.
 */
function moveIntoCell(content, layout, sources, to) {
  const target = layout.items[to];
  const moving = [...sources].sort((a, b) => a - b).map((i) => ({ i, item: layout.items[i] }));
  if (!target?.cell || !moving.length || moving.some((m) => !m.item || m.item.cell || m.item.img)) return null;
  const clean = (t) => t.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  const middle = (b) => (b[1] + b[3]) / 2;
  const before = moving.filter((m) => middle(m.item.b) < middle(target.b)).map((m) => clean(m.item.t)).filter(Boolean);
  const after = moving.filter((m) => middle(m.item.b) >= middle(target.b)).map((m) => clean(m.item.t)).filter(Boolean);
  const join = (old) => [...before, old, ...after].filter(Boolean).join(' ');

  let text = content;
  for (const { i, item } of [...moving].reverse()) {
    if (!clean(item.t)) continue;
    text = removeLine(text, item.t, layout.items.slice(0, i).filter((x) => !x.cell && x.t === item.t).length);
    if (text === null) return null;
  }
  text = setCell(text, layout, to, join);
  if (text === null) return null;

  if (target.img) { // ô đang hiện ảnh cắt: từ giờ hiện chữ, chữ máy đoán trong ảnh không dùng
    target.o = target.o ?? target.t;
    target.t = '';
    delete target.img;
  }
  const counts = [...before, target.t, ...after].filter(Boolean).map(charCount);
  target.o = target.o ?? target.t;
  target.t = join(target.t);
  if (counts.length > 1) target.n = counts;
  else delete target.n;
  delete target.k;
  delete target.x;
  target.ok = true;
  layout.items = layout.items.filter((_, i) => !sources.includes(i));
  return text;
}

module.exports = { replaceLine, overlayOnly, setCell, removeLine, moveIntoCell };
