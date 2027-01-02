'use strict';
/**
 * ai-tra-cuu.js: trả lời chắc chắn từ CSDL trước khi gọi model.
 *  - hỏi về chính cuộc hội thoại        - đếm Điều / đếm khoản của một Điều
 *  - hỏi Điều không tồn tại             - một câu hỏi nêu nhiều số hiệu
 * Quyền: mọi văn bản đều lấy qua findDocuments (đã lọc cấp). Cấp 3+ chưa mở khoá thì trả null cho đường cũ xử lý.
 * null = không phải việc của module này, route đi tiếp như cũ. Chỉ đọc CSDL.
 */
const chuan = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

// ---------- 1. Số hiệu ----------
const { foldText } = require('./doc-code');
const { TYPES, findRef } = require('./ai-article');
const LOAI = [
  ['VBHN', 'văn bản hợp nhất|vbhn'], ['TT', 'thông tư|tt'],
  ['NĐ', 'nghị định|nđ'], ['QĐ', 'quyết định|qđ'],
];
/** Mọi số hiệu trong câu hỏi: đầy đủ (166/2025/TT-BQP) hoặc tắt (TT166, thông tư 166). */
function tachSoHieu(cauHoi) {
  let s = chuan(cauHoi);
  const ra = [];
  s = s.replace(/(?<![\p{L}\d\/])\d{1,5}\/(?:\d{4}\/)?\p{L}[\p{L}\d]*(?:-[\p{L}\d]+)*/gu, (m, i) => {
    ra.push({ i, goc: m, day_du: m.toUpperCase() });
    return ' '.repeat(m.length);
  });
  for (const [loai, mau] of LOAI) {
    const re = new RegExp(`(?<![\\p{L}\\d])(?:${mau})\\s*(?:số\\s*)?(\\d{1,5})(?:\\/(\\d{4}))?(?![\\d\\/])`, 'giu');
    s = s.replace(re, (m, so, nam, i) => {
      ra.push({ i, goc: m.trim(), loai, so: String(+so), nam: nam || null });
      return ' '.repeat(m.length);
    });
  }
  return ra.sort((a, b) => a.i - b.i).map(({ i, ...x }) => x);
}

// ---------- 2. Điều ----------
function soDieu(label) {
  const m = /^điều\s+(\d+)\s*(\p{L}?)(?![\p{L}\d])/iu.exec(chuan(label));
  return m ? { so: +m[1], ma: m[1] + m[2].toLowerCase() } : null;
}
const dieuCua = c => soDieu(String(c.path || '').split(' > ').pop()) || soDieu(c.label);
/** Điều được hỏi; bỏ "Điều 45 Luật…" vì là văn bản khác. */
function tachDieu(cauHoi) {
  const s = chuan(cauHoi);
  return [...new Set([...s.matchAll(/(?<!\p{L})điều\s+(\d+)(\p{L}?)(?![\p{L}\d])/giu)]
    .filter(m => !/^\s*(?:của\s+)?(?:bộ\s+luật|luật|pháp\s+lệnh|hiến\s+pháp)/iu.test(s.slice(m.index + m[0].length)))
    .map(m => m[1] + m[2].toLowerCase()))];
}

/** Đếm theo từng phần. dang_tin=false thì đừng trả lời chắc chắn, hãy nêu canh_bao. */
function demDieu(cay) {
  const phan = new Map();
  for (const c of cay) {
    const d = dieuCua(c);
    if (!d) continue;
    const k = c.segment_no ?? 0;
    if (!phan.has(k)) phan.set(k, { segment_no: k, ten: c.segment_name || null, ds: [] });
    phan.get(k).ds.push({ ...d, page_no: c.page_no });
  }
  return [...phan.values()].map(({ ds, ...p }) => {
    const ma = new Set(ds.map(d => d.ma)), so = new Set(ds.map(d => d.so));
    const max = Math.max(...so), thieu = [];
    for (let i = 1; i <= max; i++) if (!so.has(i)) thieu.push(i);
    const trung = [...ma].filter(m => ds.filter(d => d.ma === m).length > 1);
    const dao = ds.some((d, i) => i && d.so < ds[i - 1].so);
    const canh_bao = [];
    if (thieu.length) canh_bao.push(`Thiếu Điều: ${thieu.slice(0, 20).join(', ')}${thieu.length > 20 ? '…' : ''}`);
    if (trung.length) canh_bao.push(`Trùng Điều: ${trung.join(', ')}`);
    if (dao) canh_bao.push('Số Điều không tăng dần, có thể lẫn Điều được trích dẫn');
    return { ...p, page_no: ds[0].page_no, so_lon_nhat: max, so_dieu: ma.size, dang_tin: !canh_bao.length, canh_bao };
  });
}

/** Số khoản của một Điều theo từng phần. */
function demKhoan(cay, ma) {
  const phan = new Map();
  for (const c of cay) {
    const p = String(c.path || '').split(' > ');
    const at = p.findIndex(x => soDieu(x)?.ma === ma);
    if (at < 0) continue;
    const k = c.segment_no ?? 0;
    if (!phan.has(k)) phan.set(k, { segment_no: k, ten: c.segment_name || null, page_no: c.page_no, so: new Set() });
    const m = at === p.length - 2 && /^khoản\s+(\d+)/iu.exec(p[at + 1]);
    if (m) phan.get(k).so.add(+m[1]);
  }
  return [...phan.values()].map(({ so, ...x }) => ({ ...x, so_khoan: so.size, dang_tin: !so.size || Math.max(...so) === so.size }));
}

// ---------- 3. Trả lời ----------
const HOI_DEM_DIEU = /(?:bao nhiêu|mấy|tổng số|số lượng|đếm(?: số)?)\s+(?:các\s+)?điều(?![\p{L}\d])(?!\s+(?:kiện|lệ|động|dưỡng|hành|tra|chỉnh|trị|\d))/iu;
const HOI_DEM_KHOAN = /(?:bao nhiêu|mấy|tổng số|số lượng|đếm(?: số)?)\s+khoản(?!\s+(?:tiền|phí|thu|chi|vay|nợ))(?![\p{L}\d])/iu;
const HOI_HOI_THOAI = /(?:tôi|mình|em|anh)\s+(?:vừa|đã)\s+hỏi\s+(?:những\s+|các\s+)?(?:gì|câu nào)|câu hỏi\s+(?:trước(?: đó)?|vừa rồi|đầu tiên|gần nhất)(?:\s+của (?:tôi|mình))?\s+là\s+(?:gì|câu nào)|(?:tóm tắt|liệt kê|nhắc lại)\s+(?:lại\s+)?(?:cuộc\s+(?:trò chuyện|hội thoại)|các câu (?:tôi )?(?:đã|vừa) hỏi)/iu;

function traLoiHoiThoai(query, history, salutation) {
  if (!HOI_HOI_THOAI.test(chuan(query))) return null;
  const hoi = (history || []).filter(h => h?.role === 'user').map(h => chuan(h.content ?? h.text)).filter(t => t && t !== chuan(query));
  const cat = t => (t.length > 200 ? `${t.slice(0, 200)}…` : t);
  let than;
  if (!hoi.length) than = 'Trong cuộc trò chuyện này chưa có câu hỏi nào trước đó.';
  else if (/đầu tiên/iu.test(query)) than = `Câu hỏi đầu tiên còn lưu trong lượt gần đây: "${cat(hoi[0])}"`;
  else if (/tóm tắt|liệt kê|nhắc lại|những|các/iu.test(query)) than = `Các câu đã hỏi gần đây:\n${hoi.map((t, i) => `${i + 1}. ${cat(t)}`).join('\n')}`;
  else than = `Câu hỏi ngay trước đó: "${cat(hoi[hoi.length - 1])}"`;
  return { answer: `${salutation}\n${than}`, citations: [], requires_biometric: false, how: 'sql_hoi_thoai' };
}

const tenVB = d => d.document_code || d.original_name || d.file_id;
const trichDan = (d, page = 1, snippet = '') => ({
  file_id: d.file_id, document_code: tenVB(d), title: d.title, page: page || 1,
  security_level_name: `Cấp ${d.security_level_id}`, snippet: String(snippet).slice(0, 220), requires_biometric: false,
});
const tenPhan = (p, n) => (n > 1 ? `${p.ten || `Phần ${p.segment_no}`}: ` : '');
async function napCay(pool, sql, fileId) {
  return (await pool.request().input('f', sql.VarChar(50), fileId).query(`
    SELECT seq, segment_no, segment_name, level, label, path, page_no
    FROM DOCUMENT_CLAUSE WHERE file_id = @f ORDER BY seq`)).recordset || [];
}
const chiDieu = cay => cay.filter(c => c.level === 'dieu');

/**
 * Văn bản được hỏi không có trong kho nhưng có thể được dẫn trong văn bản khác: đưa nguyên văn các câu nhắc tới nó, sát câu hỏi nhất trước.
 * Chỉ lấy văn bản người hỏi đang đọc được chữ (cấp 1-2, hoặc đã mở khoá).
 */
async function cauNhacToi({ pool, sql, goc, query, clearance, isUnlocked }) {
  // Lọc trong SQL theo phần số ("47/2021/"), rồi so cả số hiệu đã bỏ dấu: người hỏi gõ "nd-cp" vẫn khớp "NĐ-CP"
  // Chỉ có loại và số ("nghị định 151"): tìm "nghị định (số) 151/…"
  const so = chuan(goc).match(/^[\d\/]+/)?.[0] || goc.match(/(\d+)$/)?.[1]?.replace(/$/, '[/-]'); // có văn bản ghi "56-QĐ/TW"
  if (!so) return [];
  const loai = foldText(goc).match(/^(\D+?) (\d+)$/);
  const khop = loai ? new RegExp(`${loai[1]} (?:so )?${loai[2]}[/-]`) : new RegExp(`(?<!\\d)${foldText(goc).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  const hoiNgay = HOI_NGAY.test(query), coNgay = new RegExp(`${khop.source}\\S* ngay \\d`);
  const rows = (await pool.request().input('clr', sql.Int, clearance).input('s', sql.NVarChar(200), `%${so}%`).query(`
    SELECT TOP 500 s.text, s.page_no, d.file_id, d.document_code, d.original_name, d.title, d.security_level_id
    FROM DOCUMENT_SENTENCE s JOIN DOCUMENT d ON d.file_id = s.file_id
    WHERE d.deleted_at IS NULL AND d.security_level_id <= @clr AND s.text LIKE @s`)).recordset || [];
  const tu = (v) => new Set(foldText(v).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((w) => w.length > 1));
  const can = [...tu(query.replace(goc, ' '))];
  const thay = new Set();
  return rows.filter((r) => (Number(r.security_level_id) <= 2 || isUnlocked(r)) && khop.test(foldText(r.text)))
    .map((r) => { const co = tu(r.text); return { ...r, diem: can.filter((w) => co.has(w)).length + (hoiNgay && coNgay.test(foldText(r.text)) ? 5 : 0) }; })
    .sort((a, b) => b.diem - a.diem)
    .filter((r) => { const k = foldText(r.text).replace(/[^a-z0-9]+/g, ''); if (thay.has(k)) return false; thay.add(k); return true; })
    .slice(0, 3);
}

// Hỏi về chính văn bản đó (ngày, hiệu lực, ai ban hành, sửa đổi), không phải hỏi nội dung một quy định có dẫn tới nó
const HOI_NGAY = /ngày (?:nào|mấy|ban hành|ký|ra đời|có hiệu lực)|(?:khi|hồi|lúc) nào|bao giờ|tháng mấy|năm nào/iu;
const HOI_VE_VAN_BAN = /cơ quan nào ban hành|ai (?:ký|ban hành)|(?:sửa đổi|thay thế|bãi bỏ|bổ sung)|hiệu lực/iu;

/** Cách gọi văn bản người hỏi nêu ("nghị định 151", "52/2025") khi hỏi về chính nó; null khi câu hỏi thuộc dạng khác. */
function gocHoiVeVanBan(query, { ref } = findRef(` ${chuan(query).toLowerCase()} `)) {
  if (!ref || chuan(query).split(' ').length > 40 || !(HOI_NGAY.test(query) || HOI_VE_VAN_BAN.test(query))) return null;
  return goiTen(ref);
}
const goiTen = (ref) => ref?.code?.toUpperCase() || (ref?.mark ? `${TYPES.find(([, m]) => m === ref.mark)[0]} ${ref.number}` : null);

/** Câu trả lời cho số hiệu không có trong kho nhưng được dẫn ở văn bản khác; null khi không văn bản nào nhắc tới. */
async function traLoiNhacToi({ goc, salutation = '', isUnlocked = () => false, ...o }) {
  const nhac = await cauNhacToi({ ...o, goc, isUnlocked }).catch(() => []);
  if (!nhac.length) return null;
  const cat = (t) => (t.length > 700 ? `${t.slice(0, 700)}…` : t);
  return {
    answer: [salutation, `Không tìm thấy ${goc} trong các văn bản đồng chí được xem.`, `Văn bản khác có nhắc tới ${goc}, nguyên văn:`,
      ...nhac.map((r) => `- ${tenVB(r)}: "${cat(chuan(r.text))}" [p.${r.page_no}]`)].filter(Boolean).join('\n'),
    citations: nhac.map((r) => trichDan(r, r.page_no, r.text)), requires_biometric: false, how: 'sql_nhac_toi',
  };
}

/**
 * @param o.findRef, o.refFromHistory, o.findDocuments  từ ai-article.js
 * @param o.articleFromTree                             từ ai-clause.js
 * @param o.answerOne  (query, file_id) => kết quả answerByClauses cho MỘT văn bản
 * @returns {Promise<null | {answer, citations, requires_biometric, how}>}
 */
async function answerStructured(o) {
  const { pool, sql, query, history, clearance, fileId, salutation = '', isUnlocked = () => false, findRef, refFromHistory, findDocuments, articleFromTree, answerOne, maxDocs = 3 } = o;
  const q = chuan(query);
  const hoiThoai = traLoiHoiThoai(q, history, salutation);
  if (hoiThoai) return hoiThoai;

  const demD = HOI_DEM_DIEU.test(q), demK = HOI_DEM_KHOAN.test(q), dieu = tachDieu(q), soHieu = fileId ? [] : tachSoHieu(q);
  if (!demD && !demK && !dieu.length && soHieu.length < 2) return null;

  const muc = [];
  if (fileId) muc.push({ goc: null, ds: await findDocuments({ pool, sql, ref: null, clearance, fileId }) });
  else if (soHieu.length) {
    for (const s of soHieu) {
      const ref = findRef(` ${s.goc.toLowerCase()} `).ref;
      if (!ref) return null;
      muc.push({ goc: s.goc, ds: await findDocuments({ pool, sql, ref, clearance, fileId: null }) });
    }
  } else {
    const ref = refFromHistory(history);
    if (!ref) return null;
    muc.push({ goc: null, ds: await findDocuments({ pool, sql, ref, clearance, fileId: null }) });
  }
  if (muc.some(m => m.ds.length > 1)) return null; // mơ hồ: đường cũ hỏi lại
  const docs = [...new Map(muc.flatMap(m => m.ds).map(d => [String(d.file_id), d])).values()];
  if (docs.some(d => Number(d.security_level_id) >= 3 && !isUnlocked(d))) return null;
  // Một câu cho cả "không có" lẫn "không được xem"
  const vang = muc.filter(m => !m.ds.length).map(m => `Không tìm thấy ${m.goc || 'văn bản đang hỏi'} trong các văn bản đồng chí được xem.`);
  const xong = (dong, citations, how) => ({ answer: [salutation, ...dong, ...vang].filter(Boolean).join('\n'), citations, requires_biometric: false, how });

  if (demD || (demK && dieu.length === 1)) {
    if (!docs.length) return xong([], [], 'sql_dem');
    const dong = [], cit = [];
    for (const d of docs) {
      const cay = await napCay(pool, sql, d.file_id);
      const kq = demD ? demDieu(chiDieu(cay)) : demKhoan(cay, dieu[0]);
      if (!kq.length) { if (docs.length === 1) return null; dong.push(`${tenVB(d)}: chưa có cây điều khoản nên chưa đếm được.`); continue; }
      dong.push(`${tenVB(d)}:`);
      for (const p of kq) {
        const n = demD ? `${p.so_dieu} Điều` : (p.so_khoan ? `Điều ${dieu[0]} có ${p.so_khoan} khoản` : `Điều ${dieu[0]} không chia khoản`);
        dong.push(`- ${tenPhan(p, kq.length)}${p.dang_tin ? n : `đọc được ${n}, nhưng chưa chắc đủ${p.canh_bao ? ` (${p.canh_bao.join('; ')})` : ' (số khoản không liên tục)'}. Đồng chí đối chiếu bản gốc.`}`);
      }
      cit.push(trichDan(d, kq[0].page_no));
    }
    return xong(dong, cit, 'sql_dem');
  }

  // Nhiều văn bản: xử lý riêng từng văn bản rồi ghép, để model không lẫn số liệu giữa các văn bản
  if (docs.length >= 2) {
    const sach = soHieu.reduce((s, x) => s.replace(x.goc, ' '), q).replace(/\s+/g, ' ').trim();
    const dong = [], cit = [];
    let co = 0;
    for (const d of docs.slice(0, maxDocs)) {
      if (dieu.length) {
        for (const a of dieu.slice(0, 3)) {
          const r = await articleFromTree({ pool, sql, fileId: d.file_id, article: a });
          dong.push(r ? `Trong ${tenVB(d)}, Điều ${a}:\n${r.text} [p.${r.page}]` : `Trong ${tenVB(d)}: không đọc được Điều ${a}.`);
          if (r) { co += 1; cit.push(trichDan(d, r.page, r.text)); }
        }
        continue;
      }
      const r = answerOne ? await answerOne(sach, d.file_id) : null;
      const dung = r && (r.citations || []).every(c => String(c.file_id) === String(d.file_id));
      if (dung) { co += 1; dong.push(chuan(r.answer) && r.answer.trim()); cit.push(...r.citations); }
      else dong.push(`Trong ${tenVB(d)}: chưa tìm thấy đoạn trả lời câu hỏi này.`);
    }
    if (!co) return null;
    if (docs.length > maxDocs) dong.push(`(Mới xử lý ${maxDocs}/${docs.length} văn bản; đồng chí hỏi tiếp cho: ${docs.slice(maxDocs).map(tenVB).join(', ')}.)`);
    return xong(dong, cit, 'nhieu_van_ban');
  }

  // Điều không tồn tại, hoặc hỏi Điều của một số hiệu không có
  if (dieu.length && soHieu.length <= 1) {
    if (!docs.length) {
      if (!soHieu[0]?.day_du) return null;
      return (await traLoiNhacToi({ pool, sql, goc: soHieu[0].goc, query: q, clearance, isUnlocked, salutation })) || xong([], [], 'sql_khong_co');
    }
    const kq = chiDieu(await napCay(pool, sql, docs[0].file_id));
    const co = new Set(kq.map(c => dieuCua(c)?.ma));
    const thieu = dieu.filter(a => !co.has(a)), dem = demDieu(kq);
    if (!dem.length || thieu.length !== dieu.length || dem.some(p => !p.dang_tin)) return null;
    const pv = dem.map(p => `${tenPhan(p, dem.length)}Điều 1 đến Điều ${p.so_lon_nhat}`).join('; ');
    return xong([`Trong ${tenVB(docs[0])}: không có Điều ${thieu.join(', Điều ')}. Bản đã đọc có ${pv}.`], [trichDan(docs[0])], 'sql_khong_co');
  }
  return null;
}

// ---------- 4. Bảng Markdown -> mỗi hàng một câu: dùng chung với bước cắt câu (bang-markdown.js) ----------
const { tachBang } = require('./bang-markdown');

module.exports = { answerStructured, traLoiNhacToi, gocHoiVeVanBan, goiTen, traLoiHoiThoai, tachSoHieu, tachDieu, demDieu, demKhoan, tachBang };
