/* Lucian UX/UI Prompt #407 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#407 */
import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { useShake } from '../../hooks/useShake';
import './PasskeyScanButton.css';

export type PasskeyScanState = 'idle' | 'scanning' | 'verified';

export interface PasskeyScanButtonProps {
  /** Trạng thái thực tế điều khiển bởi luồng quét vân tay phần cứng */
  state: PasskeyScanState;
  /** Nhãn hiển thị trên nút ở trạng thái nghỉ */
  label?: string;
  /** Nội dung đọc cho trình đọc màn hình khi đang quét */
  scanningAriaText?: string;
  /** Nội dung đọc cho trình đọc màn hình khi xác thực thành công */
  verifiedAriaText?: string;
  disabled?: boolean;
  /** Tăng thêm 1 mỗi lần quét sai để rung nút */
  shakeKey?: number;
  onClick: () => void;
}

const FINGERPRINT_RIDGES: Array<{ i: number; d: string }> = [
  { i: 0, d: 'M28 37v-6a4 4 0 0 1 8 0v3.5c0 3-.6 5.8-1.8 8.3' },
  { i: 1, d: 'M22 46V31a10 10 0 0 1 20 0v2.5c0 5.6-1.1 10.6-3.2 15' },
  { i: 2, d: 'M16 41V31a16 16 0 0 1 32 0v1.5' },
  { i: 3, d: 'M47.8 38.5c-.4 4.6-1.5 8.8-3.2 12.6' },
  { i: 4, d: 'M10 36v-5a22 22 0 0 1 36.6-16.4' },
  { i: 5, d: 'M51.2 20.4A22 22 0 0 1 54 31v5' },
];

export const PasskeyScanButton: React.FC<PasskeyScanButtonProps> = ({
  state,
  label = 'Quét vân tay để xem',
  scanningAriaText = 'Đang chờ quét vân tay trên máy quét',
  verifiedAriaText = 'Xác thực vân tay thành công',
  disabled = false,
  shakeKey = 0,
  onClick,
}) => {
  const { ref: shakeRef, shake } = useShake<HTMLDivElement>();

  useEffect(() => {
    if (shakeKey > 0) shake();
  }, [shakeKey, shake]);

  const rawId = useId();
  const uid = `u407-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const clipId = `${uid}-c`;
  const gradId = `${uid}-g`;

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);

  const isScan = state === 'scanning' || state === 'verified';
  const isOk = state === 'verified';

  useLayoutEffect(() => {
    const place = () => {
      const btn = btnRef.current;
      const txt = textRef.current;
      if (!btn || !txt) return;
      btn.style.setProperty('--fx', `${12 - txt.offsetWidth / 2}px`);
    };

    place();
    let cancelled = false;
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) place();
      });
    }

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && textRef.current) {
      ro = new ResizeObserver(place);
      ro.observe(textRef.current);
    }

    return () => {
      cancelled = true;
      ro?.disconnect();
    };
  }, [label]);

  const handleClick = () => {
    if (isScan || disabled) return;
    onClick();
  };

  const liveMessage =
    state === 'scanning' ? scanningAriaText : state === 'verified' ? verifiedAriaText : '';

  return (
    <div ref={shakeRef} className={`u407${isScan ? ' is-scan' : ''}${isOk ? ' is-ok' : ''}`}>
      <button
        ref={btnRef}
        type="button"
        className="u407-b"
        disabled={disabled && !isScan}
        aria-busy={state === 'scanning' ? 'true' : undefined}
        aria-label={state === 'scanning' ? scanningAriaText : state === 'verified' ? verifiedAriaText : label}
        onClick={handleClick}
      >
        <span ref={textRef} className="u407-t">
          {label}
        </span>

        <svg className="u407-fp" viewBox="0 0 64 64" aria-hidden="true">
          <defs>
            <clipPath id={clipId} className="cp">
              <rect className="cr" x="0" y="0" width="64" height="66" />
            </clipPath>
            <linearGradient id={gradId} className="lg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopOpacity="0" />
              <stop offset="1" stopOpacity="0.24" />
            </linearGradient>
          </defs>

          <g className="bs">
            {FINGERPRINT_RIDGES.map((r) => (
              <path
                key={r.i}
                style={{ '--i': r.i } as React.CSSProperties}
                pathLength={1}
                d={r.d}
              />
            ))}
          </g>

          <g className="ac" clipPath={`url(#${clipId})`}>
            {FINGERPRINT_RIDGES.map((r) => (
              <path
                key={r.i}
                style={{ '--i': r.i } as React.CSSProperties}
                pathLength={1}
                d={r.d}
              />
            ))}
          </g>

          <g className="sl">
            <rect x="4" y="-14" width="56" height="14" fill={`url(#${gradId})`} />
            <rect x="4" y="-1" width="56" height="2" rx="1" />
          </g>
        </svg>

        <svg className="u407-ck" viewBox="0 0 30 30" aria-hidden="true">
          <path d="M7.5 15.5l5 5L22.5 10" />
        </svg>
      </button>

      <p className="u407-live" role="status" aria-live="polite">
        {liveMessage}
      </p>
    </div>
  );
};
