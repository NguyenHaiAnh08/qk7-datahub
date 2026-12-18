import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Award,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Eye,
  Flame,
  FolderKanban,
  Heart,
  PieChart,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { RollingNumber } from '../common/RollingNumber';
import { SegmentedTabs } from '../common/SegmentedTabs';
import { LibraryCover } from './LibraryCover';
import { LibraryAnalyticsModal, type LibraryAnalyticsTab } from './LibraryAnalyticsModal';
import { libraryService } from '../../services/libraryService';
import { formatDate } from '../../utils/dateUtils';
import { formatFileSize } from '../../utils/formatFileSize';
import type { LibraryItem, LibrarySort, LibraryStats } from '../../types/library';
import { useDeviceMode } from '../../contexts/DeviceModeContext';

export interface LibraryOverviewProps {
  stats: LibraryStats | null;
  topViewed?: LibraryItem[];
  topFavorited?: LibraryItem[];
  rankingLoading?: boolean;
  isGuest: boolean;
  touch?: boolean;
  /** Ngữ cảnh hiển thị để điều chỉnh chú thích thao tác cho khớp trang Thư viện số hoặc Tổng quan quản trị */
  mode?: 'library' | 'dashboard';
  /** Khi thay đổi (vd: bấm Làm mới trên Tổng quan quản trị), kích hoạt hiệu ứng cuộn số RollingNumber */
  refreshKey?: number | string;
  defaultShowCharts?: boolean;
  /** Nếu truyền từ bên ngoài (controlled), ẩn nút tự bật/tắt riêng để gom gọn thanh công cụ */
  showCharts?: boolean;
  selectedCategory?: string;
  onSelectCategory: (categoryId?: string) => void;
  onSelectBook?: (item: LibraryItem) => void;
  onSortBy?: (sort: LibrarySort) => void;
  onReset: () => void;
  onOpenHistory: () => void;
}

type RankTab = 'viewed' | 'favorited';

interface CategoryColorToken {
  svgStroke: string;
  bar: string;
  dot: string;
}

/** Bảng màu biên tập Quân đội QK7 cho biểu đồ tròn & thanh thể loại (không dùng tím AI) */
const CATEGORY_PALETTE: ReadonlyArray<CategoryColorToken> = [
  { svgStroke: 'stroke-emerald-700 dark:stroke-emerald-500', bar: 'bg-emerald-700 dark:bg-emerald-500', dot: 'bg-emerald-700 dark:bg-emerald-400' },
  { svgStroke: 'stroke-amber-600 dark:stroke-amber-400', bar: 'bg-amber-600 dark:bg-amber-400', dot: 'bg-amber-600 dark:bg-amber-400' },
  { svgStroke: 'stroke-sky-600 dark:stroke-sky-400', bar: 'bg-sky-600 dark:bg-sky-400', dot: 'bg-sky-600 dark:bg-sky-400' },
  { svgStroke: 'stroke-teal-700 dark:stroke-teal-400', bar: 'bg-teal-700 dark:bg-teal-400', dot: 'bg-teal-700 dark:bg-teal-400' },
  { svgStroke: 'stroke-rose-700 dark:stroke-rose-400', bar: 'bg-rose-700 dark:bg-rose-400', dot: 'bg-rose-700 dark:bg-rose-400' },
  { svgStroke: 'stroke-orange-600 dark:stroke-orange-400', bar: 'bg-orange-600 dark:bg-orange-400', dot: 'bg-orange-600 dark:bg-orange-400' },
  { svgStroke: 'stroke-green-700 dark:stroke-green-400', bar: 'bg-green-700 dark:bg-green-400', dot: 'bg-green-700 dark:bg-green-400' },
  { svgStroke: 'stroke-slate-600 dark:stroke-slate-400', bar: 'bg-slate-600 dark:bg-slate-400', dot: 'bg-slate-600 dark:bg-slate-400' },
];

const DONUT_RADIUS = 90;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

interface KpiCardProps {
  accentBar: string;
  ambientGlow: string;
  iconBg: string;
  label: string;
  icon: React.ReactNode;
  badge?: React.ReactNode;
  onClick?: () => void;
  hint?: string;
  footerLeft: React.ReactNode;
  footerRight?: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
}

const KpiCard: React.FC<KpiCardProps> = ({
  accentBar,
  ambientGlow,
  iconBg,
  label,
  icon,
  badge,
  onClick,
  hint,
  footerLeft,
  footerRight,
  extra,
  children,
}) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      title={hint}
      className={`group relative overflow-hidden text-left bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between p-4 sm:p-[18px] motion-safe:transition-all motion-safe:duration-200 ${
        onClick
          ? 'cursor-pointer hover:border-slate-300 dark:hover:border-white/[0.16] hover:shadow-[0_8px_22px_-12px_rgba(15,23,42,0.18)] dark:hover:shadow-[0_12px_28px_-14px_rgba(0,0,0,0.65)] motion-safe:hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950'
          : ''
      }`}
    >
      {/* Dải nhấn sắc thái trên đỉnh thẻ */}
      <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 h-[3px] ${accentBar}`} />
      {/* Vầng sáng tông mềm cực nhẹ góc trên phải */}
      <span aria-hidden="true" className={`pointer-events-none absolute -top-10 -right-10 w-28 h-28 rounded-full blur-2xl opacity-60 dark:opacity-35 ${ambientGlow}`} />

      <span className="relative z-10 block w-full">
        <span className="flex items-start justify-between gap-2.5 w-full">
          <span className="min-w-0 block">
            <span className="block text-[12px] font-semibold tracking-tight text-slate-600 dark:text-slate-300 truncate">
              {label}
            </span>
          </span>
          <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ring-1 ${iconBg}`}>
            {icon}
          </span>
        </span>

        <span className="mt-2.5 flex items-baseline justify-between gap-2 flex-wrap w-full">
          <span className="flex items-baseline gap-1.5 text-[28px] font-extrabold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white">
            {children}
          </span>
          {badge}
        </span>

        {extra && <span className="block mt-2.5 w-full">{extra}</span>}
      </span>

      <span className="relative z-10 w-full mt-3.5 pt-2.5 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
        <span className="truncate font-medium">{footerLeft}</span>
        {footerRight && <span className="shrink-0">{footerRight}</span>}
      </span>
    </Tag>
  );
};

const panelShell =
  'bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-4';

export const LibraryOverview: React.FC<LibraryOverviewProps> = ({
  stats,
  topViewed = [],
  topFavorited = [],
  rankingLoading = false,
  isGuest,
  touch = false,
  mode = 'library',
  refreshKey,
  defaultShowCharts = true,
  showCharts: controlledShowCharts,
  selectedCategory,
  onSelectCategory,
  onSelectBook,
  onSortBy,
  onReset,
  onOpenHistory,
}) => {
  const { deviceMode } = useDeviceMode();
  const isDashboard = mode === 'dashboard';
  const [rankTab, setRankTab] = useState<RankTab>('viewed');
  const [hoveredCategoryId, setHoveredCategoryId] = useState<string | null>(null);
  const [analyticsModalTab, setAnalyticsModalTab] = useState<LibraryAnalyticsTab | null>(null);
  const [internalShowCharts, setInternalShowCharts] = useState<boolean>(defaultShowCharts);
  const showCharts = controlledShowCharts !== undefined ? controlledShowCharts : internalShowCharts;

  const total = stats?.total ?? 0;
  const totalViews = stats?.total_views ?? 0;
  const hasCommunityPayload = Boolean(stats?.community);
  const booksViewed = stats?.books_viewed ?? topViewed.filter((b) => (b.view_count ?? 0) > 0).length;
  const unreadBooks = Math.max(0, total - booksViewed);
  const viewedCoveragePct = percent(booksViewed, total);
  const new30Days = stats?.new_30_days ?? 0;
  const standardizedCount = stats?.standardized ?? 0;
  const standardizedPct = percent(standardizedCount, total);
  const community = stats?.community ?? null;
  const totalUsers = community?.total_active_users ?? 0;
  const activeReaders = community?.active_readers ?? 0;
  const activeReaders7d = community?.active_readers_7d ?? 0;
  const adoptionPct = percent(activeReaders, totalUsers);
  const readingSessions = community?.reading_sessions ?? 0;
  const avgProgressPct = community?.avg_progress_pct ?? 0;
  const totalPagesRead = community?.total_pages_read ?? 0;
  const totalFavorites = community?.total_favorites ?? 0;
  const totalBookmarks = community?.total_bookmarks ?? 0;
  const coverageRows = stats?.category_coverage ?? [];
  const viewedCategoriesCount = coverageRows.filter((c) => c.viewed_books > 0).length;
  const canInspectReaders = Boolean(stats?.admin_analytics);
  const canOpenSystemEval = isDashboard || canInspectReaders;

  const sortedCategories = useMemo(() => {
    const raw = stats?.by_category || [];
    return [...raw]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'))
      .map((cat, idx) => ({
        ...cat,
        color: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length],
        pct: percent(cat.count, total),
      }));
  }, [stats?.by_category, total]);

  const activeCategoryCount = useMemo(
    () => sortedCategories.filter((c) => c.count > 0).length,
    [sortedCategories]
  );

  const maxCategoryCount = useMemo(
    () => Math.max(1, ...sortedCategories.map((c) => c.count)),
    [sortedCategories]
  );

  // Tính lát cắt biểu đồ tròn SVG chạy hoàn toàn offline
  const donutSlices = useMemo(() => {
    const positive = sortedCategories.filter((c) => c.count > 0);
    if (!positive.length || total <= 0) return [];
    const gap = positive.length > 1 ? 2.6 : 0;
    let offset = 0;
    return positive.map((cat) => {
      const rawLen = (cat.count / total) * DONUT_CIRCUMFERENCE;
      const dashLen = positive.length === 1 ? DONUT_CIRCUMFERENCE : Math.max(2.5, rawLen - gap);
      const slice = {
        ...cat,
        dashLen,
        dashOffset: -offset,
      };
      offset += rawLen;
      return slice;
    });
  }, [sortedCategories, total]);

  const focusedCategoryId = hoveredCategoryId ?? selectedCategory ?? null;
  const focusedCategory = useMemo(
    () => (focusedCategoryId ? sortedCategories.find((c) => c.category_id === focusedCategoryId) ?? null : null),
    [focusedCategoryId, sortedCategories]
  );

  const rankedItems = useMemo(() => {
    const source = rankTab === 'viewed' ? topViewed : topFavorited;
    return source
      .filter((item) => (rankTab === 'viewed' ? (item.view_count ?? 0) > 0 : (item.favorite_count ?? 0) > 0))
      .slice(0, 5);
  }, [rankTab, topViewed, topFavorited]);

  const maxRankedMetric = useMemo(() => {
    if (!rankedItems.length) return 1;
    return Math.max(
      1,
      ...rankedItems.map((it) => (rankTab === 'viewed' ? (it.view_count ?? 0) : (it.favorite_count ?? 0)))
    );
  }, [rankedItems, rankTab]);

  const handleSortClick = (targetSort: LibrarySort) => {
    onSortBy?.(targetSort);
  };

  return (
    <div className="space-y-4">
      {/* ── HÀNG 1: 4 THẺ KPI TỔNG QUAN (KHÔNG CÒN KPI THEO ĐƠN VỊ) ── */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${deviceMode === 'ipad' ? '' : 'xl:grid-cols-4'} gap-3.5`}>
        {/* KPI 1: Kho tài liệu thư viện */}
        <KpiCard
          accentBar="bg-gradient-to-r from-emerald-800 via-emerald-600 to-teal-500 dark:from-emerald-500 dark:via-emerald-400 dark:to-teal-400"
          ambientGlow="bg-emerald-500/20"
          iconBg="bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-600/15 dark:ring-emerald-400/25"
          label="Kho tài liệu thư viện"
          icon={<FolderKanban className="w-[18px] h-[18px]" />}
          onClick={onReset}
          hint={isDashboard ? 'Mở toàn bộ Thư viện số' : 'Bỏ mọi bộ lọc và xem toàn bộ thư viện'}
          badge={
            new30Days > 0 ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25">
                <Sparkles className="w-3 h-3" />+{new30Days} mới
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">
                Công khai
              </span>
            )
          }
          footerLeft={`Dung lượng: ${formatFileSize(stats?.total_bytes ?? 0)}`}
          footerRight={
            <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400 group-hover:underline">
              {isDashboard ? 'Mở thư viện' : 'Xem tất cả'}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          }
        >
          <RollingNumber value={total} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">cuốn</span>
        </KpiCard>

        {/* KPI 2: Lượt mở đọc trực tuyến — thanh độ phủ có nhãn rõ + mở đánh giá toàn diện cho Admin */}
        <KpiCard
          accentBar="bg-gradient-to-r from-amber-600 via-amber-500 to-yellow-400 dark:from-amber-500 dark:via-amber-400 dark:to-yellow-300"
          ambientGlow="bg-amber-500/20"
          iconBg="bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-600/20 dark:ring-amber-400/25"
          label="Lượt mở đọc trực tuyến"
          icon={<Flame className="w-[18px] h-[18px]" />}
          onClick={
            canOpenSystemEval
              ? () => setAnalyticsModalTab('coverage')
              : onSortBy
                ? () => handleSortClick('most_viewed')
                : undefined
          }
          hint={
            canOpenSystemEval
              ? 'Bấm để mở báo cáo đánh giá độ phủ kho sách & xu hướng 7 ngày'
              : 'Cuộn xuống kệ sách và xếp theo lượt đọc nhiều nhất'
          }
          badge={
            booksViewed > 0 ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-amber-50 text-amber-800 ring-1 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25">
                {viewedCoveragePct}% kho đã đọc
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">
                Chưa có lượt mở
              </span>
            )
          }
          extra={
            <span className="block space-y-1.5">
              <span className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                <span className="font-medium text-slate-500 dark:text-slate-400">Độ phủ đầu sách đã mở</span>
                <span className="font-bold text-amber-800 dark:text-amber-300">
                  {booksViewed}/{total} cuốn ({viewedCoveragePct}%)
                </span>
              </span>
              <span
                className="block w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                role="progressbar"
                aria-valuenow={viewedCoveragePct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Độ phủ đầu sách đã được mở đọc"
              >
                <span
                  className="block h-full rounded-full bg-gradient-to-r from-amber-600 to-amber-400 dark:from-amber-500 dark:to-amber-300 motion-safe:transition-[width] motion-safe:duration-500"
                  style={{ width: `${viewedCoveragePct}%` }}
                />
              </span>
            </span>
          }
          footerLeft={
            coverageRows.length > 0
              ? `${unreadBooks} cuốn chưa mở • ${viewedCategoriesCount}/${coverageRows.length} nhóm có đọc`
              : `${unreadBooks} cuốn chưa có lượt mở`
          }
          footerRight={
            canOpenSystemEval ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700 dark:text-amber-400 group-hover:underline">
                Đánh giá kho
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            ) : onSortBy ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700 dark:text-amber-400 group-hover:underline">
                Đọc nhiều
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            ) : undefined
          }
        >
          <RollingNumber value={totalViews} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">lượt đọc</span>
        </KpiCard>

        {/* KPI 3: Độc giả khai thác thư viện — tỷ lệ tham gia / tổng quân nhân + kết quả đọc + chi tiết Admin */}
        <KpiCard
          accentBar="bg-gradient-to-r from-sky-700 via-sky-500 to-cyan-400 dark:from-sky-500 dark:via-sky-400 dark:to-cyan-300"
          ambientGlow="bg-sky-500/20"
          iconBg="bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-sky-600/20 dark:ring-sky-400/25"
          label="Độc giả khai thác thư viện"
          icon={<Users className="w-[18px] h-[18px]" />}
          onClick={
            canInspectReaders
              ? () => setAnalyticsModalTab('readers')
              : !isGuest
                ? onOpenHistory
                : undefined
          }
          hint={
            canInspectReaders
              ? 'Bấm để xem bảng chi tiết từng độc giả (số cuốn mở, tiến độ đọc sâu, trang đọc)'
              : isGuest
                ? 'Tỷ lệ quân nhân đang khai thác Thư viện số'
                : 'Bấm để mở Tủ sách cá nhân của bạn'
          }
          badge={
            stats && !hasCommunityPayload ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 ring-1 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300">
                Cần restart BE
              </span>
            ) : totalUsers > 0 ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-sky-50 text-sky-800 ring-1 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25">
                {adoptionPct}% tham gia
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">
                {readingSessions} phiên đọc
              </span>
            )
          }
          extra={
            <span className="block space-y-1.5">
              <span className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                <span className="font-medium text-slate-500 dark:text-slate-400">
                  {activeReaders7d > 0 ? `${activeReaders7d} hoạt động / 7 ngày` : 'Tỷ lệ quân nhân khai thác'}
                </span>
                <span className="font-bold text-sky-700 dark:text-sky-300">
                  Tiến trình TB {avgProgressPct}%
                </span>
              </span>
              <span
                className="block w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                role="progressbar"
                aria-valuenow={adoptionPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Tỷ lệ tài khoản quân nhân đang khai thác thư viện"
              >
                <span
                  className="block h-full rounded-full bg-gradient-to-r from-sky-600 to-cyan-400 dark:from-sky-500 dark:to-cyan-300 motion-safe:transition-[width] motion-safe:duration-500"
                  style={{ width: `${adoptionPct}%` }}
                />
              </span>
            </span>
          }
          footerLeft={
            hasCommunityPayload
              ? `${readingSessions} phiên • ${totalPagesRead.toLocaleString('vi-VN')} trang • ${totalFavorites} thích · ${totalBookmarks} kẹp`
              : 'Khởi động lại Backend :8000 để đồng bộ'
          }
          footerRight={
            canInspectReaders ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-sky-700 dark:text-sky-400 group-hover:underline">
                Chi tiết độc giả
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            ) : !isGuest ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-sky-700 dark:text-sky-400 group-hover:underline">
                Tủ của tôi
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            ) : undefined
          }
        >
          {stats && !hasCommunityPayload ? (
            <span className="text-slate-400">—</span>
          ) : (
            <>
              <RollingNumber value={activeReaders} refreshKey={refreshKey} />
              {totalUsers > 0 ? (
                <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">
                  /{totalUsers} quân nhân
                </span>
              ) : (
                <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">độc giả</span>
              )}
            </>
          )}
        </KpiCard>

        {/* KPI 4: Chất lượng biên mục (có thanh tiến độ & nhãn rõ đồng bộ) */}
        <KpiCard
          accentBar="bg-gradient-to-r from-teal-700 via-teal-500 to-emerald-400 dark:from-teal-500 dark:via-teal-400 dark:to-emerald-300"
          ambientGlow="bg-teal-500/20"
          iconBg="bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 ring-teal-600/20 dark:ring-teal-400/25"
          label="Chất lượng biên mục"
          icon={<ShieldCheck className="w-[18px] h-[18px]" />}
          hint="Tỷ lệ tài liệu đã điền đủ tác giả, đơn vị quản lý và năm xuất bản"
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-teal-50 text-teal-800 ring-1 ring-teal-600/20 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-400/25">
              {standardizedCount}/{total} chuẩn
            </span>
          }
          extra={
            <span className="block space-y-1.5">
              <span className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                <span className="font-medium text-slate-500 dark:text-slate-400">Đủ tác giả, đơn vị, năm</span>
                <span className="font-bold text-teal-700 dark:text-teal-300">{standardizedPct}%</span>
              </span>
              <span
                className="block w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                role="progressbar"
                aria-valuenow={standardizedPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Tỷ lệ chuẩn hóa biên mục"
              >
                <span
                  className="block h-full rounded-full bg-gradient-to-r from-teal-600 to-emerald-500 dark:from-teal-400 dark:to-emerald-400 motion-safe:transition-[width] motion-safe:duration-500"
                  style={{ width: `${standardizedPct}%` }}
                />
              </span>
            </span>
          }
          footerLeft={`Cập nhật cuối: ${stats?.latest_at ? formatDate(stats.latest_at) : 'chưa có dữ liệu'}`}
        >
          <RollingNumber value={standardizedPct} refreshKey={refreshKey} />
          <span className="text-lg font-bold text-teal-700 dark:text-teal-400">%</span>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">đủ thông tin</span>
        </KpiCard>
      </div>

      {/* Nút thu gọn / mở rộng biểu đồ (chỉ hiện ở chế độ uncontrolled) */}
      {controlledShowCharts === undefined && (
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={() => setInternalShowCharts((v) => !v)}
            aria-expanded={showCharts}
            className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-white/[0.04] text-xs font-semibold text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            {showCharts ? 'Thu gọn biểu đồ phân tích' : 'Xem cơ cấu thể loại & xếp hạng nổi bật'}
            {showCharts ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      )}

      {/* ── HÀNG 2: 2 KHUNG PHÂN TÍCH CÂN BẰNG (THỂ LOẠI DONUT + XẾP HẠNG NỔI BẬT) ── */}
      {showCharts && (
        <div className={`grid grid-cols-1 ${deviceMode === 'ipad' ? '' : 'lg:grid-cols-12'} gap-4`}>
          {/* PANEL TRÁI (6 CỘT): CƠ CẤU THEO THỂ LOẠI (SVG DONUT + THANH LỌC) */}
          <section className={`${deviceMode === 'ipad' ? '' : 'lg:col-span-6'} ${panelShell} min-w-0`} aria-label="Cơ cấu thư viện theo thể loại">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/15 dark:ring-emerald-400/25 flex items-center justify-center shrink-0">
                    <PieChart className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                      Cơ cấu theo thể loại
                    </h2>
                    <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                      Tỷ trọng tài liệu theo danh mục biên mục
                    </p>
                  </div>
                </div>

                {selectedCategory ? (
                  <button
                    type="button"
                    onClick={() => onSelectCategory(undefined)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 hover:bg-emerald-100 ring-1 ring-emerald-600/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25 transition-colors cursor-pointer shrink-0"
                    title="Bỏ lọc thể loại hiện tại"
                  >
                    Đang lọc
                    <X className="w-3 h-3" />
                  </button>
                ) : (
                  <span className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {activeCategoryCount} nhóm có sách
                  </span>
                )}
              </div>

              {sortedCategories.length > 0 ? (
                <div className="qk7-cq w-full">
                  <div className="qk7-donut-grid">
                    {/* Biểu đồ Donut SVG nội bộ 100% offline — tự chuyển 2 cột ngang khi khung >= 460px */}
                    <div className="relative mx-auto qk7-donut-ring shrink-0 select-none">
                    <svg
                      viewBox="0 0 220 220"
                      className="w-full h-full overflow-visible"
                      role="img"
                      aria-label={`Biểu đồ tỷ trọng ${sortedCategories.length} thể loại trong tổng số ${total} tài liệu`}
                    >
                      <circle
                        cx="110"
                        cy="110"
                        r={DONUT_RADIUS}
                        fill="none"
                        strokeWidth={16}
                        className="stroke-slate-100 dark:stroke-slate-800/90"
                      />
                      <g transform="rotate(-90 110 110)">
                        {donutSlices.map((slice) => {
                          const isActive = focusedCategoryId === slice.category_id;
                          const isDimmed = Boolean(focusedCategoryId) && !isActive;
                          return (
                            <circle
                              key={slice.category_id}
                              cx="110"
                              cy="110"
                              r={DONUT_RADIUS}
                              fill="none"
                              strokeWidth={isActive ? 20 : 16}
                              strokeDasharray={`${slice.dashLen} ${DONUT_CIRCUMFERENCE - slice.dashLen}`}
                              strokeDashoffset={slice.dashOffset}
                              strokeLinecap="butt"
                              className={`${slice.color.svgStroke} cursor-pointer motion-safe:transition-[stroke-width,opacity] motion-safe:duration-200 ${
                                isDimmed ? 'opacity-35' : 'opacity-100'
                              }`}
                              onMouseEnter={() => setHoveredCategoryId(slice.category_id)}
                              onMouseLeave={() => setHoveredCategoryId(null)}
                              onClick={() =>
                                onSelectCategory(selectedCategory === slice.category_id ? undefined : slice.category_id)
                              }
                            >
                              <title>{`${slice.name}: ${slice.count} tài liệu (${slice.pct}%)`}</title>
                            </circle>
                          );
                        })}
                      </g>
                    </svg>

                    {/* Chỉ số trung tâm nằm gọn trong lỗ vòng — 1 hàng sắc nét, không đè nét vẽ */}
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-[34px]">
                      {focusedCategory ? (
                        <>
                          <span className="text-[28px] font-extrabold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white">
                            {focusedCategory.pct}%
                          </span>
                          <span className="mt-1.5 block max-w-full text-[11px] font-bold text-slate-700 dark:text-slate-200 leading-snug line-clamp-2 break-words">
                            <span
                              aria-hidden="true"
                              className={`inline-block w-2 h-2 rounded-full mr-1.5 align-middle -mt-0.5 ${focusedCategory.color.dot}`}
                            />
                            {focusedCategory.name}
                          </span>
                          <span className="mt-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                            {focusedCategory.count} tài liệu
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-[32px] font-extrabold tracking-tight tabular-nums leading-none text-slate-900 dark:text-white">
                            <RollingNumber value={total} refreshKey={refreshKey} />
                          </span>
                          <span className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                            tài liệu
                          </span>
                          <span className="mt-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight">
                            {sortedCategories.length} thể loại
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Danh sách thể loại bấm để lọc trực tiếp */}
                  <div className="space-y-1.5 w-full min-w-0 max-h-[256px] overflow-y-auto pr-1">
                    {sortedCategories.map((cat) => {
                      const isSelected = selectedCategory === cat.category_id;
                      const isHovered = hoveredCategoryId === cat.category_id;
                      return (
                        <button
                          key={cat.category_id}
                          type="button"
                          aria-pressed={isSelected}
                          onMouseEnter={() => setHoveredCategoryId(cat.category_id)}
                          onMouseLeave={() => setHoveredCategoryId(null)}
                          onFocus={() => setHoveredCategoryId(cat.category_id)}
                          onBlur={() => setHoveredCategoryId(null)}
                          onClick={() => onSelectCategory(isSelected ? undefined : cat.category_id)}
                          className={`w-full text-left px-2.5 ${touch ? 'py-2.5 min-h-[44px]' : 'py-2'} rounded-xl border cursor-pointer motion-safe:transition-all motion-safe:duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                            isSelected
                              ? 'border-emerald-600 bg-emerald-50/90 dark:bg-emerald-500/15 dark:border-emerald-400/70'
                              : isHovered
                                ? 'border-slate-200 dark:border-white/[0.14] bg-slate-50 dark:bg-white/[0.04]'
                                : 'border-transparent bg-slate-50/60 dark:bg-white/[0.02] hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                          }`}
                        >
                          <span className="flex items-center justify-between gap-2 text-xs mb-1.5 w-full">
                            <span className="flex items-center gap-2 min-w-0">
                              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${cat.color.dot}`} />
                              <span
                                className={`truncate ${
                                  isSelected
                                    ? 'font-bold text-emerald-900 dark:text-emerald-200'
                                    : 'font-semibold text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {cat.name}
                              </span>
                            </span>
                            <span className="tabular-nums shrink-0 font-bold text-slate-900 dark:text-white">
                              {cat.count}
                              <span className="ml-1 font-medium text-slate-400 dark:text-slate-500">
                                ({cat.pct}%)
                              </span>
                            </span>
                          </span>
                          <span className="block w-full h-1.5 rounded-full bg-slate-200/75 dark:bg-slate-800 overflow-hidden">
                            {cat.count > 0 && (
                              <span
                                className={`block h-full rounded-full ${cat.color.bar} motion-safe:transition-[width] motion-safe:duration-300`}
                                style={{ width: `${Math.max(4, (cat.count / maxCategoryCount) * 100)}%` }}
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                </div>
              ) : (
                <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  Chưa có dữ liệu thể loại tài liệu.
                </div>
              )}
            </div>

            <p className="text-[11.5px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
              {isDashboard
                ? 'Bấm vào lát biểu đồ hoặc tên thể loại để mở lọc trực tiếp trên Thư viện số.'
                : 'Bấm vào lát biểu đồ hoặc tên thể loại để lọc nhanh kệ sách bên dưới.'}
            </p>
          </section>

          {/* PANEL PHẢI (6 CỘT): BẢNG XẾP HẠNG TÀI LIỆU NỔI BẬT (THAY PHÂN BỔ ĐƠN VỊ & NĂM XUẤT BẢN) */}
          <section className={`${deviceMode === 'ipad' ? '' : 'lg:col-span-6'} ${panelShell} min-w-0`} aria-label="Bảng xếp hạng tài liệu nổi bật">
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap pb-3 border-b border-slate-100 dark:border-white/[0.06]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ring-1 ${
                      rankTab === 'viewed'
                        ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-600/20 dark:ring-amber-400/25'
                        : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-rose-600/20 dark:ring-rose-400/25'
                    }`}
                  >
                    {rankTab === 'viewed' ? <Award className="w-4 h-4" /> : <Heart className="w-4 h-4" />}
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                      Tài liệu nổi bật
                    </h2>
                    <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                      Top 5 cuốn sách được quan tâm cao nhất
                    </p>
                  </div>
                </div>

                <SegmentedTabs<RankTab>
                  ariaLabel="Chuyển bảng xếp hạng đọc nhiều và yêu thích"
                  size="xs"
                  value={rankTab}
                  onChange={setRankTab}
                  items={[
                    { value: 'viewed', label: 'Đọc nhiều nhất', activeTone: 'amber' },
                    { value: 'favorited', label: 'Yêu thích nhất', activeTone: 'danger' },
                  ]}
                />
              </div>

              {rankingLoading && !rankedItems.length ? (
                <div className="space-y-2" aria-busy="true">
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <div
                      key={idx}
                      className="h-[52px] rounded-xl bg-slate-100/90 dark:bg-white/[0.04] motion-safe:animate-pulse"
                    />
                  ))}
                </div>
              ) : rankedItems.length > 0 ? (
                <div className="space-y-2">
                  {rankedItems.map((item, idx) => {
                    const metric = rankTab === 'viewed' ? (item.view_count ?? 0) : (item.favorite_count ?? 0);
                    const barPct = Math.max(8, Math.round((metric / maxRankedMetric) * 100));
                    const rankBadgeClass =
                      idx === 0
                        ? 'bg-amber-500 text-white shadow-sm'
                        : idx === 1
                          ? 'bg-slate-600 dark:bg-slate-500 text-white'
                          : idx === 2
                            ? 'bg-amber-800/90 dark:bg-amber-700 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300';

                    return (
                      <button
                        key={item.file_id}
                        type="button"
                        onClick={() => onSelectBook?.(item)}
                        title={`Xem chi tiết: ${item.title}`}
                        className={`group w-full text-left flex items-center gap-3 px-2.5 ${touch ? 'py-2.5 min-h-[54px]' : 'py-2'} rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/55 dark:bg-white/[0.02] hover:bg-slate-50 dark:hover:bg-white/[0.05] hover:border-slate-200 dark:hover:border-white/[0.14] cursor-pointer motion-safe:transition-all motion-safe:duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600`}
                      >
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-extrabold tabular-nums shrink-0 ${rankBadgeClass}`}
                          aria-label={`Hạng ${idx + 1}`}
                        >
                          {idx + 1}
                        </span>

                        <LibraryCover
                          url={libraryService.coverUrl(item.file_id, item.cover_version)}
                          alt={item.title}
                          className="w-7 h-10 !rounded-[4px]"
                        />

                        <span className="min-w-0 flex-1 block">
                          <span className="flex items-center justify-between gap-2 w-full">
                            <span className="text-[12.5px] font-bold text-slate-900 dark:text-slate-100 truncate group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
                              {item.title}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 shrink-0 text-xs font-extrabold tabular-nums ${
                                rankTab === 'viewed'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {rankTab === 'viewed' ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <Heart className="w-3.5 h-3.5 fill-current" />
                              )}
                              {metric}
                            </span>
                          </span>

                          <span className="mt-1 flex items-center gap-2 w-full">
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[55%]">
                              {item.category_name || 'Thư viện số'}
                              {item.author ? ` · ${item.author}` : ''}
                            </span>
                            <span className="flex-1 h-1.5 rounded-full bg-slate-200/75 dark:bg-slate-800 overflow-hidden">
                              <span
                                className={`block h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300 ${
                                  rankTab === 'viewed'
                                    ? 'bg-gradient-to-r from-amber-600 to-amber-400 dark:from-amber-500 dark:to-amber-300'
                                    : 'bg-gradient-to-r from-rose-700 to-rose-500 dark:from-rose-500 dark:to-rose-400'
                                }`}
                                style={{ width: `${barPct}%` }}
                              />
                            </span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="py-10 px-4 rounded-xl border border-dashed border-slate-200 dark:border-white/[0.08] bg-slate-50/50 dark:bg-white/[0.015] text-center space-y-2">
                  <div className="w-10 h-10 mx-auto rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-400 dark:text-slate-500 flex items-center justify-center">
                    {rankTab === 'viewed' ? <Eye className="w-5 h-5" /> : <Heart className="w-5 h-5" />}
                  </div>
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    {rankTab === 'viewed'
                      ? 'Chưa có lượt đọc trực tuyến nào được ghi nhận'
                      : 'Chưa có tài liệu nào được đánh dấu yêu thích'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                    {rankTab === 'viewed'
                      ? 'Mở đọc trực tuyến một tài liệu bất kỳ để xuất hiện trên bảng xếp hạng.'
                      : 'Bấm biểu tượng trái tim trên cuốn sách yêu thích để đưa vào danh sách nổi bật.'}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-slate-100 dark:border-white/[0.06] text-[11.5px] text-slate-500 dark:text-slate-400">
              <span>
                {isDashboard
                  ? 'Bấm một cuốn sách để mở chi tiết trên Thư viện số.'
                  : 'Bấm một cuốn sách để mở chi tiết ngay.'}
              </span>
              {onSortBy && (
                <button
                  type="button"
                  onClick={() => handleSortClick(rankTab === 'viewed' ? 'most_viewed' : 'most_favorited')}
                  className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {isDashboard ? 'Mở trên Thư viện số' : 'Sắp xếp kệ theo mục này'}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      <LibraryAnalyticsModal
        open={analyticsModalTab !== null}
        initialTab={analyticsModalTab ?? 'readers'}
        stats={stats}
        onClose={() => setAnalyticsModalTab(null)}
        onSelectCategory={onSelectCategory}
        onSortBy={onSortBy}
      />
    </div>
  );
};

export default LibraryOverview;
