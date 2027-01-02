import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Bookmark,
  BookOpen,
  CheckCircle2,
  Eye,
  Heart,
  Search,
  Users,
  X,
} from 'lucide-react';
import { SegmentedTabs } from '../common/SegmentedTabs';
import { formatDate } from '../../utils/dateUtils';
import type { LibrarySort, LibraryStats } from '../../types/library';

export type LibraryAnalyticsTab = 'readers' | 'coverage';

export interface LibraryAnalyticsModalProps {
  open: boolean;
  initialTab?: LibraryAnalyticsTab;
  stats: LibraryStats | null;
  onClose: () => void;
  onSelectCategory?: (categoryId?: string) => void;
  onSortBy?: (sort: LibrarySort) => void;
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

const formatShortDay = (isoDay: string) => {
  const parts = isoDay.split('-');
  if (parts.length !== 3) return isoDay;
  return `${parts[2]}/${parts[1]}`;
};

export const LibraryAnalyticsModal: React.FC<LibraryAnalyticsModalProps> = ({
  open,
  initialTab = 'readers',
  stats,
  onClose,
  onSelectCategory,
  onSortBy,
}) => {
  const hasReaderAccess = Boolean(stats?.admin_analytics);
  const [tab, setTab] = useState<LibraryAnalyticsTab>(initialTab);
  const [readerQuery, setReaderQuery] = useState('');

  useEffect(() => {
    if (open) {
      setTab(initialTab === 'readers' && !hasReaderAccess ? 'coverage' : initialTab);
      setReaderQuery('');
    }
  }, [open, initialTab, hasReaderAccess]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const community = stats?.community ?? null;
  const totalBooks = stats?.total ?? 0;
  const totalViews = stats?.total_views ?? 0;
  const booksViewed = stats?.books_viewed ?? 0;
  const unreadBooks = Math.max(0, totalBooks - booksViewed);
  const catalogCoveragePct = pct(booksViewed, totalBooks);

  const totalUsers = community?.total_active_users ?? 0;
  const activeReaders = community?.active_readers ?? 0;
  const inactiveUsers = Math.max(0, totalUsers - activeReaders);
  const adoptionPct = pct(activeReaders, totalUsers);

  const readers = stats?.admin_analytics?.readers ?? [];
  const filteredReaders = useMemo(() => {
    const kw = readerQuery.trim().toLowerCase();
    if (!kw) return readers;
    return readers.filter((r) =>
      `${r.full_name} ${r.user_id} ${r.rank || ''} ${r.position || ''} ${r.unit_name || ''}`.toLowerCase().includes(kw)
    );
  }, [readers, readerQuery]);

  const coverageRows = stats?.category_coverage ?? [];
  const activeCoverageCategories = coverageRows.filter((c) => c.viewed_books > 0).length;
  const untouchedCategories = coverageRows.filter((c) => c.total_books > 0 && c.viewed_books === 0);

  const daily7d = stats?.daily_activity_7d ?? [];
  const maxDailySessions = Math.max(1, ...daily7d.map((d) => d.sessions));
  const totalSessions7d = daily7d.reduce((sum, d) => sum + d.sessions, 0);

  if (!open || typeof document === 'undefined') return null;

  const tabsControl = (
    <SegmentedTabs<LibraryAnalyticsTab>
      ariaLabel="Chuyển góc nhìn phân tích thư viện"
      size="sm"
      value={tab}
      onChange={setTab}
      items={[
        ...(hasReaderAccess
          ? [{ value: 'readers' as const, label: 'Chi tiết độc giả', icon: <Users className="w-3.5 h-3.5" />, activeTone: 'emerald' as const }]
          : []),
        { value: 'coverage', label: 'Đánh giá kho sách', icon: <Activity className="w-3.5 h-3.5" />, activeTone: 'amber' },
      ]}
    />
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[1050] flex items-center justify-center p-3 sm:p-5 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md transition-colors duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lib-analytics-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[1180px] max-h-[88vh] bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-white/[0.1] shadow-2xl flex flex-col overflow-hidden">
        {/* Header — Nút đóng X luôn ghim cố định ở góc trên cùng bên phải */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-white/[0.08] flex flex-col gap-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/20 dark:ring-emerald-400/25 flex items-center justify-center shrink-0">
                <BarChart3 className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <h2 id="lib-analytics-title" className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                  Phân tích & Đánh giá Khai thác Thư viện số
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  Số liệu tổng hợp trực tiếp phục vụ đánh giá hiệu quả sử dụng và độ phủ kho tài liệu
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <div className="hidden lg:block">{tabsControl}</div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng bảng phân tích"
                title="Đóng"
                className="w-9 h-9 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="lg:hidden">{tabsControl}</div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {!community ? (
            <div className="rounded-xl border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-bold">Chưa đồng bộ được số liệu phân tích từ máy chủ Backend (:8000)</p>
                <p className="text-xs mt-1 opacity-90">
                  Vui lòng khởi động lại dịch vụ Backend rồi tải lại trang để máy chủ trả về đầy đủ thống kê độc giả và độ phủ thể loại.
                </p>
              </div>
            </div>
          ) : tab === 'readers' && hasReaderAccess ? (
            <>
              {/* 3 thẻ kết luận nhanh cho Admin */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.025] p-3.5">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Tỷ lệ quân nhân tham gia</div>
                  <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-extrabold text-sky-700 dark:text-sky-400">{adoptionPct}%</span>
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      ({activeReaders}/{totalUsers} tài khoản)
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                    {inactiveUsers > 0
                      ? `Còn ${inactiveUsers} tài khoản chưa từng mở đọc sách.`
                      : '100% tài khoản đã tham gia khai thác.'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.025] p-3.5">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Tiến trình đọc trung bình</div>
                  <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400">
                      {community.avg_progress_pct}%
                    </span>
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      / cuốn đã mở
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Tổng {community.total_pages_read.toLocaleString('vi-VN')} trang • {community.completed_sessions} lượt đọc xong
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.025] p-3.5">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Nhịp hoạt động 7 ngày</div>
                  <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-extrabold text-amber-700 dark:text-amber-400">
                      {community.active_readers_7d}
                    </span>
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      độc giả hoạt động
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {community.reading_sessions} phiên đọc • {community.total_favorites} thích • {community.total_bookmarks} kẹp trang
                  </p>
                </div>
              </div>

              {/* Thanh tìm kiếm & bảng chi tiết từng độc giả */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    Danh sách độc giả đang khai thác ({filteredReaders.length})
                  </h3>
                  <div className="relative w-full sm:w-72">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={readerQuery}
                      onChange={(e) => setReaderQuery(e.target.value)}
                      placeholder="Tìm tên, cấp bậc, chức vụ, đơn vị..."
                      className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>

                {filteredReaders.length > 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-3.5 whitespace-nowrap">Quân nhân</th>
                          <th className="py-2.5 px-3.5 whitespace-nowrap">Đơn vị</th>
                          <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Đã mở</th>
                          <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Hoàn thành</th>
                          <th className="py-2.5 px-3.5 whitespace-nowrap min-w-[165px]">Tiến trình TB đọc</th>
                          <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Trang đọc</th>
                          <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Tương tác</th>
                          <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Gần nhất</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                        {filteredReaders.map((r) => (
                          <tr key={r.user_id} className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02]">
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <div className="font-bold text-slate-900 dark:text-slate-100">
                                {r.rank ? `${r.rank} - ${r.full_name}` : r.full_name}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {r.position || r.user_id}
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {r.unit_name || '—'}
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                              {r.books_opened} cuốn
                            </td>
                            <td className="py-2.5 px-3.5 text-right tabular-nums whitespace-nowrap">
                              <span className={r.books_completed > 0 ? 'font-bold text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                                {r.books_completed}
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <span className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden min-w-[72px]">
                                  <span
                                    className="block h-full rounded-full bg-sky-600 dark:bg-sky-400"
                                    style={{ width: `${r.avg_progress_pct}%` }}
                                  />
                                </span>
                                <span className="tabular-nums font-bold text-slate-700 dark:text-slate-200 w-9 text-right shrink-0">
                                  {r.avg_progress_pct}%
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-bold tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                              {r.pages_read.toLocaleString('vi-VN')}
                            </td>
                            <td className="py-2.5 px-3.5 text-right tabular-nums whitespace-nowrap">
                              <span className="inline-flex items-center gap-2.5 text-slate-600 dark:text-slate-300">
                                <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                                  <Heart className="w-3 h-3 fill-current" />{r.favorites_count}
                                </span>
                                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold">
                                  <Bookmark className="w-3 h-3" />{r.bookmarks_count}
                                </span>
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 text-right text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {r.last_read_at ? formatDate(r.last_read_at) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="py-10 text-center rounded-xl border border-dashed border-slate-200 dark:border-white/[0.1] text-sm text-slate-500 dark:text-slate-400">
                    {readers.length ? 'Không tìm thấy độc giả khớp từ khóa.' : 'Chưa có độc giả nào mở đọc tài liệu.'}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Tab Đánh giá hiệu quả kho sách */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.025] p-3.5">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Độ phủ đầu sách đã mở</div>
                  <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-extrabold text-amber-700 dark:text-amber-400">
                      {catalogCoveragePct}%
                    </span>
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      ({booksViewed}/{totalBooks} cuốn)
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                    {unreadBooks > 0 ? `Còn ${unreadBooks} cuốn chưa có lượt mở đọc nào.` : 'Toàn bộ kho sách đều đã có người đọc.'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.025] p-3.5">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Độ phủ theo thể loại</div>
                  <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400">
                      {activeCoverageCategories}/{coverageRows.length}
                    </span>
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">thể loại có đọc</span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                    {untouchedCategories.length > 0
                      ? `Chưa có lượt đọc: ${untouchedCategories.map((c) => c.name).join(', ')}`
                      : 'Tất cả thể loại đều đã được khai thác.'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.025] p-3.5">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Tổng lượt mở & phiên 7 ngày</div>
                  <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-extrabold text-slate-900 dark:text-white">{totalViews}</span>
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">lượt mở toàn kho</span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {totalSessions7d} phiên đọc ghi nhận trong 7 ngày gần nhất
                  </p>
                </div>
              </div>

              {/* Biểu đồ cột xu hướng 7 ngày có nhãn trục & chú thích rõ ràng */}
              {daily7d.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Xu hướng phiên đọc 7 ngày gần nhất
                      </h3>
                      <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                        Chiều cao mỗi cột biểu thị số phiên đọc sách theo ngày (di chuột để xem số độc giả)
                      </p>
                    </div>
                    <span className="text-xs font-bold tabular-nums text-amber-700 dark:text-amber-400">
                      Tổng: {totalSessions7d} phiên / 7 ngày
                    </span>
                  </div>

                  <div className="grid grid-cols-7 gap-2 items-end h-32 pt-5">
                    {daily7d.map((d) => {
                      const heightPct = d.sessions > 0 ? Math.max(14, Math.round((d.sessions / maxDailySessions) * 100)) : 4;
                      return (
                        <div
                          key={d.day}
                          className="h-full flex flex-col items-center justify-end gap-1.5"
                          title={`Ngày ${formatShortDay(d.day)}: ${d.sessions} phiên đọc (${d.readers} độc giả)`}
                        >
                          <span className="text-[11px] font-bold tabular-nums text-slate-700 dark:text-slate-200">
                            {d.sessions}
                          </span>
                          <div className="w-full max-w-[38px] flex-1 flex items-end">
                            <div
                              className={`w-full rounded-t-lg motion-safe:transition-all motion-safe:duration-300 ${
                                d.sessions > 0
                                  ? 'bg-gradient-to-t from-amber-600 to-amber-400 dark:from-amber-500 dark:to-amber-300'
                                  : 'bg-slate-200 dark:bg-slate-800'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="text-[10.5px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                            {formatShortDay(d.day)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Bảng đánh giá độ phủ & lượt đọc theo từng thể loại */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  Đánh giá hiệu quả khai thác theo từng thể loại
                </h3>
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-3.5 whitespace-nowrap">Thể loại</th>
                        <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Tổng sách</th>
                        <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Đã mở đọc</th>
                        <th className="py-2.5 px-3.5 whitespace-nowrap min-w-[200px]">Tỷ lệ sách đã mở</th>
                        <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Lượt đọc</th>
                        <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Đánh giá</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                      {coverageRows.map((row) => {
                        const rowPct = pct(row.viewed_books, row.total_books);
                        const statusBadge =
                          row.total_books === 0
                            ? { text: 'Chưa có sách', cls: 'bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-slate-400' }
                            : row.viewed_books === 0
                              ? { text: 'Chưa khai thác', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' }
                              : rowPct >= 50
                                ? { text: 'Khai thác tốt', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' }
                                : { text: 'Cần đẩy mạnh', cls: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' };
                        return (
                          <tr key={row.category_id} className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02]">
                            <td className="py-2.5 px-3.5 font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {onSelectCategory ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onSelectCategory(row.category_id);
                                  }}
                                  className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                                >
                                  {row.name}
                                </button>
                              ) : (
                                row.name
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                              {row.total_books}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums font-bold text-slate-900 dark:text-white">
                              {row.viewed_books}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2">
                                <span className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                  <span
                                    className={`block h-full rounded-full ${
                                      rowPct >= 50
                                        ? 'bg-emerald-600 dark:bg-emerald-400'
                                        : rowPct > 0
                                          ? 'bg-amber-500 dark:bg-amber-400'
                                          : 'bg-slate-300 dark:bg-slate-700'
                                    }`}
                                    style={{ width: `${rowPct}%` }}
                                  />
                                </span>
                                <span className="tabular-nums font-bold text-slate-700 dark:text-slate-200 w-9 text-right">
                                  {rowPct}%
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums font-extrabold text-amber-700 dark:text-amber-400">
                              <span className="inline-flex items-center gap-1">
                                <Eye className="w-3.5 h-3.5" />
                                {row.total_views}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${statusBadge.cls}`}>
                                {rowPct >= 50 && <CheckCircle2 className="w-3 h-3" />}
                                {statusBadge.text}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.02] flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
            Dữ liệu chỉ tổng hợp trên Thư viện số.
          </span>
          <div className="flex items-center gap-2">
            {onSortBy && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSortBy('most_viewed');
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Mở danh sách đọc nhiều nhất
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-white/[0.06] text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default LibraryAnalyticsModal;
