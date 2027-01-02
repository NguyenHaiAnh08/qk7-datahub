// ============================================================
// ai-facts.js — Các thông tin có sẵn trong bố cục văn bản, lấy thẳng từ chữ đã đọc, không cần model:
// số hiệu, loại văn bản, cơ quan ban hành, địa danh, giờ ký số, quốc hiệu, số trang, căn cứ, bảng, phụ lục, mục lưu.
// Mỗi mục nhận (d, pages) và trả { text, page } hoặc null khi chữ đã đọc không có.
// Tên mục (kind) trùng tên nhóm trong ai-intents.json.
// ============================================================

// Ký hiệu loại văn bản đứng sau dấu "/" trong số hiệu
const TYPE_BY_MARK = {
  'QĐ': 'Quyết định', 'NĐ': 'Nghị định', 'TT': 'Thông tư', 'TTLT': 'Thông tư liên tịch', 'CT': 'Chỉ thị', 'KH': 'Kế hoạch',
  'TB': 'Thông báo', 'HD': 'Hướng dẫn', 'HDLT': 'Hướng dẫn liên tịch', 'NQ': 'Nghị quyết', 'CV': 'Công văn', 'BC': 'Báo cáo',
  'TTr': 'Tờ trình', 'ĐA': 'Đề án', 'QC': 'Quy chế', 'QĐi': 'Quy định', 'KL': 'Kết luận', 'CTr': 'Chương trình',
};

const shorten = (text, max) => (text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text);

const linesOf = (pages) => pages.flatMap((p) => String(p.content || '').normalize('NFC').split(/\r?\n/)
  .map((line) => ({ line: line.trim(), page: p.page_no })).filter((l) => l.line));

const firstPageLines = (pages) => linesOf(pages.slice(0, 1));

/** Loại văn bản theo ký hiệu trong số hiệu: "6984/QĐ-BQP" -> Quyết định. */
function typeOfCode(code) {
  const mark = String(code || '').match(/\/([^-/\s]+)/u)?.[1];
  return mark ? TYPE_BY_MARK[mark] || TYPE_BY_MARK[mark.toUpperCase()] || null : null;
}

/** Cơ quan ban hành: dòng "Ký bởi:" của chữ ký số, nếu không có thì thôi (không đoán). */
function agencyOf(pages) {
  const hit = linesOf(pages.slice(0, 1)).find((l) => /^Ký bởi\s*:/.test(l.line));
  return hit ? { text: hit.line.replace(/^Ký bởi\s*:\s*/, ''), page: hit.page } : null;
}

const FACTS = {
  code(d, pages) {
    if (!d.document_code) return null;
    const code = d.document_code;
    const [, number, mark] = code.match(/^([^/]+)\/(.+)$/) || [];
    const type = typeOfCode(code);
    const agency = agencyOf(pages);
    let text = `Số hiệu: ${code}.`;
    if (number && mark) {
      text += `\nSố thứ tự ${number}; ký hiệu ${mark}`;
      if (type) text += ` (${mark.split('-')[0]} là ${type}${mark.includes('-') ? `; phần sau là chữ viết tắt cơ quan ban hành${agency ? `, đầu văn bản ghi: ${agency.text}` : ''}` : ''})`;
      text += '.';
    }
    return { text, page: 1 };
  },

  kind(d) {
    const type = typeOfCode(d.document_code);
    return type ? { text: `Loại văn bản: ${type} (theo ký hiệu ${d.document_code}).`, page: 1 } : null;
  },

  agency(d, pages) {
    const agency = agencyOf(pages);
    return agency ? { text: `Cơ quan ban hành: ${agency.text} (theo dòng "Ký bởi" của chữ ký số).`, page: agency.page } : null;
  },

  place(d, pages) {
    for (const { line, page } of firstPageLines(pages)) {
      const found = line.match(/(?<![\p{L}])(\p{Lu}\p{Ll}*(?:\s\p{Lu}\p{Ll}*){0,3})\s*,\s*ngày/u);
      if (found) return { text: `Nơi ban hành: ${found[1]} (theo dòng "${shorten(found[0], 60)} …" dưới quốc hiệu).`, page };
    }
    return null;
  },

  signtime(d, pages) {
    const hit = linesOf(pages.slice(0, 1)).find((l) => /^Ngày ký\s*:/.test(l.line));
    if (!hit) return null;
    const value = hit.line.replace(/^Ngày ký\s*:\s*/, '');
    const zone = value.match(/[+-]\d{2}:\d{2}$/)?.[0];
    return { text: `Chữ ký số ghi: ${value}${zone ? ` (múi giờ ${zone})` : ''}.`, page: hit.page };
  },

  quochieu(d, pages) {
    const all = firstPageLines(pages).map((l) => l.line).join('\n');
    const nation = all.match(/CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM/u)?.[0];
    const motto = all.match(/Độc lập\s*-\s*Tự do\s*-\s*Hạnh phúc/u)?.[0];
    return nation ? { text: `${nation}${motto ? `\n${motto}` : ''}`, page: 1 } : null;
  },

  pagecount(d, pages) {
    return pages.length ? { text: `Chữ đã đọc có ${pages.length} trang.`, page: 1 } : null;
  },

  cancu(d, pages) {
    const lines = linesOf(pages);
    // Một căn cứ có thể xuống dòng giữa chừng ("… sáng tạo số" / "93/2025/QH15;"): nối tới dấu kết thúc
    const grounds = lines.map((l, i) => {
      if (!/^Căn cứ/.test(l.line)) return null;
      let line = l.line;
      for (let k = i + 1; k < lines.length && k <= i + 6 && !/[;.]$/.test(line); k += 1) {
        if (/^(?:Căn cứ|Theo đề nghị|Xét đề nghị|Điều\s*\d|Chương\s|[^\p{Ll}\d]{12,}$)/u.test(lines[k].line)) break;
        line = `${line} ${lines[k].line}`;
      }
      return { ...l, line };
    }).filter(Boolean);
    if (!grounds.length) return null;
    const proposal = lines.find((l) => /^(Theo đề nghị|Xét đề nghị)/.test(l.line));
    const out = [`Có ${grounds.length} căn cứ:`, ...grounds.map((g, i) => `${i + 1}. ${shorten(g.line, 260)} [p.${g.page}]`)];
    if (proposal) out.push(`Đề nghị: ${shorten(proposal.line, 260)} [p.${proposal.page}]`);
    return { text: out.join('\n'), page: grounds[0].page };
  },

  table(d, pages) {
    const out = [];
    for (const p of pages) {
      const rows = String(p.content || '').normalize('NFC').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('|'));
      if (!rows.length) continue;
      const cols = rows[0].split('|').map((c) => c.trim()).filter(Boolean);
      const data = rows.slice(1).filter((r) => !/^\|[\s:|-]+\|$/.test(r));
      out.push(`Bảng ở trang ${p.page_no}: ${cols.length} cột (${cols.map((c, i) => `${i + 1}. ${shorten(c, 80)}`).join('; ')}); ${data.length} dòng dữ liệu.`);
    }
    return out.length ? { text: out.join('\n'), page: 1 } : null;
  },

  phuluc(d, pages) {
    const lines = linesOf(pages);
    const at = lines.findIndex((l) => /^(PHỤ LỤC|DANH MỤC)/u.test(l.line));
    if (at < 0) return null;
    const head = [lines[at].line];
    for (let i = at + 1; i < lines.length && head.length < 6 && !lines[i].line.startsWith('|'); i += 1) {
      head.push(lines[i].line);
      if (/^\(/.test(lines[i].line) && /\)$/.test(lines[i].line)) break;
    }
    return { text: `Phụ lục / danh mục kèm theo ở trang ${lines[at].page}:\n${head.join(' ')}`, page: lines[at].page };
  },

  chuong(d, pages) {
    const lines = linesOf(pages);
    const seen = new Map();
    lines.forEach((l, i) => {
      const m = l.line.match(/^Chương\s+([IVXLC]+|\d{1,2})\b\s*[.:-]?\s*(.*)$/u);
      if (!m || seen.has(m[1])) return;
      // Tên chương nằm cùng dòng hoặc ngay dòng sau (thường viết hoa)
      let title = m[2].trim();
      if (!title && lines[i + 1] && !/^(Điều|Chương)\s/u.test(lines[i + 1].line)) title = lines[i + 1].line;
      seen.set(m[1], { title: shorten(title, 120), page: l.page });
    });
    if (!seen.size) return { text: 'Văn bản không chia Chương, chỉ gồm các Điều.', page: 1 };
    const list = [...seen].map(([n, c]) => `- Chương ${n}${c.title ? `: ${c.title}` : ''} [p.${c.page}]`);
    return { text: `Gồm ${seen.size} Chương:\n${list.join('\n')}`, page: [...seen.values()][0].page };
  },

  luu(d, pages) {
    const hit = linesOf(pages).find((l) => /^[-•]?\s*Lưu\s*:/.test(l.line));
    return hit ? { text: hit.line.replace(/^[-•]\s*/, ''), page: hit.page } : null;
  },
};

module.exports = { FACTS, typeOfCode };
