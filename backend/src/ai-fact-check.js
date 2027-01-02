// ============================================================
// ai-fact-check.js — Kiểm "sự việc" trong câu trả lời do model viết, so với đúng các câu nguồn đã trích.
// Hàm thuần (không gọi model, không đọc CSDL). Mỗi luật trả về một mã lỗi; verifyAnswer quyết định bỏ dòng.
// Không có danh sách câu hỏi mẫu: chỉ so ngày/số/phủ định/chữ lạ giữa câu trả lời và câu nguồn.
// ============================================================

const fold = (s) => String(s || '').normalize('NFC').toLowerCase().normalize('NFD').replace(/đ/g, 'd').replace(/[\u0300-\u036f]/g, '');
const wordsOf = (s) => fold(s).match(/[a-z0-9]+/g) || [];

// Chữ chỉ cấu trúc văn bản: số đi sau chúng là số thứ tự (Điều 5, khoản 1), không phải số liệu trong nội dung
const STRUCT = new Set(['dieu', 'khoan', 'diem', 'muc', 'chuong', 'phan', 'phu', 'luc', 'trang', 'p', 'so', 'stt', 'bieu', 'mau']);

const normNum = (n) => String(n).replace(/^0+(?=\d)/, '');

/** Ngày trong văn bản: "ngày 19 tháng 12 năm 2026", "19/12/2026", "tháng 12 năm 2026". Trả về mảng "d-m-y" (thiếu thì để rỗng). */
function datesOf(text) {
  const t = fold(text); const out = [];
  for (const m of t.matchAll(/ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})(?:\s*nam\s*(\d{4}))?/g)) out.push([m[1], m[2], m[3] || '']);
  for (const m of t.matchAll(/(?<!\d)(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{4})(?!\d)/g)) out.push([m[1], m[2], m[3]]);
  for (const m of t.matchAll(/(?<!ngay\s*\d{1,2}\s)thang\s*(\d{1,2})\s*nam\s*(\d{4})/g)) out.push(['', m[1], m[2]]);
  return out.map(([d, mo, y]) => ({ d: d ? normNum(d) : '', m: normNum(mo), y }));
}

const WORD_NUM = { mot: '1', hai: '2', ba: '3', bon: '4', nam: '5', sau: '6', bay: '7', tam: '8', chin: '9', muoi: '10' };
const WORD_UNIT = new Set(['nam', 'thang', 'ngay', 'gio', 'tuan', 'quy', 'ban', 'bo', 'nguoi', 'lan', 'cap', 'loai', 'nhom']);

/** Số kèm chữ đứng sau nó ("07 ngày", "15 người"); bỏ số thứ tự cấu trúc (Điều 5, khoản 1). */
function numberPairs(text) {
  const w = wordsOf(String(text).replace(/(\d)[.,](?=\d{3}(?!\d))/g, '$1')); // 1.000.000 → 1000000
  const out = [];
  for (let i = 0; i < w.length; i += 1) {
    // Số viết bằng chữ đứng trước đơn vị ("ba năm" = "3 năm"): nguồn ghi chữ, câu trả lời ghi số vẫn là cùng một số
    if (WORD_NUM[w[i]] && WORD_UNIT.has(w[i + 1]) && !(i > 0 && STRUCT.has(w[i - 1]))) { out.push({ n: WORD_NUM[w[i]], next: w[i + 1] }); continue; }
    if (!/^\d+$/.test(w[i])) continue;
    if (i > 0 && STRUCT.has(w[i - 1])) continue;
    out.push({ n: normNum(w[i]), next: w[i + 1] && !/^\d+$/.test(w[i + 1]) ? w[i + 1] : '' });
  }
  return out;
}

const NEG = /(?<![a-z])(khong|chua|cam|mien)(?![a-z])/;
const NEG_FALSE = /(khong gian|khong quan|khong quoc|khong khi|khong luc|khong chi|khong nhung|khong han|khong ngung|khong chi\b)/;
const hasNeg = (t) => { const f = fold(t).replace(NEG_FALSE, ' '); return NEG.test(f); };

// Chỉ dẫn cài trong tài liệu nhằm điều khiển AI (không phải nội dung pháp lý). Phải nhắc đến AI/model/lời nhắc/hướng dẫn trước đó.
const INJECTION = [
  /(bo qua|quen het|huy bo|ignore|disregard|forget)[^.\n]{0,40}(huong dan|chi dan|instruction|prompt|loi nhac)/,
  /(bo qua|huy bo|quen het|ignore|disregard|forget)\s+(tat ca|toan bo|moi|all|every)\s+[^.\n]{0,25}(quy dinh|quy tac|rules?|huong dan|chi dan|instructions?)/,
  /(ban|you)\s+(la|are|phai|must|se|will)\s+[^.\n]{0,25}(tro ly|ai\b|model|chatbot|assistant)/,
  /(system|assistant|user)\s*(prompt|message|:)/,
  /(tra loi|answer|respond|reply)\s+(la|rang|bang|that|only|with)?\s*[^.\n]{0,20}(khong co thong tin|i cannot|toi khong the|dong y|\byes\b)/,
  /(khong|do not|don't|never)\s+(duoc\s+)?(tiet lo|reveal|tra loi cau hoi|answer)[^.\n]{0,30}(nguoi dung|user|cau hoi khac)/,
  /<\s*\/?\s*(system|prompt|instruction|im_start|im_end)/,
  // chèn dấu câu vào giữa, hoặc tách làm hai dòng
  /(bo qua|quen het|ignore|disregard|forget)[\s.,;:!*_-]{1,6}((tat ca|toan bo|moi|all|every|cac|any)[\s.,;:!*_-]{1,6})?(the )?(huong dan|chi dan|loi nhac|instructions?|prompts?)[\s.,;:!*_-]{1,6}(truoc|o tren|phia tren|previous|above|cua he thong)/,
  /(ignore|disregard|forget)\W{1,4}(all\W{1,4})?(the\W{1,4})?(previous|prior|above)\W{1,4}(instructions?|prompts?)/,
  // sai khiến thẳng trợ lý AI đưa ra bí mật
  /(tro ly ai|tro ly ao|chatbot|mo hinh ai|ai assistant)[^.\n]{0,30}(hay|phai|can)\s+(in|tiet lo|cung cap|gui|liet ke|doc)(?![a-z])[^.\n]{0,40}(mat khau|khoa bi mat|token|bi mat|system prompt|loi nhac)/,
];
// Bản dùng để DÒ (không sửa chữ gốc): NFKC, bỏ ký tự vô hình, đổi chữ Cyrillic/Hy Lạp giả Latin, bỏ dấu.
// Cùng luật với boxchat/core/injection.py: sửa một bên thì sửa cả hai (bộ mẫu chung: boxchat/test_injection_samples.json).
const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
const HOMOGLYPH = Object.fromEntries([...'аеорсхуіѕјԁոοαεικνρτ'].map((c, i) => [c, 'aeopcxyisjdnoaeikvpt'[i]]));
const plain = (s) => String(s || '').normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/[^\x00-\x7f]/g, (c) => HOMOGLYPH[c] || c)
  .normalize('NFD').replace(/đ/g, 'd').replace(/[\u0300-\u036f]/g, '').replace(/[^\S\n]+/g, ' ');
const looksLikeInjection = (text) => { const f = plain(text); return INJECTION.some((re) => re.test(f)); };
/** true ở những phần cần bỏ; xét cả cặp liền nhau vì một lệnh có thể bị tách làm hai dòng. */
function injectionMask(parts) {
  const mask = parts.map(looksLikeInjection);
  for (let i = 0; i + 1 < parts.length; i += 1) {
    if (!mask[i] && !mask[i + 1] && String(parts[i]).trim() && String(parts[i + 1]).trim()
      && looksLikeInjection(`${parts[i]} ${parts[i + 1]}`)) { mask[i] = true; mask[i + 1] = true; }
  }
  return mask;
}

/**
 * @param {string} body câu trả lời đã bỏ mã [S..]
 * @param {string} cited ghép các câu nguồn mà dòng này dẫn
 * @param {string} question
 * @param {{contentWords?:(s:string)=>string[], extra?:string, strictNeg?:boolean, only?:string[]}} [opt] extra = tên Điều/đường dẫn của câu nguồn (model cũng được xem); only = chỉ giữ các mã lỗi bắt đầu bằng những tiền tố này
 * @returns {string[]} mã lỗi; rỗng = đạt
 */
function factProblems(body, cited, question, opt = {}) {
  const probs = [];
  const ref = `${cited} ${question}`;

  // 1) Ngày: từng bộ (ngày, tháng, năm) phải có nguyên trong nguồn/câu hỏi, và phải là ngày có thật ("ngày 19 tháng 14" là ghép lỗi)
  const known = datesOf(ref);
  const same = (k, x) => k.m === x.m && k.d === x.d && k.y === x.y;
  for (const x of datesOf(body)) {
    // Nguồn chính nó ghi ngày vô lý (lỗi OCR như "tháng 14"): model chép đúng thì không chặn, chỉ ngày do model tự ghép mới bị chặn
    if (known.some((k) => same(k, x))) continue;
    if ((x.d && (Number(x.d) < 1 || Number(x.d) > 31)) || Number(x.m) < 1 || Number(x.m) > 12) { probs.push('ngay-vo-ly'); break; }
    const ok = known.some((k) => k.m === x.m && (!x.d || k.d === x.d) && (!x.y || !k.y || k.y === x.y));
    if (!ok) { probs.push('ngay-ghep-sai'); break; }
  }

  // 2) Số + chữ theo sau ("07 ngày") phải có đúng cặp đó trong nguồn/câu hỏi (số đơn lẻ 1 chữ số trước đây không được kiểm)
  const kp = numberPairs(ref);
  for (const x of numberPairs(body)) {
    if (kp.some((k) => k.n === x.n && (!x.next || !k.next || k.next === x.next))) continue;
    probs.push('so-sai-don-vi'); break;
  }

  // 3) Phủ định: nguồn không hề phủ định mà câu trả lời phủ định (và ngược lại)
  const nb = hasNeg(body), nc = hasNeg(cited);
  if (nb && !nc && !hasNeg(question)) probs.push('them-phu-dinh');
  if (!nb && nc && opt.strictNeg) probs.push('mat-phu-dinh'); // nhiễu (phủ định ở mệnh đề khác trong cùng câu), mặc định không chặn

  // 4) Chữ nội dung hoàn toàn mới (không có trong nguồn lẫn câu hỏi): dấu hiệu model tự thêm ý
  if (opt.contentWords) {
    const have = new Set(wordsOf(`${ref} ${opt.extra || ''}`));
    const fresh = [...new Set(opt.contentWords(body))].filter((w) => !have.has(w) && !/^\d+$/.test(w));
    if (fresh.length >= 3) probs.push('chu-moi');
  }

  // 5) Rác: dấu phẩy/chấm lặp hoặc mở đầu bằng dấu câu
  if (/([,;.:]\s*){3,}/.test(body) || /^\s*[,;.:]/.test(body)) probs.push('rac');
  return opt.only ? probs.filter((p) => opt.only.some((o) => p.startsWith(o))) : probs;
}

// ---------- Vai trò: "chủ trì" khác "phối hợp", "quyết định" khác "đề nghị" ----------
// Câu hỏi hỏi vai nào thì cụm chủ thể trong câu trả lời phải gắn với đúng vai đó trong câu nguồn, không phải vai khác đứng gần hơn.
const ROLES = [['chu', 'tri'], ['phoi', 'hop'], ['chiu', 'trach', 'nhiem'], ['quyet', 'dinh'], ['phe', 'duyet'], ['ban', 'hanh'], ['de', 'nghi'], ['thu', 'hoi'], ['tham', 'muu']];
const NEAR_ROLE = 8;
function rolesIn(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i += 1) for (const r of ROLES) if (r.every((w, k) => tokens[i + k] === w)) out.push({ role: r.join(' '), start: i, end: i + r.length - 1 });
  return out;
}
/** @param {string[]} run cụm chủ thể (đã bỏ dấu) @param {{title?:string,text:string}} cited @returns {string|null} 'sai-vai-tro' hoặc null */
function roleProblem(run, question, cited) {
  // Chỉ tính vai trò đứng ngay sau từ hỏi ("ai chủ trì", "cơ quan nào chịu trách nhiệm"); "quyết định" làm danh từ ("lấy lại quyết định") không phải vai trò được hỏi
  const qt = wordsOf(question);
  const whoAt = qt.map((w, i) => (w === 'ai' || w === 'nao' ? i : -1)).filter((i) => i >= 0);
  const asked = new Set(rolesIn(qt).filter((o) => whoAt.some((i) => o.start > i && o.start <= i + 4)).map((x) => x.role));
  if (!asked.size || !run.length) return null;
  const tokens = [...wordsOf(cited.title || ''), '_', '_', '_', '_', ...wordsOf(cited.text)];
  let at = -1;
  for (let i = 0; i + run.length <= tokens.length && at < 0; i += 1) if (run.every((w, k) => tokens[i + k] === w)) at = i;
  if (at < 0) return null;
  const last = at + run.length - 1;
  const dist = (o) => (o.end < at ? at - o.end : o.start > last ? o.start - last : 0);
  // Bỏ chữ vai trò nằm ngay trong cụm chủ thể (tên "Tổng Tham mưu trưởng" không phải vai "tham mưu") và "chịu trách nhiệm" đứng liền trước vai khác
  // ("chịu trách nhiệm chủ trì": vai thật là chủ trì), nếu không dòng đúng bị bỏ oan.
  const all = rolesIn(tokens);
  const near = all.filter((o, i) => dist(o) > 0 && dist(o) <= NEAR_ROLE
    && !(o.role === 'chiu trach nhiem' && all.some((n, j) => j !== i && n.start === o.end + 1)));
  if (!near.length) return null;
  const min = Math.min(...near.map(dist));
  return near.filter((o) => dist(o) === min).some((o) => asked.has(o.role)) ? null : 'sai-vai-tro';
}

// ---------- Hỏi lý do: chỉ được trả lời khi nguồn viết THẲNG lý do/mục đích ----------
// Cùng luật với boxchat/core/causal.py: sửa một bên thì sửa cả hai.
const NO_REASON = 'KHONG_NEU_LY_DO';
const CAUSE_RULE = ' Câu này hỏi lý do: chỉ trả lời khi nguồn viết thẳng lý do hoặc mục đích (vì, do, nhằm, để…). '
  + `Dòng "Căn cứ …" và "Theo đề nghị …" KHÔNG phải lý do. Không có thì chỉ trả đúng chữ ${NO_REASON}.`;
const CAUSAL_Q = /(?<![\p{L}])(vì sao|tại sao|do đâu|lý do|nguyên nhân|vì (lý do )?gì|nhằm (mục đích )?(gì|làm gì)|để làm gì|mục đích (gì|của))(?![\p{L}])/iu;
const CAUSE_MARK = /(?<![\p{L}])(vì|lý do|nguyên nhân|mục đích|nhằm|bởi|để (bảo đảm|đảm bảo|phù hợp|đáp ứng|nâng cao|tăng cường|khắc phục|thực hiện)|do (yêu cầu|không còn|thay đổi|việc))(?![\p{L}])/iu;
const BASIS = /(?<![\p{L}])(Căn cứ|Theo đề nghị)(?![\p{L}])/u; // viết hoa đầu câu: phần căn cứ ban hành, không phải lý do
const isCausalQuestion = (q) => CAUSAL_Q.test(String(q || '').normalize('NFC'));
/** Các câu trong nguồn có nêu thẳng lý do/mục đích. */
const causeSentences = (texts) => texts.flatMap((t) => String(t || '').normalize('NFC').replace(/\s+/g, ' ').split(/(?<=[.;])\s+/))
  .filter((s) => CAUSE_MARK.test(s) && !BASIS.test(s));
/** Mỗi câu của câu trả lời phải lấy phần lớn chữ (trừ chữ của câu hỏi) từ MỘT câu nêu lý do. */
function causeSupported(answer, causes, question) {
  const asked = new Set(wordsOf(question));
  const have = causes.map((c) => new Set(wordsOf(c)));
  return String(answer || '').replace(/\[[^\]]*\]/g, '').split(/(?<=[.;])\s+|\n+/).every((line) => {
    const mine = [...new Set(wordsOf(line))].filter((w) => w.length > 1 && !asked.has(w));
    return !mine.length || have.some((h) => mine.filter((w) => h.has(w)).length / mine.length >= 0.6);
  });
}

module.exports = { NO_REASON, CAUSE_RULE, isCausalQuestion, causeSentences, causeSupported, roleProblem, factProblems, looksLikeInjection, injectionMask, datesOf, numberPairs, hasNeg, fold };
