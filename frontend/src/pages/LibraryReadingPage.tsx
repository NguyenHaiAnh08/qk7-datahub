import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Skeleton } from 'antd';
import { ArrowLeft, Bookmark, BookOpen, BookOpenCheck, Heart } from 'lucide-react';
import { Header } from '../components/common/Header';
import { TourButton } from '../components/common/TourButton';
import { SegmentedTabs } from '../components/common/SegmentedTabs';
import { TacticalEmptyState } from '../components/common/TacticalEmptyState';
import { toast } from '../components/common/Toast';
import { LibraryBookReader } from '../components/library/LibraryBookReader';
import { libraryService, LIBRARY_ENGAGEMENT_EVENT } from '../services/libraryService';
import { LibraryCover } from '../components/library/LibraryCover';
import { READING_SAVED_EVENT } from '../hooks/useLibraryReading';
import { useAuth } from '../hooks/useAuth';
import { useDeviceMode } from '../hooks/useDeviceMode';
import { ROUTE_PATHS } from '../routes/routePaths';
import type { LibraryItem, LibraryReadingItem } from '../types/library';
import './LibraryReadingPage.css';

type Filter = 'reading' | 'done' | 'favorites' | 'all';

type PendingDeletion = {
  kind: 'reading' | 'favorite';
  fileId: string;
  title: string;
};

const UNDO_LIFE_MS = 5000;
const RING_RADIUS = 10;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const formatDateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
};

/** Nút xóa với nắp thùng rác nghiêng mượt khi rê chuột (Lucian UX/UI Prompt #470) */
const AnimatedTrashButton: React.FC<{
  label: string;
  title: string;
  touch?: boolean;
  disabled?: boolean;
  onClick: () => void;
}> = ({ label, title, touch = false, disabled = false, onClick }) => (
  <button
    type="button"
    className={`u470-del${touch ? ' u470-del--touch' : ''}`}
    aria-label={label}
    title={title}
    tabIndex={disabled ? -1 : 0}
    disabled={disabled}
    onClick={onClick}
  >
    <svg viewBox="0 0 18 18" aria-hidden="true">
      <path className="lid" d="M2.5 4.5h13M7 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5" />
      <path d="M4 6.5l.8 8.2a1.5 1.5 0 0 0 1.5 1.3h5.4a1.5 1.5 0 0 0 1.5-1.3L14 6.5M7.5 9v4M10.5 9v4" />
    </svg>
  </button>
);

export const LibraryReadingPage: React.FC = () => {
  const { user } = useAuth();
  const { deviceMode } = useDeviceMode();
  const touch = deviceMode === 'ipad';
  const [items, setItems] = useState<LibraryReadingItem[]>([]);
  const [favoriteItems, setFavoriteItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('reading');
  const [readerState, setReaderState] = useState<{ item: LibraryItem; initialPage?: number } | null>(null);

  // Trạng thái xóa mượt + Hoàn tác trong 5 giây (Lucian #470)
  const [pendingDelete, setPendingDelete] = useState<PendingDeletion | null>(null);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [liveMsg, setLiveMsg] = useState('');

  const pendingRef = useRef<PendingDeletion | null>(null);
  const leftMsRef = useRef<number>(0);
  const lastFrameRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const pausedRef = useRef<boolean>(false);
  const restoreTimerRef = useRef<number | undefined>(undefined);
  const ringFgRef = useRef<SVGCircleElement | null>(null);
  const ringNumRef = useRef<HTMLElement | null>(null);
  const undoBtnRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    try {
      const [readingRes, favRes] = await Promise.all([
        libraryService.readingList(),
        libraryService.favorites().catch(() => ({ total: 0, items: [] as LibraryItem[] })),
      ]);
      setItems(readingRes.items || []);
      setFavoriteItems(favRes.items || []);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Không tải được lịch sử đọc.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(READING_SAVED_EVENT, load);
    window.addEventListener(LIBRARY_ENGAGEMENT_EVENT, load);
    return () => {
      window.removeEventListener(READING_SAVED_EVENT, load);
      window.removeEventListener(LIBRARY_ENGAGEMENT_EVENT, load);
    };
  }, [load, user?.user_id]);

  // Thực thi xóa thật phía máy chủ khi hết 5 giây (hoặc khi người dùng xóa mục khác / rời trang)
  const commitPending = useCallback(
    async (silent = false) => {
      const slot = pendingRef.current;
      if (!slot) return;
      pendingRef.current = null;
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      setPendingDelete(null);

      // Xóa ngay khỏi danh sách cục bộ để UI không nhảy ngược lại
      if (slot.kind === 'reading') {
        setItems((prev) => prev.filter((i) => i.file_id !== slot.fileId));
      } else {
        setFavoriteItems((prev) => prev.filter((i) => i.file_id !== slot.fileId));
      }

      try {
        if (slot.kind === 'reading') {
          await libraryService.removeReading(slot.fileId);
        } else {
          await libraryService.toggleFavorite(slot.fileId);
        }
        if (!silent) {
          await load();
        }
      } catch (err: any) {
        if (!silent) {
          toast.error(err?.message || 'Không thể xóa mục đã chọn.');
          await load();
        }
      }
    },
    [load]
  );

  // Dọn timer & chốt xóa nếu người dùng rời trang trong lúc còn đang đếm ngược
  useEffect(() => {
    return () => {
      window.clearTimeout(restoreTimerRef.current);
      cancelAnimationFrame(rafRef.current);
      if (pendingRef.current) {
        void commitPending(true);
      }
    };
  }, [commitPending]);

  const tickCountdown = useCallback(
    (now: number) => {
      rafRef.current = 0;
      if (!pendingRef.current) return;
      if (!pausedRef.current) {
        leftMsRef.current -= Math.min(100, Math.max(0, now - lastFrameRef.current));
      }
      lastFrameRef.current = now;

      const frac = Math.max(0, leftMsRef.current / UNDO_LIFE_MS);
      if (ringFgRef.current) {
        ringFgRef.current.style.strokeDasharray = `${(RING_CIRCUMFERENCE * frac).toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`;
      }
      if (ringNumRef.current) {
        ringNumRef.current.textContent = String(Math.max(1, Math.ceil(leftMsRef.current / 1000)));
      }

      if (leftMsRef.current <= 0) {
        void commitPending(false);
        return;
      }
      rafRef.current = requestAnimationFrame(tickCountdown);
    },
    [commitPending]
  );

  const scheduleDelete = useCallback(
    (kind: 'reading' | 'favorite', item: { file_id: string; title: string }, byKeyboard = false) => {
      const current = pendingRef.current;
      if (current && current.kind === kind && current.fileId === item.file_id) return;
      if (current) {
        void commitPending(false);
      }

      const next: PendingDeletion = { kind, fileId: item.file_id, title: item.title };
      pendingRef.current = next;
      leftMsRef.current = UNDO_LIFE_MS;
      pausedRef.current = false;
      lastFrameRef.current = performance.now();

      if (ringFgRef.current) {
        ringFgRef.current.style.strokeDasharray = `${RING_CIRCUMFERENCE.toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`;
      }
      if (ringNumRef.current) {
        ringNumRef.current.textContent = '5';
      }

      setRestoringKey(null);
      setPendingDelete(next);
      setLiveMsg(`Đã xóa "${item.title}". Có thể hoàn tác trong 5 giây.`);

      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(tickCountdown);

      if (byKeyboard) {
        requestAnimationFrame(() => undoBtnRef.current?.focus());
      }
    },
    [commitPending, tickCountdown]
  );

  const handleUndo = useCallback(() => {
    const slot = pendingRef.current;
    if (!slot) return;
    pendingRef.current = null;
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;

    const key = `${slot.kind}:${slot.fileId}`;
    setPendingDelete(null);
    setRestoringKey(key);
    setLiveMsg(`Đã khôi phục "${slot.title}".`);

    window.clearTimeout(restoreTimerRef.current);
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    restoreTimerRef.current = window.setTimeout(() => {
      setRestoringKey((curr) => (curr === key ? null : curr));
    }, reduced ? 0 : 820);
  }, []);

  const isRowGone = (kind: 'reading' | 'favorite', fileId: string) =>
    pendingDelete?.kind === kind && pendingDelete?.fileId === fileId;

  const isRowBack = (kind: 'reading' | 'favorite', fileId: string) =>
    restoringKey === `${kind}:${fileId}`;

  const reading = items.filter((i) => !i.completed);
  const done = items.filter((i) => i.completed);
  const readingByFileId = new Map(items.map((i) => [i.file_id, i]));
  const visibleReading = filter === 'reading' ? reading : filter === 'done' ? done : items;

  const activeReadingCount = reading.filter((i) => !isRowGone('reading', i.file_id)).length;
  const activeDoneCount = done.filter((i) => !isRowGone('reading', i.file_id)).length;
  const activeFavCount = favoriteItems.filter((i) => !isRowGone('favorite', i.file_id)).length;
  const activeAllCount = items.filter((i) => !isRowGone('reading', i.file_id)).length;

  const visibleActiveCount =
    filter === 'favorites'
      ? activeFavCount
      : visibleReading.filter((i) => !isRowGone('reading', i.file_id)).length;

  const openBook = (item: LibraryItem, startPage?: number) => {
    setReaderState({ item, initialPage: startPage });
  };

  const buttonSize = touch ? '!min-h-[44px] !min-w-[44px]' : '';

  return (
    <div className="min-h-screen bg-slate-200 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans selection:bg-emerald-500 selection:text-white">
      <Header activeNav="library" title="Trường Quân Sự Quân Khu 7" subtitle="Trung tâm dữ liệu số" />

      <main className="u470-stage flex-1 min-w-0 p-3.5 sm:p-5 lg:p-6 xl:p-8 pb-24 max-w-5xl w-full mx-auto space-y-4">
        <div data-tour="shelf-hero" className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold flex items-center gap-2.5">
              <BookOpenCheck className="w-6 h-6 text-emerald-700 dark:text-emerald-400" />
              Tủ sách cá nhân
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Lịch sử đọc, sách yêu thích và các trang đã kẹp được đồng bộ theo tài khoản của đồng chí
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
          <TourButton area="thuvien" />
          <Link
            data-tour="shelf-back"
            to={ROUTE_PATHS.LIBRARY}
            className={`inline-flex items-center gap-2 px-3.5 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-sm font-semibold transition-colors ${touch ? 'min-h-[44px]' : 'h-[38px]'}`}
          >
            <ArrowLeft className="w-4 h-4" /> Về kho thư viện
          </Link>
          </div>
        </div>

        <SegmentedTabs<Filter>
          ariaLabel="Lọc tủ sách cá nhân"
          surface="card"
          size={touch ? 'md' : 'sm'}
          value={filter}
          onChange={(next) => {
            if (pendingRef.current) void commitPending(false);
            setFilter(next);
          }}
          items={[
            { value: 'reading', label: 'Đang đọc', count: activeReadingCount, activeTone: 'emerald' },
            { value: 'done', label: 'Đã đọc xong', count: activeDoneCount, activeTone: 'emerald' },
            { value: 'favorites', label: 'Yêu thích', count: activeFavCount, activeTone: 'danger' },
            { value: 'all', label: 'Tất cả đã đọc', count: activeAllCount, activeTone: 'emerald' },
          ]}
        />

        {error && (
          <div role="alert" className="rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-sm text-rose-800 dark:text-rose-300 flex items-center justify-between gap-3">
            <span>{error}</span>
            <button type="button" onClick={load} className="text-xs font-bold underline cursor-pointer shrink-0 min-h-[32px]">Thử lại</button>
          </div>
        )}

        {loading ? (
          <div className="u470-cd p-4"><Skeleton active paragraph={{ rows: 4 }} /></div>
        ) : (
          <div className="u470-cd">
            {filter === 'favorites' ? (
              <ul key="favorites" className="u470-ls u470-ls--enter" aria-label="Danh sách tài liệu yêu thích">
                {favoriteItems.map((item) => {
                  const prog = readingByFileId.get(item.file_id);
                  const gone = isRowGone('favorite', item.file_id);
                  const back = isRowBack('favorite', item.file_id);
                  return (
                    <li
                      key={item.file_id}
                      className={`u470-r${gone ? ' is-gone' : ''}${back ? ' is-back' : ''}`}
                      aria-hidden={gone || undefined}
                    >
                      <div>
                        <div className="u470-in">
                          <button
                            type="button"
                            onClick={() => openBook(item, prog && !prog.completed ? prog.last_page : undefined)}
                            className="shrink-0 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 cursor-pointer self-start md:self-center"
                            aria-label={`Mở đọc ${item.title}`}
                          >
                            <LibraryCover
                              url={libraryService.coverUrl(item.file_id, item.cover_version)}
                              alt={`Bìa ${item.title}`}
                              title={item.title}
                              author={item.author}
                              categoryName={item.category_name}
                              className="w-16 h-[90px] hover:opacity-90 transition-opacity shadow-xs"
                            />
                          </button>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => openBook(item, prog && !prog.completed ? prog.last_page : undefined)}
                              className="text-left font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors line-clamp-2 cursor-pointer"
                            >
                              {item.title}
                            </button>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2 flex-wrap">
                              <span>{[item.category_name, item.author, item.publish_year ? `Năm ${item.publish_year}` : null].filter(Boolean).join(' · ')}</span>
                              {Boolean(item.bookmark_count) && (
                                <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
                                  <Bookmark className="w-3 h-3 fill-current" /> {item.bookmark_count} kẹp trang
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              type="primary"
                              className={buttonSize}
                              icon={<BookOpen className="w-4 h-4" />}
                              onClick={() => openBook(item, prog && !prog.completed ? prog.last_page : undefined)}
                            >
                              {prog && !prog.completed ? `Đọc tiếp trang ${prog.last_page}` : 'Đọc sách'}
                            </Button>
                            <Button
                              className={buttonSize}
                              aria-label={`Bỏ yêu thích ${item.title}`}
                              title="Bỏ yêu thích"
                              icon={<Heart className="w-4 h-4 fill-rose-600 text-rose-600" />}
                              onClick={(e) => scheduleDelete('favorite', item, e.detail === 0)}
                            />
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul key={filter} className="u470-ls u470-ls--enter" aria-label="Danh sách lịch sử đọc">
                {visibleReading.map((item) => {
                  const done100 = item.completed;
                  const value = done100 ? 100 : Math.round((item.last_page / Math.max(1, item.total_pages)) * 100);
                  const gone = isRowGone('reading', item.file_id);
                  const back = isRowBack('reading', item.file_id);
                  return (
                    <li
                      key={item.file_id}
                      className={`u470-r${gone ? ' is-gone' : ''}${back ? ' is-back' : ''}`}
                      aria-hidden={gone || undefined}
                    >
                      <div>
                        <div className="u470-in">
                          <button
                            type="button"
                            onClick={() => openBook(item, done100 ? 1 : item.last_page)}
                            className="shrink-0 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 cursor-pointer self-start md:self-center"
                            aria-label={`Mở đọc ${item.title}`}
                          >
                            <LibraryCover
                              url={libraryService.coverUrl(item.file_id, item.cover_version)}
                              alt={`Bìa ${item.title}`}
                              title={item.title}
                              author={item.author}
                              categoryName={item.category_name}
                              className="w-16 h-[90px] hover:opacity-90 transition-opacity shadow-xs"
                            />
                          </button>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => openBook(item, done100 ? 1 : item.last_page)}
                              className="text-left font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors line-clamp-2 cursor-pointer"
                            >
                              {item.title}
                            </button>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2 flex-wrap">
                              <span>{[item.category_name, item.author].filter(Boolean).join(' · ')}</span>
                              {Boolean(item.bookmark_count) && (
                                <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
                                  <Bookmark className="w-3 h-3 fill-current" /> {item.bookmark_count} kẹp trang
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3 mt-2">
                              <div
                                role="progressbar"
                                aria-valuenow={value}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-label={`Tiến độ đọc ${item.title}`}
                                className="flex-1 max-w-sm h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                              >
                                <div className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full transition-[width] duration-300" style={{ width: `${value}%` }} />
                              </div>
                              <span className="text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                Trang <strong>{item.last_page}</strong>/{item.total_pages}
                                {done100 && <span className="ml-2 font-semibold text-emerald-700 dark:text-emerald-400">Đã đọc xong</span>}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                              Đọc lần cuối {formatDateTime(item.last_read_at)}
                              {!done100 && item.max_page > item.last_page && ` · xa nhất tới trang ${item.max_page}`}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              type="primary"
                              className={buttonSize}
                              icon={<BookOpen className="w-4 h-4" />}
                              onClick={() => openBook(item, done100 ? 1 : item.last_page)}
                            >
                              {done100 ? 'Mở lại' : `Đọc tiếp trang ${item.last_page}`}
                            </Button>
                            <AnimatedTrashButton
                              label={`Xóa ${item.title} khỏi lịch sử đọc`}
                              title="Xóa khỏi lịch sử đọc (có thể hoàn tác trong 5 giây)"
                              touch={touch}
                              disabled={gone}
                              onClick={() => scheduleDelete('reading', item, false)}
                            />
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className={`u470-em${visibleActiveCount === 0 ? ' is-on' : ''}`}>
              <div>
                <TacticalEmptyState
                  title={
                    filter === 'favorites'
                      ? 'Chưa có tài liệu yêu thích'
                      : activeAllCount > 0
                        ? 'Không có tài liệu ở mục này'
                        : 'Đồng chí chưa đọc tài liệu nào'
                  }
                  description={
                    filter === 'favorites'
                      ? 'Bấm biểu tượng trái tim trên bất kỳ cuốn sách nào trong thư viện để lưu vào tủ sách yêu thích.'
                      : activeAllCount > 0
                        ? 'Chọn mục khác để xem.'
                        : 'Mở một tài liệu trong kho thư viện, hệ thống sẽ tự ghi lại trang đang đọc.'
                  }
                  icon={
                    filter === 'favorites' ? (
                      <Heart className="w-8 h-8 text-rose-600 dark:text-rose-400" />
                    ) : (
                      <BookOpen className="w-8 h-8 text-emerald-700 dark:text-emerald-400" />
                    )
                  }
                  compact
                />
              </div>
            </div>
          </div>
        )}

        {/* Pill Hoàn tác nổi với vòng đếm ngược 5 giây (Lucian #470 — rê chuột để tạm dừng) */}
        <button
          ref={undoBtnRef}
          type="button"
          className={`u470-undo${pendingDelete ? ' is-on' : ''}`}
          tabIndex={pendingDelete ? 0 : -1}
          aria-hidden={pendingDelete ? undefined : true}
          onClick={handleUndo}
          onPointerEnter={() => { pausedRef.current = true; }}
          onPointerLeave={() => { pausedRef.current = false; }}
          onFocus={() => { pausedRef.current = true; }}
          onBlur={() => { pausedRef.current = false; }}
        >
          <span className="u470-rg" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <circle className="bg" cx="12" cy="12" r={RING_RADIUS} />
              <circle ref={ringFgRef} className="fg" cx="12" cy="12" r={RING_RADIUS} />
            </svg>
            <b ref={ringNumRef}>5</b>
          </span>
          <span className="u470-undo-label">
            <span className="u470-undo-title">
              {pendingDelete?.kind === 'favorite' ? 'Đã bỏ yêu thích' : 'Đã xóa lịch sử'}: {pendingDelete?.title}
            </span>
            <span className="u470-undo-action">Hoàn tác</span>
          </span>
          <svg className="u470-ar" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 3.5 2 6l2.5 2.5" />
            <path d="M2.5 6h7a4 4 0 0 1 0 8H7" />
          </svg>
        </button>

        <p className="u470-live" role="status" aria-live="polite">
          {liveMsg}
        </p>
      </main>

      <LibraryBookReader
        open={Boolean(readerState)}
        item={readerState?.item ?? null}
        initialPage={readerState?.initialPage}
        onClose={() => setReaderState(null)}
      />
    </div>
  );
};

export default LibraryReadingPage;
