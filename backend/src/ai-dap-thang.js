// Đáp thẳng câu "ai / cơ quan nào / ngày nào" bằng cách điền vào chỗ trống, không gọi model:
// văn bản có câu trùng liền mạch với lời hỏi, chỉ khác đúng chỗ được hỏi ("… do [cơ quan nào] ban hành" ↔ "… do Bộ X ban hành").
// Chỉ trả khi mọi câu khớp trong văn bản đều cho CÙNG một đáp án; còn mơ hồ thì để đường khác.
const { foldText } = require('./doc-code');

const HOI = [
  'co quan don vi nao', 'co quan nao', 'don vi nao', 'cap nao', 'chuc danh nao', 'luc luong nao', 'to chuc nao', 'nguoi nao',
  'ngay thang nam nao', 'ngay nao',
].map((x) => x.split(' '));
const MIN_CTX = 5;      // số chữ liền nhau phải trùng
const MAX_SPAN = 15;    // đáp án dài hơn thế thì không còn là "điền một chỗ"
const MIN_COVER = 0.7;  // phần chữ của câu hỏi phải có trong câu nguồn
// Đáp án kiểu "cơ quan này", "đơn vị đó" không cho người đọc biết gì
const TRONG = /(?:^| )(?:nay|do|neu tren|noi tren|tuong ung)(?: |$)/;

function tokens(text) {
  const out = [];
  for (const m of String(text || '').normalize('NFC').matchAll(/[\p{L}\p{N}]+/gu)) out.push({ f: foldText(m[0]), from: m.index, to: m.index + m[0].length });
  return out;
}
const indexOfRun = (hay, run, start = 0) => {
  for (let i = start; i + run.length <= hay.length; i++) if (run.every((w, k) => hay[i + k] === w)) return i;
  return -1;
};

function splitQuestion(question) {
  const q = tokens(question).map((t) => t.f);
  for (const h of HOI) {
    const at = indexOfRun(q, h);
    if (at >= 0) return { left: q.slice(0, at), right: q.slice(at + h.length), all: q.filter((_, i) => i < at || i >= at + h.length), date: h[0] === 'ngay' };
  }
  return null;
}

/** @returns {null | {answer: string, sentence: object}} */
function dapThang(question, sentences) {
  const p = splitQuestion(question);
  if (!p) return null;
  const found = new Map();
  for (const s of sentences) {
    const raw = String(s.text || '').normalize('NFC');
    const t = tokens(raw), f = t.map((x) => x.f);
    let from = -1, to = -1; // [from, to) là các chữ điền vào chỗ trống
    // Có lời đứng trước chỗ hỏi: tìm đuôi dài nhất của nó trong câu nguồn
    for (let n = p.left.length; n >= MIN_CTX && from < 0; n--) {
      const at = indexOfRun(f, p.left.slice(-n));
      if (at < 0) continue;
      from = at + n;
      const tail = p.right.slice(0, 2);
      if (tail.length) to = indexOfRun(f, tail, from + 1);
      else { to = from + 1; while (to < t.length && !/[.,;:()\n]/.test(raw.slice(t[to - 1].to, t[to].from))) to++; }
    }
    // Chỗ hỏi đứng đầu câu ("Cơ quan nào chịu trách nhiệm…"): đáp án là phần đứng trước đúng lời đó trong cùng mệnh đề
    if (from < 0 && p.left.length < MIN_CTX && p.right.length >= MIN_CTX) {
      let n = p.right.length, at = -1;
      for (; n >= MIN_CTX && at < 0; n--) at = indexOfRun(f, p.right.slice(0, n));
      if (at > 0) {
        to = at; from = at - 1;
        // lùi tới đầu mệnh đề; dấu phẩy không cắt ("cơ quan, tổ chức, cá nhân có liên quan" là một chủ thể, dài quá thì bỏ)
        while (from > 0 && !/[.;:\n]/.test(raw.slice(t[from - 1].to, t[from].from))) from--;
      }
    }
    if (from < 0 || to <= from || to - from > MAX_SPAN || to > t.length) continue;
    const span = f.slice(from, to).join(' ');
    if (TRONG.test(span) || /^(?:theo|quy dinh|tai) /.test(span) || (p.date && !/\d/.test(span))) continue;
    const have = new Set(f);
    if (p.all.filter((w) => have.has(w)).length / (p.all.length || 1) < MIN_COVER) continue;
    const answer = raw.slice(t[from].from, t[to - 1].to).replace(/\s+/g, ' ');
    if (!found.has(span)) found.set(span, { answer, sentence: s });
  }
  return found.size === 1 ? [...found.values()][0] : null;
}

module.exports = { dapThang, splitQuestion };
