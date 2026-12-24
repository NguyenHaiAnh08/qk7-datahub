'use strict';
// Bảng Markdown trong chữ OCR -> mỗi hàng một câu, kèm tên cột ("TT: 11; Tên: …; Mã số CAS: …").
// Dùng ở bước cắt câu (clause-tree.js) để hàng bảng không bị xé ở dấu hai chấm, và để mỗi hàng mang theo nghĩa của cột.
// Bước OCR bỏ dòng kẻ "|---|", nên hàng đầu của mỗi khối bảng được coi là hàng tiêu đề, trừ khi đó là phần nối của bảng ngay trước.

const chuan = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const laHang = (l) => /^\s*\|.*\|\s*$/.test(l);
const tachO = (l) => l.trim().slice(1, -1).split(/(?<!\\)\|/).map((x) => chuan(x.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, ' ')));
const laKe = (o) => o.every((x) => /^:?-+:?$/.test(x));

/**
 * Trả các khối theo thứ tự, kèm vị trí trong chữ gốc (at: đầu, end: cuối, không gồm):
 *  {loai:'chu', text, at, end}  chữ thường, đưa vào bộ cắt câu như cũ;
 *  {loai:'hang', text, at, end, lech_cot} một hàng bảng, ghi thẳng thành MỘT câu.
 * bangTruoc: tiêu đề cột của bảng ngay trước (bảng nối trang). bang_cuoi: tiêu đề cột của bảng cuối, khi sau nó không còn chữ.
 */
function tachBang(content, bangTruoc = null) {
  const src = String(content ?? '');
  const dong = [];
  let pos = 0;
  for (const raw of src.split('\n')) { const s = raw.replace(/\r$/, ''); dong.push({ s, at: pos, end: pos + s.length }); pos += raw.length + 1; }
  const khoi = [];
  let chu = [], truoc = bangTruoc;
  const xa = () => {
    const t = chu.map((d) => d.s).join('\n').trim();
    if (t) { khoi.push({ loai: 'chu', text: t, at: chu[0].at, end: chu[chu.length - 1].end }); truoc = null; }
    chu = [];
  };
  for (let i = 0; i < dong.length;) {
    if (!laHang(dong[i].s)) { chu.push(dong[i]); i += 1; continue; }
    xa();
    let hang = [];
    while (i < dong.length && laHang(dong[i].s)) { hang.push({ o: tachO(dong[i].s), at: dong[i].at, end: dong[i].end }); i += 1; }
    const ke = hang.findIndex((h) => laKe(h.o));
    hang = hang.filter((h) => !laKe(h.o));
    if (!hang.length) continue;
    // Nối bảng trước: cùng số cột, và khối này không tự có dòng kẻ ngay sau hàng đầu (hoặc hàng đầu bắt đầu bằng số thứ tự)
    const noi = truoc && truoc.length === hang[0].o.length && (ke !== 1 || /^\d+\.?$/.test(hang[0].o[0]));
    const dau0 = hang[0];
    const cot = noi ? truoc : hang.shift().o;
    // Tiêu đề lặp lại ở đầu trang sau (nằm ở đầu khối hoặc giữa khối khi hai trang nối liền): bỏ, không thành hàng dữ liệu
    const key = (o) => { const a = o.map((x) => x.toLowerCase()); while (a.length && !a[a.length - 1]) a.pop(); return a.join('|'); };
    hang = hang.filter((h) => key(h.o) !== key(cot));
    if (!noi && !hang.length) { // chỉ có một hàng: giữ làm câu, không mất chữ
      const t = cot.filter(Boolean).join(' | ');
      if (t) khoi.push({ loai: 'hang', lech_cot: false, text: t, at: dau0.at, end: dau0.end });
    }
    for (const h of hang) {
      if (h.o.every((x) => !x)) continue;
      const n = Math.max(h.o.length, cot.length);
      khoi.push({
        loai: 'hang', lech_cot: h.o.length !== cot.length, at: h.at, end: h.end,
        text: Array.from({ length: n }, (_, j) => [cot[j] || `Cột ${j + 1}`, h.o[j] || '[trống]'])
          .filter(([ten, v]) => !(v === '[trống]' && /^Cột \d+$/.test(ten))) // cột thừa rỗng ở cuối hàng (OCR) thì bỏ
          .map(([ten, v]) => `${ten}: ${v}`).join('; '),
      });
    }
    truoc = cot;
  }
  xa();
  return { khoi, bang_cuoi: truoc };
}

module.exports = { tachBang, laHang };
