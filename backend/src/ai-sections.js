// ============================================================
// ai-sections.js — Tìm các mục lớn đánh số La Mã (I., II., III. …) trong chữ OCR của một văn bản.
// Dùng cho câu "mục II là gì", "tài liệu có bao nhiêu mục lớn". Chạy trên chữ đã lưu ở DOCUMENT_PAGE, không cần model.
// Luật cố định, không phụ thuộc nội dung từng văn bản:
//  - chỉ nhận số La Mã hợp lệ từ I đến XX, viết hoa (không nhận C., D., M. của danh sách);
//  - mục phải đi lần lượt I, II, III… (số nhảy lung tung bị bỏ qua: thường là mục lục hoặc phụ lục đánh lại số);
//  - OCR hay đọc hỏng số trên dòng tiêu đề in đậm ("III." thành "HI.", "Hl."): sửa theo bảng nhầm lẫn đã biết;
//  - thiếu đúng một số giữa chuỗi (II rồi IV) mà giữa có đúng một dòng dạng "chữ. TIÊU ĐỀ IN HOA" thì coi đó là số còn thiếu.
// ============================================================

const ROMAN_VALUE = { I: 1, V: 5, X: 10 };
const MAX_SECTION = 20;

/** Số La Mã viết hoa hợp lệ I..XX -> số; không hợp lệ -> 0. */
function romanToInt(text) {
  if (!/^(?:X{0,2})(?:IX|IV|V?I{0,3})$/.test(text) || !text) return 0;
  let total = 0;
  for (let i = 0; i < text.length; i += 1) {
    const v = ROMAN_VALUE[text[i]];
    total += v < (ROMAN_VALUE[text[i + 1]] || 0) ? -v : v;
  }
  return total >= 1 && total <= MAX_SECTION ? total : 0;
}

function intToRoman(n) {
  const table = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let rest = n;
  let out = '';
  for (const [v, s] of table) while (rest >= v) { out += s; rest -= v; }
  return out;
}

// OCR đọc nhầm số La Mã ở dòng tiêu đề đậm: chữ "I" thành "H", "l", "|"
const OCR_ROMAN = { HI: 3, Hl: 3, IIl: 3, Ill: 3, lII: 3, lll: 3, IlI: 3, HII: 3, Il: 2, lI: 2 };

const upperRatio = (s) => {
  const letters = s.match(/\p{L}/gu) || [];
  if (letters.length < 3) return 0;
  return letters.filter((c) => c === c.toUpperCase() && c !== c.toLowerCase()).length / letters.length;
};

/** @returns {null | {kind:'roman'|'fixed'|'gap', n?:number, title:string}} */
function classify(line) {
  const m = String(line).match(/^\s*([A-Za-z|]{1,4})[.)]\s+(\S.{2,150})$/u);
  if (!m) return null;
  const [, head, title] = m;
  const n = romanToInt(head);
  if (n && /^\p{Lu}/u.test(title)) return { kind: 'roman', n, title: title.trim() };
  const fixed = OCR_ROMAN[head];
  if (fixed && upperRatio(title) >= 0.6) return { kind: 'fixed', n: fixed, title: title.trim() };
  // Dòng chữ hoa có dạng đề mục nhưng số bị OCR đọc hỏng không theo bảng
  if (!n && head.length <= 3 && upperRatio(title) >= 0.8 && title.split(/\s+/).length >= 2) return { kind: 'gap', title: title.trim() };
  return null;
}

/**
 * @param {{line:string, page:number}[]} lines  chữ từng dòng kèm số trang (flatLines)
 * @returns {{n:number, roman:string, title:string, index:number, page:number, repaired:boolean}[]}
 */
function findSections(lines) {
  const out = [];
  let gaps = [];
  for (let i = 0; i < lines.length; i += 1) {
    const c = classify(lines[i].line);
    if (!c) continue;
    const last = out.length ? out[out.length - 1].n : 0;
    const add = (n, title, index, repaired) => out.push({ n, roman: intToRoman(n), title, index, page: lines[index].page, repaired });
    if (c.kind === 'gap') {
      if (last) gaps.push({ index: i, title: c.title });
      continue;
    }
    if (c.n === last + 1) {
      add(c.n, c.title, i, c.kind === 'fixed');
      gaps = [];
    } else if (c.n === last + 2 && gaps.length === 1) {
      add(last + 1, gaps[0].title, gaps[0].index, true);
      add(c.n, c.title, i, c.kind === 'fixed');
      gaps = [];
    }
  }
  return out;
}

const END_OF_BODY = /^\s*(?:Nơi nhận|KT\.|TM\.|TL\.|\[Dấu đỏ)/;

/** Chữ của mục thứ k: từ dòng tiêu đề đến trước mục kế tiếp (mục cuối dừng ở Nơi nhận / chữ ký). */
function sectionBody(lines, sections, k, limit) {
  const from = sections[k].index;
  const to = k + 1 < sections.length ? sections[k + 1].index : lines.length;
  const body = [];
  let lastPage = sections[k].page;
  for (let i = from; i < to; i += 1) {
    const { line, page } = lines[i];
    if (i > from && END_OF_BODY.test(line)) break;
    const text = line.trim();
    if (!text || /^\d{1,3}$/.test(text)) continue; // dòng trống, số trang đứng riêng
    body.push(i === from ? `${sections[k].roman}. ${sections[k].title}` : text);
    lastPage = page;
  }
  const joined = body.join('\n');
  return { text: joined.slice(0, limit), cut: joined.length > limit, lastPage };
}

module.exports = { romanToInt, intToRoman, findSections, sectionBody };
