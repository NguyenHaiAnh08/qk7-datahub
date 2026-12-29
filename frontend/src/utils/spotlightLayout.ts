/** Tính chỗ cuộn trang, khung sáng và vị trí thẻ hướng dẫn. Hàm thuần, không đụng DOM. */

export interface Box { x: number; y: number; w: number; h: number }
export type TipSide = 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface SpotlightInput {
  /** Khung mục tiêu theo màn hình tại thời điểm đo; null = thẻ đứng giữa */
  target: Box | null;
  /** Mục tiêu nằm trong thanh đầu trang hoặc lớp nổi, không trôi theo trang */
  pinned: boolean;
  tip: { w: number; h: number };
  viewport: { w: number; h: number };
  /** Mép dưới của thanh đầu trang dính */
  headerBottom: number;
  scrollY: number;
  maxScroll: number;
}

export interface SpotlightPlan {
  scrollY: number;
  /** Khung mục tiêu sau khi cuộn xong (chưa cắt bớt) */
  target: Box | null;
  /** Chiều cao tối đa của khung sáng (mục tiêu quá cao thì chỉ soi phần đầu) */
  maxHoleHeight: number;
  tip: { x: number; y: number };
  side: TipSide;
  /** Vị trí mũi tên dọc theo cạnh của thẻ */
  arrow: number;
}

export const HOLE_PAD = 8;
const GAP = 16;
const MARGIN = 12;
const MIN_HOLE = 96;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), v));

export const planSpotlight = (input: SpotlightInput): SpotlightPlan => {
  const { pinned, tip, viewport: vp, scrollY, maxScroll } = input;
  if (!input.target) {
    return {
      scrollY,
      target: null,
      maxHoleHeight: 0,
      tip: { x: Math.round((vp.w - tip.w) / 2), y: Math.round(Math.max(MARGIN, (vp.h - tip.h) / 2)) },
      side: 'center',
      arrow: 0,
    };
  }

  const t: Box = {
    x: input.target.x - HOLE_PAD,
    y: input.target.y - HOLE_PAD,
    w: input.target.w + HOLE_PAD * 2,
    h: input.target.h + HOLE_PAD * 2,
  };
  const top = pinned ? 0 : input.headerBottom + MARGIN;
  const bottom = vp.h - MARGIN;
  const avail = bottom - top;
  const docTop = t.y + scrollY;
  const tipX = clamp(t.x + t.w / 2 - tip.w / 2, MARGIN, vp.w - MARGIN - tip.w);
  const arrowX = clamp(t.x + t.w / 2 - tipX, 26, tip.w - 26);

  const vertical = (nextScroll: number, side: 'top' | 'bottom', holeH = t.h): SpotlightPlan => {
    const y = docTop - nextScroll;
    return {
      scrollY: nextScroll,
      target: { ...input.target!, y: y + HOLE_PAD },
      maxHoleHeight: holeH,
      tip: {
        x: Math.round(tipX),
        y: Math.round(side === 'bottom'
          ? clamp(y + holeH + GAP, MARGIN, bottom - tip.h)
          : clamp(y - GAP - tip.h, MARGIN, bottom - tip.h)),
      },
      side,
      arrow: Math.round(arrowX),
    };
  };

  const fitsBelow = (y: number) => y >= top - 1 && y + t.h + GAP + tip.h <= bottom + 1;
  const fitsAbove = (y: number) => y - GAP - tip.h >= top - 1 && y + t.h <= bottom + 1;

  // 1. Đang nhìn thấy trọn mục tiêu và đủ chỗ cho thẻ: giữ nguyên trang
  if (fitsBelow(t.y)) return vertical(scrollY, 'bottom');
  if (fitsAbove(t.y)) return vertical(scrollY, 'top');

  // 2. Cuộn để cả mục tiêu lẫn thẻ cùng lọt vào vùng nhìn
  const block = t.h + GAP + tip.h;
  if (!pinned && block <= avail) {
    const blockTop = top + (avail - block) / 2;
    const below = clamp(docTop - blockTop, 0, maxScroll);
    if (fitsBelow(docTop - below)) return vertical(below, 'bottom');
    const above = clamp(docTop - blockTop - tip.h - GAP, 0, maxScroll);
    if (fitsAbove(docTop - above)) return vertical(above, 'top');
  }

  // 3. Mục tiêu cao: đặt thẻ sang bên trống
  const roomRight = vp.w - (t.x + t.w) - GAP - MARGIN;
  const roomLeft = t.x - GAP - MARGIN;
  if (Math.max(roomRight, roomLeft) >= tip.w) {
    const side: TipSide = roomRight >= tip.w ? 'right' : 'left';
    const holeH = Math.min(t.h, avail);
    const nextScroll = pinned ? scrollY : clamp(docTop - (top + (avail - holeH) / 2), 0, maxScroll);
    const y = docTop - nextScroll;
    // Thẻ cao hơn vùng nhìn thì được lấn lên thanh đầu trang, không để nút bấm tụt khỏi màn hình
    const tipY = clamp(y + holeH / 2 - tip.h / 2, Math.min(top, bottom - tip.h), bottom - tip.h);
    return {
      scrollY: nextScroll,
      target: { ...input.target, y: y + HOLE_PAD },
      maxHoleHeight: holeH,
      tip: { x: Math.round(side === 'right' ? t.x + t.w + GAP : t.x - GAP - tip.w), y: Math.round(tipY) },
      side,
      arrow: Math.round(clamp(y + holeH / 2 - tipY, 26, tip.h - 26)),
    };
  }

  // 4. Màn hình quá thấp (laptop phóng to chữ): thẻ dạt sang mép che mục tiêu ít nhất
  const roomBelow = avail - GAP - tip.h;
  if (!pinned && roomBelow < Math.min(MIN_HOLE, t.h)) {
    const xs = [vp.w - MARGIN - tip.w, MARGIN];
    const covered = (x: number) => Math.min(x + tip.w, t.x + t.w) - Math.max(x, t.x);
    const holeH = Math.min(t.h, avail);
    const nextScroll = clamp(docTop - (top + (avail - holeH) / 2), 0, maxScroll);
    const y = docTop - nextScroll;
    return {
      scrollY: nextScroll,
      target: { ...input.target, y: y + HOLE_PAD },
      maxHoleHeight: holeH,
      tip: {
        x: Math.round(Math.max(MARGIN, covered(xs[1]) < covered(xs[0]) ? xs[1] : xs[0])),
        y: Math.round(clamp(y + holeH / 2 - tip.h / 2, MARGIN, bottom - tip.h)),
      },
      side: 'center',
      arrow: 0,
    };
  }

  // 5. Vừa cao vừa rộng: soi phần đầu của mục tiêu, thẻ nằm ngay dưới
  const holeH = Math.min(t.h, Math.max(MIN_HOLE, roomBelow));
  return vertical(pinned ? scrollY : clamp(docTop - top, 0, maxScroll), 'bottom', holeH);
};
