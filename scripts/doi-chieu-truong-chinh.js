/**
 * Đối chiếu 7 trường chính của văn bản: số hiệu, ngày ban hành, đơn vị ban hành, người ký, thể loại, quốc hiệu, tiêu đề.
 * So giá trị đã lưu trong CSDL (nhập tay lúc đăng tải) với chữ đọc được trên văn bản theo thể thức Thông tư 92/2012/TT-BQP.
 * CHỈ ĐỌC: không ghi gì vào CSDL, không gọi model. Dùng để biết bộ đọc thể thức đọc được bao nhiêu và chỗ nào cần người xem.
 *
 * Trạng thái mỗi trường:
 *   KHỚP       hai nguồn trở lên cùng giá trị
 *   SỬA ĐƯỢC   giá trị đã lưu được nguồn thứ hai xác nhận, còn chữ trên văn bản sai nhẹ (nghi lỗi OCR) → có thể tự sửa chữ OCR
 *   LỆCH       hai nguồn mâu thuẫn, không có nguồn thứ ba phân xử → khoá, người xem
 *   THIẾU      chỉ có một nguồn (không đọc được trên văn bản) → chưa kiểm chứng
 *
 * Chạy: node scripts/doi-chieu-truong-chinh.js [--file <file_id>] [--out <tệp.json>] [--tat-ca]   (--tat-ca: cả văn bản đã xoá)
 */
const fs = require('fs');
const path = require('path');

const src = (name) => require(path.join(__dirname, '..', 'backend', 'src', name));
const { getPool } = src('db');
const { foldText } = src('doc-code');
const argOf = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };

const fold = (s) => foldText(String(s || '')).replace(/[^a-z0-9]+/g, ' ').trim();
const lev = (a, b) => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
};
const clean = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
/** Đặt dấu thanh kiểu cũ/mới như nhau (hoà = hòa) để không coi là lỗi. */
const tone = (s) => clean(s).replace(/oà/g, 'òa').replace(/OÀ/g, 'ÒA').replace(/uý/g, 'úy').replace(/UÝ/g, 'ÚY');

const QUOC_HIEU = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM';
const TIEU_NGU = 'Độc lập - Tự do - Hạnh phúc';
const TYPES = ['quyết định', 'thông tư liên tịch', 'thông tư', 'nghị định', 'nghị quyết', 'chỉ thị', 'kế hoạch', 'thông báo', 'hướng dẫn', 'báo cáo', 'tờ trình', 'quy chế', 'quy định', 'công điện', 'chương trình', 'đề án', 'kết luận'];
const MARK_TYPE = { 'QĐ': 'quyết định', QD: 'quyết định', TT: 'thông tư', 'NĐ': 'nghị định', ND: 'nghị định', NQ: 'nghị quyết', CT: 'chỉ thị', KH: 'kế hoạch', TB: 'thông báo', HD: 'hướng dẫn', BC: 'báo cáo', TTr: 'tờ trình', QC: 'quy chế', 'CĐ': 'công điện', CTr: 'chương trình', 'ĐA': 'đề án', KL: 'kết luận', TTLT: 'thông tư liên tịch' };
const UNIT_NAME = { BQP: 'BỘ QUỐC PHÒNG', CP: 'CHÍNH PHỦ' }; // tên chuẩn của mã cơ quan đã biết; mã khác: chưa so được
const RANKS = 'Đại tướng|Thượng tướng|Trung tướng|Thiếu tướng|Đại tá|Thượng tá|Trung tá|Thiếu tá|Đại úy|Thượng úy|Trung úy|Thiếu úy';
const RANK_RE = new RegExp(`(${RANKS})\\s+(\\p{Lu}\\p{Ll}+(?:\\s+\\p{Lu}\\p{Ll}+){1,3})(?![\\p{L}])`, 'u');
const STOP_TITLE = /^(?:Căn cứ|BỘ TRƯỞNG|CHÍNH PHỦ|THỦ TƯỚNG|Kính gửi|Điều\s*\d|Theo |Xét |QUYẾT ĐỊNH\s*:|Chương\s+[IVX])/u;

const lines = (pages) => pages.flatMap((p) => String(p.content || '').split(/\r?\n/).map((l) => ({ line: clean(l), page: p.page_no })).filter((x) => x.line));
const status = (s, db, found, note) => ({ status: s, db, found, note });

function checkCode(doc, head, fileName) {
  const soLine = head.find((h) => /^\W{0,3}[Ss][ốoÓ]\s*[:.]?\s/u.test(h.line));
  let found = null;
  if (soLine) {
    const rest = soLine.line.replace(/^\W{0,3}[Ss][ốoÓ]\s*[:.]?\s*/u, '').replace(/\s*\/\s*/g, '/').replace(/[\[\]|]/g, '');
    const m = rest.match(/^([^/]{1,10})\/((?:\d{4}\/)?[\p{L}\d]+(?:-[\p{L}\d]+)*)/u);
    if (m) found = `${m[1].replace(/\s+/g, '')}/${m[2]}`;
  }
  const db = doc.document_code || '';
  const num = (db.match(/^(\d+)/) || [])[1];
  const fileOk = num && fold(fileName).replace(/ /g, '').includes(num);
  const valid = (c) => /^\d{1,5}(?:\/\d{4})?\/[\p{L}\d-]+$/u.test(c);
  if (!found) return status('THIẾU', db, null, fileOk ? 'tên tệp có đúng số, không đọc được số trên văn bản' : 'không đọc được số trên văn bản');
  if (fold(found).replace(/ /g, '') === fold(db).replace(/ /g, '')) return status('KHỚP', db, found, fileOk ? 'tên tệp cũng khớp' : '');
  const d = lev(fold(found), fold(db));
  if (d <= 2 && fileOk && !valid(found)) return status('SỬA ĐƯỢC', db, found, `chữ trên văn bản lệch ${d} ký tự và sai dạng; số nhập tay được tên tệp xác nhận`);
  if (d <= 2 && fileOk) return status('SỬA ĐƯỢC', db, found, `lệch ${d} ký tự, tên tệp xác nhận số nhập tay`);
  return status('LỆCH', db, found, `lệch ${d} ký tự${valid(found) ? '' : ', chữ trên văn bản sai dạng'}${fileOk ? '' : ', tên tệp không xác nhận'}`);
}

function checkDate(doc, head) {
  const dateLine = head.find((h) => /ng[àa]y.{0,8}th[áa]ng/iu.test(h.line) && !/^(Căn cứ|Theo|Nghị định|Thông tư|\d+\.)/u.test(h.line)) || null;
  const text = dateLine ? dateLine.line : '';
  const db = doc.iso;
  const full = text.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/iu);
  const yearOnly = text.match(/ngày.{0,14}tháng.{0,14}năm\s*(\d{4})/iu);
  if (!db) return status('THIẾU', null, full ? full[0] : null, 'chưa có ngày nhập tay');
  const yearInCode = (doc.document_code || '').match(/\/(\d{4})\//)?.[1];
  const warn = [];
  if (yearInCode && yearInCode !== db.slice(0, 4)) warn.push(`năm trong số hiệu (${yearInCode}) khác năm ngày đã lưu`);
  if (new Date(db) > new Date()) warn.push('ngày đã lưu ở tương lai');
  if (!full) return status('THIẾU', db, yearOnly ? `${yearOnly[0]} (thiếu ngày/tháng)` : null, ['không đọc được đủ ngày tháng trên văn bản', ...warn].join('; '));
  const [, d, m, y] = full;
  const real = new Date(`${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T00:00:00Z`);
  const valid = !Number.isNaN(real.getTime()) && real.getUTCDate() === Number(d);
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  if (!valid) return status('LỆCH', db, full[0], ['ngày trên văn bản không tồn tại trong lịch', ...warn].join('; '));
  if (iso === db) return status(warn.length ? 'LỆCH' : 'KHỚP', db, full[0], warn.join('; '));
  return status('LỆCH', db, full[0], ['ngày trên văn bản khác ngày đã lưu', ...warn].join('; '));
}

function checkAgency(doc, head, qhIdx) {
  const suffix = (doc.document_code || '').split('-').pop();
  const idName = UNIT_NAME[doc.issuing_unit_id];
  const codeName = UNIT_NAME[suffix];
  const prefix = head.slice(0, qhIdx >= 0 ? qhIdx + 1 : 4).map((h) => h.line);
  if (qhIdx >= 0) prefix[prefix.length - 1] = prefix[prefix.length - 1].split(/C[ÔỘ]NG\s+H[ÒOÀ]A/iu)[0];
  const strip = (l) => l.replace(/Ký bởi\s*:.*?(?=Ngày ký|$)/u, ' ').replace(/Ngày ký\s*:\s*[\d\-: +]+/u, ' ').replace(/^[^\p{Lu}]+/u, '').replace(/\s+/g, ' ').trim();
  const header = prefix.map(strip).filter(Boolean).join(' ');
  const notes = [];
  if (idName && codeName && idName !== codeName) return status('LỆCH', `${doc.issuing_unit_id} (${idName})`, header || null, `mã đơn vị đã lưu mâu thuẫn với đuôi số hiệu (${suffix})`);
  const expected = idName || codeName;
  if (!expected) return status('THIẾU', doc.issuing_unit_id, header || null, `chưa có tên chuẩn cho mã "${doc.issuing_unit_id}"/"${suffix}", chưa so được`);
  if (!header) return status('THIẾU', expected, null, 'không đọc được tên cơ quan ở đầu văn bản');
  if (fold(header).includes(fold(expected))) {
    if (header.replace(/\s+/g, ' ').toUpperCase().includes(expected)) return status('KHỚP', expected, header, notes.join('; '));
    return status('SỬA ĐƯỢC', expected, header, 'khác dấu so với tên chuẩn (nghi lỗi OCR)');
  }
  const words = fold(header).split(' '); const n = fold(expected).split(' ').length;
  for (let i = 0; i + n <= words.length; i++) if (lev(words.slice(i, i + n).join(' '), fold(expected)) <= 2) return status('SỬA ĐƯỢC', expected, header, 'gần đúng tên chuẩn (nghi lỗi OCR), đuôi số hiệu xác nhận');
  return status('LỆCH', expected, header, 'tên cơ quan ở đầu văn bản khác mã đã lưu');
}

function checkSigner(doc, all) {
  const db = clean(doc.signer);
  if (!db) return status('THIẾU', null, null, 'chưa có người ký nhập tay');
  const dbMatch = db.match(new RegExp(`^(${RANKS})\\s+(.+)$`, 'u'));
  const dbName = dbMatch ? dbMatch[2] : db;
  const cand = all.map((l) => ({ ...l, m: l.line.match(RANK_RE) })).filter((l) => l.m && !/^[-+•]?\s*(Thượng|Đại|Trung|Thiếu)\s+(tá|úy)\s*:/u.test(l.line));
  const same = cand.filter((c) => fold(c.m[2]) === fold(dbName));
  const noRank = all.filter((l) => (` ${fold(l.line)} `).includes(` ${fold(dbName)} `));
  if (same.length || noRank.length) {
    const hit = same[0] || noRank[0];
    const text = same[0] ? same[0].m[0] : hit.line;
    const exact = text.toLowerCase().includes(dbName.toLowerCase());
    if (!exact) return status('SỬA ĐƯỢC', db, text, `khác dấu giữa nhập tay và văn bản (trang ${hit.page}); tên người không có từ điển, cần người chọn bản đúng`);
    const rankOk = !dbMatch || !same[0] || same[0].m[1] === dbMatch[1];
    return status(rankOk ? 'KHỚP' : 'LỆCH', db, text, `thấy ở trang ${hit.page}${rankOk ? '' : '; khác quân hàm'}`);
  }
  if (cand.length) return status('LỆCH', db, [...new Set(cand.map((c) => c.m[0]))].slice(0, 3).join(' | '), 'các dòng "quân hàm + tên" trên văn bản không có tên đã lưu');
  return status('THIẾU', db, null, 'không thấy dòng quân hàm + tên trên văn bản');
}

function checkType(doc, head, typeNames) {
  const dbType = typeNames[doc.doc_type_id] ? fold(typeNames[doc.doc_type_id]) : null;
  const parts = (doc.document_code || '').split('/').pop().split('-');
  const markType = parts.map((p) => MARK_TYPE[p]).find(Boolean) || null;
  const hasMarkLetters = parts.length > 1;
  const codeType = markType ? fold(markType) : (hasMarkLetters && !parts.some((p) => /^(VBHN|BQP|CP)$/.test(p)) ? 'cong van' : null);
  let headType = null;
  for (const h of head) {
    const f = fold(h.line.replace(/[:.]+$/, ''));
    const t = TYPES.find((x) => fold(x) === f);
    if (t && !(headType && headType === 'thong tu')) headType = fold(t);
    if (t && fold(t) !== 'quyet dinh') break;
  }
  if (!headType && head.some((h) => /^V\/v\b/i.test(h.line))) headType = 'cong van';
  const found = headType;
  const vals = [dbType, codeType, headType].filter(Boolean);
  const label = `nhập tay=${dbType || '—'}, ký hiệu=${codeType || '—'}, văn bản=${headType || '—'}`;
  if (new Set(vals).size > 1) return status('LỆCH', dbType, found, label);
  if (vals.length >= 2) return status('KHỚP', dbType || codeType, found, label);
  return status('THIẾU', dbType || codeType, found, label);
}

function checkQuocHieu(head) {
  const best = { d: 99, text: null };
  for (const h of head.slice(0, 12)) {
    const words = tone(h.line).toUpperCase().split(' ');
    for (let i = 0; i + 8 <= words.length; i++) {
      const w = words.slice(i, i + 8).join(' ');
      const d = lev(w, QUOC_HIEU);
      if (d < best.d) { best.d = d; best.text = w; }
    }
  }
  const tn = head.slice(0, 14).some((h) => lev(fold(h.line), fold(TIEU_NGU)) <= 2 && h.line.length < 45);
  const note = `tiêu ngữ ${tn ? 'đọc được' : 'KHÔNG đọc được'}`;
  if (best.d === 0) return status('KHỚP', QUOC_HIEU, best.text, note);
  if (best.d <= 4) return status('SỬA ĐƯỢC', QUOC_HIEU, best.text, `lệch ${best.d} ký tự so với quốc hiệu chuẩn; ${note}`);
  return status('THIẾU', QUOC_HIEU, null, `không thấy quốc hiệu ở đầu văn bản; ${note}`);
}

function checkTitle(doc, head) {
  const db = clean(doc.title);
  const strip = (s) => fold(s).replace(/^(v v|ve viec)\s+/, '');
  const dbTokens = strip(db).split(' ').filter(Boolean);
  let titleLines = [];
  const vv = head.findIndex((h) => /^V\/v\b/i.test(h.line));
  let typeAt = -1;
  head.forEach((h, i) => { if (typeAt < 0 && TYPES.some((t) => fold(t) === fold(h.line.replace(/[:.]+$/, ''))) && fold(h.line) !== 'quyet dinh nghi dinh') typeAt = i; });
  const start = vv >= 0 ? vv : typeAt + 1;
  if (start > 0) {
    for (const h of head.slice(start)) { if (STOP_TITLE.test(h.line) || titleLines.length >= 6) break; titleLines.push(h.line); }
  }
  const found = titleLines.join(' ');
  if (!found) return status('THIẾU', db, null, 'không tách được dòng trích yếu dưới tên loại');
  const hTokens = new Set(strip(found).split(' '));
  const hit = dbTokens.filter((t) => hTokens.has(t)).length / (dbTokens.length || 1);
  const pct = Math.round(hit * 100);
  if (hit >= 0.9) return status('KHỚP', db, found, `giống ${pct}%`);
  if (hit >= 0.6) return status('SỬA ĐƯỢC', db, found, `giống ${pct}% (khác ít chữ, nghi OCR hoặc nhập tay rút gọn)`);
  return status('LỆCH', db, found, `chỉ giống ${pct}%`);
}

(async () => {
  const pool = await getPool();
  const fileArg = argOf('--file');
  const docs = (await pool.request().query(`SELECT file_id, document_code, title, doc_type_id, issuing_unit_id, signer, security_level_id,
      original_name, CONVERT(varchar(10), issued_date, 120) AS iso, deleted_at FROM DOCUMENT ${process.argv.includes('--tat-ca') ? '' : 'WHERE deleted_at IS NULL'} ORDER BY issued_date DESC`)).recordset
    .filter((d) => !fileArg || d.file_id === fileArg);
  const types = {}; (await pool.request().query('SELECT type_id, name FROM DOCUMENT_TYPE')).recordset.forEach((t) => { types[t.type_id] = t.name; });
  const pagesAll = (await pool.request().query('SELECT file_id, page_no, content FROM DOCUMENT_PAGE ORDER BY file_id, page_no')).recordset;
  const byDoc = new Map(); pagesAll.forEach((p) => { if (!byDoc.has(p.file_id)) byDoc.set(p.file_id, []); byDoc.get(p.file_id).push(p); });

  const FIELDS = ['Số hiệu', 'Ngày tháng', 'Đơn vị ban hành', 'Người ký', 'Thể loại', 'Quốc hiệu', 'Tiêu đề'];
  const total = Object.fromEntries(FIELDS.map((f) => [f, { 'KHỚP': 0, 'SỬA ĐƯỢC': 0, 'LỆCH': 0, 'THIẾU': 0 }]));
  const report = [];
  for (const doc of docs) {
    const pages = byDoc.get(doc.file_id) || [];
    if (!pages.length) { console.log(`\n■ ${doc.document_code} — chưa có trang nào đọc được, bỏ qua`); continue; }
    const all = lines(pages);
    const head = lines(pages.slice(0, 1)).filter((l) => !/^(Ký bởi|Ngày ký)\s*:/u.test(l.line)).slice(0, 30);
    const qhIdx = head.findIndex((h) => lev(tone(h.line).toUpperCase().slice(-35), QUOC_HIEU.slice(-35)) <= 6 || /VIỆT NAM$/iu.test(h.line));
    const res = {
      'Số hiệu': checkCode(doc, head.slice(0, 15), doc.original_name),
      'Ngày tháng': checkDate(doc, head.slice(0, 18)),
      'Đơn vị ban hành': checkAgency(doc, head, qhIdx),
      'Người ký': checkSigner(doc, all),
      'Thể loại': checkType(doc, head, types),
      'Quốc hiệu': checkQuocHieu(head),
      'Tiêu đề': checkTitle(doc, head),
    };
    console.log(`\n■ ${doc.document_code}  (${doc.file_id}, ${pages.length} trang, cấp ${doc.security_level_id})`);
    for (const f of FIELDS) {
      const r = res[f]; total[f][r.status]++;
      const mark = { 'KHỚP': '✓', 'SỬA ĐƯỢC': '~', 'LỆCH': '✗', 'THIẾU': '?' }[r.status];
      const sh = (v) => (v == null ? '—' : String(v).slice(0, 90));
      console.log(`  ${mark} ${f.padEnd(16)} ${r.status.padEnd(9)} đã lưu: ${sh(r.db)}  |  văn bản: ${sh(r.found)}${r.note ? `  — ${r.note}` : ''}`);
    }
    report.push({ file_id: doc.file_id, code: doc.document_code, fields: res });
  }
  console.log('\n══ TỔNG KẾT theo trường (số văn bản) ══');
  console.log(`${'Trường'.padEnd(18)}${'KHỚP'.padStart(6)}${'SỬA ĐƯỢC'.padStart(11)}${'LỆCH'.padStart(6)}${'THIẾU'.padStart(7)}`);
  for (const f of FIELDS) { const t = total[f]; console.log(`${f.padEnd(18)}${String(t['KHỚP']).padStart(6)}${String(t['SỬA ĐƯỢC']).padStart(11)}${String(t['LỆCH']).padStart(6)}${String(t['THIẾU']).padStart(7)}`); }
  if (argOf('--out')) fs.writeFileSync(argOf('--out'), JSON.stringify(report, null, 2));
  process.exit(0);
})().catch((e) => { console.error('LỖI:', e.message); process.exit(1); });
