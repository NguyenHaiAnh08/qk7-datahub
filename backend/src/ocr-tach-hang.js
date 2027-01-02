// Tách "hàng" gồm vài ô nằm ngang (CHÍNH PHỦ | CỘNG HÒA XÃ HỘI…, Số: … | Hà Nội, ngày …) thành từng khối riêng.
// OCR đọc các ô cùng hàng thành một dòng; layout giữ từng ô với khung, nên dựa vào khoảng trống ngang giữa hai ô để tách.
const norm = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
const GAP = 14; // pt: khoảng trống ngang tối thiểu giữa hai ô để coi là hai khối

function tachHang(content, layout) {
  if (!layout || !Array.isArray(layout.items) || !layout.items.length) return content;
  const items = layout.items;
  let cursor = 0;
  const out = [];
  for (const raw of String(content || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('|')) { out.push(raw); continue; }
    const key = norm(line);
    let done = false;
    search: for (let start = cursor; start < Math.min(items.length, cursor + 10); start += 1) {
      let joined = '';
      for (let end = start; end < Math.min(items.length, start + 4); end += 1) {
        if (items[end].cell) break;
        joined = norm(`${joined} ${items[end].t}`);
        if (joined === key) {
          const parts = [[items[start].t]];
          for (let k = start + 1; k <= end; k += 1) {
            const sameRow = items[k].b[1] < items[k - 1].b[3] - 2 && items[k].b[3] > items[k - 1].b[1] + 2;
            if (sameRow && items[k].b[0] - items[k - 1].b[2] > GAP) parts.push([items[k].t]);
            else parts[parts.length - 1].push(items[k].t);
          }
          out.push(...parts.map((p) => p.join(' ').trim()));
          cursor = end + 1; done = true;
          break search;
        }
        if (joined.length > key.length) break;
      }
    }
    if (!done) out.push(raw);
  }
  return out.join('\n');
}

module.exports = { tachHang };
