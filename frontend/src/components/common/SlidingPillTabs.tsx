// Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039
import React, { useCallback, useLayoutEffect, useRef } from 'react';
import './SlidingPillTabs.css';

export interface SlidingPillItem<T extends string = string> {
  value: T;
  label: string;
  count?: number;
}

interface SlidingPillTabsProps<T extends string> {
  items: ReadonlyArray<SlidingPillItem<T>>;
  value: T;
  /** direction: 1 sang phải, -1 sang trái, để danh sách bên dưới trượt cùng hướng */
  onChange: (value: T, direction: 1 | -1) => void;
  ariaLabel: string;
  /** id của vùng danh sách được thanh này lọc */
  panelId?: string;
}

/** Thanh lọc có viên thuốc co giãn trượt theo tab đang chọn. Phím mũi tên trái/phải, Home, End. */
export function SlidingPillTabs<T extends string>({ items, value, onChange, ariaLabel, panelId }: SlidingPillTabsProps<T>) {
  const trackRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const activeIndex = Math.max(0, items.findIndex((i) => i.value === value));

  const movePill = useCallback((animate: boolean) => {
    const pill = pillRef.current;
    const tab = trackRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!pill || !tab) return;
    if (!animate) pill.style.transition = 'none';
    pill.style.setProperty('--x', `${tab.offsetLeft}px`);
    pill.style.setProperty('--w', `${tab.offsetWidth}px`);
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = '';
    }
  }, []);

  useLayoutEffect(() => movePill(true), [value, movePill]);

  // Đổi số đếm, cỡ màn hình hoặc phông chữ tải xong: đặt lại vị trí, không trượt
  useLayoutEffect(() => {
    movePill(false);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => movePill(false));
    trackRef.current?.querySelectorAll('button').forEach((tab) => observer.observe(tab));
    return () => observer.disconnect();
  }, [movePill]);

  const select = (index: number, focus: boolean) => {
    const next = items[index];
    if (focus) trackRef.current?.querySelectorAll<HTMLButtonElement>('button')[index]?.focus();
    if (next.value !== value) onChange(next.value, index > activeIndex ? 1 : -1);
  };

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    const n = items.length;
    const to = e.key === 'ArrowRight' ? index + 1 : e.key === 'ArrowLeft' ? index - 1
      : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (to === null) return;
    e.preventDefault();
    select((to + n) % n, true);
  };

  return (
    <div className="u039f">
      <div ref={trackRef} className="u039f-tabs" role="tablist" aria-label={ariaLabel}>
        <span ref={pillRef} className="u039f-pill" aria-hidden="true" />
        {items.map((item, index) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            className="u039f-tab"
            aria-selected={item.value === value}
            aria-controls={panelId}
            tabIndex={item.value === value ? 0 : -1}
            onClick={() => select(index, false)}
            onKeyDown={(e) => onKeyDown(e, index)}
          >
            {item.label}
            {typeof item.count === 'number' && <span className="u039f-count">{item.count}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
