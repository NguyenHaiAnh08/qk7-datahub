/** Phần đụng DOM của hướng dẫn: tìm mục tiêu, cuộn khung chứa, so trang đang đứng. */
import { Box, GAP, HOLE_PAD, MARGIN } from './spotlightLayout';

/** Dấu hiệu trang còn đang tải: mục chưa thấy thì chưa vội kết luận là không có */
const BUSY = '.ant-spin-spinning, .ant-skeleton-active, .animate-spin, [aria-busy="true"]';

export const APP_HEADER_SELECTOR = '#tour-app-header';

/** Mục tiêu trôi theo trang, dính ở thanh đầu trang, hay nằm trong khung nổi phủ trên trang */
export type Anchor = 'page' | 'header' | 'overlay';

export interface Target {
  /** Phần đang nhìn thấy được (đã cắt theo khung cuộn chứa nó) */
  box: Box;
  /** Cả mục tiêu, chưa cắt */
  raw: Box;
  anchor: Anchor;
  el: Element;
}

const norm = (v: string) => v.normalize('NFC').toLowerCase();

/** "css >> chữ": lọc thêm theo chữ, nhãn, gợi ý hoặc chữ mờ trong ô */
export const queryAll = (target: string): Element[] => {
  const [css, text] = target.split(' >> ');
  const list = Array.from(document.querySelectorAll(css));
  if (!text) return list;
  const want = norm(text);
  return list.filter((el) =>
    [el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('placeholder')]
      .some((v) => v && norm(v).includes(want)));
};

export const boxOf = (el: Element): Box | null => {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  if (el.closest('[inert]') || getComputedStyle(el).visibility === 'hidden') return null;
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

export const isShown = (target: string) => queryAll(target).some((el) => boxOf(el));

export const firstShown = (target: string) => queryAll(target).find((el) => boxOf(el)) as HTMLElement | undefined;

export const isBusy = () => isShown(BUSY);

/** Khung sticky đang dính: cuộn trang thì nó đứng yên, coi như lớp nổi để khỏi cuộn đuổi theo mãi */
const isStuck = (el: Element, style: CSSStyleDeclaration) =>
  style.position === 'sticky' && window.scrollY > 0
  && Math.abs(el.getBoundingClientRect().top - parseFloat(style.top)) <= 1;

const anchorOf = (el: Element): Anchor => {
  if (el.closest(`${APP_HEADER_SELECTOR}, .ant-popover, [data-tour^="nav-panel"]`)) return 'header';
  for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) {
    const style = getComputedStyle(p);
    if (style.position === 'fixed' || isStuck(p, style)) return 'overlay';
  }
  return 'page';
};

const SCROLLABLE = /auto|scroll|overlay/;

/** Các khung cuộn bọc quanh phần tử, từ trong ra ngoài (không tính cuộn của cả trang) */
const scrollParents = (el: Element) => {
  const out: { node: HTMLElement; x: boolean; y: boolean }[] = [];
  let child = el;
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; child = p, p = p.parentElement) {
    // Hộp `fixed` không bị các khung bên ngoài nó cắt hay cuộn theo
    if (getComputedStyle(child).position === 'fixed') break;
    const s = getComputedStyle(p);
    const x = SCROLLABLE.test(s.overflowX) && p.scrollWidth > p.clientWidth + 4;
    const y = SCROLLABLE.test(s.overflowY) && p.scrollHeight > p.clientHeight + 4;
    if (x || y) out.push({ node: p, x, y });
  }
  return out;
};

const union = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
};

const clip = (box: Box, el: Element): Box => {
  let out = box;
  for (const { node } of scrollParents(el)) {
    const r = node.getBoundingClientRect();
    const x = Math.max(out.x, r.left);
    const y = Math.max(out.y, r.top);
    const w = Math.min(out.x + out.w, r.right) - x;
    const h = Math.min(out.y + out.h, r.bottom) - y;
    if (w < 2 || h < 2) return out;
    out = { x, y, w, h };
  }
  return out;
};

export const readTarget = (targets: string[] | undefined, all?: boolean): Target | null => {
  const found: { el: Element; box: Box }[] = [];
  for (const target of targets ?? []) {
    for (const el of queryAll(target)) {
      const box = boxOf(el);
      if (box) {
        found.push({ el, box });
        break;
      }
    }
    if (found.length && !all) break;
  }
  if (!found.length) return null;
  const raw = union(found.map((f) => f.box));
  const el = found[0].el;
  return { raw, box: union(found.map((f) => clip(f.box, f.el))), anchor: anchorOf(el), el };
};

export interface ScrollMove { node: HTMLElement; fromTop: number; toTop: number; fromLeft: number; toLeft: number }

/**
 * Cuộn các khung chứa (hộp thoại, vùng quản trị, menu vuốt ngang) để mục tiêu lộ ra và còn chỗ cho thẻ.
 * Trả về các lệnh cuộn cùng độ dời mà mục tiêu sẽ chịu sau khi cuộn xong.
 */
export const planReveal = (el: Element, tip: { w: number; h: number }, vp: { w: number; h: number }) => {
  const r = el.getBoundingClientRect();
  let x = r.left;
  let y = r.top;
  const moves: ScrollMove[] = [];
  // Mọi ngưỡng phải khớp planSpotlight, kẻo bên này bảo vừa còn bên kia không xếp được thẻ
  const full = r.height + HOLE_PAD * 2;
  for (const { node, x: canX, y: canY } of scrollParents(el)) {
    const box = node.getBoundingClientRect();
    const move = { node, fromTop: node.scrollTop, toTop: node.scrollTop, fromLeft: node.scrollLeft, toLeft: node.scrollLeft };
    if (canY) {
      // Vùng mục được phép chiếm, tính theo mép khung sáng
      const top = Math.max(box.top, 0) + MARGIN;
      const bottom = Math.min(box.bottom, vp.h) - MARGIN;
      const room = tip.w + HOLE_PAD + GAP + MARGIN;
      const beside = vp.w - (x + r.width) >= room || x >= room;
      const holeTop = y - HOLE_PAD;
      // Thẻ đứng trên được phủ lên thanh đầu trang, nên chỉ cần cách mép màn hình
      const fits = holeTop >= top - 1 && holeTop + full <= bottom + 1
        && (beside || bottom - (holeTop + full) >= tip.h + GAP || holeTop - GAP - tip.h >= MARGIN);
      if (!fits) {
        const avail = bottom - top;
        const underCard = Math.max(top, MARGIN + tip.h + GAP);
        const wantTop = beside && full <= avail ? top + (avail - full) / 2
          : full + GAP + tip.h <= avail ? top + (avail - full - GAP - tip.h) / 2
          : underCard + full <= bottom ? bottom - full
          // Cao hơn cả màn hình: có chỗ bên cạnh thì đưa lên đỉnh, không thì nằm ngay dưới thẻ
          : beside ? top : underCard;
        move.toTop = Math.max(0, Math.min(node.scrollHeight - node.clientHeight, node.scrollTop + holeTop - wantTop));
        y -= move.toTop - move.fromTop;
      }
    }
    if (canX && (x < box.left || x + r.width > box.right)) {
      const delta = x + r.width / 2 - (box.left + box.width / 2);
      move.toLeft = Math.max(0, Math.min(node.scrollWidth - node.clientWidth, node.scrollLeft + delta));
      x -= move.toLeft - move.fromLeft;
    }
    if (move.toTop !== move.fromTop || move.toLeft !== move.fromLeft) moves.push(move);
  }
  return { moves, dx: x - r.left, dy: y - r.top };
};

/** Bước này cần đứng ở trang nào: so đường dẫn, và `tab` của trang quản trị nếu có */
export const atPath = (path?: string) => {
  if (!path) return true;
  const want = new URL(path, window.location.origin);
  if (window.location.pathname !== want.pathname) return false;
  const tab = want.searchParams.get('tab');
  return !tab || (new URLSearchParams(window.location.search).get('tab') || 'overview') === tab;
};

export const viewport = () => ({ w: document.documentElement.clientWidth, h: window.innerHeight });
export const maxScroll = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
export const headerBottom = () => {
  const r = document.querySelector(APP_HEADER_SELECTOR)?.getBoundingClientRect();
  return r ? Math.max(0, r.bottom) : 0;
};
export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
