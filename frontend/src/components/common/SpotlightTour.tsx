/* <!-- Lucian UX/UI Prompt #197 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#197 --> */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Lightbulb, ListTree, X } from 'lucide-react';
import type { Tour, TourStep } from '../../types/tour';
import { trapTab } from '../../utils/focusTrap';
import { Box, HOLE_PAD, liftedTop, planSpotlight, sideRoom, SpotlightPlan } from '../../utils/spotlightLayout';
import {
  atPath, firstShown, headerBottom, isBusy, isShown, maxScroll, planReveal, prefersReducedMotion,
  readTarget, ScrollMove, Target, viewport,
} from '../../utils/tourDom';
import { TourFigure } from './TourFigure';
import './SpotlightTour.css';

/** guest: tài khoản Đại biểu. staff: cán bộ cổng Dữ liệu số. command: cổng Quản lý đào tạo */
export type TourSkin = 'guest' | 'staff' | 'command';

export interface SpotlightTourProps {
  tour: Tour;
  touch?: boolean;
  skin?: TourSkin;
  startIndex?: number;
  /** Gọi trước khi dẫn tới bước, để trang và menu cần thiết được mở sẵn */
  onStepChange?: (step: TourStep) => void;
  /** Đi hết bước cuối */
  onFinish: () => void;
  /** Thoát giữa chừng */
  onSkip: () => void;
}

const LEAVE_MS = 130;
/** Chưa thấy mục tiêu sau ngần này thì hiện thẻ ở giữa màn hình rồi tiếp tục chờ */
const WAIT_BEFORE_CENTER_MS = 700;
const GIVE_UP_MS = 9000;
const SETTLE_MAX_MS = 500;
const DRIFT_REPLAN_MS = 220;
const MAX_REPLANS = 6;
/** Chờ chuyển trang và mở khung trước khi bỏ cuộc */
const OPEN_WAIT_MS = 4000;
/** Bước tuỳ chọn mà trang đã tải xong: vắng mục quá ngần này là sang bước kế */
const ABSENT_MS = 260;
/** Vừa chuyển trang, vừa mở khung hay đang mở menu: cho thêm thời gian hiện ra */
const ABSENT_AFTER_OPEN_MS = 900;
/** Trang còn đang tải thì chờ tối đa ngần này */
const OPTIONAL_WAIT_MS = 2000;
/** Thẻ hẹp hơn mức này thì hàng nút không còn đủ chỗ */
const MIN_TIP_WIDTH = 330;
/** Thời gian cuộn và trượt khung sáng: gần xa chênh nhau ít để nhịp chuyển đều tay */
const MOVE_MIN_MS = 340;
const MOVE_MAX_MS = 520;
/** Phần đáy chừa thêm (theo chiều cao màn hình), khớp với `html.gt-room` trong CSS */
const SCROLL_ROOM = 0.45;

/** Trang cuộn được thì chừa thêm đáy, để mục nằm cuối trang vẫn đưa lên trên thẻ được */
const setScrollRoom = () => {
  const root = document.documentElement;
  const extra = root.classList.contains('gt-room') ? window.innerHeight * SCROLL_ROOM : 0;
  root.classList.toggle('gt-room', root.scrollHeight - extra > window.innerHeight + 1);
};

/** Như trên cho khung cuộn riêng (khớp `[data-gt-room]` trong CSS), đồng thời trả khung cũ về như trước */
const moveRoom = (held: { current: HTMLElement | null }, node: HTMLElement | null) => {
  if (held.current === node) return;
  held.current?.removeAttribute('data-gt-room');
  node?.setAttribute('data-gt-room', 'on');
  held.current = node;
};

/** Mục tiêu là cả một hộp nổi (cha là lớp phủ đứng yên) thì dịch được, không xé rời phần nào */
const isDialogPanel = (el: Element) =>
  Boolean(el.parentElement && getComputedStyle(el.parentElement).position === 'fixed');

const ease = (t: number) =>(t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

interface Chapter { name: string; start: number; count: number }
interface Part { name?: string; start: number; count: number; chapters: Chapter[] }

/** Gom các bước liền nhau thành phần lớn và chương */
const outlineOf = (steps: TourStep[]) => {
  const parts: Part[] = [];
  steps.forEach((s, i) => {
    let part = parts[parts.length - 1];
    if (!part || part.name !== s.part) {
      part = { name: s.part, start: i, count: 0, chapters: [] };
      parts.push(part);
    }
    part.count += 1;
    const chapter = part.chapters[part.chapters.length - 1];
    if (chapter && chapter.name === s.chapter) chapter.count += 1;
    else part.chapters.push({ name: s.chapter, start: i, count: 1 });
  });
  return parts;
};

export const SpotlightTour: React.FC<SpotlightTourProps> = ({
  tour, touch = false, skin = 'guest', startIndex = 0, onStepChange, onFinish, onSkip,
}) => {
  const { steps } = tour;
  const [index, setIndex] = useState(() => Math.min(Math.max(0, startIndex), steps.length - 1));
  const [entered, setEntered] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);
  const step = steps[index];
  const isLast = index === steps.length - 1;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const holeRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const arrowRef = useRef<HTMLSpanElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const nextRef = useRef<HTMLButtonElement | null>(null);
  const indexRef = useRef<HTMLDivElement | null>(null);
  const crossH = useRef<HTMLSpanElement | null>(null);
  const crossV = useRef<HTMLSpanElement | null>(null);
  /** Khung sáng đang vẽ trên màn hình, giữ qua các bước để trượt liền mạch */
  const holeBox = useRef<Box | null>(null);
  const leaveTimer = useRef<number | undefined>(undefined);
  /** Đang đi tới hay lùi, để bước bị bỏ qua vẫn đi đúng chiều */
  const direction = useRef<1 | -1>(1);
  /** Khung do hướng dẫn tự mở: dấu hiệu đang mở → nút đóng */
  const opened = useRef(new Map<string, string>());
  /** Người dùng vừa mở hoặc thu gọn phần giải thích: tính lại chỗ đứng của thẻ */
  const replanAsked = useRef(false);
  /** Hộp nổi đang được đẩy tạm cho thẻ đứng dưới, và đẩy đi bao nhiêu */
  const lifted = useRef<{ el: HTMLElement; dy: number } | null>(null);
  /** Khung cuộn riêng đang được chừa đáy */
  const roomNode = useRef<HTMLElement | null>(null);
  const liftDialog = (el: Element | null, dy: number) => {
    const last = lifted.current;
    if (last && (last.el !== el || !dy)) {
      last.el.style.translate = '';
      lifted.current = null;
    }
    if (el instanceof HTMLElement && dy) {
      el.style.translate = `0 ${dy}px`;
      lifted.current = { el, dy };
    }
  };
  const hasDetails = Boolean(step.figure || step.points || step.note);

  const toggleDetails = () => {
    const tip = tipRef.current;
    if (!tip) return;
    tip.dataset.compact = tip.dataset.compact === 'on' ? 'open' : 'on';
    replanAsked.current = true;
  };

  const outline = useMemo(() => outlineOf(steps), [steps]);
  /** Thanh tiến độ chia theo phần lớn; không có phần lớn thì chia theo chương */
  const segments = useMemo(
    () => (outline.length > 1 ? outline : outline[0]?.chapters ?? []),
    [outline]
  );
  const showIndex = skin !== 'guest' && outline.reduce((n, p) => n + p.chapters.length, 0) > 3;

  const closeOpened = (keep?: TourStep) => {
    const needed = new Set(keep?.open?.map((o) => o.until));
    Array.from(opened.current).reverse().forEach(([until, close]) => {
      if (needed.has(until)) return;
      opened.current.delete(until);
      firstShown(close)?.click();
    });
  };

  const goTo = useCallback((next: number) => {
    if (next < 0 || next >= steps.length || next === index || leaveTimer.current !== undefined) return;
    direction.current = next > index ? 1 : -1;
    setEntered(false);
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = undefined;
      setIndex(next);
    }, prefersReducedMotion() ? 0 : LEAVE_MS);
  }, [index, steps.length]);

  const goNext = useCallback(() => (isLast ? onFinish() : goTo(index + 1)), [goTo, index, isLast, onFinish]);

  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);
  // Đóng hướng dẫn giữa chừng thì đóng luôn khung do hướng dẫn mở
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => closeOpened(), []);
  // Phải chờ thẻ hiện ra: trình duyệt không cho đặt con trỏ vào nút đang ẩn
  useEffect(() => { if (entered) nextRef.current?.focus({ preventScroll: true }); }, [entered]);
  useEffect(() => {
    if (indexOpen) indexRef.current?.querySelector<HTMLButtonElement>('[aria-current="step"]')?.focus();
  }, [indexOpen]);

  // Khoá cuộn tay để trang không trôi khỏi chỗ đang chỉ; trả lại vị trí con trỏ khi đóng
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    document.documentElement.classList.add('gt-lock');
    return () => {
      document.documentElement.classList.remove('gt-lock', 'gt-room');
      moveRoom(roomNode, null);
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  // Bấm trên thẻ hướng dẫn không được tính là "bấm ra ngoài" làm đóng menu, bảng thông báo đang chỉ
  useEffect(() => {
    const guard = (e: Event) => {
      if (rootRef.current?.contains(e.target as Node)) e.stopPropagation();
    };
    const types = ['pointerdown', 'mousedown', 'touchstart'] as const;
    types.forEach((t) => window.addEventListener(t, guard, true));
    return () => types.forEach((t) => window.removeEventListener(t, guard, true));
  }, []);

  // Nghe ở pha bắt để phím không lọt xuống trang bên dưới
  useEffect(() => {
    const inside = (e: Event) => Boolean(rootRef.current?.contains(e.target as Node));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        trapTab(e, indexOpen ? indexRef.current : tipRef.current);
        e.stopImmediatePropagation();
        return;
      }
      if (e.key === 'Escape') {
        if (indexOpen) setIndexOpen(false);
        else onSkip();
      } else if (e.key === 'ArrowRight' && !indexOpen) goNext();
      else if (e.key === 'ArrowLeft' && !indexOpen) goTo(index - 1);
      // Con trỏ lạc vào biểu mẫu bên dưới thì Enter/Space không được bấm hộ nút nào ở đó
      else if (!((e.key === 'Enter' || e.key === ' ') && !inside(e))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' && !inside(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [goNext, goTo, index, indexOpen, onSkip]);

  // Một vòng lặp khung hình cho cả bước: chuyển trang, mở khung → chờ mục tiêu → cuộn và trượt khung sáng → bám theo
  useLayoutEffect(() => {
    closeOpened(step);
    onStepChange?.(step);

    const hole = holeRef.current;
    const tip = tipRef.current;
    if (!hole || !tip) return undefined;
    const reduced = prefersReducedMotion();
    const startedAt = performance.now();
    const path = step.path ?? tour.path;
    // Đứng sẵn ở trang này thì dữ liệu đã tải: mục vắng mặt được bỏ qua gần như ngay
    const grace = atPath(path) && !step.ui ? ABSENT_MS : ABSENT_AFTER_OPEN_MS;
    const clicked = new Set<string>();
    let raf = 0;
    let readyAt = 0;
    let skipped = false;
    let plan: SpotlightPlan | null = null;
    let move: { start: number; ms: number; fromScroll: number; from: Box } | null = null;
    let absentSince = 0;
    let scrolls: ScrollMove[] = [];
    let tipShown = false;
    let hasTarget = false;
    let driftSince = 0;
    let replans = 0;
    let settleSince = 0;
    let lastSeen: { y: number; h: number; frames: number } | null = null;
    let planned = viewport();

    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    delete tip.dataset.compact;
    delete tip.dataset.dock;
    tip.style.width = '';
    replanAsked.current = false;

    const drawHole = (box: Box) => {
      holeBox.current = box;
      hole.style.transform = `translate3d(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px, 0)`;
      hole.style.width = `${Math.max(0, box.w).toFixed(1)}px`;
      hole.style.height = `${Math.max(0, box.h).toFixed(1)}px`;
      hole.dataset.empty = String(box.w < 2);
      if (crossH.current) crossH.current.style.transform = `translate3d(0, ${(box.y + box.h / 2).toFixed(1)}px, 0)`;
      if (crossV.current) crossV.current.style.transform = `translate3d(${(box.x + box.w / 2).toFixed(1)}px, 0, 0)`;
    };

    /** Khung sáng cần vẽ cho mục tiêu đang ở vị trí `box` */
    const holeFor = (box: Box | null): Box => {
      const vp = viewport();
      if (!box || !plan) return { x: vp.w / 2, y: vp.h / 2, w: 0, h: 0 };
      const x = Math.max(3, box.x - HOLE_PAD);
      return {
        x,
        y: box.y - HOLE_PAD,
        w: Math.min(vp.w - 3, box.x + box.w + HOLE_PAD) - x,
        h: Math.min(box.h + HOLE_PAD * 2, plan.holeHeight),
      };
    };

    const showTip = () => {
      if (tipShown) return;
      tipShown = true;
      setEntered(true);
    };

    const placeTip = () => {
      if (!plan) return;
      tip.style.transform = `translate3d(${plan.tip.x}px, ${plan.tip.y}px, 0)`;
      tip.dataset.side = plan.side;
      if (arrowRef.current) {
        const across = plan.side === 'left' || plan.side === 'right';
        arrowRef.current.style.left = across ? '' : `${plan.arrow}px`;
        arrowRef.current.style.top = across ? `${plan.arrow}px` : '';
      }
    };

    /** Xếp chỗ cho thẻ với bề rộng và nội dung đang có; `lift` cho phép đẩy hộp nổi */
    const layout = (target: Target | null, lift = false) => {
      const tipSize = { w: tip.offsetWidth, h: tip.offsetHeight };
      let box = target?.raw ?? null;
      let moves: ScrollMove[] = [];
      let dy = 0;
      if (target && box) {
        // Tính từ chỗ gốc của hộp, không tính phần đang đẩy
        if (lifted.current?.el === target.el) box = { ...box, y: box.y - lifted.current.dy };
        const reveal = planReveal(target.el, tipSize, planned);
        moves = reveal.moves;
        box = { ...box, x: box.x + reveal.dx, y: box.y + reveal.dy };
        const top = lift ? liftedTop(box.h, tipSize.h, planned.h) : null;
        if (top !== null) {
          dy = top - box.y;
          box = { ...box, y: top };
        }
      }
      const next = planSpotlight({
        target: box,
        pinned: Boolean(target && target.anchor !== 'page'),
        tip: tipSize,
        viewport: planned,
        headerBottom: headerBottom(),
        scrollY: window.scrollY,
        maxScroll: maxScroll(),
      });
      // Thanh đầu trang luôn dính trên cùng: đưa trang về đầu cho đúng ngữ cảnh
      if (target?.anchor === 'header') next.scrollY = 0;
      const body = bodyRef.current;
      const overflow = Boolean(body && body.scrollHeight - body.clientHeight > 4);
      return { next, moves, box, dy, cramped: Boolean(box) && (overflow || !next.fits) };
    };

    /** `dock`: thẻ nằm ngang cho thấp ('wide' còn câu chính, 'slim' chỉ còn tên mục và nút) */
    const setCard = (compact: boolean, width: number, dock: '' | 'wide' | 'slim' = '') => {
      if (compact) tip.dataset.compact = 'on';
      else delete tip.dataset.compact;
      if (dock) tip.dataset.dock = dock;
      else delete tip.dataset.dock;
      tip.style.width = width ? `${width}px` : '';
    };

    const begin = (now: number, target: Target | null) => {
      planned = viewport();
      hasTarget = Boolean(target);
      setScrollRoom();
      // Trang đánh dấu khung cuộn riêng bằng data-tour-scroll (khu quản trị: cửa sổ không cuộn).
      // Mục ở thanh đầu trang hay hộp nổi thì giữ khung cũ, tránh nội dung bên dưới giật lên
      if (target?.anchor === 'page') moveRoom(roomNode, target.el.closest<HTMLElement>('[data-tour-scroll]'));
      // 'open': người dùng đã tự mở phần giải thích, giữ nguyên ý họ
      const keepOpen = tip.dataset.compact === 'open';
      if (keepOpen) {
        delete tip.dataset.dock;
        tip.style.width = '';
      } else setCard(false, 0);
      let fit = layout(target);
      const dialog = Boolean(target && target.anchor === 'overlay' && isDialogPanel(target.el));
      if (fit.cramped && keepOpen && dialog) fit = layout(target, true);
      else if (fit.cramped && !keepOpen) {
        const room = target && fit.box ? sideRoom(fit.box, planned.w) : 0;
        const beside = room >= MIN_TIP_WIDTH && room < tip.offsetWidth ? room : 0;
        // Thử từ ít đổi nhất: thu hẹp cho vừa bên cạnh, đẩy hộp nổi, thu gọn nội dung, rồi nằm ngang
        type Try = [compact: boolean, width: number, lift: boolean, dock: '' | 'wide' | 'slim'];
        const tries: Try[] = [];
        for (const compact of hasDetails ? [false, true] : [false]) {
          if (compact) tries.push([true, 0, false, '']);
          if (beside) tries.push([compact, beside, false, '']);
          if (dialog) tries.push([compact, 0, true, '']);
        }
        for (const dock of ['wide', 'slim'] as const) {
          tries.push([true, 0, false, dock]);
          if (dialog) tries.push([true, 0, true, dock]);
        }
        // Không cách nào vừa hẳn thì giữ cách che mục tiêu ít nhất
        let best: { how: Try; cover: number } = { how: [false, 0, false, ''], cover: fit.next.cover };
        for (const how of tries) {
          setCard(how[0], how[1], how[3]);
          fit = layout(target, how[2]);
          if (!fit.cramped) break;
          if (fit.next.cover < best.cover - 0.03) best = { how, cover: fit.next.cover };
        }
        if (fit.cramped) {
          setCard(best.how[0], best.how[1], best.how[3]);
          fit = layout(target, best.how[2]);
        }
      }
      liftDialog(target?.el ?? null, fit.dy);
      plan = fit.next;
      scrolls = fit.moves;
      const distance = Math.abs(plan.scrollY - window.scrollY)
        + scrolls.reduce((sum, s) => sum + Math.abs(s.toTop - s.fromTop), 0);
      move = {
        start: now,
        ms: reduced ? 0 : Math.min(MOVE_MAX_MS, MOVE_MIN_MS + distance * 0.15),
        fromScroll: window.scrollY,
        from: holeBox.current ?? holeFor(plan.target),
      };
      driftSince = 0;
      placeTip();
    };

    const scrollContainers = (e: number) => {
      for (const s of scrolls) {
        s.node.scrollTo({ top: mix(s.fromTop, s.toTop, e), left: mix(s.fromLeft, s.toLeft, e), behavior: 'instant' });
      }
    };

    /** Mở lần lượt các khung bước này cần; trả về true khi tất cả đã hiện */
    const ensureOpen = () => {
      for (const o of step.open ?? []) {
        if (isShown(o.until)) continue;
        if (!clicked.has(o.until)) {
          const button = firstShown(o.click);
          if (button) {
            clicked.add(o.until);
            if (o.close) opened.current.set(o.until, o.close);
            button.click();
          }
        }
        return false;
      }
      return true;
    };

    /** Mục của bước không có trên trang, mà cũng không có nút nào để mở ra */
    const missing = (s: TourStep) => {
      const pending = s.open?.find((o) => !isShown(o.until));
      if (pending) return !clicked.has(pending.until) && !firstShown(pending.click);
      return Boolean(s.targets?.length) && !readTarget(s.targets, s.union);
    };

    /** Bước tuỳ chọn vắng mục đủ lâu thì bỏ; trang còn đang tải thì nán lại thêm */
    const givenUp = (now: number, wait: number) => {
      if (!absentSince) absentSince = now;
      const gone = now - absentSince;
      return gone > OPTIONAL_WAIT_MS || (gone > wait && !isBusy());
    };

    const skip = () => {
      if (skipped) return;
      skipped = true;
      const dir = direction.current;
      let next = index + dir;
      // Không phải đóng khung nào thì biết luôn các bước tuỳ chọn kế tiếp cũng vắng: nhảy một lần qua cả cụm
      while (
        !opened.current.size && steps[next]?.optional && !steps[next].ui
        && atPath(steps[next].path ?? tour.path) && missing(steps[next])
      ) next += dir;
      if (next >= steps.length) { onFinish(); return; }
      if (next < 0) direction.current = 1;
      // Thẻ đang ẩn sẵn nên đổi bước luôn, không chờ hiệu ứng rời đi
      setIndex(next < 0 ? index + 1 : next);
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (skipped) return;
      if (!readyAt) {
        const ready = atPath(path) && ensureOpen();
        if (!ready) {
          if (step.optional && atPath(path) && missing(step)) {
            if (givenUp(now, grace)) skip();
            return;
          }
          absentSince = 0;
          if (step.optional && now - startedAt > OPTIONAL_WAIT_MS + 900) { skip(); return; }
          if (now - startedAt < OPEN_WAIT_MS) return;
        }
        absentSince = 0;
        readyAt = now;
      }

      const live = readTarget(step.targets, step.union);
      const wantsTarget = Boolean(step.targets?.length);
      const waited = now - readyAt;

      if (!hasTarget && wantsTarget && waited < GIVE_UP_MS) {
        // Đợi mục tiêu có mặt và đứng yên (khung đang mở rộng, dữ liệu đang tải)
        if (live) {
          const y = live.raw.y + (live.anchor === 'page' ? window.scrollY : 0);
          if (!settleSince) settleSince = now;
          const same = lastSeen && Math.abs(lastSeen.y - y) < 1 && Math.abs(lastSeen.h - live.raw.h) < 1;
          lastSeen = { y, h: live.raw.h, frames: same ? lastSeen!.frames + 1 : 0 };
          if (reduced || lastSeen.frames >= 3 || now - settleSince > SETTLE_MAX_MS) begin(now, live);
        } else if (step.optional) {
          if (givenUp(now, clicked.size ? ABSENT_AFTER_OPEN_MS : grace)) { skip(); return; }
        } else if (!plan && waited > WAIT_BEFORE_CENTER_MS) {
          begin(now, null);
        }
      } else if (!plan) {
        begin(now, null);
      }
      if (!plan || !move) return;
      if (replanAsked.current) {
        replanAsked.current = false;
        begin(now, hasTarget ? readTarget(step.targets, step.union) : null);
      }

      const liveHole = () => holeFor(hasTarget ? readTarget(step.targets, step.union)?.box ?? plan!.target : null);
      const t = move.ms ? Math.min(1, (now - move.start) / move.ms) : 1;
      if (rootRef.current) rootRef.current.dataset.moving = String(t < 1);
      if (t < 1) {
        const e = ease(t);
        if (hasTarget) {
          window.scrollTo({ top: mix(move.fromScroll, plan.scrollY, e), behavior: 'instant' });
          scrollContainers(e);
        }
        const { from } = move;
        const to = liveHole();
        drawHole({ x: mix(from.x, to.x, e), y: mix(from.y, to.y, e), w: mix(from.w, to.w, e), h: mix(from.h, to.h, e) });
        if (t > 0.62) showTip();
        return;
      }
      if (scrolls.length) {
        scrollContainers(1);
        scrolls = [];
      }
      if (hasTarget && Math.abs(window.scrollY - plan.scrollY) > 1) {
        window.scrollTo({ top: plan.scrollY, behavior: 'instant' });
      }
      drawHole(liveHole());
      showTip();

      // Xoay màn hình, đổi cỡ cửa sổ hoặc nội dung nạp thêm làm mục tiêu lệch chỗ: dẫn lại
      const vp = viewport();
      const current = hasTarget ? readTarget(step.targets, step.union) : null;
      const resized = vp.w !== planned.w || vp.h !== planned.h;
      const drifted = resized
        || Boolean(current && plan.target && (Math.abs(current.raw.y - plan.target.y) > 3
          || Math.abs(current.raw.x - plan.target.x) > 3 || Math.abs(current.raw.h - plan.target.h) > 3));
      if (!drifted) driftSince = 0;
      else if (!driftSince) driftSince = now;
      // Mục tiêu cứ trôi (nội dung tự đổi) thì thôi đuổi sau vài lần, tránh trang cuộn không dứt
      else if (now - driftSince > DRIFT_REPLAN_MS && (resized || replans++ < MAX_REPLANS)) begin(now, current);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      liftDialog(null, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const titleId = `gt-title-${tour.id}`;
  const skinClass = `gt-skin-${skin}${touch ? ' is-touch' : ''}`;

  return createPortal(
    <div ref={rootRef} className={`gt-root ${skinClass}`}>
      {skin === 'command' && (
        <>
          <span ref={crossH} className="gt-cross gt-cross-h" aria-hidden="true" />
          <span ref={crossV} className="gt-cross gt-cross-v" aria-hidden="true" />
        </>
      )}
      <div ref={holeRef} className="gt-hole" data-empty="true" aria-hidden="true">
        <span className="gt-corner" data-c="tl" />
        <span className="gt-corner" data-c="tr" />
        <span className="gt-corner" data-c="bl" />
        <span className="gt-corner" data-c="br" />
        {entered && <span key={step.id} className="gt-pulse" />}
      </div>

      <div
        ref={tipRef}
        className={`gt-tip${step.figure ? ' has-figure' : ''}${entered ? ' is-in' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-body`}
      >
        <span ref={arrowRef} className="gt-arrow" aria-hidden="true" />
        <div className="gt-card">
          <div className="gt-chapters" role="group" aria-label={`Các phần của hướng dẫn ${tour.name}`}>
            {segments.map((c) => {
              const done = Math.max(0, Math.min(c.count, index - c.start + 1));
              const active = index >= c.start && index < c.start + c.count;
              const name = c.name ?? tour.name;
              return (
                <button
                  key={c.start}
                  type="button"
                  className="gt-chapter"
                  style={{ flexGrow: c.count }}
                  title={`${name} (${c.count} bước)`}
                  aria-label={`Chuyển tới phần ${name}, ${c.count} bước`}
                  aria-current={active ? 'step' : undefined}
                  onClick={() => { if (!active) goTo(c.start); }}
                >
                  <span className="gt-chapter-track">
                    <span className="gt-chapter-fill" style={{ transform: `scaleX(${done / c.count})` }} />
                  </span>
                </button>
              );
            })}
          </div>

          <div ref={bodyRef} className="gt-body">
            <div className="gt-meta">
              <span className="gt-meta-chapter">
                {step.part && <span className="gt-meta-part">{step.part}</span>}
                {step.chapter}
              </span>
              <span className="gt-meta-end">
                <span className="gt-meta-count" aria-label={`Bước ${index + 1} trên ${steps.length}`}>
                  {index + 1}/{steps.length}
                </span>
                {showIndex && (
                  <button type="button" className="gt-index-btn" aria-expanded={indexOpen} onClick={() => setIndexOpen((v) => !v)}>
                    <ListTree aria-hidden="true" />
                    Mục lục
                  </button>
                )}
              </span>
            </div>
            <h2 id={titleId} className="gt-title">{step.title}</h2>
            <p id={`${titleId}-body`} className="gt-text">{step.body}</p>
            {hasDetails && (
              <button type="button" className="gt-more" onClick={toggleDetails}>
                <span className="gt-more-show"><ChevronDown aria-hidden="true" />Xem giải thích chi tiết</span>
                <span className="gt-more-hide"><ChevronUp aria-hidden="true" />Thu gọn giải thích</span>
              </button>
            )}
            {step.figure && <TourFigure name={step.figure} />}
            {step.points && (
              <dl className="gt-points">
                {step.points.map((p) => (
                  <div key={p.term}>
                    <dt>{p.term}</dt>
                    <dd>{p.text}</dd>
                  </div>
                ))}
              </dl>
            )}
            {step.note && (
              <p className="gt-note">
                <Lightbulb aria-hidden="true" />
                <span>{step.note}</span>
              </p>
            )}
          </div>

          <div className="gt-foot">
            <button type="button" className="gt-btn gt-btn-quiet" onClick={onSkip}>
              {isLast ? 'Đóng' : 'Bỏ qua'}
            </button>
            {index > 0 && (
              <button type="button" className="gt-btn gt-btn-line" onClick={() => goTo(index - 1)} aria-label="Quay lại bước trước">
                <ArrowLeft aria-hidden="true" />
                <span>Quay lại</span>
              </button>
            )}
            <button ref={nextRef} type="button" className="gt-btn gt-btn-main" onClick={goNext}>
              <span>{isLast ? 'Hoàn tất' : 'Tiếp tục'}</span>
              {isLast ? <Check aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>

      {indexOpen && (
        <div ref={indexRef} className="gt-index" role="dialog" aria-label={`Mục lục hướng dẫn ${tour.name}`}>
          <div className="gt-index-head">
            <strong>{tour.name}</strong>
            <button type="button" onClick={() => setIndexOpen(false)} aria-label="Đóng mục lục">
              <X aria-hidden="true" />
            </button>
          </div>
          <div className="gt-index-list">
            {outline.map((part) => (
              <div key={part.start}>
                {part.name && <div className="gt-index-part">{part.name}</div>}
                {part.chapters.map((c) => {
                  const active = index >= c.start && index < c.start + c.count;
                  return (
                    <button
                      key={c.start}
                      type="button"
                      className="gt-index-item"
                      data-done={index >= c.start + c.count}
                      aria-current={active ? 'step' : undefined}
                      onClick={() => { setIndexOpen(false); goTo(c.start); }}
                    >
                      <span>{c.name}</span>
                      <span className="gt-index-count">{c.count} bước</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};

export default SpotlightTour;
