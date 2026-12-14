import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { RollingNumber } from './RollingNumber';

export type EditorialTone = 'emerald' | 'amber' | 'sky' | 'teal' | 'rose' | 'slate';

export interface EditorialToneStyles {
  accentBar: string;
  ambientGlow: string;
  iconBg: string;
  barFill: string;
  accentText: string;
  activeRing: string;
}

/** Bộ token sắc thái chuẩn Quân đội QK7 (Light/Dark, không dùng tím AI) */
export const EDITORIAL_TONES: Record<EditorialTone, EditorialToneStyles> = {
  emerald: {
    accentBar: 'bg-gradient-to-r from-emerald-800 via-emerald-600 to-teal-500 dark:from-emerald-500 dark:via-emerald-400 dark:to-teal-400',
    ambientGlow: 'bg-emerald-500/20',
    iconBg: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-600/15 dark:ring-emerald-400/25',
    barFill: 'bg-gradient-to-r from-emerald-700 to-teal-500 dark:from-emerald-500 dark:to-teal-400',
    accentText: 'text-emerald-700 dark:text-emerald-400',
    activeRing: 'ring-2 ring-emerald-600/50 border-emerald-500/70 dark:border-emerald-400/70',
  },
  amber: {
    accentBar: 'bg-gradient-to-r from-amber-600 via-amber-500 to-yellow-400 dark:from-amber-500 dark:via-amber-400 dark:to-yellow-300',
    ambientGlow: 'bg-amber-500/20',
    iconBg: 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-600/20 dark:ring-amber-400/25',
    barFill: 'bg-gradient-to-r from-amber-600 to-amber-400 dark:from-amber-500 dark:to-amber-300',
    accentText: 'text-amber-700 dark:text-amber-400',
    activeRing: 'ring-2 ring-amber-500/50 border-amber-500/70 dark:border-amber-400/70',
  },
  sky: {
    accentBar: 'bg-gradient-to-r from-sky-700 via-sky-500 to-cyan-400 dark:from-sky-500 dark:via-sky-400 dark:to-cyan-300',
    ambientGlow: 'bg-sky-500/20',
    iconBg: 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-sky-600/20 dark:ring-sky-400/25',
    barFill: 'bg-gradient-to-r from-sky-600 to-cyan-400 dark:from-sky-500 dark:to-cyan-300',
    accentText: 'text-sky-700 dark:text-sky-400',
    activeRing: 'ring-2 ring-sky-500/50 border-sky-500/70 dark:border-sky-400/70',
  },
  teal: {
    accentBar: 'bg-gradient-to-r from-teal-700 via-teal-500 to-emerald-400 dark:from-teal-500 dark:via-teal-400 dark:to-emerald-300',
    ambientGlow: 'bg-teal-500/20',
    iconBg: 'bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 ring-teal-600/20 dark:ring-teal-400/25',
    barFill: 'bg-gradient-to-r from-teal-600 to-emerald-500 dark:from-teal-400 dark:to-emerald-400',
    accentText: 'text-teal-700 dark:text-teal-400',
    activeRing: 'ring-2 ring-teal-500/50 border-teal-500/70 dark:border-teal-400/70',
  },
  rose: {
    accentBar: 'bg-gradient-to-r from-rose-700 via-rose-500 to-orange-400 dark:from-rose-500 dark:via-rose-400 dark:to-orange-400',
    ambientGlow: 'bg-rose-500/20',
    iconBg: 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-rose-600/20 dark:ring-rose-400/25',
    barFill: 'bg-gradient-to-r from-rose-700 to-rose-500 dark:from-rose-500 dark:to-rose-400',
    accentText: 'text-rose-700 dark:text-rose-400',
    activeRing: 'ring-2 ring-rose-500/50 border-rose-500/70 dark:border-rose-400/70',
  },
  slate: {
    accentBar: 'bg-gradient-to-r from-slate-600 via-slate-500 to-slate-400 dark:from-slate-500 dark:via-slate-400 dark:to-slate-300',
    ambientGlow: 'bg-slate-400/20',
    iconBg: 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 ring-slate-300/60 dark:ring-white/[0.12]',
    barFill: 'bg-gradient-to-r from-slate-600 to-slate-400 dark:from-slate-500 dark:to-slate-400',
    accentText: 'text-slate-600 dark:text-slate-300',
    activeRing: 'ring-2 ring-slate-500/40 border-slate-400 dark:border-slate-500',
  },
};

export interface EditorialChartColor {
  svgStroke: string;
  bar: string;
  dot: string;
  text: string;
}

/** Bảng màu biên tập Quân đội QK7 cho biểu đồ tròn & thanh phân bổ (không tím AI) */
export const QK7_CHART_PALETTE: ReadonlyArray<EditorialChartColor> = [
  { svgStroke: 'stroke-emerald-700 dark:stroke-emerald-500', bar: 'bg-emerald-700 dark:bg-emerald-500', dot: 'bg-emerald-700 dark:bg-emerald-400', text: 'text-emerald-800 dark:text-emerald-300' },
  { svgStroke: 'stroke-amber-600 dark:stroke-amber-400', bar: 'bg-amber-600 dark:bg-amber-400', dot: 'bg-amber-600 dark:bg-amber-400', text: 'text-amber-800 dark:text-amber-300' },
  { svgStroke: 'stroke-sky-600 dark:stroke-sky-400', bar: 'bg-sky-600 dark:bg-sky-400', dot: 'bg-sky-600 dark:bg-sky-400', text: 'text-sky-800 dark:text-sky-300' },
  { svgStroke: 'stroke-teal-700 dark:stroke-teal-400', bar: 'bg-teal-700 dark:bg-teal-400', dot: 'bg-teal-700 dark:bg-teal-400', text: 'text-teal-800 dark:text-teal-300' },
  { svgStroke: 'stroke-rose-700 dark:stroke-rose-400', bar: 'bg-rose-700 dark:bg-rose-400', dot: 'bg-rose-700 dark:bg-rose-400', text: 'text-rose-800 dark:text-rose-300' },
  { svgStroke: 'stroke-orange-600 dark:stroke-orange-400', bar: 'bg-orange-600 dark:bg-orange-400', dot: 'bg-orange-600 dark:bg-orange-400', text: 'text-orange-800 dark:text-orange-300' },
  { svgStroke: 'stroke-green-700 dark:stroke-green-400', bar: 'bg-green-700 dark:bg-green-400', dot: 'bg-green-700 dark:bg-green-400', text: 'text-green-800 dark:text-green-300' },
  { svgStroke: 'stroke-slate-600 dark:stroke-slate-400', bar: 'bg-slate-600 dark:bg-slate-400', dot: 'bg-slate-600 dark:bg-slate-400', text: 'text-slate-700 dark:text-slate-300' },
];

/** Bảng màu chuẩn 5 cấp độ mật Quân đội QK7 theo DESIGN.md §2.2 (Cấp 1 Slate, Cấp 2 Sky, Cấp 3 Amber, Cấp 4 Orange, Cấp 5 Đỏ Quân Kỳ #b91c1c) */
export const SECURITY_LEVEL_COLORS: Record<number, EditorialChartColor> = {
  1: { svgStroke: 'stroke-slate-500 dark:stroke-slate-400', bar: 'bg-slate-500 dark:bg-slate-400', dot: 'bg-slate-500 dark:bg-slate-400', text: 'text-slate-700 dark:text-slate-300' },
  2: { svgStroke: 'stroke-sky-600 dark:stroke-sky-400', bar: 'bg-sky-600 dark:bg-sky-400', dot: 'bg-sky-600 dark:bg-sky-400', text: 'text-sky-700 dark:text-sky-400' },
  3: { svgStroke: 'stroke-amber-500 dark:stroke-amber-400', bar: 'bg-amber-500 dark:bg-amber-400', dot: 'bg-amber-500 dark:bg-amber-400', text: 'text-amber-700 dark:text-amber-400' },
  4: { svgStroke: 'stroke-orange-600 dark:stroke-orange-400', bar: 'bg-orange-600 dark:bg-orange-400', dot: 'bg-orange-600 dark:bg-orange-400', text: 'text-orange-700 dark:text-orange-400' },
  5: { svgStroke: 'stroke-[#b91c1c] dark:stroke-red-500', bar: 'bg-[#b91c1c] dark:bg-red-500', dot: 'bg-[#b91c1c] dark:bg-red-400', text: 'text-[#b91c1c] dark:text-red-400' },
};

/** Bảng màu 5 cấp độ mật dành riêng cho phân hệ Văn bản số (Cấp 1 Công khai mang màu Xanh lá Emerald, Cấp 2 Nội bộ mang màu Xanh lam Sky) */
export const DOCUMENT_SECURITY_LEVEL_COLORS: Record<number, EditorialChartColor> = {
  ...SECURITY_LEVEL_COLORS,
  1: { svgStroke: 'stroke-emerald-600 dark:stroke-emerald-400', bar: 'bg-emerald-600 dark:bg-emerald-500', dot: 'bg-emerald-600 dark:bg-emerald-400', text: 'text-emerald-700 dark:text-emerald-400' },
};

export interface EditorialKpiGauge {
  label: string;
  rightLabel: string;
  percent: number;
  tone?: EditorialTone;
}

export interface EditorialKpiCardProps {
  tone: EditorialTone;
  label: string;
  icon: React.ReactNode;
  badge?: React.ReactNode;
  gauge?: EditorialKpiGauge;
  extra?: React.ReactNode;
  footerLeft?: React.ReactNode;
  footerRight?: React.ReactNode;
  onClick?: () => void;
  active?: boolean;
  hint?: string;
  loading?: boolean;
  children: React.ReactNode;
}

/**
 * Thẻ KPI chuẩn biên tập Quân đội QK7:
 * - Dải nhấn đỉnh 3px + vầng sáng góc dịu nhẹ
 * - Chỉ số tabular-nums nổi bật (Be Vietnam Pro)
 * - Thanh tiến độ có nhãn chú thích tường minh (không có thanh trơn mù nghĩa)
 * - 100% HTML5 hợp lệ (dùng span bên trong button khi có onClick)
 */
export const EditorialKpiCard: React.FC<EditorialKpiCardProps> = ({
  tone,
  label,
  icon,
  badge,
  gauge,
  extra,
  footerLeft,
  footerRight,
  onClick,
  active = false,
  hint,
  loading = false,
  children,
}) => {
  const t = EDITORIAL_TONES[tone];
  const gaugeTone = gauge?.tone ? EDITORIAL_TONES[gauge.tone] : t;
  const clampedPct = gauge ? Math.min(100, Math.max(0, Math.round(gauge.percent))) : 0;
  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-pressed={onClick && active ? true : undefined}
      title={hint}
      className={`group relative overflow-hidden text-left bg-white dark:bg-[#111827] rounded-2xl border shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between p-4 sm:p-[18px] min-w-0 motion-safe:transition-all motion-safe:duration-200 ${
        active
          ? t.activeRing
          : 'border-slate-200/90 dark:border-white/[0.08]'
      } ${
        onClick
          ? 'cursor-pointer hover:border-slate-300 dark:hover:border-white/[0.16] hover:shadow-[0_8px_22px_-12px_rgba(15,23,42,0.18)] dark:hover:shadow-[0_12px_28px_-14px_rgba(0,0,0,0.65)] motion-safe:hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950'
          : ''
      }`}
    >
      <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 h-[3px] ${t.accentBar}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute -top-10 -right-10 w-28 h-28 rounded-full blur-2xl opacity-60 dark:opacity-35 ${t.ambientGlow}`} />

      <span className="relative z-10 block w-full">
        <span className="flex items-start justify-between gap-2.5 w-full">
          <span className="min-w-0 flex-1 block">
            <span className="block text-[12px] font-semibold tracking-tight text-slate-600 dark:text-slate-300 line-clamp-2 leading-snug">
              {label}
            </span>
          </span>
          <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ring-1 ${t.iconBg}`}>
            {icon}
          </span>
        </span>

        <span className="mt-2.5 flex items-baseline justify-between gap-2 flex-wrap w-full">
          {loading ? (
            <span className="block h-7 w-24 rounded-lg bg-slate-200 dark:bg-slate-800 motion-safe:animate-pulse" />
          ) : (
            <span className="flex items-baseline gap-1.5 text-[26px] sm:text-[28px] font-extrabold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white">
              {children}
            </span>
          )}
          {!loading && badge}
        </span>

        {gauge && !loading && (
          <span className="block mt-3 space-y-1.5 w-full">
            <span className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
              <span className="font-medium text-slate-500 dark:text-slate-400 truncate">{gauge.label}</span>
              <span className={`font-bold shrink-0 ${gaugeTone.accentText}`}>{gauge.rightLabel}</span>
            </span>
            <span
              className="block w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
              role="progressbar"
              aria-valuenow={clampedPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={gauge.label}
            >
              <span
                className={`block h-full rounded-full ${gaugeTone.barFill} motion-safe:transition-[width] motion-safe:duration-500`}
                style={{ width: `${clampedPct}%` }}
              />
            </span>
          </span>
        )}

        {extra && !loading && <span className="block mt-2.5 w-full">{extra}</span>}
      </span>

      {(footerLeft || footerRight) && (
        <span className="relative z-10 w-full mt-3.5 pt-2.5 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
          <span className="min-w-0 font-medium leading-snug line-clamp-2">{footerLeft}</span>
          {footerRight && <span className="shrink-0">{footerRight}</span>}
        </span>
      )}
    </Tag>
  );
};

export interface DonutSliceInput {
  id: string;
  label: string;
  count: number;
  color?: EditorialChartColor;
  sublabel?: string;
}

export interface EditorialDonutChartProps {
  items: DonutSliceInput[];
  total?: number;
  unitLabel: string;
  subSummary?: string;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  size?: 'sm' | 'md';
  refreshKey?: number | string;
  emptyMessage?: string;
  maxListHeightClass?: string;
}

const DONUT_R = 90;
const DONUT_C = 2 * Math.PI * DONUT_R;

/**
 * Biểu đồ Donut SVG 100% offline kèm danh sách thanh tỷ trọng đồng bộ màu sắc.
 * - Kích thước vòng rộng thoáng để chữ trung tâm không bao giờ bị đè hoặc cắt góc.
 * - Hỗ trợ tương tác rê chuột/bấm chọn cập nhật chỉ số ở tâm biểu đồ.
 * - Hai kích cỡ: 'md' (bố cục 2 cột rộng) và 'sm' (khối 3 cột trên trang Giám sát).
 */
export const EditorialDonutChart: React.FC<EditorialDonutChartProps> = ({
  items,
  total: explicitTotal,
  unitLabel,
  subSummary,
  selectedId = null,
  onSelect,
  size = 'md',
  refreshKey,
  emptyMessage = 'Chưa có dữ liệu phân bổ.',
  maxListHeightClass = 'max-h-[280px]',
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setDrawn(true);
      return;
    }
    setDrawn(false);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setDrawn(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [refreshKey, items.length]);

  const computedTotal = useMemo(
    () => (explicitTotal !== undefined ? explicitTotal : items.reduce((s, it) => s + it.count, 0)),
    [explicitTotal, items]
  );

  const enriched = useMemo(() => {
    const maxCount = Math.max(1, ...items.map((it) => it.count));
    return items.map((it, idx) => ({
      ...it,
      color: it.color || QK7_CHART_PALETTE[idx % QK7_CHART_PALETTE.length],
      pct: computedTotal > 0 ? Math.round((it.count / computedTotal) * 100) : 0,
      barPct: it.count > 0 ? Math.max(5, Math.round((it.count / maxCount) * 100)) : 0,
    }));
  }, [items, computedTotal]);

  const slices = useMemo(() => {
    const positive = enriched.filter((it) => it.count > 0);
    if (!positive.length || computedTotal <= 0) return [];
    const gap = positive.length > 1 ? 3.2 : 0;
    let offset = 0;
    return positive.map((it) => {
      const rawLen = (it.count / computedTotal) * DONUT_C;
      const dashLen = positive.length === 1 ? DONUT_C : Math.max(3, rawLen - gap);
      const slice = { ...it, dashLen, dashOffset: -offset };
      offset += rawLen;
      return slice;
    });
  }, [enriched, computedTotal]);

  const focusedId = hoveredId ?? selectedId ?? null;
  const focused = useMemo(
    () => (focusedId ? enriched.find((it) => it.id === focusedId) ?? null : null),
    [focusedId, enriched]
  );

  if (!items.length) {
    return (
      <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
        {emptyMessage}
      </div>
    );
  }

  const isSmall = size === 'sm';

  return (
    <div className="qk7-cq w-full">
      <div
        className={
          isSmall
            ? 'flex flex-col gap-4 items-center'
            : 'qk7-donut-grid'
        }
      >
        {/* Vòng Donut SVG rộng thoáng (dùng .qk7-cq CSS @container tự xếp ngang khi khung >= 460px) */}
        <div
          className={`relative mx-auto shrink-0 select-none ${
            isSmall ? 'w-[204px] h-[204px]' : 'qk7-donut-ring'
          }`}
        >
        <svg
          viewBox="0 0 220 220"
          className="w-full h-full overflow-visible"
          role="img"
          aria-label={`Biểu đồ tỷ trọng tổng ${computedTotal} ${unitLabel}`}
        >
          <circle
            cx="110"
            cy="110"
            r={DONUT_R}
            fill="none"
            strokeWidth={16}
            className="stroke-slate-100 dark:stroke-slate-800/90"
          />
          <g transform="rotate(-90 110 110)">
            {slices.map((slice) => {
              const isActive = focusedId === slice.id;
              const isDimmed = Boolean(focusedId) && !isActive;
              const visibleLen = drawn ? slice.dashLen : 0;
              return (
                <circle
                  key={slice.id}
                  cx="110"
                  cy="110"
                  r={DONUT_R}
                  fill="none"
                  strokeWidth={isActive ? 20 : 16}
                  strokeDasharray={`${visibleLen} ${DONUT_C - visibleLen}`}
                  strokeDashoffset={slice.dashOffset}
                  strokeLinecap="butt"
                  className={`${slice.color.svgStroke} ${
                    onSelect ? 'cursor-pointer' : ''
                  } motion-safe:transition-[stroke-dasharray,stroke-width,opacity] motion-safe:duration-700 ${
                    isDimmed ? 'opacity-35' : 'opacity-100'
                  }`}
                  onMouseEnter={() => setHoveredId(slice.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onSelect?.(slice.id)}
                >
                  <title>{`${slice.label}: ${slice.count} ${unitLabel} (${slice.pct}%)`}</title>
                </circle>
              );
            })}
          </g>
        </svg>

        {/* Nội dung trung tâm nằm gọn hoàn toàn trong đường kính lỗ trong — 1 hàng sắc nét, không đè vòng */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-[34px]">
          {focused ? (
            <>
              <span className="text-[28px] font-extrabold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white">
                {focused.pct}%
              </span>
              <span className="mt-1.5 block max-w-full text-[11px] font-bold text-slate-700 dark:text-slate-200 leading-snug line-clamp-2 break-words">
                <span
                  aria-hidden="true"
                  className={`inline-block w-2 h-2 rounded-full mr-1.5 align-middle -mt-0.5 ${focused.color.dot}`}
                />
                {focused.label}
              </span>
              <span className="mt-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                {focused.count} {unitLabel}
              </span>
            </>
          ) : (
            <>
              <span className="text-[32px] font-extrabold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white">
                <RollingNumber value={computedTotal} refreshKey={refreshKey} />
              </span>
              <span className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400 leading-tight">
                {unitLabel}
              </span>
              {subSummary && (
                <span className="mt-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight line-clamp-2 break-words max-w-full">
                  {subSummary}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {/* Danh sách thanh chú giải */}
      <div className={`w-full min-w-0 space-y-1.5 ${maxListHeightClass} overflow-y-auto pr-1`}>
        {enriched.map((item) => {
          const isSelected = selectedId === item.id;
          const isHovered = hoveredId === item.id;
          const InteractiveTag = onSelect ? 'button' : 'div';
          return (
            <InteractiveTag
              key={item.id}
              type={onSelect ? 'button' : undefined}
              aria-pressed={onSelect ? isSelected : undefined}
              onMouseEnter={() => setHoveredId(item.id)}
              onMouseLeave={() => setHoveredId(null)}
              onFocus={onSelect ? () => setHoveredId(item.id) : undefined}
              onBlur={onSelect ? () => setHoveredId(null) : undefined}
              onClick={onSelect ? () => onSelect(item.id) : undefined}
              className={`w-full min-w-0 text-left px-2.5 ${isSmall ? 'py-1.5' : 'py-2'} rounded-xl border motion-safe:transition-all motion-safe:duration-150 ${
                onSelect
                  ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600'
                  : ''
              } ${
                isSelected
                  ? 'border-emerald-600 bg-emerald-50/90 dark:bg-emerald-500/15 dark:border-emerald-400/70'
                  : isHovered
                    ? 'border-slate-200 dark:border-white/[0.14] bg-slate-50 dark:bg-white/[0.04]'
                    : 'border-transparent bg-slate-50/60 dark:bg-white/[0.02]'
              }`}
            >
              <span className="flex items-center justify-between gap-2 text-xs mb-1 w-full min-w-0">
                <span className="flex items-center gap-2 min-w-0 flex-1">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.color.dot}`} />
                  <span
                    className={`leading-snug break-words ${
                      isSelected
                        ? 'font-bold text-emerald-900 dark:text-emerald-200'
                        : 'font-semibold text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {item.label}
                  </span>
                </span>
                <span className="tabular-nums shrink-0 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                  {item.count}
                  <span className="ml-1 font-medium text-slate-400 dark:text-slate-500">
                    ({item.pct}%)
                  </span>
                </span>
              </span>
              <span className="block w-full h-1.5 rounded-full bg-slate-200/75 dark:bg-slate-800 overflow-hidden">
                {item.count > 0 && (
                  <span
                    className={`block h-full rounded-full ${item.color.bar} motion-safe:transition-[width] motion-safe:duration-300`}
                    style={{ width: `${item.barPct}%` }}
                  />
                )}
              </span>
            </InteractiveTag>
          );
        })}
      </div>
      </div>
    </div>
  );
};

export interface StackedSegment {
  id: string;
  label: string;
  count: number;
  barClass: string;
  dotClass: string;
  textClass?: string;
}

export interface SegmentedStackedBarProps {
  title?: string;
  segments: StackedSegment[];
  unitLabel?: string;
  emptyLabel?: string;
}

/**
 * Thanh tỷ trọng đa phân đoạn có chú thích tường minh số lượng & phần trăm từng nhóm.
 */
export const SegmentedStackedBar: React.FC<SegmentedStackedBarProps> = ({
  title,
  segments,
  unitLabel = '',
  emptyLabel = 'Chưa có dữ liệu',
}) => {
  const total = segments.reduce((sum, s) => sum + s.count, 0);

  return (
    <div className="rounded-xl bg-slate-50/85 dark:bg-white/[0.025] border border-slate-200/70 dark:border-white/[0.06] px-3.5 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
        {title && (
          <span className="font-bold text-slate-700 dark:text-slate-200">{title}</span>
        )}
        <div className="flex items-center gap-3 flex-wrap tabular-nums">
          {segments.map((seg) => {
            const pct = total > 0 ? Math.round((seg.count / total) * 100) : 0;
            return (
              <span key={seg.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className={`w-2 h-2 rounded-full shrink-0 ${seg.dotClass}`} />
                <span className="text-slate-600 dark:text-slate-300 font-medium">{seg.label}:</span>
                <strong className={seg.textClass || 'text-slate-900 dark:text-white'}>
                  {seg.count}
                  {unitLabel ? ` ${unitLabel}` : ''}
                </strong>
                <span className="text-slate-400 dark:text-slate-500">({pct}%)</span>
              </span>
            );
          })}
        </div>
      </div>

      <div className="w-full h-2.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden flex gap-[2px]">
        {total > 0 ? (
          segments
            .filter((s) => s.count > 0)
            .map((seg) => {
              const pct = (seg.count / total) * 100;
              return (
                <div
                  key={seg.id}
                  style={{ width: `${Math.max(3, pct)}%` }}
                  title={`${seg.label}: ${seg.count}${unitLabel ? ` ${unitLabel}` : ''} (${Math.round(pct)}%)`}
                  className={`h-full first:rounded-l-full last:rounded-r-full ${seg.barClass} motion-safe:transition-[width] motion-safe:duration-500`}
                />
              );
            })
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[9px] text-slate-400">
            {emptyLabel}
          </div>
        )}
      </div>
    </div>
  );
};

/* ═══════════════════════════════════════════════════════════════════════════
   1. RADIAL ARC GAUGE (ĐỒNG HỒ CUNG TRÒN 270° KÈM VẠCH ĐÍCH — MẪU HÌNH 2)
   ═══════════════════════════════════════════════════════════════════════════ */

const polar = (cx: number, cy: number, r: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
};

const describeArc = (cx: number, cy: number, r: number, startDeg: number, endDeg: number) => {
  const sweep = Math.max(0.5, endDeg - startDeg);
  const start = polar(cx, cy, r, startDeg);
  const end = polar(cx, cy, r, startDeg + sweep);
  const largeArc = sweep > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
};

const GAUGE_GRADIENT: Record<EditorialTone, { start: string; mid: string; end: string; glow: string }> = {
  emerald: { start: '#15803d', mid: '#10b981', end: '#34d399', glow: 'rgba(16, 185, 129, 0.35)' },
  amber: { start: '#b45309', mid: '#f59e0b', end: '#fbbf24', glow: 'rgba(245, 158, 11, 0.35)' },
  sky: { start: '#0369a1', mid: '#0ea5e9', end: '#38bdf8', glow: 'rgba(14, 165, 233, 0.35)' },
  teal: { start: '#0f766e', mid: '#14b8a6', end: '#2dd4bf', glow: 'rgba(20, 184, 166, 0.35)' },
  rose: { start: '#9f1239', mid: '#e11d48', end: '#fb7185', glow: 'rgba(225, 29, 72, 0.35)' },
  slate: { start: '#334155', mid: '#64748b', end: '#94a3b8', glow: 'rgba(100, 116, 139, 0.3)' },
};

export interface RadialArcGaugeProps {
  title: string;
  valuePct: number;
  displayValue?: string;
  sublabel: string;
  targetPct?: number;
  targetLabel?: string;
  tone: EditorialTone;
  refreshKey?: number | string;
}

export const RadialArcGauge: React.FC<RadialArcGaugeProps> = ({
  title,
  valuePct,
  displayValue,
  sublabel,
  targetPct,
  targetLabel,
  tone,
  refreshKey,
}) => {
  const clamped = Math.min(100, Math.max(0, Math.round(valuePct)));
  const uid = useId().replace(/:/g, '');
  const gradId = `qk7-gauge-grad-${uid}`;

  // Hiệu ứng đổ màu tiến trình mượt từ 0% → clamped% (Lucian Labs cubic-out, đồng bộ nhịp RollingNumber ~980ms)
  const [animatedPct, setAnimatedPct] = useState(0);

  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setAnimatedPct(clamped);
      return;
    }

    let rafId = 0;
    const duration = 980;
    let startTime: number | null = null;
    setAnimatedPct(0);

    const step = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Lucian Labs smooth deceleration (cubic ease-out)
      const eased = 1 - Math.pow(1 - progress, 3);
      setAnimatedPct(clamped * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setAnimatedPct(clamped);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [clamped, refreshKey]);

  const cx = 115;
  const cy = 98;
  const r = 68;
  const startDeg = 135;
  const maxSweep = 270;
  const trackPath = describeArc(cx, cy, r, startDeg, startDeg + maxSweep);
  const currentDeg = startDeg + (animatedPct / 100) * maxSweep;
  const knobPos = animatedPct > 0.5 ? polar(cx, cy, r, currentDeg) : null;

  const targetDeg =
    targetPct !== undefined
      ? startDeg + (Math.min(100, Math.max(0, targetPct)) / 100) * maxSweep
      : null;
  const tickInner = targetDeg !== null ? polar(cx, cy, r - 11, targetDeg) : null;
  const tickOuter = targetDeg !== null ? polar(cx, cy, r + 11, targetDeg) : null;
  // Đặt nhãn đích lệch ngang an toàn ngoài vòng cung để không bao giờ đè dòng mô tả bên dưới
  const tickText = targetDeg !== null ? polar(cx, cy, r + 24, targetDeg) : null;
  const tickAnchor: 'start' | 'end' | 'middle' =
    tickText && tickText.x > cx + 12 ? 'start' : tickText && tickText.x < cx - 12 ? 'end' : 'middle';

  const t = EDITORIAL_TONES[tone];
  const g = GAUGE_GRADIENT[tone];

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-white/[0.025] px-4 py-4 flex flex-col items-center text-center gap-1.5">
      <span className={`text-[13px] font-bold tracking-tight ${t.accentText} leading-snug`}>
        {title}
      </span>

      <div className="relative w-[224px] h-[182px] select-none">
        <svg
          viewBox="0 0 230 186"
          className="w-full h-full overflow-visible"
          role="img"
          aria-label={`${title}: ${displayValue || `${clamped}%`}`}
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={g.start} />
              <stop offset="55%" stopColor={g.mid} />
              <stop offset="100%" stopColor={g.end} />
            </linearGradient>
          </defs>

          {/* Vòng nền 270° */}
          <path
            d={trackPath}
            fill="none"
            strokeWidth={15}
            strokeLinecap="round"
            className="stroke-slate-200/90 dark:stroke-slate-800"
          />

          {/* Vòng tiến trình đổ màu gradient mượt từ 0% → đích */}
          {animatedPct > 0.2 && (
            <path
              d={trackPath}
              pathLength={100}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth={15}
              strokeLinecap="round"
              strokeDasharray="100 100"
              strokeDashoffset={Math.max(0, 100 - animatedPct)}
              style={{ filter: `drop-shadow(0 2px 6px ${g.glow})` }}
            />
          )}

          {/* Đầu dẫn tiến trình trượt mượt theo đầu cung */}
          {knobPos && (
            <g>
              <circle
                cx={knobPos.x}
                cy={knobPos.y}
                r={7.5}
                fill={g.mid}
                fillOpacity={0.28}
              />
              <circle
                cx={knobPos.x}
                cy={knobPos.y}
                r={4.2}
                className="fill-white dark:fill-slate-950"
                stroke={g.mid}
                strokeWidth={2.4}
              />
            </g>
          )}

          {/* Vạch đích chuẩn */}
          {tickInner && tickOuter && tickText && (
            <g>
              <line
                x1={tickInner.x}
                y1={tickInner.y}
                x2={tickOuter.x}
                y2={tickOuter.y}
                strokeWidth={2.4}
                strokeLinecap="round"
                className="stroke-slate-700 dark:stroke-slate-200"
              />
              <text
                x={tickText.x}
                y={Math.min(tickText.y, 166)}
                textAnchor={tickAnchor}
                dominantBaseline="middle"
                className="fill-slate-600 dark:fill-slate-300 text-[10.5px] font-bold tabular-nums"
              >
                {targetLabel ?? `${targetPct}%`}
              </text>
            </g>
          )}
        </svg>

        {/* Số trung tâm hiệu ứng Lucian Labs RollingNumber (#098) */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1">
          <span className="inline-flex items-baseline text-[28px] font-extrabold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white">
            {displayValue ? (
              displayValue
            ) : (
              <>
                <RollingNumber value={clamped} refreshKey={refreshKey} />
                <span className={`ml-0.5 text-lg font-extrabold ${t.accentText}`}>%</span>
              </>
            )}
          </span>
          {targetPct !== undefined && (
            <span className="mt-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Đích {targetLabel ?? `${targetPct}%`}
            </span>
          )}
        </div>
      </div>

      <span className="text-xs font-medium text-slate-600 dark:text-slate-400 leading-snug max-w-[260px]">
        {sublabel}
      </span>
    </div>
  );
};

/* ═══════════════════════════════════════════════════════════════════════════
   2. AREA + LINE TREND CHART (BIỂU ĐỒ VÙNG XU HƯỚNG — MẪU HÌNH 2 & HÌNH 6)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface AreaTrendPoint {
  key: string;
  label: string;
  value: number;
  tooltip?: string;
}

export interface EditorialAreaTrendChartProps {
  points: AreaTrendPoint[];
  unitLabel?: string;
  tone?: 'emerald' | 'sky' | 'amber' | 'teal';
}

const AREA_COLORS = {
  emerald: { stop: '#15803d', stroke: 'stroke-emerald-700 dark:stroke-emerald-400', fillDot: 'fill-emerald-700 dark:fill-emerald-400' },
  sky: { stop: '#0284c7', stroke: 'stroke-sky-600 dark:stroke-sky-400', fillDot: 'fill-sky-600 dark:fill-sky-400' },
  amber: { stop: '#d97706', stroke: 'stroke-amber-600 dark:stroke-amber-400', fillDot: 'fill-amber-600 dark:fill-amber-400' },
  teal: { stop: '#0f766e', stroke: 'stroke-teal-700 dark:stroke-teal-400', fillDot: 'fill-teal-700 dark:fill-teal-400' },
};

export const EditorialAreaTrendChart: React.FC<EditorialAreaTrendChartProps> = ({
  points,
  unitLabel = '',
  tone = 'teal',
}) => {
  const gradId = useId().replace(/:/g, '');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 580;
  const height = 196;
  const padL = 36;
  const padR = 24;
  const padT = 28;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = Math.max(1, ...points.map((p) => p.value));
  const yCeiling = maxVal <= 4 ? Math.max(4, maxVal) : Math.ceil(maxVal * 1.15);

  const coords = useMemo(
    () =>
      points.map((pt, i) => {
        const x = points.length > 1 ? padL + (i / (points.length - 1)) * plotW : padL + plotW / 2;
        const y = padT + plotH - (pt.value / yCeiling) * plotH;
        return { ...pt, x, y };
      }),
    [points, plotW, plotH, yCeiling]
  );

  const linePath = useMemo(() => {
    if (!coords.length) return '';
    return coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  }, [coords]);

  const areaPath = useMemo(() => {
    if (!coords.length) return '';
    const baseY = padT + plotH;
    return `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY} L ${coords[0].x.toFixed(1)} ${baseY} Z`;
  }, [coords, linePath, plotH]);

  const palette = AREA_COLORS[tone];
  const gridTicks = [0, Math.round(yCeiling / 2), yCeiling];

  return (
    <div className="w-full select-none">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[196px] overflow-visible" role="img" aria-label="Biểu đồ vùng xu hướng theo thời gian">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.stop} stopOpacity="0.34" />
            <stop offset="100%" stopColor={palette.stop} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Đường lưới ngang + mốc trục Y */}
        {gridTicks.map((tick) => {
          const y = padT + plotH - (tick / yCeiling) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                strokeDasharray={tick === 0 ? undefined : '4 4'}
                className={tick === 0 ? 'stroke-slate-300 dark:stroke-slate-700' : 'stroke-slate-200 dark:stroke-slate-800'}
                strokeWidth={1}
              />
              <text
                x={padL - 8}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-semibold tabular-nums"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Vùng tô màu & đường nối */}
        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={palette.stroke}
          />
        )}

        {/* Các điểm dữ liệu, giá trị trên đỉnh và nhãn trục X */}
        {coords.map((c, idx) => {
          const isHot = hoveredIdx === idx;
          return (
            <g
              key={c.key}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              <title>{c.tooltip || `${c.label}: ${c.value}${unitLabel ? ` ${unitLabel}` : ''}`}</title>
              {isHot && (
                <line
                  x1={c.x}
                  y1={c.y}
                  x2={c.x}
                  y2={padT + plotH}
                  strokeDasharray="3 3"
                  className="stroke-slate-400/70 dark:stroke-slate-500/70"
                  strokeWidth={1}
                />
              )}
              <circle
                cx={c.x}
                cy={c.y}
                r={isHot ? 5.5 : 4}
                className={`${palette.fillDot} stroke-white dark:stroke-[#111827] motion-safe:transition-all`}
                strokeWidth={2}
              />
              <text
                x={c.x}
                y={c.y - 10}
                textAnchor="middle"
                className={`text-[10.5px] font-bold tabular-nums ${
                  isHot || c.value > 0
                    ? 'fill-slate-800 dark:fill-slate-100'
                    : 'fill-slate-400 dark:fill-slate-500'
                }`}
              >
                {c.value}
              </text>
              <text
                x={c.x}
                y={height - 6}
                textAnchor="middle"
                className={`text-[10.5px] font-semibold tabular-nums ${
                  isHot ? 'fill-slate-900 dark:fill-white font-bold' : 'fill-slate-500 dark:fill-slate-400'
                }`}
              >
                {c.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/* ═══════════════════════════════════════════════════════════════════════════
   3. VERTICAL COLUMN CHART (BIỂU ĐỒ CỘT ĐỨNG ĐA SẮC — MẪU HÌNH 2 & HÌNH 4)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface VerticalColumnItem {
  id: string;
  label: string;
  shortLabel?: string;
  count: number;
  barClass: string;
  textClass?: string;
}

export interface VerticalColumnChartProps {
  items: VerticalColumnItem[];
  unitLabel?: string;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  emptyMessage?: string;
}

export const VerticalColumnChart: React.FC<VerticalColumnChartProps> = ({
  items,
  unitLabel = '',
  selectedId = null,
  onSelect,
  emptyMessage = 'Chưa có dữ liệu.',
}) => {
  const [grown, setGrown] = useState(false);
  const total = items.reduce((s, it) => s + it.count, 0);
  const maxVal = Math.max(1, ...items.map((it) => it.count));

  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setGrown(true);
      return;
    }
    setGrown(false);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setGrown(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [total, items.length]);

  if (!items.length) {
    return <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">{emptyMessage}</div>;
  }

  return (
    <div className="w-full space-y-2.5">
      <div className="relative h-[196px] pt-6 pb-1 px-1.5 flex items-end justify-between gap-2.5">
        {/* Đường kẻ lưới ngang nền */}
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-6 border-t border-dashed border-slate-200 dark:border-slate-800" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-slate-200 dark:border-slate-800" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-1 border-t border-slate-200 dark:border-slate-700" />

        {items.map((item) => {
          const hPct = item.count > 0 ? Math.max(12, Math.round((item.count / maxVal) * 100)) : 3;
          const sharePct = total > 0 ? Math.round((item.count / total) * 100) : 0;
          const isSelected = selectedId === item.id;
          const Tag = onSelect ? 'button' : 'div';
          return (
            <Tag
              key={item.id}
              type={onSelect ? 'button' : undefined}
              onClick={onSelect ? () => onSelect(item.id) : undefined}
              title={`${item.label}: ${item.count}${unitLabel ? ` ${unitLabel}` : ''} (${sharePct}%)`}
              className={`relative z-10 flex-1 h-full flex flex-col items-center justify-end gap-1.5 min-w-0 group ${
                onSelect ? 'cursor-pointer focus-visible:outline-none' : ''
              }`}
            >
              <span
                className={`text-xs font-extrabold tabular-nums leading-none ${
                  item.count > 0
                    ? item.textClass || 'text-slate-800 dark:text-slate-100'
                    : 'text-slate-400 dark:text-slate-600'
                }`}
              >
                {item.count}
              </span>
              <span className="w-full max-w-[50px] flex-1 flex items-end justify-center">
                <span
                  style={{ height: grown ? `${hPct}%` : '0%' }}
                  className={`block w-full rounded-t-lg motion-safe:transition-[height,filter,box-shadow] motion-safe:duration-700 ${
                    item.count > 0 ? item.barClass : 'bg-slate-200 dark:bg-slate-800'
                  } ${
                    isSelected
                      ? 'ring-2 ring-offset-2 ring-emerald-600 dark:ring-offset-[#111827]'
                      : onSelect
                        ? 'group-hover:brightness-110'
                        : ''
                  }`}
                />
              </span>
            </Tag>
          );
        })}
      </div>

      {/* Nhãn trục X hiển thị đầy đủ tên — không cắt chữ dấu ba chấm */}
      <div className="flex items-start justify-between gap-2 px-1">
        {items.map((item) => {
          const sharePct = total > 0 ? Math.round((item.count / total) * 100) : 0;
          return (
            <div key={item.id} className="flex-1 min-w-0 text-center px-0.5">
              <div
                className="text-[11.5px] font-bold text-slate-700 dark:text-slate-300 leading-snug break-words whitespace-normal"
                title={item.label}
              >
                {item.shortLabel || item.label}
              </div>
              <div className="mt-0.5 text-[10.5px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">
                {sharePct}%
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ═══════════════════════════════════════════════════════════════════════════
   4. CLUSTERED COLUMN CHART (BIỂU ĐỒ CỘT NHÓM 2 CHUỖI — MẪU HÌNH 2, 4, 7)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface ClusteredColumnGroup {
  id: string;
  label: string;
  valueA: number;
  valueB: number;
}

export interface ClusteredColumnChartProps {
  groups: ClusteredColumnGroup[];
  seriesA: { label: string; barClass: string; dotClass: string };
  seriesB: { label: string; barClass: string; dotClass: string };
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  emptyMessage?: string;
}

export const ClusteredColumnChart: React.FC<ClusteredColumnChartProps> = ({
  groups,
  seriesA,
  seriesB,
  selectedId = null,
  onSelect,
  emptyMessage = 'Chưa có dữ liệu đối chiếu.',
}) => {
  const [grown, setGrown] = useState(false);
  const maxVal = Math.max(1, ...groups.flatMap((g) => [g.valueA, g.valueB]));
  const totalSignal = groups.reduce((s, g) => s + g.valueA + g.valueB, 0);

  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setGrown(true);
      return;
    }
    setGrown(false);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setGrown(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [totalSignal, groups.length]);

  if (!groups.length) {
    return <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">{emptyMessage}</div>;
  }

  return (
    <div className="space-y-3">
      {/* Chú giải 2 chuỗi cột */}
      <div className="flex items-center justify-end gap-4 text-xs font-semibold text-slate-600 dark:text-slate-300 flex-wrap">
        <span className="inline-flex items-center gap-1.5">
          <span className={`w-2.5 h-2.5 rounded-xs ${seriesA.dotClass}`} />
          {seriesA.label}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className={`w-2.5 h-2.5 rounded-xs ${seriesB.dotClass}`} />
          {seriesB.label}
        </span>
      </div>

      {/* Khu vực cột nhóm rộng thoáng — hiển thị ĐẦY ĐỦ tên, không cắt dấu ba chấm */}
      <div className="overflow-x-auto pb-1">
        <div
          className="relative flex items-stretch justify-around gap-3 pt-6 pb-1 px-2"
          style={{ minWidth: groups.length > 4 ? `${groups.length * 156}px` : undefined }}
        >
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-6 border-t border-dashed border-slate-200 dark:border-slate-800" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-[106px] border-t border-dashed border-slate-200 dark:border-slate-800" />

          {groups.map((g) => {
            const pctA = g.valueA > 0 ? Math.max(10, Math.round((g.valueA / maxVal) * 100)) : 3;
            const pctB = g.valueB > 0 ? Math.max(10, Math.round((g.valueB / maxVal) * 100)) : 3;
            const isSelected = selectedId === g.id;
            const Tag = onSelect ? 'button' : 'div';
            return (
              <Tag
                key={g.id}
                type={onSelect ? 'button' : undefined}
                aria-pressed={onSelect ? isSelected : undefined}
                onClick={onSelect ? () => onSelect(g.id) : undefined}
                title={`${g.label} — ${seriesA.label}: ${g.valueA} | ${seriesB.label}: ${g.valueB}`}
                className={`relative z-10 flex-1 min-w-[128px] max-w-[240px] flex flex-col items-center justify-start rounded-xl px-2.5 py-2 border motion-safe:transition-all ${
                  onSelect ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600' : ''
                } ${
                  isSelected
                    ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-500/15 dark:border-emerald-400/70'
                    : 'border-transparent hover:bg-slate-50/90 dark:hover:bg-white/[0.03]'
                }`}
              >
                <span className="h-[178px] w-full flex items-end justify-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-[1px]">
                  {/* Cột A */}
                  <span className="flex flex-col items-center justify-end h-full w-8 sm:w-9 gap-1.5">
                    <span className="text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300 leading-none">
                      {g.valueA}
                    </span>
                    <span className="w-full flex-1 flex items-end">
                      <span
                        style={{ height: grown ? `${pctA}%` : '0%' }}
                        className={`block w-full rounded-t-md ${seriesA.barClass} motion-safe:transition-[height] motion-safe:duration-700`}
                      />
                    </span>
                  </span>
                  {/* Cột B */}
                  <span className="flex flex-col items-center justify-end h-full w-8 sm:w-9 gap-1.5">
                    <span className="text-xs font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400 leading-none">
                      {g.valueB}
                    </span>
                    <span className="w-full flex-1 flex items-end">
                      <span
                        style={{ height: grown ? `${pctB}%` : '0%' }}
                        className={`block w-full rounded-t-md ${seriesB.barClass} motion-safe:transition-[height] motion-safe:duration-700`}
                      />
                    </span>
                  </span>
                </span>

                <span className="mt-2.5 block w-full text-center text-xs font-semibold text-slate-700 dark:text-slate-200 leading-snug break-words whitespace-normal">
                  {g.label}
                </span>
              </Tag>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ═══════════════════════════════════════════════════════════════════════════
   5. PIPELINE FLOW CHART (LUỒNG QUY TRÌNH NGANG — MẪU HÌNH 5 CYCLE TIME)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface PipelineStage {
  id: string;
  step: number;
  label: string;
  sublabel: string;
  count: number;
  tone: EditorialTone;
  active?: boolean;
  onClick?: () => void;
}

export interface PipelineFlowChartProps {
  stages: PipelineStage[];
  total: number;
  refreshKey?: number | string;
}

export const PipelineFlowChart: React.FC<PipelineFlowChartProps> = ({
  stages,
  total,
  refreshKey,
}) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 relative">
    {stages.map((st, idx) => {
      const t = EDITORIAL_TONES[st.tone];
      const pct = total > 0 ? Math.round((st.count / total) * 100) : 0;
      const Tag = st.onClick ? 'button' : 'div';
      const isLast = idx === stages.length - 1;
      return (
        <div key={st.id} className="relative flex items-center">
          <Tag
            type={st.onClick ? 'button' : undefined}
            aria-pressed={st.onClick ? Boolean(st.active) : undefined}
            onClick={st.onClick}
            className={`w-full rounded-2xl border p-3.5 flex items-center gap-3.5 text-left motion-safe:transition-all ${
              st.active
                ? `${t.activeRing} bg-slate-50/90 dark:bg-white/[0.05]`
                : 'border-slate-200/80 dark:border-white/[0.08] bg-slate-50/60 dark:bg-white/[0.025]'
            } ${
              st.onClick
                ? 'cursor-pointer hover:border-slate-300 dark:hover:border-white/20 hover:bg-white dark:hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600'
                : ''
            }`}
          >
            <span
              className={`w-12 h-12 rounded-full ring-2 flex flex-col items-center justify-center shrink-0 tabular-nums font-extrabold text-lg leading-none ${t.iconBg}`}
            >
              <RollingNumber value={st.count} refreshKey={refreshKey} />
            </span>
            <span className="min-w-0 block flex-1">
              <span className="flex items-center justify-between gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Bước {st.step}
                </span>
                <span className={`text-[10.5px] font-bold tabular-nums ${t.accentText}`}>{pct}%</span>
              </span>
              <span className="block text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white leading-snug break-words mt-0.5">
                {st.label}
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-snug break-words">
                {st.sublabel}
              </span>
            </span>
          </Tag>

          {!isLast && (
            <span
              aria-hidden="true"
              className="hidden xl:flex items-center justify-center w-6 h-6 rounded-full bg-white dark:bg-[#111827] border border-slate-200 dark:border-white/15 text-slate-400 dark:text-slate-500 absolute -right-[18px] z-10 shadow-2xs"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
      );
    })}
  </div>
);

