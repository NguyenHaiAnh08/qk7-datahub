'use strict';
/**
 * clause-tree.js — Dựng cây đề mục của văn bản từ chữ đã đọc (DOCUMENT_PAGE) và lưu vào DOCUMENT_CLAUSE.
 *
 * Ba kiểu cây, nhận tự động cho từng đoạn:
 *   quy phạm  : Phần > Chương > Mục > Điều > khoản (1.) > điểm (a))
 *   hành chính: I. > 1. > a) > gạch đầu dòng (-)          (Nghị định 30/2020/NĐ-CP)
 *   thập phân : 1. > 1.1. > 1.1.1.                         (báo cáo, luận văn)
 * Phần "Phụ lục" đính kèm là một đoạn riêng, có cây riêng. Đoạn không có đề mục (bảng, danh mục) chỉ lưu một nút.
 *
 * Chữ OCR có thể hỏng: số thứ tự phải liền nhau (Điều n+1, khoản n+1…), số La Mã đọc sai (Il, ITI, 11) được sửa,
 * điều được trích trong văn bản sửa đổi không tính là cấu trúc, mục nào mất dòng thì ghi cảnh báo.
 */
const { foldText } = require('./doc-code');

const { tachBang } = require('./bang-markdown');
const CHU = 'abcdđeghiklmnopqrstuvxy'.split('');
const fold = (s) => foldText(s).toLowerCase();
const SUA_DOI = /sua doi|bo sung|thay the|bai bo/;

function lamSachDong(raw) {
  // chữ thừa 1-2 ký tự dính trước tiêu đề (con dấu, vết mực: "i Chương I") bỏ đi để nhận ra Chương/Điều
  const s = raw.replace(/\s+/g, ' ').trim().replace(/^[A-Za-zđ|]{1,2}\s+(?=(?:Chương|Điều|Mục|Phần)\s)/, '').replace(/^[_.]{1,3}(?=\p{L})/u, '');
  if (!s || /^\d{1,3}$/.test(s) || !/[\p{L}\p{N}]/u.test(s)) return null;          // dòng trống, số trang đứng một mình
  return s;
}

// số La Mã, chịu được lỗi OCR hay gặp (I → 1, l, Il, ITI)
function laMa(tok) {
  const t = tok.toLowerCase().replace(/[1l|]/g, 'i').replace(/t(?=i)/g, 'i');
  if (!/^[ivx]+$/.test(t)) return 0;
  const v = { i: 1, v: 5, x: 10 };
  let r = 0;
  for (let i = 0; i < t.length; i++) r += v[t[i]] < (v[t[i + 1]] || 0) ? -v[t[i]] : v[t[i]];
  return r;
}

function boDem() {
  const roots = [], warn = [];
  const st = { last: null, cur: {}, quoted: 0, preamble: 0, preambleText: '' };
  const tao = (level, label, page, text, parent) => {
    const n = { level, label, page, text, title: text, children: [], parent: parent || null, len: text.length, spans: [{ at: 0, page }] };
    (parent ? parent.children : roots).push(n);
    st.cur[level] = n; st.last = n;
    return n;
  };
  const noi = (s, page) => {
    if (st.last) {
      const l = st.last;
      if (l.spans[l.spans.length - 1].page !== page) l.spans.push({ at: l.text.length + 1, page }); // chữ nối sang trang khác
      l.text += (/^(chuong|muc|phan)$/.test(l.level) ? ' ' : '\n') + s; l.len += s.length + 1;
    } else {
      if (!st.preambleSpans) st.preambleSpans = [];
      if (!st.preambleSpans.length || st.preambleSpans[st.preambleSpans.length - 1].page !== page) st.preambleSpans.push({ at: st.preambleText ? st.preambleText.length + 1 : 0, page });
      st.preamble += s.length; st.preambleText += (st.preambleText ? '\n' : '') + s; st.preamblePage = st.preamblePage || page;
    }
  };
  const dong = (...ls) => ls.forEach((l) => { st.cur[l] = null; });
  return { roots, warn, st, tao, noi, dong };
}

// ---------- kiểu quy phạm ----------
function parseQuyPham(lines) {
  const { roots, warn, st, tao, noi, dong } = boDem();
  const cur = st.cur;
  let lastChuong = 0, lastDieu = 0, lastKhoan = 0, lastDiem = -1, segment = 1;
  let inQuote = false, inTrich = false;
  const nguonMoi = (page) => {
    segment += 1; lastDieu = 0; lastChuong = 0;
    tao('phan', 'Văn bản nguồn ' + segment, page, '', null); dong('chuong', 'muc', 'dieu', 'khoan', 'diem');
  };

  for (const { s, page } of lines) {
    const f = fold(s);
    // trích dẫn trong văn bản sửa đổi: “2. …” không phải cấu trúc của chính văn bản
    if (inQuote && (() => { const mc = f.match(/^chuong\s+([ivxl1|t]+|\d+)\s*$/); return mc && (laMa(mc[1]) || parseInt(mc[1], 10)) === lastChuong + 1; })()) inQuote = false;
    // Trích dẫn mất dấu đóng ” (OCR): gặp đúng "Điều n+1." mà điều đang mở không viện dẫn Điều đó thì trích dẫn đã hết
    if (inQuote) {
      const md = f.match(/^dieu\s+(\d+)\s*[.:]\s*\S/);
      if (md && parseInt(md[1], 10) === lastDieu + 1 && !(cur.dieu && [...fold(cur.dieu.title).matchAll(/dieu\s+(\d+[a-z]?)/g)].some((x) => x[1] === md[1]))) inQuote = false;
    }
    if (inQuote) {
      st.quoted += s.length; noi(s, page);
      if (/[”"]\s*[.;,]?\s*$/.test(s)) inQuote = false;
      continue;
    }
    if (/^[“"]/.test(s)) {
      st.quoted += s.length; noi(s, page);
      if (!/[”"]\s*[.;,]?\s*$/.test(s) || s.length < 3) inQuote = true;
      continue;
    }
    let m;
    if ((m = f.match(/^phan\s+(thu\s+\w+|[ivxlc]+)\b/)) && s.length < 100) {
      tao('phan', s.split(/[.:]/)[0], page, s, null); dong('chuong', 'muc', 'dieu', 'khoan', 'diem'); inTrich = false; continue;
    }
    if ((m = f.match(/^chuong\s+([ivxl1|t]+|\d+)\b/)) && s.length < 120) {
      const v = laMa(m[1]) || parseInt(m[1], 10);
      if (v === 1 && lastChuong >= 2) nguonMoi(page);
      if (v >= lastChuong + 1 && v <= lastChuong + 3) {
        if (v > lastChuong + 1) warn.push(`thiếu Chương ${lastChuong + 1} (đọc được Chương ${m[1]}, trang ${page})`);
        tao('chuong', 'Chương ' + v, page, s, cur.phan);
        lastChuong = v; dong('muc', 'dieu', 'khoan', 'diem'); inTrich = false; continue;
      }
      warn.push(`Chương "${m[1]}" không khớp thứ tự sau Chương ${lastChuong}, coi là chữ (trang ${page})`);
    }
    if (!inTrich && (m = f.match(/^muc\s+(\d+|[ivx]+)\b/)) && s.length < 120) {
      tao('muc', 'Mục ' + m[1].toUpperCase(), page, s, cur.chuong || cur.phan);
      dong('dieu', 'khoan', 'diem'); continue;
    }
    if ((m = f.match(/^dieu\s+(\d+)([a-z]?)\s*[.:]\s*\S/))) {
      const n = parseInt(m[1], 10), nhan = (m[1] + m[2]).toLowerCase();
      // Văn bản sửa đổi: "Điều 5. Sửa đổi Điều 6" rồi ngay sau là điều được trích "Điều 6. …" (OCR hay mất dấu “)
      const dich = cur.dieu ? [...fold(cur.dieu.title).matchAll(/dieu\s+(\d+[a-z]?)/g)].map((x) => x[1]) : [];
      const laTrich = dich.includes(nhan) && !(n === lastDieu + 1 && !m[2] && !dich.includes(String(lastDieu + 1)));
      // Văn bản hợp nhất ghép nhiều văn bản nguồn: "Điều 1." xuất hiện lại là văn bản nguồn mới
      if (!laTrich && n === 1 && !m[2] && lastDieu >= 2) nguonMoi(page);
      const ok = !laTrich && ((n === lastDieu + 1 && !m[2]) || (n === lastDieu + 2 && !m[2]) || (m[2] && n === lastDieu));
      if (ok) {
        if (n === lastDieu + 2 && !m[2]) warn.push(`thiếu Điều ${lastDieu + 1} (nhảy ${lastDieu} → ${n}, trang ${page})`);
        tao('dieu', 'Điều ' + m[1] + m[2], page, s, cur.muc || cur.chuong || cur.phan);
        if (!m[2]) lastDieu = n;
        lastKhoan = 0; lastDiem = -1; dong('khoan', 'diem'); inTrich = false; continue;
      }
      inTrich = true;                                  // điều được trích: các dòng sau là chữ, không tính cấu trúc
      st.quoted += s.length; noi(s, page); continue;
    }
    if (inTrich) { st.quoted += s.length; noi(s, page); continue; }
    if (cur.dieu && (m = s.match(/^(\d{1,2})\.\s+\S/))) {
      const n = parseInt(m[1], 10);
      if (n === lastKhoan + 1) { tao('khoan', 'khoản ' + n, page, s, cur.dieu); lastKhoan = n; lastDiem = -1; dong('diem'); continue; }
    }
    if (cur.dieu && (m = s.match(/^([a-zđ])\)\s+\S/))) {
      const i = CHU.indexOf(m[1]);
      if (i === lastDiem + 1) { tao('diem', 'điểm ' + m[1], page, s, cur.khoan || cur.dieu); lastDiem = i; continue; }
    }
    noi(s, page);
  }
  return { roots, warn, st };
}

// ---------- kiểu hành chính: I. > 1. > a) > - ----------
function parseHanhChinh(lines) {
  const { roots, warn, st, tao, noi, dong } = boDem();
  const cur = st.cur;
  let lastLa = 0, lastSo = 0, lastChu = -1;
  for (const { s, page } of lines) {
    let m;
    if ((m = s.match(/^([IVX]{1,5})\.\s+\S/))) {
      const v = laMa(m[1]);
      if (v === lastLa + 1) { tao('lama', m[1] + '.', page, s, null); lastLa = v; lastSo = 0; lastChu = -1; dong('so', 'chu', 'gach'); continue; }
    }
    if ((m = s.match(/^(\d{1,2})\.\s+\S/))) {
      const n = parseInt(m[1], 10);
      if (n === lastSo + 1) { tao('so', n + '.', page, s, cur.lama); lastSo = n; lastChu = -1; dong('chu', 'gach'); continue; }
    }
    if ((m = s.match(/^([a-zđ])\)\s+\S/))) {
      const i = CHU.indexOf(m[1]);
      if (i === lastChu + 1) { tao('chu', m[1] + ')', page, s, cur.so || cur.lama); lastChu = i; dong('gach'); continue; }
    }
    if (/^[-–•]\s+\S/.test(s)) { tao('gach', '-', page, s, cur.chu || cur.so || cur.lama); continue; }
    noi(s, page);
  }
  return { roots, warn, st };
}

// ---------- kiểu thập phân: 1. > 1.1. > 1.1.1. ----------
function parseThapPhan(lines) {
  const { roots, warn, st, tao, noi } = boDem();
  const theo = {};
  for (const { s, page } of lines) {
    const m = s.match(/^(\d+(?:\.\d+)*)\.?\s+\S/);
    if (m && (m[1].includes('.') || parseInt(m[1], 10) < 40)) {
      const cha = m[1].includes('.') ? theo[m[1].replace(/\.\d+$/, '')] : null;
      if (!m[1].includes('.') || cha) { theo[m[1]] = tao('tp', m[1], page, s, cha || null); continue; }
    }
    noi(s, page);
  }
  return { roots, warn, st };
}

function nhanKieu(lines) {
  const dieu = lines.filter((l) => /^dieu\s+\d+\s*[.:]/.test(fold(l.s))).length;
  const tp = lines.filter((l) => /^\d+\.\d+\.?\s+\S/.test(l.s)).length;
  if (dieu >= 3) return 'quy phạm';
  if (tp >= 3) return 'thập phân';
  return 'hành chính';
}
const PARSER = { 'quy phạm': parseQuyPham, 'thập phân': parseThapPhan, 'hành chính': parseHanhChinh };

/** Cắt văn bản thành đoạn: thân văn bản + từng "Phụ lục" đính kèm. */
function cat(pages) {
  const segs = [{ ten: 'Thân văn bản', page: pages[0] ? pages[0].page_no : 1, lines: [] }];
  for (const pg of pages) {
    for (const raw of String(pg.content || '').split(/\r?\n/)) {
      const s = lamSachDong(raw);
      if (!s) continue;
      const f = fold(s);
      const tieuDe = (/^phu luc( [a-z0-9]{1,4})?$/.test(f) || (/^PHỤ LỤC\b/.test(s) && s.length < 60));
      if (tieuDe) { segs.push({ ten: s, page: pg.page_no, lines: [], moi: true }); continue; }
      const sg = segs[segs.length - 1];
      if (sg.moi && sg.lines.length === 0 && s.length < 200 && !/^(dieu|chuong|\d+\.|[ivx]+\.)/.test(f)) { sg.ten += ' — ' + s; sg.moi = false; continue; }
      sg.moi = false;
      sg.lines.push({ s, page: pg.page_no });
    }
  }
  return segs;
}

/** Vị trí bắt đầu từng trang trong chữ nối các dòng bằng "\n" (đoạn bảng/danh mục phẳng). */
function spansOfLines(lines) {
  const spans = [];
  let at = 0;
  for (const l of lines) {
    if (!spans.length || spans[spans.length - 1].page !== l.page) spans.push({ at, page: l.page });
    at += l.s.length + 1;
  }
  return spans;
}

function duyet(nodes, fn, depth = 0) { nodes.forEach((n) => { fn(n, depth); duyet(n.children, fn, depth + 1); }); }

/**
 * Dựng cây cho cả văn bản. pages: [{ page_no, content }].
 * Trả về { segments: [{ten, page, kieu, chars, warn, quoted, roots}], nodes: [phẳng, có seq/parent_seq/path], warn }.
 * nodes dùng để ghi CSDL: seq tăng dần theo thứ tự đọc.
 */
function buildTree(pages) {
  const segs = cat(pages);
  const segments = [], nodes = [];
  let seq = 0, segNo = 0;
  const them = (o) => { seq += 1; nodes.push({ seq, ...o }); return seq; };
  const allWarn = [];

  for (const sg of segs) {
    const chars = sg.lines.reduce((a, l) => a + l.s.length, 0);
    if (!chars) continue;
    segNo += 1;
    let kieu = nhanKieu(sg.lines);
    const { roots, warn, st } = PARSER[kieu](sg.lines);
    if (!roots.length) kieu = 'bảng/danh mục phẳng';
    const phu = segNo > 1 || sg.ten !== 'Thân văn bản';
    const segInfo = { no: segNo, ten: sg.ten, page: sg.page, kieu, chars, warn, quoted: st.quoted, roots };
    segments.push(segInfo);
    warn.forEach((w) => allWarn.push(`[${sg.ten.slice(0, 30)}] ${w}`));

    const kind = kieu;
    const segPath = phu ? sg.ten.slice(0, 120) : '';
    const nho = (label, parent) => (parent ? `${parent} > ${label}` : label);
    // nút gốc của đoạn phụ lục: để tra theo "Phụ lục I"
    let segSeq = null;
    if (phu) {
      segSeq = them({ parent_seq: null, segment_no: segNo, segment_name: sg.ten, kind, level: 'phuluc', label: sg.ten.slice(0, 60), path: segPath, page_no: sg.page, content: '' });
    }
    if (!roots.length) {
      // bảng/danh mục: giữ nguyên chữ để chat vẫn đọc được, nhưng không chia nhỏ
      them({ parent_seq: segSeq, segment_no: segNo, segment_name: sg.ten, kind, level: 'doan', label: phu ? 'nội dung' : 'toàn văn', path: nho('nội dung', segPath), page_no: sg.page, content: sg.lines.map((l) => l.s).join('\n'), spans: spansOfLines(sg.lines) });
      continue;
    }
    if (st.preambleText) {
      them({ parent_seq: segSeq, segment_no: segNo, segment_name: sg.ten, kind, level: 'mo_dau', label: 'phần mở đầu', path: nho('phần mở đầu', segPath), page_no: st.preamblePage || sg.page, content: st.preambleText, spans: st.preambleSpans });
    }
    const rec = (n, parentSeq, parentPath) => {
      const path = nho(n.label, parentPath);
      const mySeq = them({ parent_seq: parentSeq, segment_no: segNo, segment_name: sg.ten, kind, level: n.level, label: n.label, path, page_no: n.page, content: n.text, spans: n.spans, head: n.level === 'dieu' ? String(n.title || '').length : 0 });
      n.children.forEach((c) => rec(c, mySeq, path));
    };
    roots.forEach((r) => rec(r, segSeq, segPath));
  }
  return { segments, nodes, warn: allWarn };
}

/**
 * Tách chữ của một nút thành từng câu. Cắt ở . ; ? ! : khi sau đó là khoảng trắng rồi chữ hoa, số, ngoặc hoặc gạch;
 * "1.2", "5.000" không bị cắt. Mảnh quá ngắn (dưới 25 ký tự) nối vào câu trước để câu có nghĩa đủ.
 */
function splitSentences(text) {
  return splitSentencesAt(text).map((x) => x.text);
}

/**
 * Như splitSentences, kèm vị trí bắt đầu và kết thúc của câu trong chữ gốc (để tra ra số trang).
 * Hàng bảng Markdown ("| 11 | Chlorosarin: … | … |") không cắt tiếp: mỗi hàng là MỘT câu, kèm tên cột (bang-markdown.js).
 * Trước đây hàng bảng bị xé ở dấu hai chấm sau tên hóa chất và mất quan hệ hàng-cột.
 */
function splitSentencesAt(text) {
  const src = String(text || '');
  if (!/^[ \t]*\|.*\|[ \t]*\r?$/m.test(src)) return splitPlainAt(src);
  const out = [];
  for (const k of tachBang(src).khoi) {
    if (k.loai === 'hang') { out.push({ text: k.text, at: k.at, end: Math.max(k.at, k.end - 1) }); continue; }
    for (const x of splitPlainAt(src.slice(k.at, k.end))) out.push({ text: x.text, at: x.at + k.at, end: x.end + k.at });
  }
  return out;
}

/** Cắt câu cho chữ thường (không có bảng). */
function splitPlainAt(text) {
  const src = String(text || '');
  const cuts = [0];
  const hard = new Set(); // chỗ cắt cứng: ranh giới khối (dòng) trong PDF, không nối với câu trước dù ngắn
  // Mỗi dòng của trang đã là một khối. Chỉ nối dòng vào dòng trước khi dòng trước chưa kết thúc câu và dòng sau viết thường
  // (đoạn bị gãy dòng hoặc vắt qua hai trang, tiêu đề nhiều dòng)
  for (const m of src.matchAll(/\n+/g)) {
    const prev = src.slice(0, m.index).trimEnd();
    const next = src.slice(m.index + m[0].length);
    const tiep = prev && !/[.;:!?”"…)]$/.test(prev)
      && (/^\p{Ll}/u.test(next) || (/^(?:Điều|Mục|Chương|Phần)\s+\S/u.test(next) && !/^(?:Điều|Mục)\s+\d+[a-zA-Z]?\s*[.:]/u.test(next) && !/^(?:Chương|Phần)\s+\S+\s*$/u.test(next.split('\n')[0])));
    if (!tiep && next.trim()) { const at = m.index + m[0].length; cuts.push(at); hard.add(at); }
  }
  // Trong một khối: cắt sau dấu ; (trừ khi vế sau là danh sách điều khoản viện dẫn: khoản…, điểm…, Điều…), sau . ? ! : khi chữ sau
  // viết hoa hoặc số, và trước đầu mục a) b) đứng giữa dòng. Số thứ tự đứng một mình (1., a., Điều 5.) dính vào câu sau.
  const RE = /(?:(?<=;)[ \t]+(?!(?:khoản|điểm|Điều|mục)\s)|(?<=[.?!:])(?<!(?:^|\s)(?:\d{1,3}|[a-zđ]|Điều\s\d+[a-z]?|Chương\s\S+|Mục\s\S+|Phần\s\S+)\.)[ \t]+(?=[\p{Lu}\p{N}(“"\-–])|[ \t]+(?=[a-zđ]\)\s))/gu;
  for (const m of src.matchAll(RE)) cuts.push(m.index + m[0].length);
  const sorted = [...new Set(cuts)].sort((a, b) => a - b);
  const pieces = sorted.map((from, k) => ({ from, to: k + 1 < sorted.length ? sorted[k + 1] : src.length }));
  const out = [];
  for (const piece of pieces) {
    const t = src.slice(piece.from, piece.to).replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const prev = out[out.length - 1];
    if (prev && !hard.has(piece.from) && (t.length < 10 || prev.text.length < 10)) { prev.text += ' ' + t; prev.to = piece.to; } else out.push({ text: t, from: piece.from, to: piece.to });
  }
  return out.map((x) => ({ text: x.text, at: x.from, end: Math.max(x.from, x.to - 1) }));
}

/** Trang chứa vị trí `at` của chữ, theo các mốc spans của nút. */
function pageAt(spans, at, fallback) {
  if (!spans || !spans.length) return fallback;
  let page = spans[0].page;
  for (const sp of spans) if (sp.at <= at) page = sp.page; else break;
  return page;
}

let tableReady = false;
async function ensureTable(pool) {
  if (tableReady) return;
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.DOCUMENT_CLAUSE', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.DOCUMENT_CLAUSE (
        clause_id    BIGINT IDENTITY(1,1) PRIMARY KEY,
        file_id      VARCHAR(50)    NOT NULL,
        seq          INT            NOT NULL,           -- thứ tự đọc trong văn bản
        parent_seq   INT            NULL,               -- nút cha (seq), NULL = gốc
        segment_no   INT            NOT NULL,           -- 1 = thân văn bản, 2.. = phụ lục
        segment_name NVARCHAR(200)  NULL,
        kind         NVARCHAR(40)   NOT NULL,           -- quy phạm | hành chính | thập phân | bảng/danh mục phẳng
        level        VARCHAR(12)    NOT NULL,           -- phan, chuong, muc, dieu, khoan, diem, lama, so, chu, gach, tp, phuluc, mo_dau, doan
        label        NVARCHAR(60)   NOT NULL,
        path         NVARCHAR(400)  NOT NULL,           -- vd: Chương 2 > Điều 6 > khoản 1
        page_no      INT            NULL,
        content      NVARCHAR(MAX)  NOT NULL,
        char_len     INT            NOT NULL,
        created_at   DATETIME2      NOT NULL DEFAULT SYSDATETIME()
      );
      CREATE INDEX IX_DOCUMENT_CLAUSE_file ON dbo.DOCUMENT_CLAUSE (file_id, seq);
    END
    IF OBJECT_ID(N'dbo.DOCUMENT_SENTENCE', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.DOCUMENT_SENTENCE (
        sentence_id BIGINT IDENTITY(1,1) PRIMARY KEY,
        file_id     VARCHAR(50)   NOT NULL,
        sent_no     INT           NOT NULL,             -- số câu trong văn bản (mã S<sent_no> mà model trích)
        clause_seq  INT           NOT NULL,             -- nút DOCUMENT_CLAUSE.seq chứa câu này
        page_no     INT           NULL,             -- trang bắt đầu của câu
        page_end    INT           NULL,             -- trang kết thúc (khác page_no khi câu vắt sang trang sau)
        text        NVARCHAR(MAX) NOT NULL,
        char_len    INT           NOT NULL
      );
      CREATE INDEX IX_DOCUMENT_SENTENCE_file ON dbo.DOCUMENT_SENTENCE (file_id, sent_no);
    END
    IF COL_LENGTH(N'dbo.DOCUMENT_SENTENCE', N'page_end') IS NULL ALTER TABLE dbo.DOCUMENT_SENTENCE ADD page_end INT NULL;`);
  await require('./xoa-sach').donVaKhoa(pool);
  tableReady = true;
}

/** Dựng lại cây của một tài liệu từ DOCUMENT_PAGE rồi thay toàn bộ dòng cũ. Trả về { nodes, warn } hoặc null nếu chưa có trang. */
async function saveTree({ pool, sql }, fileId) {
  await ensureTable(pool);
  const pages = (await pool.request().input('f', sql.VarChar(50), fileId)
    .query('SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no')).recordset;
  if (!pages.length) return null;
  const { nodes, warn, segments } = buildTree(pages);
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).input('f', sql.VarChar(50), fileId).query('DELETE FROM dbo.DOCUMENT_CLAUSE WHERE file_id = @f');
    // Ghi một lần bằng OPENJSON (không dùng bulk: lớp đo thời gian của backend bọc request và làm hỏng kết quả bulk)
    const rows = nodes.map((n) => ({
      seq: n.seq, parent_seq: n.parent_seq, segment_no: n.segment_no, segment_name: (n.segment_name || '').slice(0, 200),
      kind: n.kind, level: n.level, label: (n.label || '').slice(0, 60), path: (n.path || '').slice(0, 400),
      page_no: n.page_no, content: n.content || '',
    }));
    if (rows.length) {
      await new sql.Request(tx).input('f', sql.VarChar(50), fileId).input('j', sql.NVarChar(sql.MAX), JSON.stringify(rows)).query(`
        INSERT INTO dbo.DOCUMENT_CLAUSE (file_id, seq, parent_seq, segment_no, segment_name, kind, level, label, path, page_no, content, char_len)
        SELECT @f, seq, parent_seq, segment_no, segment_name, kind, level, label, path, page_no, content, LEN(content)
        FROM OPENJSON(@j) WITH (
          seq INT, parent_seq INT, segment_no INT, segment_name NVARCHAR(200), kind NVARCHAR(40), level VARCHAR(12),
          label NVARCHAR(60), path NVARCHAR(400), page_no INT, content NVARCHAR(MAX)
        )`);
    }
    await new sql.Request(tx).input('f', sql.VarChar(50), fileId).query('DELETE FROM dbo.DOCUMENT_SENTENCE WHERE file_id = @f');
    const cau = [];
    let no = 0;
    for (const n of nodes) {
      for (const x of splitSentencesAt(n.content)) {
        no += 1;
        cau.push({ no, seq: n.seq, page: pageAt(n.spans, x.at, n.page_no), pageEnd: pageAt(n.spans, x.end, n.page_no), text: x.text });
      }
    }
    if (cau.length) {
      await new sql.Request(tx).input('f', sql.VarChar(50), fileId).input('j', sql.NVarChar(sql.MAX), JSON.stringify(cau)).query(`
        INSERT INTO dbo.DOCUMENT_SENTENCE (file_id, sent_no, clause_seq, page_no, page_end, text, char_len)
        SELECT @f, no, seq, page, pageEnd, text, LEN(text)
        FROM OPENJSON(@j) WITH (no INT, seq INT, page INT, pageEnd INT, text NVARCHAR(MAX))`);
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
  return { nodes: nodes.length, warn, segments: segments.length };
}

module.exports = { buildTree, saveTree, splitSentences, splitSentencesAt, pageAt, ensureTable, cat, nhanKieu, duyet, SUA_DOI, fold };
