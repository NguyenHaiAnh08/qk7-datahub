/* Lucian UX/UI Prompt #308 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#308 */
import React, { useCallback, useLayoutEffect, useRef } from 'react';
import './GridListMorph.css';

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export interface GridListToggleProps<G extends string = 'grid', L extends string = 'table'> {
  value: G | L;
  gridValue?: G;
  listValue?: L;
  onChange: (next: G | L) => void;
  gridLabel?: string;
  listLabel?: string;
  showLabels?: boolean;
  touch?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * Nút chuyển chế độ Lưới ↔ Danh sách chuẩn Lucian UX/UI Prompt #308.
 */
export function GridListToggle<G extends string = 'grid', L extends string = 'table'>({
  value,
  gridValue = 'grid' as G,
  listValue = 'table' as L,
  onChange,
  gridLabel = 'Dạng lưới',
  listLabel = 'Danh sách',
  showLabels = false,
  touch = false,
  ariaLabel = 'Chuyển chế độ lưới hoặc danh sách',
  className = '',
}: GridListToggleProps<G, L>) {
  const isGrid = value === gridValue;
  const isList = value === listValue;

  return (
    <div className={`u308-vs ${className}`} role="group" aria-label={ariaLabel}>
      <button
        type="button"
        className={`u308-v${!showLabels ? ' is-icon-only' : ''}${touch ? ' is-touch' : ''}`}
        aria-pressed={isGrid}
        aria-label={gridLabel}
        title={gridLabel}
        onClick={() => {
          if (!isGrid) onChange(gridValue);
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="2" y="2" width="5" height="5" rx="1" />
          <rect x="9" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="9" width="5" height="5" rx="1" />
          <rect x="9" y="9" width="5" height="5" rx="1" />
        </svg>
        {showLabels && <span>{gridLabel}</span>}
      </button>
      <button
        type="button"
        className={`u308-v${!showLabels ? ' is-icon-only' : ''}${touch ? ' is-touch' : ''}`}
        aria-pressed={isList}
        aria-label={listLabel}
        title={listLabel}
        onClick={() => {
          if (!isList) onChange(listValue);
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 4h12M2 8h12M2 12h12" />
        </svg>
        {showLabels && <span>{listLabel}</span>}
      </button>
    </div>
  );
}

interface MorphRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MorphSnapshot {
  ph: Map<string, MorphRect>;
  cards: Map<string, MorphRect>;
}

const cancelRunningAnimations = (el: HTMLElement) => {
  if (typeof el.getAnimations === 'function') {
    el.getAnimations().forEach((anim) => anim.cancel());
  }
};

/**
 * Hook FLIP Morph chuẩn Lucian UX/UI Prompt #308 (Grid ↔ List Morph):
 * - Gọi `captureBeforeMorph()` ngay trước khi đổi state chế độ xem (Grid ↔ List).
 * - Gắn `stageRef` lên khung bọc ngoài cả 2 chế độ xem (`className="u308-stage"`).
 * - Đặt `data-u308-card={id}` (khuyến nghị cho thẻ cấu trúc) để cả khung thẻ trượt đồng bộ, không tạo ô trắng trống.
 * - Đặt `data-u308-ph={id}` trên ảnh bìa hoặc biểu tượng đồng tỷ lệ ở cả 2 chế độ.
 * - Đặt `data-u308-tx={id}` trên phần chữ chi tiết xuất hiện trong chế độ Danh sách.
 */
export function useGridListMorph<T extends HTMLElement = HTMLDivElement>(isList: boolean) {
  const stageRef = useRef<T | null>(null);
  const beforeRef = useRef<MorphSnapshot | null>(null);
  const prevIsListRef = useRef<boolean>(isList);
  const morphTimerRef = useRef<number>(0);

  const captureBeforeMorph = useCallback(() => {
    if (prefersReducedMotion()) return;
    const stage = stageRef.current;
    if (!stage) return;

    const ph = new Map<string, MorphRect>();
    const cards = new Map<string, MorphRect>();

    stage.querySelectorAll<HTMLElement>('[data-u308-card]').forEach((el) => {
      const id = el.dataset.u308Card;
      if (!id) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      if (r.bottom < -360 || r.top > window.innerHeight + 480) return;
      cards.set(id, { x: r.left, y: r.top, w: r.width, h: r.height });
    });

    stage.querySelectorAll<HTMLElement>('[data-u308-ph]').forEach((el) => {
      const id = el.dataset.u308Ph;
      if (!id) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      if (r.bottom < -360 || r.top > window.innerHeight + 480) return;
      ph.set(id, { x: r.left, y: r.top, w: r.width, h: r.height });
    });

    beforeRef.current = { ph, cards };
  }, []);

  useLayoutEffect(() => {
    const modeChanged = prevIsListRef.current !== isList;
    prevIsListRef.current = isList;

    if (!modeChanged || prefersReducedMotion()) {
      beforeRef.current = null;
      return;
    }

    const before = beforeRef.current;
    beforeRef.current = null;
    const stage = stageRef.current;
    if (!stage || !before || (before.ph.size === 0 && before.cards.size === 0)) return;

    stage.classList.add('is-morphing');
    if (morphTimerRef.current) window.clearTimeout(morphTimerRef.current);

    // 1. Card-level smooth FLIP (eliminates blank white rows & choppy jumps)
    const cardDeltas = new Map<string, { dx: number; dy: number; idx: number }>();
    const cardNodes = Array.from(stage.querySelectorAll<HTMLElement>('[data-u308-card]'));
    let cardCount = 0;

    cardNodes.forEach((card) => {
      const id = card.dataset.u308Card;
      if (!id) return;
      const a = before.cards.get(id);
      if (!a) return;
      const b = card.getBoundingClientRect();
      if (b.width <= 0 || b.height <= 0) return;

      const idx = cardCount;
      cardCount += 1;
      if (idx >= 18) return;

      const dx = a.x - b.left;
      const dy = a.y - b.top;
      cardDeltas.set(id, { dx, dy, idx });

      cancelRunningAnimations(card);
      card.animate(
        [
          {
            transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.985)`,
            opacity: 0.72,
          },
          {
            transform: 'translate3d(0, 0, 0) scale(1)',
            opacity: 1,
          },
        ],
        {
          duration: 420,
          delay: idx * 20,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        },
      );
    });

    // 2. Hero thumbnail / icon tile FLIP (uniform scale guard so badges never stretch/squish)
    const phNodes = Array.from(stage.querySelectorAll<HTMLElement>('[data-u308-ph]'));
    let phCount = 0;

    phNodes.forEach((ph) => {
      const id = ph.dataset.u308Ph;
      if (!id) return;
      const a = before.ph.get(id);
      if (!a) return;
      const b = ph.getBoundingClientRect();
      if (b.width <= 0 || b.height <= 0) return;

      const cardDelta = cardDeltas.get(id);
      const idx = cardDelta ? cardDelta.idx : phCount;
      phCount += 1;
      if (idx >= 18) return;

      const rawSx = a.w / b.width;
      const rawSy = a.h / b.height;
      const ratioDiff = Math.max(rawSx / Math.max(0.01, rawSy), rawSy / Math.max(0.01, rawSx));
      // Bảo vệ tỷ lệ: nếu 2 khung chênh tỷ lệ > 1.6x, giữ co giãn đồng đều để không bao giờ méo icon/chữ
      const sx = ratioDiff > 1.6 ? Math.min(rawSx, rawSy) : rawSx;
      const sy = ratioDiff > 1.6 ? Math.min(rawSx, rawSy) : rawSy;

      const dx = a.x - b.left - (cardDelta ? cardDelta.dx : 0);
      const dy = a.y - b.top - (cardDelta ? cardDelta.dy : 0);

      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || Math.abs(sx - 1) > 0.02 || Math.abs(sy - 1) > 0.02) {
        cancelRunningAnimations(ph);
        ph.style.transformOrigin = '0 0';
        ph.animate(
          [
            {
              transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
              borderRadius: `${((isList ? 12 : 10) / Math.max(0.35, sx)).toFixed(1)}px`,
            },
            { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
          ],
          {
            duration: cardDelta ? 420 : 520,
            delay: idx * 22,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'backwards',
          },
        );
      }

      if (isList) {
        const txNodes = stage.querySelectorAll<HTMLElement>(`[data-u308-tx="${CSS.escape(id)}"]`);
        txNodes.forEach((tx) => {
          cancelRunningAnimations(tx);
          tx.animate(
            [
              { opacity: cardDelta ? 0.2 : 0, transform: 'translate3d(-8px, 0, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: 280,
              delay: (cardDelta ? 70 : 140) + idx * 20,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'backwards',
            },
          );
        });
      }
    });

    const maxAnimated = Math.max(cardCount, phCount);
    morphTimerRef.current = window.setTimeout(() => {
      stage.classList.remove('is-morphing');
    }, 520 + Math.min(maxAnimated, 18) * 24 + 140);

    return () => {
      if (morphTimerRef.current) window.clearTimeout(morphTimerRef.current);
      stage.classList.remove('is-morphing');
    };
  }, [isList]);

  return { stageRef, captureBeforeMorph };
}
