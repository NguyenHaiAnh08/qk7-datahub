import React, { useLayoutEffect, useMemo, useRef } from 'react';
import {
  FileText,
  Eye,
  Pencil,
  Trash2,
  Lock,
} from 'lucide-react';
import { Tooltip, Skeleton } from 'antd';
import { DocumentItem } from '../../types';
import { formatDate } from '../../utils/dateUtils';
import { formatFileSize } from '../../utils/formatFileSize';
import { TacticalEmptyState } from '../common/TacticalEmptyState';
import { CompactDownloadButton } from '../common/CompactDownloadButton';
import { PaginationBar } from '../common/PaginationBar';
import { usePageTransition } from '../common/PageTransitionStage';
import { useAuth } from '../../hooks/useAuth';

export interface DocumentTableProps {
  documents: DocumentItem[];
  userClearanceLevel: number;
  loading?: boolean;
  fetching?: boolean;
  filterKey?: string;
  currentPage: number;
  totalPages: number;
  totalItems: number;
  searchQuery?: string;
  onClearFilters?: () => void;
  onPageChange: (page: number) => void;
  onPreview: (doc: DocumentItem) => void;
  onDownload: (doc: DocumentItem, signal?: AbortSignal) => Promise<(() => void) | void> | (() => void) | void;
  onCancelDownload?: (doc: DocumentItem) => void;
  onEdit?: (doc: DocumentItem) => void;
  onDelete?: (doc: DocumentItem) => void;
}

export const DocumentTable: React.FC<DocumentTableProps> = ({
  documents,
  userClearanceLevel,
  loading = false,
  fetching = false,
  filterKey,
  currentPage,
  totalPages,
  totalItems,
  searchQuery,
  onClearFilters,
  onPageChange,
  onPreview,
  onDownload,
  onCancelDownload,
  onEdit,
  onDelete,
}) => {
  const { user, hasPermission } = useAuth();
  const tbodyRef = usePageTransition<HTMLTableSectionElement>(currentPage, { mode: 'row' });
  const isAdminUser = (user?.roles || []).includes('ROL-01');

  // Lucian #292 Sticky-Safe Row Reflow cho chế độ Bảng (không đặt transform lên <tr> hay cột sticky)
  const docIdsKey = useMemo(() => documents.map((d) => d.file_id).join(','), [documents]);
  const effectiveFilterKey = filterKey ?? `${searchQuery || ''}|${totalItems}`;
  const prevRowTopsRef = useRef<Map<string, number>>(new Map());
  const hasHydratedRef = useRef<boolean>(false);
  const prevTbodyElRef = useRef<HTMLTableSectionElement | null>(null);
  const prevFilterRef = useRef<string>(effectiveFilterKey);
  const prevIdsRef = useRef<string>(docIdsKey);
  const prevPageRef = useRef<number>(currentPage);

  useLayoutEffect(() => {
    const tbody = tbodyRef.current;
    if (!tbody) {
      prevTbodyElRef.current = null;
      return;
    }

    const captureRows = () => {
      const tbRect = tbody.getBoundingClientRect();
      const map = new Map<string, number>();
      tbody.querySelectorAll<HTMLTableRowElement>('tr[data-u308-row]').forEach((tr) => {
        const id = tr.dataset.u308Row;
        if (!id) return;
        const r = tr.getBoundingClientRect();
        if (r.height > 0) map.set(id, r.top - tbRect.top);
      });
      prevRowTopsRef.current = map;
    };

    if (fetching) {
      if (prevRowTopsRef.current.size === 0) captureRows();
      return;
    }

    const remounted = prevTbodyElRef.current !== tbody;
    const filterChanged = prevFilterRef.current !== effectiveFilterKey;
    const idsChanged = prevIdsRef.current !== docIdsKey;
    const pageChanged = prevPageRef.current !== currentPage;
    const purePageNavigation = pageChanged && !filterChanged;

    prevTbodyElRef.current = tbody;
    prevFilterRef.current = effectiveFilterKey;
    prevIdsRef.current = docIdsKey;
    prevPageRef.current = currentPage;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (loading) {
      return;
    }

    if (!hasHydratedRef.current) {
      hasHydratedRef.current = true;
      captureRows();
      return;
    }

    if (remounted || purePageNavigation || reducedMotion || (!filterChanged && !idsChanged)) {
      captureRows();
      return;
    }

    const prevMap = prevRowTopsRef.current;

    const tbRect = tbody.getBoundingClientRect();
    const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>('tr[data-u308-row]'));
    const restingTops = new Map<string, number>();

    rows.forEach((tr) => {
      const id = tr.dataset.u308Row;
      if (!id) return;
      tr.querySelectorAll<HTMLElement>('[data-u308-ph], [data-u308-tx], [data-u308-fade]').forEach((cell) => {
        if (typeof cell.getAnimations === 'function') {
          cell.getAnimations().forEach((a) => a.cancel());
        }
      });
      const r = tr.getBoundingClientRect();
      if (r.height > 0) restingTops.set(id, r.top - tbRect.top);
    });

    rows.forEach((tr, idx) => {
      if (idx >= 16) return;
      const id = tr.dataset.u308Row;
      if (!id) return;
      const nextTop = restingTops.get(id);
      if (nextTop === undefined) return;
      const prevTop = prevMap.get(id);
      const delay = Math.min(idx, 14) * 22;
      const moveCells = tr.querySelectorAll<HTMLElement>('[data-u308-ph], [data-u308-tx]');
      const fadeCells = tr.querySelectorAll<HTMLElement>('[data-u308-fade]');

      if (prevTop !== undefined) {
        const dy = prevTop - nextTop;
        if (Math.abs(dy) > 1.5) {
          moveCells.forEach((cell) => {
            cell.animate(
              [
                { transform: `translate3d(0, ${dy.toFixed(1)}px, 0)` },
                { transform: 'translate3d(0, 0, 0)' },
              ],
              {
                duration: 380,
                delay,
                easing: 'cubic-bezier(0.3, 1.25, 0.4, 1)',
                fill: 'backwards',
              },
            );
          });
          fadeCells.forEach((cell) => {
            cell.animate(
              [{ opacity: 0.35 }, { opacity: 1 }],
              { duration: 280, delay, easing: 'ease-out', fill: 'backwards' },
            );
          });
        }
      } else {
        moveCells.forEach((cell) => {
          cell.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 10px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: 360,
              delay,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'backwards',
            },
          );
        });
        fadeCells.forEach((cell) => {
          cell.animate(
            [{ opacity: 0 }, { opacity: 1 }],
            { duration: 260, delay, easing: 'ease-out', fill: 'backwards' },
          );
        });
      }
    });

    prevRowTopsRef.current = restingTops;
  }, [docIdsKey, effectiveFilterKey, loading, fetching, currentPage, tbodyRef]);
  // Mã hóa màu 5 cấp độ mật phân hệ Văn bản số (Cấp 1 Công khai Xanh lá Emerald, Cấp 2 Nội bộ Sky, Cấp 3 Amber, Cấp 4 Orange, Cấp 5 Đỏ Quân Kỳ #b91c1c)
  const getLevelBadgeClass = (lv: number) => {
    switch (lv) {
      case 5:
        return 'bg-red-700/15 text-[#b91c1c] dark:bg-red-500/20 dark:text-red-400 border-red-700/35';
      case 4:
        return 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/35';
      case 3:
        return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35';
      case 2:
        return 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300 border-sky-300 dark:border-sky-500/35';
      default:
        return 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/35';
    }
  };

  return (
    <div data-tour="doc-table" className="u308-clip-free bg-white dark:bg-[#111827] rounded-xl overflow-hidden border border-slate-200 dark:border-white/[0.08] flex flex-col transition-colors duration-200">
      <div className="u308-clip-free overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
        <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300 min-w-[980px]">
          <thead data-tour="doc-table-head" className="bg-slate-50/80 dark:bg-white/[0.02] text-slate-500 dark:text-slate-400 text-xs font-semibold border-b border-slate-200 dark:border-white/[0.06]">
            <tr>
              <th className="py-3 px-4 whitespace-nowrap">Số hiệu</th>
              <th className="py-3 px-4 min-w-[240px]">Trích yếu nội dung</th>
              <th className="py-3 px-4 whitespace-nowrap">Thể loại</th>
              <th className="py-3 px-4 whitespace-nowrap">Đơn vị ban hành</th>
              <th className="py-3 px-4 whitespace-nowrap">Ngày BH</th>
              <th className="py-3 px-4 whitespace-nowrap">Độ mật</th>
              <th className="py-3 px-4 whitespace-nowrap">Tệp đính kèm</th>
              <th className="py-3 px-4 text-right whitespace-nowrap qk7-sticky-action-th">Thao tác</th>
            </tr>
          </thead>
          <tbody ref={tbodyRef} className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
            {loading ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={`table-skeleton-${idx}`} className="border-b border-slate-100 dark:border-white/[0.04]">
                  <td className="py-3 px-4"><Skeleton.Button active size="small" style={{ width: 80, height: 20, borderRadius: 4 }} /></td>
                  <td className="py-3 px-4 min-w-[240px]"><Skeleton.Input active size="small" style={{ width: '85%', minWidth: 160, height: 20, borderRadius: 4 }} /></td>
                  <td className="py-3 px-4"><Skeleton.Button active size="small" style={{ width: 90, height: 20, borderRadius: 4 }} /></td>
                  <td className="py-3 px-4"><Skeleton.Button active size="small" style={{ width: 100, height: 20, borderRadius: 4 }} /></td>
                  <td className="py-3 px-4"><Skeleton.Button active size="small" style={{ width: 75, height: 20, borderRadius: 4 }} /></td>
                  <td className="py-3 px-4"><Skeleton.Button active size="small" style={{ width: 65, height: 20, borderRadius: 4 }} /></td>
                  <td className="py-3 px-4"><Skeleton.Button active size="small" style={{ width: 55, height: 20, borderRadius: 4 }} /></td>
                  <td className="py-3 px-4 text-right qk7-sticky-action-td"><Skeleton.Button active size="small" style={{ width: 70, height: 26, borderRadius: 6 }} /></td>
                </tr>
              ))
            ) : documents.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-6 text-center">
                  <TacticalEmptyState
                    title="Không tìm thấy tài liệu phù hợp với bộ lọc"
                    description="Không có tài liệu nào khớp với từ khóa tìm kiếm hoặc bộ lọc văn bản hiện tại."
                    searchQuery={searchQuery}
                    onClearFilters={onClearFilters}
                    compact
                  />
                </td>
              </tr>
            ) : (
              documents.map((doc, idx) => {
                const isRestricted = (doc.security_level_id || 1) > userClearanceLevel;

                return (
                  <tr
                    key={doc.file_id}
                    data-u308-row={doc.file_id}
                    id={idx === 0 ? 'tour-document-card' : undefined}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        data-u308-ph={doc.file_id}
                        className="inline-block font-mono text-xs font-semibold px-2 py-0.5 rounded text-amber-800 bg-amber-500/10 border border-amber-600/25 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/25"
                      >
                        {doc.document_code || '—'}
                      </span>
                    </td>
                    <td data-u308-tx={doc.file_id} className="py-3 px-4 min-w-[240px]">
                      <div className="font-semibold text-slate-900 dark:text-white max-w-xs sm:max-w-md line-clamp-2">
                        {doc.title}
                      </div>
                      {doc.summary && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                          {doc.summary}
                        </div>
                      )}
                    </td>
                    <td data-u308-tx={doc.file_id} className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {doc.doc_type_name || doc.type_name || '—'}
                    </td>
                    <td data-u308-tx={doc.file_id} className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {doc.unit_name || '—'}
                    </td>
                    <td data-u308-tx={doc.file_id} className="py-3 px-4 whitespace-nowrap text-slate-500 dark:text-slate-400">
                      {formatDate(doc.issued_date || doc.issue_date)}
                    </td>
                    <td data-u308-tx={doc.file_id} className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${getLevelBadgeClass(
                          doc.security_level_id || 1
                        )}`}
                      >
                        {doc.security_name || doc.security_level_name || `Cấp ${doc.security_level_id}`}
                      </span>
                    </td>
                    <td data-u308-tx={doc.file_id} className="py-3 px-4 whitespace-nowrap text-slate-500 dark:text-slate-400">
                      <div className="flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                        <span className="text-[11px]">
                          {formatFileSize(doc.file_size ?? doc.file_size_bytes)}
                        </span>
                      </div>
                    </td>
                    <td data-u308-fade={doc.file_id} data-tour={idx === 0 ? 'doc-row-actions' : undefined} className="py-3 px-4 text-right whitespace-nowrap qk7-sticky-action-td">
                      {isRestricted ? (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] text-rose-600 dark:text-rose-400 bg-rose-500/10 px-2 py-1 rounded"
                          title="Vượt cấp độ mật cho phép"
                        >
                          <Lock className="w-3 h-3" /> Giới hạn
                        </span>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                            try {
                              if (typeof window !== 'undefined' && !window.document.fullscreenElement) {
                                window.document.documentElement.requestFullscreen().catch(() => {});
                              }
                            } catch (_) {}
                            onPreview(doc);
                          }}
                            className="qk7-ipad-action-icon p-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-transparent rounded-lg transition cursor-pointer"
                            title="Xem trước tài liệu"
                            aria-label="Xem trước tài liệu"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {(() => {
                            const docLevel = doc.security_level_id || 1;
                            const canDownload = docLevel <= 2 && docLevel <= userClearanceLevel;
                            const isSecretLevel = docLevel >= 3;

                            return (
                              <CompactDownloadButton
                                onDownload={(signal) => onDownload(doc, signal)}
                                onCancel={() => onCancelDownload?.(doc)}
                                size="icon"
                                disabled={!canDownload}
                                disabledTitle={
                                  isSecretLevel
                                    ? 'Tài liệu từ Cấp 3 trở lên chỉ duy nhất cho phép xem trực tiếp, không được phép tải về máy'
                                    : `Cấp độ bảo mật (Cấp ${userClearanceLevel}) không đủ để tải văn bản Cấp ${docLevel}`
                                }
                              />
                            );
                          })()}
                          {onEdit && (() => {
                            return (
                              <button
                                type="button"
                                onClick={() => onEdit(doc)}
                                className="qk7-ipad-action-icon p-1.5 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 dark:text-blue-400 dark:border-transparent rounded-lg transition cursor-pointer"
                                title="Chỉnh sửa văn bản"
                                aria-label="Chỉnh sửa văn bản"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            );
                          })()}
                          {onDelete && (() => {
                            const canDelete = hasPermission('DOC_DELETE');
                            // Nếu user hoàn toàn không có quyền xóa → không hiện nút
                            if (!canDelete) return null;

                            // Non-admin (IT/Văn thư): icon xám + tooltip yêu cầu duyệt
                            // Admin tối cao: icon đỏ + tooltip xóa bình thường
                            const needsApproval = !isAdminUser;
                            const tooltip = needsApproval
                              ? '⚠️ Yêu cầu quyền Admin để xóa vĩnh viễn — bấm để gửi yêu cầu phê duyệt'
                              : 'Xóa văn bản (đưa vào thùng rác)';

                            return (
                              <Tooltip title={tooltip} placement="top" arrow>
                                <button
                                  type="button"
                                  onClick={() => onDelete(doc)}
                                  aria-label={needsApproval ? 'Yêu cầu phê duyệt xóa văn bản' : 'Xóa văn bản'}
                                  className={`qk7-ipad-action-icon p-1.5 rounded-lg transition-all duration-200 ease-[cubic-bezier(.34,1.45,.64,1)] cursor-pointer active:scale-95 btn-tactile ${
                                    needsApproval
                                      ? 'bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-500 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:border-slate-700 hover:text-amber-600 dark:hover:text-amber-400'
                                      : 'bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 dark:text-rose-400 dark:border-transparent'
                                  }`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </Tooltip>
                            );
                          })()}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div data-tour="doc-pagination" className="p-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 bg-slate-50/80 dark:bg-slate-900/60">
          <div>
            Đang hiển thị tài liệu{' '}
            <strong className="font-bold text-slate-900 dark:text-white">{(currentPage - 1) * 30 + 1} - {Math.min(currentPage * 30, totalItems)}</strong> /{' '}
            <strong className="font-bold text-emerald-700 dark:text-emerald-400">{totalItems}</strong> tài liệu
            {' '}(Trang <strong className="font-bold text-slate-900 dark:text-white">{currentPage}</strong>/{totalPages})
          </div>
          <PaginationBar
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={onPageChange}
          />
        </div>
      )}
    </div>
  );
};
