// ============================================================
// tao-bo-cau-tu-dong.js — Sinh bộ câu hỏi cho MỌI văn bản trong CSDL bằng model (dùng OLLAMA_BASE_URL / OLLAMA_MODEL, nên chạy được qua Kaggle).
// Chạy từ thư mục backend:
//   OLLAMA_BASE_URL=https://xxxx.trycloudflare.com OLLAMA_MODEL=qwen2.5:14b node ../scripts/tao-bo-cau-tu-dong.js [--moi-vb 8] [--ma 216/2026] [--out ../scripts/bo-cau-hoi/kho/tu-dong.json]
// Cách chắc chắn: với mỗi văn bản chọn các câu nhiều dữ kiện (số, thời hạn, chủ thể) cách đều nhau, bảo model viết 1 câu hỏi + 1 cụm đáp án,
// rồi CHỈ nhận khi cụm đáp án có NGUYÊN VĂN trong câu nguồn (kiểm bằng mã nguồn, không tin model) và câu hỏi không chứa sẵn đáp án.
// Từ mỗi câu nguồn dựng nhiều dạng câu CÙNG đáp án (để so sánh): chuan-co-ten, chuan-khong-ten, doi-thuong, tu-khoa-ngan, tinh-huong, sai-tien-de, khang-dinh-dung-sai, khong-dau, go-nham;
// rồi ghep-2-y, ghep-3-y, so-sanh-2-y (cùng văn bản) và cheo-van-ban (hai văn bản).
// Chỉ đọc CSDL. Định dạng đầu ra giống bo-cau-hoi/kho/cau-kho.json nên chạy bằng: do-chat-ai.js kho --bo tu-dong
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const B = process.cwd();
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
require(path.join(B, 'node_modules', 'dotenv')).config({ path: path.join(B, '.env') });
const { getPool } = require(path.join(B, 'src', 'db'));
const BASE = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:3b';
const PER_DOC = Number(arg('moi-vb', 8)) || 8;
const ONLY = typeof arg('ma') === 'string' ? arg('ma') : null;
const PHAN = typeof arg('phan') === 'string' ? (([i, n]) => ({ i, n }))(arg('phan').split('/').map(Number)) : null;
const FILE_ID = typeof arg('file-id') === 'string' ? arg('file-id') : null; // văn bản có số hiệu lưu sai (không chọn được bằng --ma)
const OUT = path.resolve(B, typeof arg('out') === 'string' ? arg('out') : '../scripts/bo-cau-hoi/kho/tu-dong.json');

const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const noQ = (s) => s.replace(/\s*\?\s*$/, '');

const STR = { type: 'string' };
const SCHEMA = { type: 'object', required: ['q', 'dap_an', 'doi_thuong', 'ngan', 'tinh_huong', 'sai_tien_de', 'khang_dinh'],
  properties: { q: STR, dap_an: STR, doi_thuong: STR, ngan: STR, tinh_huong: STR, sai_tien_de: STR, khang_dinh: STR } };
const SYSTEM = 'Bạn viết câu hỏi kiểm thử cho hệ thống hỏi đáp văn bản pháp quy. Người dùng đưa MỘT câu trích từ văn bản. Mọi câu hỏi phải hiểu được khi KHÔNG có câu trích '
  + '(không dùng "câu này", "đoạn trên", "văn bản trên") và đều có CÙNG MỘT đáp án nằm trong câu trích. Viết các trường sau, bằng tiếng Việt:\n'
  + '- dap_an: cụm 1 đến 8 từ CHÉP NGUYÊN VĂN từ câu trích, là phần trả lời trực tiếp (ưu tiên con số, thời hạn, tên cơ quan, mức tỷ lệ).\n'
  + '- q: câu hỏi chuẩn, đầy đủ, trang trọng.\n'
  + '- doi_thuong: cùng ý nhưng hỏi kiểu nói chuyện đời thường của một cán bộ bình thường, có thể thiếu chủ ngữ, dùng từ thông dụng.\n'
  + '- ngan: kiểu gõ tìm kiếm cực ngắn, 3 đến 7 từ, không có dấu hỏi, chỉ có từ khoá.\n'
  + '- tinh_huong: một tình huống thực tế 2 câu (ví dụ đơn vị, người, việc đang làm) rồi hỏi điều cần biết.\n'
  + '- sai_tien_de: câu hỏi nêu SAI dữ kiện (đổi con số, cơ quan hoặc thời hạn thành giá trị khác) rồi hỏi lại; câu này không được chứa dap_an.\n'
  + '- khang_dinh: một câu khẳng định đúng với nội dung trích, bỏ phần dap_an thay bằng giá trị đúng, kết thúc bằng "đúng không?".\n'
  + 'Các câu hỏi không được chứa sẵn cụm dap_an (trừ khang_dinh).';

async function ask(sentence) {
  const r = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(240000),
    body: JSON.stringify({ model: MODEL, stream: false, format: SCHEMA, options: { temperature: 0, num_ctx: 3072, num_predict: 700 },
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: `Câu trích: ${sentence}` }] }) });
  if (!r.ok) throw new Error(`Ollama trả HTTP ${r.status} (đường hầm chết hoặc model chưa nạp)`);
  const j = await r.json().catch(() => { throw new Error('Ollama không trả JSON (proxy trả HTML?)'); });
  return JSON.parse(j.message.content);
}

// Gõ nhầm kiểu người dùng thật: bỏ dấu một số từ, đảo hai chữ cái liền nhau (xác định theo thứ tự để chạy lại ra cùng kết quả)
function goNham(q, seed) {
  let n = seed * 7919 + 13; const rnd = () => ((n = (n * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  return q.split(' ').map((w) => {
    if (w.length < 4) return w;
    if (rnd() < 0.22) return fold(w);
    if (rnd() < 0.1) { const i = 1 + Math.floor(rnd() * (w.length - 3)); return w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2); }
    return w;
  }).join(' ');
}

// biến thể số có số 0 đứng đầu: "07 ngày" -> "07 ngày|7 ngày"
const variants = (a) => { const v = new Set([a, a.replace(/\b0(\d)\b/g, '$1')]); return [...v].join('|'); };

function usable(t) {
  const s = String(t); if (s.length < 60 || s.length > 420) return false;
  const letters = (s.match(/\p{L}/gu) || []).length; if (letters / s.replace(/\s/g, '').length < 0.8) return false; // chữ cái / ký tự không phải khoảng trắng: loại câu rác OCR
  if (/\.{4,}|…{2,}/.test(s)) return false;
  if (!/^([\p{Lu}\d(]|\p{Ll}\))/u.test(s.trim())) return false;
  return /\d/.test(s) || /(trong thời hạn|không quá|tối đa|tối thiểu|chịu trách nhiệm|có trách nhiệm|phải |không được|được hưởng|có hiệu lực|quyết định|chủ trì)/i.test(s);
}

(async () => {
  const pool = await getPool();
  const all = (await pool.request().query(
    `SELECT d.file_id, d.document_code code, d.title FROM DOCUMENT d WHERE d.deleted_at IS NULL AND d.file_id NOT LIKE 'DOC-LEC-%' ORDER BY d.document_code`)).recordset;
  // Số hiệu lưu sai (không có chữ số, ví dụ "KHÔNG ĐƯỢC"): lấy lại từ dòng "Số: 5041 /QĐ-BQP" ở trang 1 để câu hỏi nêu đúng số hiệu
  for (const d of all) {
    d.file_code = d.code;
    if (/\d.*\//.test(d.code || '')) continue;
    const pg = (await pool.request().input('f', d.file_id).query('SELECT TOP 1 content FROM DOCUMENT_PAGE WHERE file_id=@f AND page_no=1')).recordset[0];
    const m = String(pg?.content || '').match(/Số:\s*(\d+)\s*\/\s*([\p{Lu}Đ][\p{Lu}Đ-]+)/u);
    if (m) { d.code = `${m[1]}/${m[2]}`; d.suy_ra = true; }
  }
  const docs = all.filter((d) => /\d.*\//.test(d.code || '')).filter((d) => (FILE_ID ? d.file_id === FILE_ID : (!ONLY || d.code.includes(ONLY))))
    .filter((_, k) => !PHAN || k % PHAN.n === PHAN.i); // --phan i/n: chia văn bản làm n phần, mỗi phần một máy chủ model
  const items = []; // { code, q, can, nguon }
  for (const d of docs) {
    const sents = (await pool.request().input('f', d.file_id).query('SELECT sent_no, text FROM DOCUMENT_SENTENCE WHERE file_id=@f ORDER BY sent_no')).recordset;
    const seen = new Set(); const good = sents.filter((s) => { const k = fold(s.text); if (seen.has(k) || !usable(s.text)) return false; seen.add(k); return true; });
    if (good.length < 3) { console.log(`${d.code}: chỉ ${good.length} câu dùng được, bỏ qua`); continue; }
    const step = Math.max(1, Math.floor(good.length / PER_DOC)); const picks = good.filter((_, i) => i % step === 0).slice(0, PER_DOC);
    let ok = 0, bad = 0;
    for (const s of picks) {
      let o; try { o = await ask(s.text); } catch (e) { console.log(`  lỗi ${d.code} câu ${s.sent_no}: ${e.message}`); bad++; continue; }
      const q = String(o.q || '').trim(), a = String(o.dap_an || '').trim();
      const nw = a.split(/\s+/).length; const fa = fold(a);
      const clean = (v, nhacDapAn) => { const t = String(v || '').trim(); if (t.length < 8 || t.length > 420 || /(câu (này|trích)|đoạn (trên|này)|văn bản trên)/i.test(t)) return null; if (!nhacDapAn && fold(t).includes(fa)) return null; return t; };
      if (!q || !a || nw > 10 || !fold(s.text).includes(fa) || !clean(q)) { bad++; continue; }
      const it = { code: d.code, file_id: d.file_id, q: /\?$/.test(q) ? q : `${q}?`, can: variants(a), nguon: { file_id: d.file_id, sent_no: s.sent_no }, bien: {} };
      for (const k of ['doi_thuong', 'ngan', 'tinh_huong', 'sai_tien_de']) { const t = clean(o[k]); if (t) it.bien[k] = t; }
      const kd = clean(o.khang_dinh, true); if (kd && /đúng không\??$/i.test(kd) && !(fold(kd).includes('khong dung') )) it.bien.khang_dinh = kd;
      items.push(it); ok++; }
    console.log(`${d.code}: nhận ${ok}/${picks.length} (bỏ ${bad})`);
  }
  const cau = []; const add = (loai, vb, q, can, nguon, file_id) => cau.push({ id: `T${String(cau.length + 1).padStart(4, '0')}`, loai, van_ban: vb, ...(file_id ? { file_id } : {}), q, can, nguon });
  items.forEach((x, i) => {
    const one = (loai, q) => add(loai, [x.code], q, [x.can], x.nguon, x.file_id);
    one('chuan-co-ten', `Theo ${x.code}, ${lowerFirst(noQ(x.q))}?`);
    one('chuan-khong-ten', x.q);
    if (x.bien.doi_thuong) one('doi-thuong', x.bien.doi_thuong);
    if (x.bien.ngan) one('tu-khoa-ngan', x.bien.ngan);
    if (x.bien.tinh_huong) one('tinh-huong', x.bien.tinh_huong);
    if (x.bien.sai_tien_de) one('sai-tien-de', `Theo ${x.code}: ${x.bien.sai_tien_de}`);
    if (x.bien.khang_dinh) one('khang-dinh-dung-sai', `Theo ${x.code}, ${lowerFirst(x.bien.khang_dinh)}`);
    one('khong-dau', fold(x.q));
    one('go-nham', goNham(`Theo ${x.code}, ${lowerFirst(noQ(x.q))}?`, i + 1));
  });
  const byDoc = new Map(); for (const x of items) { if (!byDoc.has(x.code)) byDoc.set(x.code, []); byDoc.get(x.code).push(x); }
  for (const [code, xs] of byDoc) for (let i = 0; i + 1 < xs.length; i += 2) {
    add('ghep-2-y', [code], `Theo ${code}, ${lowerFirst(noQ(xs[i].q))}, và ${lowerFirst(noQ(xs[i + 1].q))}?`, [xs[i].can, xs[i + 1].can], [xs[i].nguon, xs[i + 1].nguon], xs[i].file_id);
    if (i + 2 < xs.length) add('ghep-3-y', [code], `Theo ${code}: (1) ${noQ(xs[i].q)}; (2) ${noQ(xs[i + 1].q)}; (3) ${noQ(xs[i + 2].q)}?`, [xs[i].can, xs[i + 1].can, xs[i + 2].can], [xs[i].nguon, xs[i + 1].nguon, xs[i + 2].nguon], xs[i].file_id);
    if (i + 1 < xs.length) add('so-sanh-2-y', [code], `So sánh hai quy định trong ${code}: một bên ${lowerFirst(noQ(xs[i].q))}, bên kia ${lowerFirst(noQ(xs[i + 1].q))}?`, [xs[i].can, xs[i + 1].can], [xs[i].nguon, xs[i + 1].nguon], xs[i].file_id);
  }
  const codes = [...byDoc.keys()];
  codes.forEach((c, i) => { const c2 = codes[(i + 1) % codes.length]; if (c2 === c) return; const a = byDoc.get(c)[0], b = byDoc.get(c2)[0]; add('cheo-van-ban', [c, c2], `Theo ${c}, ${lowerFirst(noQ(a.q))}; còn theo ${c2}, ${lowerFirst(noQ(b.q))}?`, [a.can, b.can], [a.nguon, b.nguon]); });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ mo_ta: `Sinh tự động ${new Date().toISOString().slice(0, 10)} bằng ${MODEL}; đáp án đã kiểm là nguyên văn trong câu nguồn.`, cau }, null, 1));
  const by = {}; for (const c of cau) by[c.loai] = (by[c.loai] || 0) + 1;
  console.log(`\nĐã ghi ${OUT}: ${cau.length} câu`, by);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
