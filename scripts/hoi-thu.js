// ============================================================
// hoi-thu.js — Hỏi thử MỘT câu bất kỳ vào chat AI thật và chẩn đoán vì sao nó không trả lời / báo vượt quyền.
// Chạy từ thư mục backend:
//   node ../scripts/hoi-thu.js "Cho mình xin ngày ban hành của NĐ 14/2026"            (mặc định người hỏi cấp 5)
//   node ../scripts/hoi-thu.js "câu hỏi" --cap 3 --tep DOC-xxxx --khong-ai --json
//   node ../scripts/hoi-thu.js --file cau-hoi.txt        (mỗi dòng một câu, bỏ dòng trống và dòng bắt đầu bằng #)
//
// Làm gì (không ghi CSDL, không đụng backend đang chạy):
//  - dựng router ai-routes.js THẬT trong máy chủ express nội bộ (127.0.0.1, cổng ngẫu nhiên), đăng nhập giả bằng header;
//  - dùng CSDL và cấp mật THẬT của từng tài liệu (không giả lập), mọi lệnh INSERT/UPDATE/DELETE/EXEC bị chặn,
//    nhật ký câu hỏi chuyển sang thư mục tạm;
//  - Ollama theo OLLAMA_BASE_URL (.env); --khong-ai tắt hẳn AI để thử đường SQL dự phòng;
//  - sau khi có câu trả lời: nêu đường trả lời (retrieval_mode), các bộ nhận câu nhanh có nhận câu này không,
//    tài liệu được nhắc tới (số hiệu / tiêu đề) và CẤP MẬT của chúng so với cấp của người hỏi, độ liên quan của trích dẫn,
//    rồi kết luận: ĐÚNG QUYỀN / LỖI HỆ THỐNG (từ chối dù đủ quyền) / KHÔNG TÌM THẤY TRONG CSDL / TRÍCH DẪN LẠC ĐỀ.
// Mã thoát: 0 nếu không có câu nào bị kết luận LỖI, 1 nếu có.
// Không in mật khẩu; khoá ký token sinh ngẫu nhiên mỗi lần chạy.
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const B = process.cwd();
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const VALUE_FLAGS = new Set(['cap', 'tep', 'file']);
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && VALUE_FLAGS.has(args[i - 1].slice(2))));
const cap = Math.min(5, Math.max(1, Number(opt('cap', 5)) || 5));
const fileId = opt('tep', null);
const asJson = flag('json');

let questions = positional.slice();
if (opt('file')) questions = fs.readFileSync(opt('file'), 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
if (!questions.length) {
  console.error('Cách dùng: node ../scripts/hoi-thu.js "câu hỏi" [--cap 1-5] [--tep FILE_ID] [--khong-ai] [--json]\n           node ../scripts/hoi-thu.js --file cau-hoi.txt');
  process.exit(2);
}

const fold = (s) => String(s || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

process.env.QK7_QUESTION_LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qk7-hoi-'));
require(path.join(B, 'node_modules', 'dotenv')).config({ path: path.join(B, '.env') });
if (flag('khong-ai')) { process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:9'; process.env.AI_SERVICE_URL = 'http://127.0.0.1:9'; }

const express = require(path.join(B, 'node_modules', 'express'));
const dbPath = require.resolve(path.join(B, 'src', 'db'));
const realDb = require(dbPath);
const t2Path = require.resolve(path.join(B, 'src', 'ai-tier2-log'));
require(t2Path); require.cache[t2Path].exports = { record() {}, FILE: null };
const helpers = require(path.join(B, 'src', 'ai-chat-helpers'));
const { findDocCodes, foldText } = require(path.join(B, 'src', 'doc-code'));

let blockedWrites = 0;
function blockWrites(pool) {
  return {
    request() {
      const req = pool.request();
      const w = new Proxy(req, { get(t, p) {
        if (p === 'query') return async (text, ...a) => {
          if (/^\s*(INSERT|UPDATE|DELETE|MERGE|EXEC|TRUNCATE|DROP|ALTER|CREATE)\b/i.test(String(text))) { blockedWrites += 1; return { recordset: [], rowsAffected: [0] }; }
          return t.query(text, ...a);
        };
        if (p === 'input') return (...a) => { t.input(...a); return w; };
        const v = t[p]; return typeof v === 'function' ? v.bind(t) : v;
      } });
      return w;
    },
  };
}

const REFUSE_RE = /(không có trong các văn bản|chưa tìm thấy đủ bằng chứng|không đủ (dữ liệu|thông tin|căn cứ)|không tìm thấy|chưa trả lời được|không có thông tin)/i;
const OVERRIGHT_RE = /(vượt (quá )?(cấp|quyền|thẩm quyền)|không thuộc (phạm vi|thẩm quyền)|ngoài (phạm vi|thẩm quyền)|không có quyền|chưa được mở khoá|xác thực vân tay)/i;
const STOP = new Set('cho minh xin cua cac nhung la gi nao nay do trong theo gom nhung nhu the hay xin ban hanh nguoi duoc khong co mot hai ba bon nam sau bay tam chin muoi liet ke danh sach'.split(' '));
const contentWords = (q) => [...new Set(fold(q).replace(/[^a-z0-9/\s-]/g, ' ').split(' ').filter((w) => w.length >= 3 && !STOP.has(w)))];

(async () => {
  const rawPool = await realDb.getPool();
  require.cache[dbPath].exports = { ...realDb, getPool: async () => blockWrites(rawPool) };

  const secret = crypto.randomBytes(32).toString('hex');
  const requirePermission = (perm) => (req, res, next) => {
    const h = req.headers['x-test-user'];
    if (!h) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    req.user = JSON.parse(Buffer.from(h, 'base64').toString('utf8'));
    if (!(req.user.permissions || []).includes(perm)) return res.status(403).json({ error: 'FORBIDDEN' });
    next();
  };
  const app = express();
  app.use(express.json());
  app.use('/api/ai', require(path.join(B, 'src', 'ai-routes'))({
    requirePermission, writeAccessLog: async () => {}, getClientIp: () => '127.0.0.1', JWT_SECRET: secret, ocrQueue: null,
    docViewGate: async () => true,
  }));
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const user = { user_id: `U-HOI-${cap}`, full_name: 'Người hỏi thử', position: 'Chuyên viên', clearance_level_id: cap, permissions: ['AI_QUERY'], roles: [] };
  const hdr = { 'Content-Type': 'application/json', 'x-test-user': Buffer.from(JSON.stringify(user), 'utf8').toString('base64') };

  // Tài liệu nhắc tới trong câu hỏi: theo số hiệu, rồi theo cụm từ trong tiêu đề
  async function mentionedDocs(q) {
    const all = (await rawPool.request().query(
      `SELECT d.file_id, d.document_code, d.title, d.security_level_id, d.issued_date FROM DOCUMENT d
       WHERE d.deleted_at IS NULL AND d.file_id NOT LIKE 'DOC-LEC-%'`)).recordset;
    // Số hiệu theo bộ nhận của hệ thống, cộng thêm các dạng người dùng hay gõ mà bộ đó bỏ sót: "NĐ 14/2026", "14/2026"
    const sys = findDocCodes(q);
    const extra = [];
    for (const m of q.matchAll(/(?:^|[^\d/])(\d{1,5})\s*\/\s*((?:19|20)\d\d)(?!\d)/g)) extra.push({ ma: `${m[1]}/${m[2]}`, so: m[1], nam: m[2] });
    const codes = [...new Set([...sys, ...extra.map((e) => e.ma)])];
    const byCode = [];
    for (const c of codes) {
      const tc = foldText(c); const e = extra.find((x) => x.ma === c);
      const hit = all.filter((d) => {
        const dc = foldText(d.document_code);
        if (dc.includes(tc) || foldText(d.file_id).includes(tc)) return true;
        if (e && e.nam) return new RegExp(`(^|[^0-9])${e.so}\\/${e.nam}`).test(dc);   // "14/2026" khớp "14/2026/NĐ-CP"
        return false;
      });
      byCode.push({ ma: c, tim_thay: hit, bo_sot: !sys.some((x) => x.includes(c)) });
    }
    let byTitle = [];
    if (!codes.length) {
      const kw = helpers.extractKeywords(q);
      const words = kw.words.map(fold).filter((w) => w.length >= 3 && !STOP.has(w));
      if (words.length) {
        byTitle = all.map((d) => ({ d, n: words.filter((w) => fold(d.title).includes(w) || fold(d.document_code).includes(w)).length }))
          .filter((x) => x.n >= Math.min(2, words.length)).sort((a, b) => b.n - a.n).slice(0, 5).map((x) => x.d);
      }
    }
    // Gợi ý "gần giống" cho số hiệu không có: cùng phần số/năm
    for (const g of byCode) {
      if (g.tim_thay.length) continue;
      // gần giống: phần số đầu lệch tối đa 1 chữ số (gõ nhầm 5839 ↔ 5834)
      const head = String(g.ma).match(/^\d+/)?.[0];
      const near = (a, b) => a && b && a.length === b.length && [...a].filter((ch, i) => ch !== b[i]).length <= 1;
      g.gan_giong = all.filter((d) => near(head, String(d.document_code).match(/^\d+/)?.[0])).slice(0, 5);
    }
    return { codes, byCode, byTitle, total: all.length };
  }

  const results = [];
  for (const q of questions) {
    const t0 = Date.now();
    const r = await fetch(`${base}/api/ai/chat`, { method: 'POST', headers: hdr, body: JSON.stringify({ query: q, ...(fileId ? { file_id: fileId } : {}) }) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
    const secs = +((Date.now() - t0) / 1000).toFixed(1);
    const answer = j?.answer || '';
    const cites = j?.citations || [];
    const md = await mentionedDocs(q);
    const duong = j?.retrieval_mode || j?.how || (/AI chưa trả lời được lúc này/.test(answer) ? 'sql_fallback (AI không trả lời được)' : null);
    const capHieuLuc = fileId ? cap : Math.min(cap, 2); // chat chung chỉ tìm cấp 1-2 cho tới khi mở khoá bằng vân tay/PIN
    const parsers = {
      dem_liet_ke: helpers.parseStatsQuestion(q),
      tra_cuu: helpers.parseLookupQuestion(q),
    };

    const refused = REFUSE_RE.test(answer) || (r.status === 200 && !cites.length && !/\d/.test(answer.slice(0, 400)) && !j?.requires_biometric);
    const overRight = OVERRIGHT_RE.test(answer);
    const docs = [...md.byCode.flatMap((g) => g.tim_thay), ...md.byTitle];
    const allowed = docs.filter((d) => d.security_level_id <= capHieuLuc);
    const tooHigh = docs.filter((d) => d.security_level_id > capHieuLuc);
    const locked = tooHigh.filter((d) => d.security_level_id <= cap);   // đủ quyền hạn thật, chưa mở khoá
    const above = tooHigh.filter((d) => d.security_level_id > cap);     // cao hơn cấp tài khoản thật
    const citedIds = new Set(cites.map((c) => String(c.file_id)));
    const missed = allowed.filter((d) => !citedIds.has(String(d.file_id)));   // tài liệu được hỏi, đủ quyền, nhưng câu trả lời không dẫn tới
    const kw = contentWords(q);
    const lacDe = cites.filter((c) => { const hay = fold(`${c.document_code} ${c.title} ${c.snippet}`); return !kw.some((w) => hay.includes(w)); });

    let verdict; let why;
    if (r.status !== 200) { verdict = 'LỖI HTTP'; why = `phản hồi ${r.status}`; }
    else if (locked.length && /chưa được mở khoá/.test(answer)) { verdict = 'ĐÚNG: CẦN MỞ KHOÁ'; why = `văn bản cấp ${locked[0].security_level_id} ≤ cấp tài khoản ${cap} nhưng chưa mở khoá; thông báo nói đúng "cần mở khoá"`; }
    else if (locked.length && !allowed.length) { verdict = 'LỖI THÔNG BÁO'; why = `văn bản cấp ${locked[0].security_level_id} đủ quyền hạn (tài khoản cấp ${cap}) nhưng chưa mở khoá, câu trả lời lại không báo "cần mở khoá"`; }
    else if (allowed.length && !tooHigh.length && missed.length === allowed.length && !md.byCode.some((g) => !g.tim_thay.length)) { verdict = 'LỖI HỆ THỐNG'; why = `tài liệu được hỏi CÓ trong CSDL và đủ quyền (${missed.map((d) => d.document_code).join(', ')}) nhưng câu trả lời không dẫn tới tài liệu đó`; }
    else if ((refused || overRight) && allowed.length && !tooHigh.length) { verdict = 'LỖI HỆ THỐNG'; why = `từ chối/báo vượt quyền dù tài liệu nhắc tới đều trong quyền (cấp ${[...new Set(allowed.map((d) => d.security_level_id))].join(',')} ≤ ${capHieuLuc})`; }
    else if (overRight && !docs.length) { verdict = 'LỖI THÔNG BÁO'; why = 'báo vượt quyền/mở khoá nhưng không có tài liệu nào được nhắc tới'; }
    else if (md.byCode.some((g) => !g.tim_thay.length) && (refused || !cites.length || OVERRIGHT_RE.test(answer) || /phạm vi cấp quyền/.test(answer))) {
      const gg = md.byCode.filter((g) => !g.tim_thay.length && (g.gan_giong || []).length);
      verdict = 'KHÔNG TÌM THẤY TRONG CSDL';
      why = `số hiệu được hỏi không có trong CSDL${gg.length ? ` (có thể gõ nhầm, gần giống: ${gg[0].gan_giong.map((d) => d.document_code).join(', ')})` : ''}${OVERRIGHT_RE.test(answer) ? '; LƯU Ý: câu trả lời lại nói vượt quyền/mở khoá, gây hiểu lầm' : ''}`;
    }
    else if ((refused || overRight) && above.length) { verdict = 'ĐÚNG QUYỀN'; why = `tài liệu cấp ${[...new Set(above.map((d) => d.security_level_id))].join(',')} > cấp tài khoản ${cap} (câu trả lời giống "không đủ dữ liệu" để không lộ văn bản có tồn tại)`; }
    else if (cites.length >= 2 && lacDe.length >= Math.ceil(cites.length / 2)) { verdict = 'TRÍCH DẪN LẠC ĐỀ'; why = `${lacDe.length}/${cites.length} trích dẫn không chứa từ khoá nào của câu hỏi`; }
    else if (refused) { verdict = 'KHÔNG TRẢ LỜI ĐƯỢC'; why = 'trả lời kiểu "không có/không đủ dữ liệu" mà không xác định được tài liệu liên quan'; }
    else { verdict = 'CÓ TRẢ LỜI'; why = 'có nội dung và trích dẫn; đọc tay để xác nhận đúng'; }

    const res = {
      cau_hoi: q, cap_nguoi_hoi: cap, giay: secs, trang_thai: r.status, duong, cap_hieu_luc: capHieuLuc,
      bo_nhan_cau: { dem_liet_ke: parsers.dem_liet_ke ? 'NHẬN' : 'không', tra_cuu: parsers.tra_cuu ? `nhận (${parsers.tra_cuu.strict ? 'chặt' : 'lỏng'})` : 'không' },
      so_hieu_trong_cau: md.byCode.map((g) => ({ ma: g.ma, he_thong_bo_sot: g.bo_sot })),
      tai_lieu: docs.map((d) => ({ file_id: d.file_id, so_hieu: d.document_code, cap_mat: d.security_level_id, trong_quyen: d.security_level_id <= cap, tieu_de: String(d.title).slice(0, 90) })),
      khong_co_trong_csdl: md.byCode.filter((g) => !g.tim_thay.length).map((g) => ({ so_hieu: g.ma, gan_giong: (g.gan_giong || []).map((d) => `${d.document_code} (cấp ${d.security_level_id})`) })),
      tra_loi: answer.slice(0, 700),
      trich_dan: cites.slice(0, 8).map((c) => ({ so_hieu: c.document_code, trang: c.page, tieu_de: String(c.title).slice(0, 70), lac_de: lacDe.includes(c) })),
      ket_luan: verdict, ly_do: why,
    };
    results.push(res);
    if (!asJson) {
      console.log(`\n══════ ${q}\n  người hỏi cấp ${cap}${fileId ? `, trong tệp ${fileId}` : `, chat chung (cấp hiệu lực ${capHieuLuc}: chưa mở khoá thì chỉ tìm cấp 1-${capHieuLuc})`} · ${secs}s · HTTP ${r.status} · đường: ${res.duong || '(không rõ)'}`);
      console.log(`  bộ nhận câu nhanh: đếm/liệt kê ${res.bo_nhan_cau.dem_liet_ke}, tra cứu ${res.bo_nhan_cau.tra_cuu}`);
      if (md.codes.length) console.log(`  số hiệu trong câu: ${md.byCode.map((g) => `${g.ma}${g.bo_sot ? ' (bộ nhận số hiệu của hệ thống BỎ SÓT dạng này)' : ''}`).join(' | ')}`);
      for (const d of res.tai_lieu) console.log(`  · ${d.so_hieu || d.file_id} — cấp ${d.cap_mat} ${d.trong_quyen ? '≤' : '>'} ${cap} (${d.trong_quyen ? 'trong quyền' : 'VƯỢT QUYỀN'}) — ${d.tieu_de}`);
      for (const g of res.khong_co_trong_csdl) console.log(`  · số hiệu "${g.so_hieu}" KHÔNG có trong CSDL${g.gan_giong.length ? `; gần giống: ${g.gan_giong.join(', ')}` : ''}`);
      console.log(`  trả lời: ${answer.replace(/\s+/g, ' ').slice(0, 420)}${answer.length > 420 ? '…' : ''}`);
      if (cites.length) console.log(`  trích dẫn (${cites.length}): ${res.trich_dan.map((c) => `${c.lac_de ? '✗' : '✓'} ${c.so_hieu} tr.${c.trang}`).join('; ')}`);
      console.log(`  ► KẾT LUẬN: ${verdict} — ${why}`);
    }
  }
  if (asJson) console.log(JSON.stringify(results, null, 1));
  else {
    const tally = {}; for (const x of results) tally[x.ket_luan] = (tally[x.ket_luan] || 0) + 1;
    console.log(`\nTỔNG ${results.length} câu: ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(' · ')}${blockedWrites ? ` · lệnh ghi bị chặn: ${blockedWrites}` : ''}`);
  }
  if (!asJson) console.log(`Nhật ký thử (xoá được): ${path.join(process.env.QK7_QUESTION_LOG_DIR, 'chat')}`);
  server.close();
  process.exit(results.some((x) => x.ket_luan === 'LỖI HỆ THỐNG' || x.ket_luan === 'LỖI HTTP') ? 1 : 0);
})().catch((e) => { console.error('Lỗi bộ hỏi thử:', e.message); process.exit(2); });
