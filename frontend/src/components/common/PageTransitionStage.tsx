// Lucian UX/UI Prompt #043 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#043
import React, { useLayoutEffect, useRef } from 'react';
import './PageTransitionStage.css';

export interface UsePageTransitionOptions {
  /** Số cột trên lưới để tính độ trễ đuổi nhau theo chiều ngang (mặc định 3 cho lưới card, 1 cho bảng) */
  cols?: number;
  /** 'grid' cho lưới thẻ (dịch chuyển ±26px + scale .92), 'row' cho hàng bảng (dịch chuyển ±18px) */
  mode?: 'grid' | 'row';
  /** Selector tùy chọn cho phần tử con (ví dụ '.ant-table-tbody > tr.ant-table-row') */
  itemSelector?: string;
  /** Trang đang chờ tải (kích hoạt hiệu ứng trượt rời đi mượt trước khi trang mới xuất hiện) */
  pendingPage?: number;
  /** Đang tải trang mới mà vẫn giữ nội dung cũ trên màn hình */
  fetching?: boolean;
  /** Khóa chuyển cảnh bổ sung (ví dụ đổi thể loại / bộ lọc) để kích hoạt sóng xuất hiện */
  transitionKey?: string | number;
}

const activeAnimations = new WeakMap<Element, Animation>();

function resolveActiveCols(container: HTMLElement, fallbackCols: number): number {
  if (fallbackCols <= 1 || typeof window === 'undefined') return fallbackCols;
  try {
    const raw = window.getComputedStyle(container).gridTemplateColumns;
    if (raw && raw !== 'none') {
      const count = raw.trim().split(/\s+/).filter(Boolean).length;
      if (count >= 1) return count;
    }
  } catch {
    // Fallback
  }
  return fallbackCols;
}

/**
 * Hook tạo hiệu ứng chuyển trang đuổi nhau 2 pha theo hướng di chuyển (Lucian #043):
 * - Pha rời đi (exit wave): thẻ cũ trượt nhẹ ngược chiều -18px & thu nhỏ 0.92 khi chuyển trang
 * - Pha xuất hiện (enter wave): thẻ mới bật lò xo từ +26px với độ trễ chéo theo cột và hàng
 */
export function usePageTransition<T extends HTMLElement = HTMLDivElement>(
  page: number,
  options?: UsePageTransitionOptions
) {
  const ref = useRef<T | null>(null);
  const prevPageRef = useRef<number>(page);
  const prevKeyRef = useRef<string | number | undefined>(options?.transitionKey);
  const lastDirRef = useRef<1 | -1>(1);
  const cols = options?.cols ?? 1;
  const mode = options?.mode ?? (cols > 1 ? 'grid' : 'row');
  const itemSelector = options?.itemSelector;
  const pendingPage = options?.pendingPage;
  const fetching = Boolean(options?.fetching);
  const transitionKey = options?.transitionKey;

  // Pha 1: Sóng rời đi (exit wave) khi người dùng bấm sang trang mới trong lúc đang tải API
  useLayoutEffect(() => {
    if (!fetching || typeof pendingPage !== 'number' || pendingPage === prevPageRef.current) return;
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const container = ref.current;
    if (!container) return;

    const dir: 1 | -1 = pendingPage > prevPageRef.current ? 1 : -1;
    lastDirRef.current = dir;

    const nodes: Element[] = itemSelector
      ? Array.from(container.querySelectorAll(itemSelector))
      : Array.from(container.children);
    if (nodes.length === 0) return;

    const activeCols = mode === 'grid' ? resolveActiveCols(container, cols) : 1;
    const capped = nodes.slice(0, 30);

    // Tính hàng đầu tiên đang nằm trong khung nhìn để sóng luôn chạy mượt ngay tại vị trí mắt người xem
    const vh = window.innerHeight || 900;
    let firstVisibleRow = 0;
    if (mode === 'grid' && activeCols > 1) {
      const firstVisIdx = capped.findIndex((n) => {
        const rect = (n as HTMLElement).getBoundingClientRect();
        return rect.bottom > 0 && rect.top < vh;
      });
      if (firstVisIdx > 0) firstVisibleRow = Math.floor(firstVisIdx / activeCols);
    }

    capped.forEach((node, k) => {
      if (typeof (node as HTMLElement).animate !== 'function') return;
      const prevAnim = activeAnimations.get(node);
      if (prevAnim) prevAnim.cancel();

      const colIdx = activeCols > 1 ? k % activeCols : 0;
      const rowIdx = activeCols > 1 ? Math.max(0, Math.floor(k / activeCols) - firstVisibleRow) : k;

      const delay =
        mode === 'grid' && activeCols > 1
          ? (dir > 0 ? colIdx : activeCols - 1 - colIdx) * 26 + Math.min(rowIdx, 3) * 18
          : Math.min(k, 8) * 16;

      const anim = (node as HTMLElement).animate(
        [
          { opacity: 1, transform: 'none' },
          {
            opacity: 0,
            transform: mode === 'grid' ? `translateX(${-dir * 24}px) scale(.92)` : `translateX(${-dir * 18}px)`,
          },
        ],
        {
          duration: 160,
          delay,
          easing: 'ease-in',
          fill: 'forwards',
        }
      );
      activeAnimations.set(node, anim);
    });
  }, [fetching, pendingPage, cols, mode, itemSelector]);

  // Pha 2: Sóng bật lò xo xuất hiện (enter spring wave) khi dữ liệu trang mới / bộ lọc mới đã sẵn sàng
  useLayoutEffect(() => {
    if (fetching) return;

    const prevPage = prevPageRef.current;
    const pageChanged = prevPage !== page;
    const keyChanged = transitionKey !== undefined && prevKeyRef.current !== transitionKey;
    if (!pageChanged && !keyChanged) {
      // Nếu vừa dừng tải mà không đổi trang (ví dụ lỗi mạng hoặc bấm quay lại đúng trang cũ), hủy hiệu ứng ẩn của pha 1
      const container = ref.current;
      if (container) {
        const nodes: Element[] = itemSelector
          ? Array.from(container.querySelectorAll(itemSelector))
          : Array.from(container.children);
        nodes.forEach((n) => activeAnimations.get(n)?.cancel());
      }
      return;
    }

    const dir: 1 | -1 = pageChanged ? (page > prevPage ? 1 : -1) : lastDirRef.current;
    lastDirRef.current = dir;
    prevPageRef.current = page;
    prevKeyRef.current = transitionKey;

    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const container = ref.current;
    if (!container) return;

    const nodes: Element[] = itemSelector
      ? Array.from(container.querySelectorAll(itemSelector))
      : Array.from(container.children);

    if (nodes.length === 0) return;

    // Bỏ qua nếu chỉ có 1 hàng thông báo rỗng / đang tải (colSpan)
    if (
      nodes.length === 1 &&
      nodes[0].tagName === 'TR' &&
      nodes[0].querySelector('td[colspan]')
    ) {
      return;
    }

    const activeCols = mode === 'grid' ? resolveActiveCols(container, cols) : 1;
    const capped = nodes.slice(0, 30);

    const vh = window.innerHeight || 900;
    let firstVisibleRow = 0;
    if (mode === 'grid' && activeCols > 1) {
      const firstVisIdx = capped.findIndex((n) => {
        const rect = (n as HTMLElement).getBoundingClientRect();
        return rect.bottom > 0 && rect.top < vh;
      });
      if (firstVisIdx > 0) firstVisibleRow = Math.floor(firstVisIdx / activeCols);
    }

    capped.forEach((node, k) => {
      if (typeof (node as HTMLElement).animate !== 'function') return;

      const prevAnim = activeAnimations.get(node);
      if (prevAnim) {
        prevAnim.cancel();
      }

      const colIdx = activeCols > 1 ? k % activeCols : 0;
      const rowIdx = activeCols > 1 ? Math.max(0, Math.floor(k / activeCols) - firstVisibleRow) : k;

      const delay =
        mode === 'grid' && activeCols > 1
          ? (dir > 0 ? colIdx : activeCols - 1 - colIdx) * 42 + Math.min(rowIdx, 4) * 32
          : Math.min(k, 12) * 28;

      const keyframes: Keyframe[] =
        mode === 'grid'
          ? [
              { opacity: 0, transform: `translateX(${dir * 32}px) scale(.90)` },
              { opacity: 1, transform: 'none' },
            ]
          : [
              { opacity: 0, transform: `translateX(${dir * 22}px)` },
              { opacity: 1, transform: 'none' },
            ];

      const anim = (node as HTMLElement).animate(keyframes, {
        duration: mode === 'grid' ? 520 : 420,
        delay,
        easing: 'cubic-bezier(.34, 1.4, .64, 1)',
        fill: 'backwards',
      });

      activeAnimations.set(node, anim);
    });
  }, [page, fetching, transitionKey, cols, mode, itemSelector]);

  return ref;
}

export interface RollingPageCounterProps {
  currentPage: number;
  totalPages: number;
  className?: string;
}

/** Bộ đếm số trang cuộn dọc đàn hồi theo Lucian #043 (ví dụ: 01 / 07) */
export const RollingPageCounter: React.FC<RollingPageCounterProps> = ({
  currentPage,
  totalPages,
  className = '',
}) => {
  const safeTotal = Math.max(1, Math.floor(totalPages || 1));
  const safeCur = Math.min(Math.max(1, Math.floor(currentPage || 1)), safeTotal);
  const slot0Ref = useRef<HTMLSpanElement | null>(null);
  const slot1Ref = useRef<HTMLSpanElement | null>(null);
  const frontRef = useRef<0 | 1>(0);
  const prevPageRef = useRef<number>(safeCur);

  const fmt = (n: number) => (n < 10 ? `0${n}` : String(n));

  useLayoutEffect(() => {
    const prev = prevPageRef.current;
    if (prev === safeCur) return;
    const dir = safeCur > prev ? 1 : -1;
    prevPageRef.current = safeCur;

    const slots = [slot0Ref.current, slot1Ref.current];
    const outEl = slots[frontRef.current];
    const inIdx: 0 | 1 = frontRef.current === 0 ? 1 : 0;
    const inEl = slots[inIdx];
    frontRef.current = inIdx;
    if (!outEl || !inEl) return;

    inEl.textContent = fmt(safeCur);

    const rm = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (rm) {
      outEl.style.opacity = '0';
      inEl.style.opacity = '1';
      inEl.style.transform = 'none';
      return;
    }

    inEl.style.transition = 'none';
    inEl.style.transform = `translateY(${dir * 100}%)`;
    inEl.style.opacity = '0';
    void inEl.offsetWidth;
    inEl.style.transition = '';
    inEl.style.transform = 'none';
    inEl.style.opacity = '1';

    outEl.style.transform = `translateY(${-dir * 100}%)`;
    outEl.style.opacity = '0';
  }, [safeCur]);

  return (
    <div className={`u043-cnt ${className}`} aria-hidden="true">
      <span className="u043-num">
        <span ref={slot0Ref}>{fmt(safeCur)}</span>
        <span ref={slot1Ref} style={{ opacity: 0 }}>
          {fmt(safeCur)}
        </span>
      </span>
      <em>/ {fmt(safeTotal)}</em>
    </div>
  );
};

export interface PageTransitionStageProps {
  page: number;
  cols?: number;
  mode?: 'grid' | 'row';
  className?: string;
  children: React.ReactNode;
}

export const PageTransitionStage: React.FC<PageTransitionStageProps> = ({
  page,
  cols = 3,
  mode = 'grid',
  className = '',
  children,
}) => {
  const ref = usePageTransition<HTMLDivElement>(page, { cols, mode });
  return (
    <div ref={ref} className={`u043 ${className}`}>
      {children}
    </div>
  );
};

export default PageTransitionStage;
