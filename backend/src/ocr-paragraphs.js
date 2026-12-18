/**
 * ocr-paragraphs.js — Gom các dòng quét thành đoạn để lưu vào SQL theo đoạn.
 *
 * Luật gom theo bộ OCR2DOCX (giống hàm paragraphs() trong OcrCompareModal.tsx, giữ hai nơi khớp nhau):
 *  - Tiêu đề căn giữa, dòng ngắn nằm bên phải (ngày tháng, chức danh ký) và ô bảng luôn đứng riêng.
 *  - Dòng đầu mục (1. a) - •) và dòng Điều/Chương/Mục/Phần luôn mở đoạn mới.
 *  - Nối vào đoạn trên khi nằm sát ngay dưới, không thụt đầu dòng, và dòng trên chạy gần hết bề ngang
 *    hoặc chưa kết thúc câu.
 * Kết quả: mỗi dòng trong layout.items có số đoạn `g`; chữ lưu một đoạn một dòng (các dòng quét nối bằng dấu cách).
 */

const BULLET = /^(?:[•–-]\s?|(?:\d+|[a-zA-Zđ])[.)]\s)/;
const HEADING = /^(?:Điều\s+\d+[a-zA-Z]?\s*[.:]|Chương|Mục|Phần|[IVX]+\.)\s/;
const SENTENCE_END = /[.:;!?]["”)]?$/;

const percentile = (values, q) => values.slice().sort((a, b) => a - b)[Math.floor(q * (values.length - 1))] || 0;

/** @returns {number[][]} danh sách đoạn, mỗi đoạn là các vị trí trong layout.items */
function groupLines(layout) {
  const items = layout.items;
  const lines = items.filter((i) => !i.cell);
  const wide = lines.filter((i) => i.b[2] - i.b[0] > layout.w * 0.4);
  const left = percentile((wide.length ? wide : lines).map((i) => i.b[0]), 0.1);
  const right = percentile(lines.map((i) => i.b[2]), 0.95);
  const span = Math.max(1, right - left);
  const unit = percentile(lines.map((i) => i.b[3] - i.b[1]), 0.5) || 12;
  const centre = layout.w / 2;
  const blockCentre = (left + right) / 2;

  const alone = (item) => {
    const width = item.b[2] - item.b[0];
    const mid = (item.b[0] + item.b[2]) / 2;
    const letters = item.t.replace(/[^\p{L}]/gu, '');
    const caps = letters.length >= 3 && letters === letters.toUpperCase();
    const centred = width < span * 0.89
      && (Math.abs(mid - centre) < Math.max(10, width * 0.035) || Math.abs(mid - blockCentre) < Math.max(9, width * 0.027))
      && (item.b[0] - left > unit * 1.1 || caps);
    const rightSide = item.b[0] > Math.max(layout.w * 0.47, left + 70) && item.t.length <= 92 && item.b[2] < right - unit * 3;
    return centred || rightSide;
  };

  const groups = [];
  items.forEach((item, index) => {
    const last = groups[groups.length - 1];
    const prev = last && items[last[last.length - 1]];
    const text = item.t.trim();
    const prevText = prev ? prev.t.trim() : '';
    const reachesRight = prev ? prev.b[2] >= left + span * 0.76 : false;
    const joins = prev && !item.cell && !prev.cell && !item.img && !prev.img
      && item.b[1] - prev.b[3] < unit * 0.9 && item.b[1] > prev.b[1] + unit * 0.4
      && item.b[0] < left + unit * 1.2
      && item.b[2] > prev.b[0]
      && !BULLET.test(text) && !HEADING.test(text)
      && !alone(item) && !alone(prev)
      && (reachesRight || (!SENTENCE_END.test(prevText) && !HEADING.test(prevText) && prev.b[2] > right - unit * 8));
    if (joins) last.push(index);
    else groups.push([index]);
  });
  return groups;
}

const norm = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();

/**
 * Nối các dòng chữ cùng đoạn và ghi số đoạn `g` vào từng dòng của layout.
 * Dòng chữ không khớp được với dòng nào của layout (hàng bảng, dấu đỏ...) giữ nguyên là một đoạn riêng.
 * @returns {{content: string, layout: object}} (layout mới; trả nguyên đầu vào nếu không gom được)
 */
function toParagraphs(content, layout) {
  if (!layout || !Array.isArray(layout.items) || !layout.items.length) return { content, layout };
  const groups = groupLines(layout);
  const groupOf = [];
  groups.forEach((members, g) => members.forEach((i) => { groupOf[i] = g; }));

  const lines = String(content || '').split('\n');
  const out = [];
  let cursor = 0;
  let lastGroup = null;
  for (const raw of lines) {
    const line = raw.trim();
    let group = null;
    if (line && !line.startsWith('|')) {
      const key = norm(line);
      // một dòng chữ có thể là một hàng gồm vài khung (hai cột), và vài khung đầu có thể không có trong chữ
      search: for (let start = cursor; start < Math.min(layout.items.length, cursor + 10); start += 1) {
        let joined = '';
        for (let end = start; end < Math.min(layout.items.length, start + 3); end += 1) {
          const item = layout.items[end];
          if (item.cell) break;
          joined = norm(`${joined} ${item.t}`);
          if (joined === key) {
            const set = new Set();
            for (let k = start; k <= end; k += 1) set.add(groupOf[k]);
            group = set.size === 1 ? groupOf[start] : null;
            cursor = end + 1;
            break search;
          }
          if (joined.length > key.length) break;
        }
      }
    }
    if (group !== null && group === lastGroup && out.length) out[out.length - 1] += ` ${line}`;
    else out.push(raw);
    lastGroup = group;
  }
  return {
    content: out.join('\n'),
    layout: { ...layout, items: layout.items.map((item, i) => ({ ...item, g: groupOf[i] })) },
  };
}

module.exports = { groupLines, toParagraphs };
