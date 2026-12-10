/* Lucian UX/UI Prompt #292 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#292 */
import React, { useCallback, useLayoutEffect, useRef } from 'react';
import './FilterReflowGallery.css';

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Con số đếm cuộn dọc từng chữ số (odometer roll) đi kèm thanh chip lọc Lucian #292.
 */
export const FilterReflowCount: React.FC<{
  count: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}> = ({ count, prefix = 'Hiển thị', suffix = '', className = '' }) => {
  const formatted = Math.max(0, Math.trunc(count)).toLocaleString('vi-VN');
  const chars = formatted.split('');

  return (
    <p className={`u292-n ${className}`} aria-live="polite" aria-label={`${prefix} ${formatted}${suffix ? ` ${suffix}` : ''}`}>
      {prefix && <span>{prefix}</span>}
      <span className="u292-roll" aria-hidden="true">
        {chars.map((ch, idx) =>
          /\d/.test(ch) ? (
            <span key={`d-${idx}`} className="u292-dg">
              <span style={{ transform: `translateY(${-Number(ch) * 1.25}em)` }}>
                0<br />1<br />2<br />3<br />4<br />5<br />6<br />7<br />8<br />9
              </span>
            </span>
          ) : (
            <span key={`s-${idx}`}>{ch}</span>
          ),
        )}
      </span>
      {suffix && <span>{suffix}</span>}
    </p>
  );
};

export interface FilterReflowChipItem<T extends string = string> {
  value: T;
  label: string;
  count?: number;
  dotClass?: string;
  tone?: 'emerald' | 'rose' | 'amber';
}

export interface FilterReflowChipsProps<T extends string = string> {
  items: FilterReflowChipItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  showingCount?: number;
  countPrefix?: string;
  countSuffix?: string;
  labelPrefix?: string;
  touch?: boolean;
  className?: string;
}

/**
 * Dải chip lọc chuẩn Lucian #292 kèm số đếm cuộn tự động bên cạnh.
 */
export function FilterReflowChips<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  showingCount,
  countPrefix = 'Hiển thị',
  countSuffix = '',
  labelPrefix,
  touch = false,
  className = '',
}: FilterReflowChipsProps<T>) {
  return (
    <div className={`u292 u292-bar ${className}`}>
      <div className="u292-fs" role="group" aria-label={ariaLabel}>
        {labelPrefix && (
          <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 mr-0.5 shrink-0">
            {labelPrefix}
          </span>
        )}
        {items.map((chip) => {
          const active = value === chip.value;
          return (
            <button
              key={chip.value || '__all__'}
              type="button"
              className={`u292-f${touch ? ' is-touch' : ''}`}
              aria-pressed={active}
              data-tone={chip.tone}
              onClick={() => {
                if (value !== chip.value) onChange(chip.value);
              }}
            >
              {chip.dotClass && <span className={`u292-dot ${chip.dotClass}`} aria-hidden="true" />}
              <span>{chip.label}</span>
              {typeof chip.count === 'number' && (
                <span className="u292-badge">{chip.count}</span>
              )}
            </button>
          );
        })}
      </div>

      {typeof showingCount === 'number' && (
        <FilterReflowCount
          count={showingCount}
          prefix={countPrefix}
          suffix={countSuffix}
        />
      )}
    </div>
  );
}

interface SnapshotEntry {
  left: number;
  top: number;
  width: number;
  height: number;
  relLeft: number;
  relTop: number;
  clone: HTMLElement | null;
}

/**
 * Hook FLIP + Ghost Exit chuẩn Lucian UX/UI Prompt #292 cho mọi lưới thẻ lọc & sắp xếp lại:
 * - Các thẻ không còn khớp bộ lọc thu nhỏ (scale 0.2) và mờ dần (350ms) tại đúng vị trí cũ
 * - Các thẻ còn lại trượt mượt theo thứ tự lấp đầy khoảng trống (600ms, stagger 35ms, cubic-bezier(.3, 1.25, .4, 1))
 * - Các thẻ quay trở lại bung lên (scale 0 → 1) tại vị trí mới theo đúng nhịp stagger
 *
 * Gắn ref vào container lưới và đặt `data-u292-id={itemId}` trên từng thẻ con trực tiếp.
 */
export function useFilterReflow<T extends HTMLElement = HTMLDivElement>(
  itemIdsKey: string,
  filterSignature: string,
  options?: { enabled?: boolean; externalRef?: React.RefObject<T | null>; page?: number },
) {
  const internalRef = useRef<T | null>(null);
  const containerRef = options?.externalRef ?? internalRef;
  const enabled = options?.enabled ?? true;
  const page = options?.page;
  const prevSnapshotsRef = useRef<Map<string, SnapshotEntry>>(new Map());
  const prevFilterRef = useRef<string>(filterSignature);
  const prevItemIdsRef = useRef<string>(itemIdsKey);
  const prevPageRef = useRef<number | undefined>(page);
  const wasEnabledRef = useRef<boolean>(enabled);
  const activeGhostsRef = useRef<HTMLElement[]>([]);

  const clearGhosts = useCallback(() => {
    activeGhostsRef.current.forEach((g) => g.remove());
    activeGhostsRef.current = [];
  }, []);

  const captureSnapshot = useCallback((withClones: boolean) => {
    const container = containerRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    const map = new Map<string, SnapshotEntry>();
    const nodes = container.querySelectorAll<HTMLElement>(':scope > [data-u292-id]');
    nodes.forEach((el) => {
      const id = el.dataset.u292Id;
      if (!id) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      let clone: HTMLElement | null = null;
      if (withClones) {
        clone = el.cloneNode(true) as HTMLElement;
        clone.removeAttribute('id');
        clone.removeAttribute('data-u292-id');
        clone.setAttribute('aria-hidden', 'true');
        clone.classList.add('u292-ghost');
      }
      map.set(id, {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
        relLeft: r.left - cRect.left,
        relTop: r.top - cRect.top,
        clone,
      });
    });
    prevSnapshotsRef.current = map;
  }, [containerRef]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const filterChanged = prevFilterRef.current !== filterSignature;
    const idsChanged = prevItemIdsRef.current !== itemIdsKey;
    const pageChanged = prevPageRef.current !== page;
    const justEnabled = !wasEnabledRef.current && enabled;

    prevFilterRef.current = filterSignature;
    prevItemIdsRef.current = itemIdsKey;
    prevPageRef.current = page;
    wasEnabledRef.current = enabled;

    if (!enabled || justEnabled || pageChanged || prefersReducedMotion() || (!filterChanged && !idsChanged)) {
      clearGhosts();
      captureSnapshot(true);
      return;
    }

    const prevMap = prevSnapshotsRef.current;
    if (prevMap.size === 0) {
      captureSnapshot(true);
      return;
    }

    clearGhosts();
    container.classList.add('u292-ghost-host');

    const nodes = Array.from(container.querySelectorAll<HTMLElement>(':scope > [data-u292-id]'));
    const currentIds = new Set<string>();

    // 1. Animate surviving tiles (slide to new slot) & returning tiles (pop up scale 0 -> 1)
    let visibleIdx = 0;
    nodes.forEach((el) => {
      const id = el.dataset.u292Id;
      if (!id) return;
      currentIds.add(id);
      const nextRect = el.getBoundingClientRect();
      const prev = prevMap.get(id);
      const delay = Math.min(visibleIdx, 14) * 35;
      visibleIdx += 1;

      if (prev) {
        const dx = prev.left - nextRect.left;
        const dy = prev.top - nextRect.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          el.animate(
            [
              { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)` },
              { transform: 'none' },
            ],
            {
              duration: 600,
              delay,
              easing: 'cubic-bezier(0.3, 1.25, 0.4, 1)',
              fill: 'backwards',
            },
          );
        }
      } else {
        el.animate(
          [
            { opacity: 0, transform: 'scale(0.18)' },
            { opacity: 1, transform: 'none' },
          ],
          {
            duration: 540,
            delay,
            easing: 'cubic-bezier(0.3, 1.25, 0.4, 1)',
            fill: 'backwards',
          },
        );
      }
    });

    // 2. Spawn shrinking ghosts for tiles that exited (non-matching tiles shrink away)
    let exitedCount = 0;
    prevMap.forEach((snap, id) => {
      if (currentIds.has(id) || !snap.clone || exitedCount >= 18) return;
      exitedCount += 1;
      const ghost = snap.clone;
      ghost.style.left = `${snap.relLeft.toFixed(1)}px`;
      ghost.style.top = `${snap.relTop.toFixed(1)}px`;
      ghost.style.width = `${snap.width.toFixed(1)}px`;
      ghost.style.height = `${snap.height.toFixed(1)}px`;
      container.appendChild(ghost);
      activeGhostsRef.current.push(ghost);

      const anim = ghost.animate(
        [
          { opacity: 1, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(0.2)' },
        ],
        {
          duration: 350,
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          fill: 'forwards',
        },
      );
      anim.onfinish = () => {
        ghost.remove();
        activeGhostsRef.current = activeGhostsRef.current.filter((g) => g !== ghost);
      };
    });

    // Snapshot new layout right away (without ghosts) for the next filter change
    const nextSnap = new Map<string, SnapshotEntry>();
    const cRect = container.getBoundingClientRect();
    nodes.forEach((el) => {
      const id = el.dataset.u292Id;
      if (!id) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const clone = el.cloneNode(true) as HTMLElement;
      clone.removeAttribute('id');
      clone.removeAttribute('data-u292-id');
      clone.setAttribute('aria-hidden', 'true');
      clone.classList.add('u292-ghost');
      nextSnap.set(id, {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
        relLeft: r.left - cRect.left,
        relTop: r.top - cRect.top,
        clone,
      });
    });
    prevSnapshotsRef.current = nextSnap;
  }, [itemIdsKey, filterSignature, enabled, page, containerRef, captureSnapshot, clearGhosts]);

  return { containerRef, captureSnapshot };
}
