/**
 * ocr-vung-hinh.js — Nhận ra chỗ máy không đọc được (ảnh minh họa, chữ cách điệu, bảng không có thật).
 *
 * Dòng rác được đánh dấu `img: true` trong layout: màn So sánh hiện đúng vùng đó bằng ảnh cắt từ PDF, và chữ rác
 * không nằm trong `content` (kho AI không tra phải). Không xóa gì: chữ máy đọc vẫn ở `t`, người dùng bấm vào gõ lại được.
 */
const VOWEL = /[aeiouy]/i;
const PAGE_JUNK_SHARE = 0.4; // trang mà từ 40% số dòng là rác thì coi là trang nhiều hình, xét chặt hơn
const MIN_ITEMS_FOR_SHARE = 5;

const plain = (word) => word.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd');

/** Từ chữ đáng tin: từ 2 chữ cái, có nguyên âm, không nằm trong danh sách từ lạ của máy đọc */
function goodWords(item) {
  const odd = new Set(item.x || []);
  return (item.t.match(/\p{L}+/gu) || []).filter((w) => w.length > 1 && !odd.has(w) && VOWEL.test(plain(w)));
}

/** Đánh dấu img cho các dòng rác. Trả về layout mới; dòng người đã kiểm được giữ nguyên. */
function markJunk(layout) {
  if (!layout || !Array.isArray(layout.items) || !layout.items.length) return { layout, count: 0 };
  const info = layout.items.map((item) => ({
    good: goodWords(item).length,
    digits: (item.t.match(/\d/g) || []).length,
    letters: (item.t.match(/\p{L}/gu) || []).length,
  }));
  const lines = layout.items.map((item, i) => ({ item, ...info[i] })).filter((l) => !l.item.cell);
  const bare = lines.filter((l) => !l.good && !l.digits).length;
  // trang chữ (biểu mẫu, bảng liệt kê) vẫn có nhiều dòng dài; bìa, trang minh họa thì gần như không
  const rich = lines.filter((l) => l.good >= 3).length;
  const pictorial = lines.length >= MIN_ITEMS_FOR_SHARE && bare / lines.length >= PAGE_JUNK_SHARE && rich / lines.length < 0.15;

  let count = 0;
  const items = layout.items.map((item, i) => {
    const { good, digits, letters } = info[i];
    if (item.ok) return item;
    let junk;
    if (pictorial) junk = digits < 2 && (good === 0 || (good < 2 && letters <= 4));
    // trang chữ bình thường: ô bảng, dòng có số, chữ viết tắt (VN, NV) và số La Mã giữ nguyên
    else junk = !item.cell && !good && !digits && !/(^|\s)([\p{Lu}]{2,5}|[IVXL]+)[.)]?(\s|$)/u.test(item.t);
    if (!junk) return item;
    count += 1;
    return { ...item, img: true };
  });
  return { layout: { ...layout, items }, count, pictorial };
}

const edge = (ch) => ch === undefined || /[\s|]/.test(ch);

function findFrom(text, part, from) {
  let at = text.indexOf(part, from);
  while (at >= 0 && !(edge(text[at - 1]) && edge(text[at + part.length]))) at = text.indexOf(part, at + 1);
  return at;
}

/** Bỏ chữ của các dòng img khỏi chữ trang (dò lần lượt theo thứ tự dòng để không bỏ nhầm chỗ giống nhau). */
function stripJunk(content, layout) {
  const text = String(content || '');
  const cuts = [];
  let cursor = 0;
  for (const item of layout.items) {
    const part = item.t.trim();
    if (!part) continue;
    const at = findFrom(text, part, cursor);
    if (at < 0 || at - cursor > 300) continue;
    if (item.img) cuts.push([at, at + part.length]);
    cursor = at + part.length;
  }
  if (!cuts.length) return text;
  // đánh dấu chỗ cắt bằng \u0000 để biết dòng nào bị đụng tới
  let marked = '';
  let last = 0;
  for (const [a, b] of cuts) {
    marked += `${text.slice(last, a)}\u0000`;
    last = b;
  }
  marked += text.slice(last);
  return marked.split('\n')
    .map((line) => {
      if (!line.includes('\u0000')) return line;
      const rest = line.replace(/\u0000/g, '').replace(/[ \t]{2,}/g, '  ').trim();
      return /[\p{L}\p{N}]/u.test(rest) ? rest : null;
    })
    .filter((line) => line !== null)
    .join('\n');
}

/** @returns {{content: string, layout: object, count: number}} */
function apply(content, layout) {
  const marked = markJunk(layout);
  if (!marked.count) return { content, layout, count: 0 };
  let text = stripJunk(content, marked.layout);
  // trang nhiều hình: chữ trang có thể lệch chữ trong khung, nên bỏ thêm dòng chữ không còn gì đáng tin
  if (marked.pictorial) {
    text = text.split('\n').filter((line) => !line.trim() || line.trim().startsWith('|')
      || goodWords({ t: line }).length || (line.match(/\d/g) || []).length >= 2).join('\n');
  }
  return { content: text, layout: marked.layout, count: marked.count };
}

module.exports = { apply, markJunk, stripJunk };
