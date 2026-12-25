/* Xếp chữ trong một ô bảng của màn so sánh OCR. */
export const LINE_STEP = 1.15;

/** Ngắt dòng như bản quét: mỗi chỗ ngắt đặt ở ranh giới từ gần tỉ lệ ký tự đã đọc nhất, nên vẫn dùng được khi
    chữ bị sửa nhẹ (bỏ dấu đầu dòng, dính từ). Chữ khác xa bản đọc thì trả null để tự xuống dòng. */
export const breakLikeScan = (words: string[], counts: number[]): string[] | null => {
  const read = counts.reduce((a, b) => a + b, 0);
  const now = words.reduce((a, w) => a + w.length, 0);
  if (!read || Math.abs(now - read) > read * 0.15) return null;
  const lines: string[] = [];
  let i = 0;
  let used = 0;
  let target = 0;
  counts.forEach((n, line) => {
    target += (n * now) / read;
    const from = i;
    while (i < words.length && (line === counts.length - 1 || used + words[i].length / 2 <= target)) {
      used += words[i].length;
      i += 1;
    }
    if (i > from) lines.push(words.slice(from, i).join(' '));
  });
  return lines;
};

/** Chữ của ô khi mở khung sửa: xuống dòng đúng như đang hiện. */
export const cellDraft = (text: string, counts?: number[]) =>
  (counts && breakLikeScan(text.split(/\s+/).filter(Boolean), counts)?.join('\n')) || text;

/** Chữ người dùng gõ -> chữ lưu (một dòng) và số ký tự từng dòng để dựng lại đúng chỗ ngắt. */
export const cellSave = (draft: string) => {
  const lines = draft.split('\n').map((l) => l.trim()).filter(Boolean);
  return { text: lines.join(' '), n: lines.map((l) => l.replace(/\s+/g, '').length) };
};

/** Chữ trong ô bảng: tự xuống dòng, lấy cỡ lớn nhất (không quá cỡ chữ thân trang) còn vừa khung.
    Không thu nhỏ quá `min`: chữ không vừa thì cắt bớt và báo overflow. widthOf: bề ngang của chuỗi ở cỡ chữ 1. */
export const fitCell = (text: string, width: number, height: number, max: number, min: number, widthOf: (s: string) => number, counts?: number[]) => {
  const words = text.split(/\s+/).filter(Boolean);
  const widths = words.map(widthOf);
  const space = widthOf(' ');
  const kept = counts ? breakLikeScan(words, counts) : null;
  const widest = kept ? Math.max(...kept.map(widthOf)) : 0;
  /** loose: cho phép một từ rộng hơn ô (đã ở cỡ nhỏ nhất) */
  const wrap = (size: number, loose = false): string[] | null => {
    if (kept) return loose || widest * size <= width ? kept : null;
    const lines: string[] = [];
    let used = 0;
    for (let i = 0; i < words.length; i += 1) {
      const need = widths[i] * size;
      if (need > width && !loose) return null; // một từ đã rộng hơn ô: phải thu cỡ chữ
      if (lines.length && used + space * size + need <= width) {
        lines[lines.length - 1] += ` ${words[i]}`;
        used += space * size + need;
      } else {
        lines.push(words[i]);
        used = need;
      }
    }
    return lines;
  };
  const fits = (size: number) => {
    const lines = wrap(size);
    return lines && lines.length * size * LINE_STEP <= height ? lines : null;
  };
  const whole = fits(max);
  if (whole) return { size: max, lines: whole, overflow: false };
  const floor = Math.min(min, max, height / LINE_STEP); // ô quá thấp thì một dòng phải vừa chiều cao
  // giữ chỗ ngắt của bản quét mà không vừa thì tự xuống dòng, trước khi phải cắt chữ
  if (counts && kept && !fits(floor)) return fitCell(text, width, height, max, min, widthOf);
  const least = fits(floor);
  if (!least) {
    const all = wrap(floor, true)!;
    const room = Math.max(1, Math.floor(height / (floor * LINE_STEP)));
    const lines = all.slice(0, room);
    if (all.length > room) lines[room - 1] += '…';
    return { size: floor, lines, overflow: true };
  }
  let low = floor;
  let high = max;
  let best = least;
  for (let i = 0; i < 10; i += 1) {
    const mid = (low + high) / 2;
    const lines = fits(mid);
    if (lines) { low = mid; best = lines; } else high = mid;
  }
  return { size: low, lines: best, overflow: false };
};
