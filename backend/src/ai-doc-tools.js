// ============================================================
// ai-doc-tools.js — Việc chắc chắn thì làm bằng mã, không để model nhỏ đoán:
// so khớp không dấu, lọc hàng trong bảng, tách câu hỏi hai vế, chọn đoạn cho văn bản dài, kiểm lại số trong câu trả lời.
// Ý tưởng tham khảo dự án "Trợ lý văn thư" của đồng nghiệp (nhánh s0n9), viết lại cho bot này.
// ============================================================
const { catDoan, O_NGHI_NGO } = require('./bang-markdown');
const { foldText } = require('./doc-code');

/** Chữ không dấu, bỏ mọi ký tự ngăn cách: OCR sai dấu hay dính chữ ("NGUYỄNVĂN") vẫn khớp. */
const squash = (text) => foldText(text).replace(/[^a-z0-9]/g, '');
const wordsOf = (text) => foldText(text).split(/[^a-z0-9]+/).filter(Boolean);

// ── Bảng ─────────────────────────────────────────────────────
const cellsOf = (line) => line.split('|').slice(1, -1).map((c) => c.trim());

/** Bảng dạng "| a | b |" trong chữ đã lưu của các trang. */
function parseTables(pages) {
  const tables = [];
  for (const p of pages) {
    let table = null;
    for (const raw of String(p.content || '').normalize('NFC').split(/\r?\n/)) {
      let line = raw.trim();
      // Dòng tiêu đề đã lưu có khi thiếu dấu "|" đầu: "TT | Họ và tên | … |"
      if (!line.startsWith('|') && line.endsWith('|') && line.split('|').length > 3) line = `| ${line}`;
      if (!line.startsWith('|')) { table = null; continue; }
      const cells = cellsOf(line);
      if (cells.every((c) => /^[-: ]*$/.test(c))) continue; // dòng gạch ngang, hàng trống
      if (!table) { table = { page: p.page_no, header: cells, rows: [] }; tables.push(table); } else table.rows.push(cells);
    }
  }
  return tables.filter((t) => t.rows.length);
}

const LIST_RE = /(?<![a-z])(ai|nhung ai|nguoi nao|dong chi nao|liet ke|danh sach|bao nhieu nguoi|may nguoi)(?![a-z])/;
// "ai ký / ai phê duyệt …" là hỏi người khác, không phải lọc người trong bảng
const OTHER_ASK_RE = /(?<![a-z])(ky|phe duyet|ban hanh|chiu trach nhiem)(?![a-z])/;
// Cách hỏi thường gặp -> chữ trên tiêu đề cột
const COLUMN_WORDS = [
  [/so giay phep|so chung chi|so gphn|so cchn/, /gphn|cchn|giay phep/],
  [/ngay cap/, /ngay cap/], [/noi cap/, /noi cap/], [/don vi|cong tac o dau|lam o dau/, /don vi/],
  [/pham vi/, /pham vi/], [/ly do/, /ly do/], [/chuc danh|chuyen mon gi/, /chuc danh/],
];

/** Hàng khớp điều kiện nêu trong câu hỏi: mỗi cột khớp thu hẹp thêm. Giá trị chung cho mọi hàng thì không tính. */
function matchRows(table, question) {
  const asked = squash(question);
  let picked = null;
  table.header.forEach((_, col) => {
    const hit = table.rows.filter((row) => [row[col] || '', ...String(row[col] || '').split('/')]
      .map(squash).some((part) => (part.length >= 8 || /^\d{6,}$/.test(part)) && asked.includes(part)));
    if (!hit.length || (hit.length === table.rows.length && table.rows.length > 1)) return;
    const both = picked ? picked.filter((row) => hit.includes(row)) : hit;
    if (both.length) picked = both;
  });
  return picked || [];
}

// "hóa chất số thứ tự 13", "mục STT 5", "dòng TT 7": tra theo cột số thứ tự, không để model so "13" với "1,3-…" trong tên chất
const ORDINAL_RE = /(?<![a-z0-9])(?:so thu tu|stt|tt|thu tu)\s*(?:so\s*|la\s*)?(\d{1,3})(?![\d.,]*\d)/;
const ORDINAL_HEAD = /^(?:tt|stt|so tt|so thu tu|thu tu)$/;
const MAX_SUBROWS = 6;

/**
 * Hàng có số thứ tự được hỏi, kèm các hàng con (ô số thứ tự để trống: "Ví dụ: …") ngay sau nó.
 * Chỉ trả khi đúng MỘT hàng mang số đó trong toàn văn bản; không có hoặc trùng ở nhiều bảng thì null để đường khác xử lý.
 */
function rowByOrdinal(pages, question) {
  const m = ORDINAL_RE.exec(foldText(question));
  if (!m) return null;
  const want = String(Number(m[1]));
  const hits = [];
  for (const table of parseTables(pages)) {
    if (!ORDINAL_HEAD.test(foldText(table.header[0] || '').replace(/[^a-z ]/g, '').trim())) continue;
    table.rows.forEach((row, i) => { if (String(row[0] || '').replace(/[^\d]/g, '') === want && /\d/.test(row[0])) hits.push({ table, i }); });
  }
  if (hits.length !== 1) return null;
  const { table, i } = hits[0];
  const fmt = (row) => row.map((v, c) => (v && table.header[c] && c > 0 ? `${table.header[c]}: ${v}` : '')).filter(Boolean).join('; ');
  const sub = [];
  for (let k = i + 1; k < table.rows.length && sub.length < MAX_SUBROWS && !String(table.rows[k][0] || '').trim(); k += 1) {
    const t = fmt(table.rows[k]);
    if (t) sub.push(`- ${t}`);
  }
  const head = fmt(table.rows[i]);
  if (!head) return null;
  return { page: table.page, text: [`Mục số thứ tự ${want}: ${head}.`, ...sub].join('\n') };
}

/** Trả lời thẳng từ bảng khi câu hỏi nêu rõ điều kiện; không chắc thì null. */
function tableAnswer(pages, question) {
  const ordinal = rowByOrdinal(pages, question);
  if (ordinal) return ordinal;
  const asked = foldText(question);
  for (const table of parseTables(pages)) {
    const rows = matchRows(table, question);
    if (!rows.length) continue;
    const nameCol = table.header.findIndex((h) => /ho va ten|ho ten/.test(foldText(h)));
    const cols = COLUMN_WORDS.filter(([q]) => q.test(asked))
      .map(([, h]) => table.header.findIndex((title) => h.test(foldText(title)))).filter((c) => c >= 0);
    if (cols.length && rows.length === 1 && cols.every((c) => rows[0][c])) {
      // Hỏi hai ý mà bảng chỉ có một: để model trả lời, đừng trả thiếu
      if (/(?<![a-z])va(?![a-z])/.test(asked) && cols.length < 2) continue;
      const who = nameCol >= 0 ? ` của ${rows[0][nameCol]}` : '';
      return { page: table.page, doubt: rows[0].some((c) => String(c).includes(O_NGHI_NGO)), text: cols.map((c) => `${table.header[c]}${who}: ${rows[0][c]}.`).join('\n') };
    }
    if (nameCol >= 0 && !cols.length && LIST_RE.test(asked) && !OTHER_ASK_RE.test(asked)) {
      const list = rows.map((row, i) => `${i + 1}. ${row[nameCol]}`).join('\n');
      return { page: table.page, text: `Có ${rows.length} người (lọc từ bảng):\n${list}` };
    }
  }
  return null;
}

// ── Câu hỏi hai vế ───────────────────────────────────────────
const ASK_RE = /(?<![a-z])(bao nhieu|may|ai|khi nao|luc nao|ngay nao|nam nao|thang nao|o dau|nhung gi|nhung nao|la gi|gom nhung|ra sao|the nao|nao|gi)(?![a-z])/;
const ANAPHOR_RE = /^(do|chung|no|ho)(?![a-z])/;

/** Chỉ tách ở "và" khi hai bên đều có từ hỏi ("trong nước và thế giới" không tách). */
function splitAsks(question) {
  for (const m of question.matchAll(/\s+và\s+/giu)) {
    const left = question.slice(0, m.index).trim().replace(/\?+$/, '');
    const right = question.slice(m.index + m[0].length).trim().replace(/\?+$/, '').trim();
    if (left && right && ASK_RE.test(foldText(left)) && ASK_RE.test(foldText(right)) && !ANAPHOR_RE.test(foldText(right))) {
      return [`${left}?`, `${right}?`];
    }
  }
  return [question];
}

// ── Văn bản dài: chọn đoạn ───────────────────────────────────
const STOP = new Set('mot cac nhung duoc theo trong nhu cho the hoi gi nao dau cua la va co tai dong chi ve khi thi voi'.split(' '));
const termsOf = (text) => new Set(wordsOf(text).filter((w) => w.length >= 2 && !STOP.has(w)));

/** Tên phần của mỗi trang: văn bản chính, phụ lục, hay biểu mẫu kèm theo. */
function partNames(pages) {
  let part = '';
  return new Map(pages.map((p) => {
    const head = String(p.content || '').normalize('NFC').trim().slice(0, 300);
    const form = head.match(/(?<![\p{L}])BM\s?\.?\s?(\d{2}(?:\.\d{2})?)/u);
    if (form) part = `Biểu mẫu BM${form[1]}`;
    else if (/^(phụ lục)/iu.test(head)) part = 'Phụ lục';
    return [p.page_no, part];
  }));
}

/**
 * Xếp hạng đoạn theo từ khoá và (nếu có) vectơ, lấy trọn đoạn theo thứ hạng đến khi hết chỗ.
 * @returns {Promise<string>} các đoạn đã chọn, theo thứ tự trang, có nhãn phần
 */
async function selectPassages({ pages, question, budget, passages, embed }) {
  const list = passages.map((p) => ({ ...p, text: catDoan(p.text, 1500), terms: termsOf(p.text) }));
  const want = [...termsOf(question)];
  const weight = new Map(want.map((w) => [w, Math.log(1 + list.length / (1 + list.filter((p) => p.terms.has(w)).length))]));
  const score = list.map(() => 0);
  const addRank = (values) => values.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0])
    .forEach(([v, i], rank) => { if (v > 0) score[i] += 1 / (60 + rank); });
  addRank(list.map((p) => want.reduce((sum, w) => sum + (p.terms.has(w) ? weight.get(w) : 0), 0)));
  if (embed) {
    try {
      const vectors = await embed([question, ...list.map((p) => p.text)]);
      addRank(vectors.slice(1).map((v) => v.reduce((sum, x, i) => sum + x * vectors[0][i], 0)));
    } catch { /* Ollama nhúng lỗi: chỉ dùng từ khoá */ }
  }
  const parts = partNames(pages);
  const head = String(pages[0]?.content || '').trim().slice(0, 700); // số hiệu, ngày, tên văn bản
  let spent = head.length;
  const chosen = [];
  for (const [, i] of score.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0])) {
    if (spent + list[i].text.length + 40 > budget) continue;
    spent += list[i].text.length + 40;
    chosen.push(i);
  }
  const body = chosen.sort((a, b) => a - b).map((i) => {
    const part = parts.get(list[i].page);
    return `[Trang ${list[i].page}${part ? ` · ${part}` : ' · Văn bản chính'}]\n${list[i].text}`;
  });
  return [`[Trang ${pages[0]?.page_no || 1} · Phần đầu]\n${head}`, ...body].join('\n\n');
}

// ── Kiểm lại câu trả lời ─────────────────────────────────────
/** Mọi cụm số từ hai chữ số trở lên trong câu trả lời phải có trong chữ đã đưa cho model. */
function inventedNumbers(answer, source) {
  const known = new Set(String(source).match(/\d+/g) || []);
  return (String(answer).match(/\d{2,}/g) || []).filter((n) => !known.has(n));
}

module.exports = { squash, parseTables, matchRows, rowByOrdinal, tableAnswer, splitAsks, partNames, selectPassages, inventedNumbers };
