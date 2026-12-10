import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from 'antd';
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  BookOpenCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Heart,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { LibraryCover } from './LibraryCover';
import { CompactDownloadButton } from '../common/CompactDownloadButton';
import { HeartBurstButton } from '../common/HeartBurstButton';
import { TacticalEmptyState } from '../common/TacticalEmptyState';
import { usePageTransition } from '../common/PageTransitionStage';
import { FilterReflowCount, useFilterReflow } from '../common/FilterReflowGallery';
import { libraryService } from '../../services/libraryService';
import { isNewLibraryBook } from '../../utils/libraryPreview';
import type { LibraryCategory, LibraryItem, LibraryReadingItem, LibrarySort } from '../../types/library';

/**
 * Điều hướng ngang theo từng trang hiển thị bằng nút Trái / Phải (ẩn thanh cuộn ngang đáy, vẫn hỗ trợ vuốt tay trên iPad)
 */
function useHorizontalPager(itemCount: number, stepGapPx = 12) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [navState, setNavState] = useState({ canPrev: false, canNext: false, hasOverflow: false });

  const sync = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const hasOverflow = maxScroll > 4;
    const canPrev = el.scrollLeft > 4;
    const canNext = el.scrollLeft < maxScroll - 4;
    setNavState((prev) =>
      prev.canPrev === canPrev && prev.canNext === canNext && prev.hasOverflow === hasOverflow
        ? prev
        : { canPrev, canNext, hasOverflow }
    );
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    sync();
    const raf = requestAnimationFrame(sync);
    el.addEventListener('scroll', sync, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(sync);
      ro.observe(el);
    } else {
      window.addEventListener('resize', sync);
    }
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', sync);
      if (ro) ro.disconnect();
      else window.removeEventListener('resize', sync);
    };
  }, [sync, itemCount]);

  const step = useCallback(
    (dir: -1 | 1, overlapPx = 0) => {
      const el = trackRef.current;
      if (!el) return;
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const delta = Math.max(180, el.clientWidth + stepGapPx - overlapPx);
      el.scrollBy({ left: dir * delta, behavior: reduced ? 'auto' : 'smooth' });
    },
    [stepGapPx]
  );

  return { trackRef, ...navState, step };
}

export interface LibraryCategoryShelfProps {
  categories: LibraryCategory[];
  totalCount: number;
  showingCount?: number;
  selectedCategory?: string;
  favoriteOnly?: boolean;
  favoriteCount?: number | null;
  touch?: boolean;
  onSelect: (categoryId?: string) => void;
  onToggleFavoriteOnly?: () => void;
}

/**
 * Dải chip lọc thể loại 1 chạm + bộ lọc Yêu thích ngay trên kệ sách:
 * - Ghim cố định "Tất cả" và "Yêu thích" ở đầu thanh để không bao giờ bị che/cắt khuất
 * - Chia cụm chip thể loại thành từng trang gọn (5 nút/trang trên Desktop, 3 trên Tablet, 2 trên Mobile) chuyển bằng nút ‹ / › để không bao giờ bị nút điều hướng che hoặc cắt nửa chữ
 */
export const LibraryCategoryShelf: React.FC<LibraryCategoryShelfProps> = ({
  categories,
  totalCount,
  showingCount,
  selectedCategory,
  favoriteOnly = false,
  favoriteCount,
  touch = false,
  onSelect,
  onToggleFavoriteOnly,
}) => {
  const activeOnly = useMemo(
    () =>
      categories
        .filter((c) => c.active !== false)
        .sort((a, b) => {
          const aHas = a.item_count > 0 ? 1 : 0;
          const bHas = b.item_count > 0 ? 1 : 0;
          if (aHas !== bHas) return bHas - aHas;
          return (a.sort_order ?? 100) - (b.sort_order ?? 100);
        }),
    [categories]
  );

  const slotRef = useRef<HTMLDivElement | null>(null);
  const [perPage, setPerPage] = useState(5);
  const [chipPage, setChipPage] = useState(0);

  useEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      const next = w >= 760 ? 5 : w >= 470 ? 3 : 2;
      setPerPage((prev) => (prev === next ? prev : next));
    };
    update();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(update);
      ro.observe(el);
    } else {
      window.addEventListener('resize', update);
    }
    return () => {
      if (ro) ro.disconnect();
      else window.removeEventListener('resize', update);
    };
  }, [activeOnly.length]);

  const totalPages = Math.max(1, Math.ceil(activeOnly.length / perPage));
  const safePage = Math.min(chipPage, totalPages - 1);

  useEffect(() => {
    if (!selectedCategory) return;
    const idx = activeOnly.findIndex((c) => c.category_id === selectedCategory);
    if (idx >= 0) {
      const targetPage = Math.floor(idx / perPage);
      setChipPage((prev) => (prev === targetPage ? prev : targetPage));
    }
  }, [selectedCategory, activeOnly, perPage]);

  if (!categories.length || (!activeOnly.length && !onToggleFavoriteOnly)) return null;

  const visibleCategories = activeOnly.slice(safePage * perPage, safePage * perPage + perPage);
  const chipHeight = touch ? 'min-h-[42px] px-3.5 text-[13px]' : 'h-8 px-3 text-xs';
  const navBtnClass = `shrink-0 inline-flex items-center justify-center rounded-full border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 shadow-xs transition-all duration-150 cursor-pointer hover:border-emerald-600/50 hover:text-emerald-800 dark:hover:text-emerald-400 hover:bg-emerald-50/60 dark:hover:bg-emerald-500/10 active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:border-slate-200 dark:disabled:hover:border-white/10 disabled:hover:bg-white dark:disabled:hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 ${
    touch ? 'w-10 h-10' : 'w-8 h-8'
  }`;
  const isAllActive = !selectedCategory && !favoriteOnly;

  return (
    <div
      className="px-3 py-2.5 border-b border-slate-200/80 dark:border-white/[0.06] bg-slate-50/90 dark:bg-slate-900/50 flex items-center gap-2"
      role="tablist"
      aria-label="Lọc nhanh theo thể loại sách"
    >
      {/* Nhóm lọc chính ghim cố định bên trái: luôn hiện trọn vẹn "Tất cả" và "Yêu thích", không bao giờ bị che */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          role="tab"
          aria-selected={isAllActive}
          onClick={() => {
            if (favoriteOnly) onToggleFavoriteOnly?.();
            onSelect(undefined);
          }}
          className={`${chipHeight} shrink-0 inline-flex items-center gap-1.5 rounded-full font-semibold transition-all duration-150 cursor-pointer border ${
            isAllActive
              ? 'bg-emerald-800 dark:bg-emerald-600 text-white border-emerald-800 dark:border-emerald-600 shadow-xs'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:border-emerald-600/50 hover:text-emerald-800 dark:hover:text-emerald-400'
          }`}
        >
          <span>Tất cả</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-bold tabular-nums ${
              isAllActive
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 dark:bg-white/[0.08] text-slate-500 dark:text-slate-400'
            }`}
          >
            {totalCount}
          </span>
        </button>

        {onToggleFavoriteOnly && (
          <button
            type="button"
            role="tab"
            aria-selected={favoriteOnly}
            onClick={onToggleFavoriteOnly}
            className={`${chipHeight} shrink-0 inline-flex items-center gap-1.5 rounded-full font-semibold transition-all duration-150 cursor-pointer border ${
              favoriteOnly
                ? 'bg-rose-700 dark:bg-rose-600 text-white border-rose-700 dark:border-rose-600 shadow-xs'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:border-rose-500/50 hover:text-rose-700 dark:hover:text-rose-400'
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${favoriteOnly ? 'fill-white text-white' : 'text-rose-600 dark:text-rose-400'}`} />
            <span>Yêu thích</span>
            {typeof favoriteCount === 'number' && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-bold tabular-nums ${
                  favoriteOnly
                    ? 'bg-white/20 text-white'
                    : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                }`}
              >
                {favoriteCount}
              </span>
            )}
          </button>
        )}
      </div>

      {activeOnly.length > 0 && (
        <>
          <div className="h-5 w-px bg-slate-200 dark:bg-white/10 shrink-0" aria-hidden="true" />

          {totalPages > 1 && (
            <button
              type="button"
              onClick={() => setChipPage(Math.max(0, safePage - 1))}
              disabled={safePage <= 0}
              aria-label="Xem nhóm thể loại trước"
              title="Sang trái"
              className={navBtnClass}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}

          <div
            ref={slotRef}
            className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {visibleCategories.map((cat) => {
              const active = selectedCategory === cat.category_id;
              const muted = cat.item_count === 0 && !active;
              return (
                <button
                  key={cat.category_id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelect(active ? undefined : cat.category_id)}
                  className={`${chipHeight} shrink-0 inline-flex items-center gap-1.5 rounded-full font-semibold transition-all duration-150 cursor-pointer border ${
                    active
                      ? 'bg-emerald-800 dark:bg-emerald-600 text-white border-emerald-800 dark:border-emerald-600 shadow-xs'
                      : muted
                        ? 'bg-white/70 dark:bg-slate-900/50 text-slate-400 dark:text-slate-500 border-slate-200/70 dark:border-white/[0.06] hover:border-emerald-600/40 hover:text-slate-700 dark:hover:text-slate-300'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/10 hover:border-emerald-600/50 hover:text-emerald-800 dark:hover:text-emerald-400'
                  }`}
                >
                  <span className="whitespace-nowrap">{cat.name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-bold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 dark:bg-white/[0.08] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {cat.item_count}
                  </span>
                </button>
              );
            })}
          </div>

          {totalPages > 1 && (
            <button
              type="button"
              onClick={() => setChipPage(Math.min(totalPages - 1, safePage + 1))}
              disabled={safePage >= totalPages - 1}
              aria-label="Xem nhóm thể loại tiếp theo"
              title="Sang phải"
              className={navBtnClass}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </>
      )}

      {typeof showingCount === 'number' && (
        <div className="u292 hidden md:flex items-center pl-2 border-l border-slate-200 dark:border-white/10 shrink-0">
          <FilterReflowCount count={showingCount} prefix="Hiển thị" suffix="cuốn" />
        </div>
      )}
    </div>
  );
};

export interface LibraryShelfGridProps {
  items: LibraryItem[];
  loading: boolean;
  /** Đang tải trang mới trong lúc giữ sách cũ để chạy hiệu ứng sóng Lucian #043 */
  fetching?: boolean;
  page?: number;
  /** Trang đích người dùng vừa bấm (phục vụ pha trượt đi trước khi trang mới xuất hiện) */
  pendingPage?: number;
  /** Khóa ngữ cảnh lọc/sắp xếp để kích hoạt hiệu ứng sóng khi đổi thể loại */
  transitionKey?: string | number;
  activeSort?: LibrarySort;
  touch?: boolean;
  readingByFileId?: Map<string, LibraryReadingItem>;
  emptyTitle: string;
  emptyDescription: string;
  onClearFilters?: () => void;
  /** Bấm vào thẻ sách → Mở cửa sổ chi tiết sách */
  onSelect: (item: LibraryItem) => void;
  /** Bấm nút "Đọc ngay" → Mở thẳng Phòng đọc 3D */
  onRead: (item: LibraryItem, startPage?: number) => void;
  onToggleFavorite?: (item: LibraryItem) => void;
  onDownload?: (item: LibraryItem, signal?: AbortSignal) => Promise<(() => void) | void>;
  onEdit?: (item: LibraryItem) => void;
  onDelete?: (item: LibraryItem) => void;
  /** Thẻ gợi ý thêm sách mới khi kho còn ít (< 5 cuốn) dành cho cán bộ có quyền LIB_UPLOAD */
  onUpload?: () => void;
}

/**
 * Kệ sách bìa lớn dạng lưới chuẩn 5 cuốn / hàng ngang (tối đa 30 cuốn = 6 hàng / trang)
 * Bề mặt phân tầng theo hệ màu Quân đội QK7, hỗ trợ Tem MỚI trên bìa và chuyển cảnh trang mượt
 */
export const LibraryShelfGrid: React.FC<LibraryShelfGridProps> = ({
  items,
  loading,
  fetching = false,
  page = 1,
  pendingPage,
  transitionKey,
  activeSort = 'newest',
  touch = false,
  readingByFileId,
  emptyTitle,
  emptyDescription,
  onClearFilters,
  onSelect,
  onRead,
  onToggleFavorite,
  onDownload,
  onEdit,
  onDelete,
  onUpload,
}) => {
  const gridRef = usePageTransition<HTMLDivElement>(page, {
    cols: touch ? 3 : 5,
    mode: 'grid',
    pendingPage,
    fetching,
  });

  // Lucian #292 Filter-and-reflow khi đổi thể loại / yêu thích / sắp xếp (cùng trang, không tranh chấp với sóng chuyển trang #043)
  const itemsKey = useMemo(() => items.map((i) => i.file_id).join(','), [items]);
  useFilterReflow<HTMLDivElement>(itemsKey, String(transitionKey ?? ''), {
    externalRef: gridRef,
    enabled: !fetching && (!pendingPage || pendingPage === page),
    page,
  });

  if (loading && items.length === 0) {
    return (
      <div className={`p-4 sm:p-5 bg-slate-100/75 dark:bg-[#0b1220]/70 grid ${touch ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'} gap-4`}>
        {Array.from({ length: 10 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111827] overflow-hidden animate-pulse"
          >
            <div className="aspect-[2/2.82] bg-slate-200 dark:bg-slate-800" />
            <div className="p-3 space-y-2">
              <div className="h-2.5 bg-emerald-100 dark:bg-emerald-950 rounded w-5/12" />
              <div className="h-3.5 bg-slate-200 dark:bg-slate-800 rounded w-11/12" />
              <div className="h-3 bg-slate-100 dark:bg-slate-800/70 rounded w-7/12" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="p-5 bg-slate-50/60 dark:bg-[#0b1220]/50">
        <TacticalEmptyState
          title={emptyTitle}
          description={emptyDescription}
          onClearFilters={onClearFilters}
          icon={<BookOpen className="w-8 h-8 text-emerald-700 dark:text-emerald-400" />}
          compact
        />
      </div>
    );
  }

  const miniBtn = `inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
    touch ? 'w-11 h-11' : 'w-7 h-7'
  }`;

  const showUploadSlot = Boolean(onUpload && items.length > 0 && items.length < 5);

  return (
    <div className="p-4 sm:p-5 bg-slate-100/75 dark:bg-[#0b1220]/70">
      <div
        ref={gridRef}
        aria-live="polite"
        className={`u043 grid ${touch ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'} gap-4`}
      >
        {items.map((item) => {
          const progress = readingByFileId?.get(item.file_id);
          const pct = progress
            ? progress.completed
              ? 100
              : Math.min(99, Math.max(1, Math.round((progress.last_page / Math.max(1, progress.total_pages)) * 100)))
            : 0;
          const isNew = isNewLibraryBook(item.created_at);
          const highlightViews = activeSort === 'most_viewed';
          const highlightFavs = activeSort === 'most_favorited';

          return (
            <article
              key={item.file_id}
              data-u292-id={item.file_id}
              onClick={() => onSelect(item)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(item);
                }
              }}
              className="group rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#111827] shadow-[0_2px_8px_-4px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_14px_-6px_rgba(0,0,0,0.65)] hover:border-emerald-700/55 dark:hover:border-emerald-400/55 hover:shadow-[0_14px_28px_-12px_rgba(15,23,42,0.28)] dark:hover:shadow-[0_16px_30px_-10px_rgba(0,0,0,0.85)] hover:-translate-y-1.5 transition-all duration-200 flex flex-col cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600"
            >
              {/* Khung ảnh bìa sách vật lý: nếp gáy trái + viền xấp giấy phải + Tem MỚI + Số trang (không đè nhãn thể loại lên bìa) */}
              <div
                data-u308-ph={item.file_id}
                className="relative aspect-[2/2.82] rounded-t-[11px] bg-slate-100 dark:bg-slate-800 overflow-hidden border-b border-slate-200/90 dark:border-slate-700/80"
              >
                <LibraryCover
                  url={libraryService.coverUrl(item.file_id, item.cover_version)}
                  alt={`Bìa ${item.title}`}
                  title={item.title}
                  author={item.author}
                  categoryName={item.category_name}
                  className="w-full h-full !rounded-none !border-0 transition-transform duration-300 ease-out group-hover:scale-[1.035]"
                />

                {/* Hiệu ứng nếp gáy sách vật lý dọc cạnh trái */}
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 w-3.5"
                  style={{
                    background:
                      'linear-gradient(to right, rgba(15,23,42,0.26) 0%, rgba(255,255,255,0.24) 36%, rgba(15,23,42,0.06) 70%, transparent 100%)',
                  }}
                />

                {/* Ánh mép xấp giấy mảnh bên cạnh phải */}
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 w-1.5"
                  style={{
                    background: 'linear-gradient(to left, rgba(15,23,42,0.16), transparent)',
                  }}
                />

                {/* Tem MỚI dán góc trên trái cho sách mới đăng trong 1 tuần (7 ngày), sau 1 tuần tự động ẩn */}
                {isNew && (
                  <span
                    className="absolute top-2 left-2.5 z-10 inline-flex items-center px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-extrabold uppercase tracking-wider border border-amber-300/90 shadow-md"
                    title="Tài liệu mới đăng trong 1 tuần gần đây"
                  >
                    Mới
                  </span>
                )}

                {/* Huy hiệu số trang gọn ở góc trên phải */}
                {Boolean(item.page_count) && (
                  <span className="absolute top-2 right-2 z-10 px-1.5 py-0.5 rounded-md bg-slate-950/75 text-white text-[10.5px] font-bold tabular-nums shadow-sm backdrop-blur-[2px]">
                    {item.page_count} tr.
                  </span>
                )}

                {/* Lớp phủ nút "Đọc sách" mượt khi rê chuột trên PC */}
                {!touch && (
                  <div className="absolute inset-x-0 bottom-0 p-2.5 pt-12 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-end justify-center">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRead(item, progress && !progress.completed ? progress.last_page : undefined);
                      }}
                      className="w-full h-8 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-md cursor-pointer transition-transform active:scale-[0.98]"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      {progress && !progress.completed ? `Đọc tiếp tr.${progress.last_page}` : 'Đọc sách'}
                    </button>
                  </div>
                )}

                {/* Thanh tiến độ đọc sát cạnh dưới bìa nếu tài khoản đã từng mở sách này */}
                {progress && (
                  <div className="absolute inset-x-0 bottom-0 h-1.5 bg-slate-950/35">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>

              {/* Thông tin biên mục sách dưới bìa */}
              <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                <div className="space-y-1">
                  {item.category_name && (
                    <div className="text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 truncate tracking-tight">
                      {item.category_name}
                    </div>
                  )}

                  <Tooltip title={item.title} mouseEnterDelay={0.55}>
                    <h3 className="text-[13.5px] font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug min-h-[37px] group-hover:text-emerald-800 dark:group-hover:text-emerald-400 transition-colors">
                      {item.title}
                    </h3>
                  </Tooltip>

                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 tabular-nums">
                    {[item.author || item.unit_name || 'Chưa ghi tác giả', item.publish_year ? String(item.publish_year) : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>

                  {/* Chỉ số lượt đọc, kẹp trang & yêu thích (nhấn nổi theo tiêu chí sắp xếp đang chọn) */}
                  <div
                    className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span
                      className={`inline-flex items-center gap-1 rounded-md transition-colors ${
                        highlightViews
                          ? 'px-1.5 py-0.5 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-bold'
                          : ''
                      }`}
                      title="Số lượt đọc"
                    >
                      <Eye className={`w-3.5 h-3.5 ${highlightViews ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`} />
                      {item.view_count ?? 0}
                    </span>

                    <div className="flex items-center gap-2">
                      {Boolean(item.bookmark_count) && (
                        <span
                          className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-semibold"
                          title={`Đã kẹp ${item.bookmark_count} trang`}
                        >
                          <Bookmark className="w-3 h-3 fill-current" />
                          {item.bookmark_count}
                        </span>
                      )}
                      <HeartBurstButton
                        liked={Boolean(item.is_favorited)}
                        count={item.favorite_count ?? 0}
                        variant="inline"
                        highlight={highlightFavs}
                        touch={touch}
                        ariaLabel={item.is_favorited ? `Bỏ yêu thích ${item.title}` : `Yêu thích ${item.title}`}
                        title={item.is_favorited ? 'Bỏ yêu thích' : 'Yêu thích'}
                        onToggle={() => onToggleFavorite?.(item)}
                      />
                    </div>
                  </div>
                </div>

                {/* Hàng chân thẻ: Tiến độ / Đọc nhanh + Thao tác phụ */}
                <div
                  className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  {progress ? (
                    <button
                      type="button"
                      onClick={() => onRead(item, !progress.completed ? progress.last_page : undefined)}
                      className={`inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline tabular-nums cursor-pointer truncate ${touch ? 'min-h-[44px] px-1.5 -ml-1.5' : ''}`}
                    >
                      {progress.completed ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Đã xong
                        </>
                      ) : (
                        <>Tr.{progress.last_page}/{progress.total_pages}</>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onRead(item)}
                      className={`inline-flex items-center gap-1 text-xs font-bold text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer ${touch ? 'min-h-[44px] px-2 -ml-2' : ''}`}
                    >
                      <BookOpen className="w-3.5 h-3.5" /> Đọc
                    </button>
                  )}

                  <div className="flex items-center gap-1 shrink-0">
                    {onDownload && (
                      <CompactDownloadButton
                        size="icon"
                        onDownload={(signal) => onDownload(item, signal)}
                      />
                    )}
                    {onEdit && (
                      <Tooltip title="Chỉnh sửa">
                        <button
                          type="button"
                          aria-label={`Chỉnh sửa ${item.title}`}
                          onClick={() => onEdit(item)}
                          className={`${miniBtn} bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-transparent`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </Tooltip>
                    )}
                    {onDelete && (
                      <Tooltip title="Đưa vào thùng rác">
                        <button
                          type="button"
                          aria-label={`Xóa ${item.title}`}
                          onClick={() => onDelete(item)}
                          className={`${miniBtn} bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-700 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 dark:text-rose-400 dark:border-transparent`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}

        {/* Ô gợi ý thêm tài liệu mới khi hàng đầu chưa đủ 5 cuốn (chỉ hiện với người có quyền LIB_UPLOAD) */}
        {showUploadSlot && (
          <button
            type="button"
            onClick={onUpload}
            className="group rounded-xl border-2 border-dashed border-slate-300/90 dark:border-white/15 bg-white/60 dark:bg-slate-900/35 hover:bg-white dark:hover:bg-[#111827] hover:border-emerald-600/60 dark:hover:border-emerald-400/50 transition-all duration-200 p-5 flex flex-col items-center justify-center text-center gap-3 min-h-[280px] cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600"
          >
            <span className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-400 flex items-center justify-center transition-transform duration-200 group-hover:scale-105">
              <Plus className="w-6 h-6" />
            </span>
            <div className="space-y-1">
              <div className="text-sm font-bold text-slate-800 dark:text-slate-100 group-hover:text-emerald-800 dark:group-hover:text-emerald-400 transition-colors">
                Đăng tải tài liệu mới
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-[180px]">
                Bổ sung giáo trình, sách chuyên khảo hoặc công trình nghiên cứu lên kệ
              </p>
            </div>
          </button>
        )}
      </div>
    </div>
  );
};

export interface LibraryContinueStripProps {
  items: LibraryReadingItem[];
  favoriteCount?: number | null;
  touch?: boolean;
  onRead: (item: LibraryReadingItem) => void;
  onOpenAll: () => void;
}

/**
 * Dải kệ ngang "Tiếp tục đọc" chuyển trang mượt theo cụm 3 cuốn (PC) / 2 cuốn (Tablet) / 1 cuốn (Mobile)
 * bằng nút Sang trái / Sang phải (ẩn thanh cuộn ngang ở đáy, vẫn hỗ trợ vuốt tay trên iPad)
 */
export const LibraryContinueStrip: React.FC<LibraryContinueStripProps> = ({
  items,
  favoriteCount,
  touch = false,
  onRead,
  onOpenAll,
}) => {
  const readingCount = items.filter((i) => !i.completed).length;
  const doneCount = items.filter((i) => i.completed).length;
  const prioritized = [
    ...items.filter((i) => !i.completed),
    ...items.filter((i) => i.completed),
  ];

  const showSummaryCard = prioritized.length < 3;
  const pager = useHorizontalPager(prioritized.length, 12);

  if (!items.length) return null;

  const navBtnClass = `shrink-0 self-center inline-flex items-center justify-center rounded-full border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 shadow-xs transition-all duration-150 cursor-pointer hover:border-emerald-600/50 hover:text-emerald-800 dark:hover:text-emerald-400 hover:bg-emerald-50/60 dark:hover:bg-emerald-500/10 active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:border-slate-200 dark:disabled:hover:border-white/10 disabled:hover:bg-white dark:disabled:hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 ${
    touch ? 'w-11 h-11' : 'w-9 h-9'
  }`;

  const cardWidthClass = showSummaryCard
    ? 'w-full sm:w-[calc((100%-12px)/2)]'
    : 'w-full sm:w-[calc((100%-12px)/2)] lg:w-[calc((100%-24px)/3)]';

  return (
    <section className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-white/[0.08] p-3.5 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <BookOpenCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            Tiếp tục đọc
          </h2>
          <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
            {items.length} cuốn
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenAll}
          className={`inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 hover:underline rounded-lg transition-colors cursor-pointer ${touch ? 'min-h-[44px] px-2.5 -mr-2.5' : 'min-h-[28px] py-1 px-2 -mr-2'}`}
        >
          Mở tủ sách cá nhân <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex flex-col lg:flex-row items-stretch gap-3">
        <div className="flex-1 min-w-0 flex items-center gap-2.5">
          {pager.hasOverflow && (
            <button
              type="button"
              onClick={() => pager.step(-1, 0)}
              disabled={!pager.canPrev}
              aria-label="Xem nhóm sách trước"
              title="Sang trái"
              className={navBtnClass}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}

          <div
            ref={pager.trackRef}
            className="flex-1 min-w-0 flex gap-3 overflow-x-auto scroll-smooth snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            {prioritized.map((item) => {
              const pct = item.completed
                ? 100
                : Math.min(99, Math.max(1, Math.round((item.last_page / Math.max(1, item.total_pages)) * 100)));
              return (
                <button
                  key={item.file_id}
                  type="button"
                  onClick={() => onRead(item)}
                  className={`group ${cardWidthClass} shrink-0 snap-start text-left p-2.5 rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-slate-50/80 dark:bg-slate-900/55 hover:border-emerald-600/50 dark:hover:border-emerald-400/50 hover:bg-emerald-50/45 dark:hover:bg-emerald-500/[0.07] transition-all duration-150 flex items-center gap-3 cursor-pointer`}
                >
                  <LibraryCover
                    url={libraryService.coverUrl(item.file_id, item.cover_version)}
                    alt={`Bìa ${item.title}`}
                    title={item.title}
                    author={item.author}
                    categoryName={item.category_name}
                    className="w-12 h-[68px] shadow-sm shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="text-xs font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug group-hover:text-emerald-800 dark:group-hover:text-emerald-400 transition-colors">
                      {item.title}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                        {item.completed ? 'Xong' : `Tr.${item.last_page}/${item.total_pages}`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{pct}% tiến độ</span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400 opacity-80 group-hover:opacity-100">
                        Đọc tiếp →
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {pager.hasOverflow && (
            <button
              type="button"
              onClick={() => pager.step(1, 0)}
              disabled={!pager.canNext}
              aria-label="Xem nhóm sách tiếp theo"
              title="Sang phải"
              className={navBtnClass}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Khối Tủ sách cá nhân bên phải giúp cân bằng bố cục khi đang đọc 1–2 cuốn */}
        {showSummaryCard && (
          <div className="hidden lg:flex w-[290px] shrink-0 rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/75 dark:bg-slate-900/45 p-3 flex-col justify-between gap-2">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>Tủ sách cá nhân</span>
              <span className="text-emerald-700 dark:text-emerald-400">Đồng bộ</span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-white dark:bg-[#111827] border border-slate-200/70 dark:border-white/[0.06] py-1.5 px-1">
                <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{readingCount}</div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">Đang đọc</div>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#111827] border border-slate-200/70 dark:border-white/[0.06] py-1.5 px-1">
                <div className="text-sm font-bold text-slate-800 dark:text-slate-100 tabular-nums">{doneCount}</div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">Đã xong</div>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#111827] border border-slate-200/70 dark:border-white/[0.06] py-1.5 px-1">
                <div className="text-sm font-bold text-rose-600 dark:text-rose-400 tabular-nums">{favoriteCount ?? 0}</div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">Yêu thích</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default LibraryShelfGrid;
