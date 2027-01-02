import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Eye,
  FileText,
  HardDrive,
  Heart,
  Pencil,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { LibraryCover } from './LibraryCover';
import { CompactDownloadButton } from '../common/CompactDownloadButton';
import { HeartBurstButton } from '../common/HeartBurstButton';
import { libraryService } from '../../services/libraryService';
import { formatDate } from '../../utils/dateUtils';
import { formatFileSize } from '../../utils/formatFileSize';
import { isNewLibraryBook } from '../../utils/libraryPreview';
import type { LibraryItem, LibraryReadingItem } from '../../types/library';

export interface LibraryBookDetailModalProps {
  open: boolean;
  item: LibraryItem | null;
  readingProgress?: LibraryReadingItem | null;
  touch?: boolean;
  onClose: () => void;
  onRead: (item: LibraryItem, startPage?: number) => void;
  onToggleFavorite?: (item: LibraryItem) => void;
  onDownload?: (item: LibraryItem, signal?: AbortSignal) => Promise<(() => void) | void>;
  onEdit?: (item: LibraryItem) => void;
  onDelete?: (item: LibraryItem) => void;
}

/**
 * Cửa sổ xem chi tiết sách trước khi mở Phòng đọc lật trang 3D
 * (Cảm hứng từ trang chi tiết sách thuviensachso.edu.vn, chuẩn hóa bảng màu Quân đội QK7)
 */
export const LibraryBookDetailModal: React.FC<LibraryBookDetailModalProps> = ({
  open,
  item,
  readingProgress,
  touch = false,
  onClose,
  onRead,
  onToggleFavorite,
  onDownload,
  onEdit,
  onDelete,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !item) return null;

  const isNew = isNewLibraryBook(item.created_at);
  const hasProgress = Boolean(readingProgress && readingProgress.total_pages > 0);
  const progressPct = readingProgress
    ? readingProgress.completed
      ? 100
      : Math.min(99, Math.max(1, Math.round((readingProgress.last_page / Math.max(1, readingProgress.total_pages)) * 100)))
    : 0;

  const ctaLabel = readingProgress
    ? readingProgress.completed
      ? 'Đọc lại sách'
      : `Đọc tiếp trang ${readingProgress.last_page}`
    : 'Đọc sách';

  const modalContent = (
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center p-3 sm:p-5 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md animate-[lbrFadeBackdrop_180ms_ease-out] transition-colors duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lib-book-detail-title"
      onClick={onClose}
    >
      <div
        data-tour="book-modal"
        className="w-full max-w-[880px] max-h-[92vh] rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-white/[0.1] shadow-2xl overflow-hidden flex flex-col md:flex-row animate-[lbrScaleCard_220ms_cubic-bezier(0.2,0.8,0.2,1)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cột Trái: Ảnh bìa sách kích thước lớn có nếp gáy sách vật lý */}
        <div className="md:w-[255px] lg:w-[270px] shrink-0 bg-slate-100/90 dark:bg-slate-900/80 border-b md:border-b-0 md:border-r border-slate-200 dark:border-white/[0.08] p-5 sm:p-6 flex flex-col items-center justify-center gap-3.5 relative">
          <div className="relative w-[170px] sm:w-[205px] aspect-[2/2.84] rounded-r-lg rounded-l-[3px] shadow-[6px_6px_0_-1px_#f8fafc,7px_7px_0_0_rgba(15,23,42,0.16),0_18px_36px_-12px_rgba(15,23,42,0.45)] dark:shadow-[6px_6px_0_-1px_#1e293b,7px_7px_0_0_rgba(255,255,255,0.12),0_20px_42px_-10px_rgba(0,0,0,0.75)] overflow-hidden bg-white">
            <LibraryCover
              url={libraryService.coverUrl(item.file_id, item.cover_version)}
              alt={`Bìa ${item.title}`}
              title={item.title}
              author={item.author}
              categoryName={item.category_name}
              className="w-full h-full !rounded-none !border-0"
            />
            {isNew && (
              <span className="absolute top-2.5 left-3 z-10 inline-flex items-center px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-extrabold uppercase tracking-wider border border-amber-300/90 shadow-md">
                Mới
              </span>
            )}
            {/* Nếp gáy sách bên trái tạo chiều sâu bìa cứng */}
            <div
              className="pointer-events-none absolute inset-y-0 left-0 w-4"
              style={{
                background:
                  'linear-gradient(to right, rgba(15,23,42,0.28) 0%, rgba(255,255,255,0.25) 35%, rgba(15,23,42,0.08) 65%, transparent 100%)',
              }}
            />
            {/* Ánh mép xấp trang phải */}
            <div
              className="pointer-events-none absolute inset-y-0 right-0 w-1.5"
              style={{
                background: 'linear-gradient(to left, rgba(15,23,42,0.14), transparent)',
              }}
            />
          </div>

          {hasProgress && readingProgress && (
            <div className="w-full max-w-[205px] space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold">
                <span className="text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                  {readingProgress.completed && <CheckCircle2 className="w-3.5 h-3.5" />}
                  {readingProgress.completed ? 'Đã đọc xong' : `Trang ${readingProgress.last_page}/${readingProgress.total_pages}`}
                </span>
                <span className="tabular-nums text-slate-500 dark:text-slate-400">{progressPct}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500" style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          )}
        </div>

        {/* Cột Phải: Thông tin biên mục, tóm tắt & Nút hành động Đọc sách */}
        <div className="flex-1 min-w-0 flex flex-col max-h-[60vh] md:max-h-[92vh]">
          <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-4">
            {/* Hàng trên cùng: Thể loại + Mã tài liệu + Nút đóng */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                {isNew && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-extrabold uppercase tracking-wider bg-red-600 text-white border border-amber-300/80">
                    Mới
                  </span>
                )}
                {item.category_name && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-bold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30">
                    {item.category_name}
                  </span>
                )}
                {item.document_code && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 tabular-nums">
                    {item.document_code}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng chi tiết sách"
                className={`shrink-0 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer ${
                  touch ? 'w-11 h-11' : 'w-8 h-8'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tiêu đề sách */}
            <div>
              <h2
                id="lib-book-detail-title"
                className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug"
              >
                {item.title}
              </h2>

              {/* Dải thông số nhanh */}
              <div className="mt-2.5 flex items-center gap-3 flex-wrap text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                {Boolean(item.page_count) && (
                  <span className="inline-flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    <strong className="text-slate-800 dark:text-slate-200">{item.page_count}</strong> trang
                  </span>
                )}
                {Boolean(item.publish_year) && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    Xuất bản <strong className="text-slate-800 dark:text-slate-200">{item.publish_year}</strong>
                  </span>
                )}
                {Boolean(item.file_size) && (
                  <span className="inline-flex items-center gap-1">
                    <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                    {formatFileSize(item.file_size)}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <Eye className="w-3.5 h-3.5 text-slate-400" />
                  <strong className="text-slate-800 dark:text-slate-200">{item.view_count ?? 0}</strong> lượt đọc
                </span>
                <span className={`inline-flex items-center gap-1 ${item.is_favorited ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                  <Heart className={`w-3.5 h-3.5 ${item.is_favorited ? 'fill-current' : 'text-rose-500'}`} />
                  <strong className="text-slate-800 dark:text-slate-200">{item.favorite_count ?? 0}</strong> yêu thích
                </span>
                {Boolean(item.bookmark_count) && (
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                    <Bookmark className="w-3.5 h-3.5 fill-current" />
                    <strong>{item.bookmark_count}</strong> kẹp trang
                  </span>
                )}
              </div>
            </div>

            {/* Lưới thông tin biên mục */}
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 py-3 border-y border-slate-100 dark:border-white/[0.07] text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-0.5">
                  <User className="w-3.5 h-3.5" /> Tác giả / Chủ biên
                </dt>
                <dd className="font-semibold text-slate-800 dark:text-slate-200">
                  {item.author || 'Chưa ghi tác giả'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-0.5">
                  <Building2 className="w-3.5 h-3.5" /> Đơn vị quản lý
                </dt>
                <dd className="font-semibold text-slate-800 dark:text-slate-200">
                  {item.unit_name || '—'}
                </dd>
              </div>
              {item.publisher && (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400 mb-0.5">Nhà xuất bản</dt>
                  <dd className="font-semibold text-slate-800 dark:text-slate-200">{item.publisher}</dd>
                </div>
              )}
              <div>
                <dt className="text-slate-500 dark:text-slate-400 mb-0.5">Cập nhật thư viện</dt>
                <dd className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                  {formatDate(item.updated_at || item.created_at)}
                </dd>
              </div>
            </dl>

            {/* Tóm tắt nội dung */}
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-300">Tóm tắt nội dung</div>
              {item.summary && item.summary.trim() ? (
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {item.summary.trim()}
                </p>
              ) : (
                <p className="text-xs italic text-slate-400 dark:text-slate-500">
                  Tài liệu chưa có phần tóm tắt nội dung. Nhấn "Đọc sách" để mở lật xem trực tiếp các trang.
                </p>
              )}
            </div>
          </div>

          {/* Thanh hành động chân cửa sổ */}
          <div className="px-4 sm:px-5 py-3.5 bg-slate-50 dark:bg-slate-900/70 border-t border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2 flex-wrap shrink-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => onRead(item, readingProgress && !readingProgress.completed ? readingProgress.last_page : undefined)}
                className={`inline-flex items-center justify-center gap-2 px-4 whitespace-nowrap rounded-xl bg-emerald-800 hover:bg-emerald-900 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold shadow-sm transition-colors cursor-pointer active:scale-[0.98] ${
                  touch ? 'min-h-[44px]' : 'h-10'
                }`}
              >
                <BookOpen className="w-4 h-4" />
                {ctaLabel}
              </button>

              {onToggleFavorite && (
                <HeartBurstButton
                  liked={Boolean(item.is_favorited)}
                  count={item.favorite_count ?? 0}
                  label={item.is_favorited ? 'Đã yêu thích' : 'Yêu thích'}
                  variant="pill"
                  touch={touch}
                  ariaLabel={item.is_favorited ? `Bỏ yêu thích ${item.title}` : `Yêu thích ${item.title}`}
                  title={item.is_favorited ? 'Bỏ khỏi danh sách yêu thích' : 'Thêm vào yêu thích'}
                  onToggle={() => onToggleFavorite(item)}
                />
              )}

              {onDownload && (
                <CompactDownloadButton
                  size="compact"
                  idleLabel="Tải PDF"
                  showLabelOnCompact
                  onDownload={(signal) => onDownload(item, signal)}
                />
              )}
            </div>

            {(onEdit || onDelete) && (
              <div className="flex items-center gap-1.5">
                {onEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onEdit(item);
                    }}
                    title="Chỉnh sửa biên mục"
                    aria-label="Chỉnh sửa biên mục"
                    className={`inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer ${
                      touch ? 'w-11 h-11' : 'w-9 h-9'
                    }`}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
                {onDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onDelete(item);
                    }}
                    title="Đưa vào thùng rác"
                    aria-label="Đưa vào thùng rác"
                    className={`inline-flex items-center justify-center rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer ${
                      touch ? 'w-11 h-11' : 'w-9 h-9'
                    }`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};

export default LibraryBookDetailModal;
