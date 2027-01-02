// ============================================================
// text-clean.js — Làm sạch văn bản OCR trước khi đẩy lên kho AI (bản gốc trong SQL không đổi)
// ============================================================

const MIN_REPEAT = 6; // từ láy thật ("song song", "tiên tiến") chỉ lặp 2 lần; cột biểu mẫu thật lặp tối đa ~4-5 lần
const MAX_UNIT = 3;   // đơn vị lặp tối đa 3 từ ("Thân nhân", "thi thi thi")

const isWord = (w) => /^\p{L}{2,}$/u.test(w); // từ chữ, từ 2 chữ cái; số, dấu chấm, gạch, "=" không tính

// Gập đoạn từ/cụm từ chữ lặp liên tiếp từ MIN_REPEAT lần trở lên về một lần. So sánh có dấu, không phân biệt hoa thường.
// Chỉ viết lại những dòng có chỗ gập; dòng khác giữ nguyên từng ký tự.
function collapseRepeats(text, minRepeat = MIN_REPEAT) {
  if (!text) return { text: text || '', collapsed: 0 };
  let collapsed = 0;
  const lines = String(text).split('\n').map((line) => {
    if (line.length < minRepeat * 2) return line;
    const tokens = line.split(/\s+/).filter(Boolean);
    if (tokens.length < minRepeat) return line;
    const keys = tokens.map((t) => t.normalize('NFC').toLowerCase());
    const out = [];
    let changed = false;
    let i = 0;
    while (i < tokens.length) {
      let hit = false;
      for (let u = 1; u <= MAX_UNIT && !hit; u++) {
        if (i + u * minRepeat > tokens.length) break;
        if (!tokens.slice(i, i + u).every(isWord)) continue;
        let rep = 1;
        while (i + (rep + 1) * u <= tokens.length
          && keys.slice(i, i + u).every((k, j) => k === keys[i + rep * u + j])) rep++;
        if (rep >= minRepeat) {
          out.push(...tokens.slice(i, i + u));
          i += rep * u;
          hit = true;
          changed = true;
          collapsed += 1;
        }
      }
      if (!hit) { out.push(tokens[i]); i++; }
    }
    return changed ? out.join(' ') : line;
  });
  return { text: lines.join('\n'), collapsed };
}

module.exports = { collapseRepeats, MIN_REPEAT };
