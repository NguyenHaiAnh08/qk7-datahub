import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Popconfirm, Skeleton } from 'antd';
import { ArrowLeft, Bookmark, BookOpen, BookOpenCheck, Heart, Trash2 } from 'lucide-react';
import { Header } from '../components/common/Header';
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

type Filter = 'reading' | 'done' | 'favorites' | 'all';

const formatDateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
};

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

  const reading = items.filter((i) => !i.completed);
  const done = items.filter((i) => i.completed);
  const readingByFileId = new Map(items.map((i) => [i.file_id, i]));
  const visibleReading = filter === 'reading' ? reading : filter === 'done' ? done : items;

  const openBook = (item: LibraryItem, startPage?: number) => {
    setReaderState({ item, initialPage: startPage });
  };

  const removeReading = async (item: LibraryReadingItem) => {
    try {
      await libraryService.removeReading(item.file_id);
      toast.success('Đã xóa khỏi lịch sử đọc. Tài liệu vẫn còn trong thư viện.');
      await load();
    } catch (err: any) {
      toast.error(err.message || 'Không xóa được');
    }
  };

  const removeFavorite = async (item: LibraryItem) => {
    try {
      await libraryService.toggleFavorite(item.file_id);
      toast.info('Đã bỏ khỏi danh sách yêu thích.');
      await load();
    } catch (err: any) {
      toast.error(err.message || 'Không bỏ yêu thích được');
    }
  };

  const buttonSize = touch ? '!min-h-[44px] !min-w-[44px]' : '';
  const isEmpty = filter === 'favorites' ? favoriteItems.length === 0 : visibleReading.length === 0;

  return (
    <div className="min-h-screen bg-slate-200 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans selection:bg-emerald-500 selection:text-white">
      <Header activeNav="library" title="Trường Quân Sự Quân Khu 7" subtitle="Trung tâm dữ liệu số" />

      <main className="flex-1 min-w-0 p-3.5 sm:p-5 lg:p-6 xl:p-8 pb-20 max-w-5xl w-full mx-auto space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold flex items-center gap-2.5">
              <BookOpenCheck className="w-6 h-6 text-emerald-700 dark:text-emerald-400" />
              Tủ sách cá nhân
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Lịch sử đọc, sách yêu thích và các trang đã kẹp được đồng bộ theo tài khoản của đồng chí
            </p>
          </div>
          <Link
            to={ROUTE_PATHS.LIBRARY}
            className={`inline-flex items-center gap-2 px-3.5 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-sm font-semibold transition-colors ${touch ? 'min-h-[44px]' : 'h-[38px]'}`}
          >
            <ArrowLeft className="w-4 h-4" /> Về kho thư viện
          </Link>
        </div>

        <SegmentedTabs<Filter>
          ariaLabel="Lọc tủ sách cá nhân"
          surface="card"
          size={touch ? 'md' : 'sm'}
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'reading', label: 'Đang đọc', count: reading.length, activeTone: 'emerald' },
            { value: 'done', label: 'Đã đọc xong', count: done.length, activeTone: 'emerald' },
            { value: 'favorites', label: 'Yêu thích', count: favoriteItems.length, activeTone: 'danger' },
            { value: 'all', label: 'Tất cả đã đọc', count: items.length, activeTone: 'emerald' },
          ]}
        />

        {error && (
          <div role="alert" className="rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-sm text-rose-800 dark:text-rose-300 flex items-center justify-between gap-3">
            <span>{error}</span>
            <button type="button" onClick={load} className="text-xs font-bold underline cursor-pointer shrink-0 min-h-[32px]">Thử lại</button>
          </div>
        )}

        {loading ? (
          <div className="bg-white dark:bg-[#111827] rounded-xl p-4"><Skeleton active paragraph={{ rows: 4 }} /></div>
        ) : isEmpty ? (
          <div className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-white/[0.08]">
            <TacticalEmptyState
              title={
                filter === 'favorites'
                  ? 'Chưa có tài liệu yêu thích'
                  : items.length
                    ? 'Không có tài liệu ở mục này'
                    : 'Đồng chí chưa đọc tài liệu nào'
              }
              description={
                filter === 'favorites'
                  ? 'Bấm biểu tượng trái tim trên bất kỳ cuốn sách nào trong thư viện để lưu vào tủ sách yêu thích.'
                  : items.length
                    ? 'Chọn mục khác để xem.'
                    : 'Mở một tài liệu trong kho thư viện, hệ thống sẽ tự ghi lại trang đang đọc.'
              }
              icon={filter === 'favorites' ? <Heart className="w-8 h-8 text-rose-600 dark:text-rose-400" /> : <BookOpen className="w-8 h-8 text-emerald-700 dark:text-emerald-400" />}
              compact
            />
          </div>
        ) : filter === 'favorites' ? (
          <ul className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-white/[0.08] divide-y divide-slate-100 dark:divide-white/[0.06]">
            {favoriteItems.map((item) => {
              const prog = readingByFileId.get(item.file_id);
              return (
                <li key={item.file_id} className="p-4 flex flex-col md:flex-row md:items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openBook(item, prog && !prog.completed ? prog.last_page : undefined)}
                    className="shrink-0 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 cursor-pointer"
                    aria-label={`Mở đọc ${item.title}`}
                  >
                    <LibraryCover
                      url={libraryService.coverUrl(item.file_id, item.cover_version)}
                      alt={`Bìa ${item.title}`}
                      title={item.title}
                      author={item.author}
                      categoryName={item.category_name}
                      className="w-16 h-[90px] hover:opacity-90 transition-opacity"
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
                      onClick={() => removeFavorite(item)}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <ul className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-white/[0.08] divide-y divide-slate-100 dark:divide-white/[0.06]">
            {visibleReading.map((item) => {
              const done100 = item.completed;
              const value = done100 ? 100 : Math.round((item.last_page / item.total_pages) * 100);
              return (
                <li key={item.file_id} className="p-4 flex flex-col md:flex-row md:items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openBook(item, done100 ? 1 : item.last_page)}
                    className="shrink-0 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 cursor-pointer"
                    aria-label={`Mở đọc ${item.title}`}
                  >
                    <LibraryCover
                      url={libraryService.coverUrl(item.file_id, item.cover_version)}
                      alt={`Bìa ${item.title}`}
                      title={item.title}
                      author={item.author}
                      categoryName={item.category_name}
                      className="w-16 h-[90px] hover:opacity-90 transition-opacity"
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
                        <div className="h-full bg-emerald-600 dark:bg-emerald-500" style={{ width: `${value}%` }} />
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
                    <Popconfirm
                      title="Xóa khỏi lịch sử đọc?"
                      description="Trang đã lưu của tài liệu này sẽ mất."
                      okText="Xóa"
                      cancelText="Hủy"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => removeReading(item)}
                    >
                      <Button className={buttonSize} aria-label={`Xóa ${item.title} khỏi lịch sử đọc`} icon={<Trash2 className="w-4 h-4" />} />
                    </Popconfirm>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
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
