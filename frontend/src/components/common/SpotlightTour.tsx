/* <!-- Lucian UX/UI Prompt #197 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#197 --> */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Check, Lightbulb } from 'lucide-react';
import type { GuestTour, GuestTourStep } from '../../types/guestTour';
import { trapTab } from '../../utils/focusTrap';
import { Box, HOLE_PAD, planSpotlight, SpotlightPlan } from '../../utils/spotlightLayout';
import { GuestTourFigure } from './GuestTourFigure';
import './SpotlightTour.css';

export interface SpotlightTourProps {
  tour: GuestTour;
  touch?: boolean;
  onStepChange?: (step: GuestTourStep) => void;
  /** Đi hết bước cuối */
  onFinish: () => void;
  /** Thoát giữa chừng */
  onSkip: () => void;
}

export const APP_HEADER_SELECTOR = '#tour-app-header';
const LEAVE_MS = 130;
/** Chưa thấy mục tiêu sau ngần này thì hiện thẻ ở giữa màn hình rồi tiếp tục chờ */
const WAIT_BEFORE_CENTER_MS = 700;
const GIVE_UP_MS = 9000;
const SETTLE_MAX_MS = 900;
const DRIFT_REPLAN_MS = 220;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const boxOf = (el: Element): Box | null => {
  const r = el.getBoundingClientRect();
  return r.width < 2 || r.height < 2 ? null : { x: r.left, y: r.top, w: r.width, h: r.height };
};

const readTarget = (step: GuestTourStep): { box: Box; pinned: boolean } | null => {
  const found: { el: Element; box: Box }[] = [];
  for (const selector of step.targets ?? []) {
    for (const el of Array.from(document.querySelectorAll(selector))) {
      const box = boxOf(el);
      if (box) {
        found.push({ el, box });
        break;
      }
    }
    if (found.length && !step.union) break;
  }
  if (!found.length) return null;
  const x = Math.min(...found.map((f) => f.box.x));
  const y = Math.min(...found.map((f) => f.box.y));
  return {
    box: {
      x,
      y,
      w: Math.max(...found.map((f) => f.box.x + f.box.w)) - x,
      h: Math.max(...found.map((f) => f.box.y + f.box.h)) - y,
    },
    pinned: Boolean(found[0].el.closest(`${APP_HEADER_SELECTOR}, .ant-popover`)),
  };
};

/** Thanh menu vuốt ngang: đưa mục cần chỉ vào giữa khung cuộn của nó */
const revealInsideScrollers = (step: GuestTourStep) => {
  const el = (step.targets ?? []).map((s) => document.querySelector(s)).find(Boolean);
  for (let p = el?.parentElement; el && p && p !== document.body; p = p.parentElement) {
    if (p.scrollWidth > p.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(p).overflowX)) {
      const a = p.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      if (b.left < a.left || b.right > a.right) p.scrollLeft += b.left + b.width / 2 - (a.left + a.width / 2);
    }
  }
};

const viewport = () => ({ w: document.documentElement.clientWidth, h: window.innerHeight });
const maxScroll = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
const headerBottom = () => {
  const r = document.querySelector(APP_HEADER_SELECTOR)?.getBoundingClientRect();
  return r ? Math.max(0, r.bottom) : 0;
};
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const SpotlightTour: React.FC<SpotlightTourProps> = ({ tour, touch = false, onStepChange, onFinish, onSkip }) => {
  const { steps } = tour;
  const [index, setIndex] = useState(0);
  const [entered, setEntered] = useState(false);
  const step = steps[index];
  const isLast = index === steps.length - 1;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const holeRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const arrowRef = useRef<HTMLSpanElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const nextRef = useRef<HTMLButtonElement | null>(null);
  /** Khung sáng đang vẽ trên màn hình, giữ qua các bước để trượt liền mạch */
  const holeBox = useRef<Box | null>(null);
  const leaveTimer = useRef<number | undefined>(undefined);

  const chapters = useMemo(() => {
    const list: { name: string; start: number; count: number }[] = [];
    steps.forEach((s, i) => {
      const last = list[list.length - 1];
      if (last && last.name === s.chapter) last.count += 1;
      else list.push({ name: s.chapter, start: i, count: 1 });
    });
    return list;
  }, [steps]);

  const goTo = useCallback((next: number) => {
    if (next < 0 || next >= steps.length || leaveTimer.current !== undefined) return;
    setEntered(false);
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = undefined;
      setIndex(next);
    }, prefersReducedMotion() ? 0 : LEAVE_MS);
  }, [steps.length]);

  const goNext = useCallback(() => (isLast ? onFinish() : goTo(index + 1)), [goTo, index, isLast, onFinish]);

  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);
  useEffect(() => { onStepChange?.(step); }, [step, onStepChange]);
  // Phải chờ thẻ hiện ra: trình duyệt không cho đặt con trỏ vào nút đang ẩn
  useEffect(() => { if (entered) nextRef.current?.focus({ preventScroll: true }); }, [entered]);

  // Khoá cuộn tay để trang không trôi khỏi chỗ đang chỉ; trả lại vị trí con trỏ khi đóng
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    document.documentElement.classList.add('gt-lock');
    return () => {
      document.documentElement.classList.remove('gt-lock');
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  // Nghe ở pha bắt để phím không lọt xuống trang bên dưới
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        trapTab(e, tipRef.current);
        return;
      }
      if (e.key === 'Escape') onSkip();
      else if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'ArrowLeft') goTo(index - 1);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [goNext, goTo, index, onSkip]);

  // Một vòng lặp khung hình cho cả bước: chờ mục tiêu → cuộn và trượt khung sáng → bám theo mục tiêu
  useLayoutEffect(() => {
    const hole = holeRef.current;
    const tip = tipRef.current;
    if (!hole || !tip) return undefined;
    const reduced = prefersReducedMotion();
    const startedAt = performance.now();
    let raf = 0;
    let plan: SpotlightPlan | null = null;
    let move: { start: number; ms: number; fromScroll: number; from: Box } | null = null;
    let tipShown = false;
    let hasTarget = false;
    let driftSince = 0;
    let settleSince = 0;
    let lastSeen: { y: number; h: number; frames: number } | null = null;
    let planned = viewport();

    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    revealInsideScrollers(step);

    const drawHole = (box: Box) => {
      holeBox.current = box;
      hole.style.transform = `translate3d(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px, 0)`;
      hole.style.width = `${Math.max(0, box.w).toFixed(1)}px`;
      hole.style.height = `${Math.max(0, box.h).toFixed(1)}px`;
      hole.dataset.empty = String(box.w < 2);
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
        h: Math.min(box.h + HOLE_PAD * 2, plan.maxHoleHeight),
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

    const begin = (now: number, target: ReturnType<typeof readTarget>) => {
      planned = viewport();
      hasTarget = Boolean(target);
      plan = planSpotlight({
        target: target?.box ?? null,
        pinned: target?.pinned ?? false,
        tip: { w: tip.offsetWidth, h: tip.offsetHeight },
        viewport: planned,
        headerBottom: headerBottom(),
        scrollY: window.scrollY,
        maxScroll: maxScroll(),
      });
      // Thanh đầu trang luôn dính trên cùng: đưa trang về đầu cho đúng ngữ cảnh
      if (target?.pinned) plan.scrollY = 0;
      const distance = Math.abs(plan.scrollY - window.scrollY);
      const from = holeBox.current ?? holeFor(plan.target);
      move = {
        start: now,
        ms: reduced ? 0 : Math.min(820, 320 + distance * 0.32),
        fromScroll: window.scrollY,
        from,
      };
      driftSince = 0;
      placeTip();
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const live = readTarget(step);
      const wantsTarget = Boolean(step.targets?.length);

      if (!hasTarget && wantsTarget && now - startedAt < GIVE_UP_MS) {
        // Đợi mục tiêu có mặt và đứng yên (khung đang mở rộng, dữ liệu đang tải)
        if (live) {
          const y = live.box.y + (live.pinned ? 0 : window.scrollY);
          if (!settleSince) settleSince = now;
          const same = lastSeen && Math.abs(lastSeen.y - y) < 1 && Math.abs(lastSeen.h - live.box.h) < 1;
          lastSeen = { y, h: live.box.h, frames: same ? lastSeen!.frames + 1 : 0 };
          if (reduced || lastSeen.frames >= 3 || now - settleSince > SETTLE_MAX_MS) begin(now, live);
        } else if (!plan && now - startedAt > WAIT_BEFORE_CENTER_MS) {
          begin(now, null);
        }
      } else if (!plan) {
        begin(now, null);
      }
      if (!plan || !move) return;

      const liveHole = () => holeFor(hasTarget ? readTarget(step)?.box ?? plan!.target : null);
      const t = move.ms ? Math.min(1, (now - move.start) / move.ms) : 1;
      if (t < 1) {
        const e = ease(t);
        if (hasTarget) window.scrollTo({ top: mix(move.fromScroll, plan.scrollY, e), behavior: 'instant' });
        const { from } = move;
        const to = liveHole();
        drawHole({ x: mix(from.x, to.x, e), y: mix(from.y, to.y, e), w: mix(from.w, to.w, e), h: mix(from.h, to.h, e) });
        if (t > 0.72) showTip();
        return;
      }
      if (hasTarget && Math.abs(window.scrollY - plan.scrollY) > 1) {
        window.scrollTo({ top: plan.scrollY, behavior: 'instant' });
      }
      drawHole(liveHole());
      showTip();

      // Xoay màn hình, đổi cỡ cửa sổ hoặc nội dung nạp thêm làm mục tiêu lệch chỗ: dẫn lại
      const vp = viewport();
      const current = hasTarget ? readTarget(step)?.box : null;
      const drifted = vp.w !== planned.w || vp.h !== planned.h
        || Boolean(current && plan.target && (Math.abs(current.y - plan.target.y) > 3
          || Math.abs(current.x - plan.target.x) > 3 || Math.abs(current.h - plan.target.h) > 3));
      if (!drifted) driftSince = 0;
      else if (!driftSince) driftSince = now;
      else if (now - driftSince > DRIFT_REPLAN_MS) begin(now, hasTarget ? readTarget(step) : null);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step]);

  const titleId = `gt-title-${tour.id}`;

  return createPortal(
    <div ref={rootRef} className={`gt-root${touch ? ' is-touch' : ''}`}>
      <div ref={holeRef} className="gt-hole" data-empty="true" aria-hidden="true">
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
            {chapters.map((c) => {
              const done = Math.max(0, Math.min(c.count, index - c.start + 1));
              const active = index >= c.start && index < c.start + c.count;
              return (
                <button
                  key={c.start}
                  type="button"
                  className="gt-chapter"
                  style={{ flexGrow: c.count }}
                  title={`${c.name} (${c.count} bước)`}
                  aria-label={`Chuyển tới phần ${c.name}, ${c.count} bước`}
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
              <span className="gt-meta-chapter">{step.chapter}</span>
              <span className="gt-meta-count" aria-label={`Bước ${index + 1} trên ${steps.length}`}>
                {index + 1}/{steps.length}
              </span>
            </div>
            <h2 id={titleId} className="gt-title">{step.title}</h2>
            <p id={`${titleId}-body`} className="gt-text">{step.body}</p>
            {step.figure && <GuestTourFigure name={step.figure} />}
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
    </div>,
    document.body
  );
};

export default SpotlightTour;
