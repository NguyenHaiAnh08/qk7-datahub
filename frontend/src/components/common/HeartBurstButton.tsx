/* Lucian UX/UI Prompt #022 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#022 */
import React, { useEffect, useId, useRef, useState } from 'react';
import './HeartBurstButton.css';

export interface HeartBurstButtonProps {
  /** Trạng thái hiện tại đã yêu thích hay chưa (dữ liệu thực từ CSDL) */
  liked: boolean;
  /** Tổng số lượt yêu thích hiển thị dạng số cuộn (tùy chọn ẩn ở biến thể icon) */
  count?: number;
  /** Hiển thị bộ đếm số cuộn bên cạnh trái tim */
  showCount?: boolean;
  /** Ẩn số đếm khi count === 0 (hữu ích cho thanh công cụ Phòng đọc gọn) */
  hideZeroCount?: boolean;
  /** Nhãn chữ đi kèm (vd: "Yêu thích" / "Đã yêu thích" trong cửa sổ chi tiết) */
  label?: string;
  /** Biến thể bố cục tương thích từng vị trí trong Thư viện số */
  variant?: 'inline' | 'pill' | 'reader' | 'icon';
  /** Cô lập chủ đề bề mặt (dùng trong Phòng đọc sách có Sáng / Giấy ấm / Tối riêng) */
  surfaceTheme?: 'auto' | 'light' | 'sepia' | 'dark';
  /** Nhấn nổi khi đang sắp xếp theo "Yêu thích nhất" */
  highlight?: boolean;
  /** Chế độ iPad cảm ứng (mục tiêu chạm tối thiểu 44×44px) */
  touch?: boolean;
  /** Lớp CSS tùy chọn cho bộ đếm (vd: ẩn trên màn nhỏ ở thanh công cụ phòng đọc) */
  countClassName?: string;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  onToggle: () => void | Promise<unknown>;
}

/** 7 tia hạt bung quanh tim theo đúng góc gốc #022, chuyển hóa màu sang bảng màu QK7 (không dùng tím AI) */
const BURST_DOTS: ReadonlyArray<{ angle: string; c: string; c2: string }> = [
  { angle: '0deg', c: '#dc2626', c2: '#fbbf24' },
  { angle: '51deg', c: '#f43f5e', c2: '#fcd34d' },
  { angle: '103deg', c: '#d97706', c2: '#10b981' },
  { angle: '154deg', c: '#dc2626', c2: '#fb7185' },
  { angle: '206deg', c: '#10b981', c2: '#fbbf24' },
  { angle: '257deg', c: '#f43f5e', c2: '#0ea5e9' },
  { angle: '309deg', c: '#0ea5e9', c2: '#dc2626' },
];

const HEART_PATH =
  'M26 45S5 33 5 18.5C5 11.6 10.4 7 16.4 7c4.3 0 7.6 2.3 9.6 5.6C28 9.3 31.3 7 35.6 7 41.6 7 47 11.6 47 18.5 47 33 26 45 26 45z';

/**
 * Nút Yêu thích "Heart Burst Like" (chuyển hóa từ Lucian UX/UI Prompt #022):
 * - Bấm thích: trái tim thu mình → đổ màu đỏ → bật nảy, vòng sóng & 14 hạt màu bung tỏa, số đếm cuộn lên +1.
 * - Bấm bỏ thích: lặng lẽ thu về trạng thái viền mảnh và số đếm cuộn xuống -1.
 */
export const HeartBurstButton: React.FC<HeartBurstButtonProps> = ({
  liked,
  count = 0,
  showCount = true,
  hideZeroCount = false,
  label,
  variant = 'inline',
  surfaceTheme = 'auto',
  highlight = false,
  touch = false,
  countClassName = '',
  disabled = false,
  title,
  ariaLabel,
  className = '',
  onToggle,
}) => {
  const reactId = useId();
  const gradientId = `u022-g-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [popping, setPopping] = useState(false);
  const popTimerRef = useRef<number | undefined>(undefined);
  const prevLikedRef = useRef<boolean>(liked);

  // Hai khe số luân phiên cho hiệu ứng cuộn lên/xuống mượt mà giống bản gốc #022
  const initialCountRef = useRef<number>(count);
  const slot0Ref = useRef<HTMLSpanElement | null>(null);
  const slot1Ref = useRef<HTMLSpanElement | null>(null);
  const activeSlotRef = useRef<0 | 1>(0);
  const prevCountRef = useRef<number>(count);

  const triggerPop = () => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    window.clearTimeout(popTimerRef.current);
    setPopping(false);
    // Đặt khung hình tiếp theo để khởi động lại keyframe nếu người dùng bấm nhanh liên tiếp
    requestAnimationFrame(() => {
      setPopping(true);
      popTimerRef.current = window.setTimeout(() => setPopping(false), 900);
    });
  };

  useEffect(() => {
    if (liked && !prevLikedRef.current) {
      triggerPop();
    } else if (!liked && prevLikedRef.current) {
      window.clearTimeout(popTimerRef.current);
      setPopping(false);
    }
    prevLikedRef.current = liked;
  }, [liked]);

  useEffect(() => {
    const prev = prevCountRef.current;
    if (prev === count) return;
    prevCountRef.current = count;

    const slots = [slot0Ref.current, slot1Ref.current];
    const ci = activeSlotRef.current;
    const cur = slots[ci];
    const nxt = slots[1 - ci];
    if (!cur || !nxt) return;

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduced) {
      cur.textContent = String(count);
      cur.style.transform = 'none';
      cur.style.opacity = '1';
      nxt.style.opacity = '0';
      return;
    }

    const up = count > prev;
    nxt.style.transition = 'none';
    nxt.textContent = String(count);
    nxt.style.transform = `translateY(${up ? 100 : -100}%)`;
    nxt.style.opacity = '0';
    void nxt.offsetWidth;
    nxt.style.transition = '';
    nxt.style.transform = 'none';
    nxt.style.opacity = '1';
    cur.style.transform = `translateY(${up ? -100 : 100}%)`;
    cur.style.opacity = '0';
    activeSlotRef.current = (1 - ci) as 0 | 1;
  }, [count]);

  useEffect(() => {
    return () => window.clearTimeout(popTimerRef.current);
  }, []);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (disabled) return;
    onToggle();
  };

  const isZeroHidden = hideZeroCount && count <= 0;
  const resolvedLabel = ariaLabel || title || (liked ? 'Bỏ yêu thích' : 'Yêu thích');

  return (
    <span
      className={`u022 u022--${variant}${liked ? ' is-on' : ''}${popping ? ' is-pop' : ''}${
        highlight ? ' is-highlight' : ''
      }${touch ? ' is-touch' : ''}${className ? ` ${className}` : ''}`}
      data-surface-theme={surfaceTheme === 'auto' ? undefined : surfaceTheme}
    >
      <button
        type="button"
        className="u022-btn"
        disabled={disabled}
        aria-pressed={liked}
        aria-label={resolvedLabel}
        title={title || resolvedLabel}
        onClick={handleClick}
      >
        <span className="u022-stage" aria-hidden="true">
          <span className="u022-ring" />
          {BURST_DOTS.map((d) => (
            <span
              key={d.angle}
              className="u022-dot"
              style={
                {
                  '--a': d.angle,
                  '--c': d.c,
                  '--c2': d.c2,
                } as React.CSSProperties
              }
            >
              <i />
              <i />
            </span>
          ))}
          <span className="u022-heart">
            <svg viewBox="0 0 52 52">
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="var(--u022-heart-1)" />
                  <stop offset="1" stopColor="var(--u022-heart-2)" />
                </linearGradient>
              </defs>
              <path className="u022-f" d={HEART_PATH} fill={`url(#${gradientId})`} />
              <path className="u022-o" d={HEART_PATH} />
            </svg>
          </span>
        </span>

        {label && <span className="u022-label">{label}</span>}

        {showCount && (
          <span
            className={`u022-roll${countClassName ? ` ${countClassName}` : ''}`}
            style={isZeroHidden ? { display: 'none' } : undefined}
            aria-live="polite"
          >
            <span ref={slot0Ref} className="u022-roll-slot">
              {initialCountRef.current}
            </span>
            <span
              ref={slot1Ref}
              className="u022-roll-slot"
              style={{ opacity: 0, transform: 'translateY(100%)' }}
              aria-hidden="true"
            />
          </span>
        )}
      </button>
    </span>
  );
};

export default HeartBurstButton;
