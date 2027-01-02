/* Lucian UX/UI Prompt #292 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#292 */
import React, { useCallback, useLayoutEffect, useRef } from 'react';
import './FilterReflowGallery.css';

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const cancelElementAnimations = (el: HTMLElement) => {
  if (typeof el.getAnimations === 'function') {
    el.getAnimations().forEach((a) => a.cancel());
  }
};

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
  tone?: 'emerald' | 'sky' | 'rose' | 'amber';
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

export interface UseFilterReflowOptions<T extends HTMLElement = HTMLDivElement> {
  enabled?: boolean;
  /** Khi đang tải dữ liệu lọc từ máy chủ (vd LibraryPage / PortalPage): giữ nguyên snapshot cũ cho tới khi dữ liệu mới về */
  fetching?: boolean;
  externalRef?: React.RefObject<T | null>;
  page?: number;
}

/**
 * Hook FLIP + Ghost Exit chuẩn Lucian UX/UI Prompt #292 cho mọi lưới thẻ lọc & sắp xếp lại:
 * - Các thẻ không còn khớp bộ lọc thu nhỏ (scale 0.2) và mờ dần (350ms) tại đúng vị trí cũ
 * - Các thẻ còn lại trượt mượt theo thứ tự lấp đầy khoảng trống (600ms, stagger 35ms, cubic-bezier(.3, 1.25, .4, 1))
 * - Các thẻ quay trở lại bung lên (scale 0.18 → 1) tại vị trí mới theo đúng nhịp stagger
 * - Chiều cao vùng lưới co giãn mượt để các thẻ ở hàng dưới không bao giờ bị cắt cụt khi thu gọn số hàng
 */
export function useFilterReflow<T extends HTMLElement = HTMLDivElement>(
  itemIdsKey: string,
  filterSignature: string,
  options?: UseFilterReflowOptions<T>,
) {
  const internalRef = useRef<T | null>(null);
  const containerRef = options?.externalRef ?? internalRef;
  const enabled = options?.enabled ?? true;
  const fetching = options?.fetching ?? false;
  const page = options?.page;

  const prevSnapshotsRef = useRef<Map<string, SnapshotEntry>>(new Map());
  const hasHydratedRef = useRef<boolean>(false);
  const prevFilterRef = useRef<string>(filterSignature);
  const prevItemIdsRef = useRef<string>(itemIdsKey);
  const prevPageRef = useRef<number | undefined>(page);
  const prevContainerElRef = useRef<T | null>(null);
  const activeGhostsRef = useRef<HTMLElement[]>([]);
  const reflowTimerRef = useRef<number>(0);

  const clearGhosts = useCallback(() => {
    activeGhostsRef.current.forEach((g) => g.remove());
    activeGhostsRef.current = [];
  }, []);

  const buildSnapshotFromNodes = useCallback((container: T, nodes: HTMLElement[], withClones: boolean) => {
    const cRect = container.getBoundingClientRect();
    const map = new Map<string, SnapshotEntry>();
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
        clone.removeAttribute('data-u308-ph');
        clone.removeAttribute('data-u308-card');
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
  }, []);

  const captureSnapshot = useCallback((withClones: boolean) => {
    const container = containerRef.current;
    if (!container) return;
    const nodes = Array.from(container.querySelectorAll<HTMLElement>(':scope > [data-u292-id]'));
    buildSnapshotFromNodes(container, nodes, withClones);
  }, [containerRef, buildSnapshotFromNodes]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      prevContainerElRef.current = null;
      return;
    }

    // Đang chờ API lọc dữ liệu mới về: giữ nguyên snapshot hiện tại trên màn hình để so sánh khi dữ liệu mới commit
    if (fetching) {
      if (prevSnapshotsRef.current.size === 0) {
        captureSnapshot(true);
      }
      return;
    }

    const containerRemounted = prevContainerElRef.current !== container;
    const filterChanged = prevFilterRef.current !== filterSignature;
    const idsChanged = prevItemIdsRef.current !== itemIdsKey;
    const pageChanged = prevPageRef.current !== page;
    // Chỉ coi là chuyển trang thuần túy (#043) khi số trang đổi mà bộ lọc KHÔNG đổi; nếu đổi bộ lọc (kể cả tự lùi từ trang 2 về trang 1) vẫn chạy #292
    const purePageNavigation = pageChanged && !filterChanged;

    prevContainerElRef.current = container;
    prevFilterRef.current = filterSignature;
    prevItemIdsRef.current = itemIdsKey;
    prevPageRef.current = page;

    // Lần đầu tiên nạp dữ liệu xong (hydration ban đầu): chỉ chụp snapshot, không chạy hoạt ảnh giả.
    // Khi người dùng lọc về 0 mục (Empty State) rồi chuyển ngược lại sang N mục, hasHydratedRef đã là true
    // nên hiệu ứng bung mượt 0 -> N vẫn chạy đầy đủ 60fps mà không bị chặn nhầm bởi prevMap.size === 0.
    if (!enabled) {
      clearGhosts();
      return;
    }

    if (!hasHydratedRef.current) {
      hasHydratedRef.current = true;
      clearGhosts();
      captureSnapshot(true);
      return;
    }

    if (containerRemounted || purePageNavigation || prefersReducedMotion() || (!filterChanged && !idsChanged)) {
      clearGhosts();
      captureSnapshot(true);
      return;
    }

    const prevMap = prevSnapshotsRef.current;
    const wasEmpty = prevMap.size === 0;

    clearGhosts();
    if (reflowTimerRef.current) window.clearTimeout(reflowTimerRef.current);

    container.classList.add('u292-ghost-host', 'u292-reflowing');

    const nodes = Array.from(container.querySelectorAll<HTMLElement>(':scope > [data-u292-id]'));

    // QUAN TRỌNG: Ghi nhận tọa độ nghỉ (resting layout) TRƯỚC khi khởi chạy el.animate() (vì fill: 'backwards' sẽ dịch transform ngay)
    const cRect = container.getBoundingClientRect();
    const restingRects = new Map<string, DOMRect>();
    const nextSnap = new Map<string, SnapshotEntry>();
    nodes.forEach((el) => {
      cancelElementAnimations(el);
      const id = el.dataset.u292Id;
      if (!id) return;
      const r = el.getBoundingClientRect();
      restingRects.set(id, r);
      if (r.width > 0 || r.height > 0) {
        const clone = el.cloneNode(true) as HTMLElement;
        clone.removeAttribute('id');
        clone.removeAttribute('data-u292-id');
        clone.removeAttribute('data-u308-ph');
        clone.removeAttribute('data-u308-card');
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
      }
    });

    const currentIds = new Set<string>(restingRects.keys());

    // 1. Animate surviving tiles (slide to new slot) & returning/new tiles (GPU spring bloom, tối ưu riêng cho chiều 0 -> N)
    let visibleIdx = 0;
    nodes.forEach((el) => {
      const id = el.dataset.u292Id;
      if (!id) return;
      const nextRect = restingRects.get(id);
      if (!nextRect) return;
      const prev = prevMap.get(id);
      const idx = visibleIdx;
      visibleIdx += 1;

      if (wasEmpty) {
        // Chuyển từ trạng thái rỗng (0 mục) -> có tài liệu (N mục): bung mượt đồng bộ bằng GPU transform + opacity (không ép layout)
        if (idx >= 18) return;
        const enterDelay = Math.min(idx, 11) * 18;
        el.animate(
          [
            { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.94)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          {
            duration: 380,
            delay: enterDelay,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'backwards',
          },
        );
        return;
      }

      const delay = Math.min(idx, 13) * 28;

      if (prev) {
        // Tính độ dịch chuyển tương đối so với khung lưới (container-relative) để không bao giờ bị nhảy dọc
        // khi thanh "Đang lọc theo" phía trên xuất hiện/ẩn đi hoặc khi người dùng cuộn trang lúc chờ API
        const nextRelLeft = nextRect.left - cRect.left;
        const nextRelTop = nextRect.top - cRect.top;
        const dx = prev.relLeft - nextRelLeft;
        const dy = prev.relTop - nextRelTop;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          el.animate(
            [
              { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` },
              { transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: 500,
              delay,
              easing: 'cubic-bezier(0.3, 1.25, 0.4, 1)',
              fill: 'backwards',
            },
          );
        } else if (filterChanged) {
          // Thẻ giữ nguyên ô đầu hàng vẫn phản hồi lò xo tinh tế theo nhịp stagger để đồng bộ thị giác với các thẻ xung quanh
          el.animate(
            [
              { transform: 'scale(0.95)', opacity: 0.86 },
              { transform: 'scale(1)', opacity: 1 },
            ],
            {
              duration: 380,
              delay,
              easing: 'cubic-bezier(0.3, 1.25, 0.4, 1)',
              fill: 'backwards',
            },
          );
        }
      } else {
        if (idx >= 18) return;
        el.animate(
          [
            { opacity: 0, transform: 'scale(0.62)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
          {
            duration: 440,
            delay,
            easing: 'cubic-bezier(0.3, 1.25, 0.4, 1)',
            fill: 'backwards',
          },
        );
      }
    });

    // 2. Spawn shrinking ghosts for tiles that exited (khi về 0 mục chỉ giữ hàng đầu gọn trong vùng Empty State để không tràn đáy khung)
    const isNowEmpty = nodes.length === 0;
    const maxGhosts = isNowEmpty ? 5 : 16;
    let exitedCount = 0;
    prevMap.forEach((snap, id) => {
      if (currentIds.has(id) || !snap.clone || exitedCount >= maxGhosts) return;
      if (isNowEmpty && snap.relTop > 180) return;
      exitedCount += 1;
      const ghost = snap.clone;
      ghost.style.left = `${snap.relLeft.toFixed(1)}px`;
      ghost.style.top = `${snap.relTop.toFixed(1)}px`;
      ghost.style.width = `${snap.width.toFixed(1)}px`;
      ghost.style.height = `${snap.height.toFixed(1)}px`;
      container.appendChild(ghost);
      activeGhostsRef.current.push(ghost);

      const anim = ghost.animate(
        isNowEmpty
          ? [
              { opacity: 0.72, transform: 'scale(0.96)' },
              { opacity: 0, transform: 'scale(0.78)' },
            ]
          : [
              { opacity: 1, transform: 'scale(1)' },
              { opacity: 0, transform: 'scale(0.24)' },
            ],
        {
          duration: isNowEmpty ? 210 : 300,
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          fill: 'forwards',
        },
      );
      anim.onfinish = () => {
        ghost.remove();
        activeGhostsRef.current = activeGhostsRef.current.filter((g) => g !== ghost);
      };
    });

    prevSnapshotsRef.current = nextSnap;

    const settleMs = wasEmpty
      ? 380 + Math.min(visibleIdx, 12) * 18 + 60
      : 500 + Math.min(visibleIdx, 14) * 28 + 80;
    reflowTimerRef.current = window.setTimeout(() => {
      container.classList.remove('u292-reflowing');
    }, settleMs);
  }, [itemIdsKey, filterSignature, enabled, fetching, page, containerRef, captureSnapshot, clearGhosts]);

  return { containerRef, captureSnapshot };
}
