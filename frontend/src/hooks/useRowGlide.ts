// Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

const SHIFT = (dir: number, pct: number) => `translateX(calc(${dir} * min(${pct}%, ${pct * 3.4}px)))`;
const MOVE = 'transform .55s cubic-bezier(.34,1.45,.64,1), opacity .35s cubic-bezier(.2,.8,.2,1)';
const STAGGER_MS = 45;
const STAGGER_MAX = 8; // bảng dài: các hàng sau cùng trễ, không chờ quá lâu
const CLEAR_MS = 950;

/**
 * Hàng của bảng trượt vào từng hàng theo hướng chuyển bộ lọc, bảng cũ trượt ra.
 * Gọi glide(hướng) ngay trước khi đổi bộ lọc. Hàng cần trượt gắn thuộc tính data-glide.
 */
export function useRowGlide() {
  const boxRef = useRef<HTMLDivElement>(null);
  const dirRef = useRef(1);
  const [turn, setTurn] = useState(0);
  const [moving, setMoving] = useState(false);

  const glide = useCallback((dir: 1 | -1) => {
    const box = boxRef.current;
    if (!box || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    dirRef.current = dir;

    // Bản chụp bảng đang hiện để trượt ra; chỉ để nhìn, không bấm và không đọc được
    box.querySelectorAll(':scope > [data-ghost]').forEach((g) => g.remove());
    const live = box.querySelector<HTMLTableElement>(':scope > table');
    if (live) {
      const ghost = live.cloneNode(true) as HTMLTableElement;
      const heads = live.querySelectorAll('th');
      ghost.querySelectorAll('th').forEach((th, i) => { th.style.width = `${heads[i].offsetWidth}px`; });
      ghost.querySelector('thead')!.style.visibility = 'hidden';
      ghost.setAttribute('data-ghost', '');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.setAttribute('inert', '');
      Object.assign(ghost.style, {
        position: 'absolute', top: '0', left: `${live.offsetLeft}px`, width: `${live.offsetWidth}px`,
        tableLayout: 'fixed', pointerEvents: 'none',
      });
      box.appendChild(ghost);
      void ghost.offsetWidth;
      ghost.querySelectorAll<HTMLElement>('[data-glide]').forEach((row, k) => {
        row.style.transition = MOVE;
        row.style.transitionDelay = `${Math.min(k, STAGGER_MAX) * STAGGER_MS}ms`;
        row.style.transform = SHIFT(-dir, 60);
        row.style.opacity = '0';
      });
      window.setTimeout(() => ghost.remove(), 700);
    }
    setMoving(true);
    setTurn((t) => t + 1);
  }, []);

  useLayoutEffect(() => {
    if (!turn) return;
    const rows = Array.from(boxRef.current?.querySelectorAll<HTMLElement>(':scope > table:not([data-ghost]) [data-glide]') || []);
    rows.forEach((row) => {
      row.style.transition = 'none';
      row.style.transform = SHIFT(dirRef.current, 70);
      row.style.opacity = '0';
    });
    void boxRef.current?.offsetWidth;
    rows.forEach((row, k) => {
      row.style.transition = MOVE;
      row.style.transitionDelay = `${Math.min(k, STAGGER_MAX) * STAGGER_MS}ms`;
      row.style.transform = '';
      row.style.opacity = '';
    });
    const t = window.setTimeout(() => {
      rows.forEach((row) => { row.style.transition = ''; row.style.transitionDelay = ''; });
      setMoving(false);
    }, CLEAR_MS);
    return () => window.clearTimeout(t);
  }, [turn]);

  return { boxRef, glide, moving };
}
