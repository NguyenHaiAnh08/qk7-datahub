import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  Archive,
  Award,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  FileText,
  HardDrive,
  Layers,
  Library,
  PieChart,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import { RollingNumber } from '../common/RollingNumber';
import {
  EditorialDonutChart,
  EditorialKpiCard,
  SegmentedStackedBar,
} from '../common/EditorialKpiPrimitives';
import type { CommandLibrary } from '../../services/commandService';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatFileSize } from '../../utils/formatFileSize';
import { SectionTitle } from './overviewParts';
import { useDeviceMode } from '../../contexts/DeviceModeContext';

export interface LibraryMonitorSectionProps {
  data: CommandLibrary;
  /** true khi người xem chỉ thấy đơn vị mình và cấp dưới */
  restricted: boolean;
  refreshKey: number;
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** Khối Thư viện số trên trang giám sát (chỉ đọc, số tổng hợp kèm biểu đồ trực quan) */
export const LibraryMonitorSection: React.FC<LibraryMonitorSectionProps> = ({
  data,
  restricted,
  refreshKey,
}) => {
  const { deviceMode } = useDeviceMode();
  const isIPad = deviceMode === 'ipad';
  const r = data.reading;
  const waiting = data.pending_uploads + data.pending_edits;
  const new30Pct = pct(data.new_30d, data.total);
  const totalSessions = r ? r.in_progress + r.completed : 0;
  const completedPct = r ? pct(r.completed, totalSessions) : 0;

  const categoryDonutItems = useMemo(
    () =>
      data.by_category.map((c) => ({
        id: c.category_id,
        label: c.name,
        count: c.n,
      })),
    [data.by_category]
  );

  const topReadBooks = useMemo(() => data.most_read.slice(0, 5), [data.most_read]);
  const maxBookReads = Math.max(1, ...topReadBooks.map((b) => b.n));

  // Chỉ số dẫn xuất phục vụ thẻ "Quy mô kho lưu trữ"
  const storageRingId = useId().replace(/:/g, '');
  const totalManaged = data.total + data.trashed;
  const activeIntegrityPct = totalManaged > 0 ? Math.round((data.total / totalManaged) * 100) : 100;
  const avgPagesPerBook =
    data.total > 0 && data.total_pages !== null ? Math.round(data.total_pages / data.total) : null;
  const avgBytesPerBook = data.total > 0 ? Math.round(data.total_bytes / data.total) : 0;
  const avgKbPerPage =
    data.total_pages && data.total_pages > 0
      ? Math.max(1, Math.round(data.total_bytes / data.total_pages / 1024))
      : null;
  const avgViewsPerBook =
    data.total > 0 && data.total_views !== null ? (data.total_views / data.total).toFixed(1) : null;
  const activeCategoriesCount = categoryDonutItems.filter((c) => c.count > 0).length;
  const formattedTotalSize = formatFileSize(data.total_bytes);
  const sizeParts = formattedTotalSize.match(/^([\d.,]+)\s*(.*)$/);
  const sizeNumStr = sizeParts ? sizeParts[1] : formattedTotalSize;
  const sizeUnitStr = sizeParts ? sizeParts[2] : '';

  // Hiệu ứng đổ màu mượt cho vòng nguyên vẹn kho lưu trữ (tôn trọng prefers-reduced-motion)
  const [ringProgress, setRingProgress] = useState(0);
  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setRingProgress(activeIntegrityPct);
      return;
    }
    let rafId = 0;
    const duration = 900;
    let start: number | null = null;
    setRingProgress(0);
    const step = (now: number) => {
      if (start === null) start = now;
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setRingProgress(activeIntegrityPct * eased);
      if (p < 1) rafId = requestAnimationFrame(step);
      else setRingProgress(activeIntegrityPct);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [activeIntegrityPct, refreshKey]);

  return (
    <div data-tour="mon-lib" className="space-y-4">
      <SectionTitle
        icon={<Library className="w-4 h-4" />}
        title="Thư viện số"
        hint={
          restricted
            ? 'Kho sách toàn trường; độc giả và hàng chờ tính trong phạm vi đơn vị'
            : 'Kho sách công khai dùng chung toàn trường'
        }
        to={ROUTE_PATHS.LIBRARY}
        toLabel="Mở thư viện"
      />

      {/* 4 Thẻ KPI Thư viện số trên trang Giám sát */}
      <div data-tour="mon-lib-kpi" className={`grid grid-cols-1 sm:grid-cols-2 ${isIPad ? '' : 'lg:grid-cols-4'} gap-3.5`}>
        <EditorialKpiCard
          tone="emerald"
          label="Tài liệu thư viện"
          icon={<BookOpen className="w-[18px] h-[18px]" />}
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300">
              +{data.new_30d} / 30 ngày
            </span>
          }
          gauge={{
            label: 'Tỷ lệ bổ sung trong 30 ngày',
            rightLabel: `${new30Pct}%`,
            percent: new30Pct,
          }}
          footerLeft={`Dung lượng: ${formatFileSize(data.total_bytes)}`}
        >
          <RollingNumber value={data.total} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">cuốn</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone="sky"
          label="Người đọc 7 ngày qua"
          icon={<Users className="w-[18px] h-[18px]" />}
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-50 text-sky-800 ring-1 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300">
              {r ? 'Đã đăng nhập' : 'Chưa có'}
            </span>
          }
          gauge={{
            label: 'Phiên đang đọc hiện tại',
            rightLabel: r ? `${r.in_progress} lượt` : '—',
            percent: r && r.readers_7d > 0 ? Math.min(100, Math.round((r.in_progress / Math.max(1, totalSessions)) * 100)) : 0,
          }}
          footerLeft={r ? `Tổng ${totalSessions} lượt theo dõi đọc` : 'Chưa kích hoạt theo dõi đọc'}
        >
          {r ? (
            <>
              <RollingNumber value={r.readers_7d} refreshKey={refreshKey} />
              <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">độc giả</span>
            </>
          ) : (
            <span className="text-slate-400">—</span>
          )}
        </EditorialKpiCard>

        <EditorialKpiCard
          tone="teal"
          label="Tiến độ đọc trực tuyến"
          icon={<TrendingUp className="w-[18px] h-[18px]" />}
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-teal-50 text-teal-800 ring-1 ring-teal-600/20 dark:bg-teal-500/15 dark:text-teal-300">
              {r ? `${r.completed} đã xong` : '—'}
            </span>
          }
          gauge={{
            label: 'Tỷ lệ hoàn thành đọc sách',
            rightLabel: `${completedPct}%`,
            percent: completedPct,
          }}
          footerLeft={
            data.total_views !== null
              ? `Tổng ${data.total_views.toLocaleString('vi-VN')} lượt mở đọc`
              : 'Đang đồng bộ lượt đọc'
          }
        >
          {r ? (
            <>
              <RollingNumber value={r.in_progress} refreshKey={refreshKey} />
              <span className="text-xs font-semibold text-teal-700 dark:text-teal-400">đang đọc</span>
            </>
          ) : (
            <span className="text-slate-400">—</span>
          )}
        </EditorialKpiCard>

        <EditorialKpiCard
          tone={waiting > 0 ? 'amber' : 'slate'}
          label="Chờ duyệt thư viện"
          icon={<ClipboardCheck className="w-[18px] h-[18px]" />}
          badge={
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ring-1 ${
                waiting === 0
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300'
              }`}
            >
              {waiting === 0 ? 'Thông suốt' : 'Cần duyệt'}
            </span>
          }
          gauge={{
            label: 'Đăng mới / Đề xuất sửa',
            rightLabel: `${data.pending_uploads} mới · ${data.pending_edits} sửa`,
            percent: waiting > 0 ? pct(data.pending_uploads, waiting) : 0,
            tone: 'amber',
          }}
          footerLeft={`${data.trashed} tài liệu đang trong thùng rác`}
        >
          <RollingNumber value={waiting} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">hồ sơ</span>
        </EditorialKpiCard>
      </div>

      {/* 3 Khung biểu đồ trực quan Thư viện số */}
      <div className={`grid grid-cols-1 ${isIPad ? 'md:grid-cols-2' : 'lg:grid-cols-3'} gap-4`}>
        {/* Cột 1: Donut thể loại */}
        <div data-tour="mon-lib-donut" className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
            <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <PieChart className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>Cơ cấu theo thể loại</span>
            </h4>
            <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
              {categoryDonutItems.length} nhóm
            </span>
          </div>
          <EditorialDonutChart
            size="sm"
            items={categoryDonutItems}
            total={data.total}
            unitLabel="cuốn"
            subSummary={`${categoryDonutItems.filter((c) => c.count > 0).length} thể loại`}
            refreshKey={refreshKey}
            maxListHeightClass="max-h-[210px]"
          />
        </div>

        {/* Cột 2: Top đọc nhiều nhất (huy hiệu hạng #1-#5) */}
        <div data-tour="mon-lib-top" className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
            <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>Nhiều người đọc nhất</span>
            </h4>
            <span className="text-[11px] font-semibold text-slate-400">Top {topReadBooks.length || 5}</span>
          </div>

          {topReadBooks.length > 0 ? (
            <div className="space-y-2.5 flex-1">
              {topReadBooks.map((book, idx) => {
                const barPct = Math.max(8, Math.round((book.n / maxBookReads) * 100));
                const medalCls =
                  idx === 0
                    ? 'bg-amber-500 text-white'
                    : idx === 1
                      ? 'bg-slate-600 dark:bg-slate-500 text-white'
                      : idx === 2
                        ? 'bg-amber-800/90 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300';
                return (
                  <div
                    key={book.file_id}
                    className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-white/[0.025] border border-slate-100 dark:border-white/[0.05] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold tabular-nums shrink-0 ${medalCls}`}
                        >
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate" title={book.title}>
                          {book.title}
                        </span>
                      </span>
                      <span className="tabular-nums font-extrabold text-amber-700 dark:text-amber-400 shrink-0 whitespace-nowrap">
                        {book.n} lượt
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-600 to-amber-400 dark:from-amber-500 dark:to-amber-300 motion-safe:transition-[width] motion-safe:duration-300"
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-500 dark:text-slate-400">
              Chưa có lượt đọc tài liệu thư viện.
            </div>
          )}
        </div>

        {/* Cột 3: Quy mô kho lưu trữ — Hero dung lượng + Vòng nguyên vẹn + 4 ô chỉ số mật độ + Thanh phân bổ */}
        <div data-tour="mon-lib-store" className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-3.5 min-w-0">
          <div className="space-y-3.5">
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
              <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 min-w-0">
                <span className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 ring-1 ring-teal-600/20 dark:ring-teal-400/25 flex items-center justify-center shrink-0">
                  <Archive className="w-3.5 h-3.5" />
                </span>
                <span className="truncate">Quy mô kho lưu trữ</span>
              </h4>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                Sẵn sàng
              </span>
            </div>

            {/* Tầng 1: Khung tiêu điểm tổng dung lượng + Vòng tròn nguyên vẹn kho */}
            <div className="relative overflow-hidden rounded-2xl border border-teal-600/15 dark:border-teal-400/20 bg-gradient-to-br from-emerald-50/70 via-teal-50/40 to-sky-50/50 dark:from-emerald-950/35 dark:via-teal-950/20 dark:to-sky-950/20 p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300">
                  <HardDrive className="w-3.5 h-3.5 shrink-0" />
                  Tổng dung lượng kho số
                </span>
                <div className="flex items-baseline gap-1.5 leading-none">
                  <span className="text-[26px] sm:text-[28px] font-extrabold tracking-tight tabular-nums text-slate-900 dark:text-white">
                    <RollingNumber value={sizeNumStr} refreshKey={refreshKey} />
                  </span>
                  {sizeUnitStr && (
                    <span className="text-sm font-extrabold text-teal-700 dark:text-teal-400">
                      {sizeUnitStr}
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] font-medium text-slate-600 dark:text-slate-300 leading-snug tabular-nums">
                  {data.total > 0
                    ? `TB ${formatFileSize(avgBytesPerBook)} / cuốn · ${data.total} đầu sách`
                    : 'Chưa có tài liệu trong kho'}
                </p>
              </div>

              {/* Vòng SVG nguyên vẹn dữ liệu rộng thoáng — chữ 100% Nguyên vẹn rõ nét không đè vòng */}
              <div className="relative w-[100px] h-[100px] shrink-0 select-none">
                <svg
                  viewBox="0 0 100 100"
                  className="w-full h-full -rotate-90"
                  role="img"
                  aria-label={`Tỷ lệ tài liệu lưu hành nguyên vẹn ${activeIntegrityPct}%`}
                >
                  <defs>
                    <linearGradient id={`vault-ring-${storageRingId}`} x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#15803d" />
                      <stop offset="55%" stopColor="#10b981" />
                      <stop offset="100%" stopColor="#14b8a6" />
                    </linearGradient>
                  </defs>
                  <circle
                    cx="50"
                    cy="50"
                    r="42"
                    fill="none"
                    strokeWidth="7.5"
                    className="stroke-white/85 dark:stroke-slate-800"
                  />
                  {ringProgress > 0.2 && (
                    <circle
                      cx="50"
                      cy="50"
                      r="42"
                      pathLength={100}
                      fill="none"
                      stroke={`url(#vault-ring-${storageRingId})`}
                      strokeWidth="7.5"
                      strokeLinecap="round"
                      strokeDasharray="100 100"
                      strokeDashoffset={Math.max(0, 100 - ringProgress)}
                    />
                  )}
                </svg>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
                  <span className="text-[17px] font-extrabold tabular-nums leading-none text-slate-900 dark:text-white">
                    <RollingNumber value={activeIntegrityPct} refreshKey={refreshKey} />%
                  </span>
                  <span className="mt-1 text-[10px] font-bold leading-none text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    Nguyên vẹn
                  </span>
                </div>
              </div>
            </div>

            {/* Tầng 2: Lưới 4 ô chỉ số chi tiết có dải nhấn đỉnh & dòng ngữ cảnh */}
            <div className="grid grid-cols-2 gap-2.5">
              {/* Ô 1: Tổng số trang */}
              <div className="relative overflow-hidden rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/75 dark:bg-white/[0.025] p-3 space-y-1.5">
                <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[2.5px] bg-gradient-to-r from-emerald-700 to-teal-400" />
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Tổng số trang</span>
                  <span className="w-6 h-6 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <FileText className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="flex items-baseline gap-1 leading-none">
                  <span className="text-xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                    {data.total_pages !== null ? (
                      <RollingNumber value={data.total_pages.toLocaleString('vi-VN')} refreshKey={refreshKey} />
                    ) : (
                      '—'
                    )}
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">trang</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums leading-snug">
                  {avgPagesPerBook !== null ? `TB ~${avgPagesPerBook.toLocaleString('vi-VN')} trang/cuốn` : 'Đang đồng bộ số trang'}
                </div>
              </div>

              {/* Ô 2: Mật độ tệp số */}
              <div className="relative overflow-hidden rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/75 dark:bg-white/[0.025] p-3 space-y-1.5">
                <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[2.5px] bg-gradient-to-r from-sky-600 to-cyan-400" />
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Dung lượng TB</span>
                  <span className="w-6 h-6 rounded-lg bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0">
                    <Layers className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="flex items-baseline gap-1 leading-none">
                  <span className="text-xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                    {data.total > 0 ? formatFileSize(avgBytesPerBook) : '—'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums leading-snug">
                  {avgKbPerPage !== null ? `≈ ${avgKbPerPage} KB / trang PDF` : `${activeCategoriesCount} thể loại biên mục`}
                </div>
              </div>

              {/* Ô 3: Tổng lượt mở đọc */}
              <div className="relative overflow-hidden rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/75 dark:bg-white/[0.025] p-3 space-y-1.5">
                <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[2.5px] bg-gradient-to-r from-amber-600 to-yellow-400" />
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Tổng lượt xem</span>
                  <span className="w-6 h-6 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Eye className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="flex items-baseline gap-1 leading-none">
                  <span className="text-xl font-extrabold tabular-nums text-amber-700 dark:text-amber-400">
                    {data.total_views !== null ? (
                      <RollingNumber value={data.total_views.toLocaleString('vi-VN')} refreshKey={refreshKey} />
                    ) : (
                      '—'
                    )}
                  </span>
                  <span className="text-[11px] font-semibold text-amber-700/80 dark:text-amber-400/80">lượt</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums leading-snug">
                  {avgViewsPerBook !== null ? `TB ${avgViewsPerBook} lượt / cuốn` : 'Đang đồng bộ lượt xem'}
                </div>
              </div>

              {/* Ô 4: Thùng rác & Sạch kho */}
              <div className="relative overflow-hidden rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/75 dark:bg-white/[0.025] p-3 space-y-1.5">
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 top-0 h-[2.5px] ${
                    data.trashed > 0
                      ? 'bg-gradient-to-r from-rose-600 to-orange-400'
                      : 'bg-gradient-to-r from-slate-500 to-slate-400'
                  }`}
                />
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Thùng rác</span>
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                      data.trashed > 0
                        ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400'
                        : 'bg-slate-200/70 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="flex items-baseline gap-1 leading-none">
                  <span
                    className={`text-xl font-extrabold tabular-nums ${
                      data.trashed > 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <RollingNumber value={data.trashed} refreshKey={refreshKey} />
                  </span>
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">tài liệu</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {data.trashed === 0 ? 'Kho sạch, không tồn rác' : 'Chờ dọn dẹp hoặc khôi phục'}
                </div>
              </div>
            </div>

            {/* Tầng 3: Thanh phân bổ trạng thái lưu trữ */}
            <SegmentedStackedBar
              title="Trạng thái tài liệu:"
              unitLabel="cuốn"
              segments={[
                {
                  id: 'active',
                  label: 'Lưu hành',
                  count: data.total,
                  barClass: 'bg-emerald-600 dark:bg-emerald-500',
                  dotClass: 'bg-emerald-600 dark:bg-emerald-400',
                  textClass: 'text-emerald-700 dark:text-emerald-400',
                },
                {
                  id: 'waiting',
                  label: 'Chờ duyệt',
                  count: waiting,
                  barClass: 'bg-amber-500 dark:bg-amber-400',
                  dotClass: 'bg-amber-500 dark:bg-amber-400',
                  textClass: 'text-amber-700 dark:text-amber-400',
                },
                {
                  id: 'trashed',
                  label: 'Thùng rác',
                  count: data.trashed,
                  barClass: 'bg-rose-600 dark:bg-rose-500',
                  dotClass: 'bg-rose-600 dark:bg-rose-400',
                  textClass: 'text-rose-700 dark:text-rose-400',
                },
              ]}
            />
          </div>

          {/* Tầng 4: Chú chân tổng kết vận hành kho */}
          <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              +{data.new_30d} cuốn trong 30 ngày
            </span>
            <span className="font-medium shrink-0">{activeCategoriesCount} thể loại đang lưu trữ</span>
          </div>
        </div>
      </div>
    </div>
  );
};
