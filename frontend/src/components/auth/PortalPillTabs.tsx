// Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039
import React, { useLayoutEffect, useRef } from 'react';
import './PortalPillTabs.css';

export interface PillTab<T extends string> {
  value: T;
  label: string;
  tabId: string;
  panelId: string;
}

interface PortalPillTabsProps<T extends string> {
  items: PillTab<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}

/** Thanh chọn có viên thuốc trượt. Phím mũi tên trái/phải để chuyển. */
export function PortalPillTabs<T extends string>({ items, value, onChange, ariaLabel }: PortalPillTabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);

  const movePill = (animate: boolean) => {
    const pill = pillRef.current;
    const tab = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!pill || !tab) return;
    // Lấy số lẻ điểm ảnh (offsetWidth bị làm tròn, viên thuốc sẽ lệch tab)
    const box = tab.getBoundingClientRect();
    const track = listRef.current!.getBoundingClientRect();
    const text = pill.firstElementChild as HTMLElement;
    if (!animate) pill.style.transition = text.style.transition = 'none';
    pill.style.setProperty('--x', `${box.left - track.left}px`);
    pill.style.setProperty('--w', `${box.width}px`);
    pill.style.setProperty('--t', `${track.width}px`);
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = text.style.transition = '';
    }
  };

  useLayoutEffect(() => movePill(true), [value]);

  // Đổi cỡ màn hình hoặc phông chữ tải xong: đặt lại vị trí, không trượt
  useLayoutEffect(() => {
    movePill(false);
    const observer = new ResizeObserver(() => movePill(false));
    listRef.current?.querySelectorAll('button').forEach((tab) => observer.observe(tab));
    return () => observer.disconnect();
  }, []);

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = items[(index + step + items.length) % items.length];
    onChange(next.value);
    document.getElementById(next.tabId)?.focus();
  };

  return (
    <div ref={listRef} className="u039-tabs" role="tablist" aria-label={ariaLabel} data-value={value}>
      {items.map((item, index) => (
        <button
          key={item.value}
          id={item.tabId}
          type="button"
          role="tab"
          className="u039-tab"
          aria-selected={item.value === value}
          aria-controls={item.panelId}
          tabIndex={item.value === value ? 0 : -1}
          onClick={() => item.value !== value && onChange(item.value)}
          onKeyDown={(e) => onKeyDown(e, index)}
        >
          {item.label}
        </button>
      ))}
      {/* Viên thuốc là bản sao chữ trắng trên nền màu, chỉ lộ phần nằm trong viên nên chữ đổi màu đúng theo mép trượt */}
      <span ref={pillRef} className="u039-pill" aria-hidden="true">
        <span className="u039-pill-text">
          {items.map((item) => (
            <span key={item.value} className="u039-tab">{item.label}</span>
          ))}
        </span>
      </span>
    </div>
  );
}
