'use strict';
// Câu hỏi nhiều vế ("A là bao nhiêu, và B do ai quyết định?"): tách thành các câu tự đứng được. Đường chat trả lời từng câu
// bằng đủ quy trình (kiểm quyền, cấp mật, trích dẫn) rồi ghép lại. Không gọi model. Không chắc thì không tách.
const { findRef } = require('./ai-article');

const MAX_VE = 4;
const HOI = /(?<![\p{L}])(bao nhiêu|bao lâu|bao giờ|mấy|ai|khi nào|lúc nào|nào|đâu|gì|ra sao|thế nào|vì sao|tại sao|được không|hay không|đúng không)(?![\p{L}])/iu;
const HOI_CUOI = new RegExp(`${HOI.source}$`, 'iu');
const KHAC = /\s*,?\s*(?:có gì khác nhau|khác nhau (?:như )?(?:thế nào|ra sao|chỗ nào|ở đâu|gì))/iu;
// Vế sau mở đầu bằng các từ này là thiếu chủ ngữ: mượn của vế trước
const DONG_TU = 'phải|có|được|bị|do|gồm|bao gồm|cần|thông báo|nộp|gửi|báo cáo|bãi bỏ|quy định|hưởng|trả|cấp|ban hành|ký|thực hiện|trình|yêu cầu|áp dụng|sửa đổi|thay thế|hết hạn|là';
const GIOI_TU = 'trong|từ|đến|vào|ở|tại|trước|sau|với|cho|bằng';
// Chỗ chủ ngữ kết thúc (không nhầm "bị" trong "thiết bị", "sĩ quan dự bị")
const HET_CHU_NGU = /(?<!thiết|trang|chuẩn|dự)\s(?:phải|được|có|là|gồm|bao gồm|cần|sẽ|bị|do|không)(?![\p{L}])/iu;
const MO_DONG_TU = new RegExp(`^(?:${DONG_TU})(?![\\p{L}])`, 'iu');
const MO_GIOI_TU = new RegExp(`^(?:${GIOI_TU})(?![\\p{L}])`, 'iu');
const THAY = /^(?:nó|họ|chúng|đó|điều đó|việc đó)(?![\p{L}])|(?<![\p{L}])(?:đó|ấy)(?![\p{L}])/iu;
const NOI = [/\s*[;,]\s*còn\s+/giu, /\s*;\s*(?:và\s+|đồng thời\s+)?/giu, /\s*,\s*(?:và|đồng thời)\s+/giu, /\s+(?:và|đồng thời|còn)\s+/giu, /\s*,\s+/gu];

const gon = (s) => String(s || '').replace(/\s+/g, ' ').replace(/^[\s,;:.]+|[\s,;:.?]+$/g, '').trim();
const demTu = (s) => s.split(' ').filter(Boolean).length;
const coVanBan = (s) => Boolean(findRef(` ${s.toLowerCase()} `).ref);

/** Hai bên của một chỗ nối có thật sự là hai câu hỏi không. */
function haiCauHoi(trai, phai) {
  if (!HOI.test(trai) || !HOI.test(phai) || THAY.test(phai)) return false;
  if (demTu(trai) <= 3 && HOI_CUOI.test(trai)) return false;                    // "cơ quan nào và đơn vị nào chịu trách nhiệm"
  if ((demTu(phai) < 3 && !/^(?:do )?ai /iu.test(phai)) || (demTu(phai) <= 4 && /^(?:bao nhiêu|mấy)/iu.test(phai))) return false; // "bao nhiêu năm và bao nhiêu tháng"
  if (/^\S+(?: \S+)? nào\s*,/iu.test(phai)) return false;                        // "điểm nào, khoản nào, Điều nào của Luật…"
  return true;
}

function catNoi(cau) {
  for (const re of NOI) for (const m of cau.matchAll(re)) {
    const trai = gon(cau.slice(0, m.index)), phai = gon(cau.slice(m.index + m[0].length));
    if (/^\s*,\s+$/.test(m[0]) && / nào$/iu.test(trai) && /^\S+ nào(?![\p{L}])/iu.test(phai)) continue; // liệt kê, không phải hai câu
    if (haiCauHoi(trai, phai)) return [...catNoi(trai), ...catNoi(phai)];
  }
  return [cau];
}

/** "phải nộp lại trong mấy ngày" + vế trước "Giấy phép X có thời hạn bao lâu" -> "Giấy phép X phải nộp lại trong mấy ngày" */
function themChuNgu(ve, truoc) {
  if (MO_DONG_TU.test(ve)) {
    const m = HET_CHU_NGU.exec(truoc);
    const chu = m && truoc.slice(0, m.index).trim();
    return chu && demTu(chu) >= 2 && !HOI.test(chu) ? `${chu} ${ve}` : ve;
  }
  if (MO_GIOI_TU.test(ve) && demTu(ve) <= 8 && !ve.includes(',')) {
    const h = HOI.exec(truoc);
    const nen = h && truoc.slice(0, h.index).replace(new RegExp(`\\s+(?:${GIOI_TU}|là|thời gian|thời hạn)\\s*$`, 'iu'), '').trim();
    return nen && demTu(nen) >= 3 ? `${nen} ${ve}` : ve;
  }
  return ve;
}

/** Hai câu hỏi gần như cùng chữ. */
function trung(a, b) {
  const A = new Set(a.toLowerCase().split(' ')), B = new Set(b.toLowerCase().split(' '));
  return [...A].filter((w) => B.has(w)).length / Math.min(A.size, B.size) >= 0.6;
}

/** "P và Q" với P, Q cùng từ đầu: "nhóm điểm a, b và nhóm điểm d" (chữ "và" nằm trong P không bị tính). */
function doiBen(s) {
  const dau = s.split(' ')[0].toLowerCase();
  for (const m of s.matchAll(/\s+(?:và|với)\s+/giu)) {
    const q = s.slice(m.index + m[0].length);
    if (q.toLowerCase().startsWith(`${dau} `) && demTu(s.slice(0, m.index)) >= 2) return [gon(s.slice(0, m.index)), gon(q)];
  }
  return null;
}

function soSanh(cau) {
  const mb = /^(?:hãy\s+)?so sánh\s+(.*?)\s*:?\s*một bên\s+(.+?)[,;]?\s*(?:và\s+)?(?:bên kia|một bên|bên còn lại)\s+(.+)$/iu.exec(cau);
  if (mb) return { dau: mb[1], ve: [gon(mb[2]), gon(mb[3])] };
  // "Thời hạn A và thời hạn B, cái nào dài hơn"
  const hon = /^(.+?),\s*(?:cái|bên|loại|mức|trường hợp)\s+nào\s+.*hơn$/iu.exec(cau);
  const h2 = hon && doiBen(hon[1]);
  if (h2) return { dau: '', ve: h2.map((x) => `${x} là bao nhiêu`) };
  // "So sánh T khi P với trường hợp Q" (so sánh hai VĂN BẢN đã có đường riêng ở ai-tra-cuu.js)
  const ssk = !coVanBan(cau) && /^(?:hãy\s+)?so sánh\s+(.+?)\s+(khi|đối với|trong|của)\s+(.+?)\s+(?:với|và)\s+(.+)$/iu.exec(cau);
  if (ssk) return { dau: '', ve: [gon(`${ssk[1]} ${ssk[2]} ${ssk[3]} là gì`), gon(`${ssk[1]} ${/^trường hợp/iu.test(ssk[4]) ? 'trong' : ssk[4].toLowerCase().startsWith(`${ssk[2].toLowerCase()} `) ? '' : ssk[2]} ${ssk[4]} là gì`)] };
  const ll = /^(.+?)\s+lần lượt\s+((?:là|bằng|trong|do|ở)\s.+)$/iu.exec(cau); const lb = ll && doiBen(ll[1]);
  if (lb && lb.every((x) => demTu(x) >= 4)) return { dau: '', ve: lb.map((x) => `${x} ${ll[2]}`) };
  const k = KHAC.exec(cau);
  if (!k) return null;
  const truoc = gon(cau.slice(0, k.index)), sau = gon(cau.slice(k.index + k[0].length));
  const giua = /^(.*?)\s*giữa\s+(.+)$/iu.exec(sau);
  if (giua && truoc) {
    const b = doiBen(gon(giua[2].replace(/\s+về\s+[^,]+$/iu, ''))); const ve = /\s+(về\s+[^,]+)$/iu.exec(sau);
    return b && { dau: '', ve: b.map((x) => gon(`${truoc}${ve ? ` ${ve[1]}` : ''} đối với ${x} là gì`)) };
  }
  // "Chế độ X giữa P và Q khác nhau thế nào về Z"
  const tg = /^(.+?)\s+giữa\s+(.+)$/iu.exec(truoc); const tb = tg && doiBen(tg[2]);
  if (tb) return { dau: '', ve: tb.map((x) => gon(`${tg[1]}${/^về\s/iu.test(sau) ? ` ${sau}` : ''} đối với ${x} là gì`)) };
  // "Với P và Q, mức phụ cấp khác nhau thế nào"
  const voi = /^(?:với|đối với|giữa)\s+(.+),\s*([^,]+)$/iu.exec(truoc);
  const b = voi && doiBen(voi[1]);
  // "Thời hạn A và thời hạn B khác nhau thế nào"; hai vế ngắn ("Quyết định 1 và Quyết định 2") là so sánh hai văn bản, để đường riêng
  const tr = !voi && doiBen(truoc);
  if (tr && tr.every((x) => demTu(x) >= 5)) return { dau: '', ve: tr.map((x) => `${x} là ${/^(?:thời|mức|số|tỷ lệ|hạn)/iu.test(x) ? 'bao nhiêu' : 'gì'}`) };
  return b ? { dau: '', ve: b.map((x) => gon(`${voi[2]} đối với ${x} là gì`)) } : null;
}

/** @returns {null | {ve: {hien:string, hoi:string}[], du:number}} null: câu một vế. du: số vế vượt trần chưa xử lý */
function tachVe(question) {
  let cau = String(question || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (cau.length < 20 || cau.length > 1500) return null;
  // Văn bản nêu một lần ở đầu câu áp dụng cho mọi vế
  let phamVi = '';
  const dau = /^(?:theo|trong|tại|ở)\s+([^,:]{3,60}?)\s*[,:]\s*(?=\S)/iu.exec(cau);
  if (dau && coVanBan(dau[1])) { phamVi = gon(dau[1]); cau = cau.slice(dau[0].length); }

  let ve;
  const ss = soSanh(gon(cau));
  const so = cau.split(/(?:^|[\s;,.])\(?\d\)\s+/u).map(gon).filter(Boolean);
  if (ss) {
    ve = ss.ve;
    if (!phamVi && coVanBan(ss.dau)) phamVi = gon(ss.dau.replace(/^.*?(?:trong|của|theo)\s+/iu, ''));
  } else if (/(?:^|\s)\(?1\)\s/u.test(cau) && so.length >= 2 && so.filter((x) => HOI.test(x)).length >= 2) {
    ve = so.filter((x) => HOI.test(x));
  } else {
    // Câu kể đứng trước câu hỏi là bối cảnh chung cho các vế
    const tho = cau.split(/(?<=[\p{L}\d)][.?!])\s+(?=\p{Lu})/u).filter(Boolean);
    // Có câu kết bằng "?" thì câu kết bằng "." là lời kể, dù có chữ "như thế nào" ("Họ cần biết phải làm gì. Ai phụ trách?")
    const coDauHoi = tho.some((x) => /\?$/.test(x));
    const laHoi = (x) => HOI.test(x) && (!coDauHoi || /\?$/.test(x));
    const doan = tho.map(gon), hoi = tho.filter(laHoi).map(gon), ke = tho.filter((x) => !laHoi(x)).map(gon);
    // Hỏi lại cùng một ý, hoặc hỏi xác nhận câu ngay trước: vẫn là một câu
    if (hoi.length > 1 && hoi.some((x, i) => i && (/đúng không$/iu.test(x) || trung(hoi[i - 1], x)))) return null;
    const nen = ke.length && doan.indexOf(hoi[0]) > doan.indexOf(ke[0]) ? `${ke.join('. ')}. ` : '';
    ve = hoi.flatMap((x) => catNoi(x).map((v, i, a) => (i ? themChuNgu(v, a[0]) : v))).map((v) => nen + v);
  }
  if (ve.length < 2) return null;
  const out = ve.slice(0, MAX_VE).map((v) => ({
    hien: `${v[0].toUpperCase()}${v.slice(1)}?`,
    hoi: `${phamVi && !/^theo\s+\S*\d+\/\S*\s*,/iu.test(v) ? `Theo ${phamVi}, ${v}` : v}?`,
  }));
  return { ve: out, du: Math.max(0, ve.length - MAX_VE) };
}

const AI_TAT = /Trợ lý AI chưa trả lời được lúc này/;

/** Ghép kết quả các vế thành một câu trả lời; số thứ tự trích dẫn [p.X:n] được đánh lại theo danh sách chung. */
function ghepTraLoi({ ve, ketQua, salutation, du = 0 }) {
  const citations = []; const doan = [];
  ketQua.forEach((r, i) => {
    let text = String(r?.answer || '').trim();
    if (salutation && text.startsWith(salutation)) text = text.slice(salutation.length);
    text = text.replace(/^\s*Báo cáo (?:đồng chí|Đồng chí)[^\n]{0,120}?[.,:]\s*\n/u, '').trim();
    const cit = Array.isArray(r?.citations) ? r.citations : []; const goc = citations.length;
    const motVanBan = cit.length && cit.every((c) => c.file_id === cit[0].file_id);
    text = text.replace(/\[p\.(\d+)(?::(\d+))?\]/g, (tag, p, n) => (n ? `[p.${p}:${goc + Number(n)}]` : motVanBan ? `[p.${p}:${goc + 1}]` : tag));
    citations.push(...cit);
    doan.push(`**${i + 1}. ${ve[i].hien}**\n${text || 'Chưa trả lời được vế này.'}`);
  });
  if (du) doan.push(`(Câu hỏi có ${ve.length + du} vế, mới trả lời ${ve.length} vế đầu; đồng chí hỏi tiếp các vế còn lại.)`);
  return {
    answer: [salutation, ...doan].filter(Boolean).join('\n\n'),
    citations, requires_biometric: ketQua.some((r) => r?.requires_biometric),
  };
}

/** Lịch sử cho vế sau: vế không nêu văn bản thì hiểu là văn bản vế trước vừa trả lời (cùng cách với hỏi nối tiếp). */
function noiLichSu(history, ve, r) {
  const cit = r?.citations || [];
  if (coVanBan(ve.hoi)) return [...history, { role: 'user', content: ve.hoi }];
  if (!cit.length || AI_TAT.test(r.answer) || cit.some((c) => c.file_id !== cit[0].file_id)) return history;
  return [...history, { role: 'user', content: ve.hoi }, { role: 'assistant', content: `Trong ${cit[0].document_code}:\n${r.answer}` }];
}

/** Chạy hàm xử lý chat cho một vế: req giữ nguyên người dùng, phiên, token (chỉ thay body); res giả chỉ giữ lại kết quả. */
async function chayMotVe(handler, req, body) {
  const con = Object.create(req, { body: { value: body }, laVe: { value: true } });
  let out = null;
  const res = {
    statusCode: 200, headersSent: false,
    status(code) { this.statusCode = code; return this; },
    json(b) { if (!out) { out = { status: this.statusCode, body: b }; this.headersSent = true; } return this; },
    send(b) { return this.json(b); }, setHeader() { return this; }, set() { return this; }, on() { return this; },
  };
  await handler(con, res);
  return out || { status: 500, body: null };
}

module.exports = { tachVe, ghepTraLoi, noiLichSu, chayMotVe, coVanBan };
