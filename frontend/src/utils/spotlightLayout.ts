/** Tính chỗ cuộn trang, khung sáng và vị trí thẻ hướng dẫn. Hàm thuần, không đụng DOM.
 *  Nguyên tắc: khung sáng luôn bao trọn mục đang chỉ; thẻ phải tự tìm chỗ khác, không cắt bớt khung. */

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
  /** Khung mục tiêu sau khi cuộn xong */
  target: Box | null;
  /** Chiều cao khung sáng: bao trọn mục; mục cao hơn màn hình thì khép cạnh dưới ngay trong màn hình */
  holeHeight: number;
  tip: { x: number; y: number };
  side: TipSide;
  /** Vị trí mũi tên dọc theo cạnh của thẻ */
  arrow: number;
  /** Phần khung sáng (đang trên màn hình) bị thẻ đè lên, 0 đến 1 */
  cover: number;
  /** Mục được soi trọn (hoặc gần hết màn hình, với mục cao hơn màn hình) mà thẻ không đè lên */
  fits: boolean;
}

export const HOLE_PAD = 8;
export const GAP = 16;
export const MARGIN = 12;
/** Cạnh dưới khung sáng cách mép màn hình ngần này, đủ cho viền và góc khung */
const EDGE = 8;
/** Mục cao hơn màn hình: thẻ đứng trên phải còn chừa ít nhất ngần này phần vùng nhìn cho mục */
const GIANT_SHOWN = 0.7;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), v));
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** Khoảng trống rộng nhất hai bên mục tiêu mà thẻ đứng vào được */
export const sideRoom = (target: Box, viewportWidth: number) =>
  Math.floor(Math.max(viewportWidth - (target.x + target.w + HOLE_PAD), target.x - HOLE_PAD) - GAP - MARGIN);

/** Mép trên mới của một hộp nổi để thẻ đứng ngay dưới; null nếu màn hình không đủ cao cho cả hai */
export const liftedTop = (targetHeight: number, tipHeight: number, viewportHeight: number) => {
  const spare = viewportHeight - MARGIN * 2 - (targetHeight + HOLE_PAD * 2 + GAP + tipHeight);
  return spare < 0 ? null : Math.round(MARGIN + spare / 2) + HOLE_PAD;
};

export const planSpotlight = (input: SpotlightInput): SpotlightPlan => {
  const { pinned, tip, viewport: vp, scrollY, maxScroll } = input;
  if (!input.target) {
    return {
      scrollY,
      target: null,
      holeHeight: 0,
      tip: { x: Math.round((vp.w - tip.w) / 2), y: Math.round(Math.max(MARGIN, (vp.h - tip.h) / 2)) },
      side: 'center',
      arrow: 0,
      cover: 0,
      fits: true,
    };
  }

  const t: Box = {
    x: input.target.x - HOLE_PAD,
    y: input.target.y - HOLE_PAD,
    w: input.target.w + HOLE_PAD * 2,
    h: input.target.h + HOLE_PAD * 2,
  };
  // Vùng mục tiêu được phép chiếm (dưới thanh đầu trang dính); thẻ thì được lên tới sát mép màn hình
  const top = pinned ? 0 : input.headerBottom + MARGIN;
  const bottom = vp.h - MARGIN;
  const avail = bottom - top;
  const giant = t.h > avail + 1;
  const docTop = t.y + scrollY;
  const tipX = Math.round(clamp(t.x + t.w / 2 - tip.w / 2, MARGIN, vp.w - MARGIN - tip.w));
  const arrowX = Math.round(clamp(t.x + t.w / 2 - tipX, 26, tip.w - 26));

  /** Đưa mép trên khung sáng tới `y`: trang cuộn tới đâu và khung thật sự nằm ở đâu */
  const moveTo = (y: number) => {
    const scroll = pinned ? scrollY : clamp(docTop - y, 0, maxScroll);
    return { scroll, y: docTop - scroll };
  };
  const inView = (y: number) => y >= top - 1 && y + t.h <= bottom + 1;

  const make = (
    at: { scroll: number; y: number }, side: TipSide, tipPos: { x: number; y: number }, arrow: number, fits: boolean,
  ): SpotlightPlan => {
    const holeTop = Math.max(0, at.y);
    const holeBottom = Math.min(vp.h, at.y + t.h);
    const area = overlap(tipPos.x, tipPos.x + tip.w, t.x, t.x + t.w) * overlap(tipPos.y, tipPos.y + tip.h, holeTop, holeBottom);
    return {
      scrollY: at.scroll,
      target: { ...input.target!, y: at.y + HOLE_PAD },
      // Chỉ khép khi mục thật sự tràn khỏi màn hình; mục nằm sát đáy (thanh nút) vẫn soi đủ
      holeHeight: at.y + t.h > vp.h + GAP ? Math.max(GAP, vp.h - EDGE - at.y) : t.h,
      tip: { x: Math.round(tipPos.x), y: Math.round(tipPos.y) },
      side,
      arrow: Math.round(arrow),
      cover: area / Math.max(1, t.w * (holeBottom - holeTop)),
      fits,
    };
  };

  const below = (at: { scroll: number; y: number }) =>
    inView(at.y) && at.y + t.h + GAP + tip.h <= bottom + 1
      ? make(at, 'bottom', { x: tipX, y: at.y + t.h + GAP }, arrowX, true) : null;
  const above = (at: { scroll: number; y: number }, ceiling: number) =>
    inView(at.y) && at.y - GAP - tip.h >= ceiling - 1
      ? make(at, 'top', { x: tipX, y: at.y - GAP - tip.h }, arrowX, true) : null;

  const beside = () => {
    const roomRight = vp.w - (t.x + t.w) - GAP - MARGIN;
    const roomLeft = t.x - GAP - MARGIN;
    if (Math.max(roomRight, roomLeft) < tip.w) return null;
    const side: TipSide = roomRight >= tip.w ? 'right' : 'left';
    const shown = Math.min(t.h, avail);
    const at = moveTo(top + (avail - shown) / 2);
    const middle = clamp(at.y, top, bottom) + shown / 2;
    // Thẻ cao hơn vùng nhìn thì được lấn lên thanh đầu trang, không để nút bấm tụt khỏi màn hình
    const y = clamp(middle - tip.h / 2, Math.min(top, bottom - tip.h), bottom - tip.h);
    const x = side === 'right' ? t.x + t.w + GAP : t.x - GAP - tip.w;
    return make(at, side, { x, y }, clamp(middle - y, 26, tip.h - 26), true);
  };

  const now = { scroll: scrollY, y: t.y };

  if (!giant) {
    // 1. Đang nhìn thấy trọn mục tiêu và đủ chỗ cho thẻ: giữ nguyên trang
    const stay = below(now) ?? above(now, top);
    if (stay) return stay;
    // 2. Cuộn để cả mục tiêu lẫn thẻ cùng lọt vào vùng nhìn
    const block = t.h + GAP + tip.h;
    if (!pinned && block <= avail) {
      const blockTop = top + (avail - block) / 2;
      const fit = below(moveTo(blockTop)) ?? above(moveTo(blockTop + tip.h + GAP), top);
      if (fit) return fit;
    }
    // 3. Thẻ sang bên trống
    const side = beside();
    if (side) return side;
    // 4. Đẩy mục xuống sát đáy, thẻ đứng trên và được phủ lên thanh đầu trang
    const over = above(now, MARGIN) ?? (pinned ? null : above(moveTo(bottom - t.h), MARGIN));
    if (over) return over;

    // 5. Không cách nào tránh: vẫn soi trọn mục, thẻ đứng ở đầu hoặc đáy, lệch sang mép che ít nhất
    const xs = [tipX, MARGIN, vp.w - MARGIN - tip.w];
    const places = [
      { at: moveTo(top), y: bottom - tip.h },
      { at: moveTo(bottom - t.h), y: MARGIN },
    ];
    const tries = places.flatMap(({ at, y }) => xs.map((x) => make(at, 'center', { x: Math.max(MARGIN, x), y }, 0, false)));
    return tries.reduce((best, next) => (next.cover < best.cover - 0.01 ? next : best));
  }

  // Mục cao hơn màn hình: khung vẫn bao trọn (kéo xuống ngoài màn hình), thẻ không được đè lên
  const side = beside();
  if (side) return side;
  const at = moveTo(Math.max(top, MARGIN + tip.h + GAP));
  const y = at.y - GAP - tip.h;
  if (y >= MARGIN - 1) return make(at, 'top', { x: tipX, y }, arrowX, bottom - at.y >= avail * GIANT_SHOWN);
  return make(moveTo(top), 'center', { x: tipX, y: bottom - tip.h }, 0, false);
};
