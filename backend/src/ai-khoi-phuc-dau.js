'use strict';
// Khôi phục dấu cho câu hỏi gõ không dấu ("thoi han giay phep" -> "thời hạn giấy phép") MỘT lần ở đầu đường chat,
// để mọi bước sau (từ khoá, vectơ, nhận ý, hỏi model) cùng dùng được. Không gọi model: đếm cụm 1-2-3 từ trong chính kho
// văn bản rồi chọn chuỗi có dấu hợp nhất. Chỉ học từ văn bản cấp 1-2 để từ ngữ của văn bản mật không lộ qua câu khôi phục.
const { foldText } = require('./doc-code');
const { hasDiacritics } = require('./ai-sentence-vec');
const intents = require('./ai-intents.json');

const TTL_MS = 6 * 60 * 60 * 1000;
const BEAM = 12;
const MAX_WORDS = 120;         // câu dài hơn thì để nguyên
const WORD = /[\p{L}\p{M}]+|#/gu;
const SO = '#';                // mọi số và số hiệu tính là cùng một từ: "trong 48 giờ", "nghị định số 10/2025"
const HIEM = 0.01;             // cách viết chiếm dưới 1% so với cách viết phổ biến nhất cùng mặt chữ: coi là lỗi OCR
const START = '^';
// Lời nói thường ngày hầu như không có trong văn bản pháp quy
const LOI_HOI = ('là bao lâu|là bao nhiêu|bao nhiêu ngày|mấy ngày|mất bao lâu|bao giờ|khi nào|lúc nào|ở đâu|là ai|do ai|ai ký|ai phê duyệt|ai chịu trách nhiệm|' +
  'như thế nào|thế nào|ra sao|làm sao|làm gì|cần gì|cần những gì|gồm những gì|gồm những ai|là gì|vì sao|tại sao|có được không|được không|đúng không|có phải không|có đúng không|' +
  'cơ quan nào|đơn vị nào|đối tượng nào|văn bản nào|nghị định nào|thông tư nào|trường hợp nào|điều nào|khoản nào|ngày nào|mức nào|loại nào|những ai|những gì|' +
  'cho tôi hỏi|cho mình hỏi|tôi muốn hỏi|tôi muốn biết|xin hỏi|cho biết|hãy cho biết|giúp tôi|nhờ đồng chí|thì sao|vậy thì|thì phải|phải làm gì|phải nộp|nộp ở đâu|nộp cho ai|' +
  'xin cấp|muốn xin|bị mất|bị hỏng|hết hạn|nghỉ hưu thì|được hưởng gì|được bao nhiêu|tối đa bao nhiêu|tối thiểu bao nhiêu|nhỉ|ạ|nhé|vậy|tóm tắt|nói về gì|ý chính|liệt kê|' +
  'khái quát|khái quát nội dung|sơ lược|sơ lược nội dung|là về cái gì|là về việc gì|ra đời|ra khi nào|ra ngày nào|ra hồi nào|hồi nào|hồi nào thế|từ hồi nào|từ bao giờ|lâu chưa|nói gì|nói về cái gì|về cái gì|cái gì|cái gì vậy|cái gì thế|cái này|cái đó|cái nào|cái|' +
  'ai kí|ai kí cái|ai ký cái|kí|kí cái|ký cái|người kí|do ai kí|kí ngày nào|cái nghị định|cái thông tư|cái quyết định|cái công văn|cái văn bản|cái kế hoạch|điểm gì đáng chú ý|có gì đáng chú ý|cần lưu ý gì|' +
  'áp dụng cho ai|áp dụng với ai|bắt đầu áp dụng|thay cho văn bản nào|văn bản cũ|văn bản cũ nào|văn bản hợp nhất|đọc văn bản nào|xem văn bản nào|muốn xem|tìm giúp|tìm giúp tôi|' +
  'trong bao nhiêu|trong bao lâu|có mấy|mấy năm|mấy loại|mấy người|hai|hai người|hai bên|còn|còn lại|còn hiệu lực|sẽ|sẽ được|sẽ bị|đã|đang|đang làm|đang xây dựng|đang chuẩn bị|đang cần|' +
  'tôi|tôi đang|tôi cần|tôi cần biết|tôi là|mình|mình cần|chúng tôi|chúng tôi cần|anh|anh ấy|anh ấy cần|anh ấy là|chị|chị ấy|chị ấy cần|ông ấy|em|họ|họ cần|họ cần biết|họ hỏi|họ muốn|họ phải|' +
  'cần|cần biết|cần làm|cần phải|cần nộp|cần tìm|cần xác định|muốn|muốn biết|muốn hỏi|để làm gì|để biết|để hoàn thành|để|nó|của nó|này|đó|ấy|nếu|nếu bị|nếu không|thì|mà|rồi|với|khác nhau|khác gì|' +
  'một đơn vị|một cán bộ|một sĩ quan|một công ty|công ty đang|đơn vị đang|đơn vị tôi|bên nào|bên kia|một bên|so sánh|so sánh hai quy định|cho tôi biết|hằng tháng|hàng tháng|hàng năm').split('|').filter(Boolean);

const tokens = (text) => String(text || '').normalize('NFC').toLowerCase().match(WORD) || [];
const fold = (w) => foldText(w).toLowerCase();

function buildModel(texts) {
  const one = new Map(), two = new Map(), three = new Map(), forms = new Map(); let total = 0;
  const inc = (m, k, n) => m.set(k, (m.get(k) || 0) + n);
  const learn = (text, weight) => {
    // Không đếm cụm bắc qua dấu câu
    for (const part of String(text || '').replace(/\S*\d[^\s.,;:!?)]*/g, ' # ').split(/[.,;:!?()\n"“”|]+/)) {
      const ws = tokens(part); let a = START, b = START;
      for (const w of ws) {
        total += weight; inc(one, w, weight); inc(two, `${b} ${w}`, weight); inc(three, `${a} ${b} ${w}`, weight);
        if (w === SO) { a = b; b = w; continue; }
        const f = fold(w); let set = forms.get(f); if (!set) forms.set(f, set = new Set()); set.add(w);
        a = b; b = w;
      }
      if (ws.length) { inc(one, START, weight); inc(two, `${START} ${START}`, weight); }
    }
  };
  for (const t of texts) learn(t, 1);
  for (const t of LOI_HOI) learn(t, 20);
  const walk = (v) => { if (typeof v === 'string') learn(v, 3); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(intents);
  for (const [f, set] of forms) {
    const top = Math.max(...[...set].map((w) => one.get(w)));
    forms.set(f, [...set].filter((w) => one.get(w) >= top * HIEM));
  }
  return { one, two, three, forms, total };
}

// Làm trơn: cụm mới gặp vài lần (hay là lỗi OCR) không được lấn át từ phổ biến
const MU2 = 20, MU3 = 6;
function wordScore(m, a, b, w) {
  const p1 = ((m.one.get(w) || 0) + 0.01) / m.total;
  const p2 = ((m.two.get(`${b} ${w}`) || 0) + MU2 * p1) / ((m.one.get(b) || 0) + MU2);
  const p3 = ((m.three.get(`${a} ${b} ${w}`) || 0) + MU3 * p2) / ((m.two.get(`${a} ${b}`) || 0) + MU3);
  return Math.log(p3);
}

// Số hiệu gõ không dấu: "16/2023/nd-cp" -> "16/2023/nđ-cp", "6820/QD-BQP" -> "6820/QĐ-BQP"
const restoreCode = (raw) => (/^[^\p{L}]*\d+\S*\/\S*[a-z]/iu.test(raw)
  ? raw.replace(/(?<![\p{L}])([nq])(d)(?![\p{L}])/giu, (_, x, d) => x + (d === 'D' ? 'Đ' : 'đ')) : raw);

/** Chuỗi đã khôi phục dấu; giữ nguyên số hiệu, số, dấu câu, từ lạ và từ người dùng đã gõ dấu. */
function restoreText(m, question) {
  const text = String(question || '').normalize('NFC');
  const spans = [...text.matchAll(/\S+/gu)];
  if (!spans.length || spans.length > MAX_WORDS) return text;
  let beams = [{ score: 0, a: START, b: START, out: [] }];
  for (const s of spans) {
    const raw = s[0];
    const core = /^([^\p{L}\p{N}]*)([\p{L}\p{M}]+)([^\p{L}\p{N}]*)$/u.exec(raw); // "2021/nd-cp", "10km": không đụng tới
    const lower = core && core[2].toLowerCase();
    const known = core && fold(lower) === lower ? m.forms.get(lower) : null;
    const options = known || [/\d/.test(raw) ? SO : lower || START];
    const next = [];
    for (const h of beams) for (const w of options) {
      let shown = known ? raw : restoreCode(raw);
      if (known) {
        const word = core[2] === lower ? w : core[2] === core[2].toUpperCase() && core[2].length > 1 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1);
        shown = core[1] + word + core[3];
      }
      const cut = core && /[.,;:!?()]/.test(core[3]);
      // Từ lạ không chấm điểm: chấm thì từ đứng trước càng hiếm càng được lợi
      const seen = m.one.has(w);
      next.push({ score: h.score + (seen ? wordScore(m, h.a, h.b, w) : 0), a: cut ? START : h.b, b: cut || !seen ? START : w, out: [...h.out, shown] });
    }
    beams = next.sort((x, y) => y.score - x.score).slice(0, BEAM);
  }
  let i = 0; const best = beams[0].out;
  return text.replace(/\S+/gu, () => best[i++]);
}

const needsRestore = (question) => !hasDiacritics(question) && tokens(question).length >= 2;

let cache = null, loading = null;
async function loadModel(pool) {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.model;
  if (!loading) {
    loading = (async () => {
      const rows = (await pool.request().query(`SELECT s.text FROM DOCUMENT_SENTENCE s JOIN DOCUMENT d ON d.file_id = s.file_id
        WHERE d.deleted_at IS NULL AND d.security_level_id <= 2
        UNION ALL SELECT d.title FROM DOCUMENT d WHERE d.deleted_at IS NULL AND d.security_level_id <= 2`)).recordset || [];
      cache = { at: Date.now(), model: buildModel(rows.map((r) => r.text)) };
      return cache.model;
    })().finally(() => { loading = null; });
  }
  return cache ? cache.model : loading; // hết hạn: dùng bản cũ trong lúc học lại
}

/** Câu đã có dấu, hoặc tắt bằng AI_KHOI_PHUC_DAU=0, hoặc lỗi CSDL: trả lại câu gốc. */
async function restoreDiacritics(pool, question) {
  if (process.env.AI_KHOI_PHUC_DAU === '0' || !needsRestore(question)) return question;
  try { return restoreText(await loadModel(pool), question); }
  catch (err) { console.warn('[AI chat] Khôi phục dấu lỗi, dùng câu gốc:', err.message); return question; }
}

module.exports = { restoreDiacritics, restoreText, buildModel, needsRestore };
