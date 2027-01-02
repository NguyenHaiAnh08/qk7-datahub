/* Lucian UX/UI Prompt #362 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#362 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Popover } from 'antd';
import { Calendar, ChevronDown, X } from 'lucide-react';
import './LibraryYearDrumPicker.css';

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const ITEM_HEIGHT = 36;
const MIN_YEAR = 1900;

export interface LibraryYearDrumPickerProps {
  value?: number | null;
  onChange?: (value: number | null) => void;
  disabled?: boolean;
  placeholder?: string;
}

const yearToDigits = (year: number): [number, number, number, number] => {
  const clamped = Math.max(0, Math.min(9999, Math.trunc(year)));
  const str = String(clamped).padStart(4, '0');
  return [Number(str[0]), Number(str[1]), Number(str[2]), Number(str[3])];
};

const digitsToYear = (d: readonly [number, number, number, number]): number =>
  d[0] * 1000 + d[1] * 100 + d[2] * 10 + d[3];

export const LibraryYearDrumPicker: React.FC<LibraryYearDrumPickerProps> = ({
  value,
  onChange,
  disabled = false,
  placeholder = 'Chọn năm',
}) => {
  const maxYear = new Date().getFullYear();
  const [open, setOpen] = useState(false);

  const initialYear = useMemo(() => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return Math.min(maxYear, Math.max(MIN_YEAR, Math.trunc(value)));
    }
    return maxYear;
  }, [value, maxYear]);

  const [digits, setDigits] = useState<[number, number, number, number]>(() => yearToDigits(initialYear));
  const [warnMsg, setWarnMsg] = useState<string | null>(null);

  const colRefs = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const digitsRef = useRef<[number, number, number, number]>(digits);
  const settleTimers = useRef<number[]>([0, 0, 0, 0]);
  const bendRafs = useRef<number[]>([0, 0, 0, 0]);
  const glideRafs = useRef<number[]>([0, 0, 0, 0]);
  const programmaticRef = useRef<boolean[]>([false, false, false, false]);
  const warnTimer = useRef<number>(0);

  digitsRef.current = digits;

  const bendColumn = useCallback((col: HTMLDivElement | null) => {
    if (!col) return;
    const mid = col.scrollTop + 108;
    const items = col.querySelectorAll('li');
    items.forEach((li, k) => {
      const d = (k * ITEM_HEIGHT + 90 + 18 - mid) / ITEM_HEIGHT;
      const angle = Math.max(-80, Math.min(80, d * 22));
      li.style.transform = `rotateX(${(-angle).toFixed(1)}deg) translateZ(${(-Math.abs(d) * 4).toFixed(1)}px)`;
      li.style.opacity = Math.max(0.15, 1 - Math.abs(d) * 0.28).toFixed(2);
    });
  }, []);

  /**
   * Cuộn mượt đúng 1 lần (single-pass cubic-out) và tạm khóa scroll-snap + settle
   * trong lúc chạy để không bao giờ bị trình duyệt kích hoạt cuộn lần 2 hay giật khung.
   */
  const glideColumnToDigit = useCallback((ci: number, targetDigit: number, smooth: boolean) => {
    const col = colRefs.current[ci];
    if (!col) return;

    if (settleTimers.current[ci]) {
      window.clearTimeout(settleTimers.current[ci]);
      settleTimers.current[ci] = 0;
    }
    if (glideRafs.current[ci]) {
      cancelAnimationFrame(glideRafs.current[ci]);
      glideRafs.current[ci] = 0;
    }

    const targetTop = targetDigit * ITEM_HEIGHT;
    const startTop = col.scrollTop;

    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!smooth || reduced || Math.abs(targetTop - startTop) < 0.5) {
      programmaticRef.current[ci] = true;
      col.scrollTop = targetTop;
      bendColumn(col);
      requestAnimationFrame(() => {
        programmaticRef.current[ci] = false;
      });
      return;
    }

    programmaticRef.current[ci] = true;
    col.style.scrollSnapType = 'none';

    const duration = 280;
    const t0 = performance.now();

    const step = (now: number) => {
      const elapsed = now - t0;
      const t = Math.min(1, elapsed / duration);
      // Cubic ease-out mượt mà, không overshoot gây giật
      const eased = 1 - Math.pow(1 - t, 3);
      col.scrollTop = startTop + (targetTop - startTop) * eased;
      bendColumn(col);

      if (t < 1) {
        glideRafs.current[ci] = requestAnimationFrame(step);
      } else {
        glideRafs.current[ci] = 0;
        col.scrollTop = targetTop;
        bendColumn(col);
        col.style.scrollSnapType = '';
        requestAnimationFrame(() => {
          programmaticRef.current[ci] = false;
        });
      }
    };

    glideRafs.current[ci] = requestAnimationFrame(step);
  }, [bendColumn]);

  const scrollColumnsToYear = useCallback((targetYear: number, smooth: boolean) => {
    const next = yearToDigits(targetYear);
    digitsRef.current = next;
    setDigits(next);
    next.forEach((digit, ci) => {
      glideColumnToDigit(ci, digit, smooth);
    });
  }, [glideColumnToDigit]);

  const flashWarn = useCallback((msg: string) => {
    setWarnMsg(msg);
    if (warnTimer.current) window.clearTimeout(warnTimer.current);
    warnTimer.current = window.setTimeout(() => setWarnMsg(null), 2600);
  }, []);

  useEffect(() => () => {
    settleTimers.current.forEach((t) => t && window.clearTimeout(t));
    bendRafs.current.forEach((r) => r && cancelAnimationFrame(r));
    glideRafs.current.forEach((r) => r && cancelAnimationFrame(r));
    if (warnTimer.current) window.clearTimeout(warnTimer.current);
  }, []);

  // Đồng bộ vị trí 4 trục khi mở popover
  useEffect(() => {
    if (!open) return;
    const target = typeof value === 'number' && Number.isFinite(value)
      ? Math.min(maxYear, Math.max(MIN_YEAR, Math.trunc(value)))
      : maxYear;
    const raf = requestAnimationFrame(() => {
      scrollColumnsToYear(target, false);
      if (value === null || value === undefined) {
        onChange?.(target);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [open, maxYear, scrollColumnsToYear]); // eslint-disable-line react-hooks/exhaustive-deps

  const commitColumn = useCallback((ci: number) => {
    if (programmaticRef.current[ci]) return;
    const col = colRefs.current[ci];
    if (!col) return;
    const pickedDigit = Math.max(0, Math.min(9, Math.round(col.scrollTop / ITEM_HEIGHT)));
    const next: [number, number, number, number] = [...digitsRef.current] as [number, number, number, number];
    next[ci] = pickedDigit;
    const candidate = digitsToYear(next);

    if (candidate > maxYear) {
      flashWarn(`Không được chọn sau năm ${maxYear}`);
      scrollColumnsToYear(maxYear, true);
      onChange?.(maxYear);
      return;
    }

    digitsRef.current = next;
    setDigits(next);

    if (candidate < MIN_YEAR) {
      flashWarn(`Năm xuất bản hợp lệ từ ${MIN_YEAR} – ${maxYear}`);
      return;
    }

    setWarnMsg(null);
    onChange?.(candidate);
  }, [maxYear, onChange, flashWarn, scrollColumnsToYear]);

  const handleScroll = (ci: number) => {
    const col = colRefs.current[ci];
    if (!col) return;
    if (programmaticRef.current[ci]) return;

    if (!bendRafs.current[ci]) {
      bendRafs.current[ci] = requestAnimationFrame(() => {
        bendRafs.current[ci] = 0;
        bendColumn(col);
      });
    }
    if (settleTimers.current[ci]) window.clearTimeout(settleTimers.current[ci]);
    settleTimers.current[ci] = window.setTimeout(() => commitColumn(ci), 110);
  };

  const handleKeyDown = (ci: number, e: React.KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const nextDigit = Math.max(0, Math.min(9, digitsRef.current[ci] + d));
    const next: [number, number, number, number] = [...digitsRef.current] as [number, number, number, number];
    next[ci] = nextDigit;
    const candidate = digitsToYear(next);
    if (candidate > maxYear) {
      flashWarn(`Không được chọn sau năm ${maxYear}`);
      scrollColumnsToYear(maxYear, true);
      onChange?.(maxYear);
      return;
    }
    digitsRef.current = next;
    setDigits(next);
    glideColumnToDigit(ci, nextDigit, true);
    if (candidate >= MIN_YEAR) {
      setWarnMsg(null);
      onChange?.(candidate);
    } else {
      flashWarn(`Năm xuất bản hợp lệ từ ${MIN_YEAR} – ${maxYear}`);
    }
  };

  const handleDigitClick = (ci: number, digit: number) => {
    const next: [number, number, number, number] = [...digitsRef.current] as [number, number, number, number];
    next[ci] = digit;
    const candidate = digitsToYear(next);
    if (candidate > maxYear) {
      flashWarn(`Không được chọn sau năm ${maxYear}`);
      scrollColumnsToYear(maxYear, true);
      onChange?.(maxYear);
      return;
    }
    digitsRef.current = next;
    setDigits(next);
    glideColumnToDigit(ci, digit, true);
    if (candidate >= MIN_YEAR) {
      setWarnMsg(null);
      onChange?.(candidate);
    } else {
      flashWarn(`Năm xuất bản hợp lệ từ ${MIN_YEAR} – ${maxYear}`);
    }
  };

  const currentCandidate = digitsToYear(digits);
  const colLabels = ['Hàng nghìn', 'Hàng trăm', 'Hàng chục', 'Hàng đơn vị'];

  const drumContent = (
    <div className="u362">
      <div className="u362-head">
        <div className="min-h-[30px] flex flex-col justify-center">
          <p className="u362-al" aria-live="polite">
            Năm {String(currentCandidate).padStart(4, '0')}
          </p>
          {warnMsg && <p className="u362-sub is-warn">{warnMsg}</p>}
        </div>
        <button
          type="button"
          className="u362-now-btn"
          onClick={() => {
            setWarnMsg(null);
            scrollColumnsToYear(maxYear, true);
            onChange?.(maxYear);
          }}
        >
          Năm nay ({maxYear})
        </button>
      </div>

      <div className="u362-pk">
        <span className="u362-band" aria-hidden="true" />
        {[0, 1, 2, 3].map((ci) => (
          <div
            key={ci}
            ref={(el) => { colRefs.current[ci] = el; }}
            className="u362-col"
            tabIndex={0}
            role="listbox"
            aria-label={colLabels[ci]}
            onScroll={() => handleScroll(ci)}
            onKeyDown={(e) => handleKeyDown(ci, e)}
          >
            <ul>
              {DIGITS.map((digit) => (
                <li
                  key={digit}
                  role="option"
                  aria-selected={digits[ci] === digit}
                  onClick={() => handleDigitClick(ci, digit)}
                >
                  {digit}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="u362-foot">
        <button
          type="button"
          className="u362-clear-btn"
          onClick={() => {
            setWarnMsg(null);
            onChange?.(null);
            setOpen(false);
          }}
        >
          Bỏ chọn năm
        </button>
        <button
          type="button"
          className="u362-done-btn"
          onClick={() => {
            const yr = digitsToYear(digitsRef.current);
            if (yr > maxYear) {
              onChange?.(maxYear);
            } else if (yr < MIN_YEAR) {
              onChange?.(MIN_YEAR);
            } else {
              onChange?.(yr);
            }
            setOpen(false);
          }}
        >
          Xong
        </button>
      </div>
    </div>
  );

  const hasValue = typeof value === 'number' && Number.isFinite(value);

  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(next) => !disabled && setOpen(next)}
      trigger="click"
      placement="topLeft"
      arrow={false}
      rootClassName="qk7-u362-popover"
      content={drumContent}
    >
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-disabled={disabled}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className={`h-[40px] w-full px-3 rounded-xl border flex items-center justify-between gap-2 transition-colors select-none ${
          disabled
            ? 'bg-slate-100 dark:bg-white/[0.04] border-slate-200 dark:border-white/[0.08] text-slate-400 cursor-not-allowed'
            : open
              ? 'bg-white dark:bg-slate-900 border-emerald-600 ring-2 ring-emerald-600/20 cursor-pointer'
              : 'bg-white dark:bg-[#141414] border-[#d9d9d9] dark:border-[#424242] hover:border-emerald-600 cursor-pointer'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Calendar className="w-4 h-4 shrink-0 text-slate-400 dark:text-slate-500" />
          {hasValue ? (
            <span className="text-[13.5px] font-semibold tabular-nums text-slate-900 dark:text-white truncate">
              {value}
            </span>
          ) : (
            <span className="text-[13.5px] text-slate-400 dark:text-slate-500 truncate">
              {placeholder}
            </span>
          )}
        </span>

        <span className="flex items-center gap-1 shrink-0">
          {hasValue && !disabled && (
            <button
              type="button"
              aria-label="Xóa năm xuất bản"
              onClick={(e) => {
                e.stopPropagation();
                onChange?.(null);
              }}
              className="w-5 h-5 rounded-full flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </div>
    </Popover>
  );
};

export default LibraryYearDrumPicker;
