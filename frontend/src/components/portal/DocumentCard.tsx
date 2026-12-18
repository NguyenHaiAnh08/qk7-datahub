import React from 'react';
import { Eye, Lock } from 'lucide-react';
import { DocumentItem } from '../../types';
import { formatDate } from '../../utils/dateUtils';
import { formatFileSize } from '../../utils/formatFileSize';
import { CompactDownloadButton } from '../common/CompactDownloadButton';

export interface DocumentCardProps {
  document: DocumentItem;
  userClearanceLevel: number;
  onPreview: (doc: DocumentItem) => void;
  onDownload: (doc: DocumentItem, signal?: AbortSignal) => Promise<(() => void) | void> | (() => void) | void;
  onCancelDownload?: (doc: DocumentItem) => void;
}

export const DocumentCard: React.FC<DocumentCardProps> = ({
  document,
  userClearanceLevel,
  onPreview,
  onDownload,
  onCancelDownload,
}) => {
  const isRestricted = (document.security_level_id || 1) > userClearanceLevel;

  // Mã hóa màu 5 cấp độ mật phân hệ Văn bản số (riêng Văn bản số: Công khai Cấp 1 mang màu Xanh lá Emerald)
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

  const docLevel = document.security_level_id || 1;
  // Cấp 1, 2: được tải về nếu clearance >= docLevel. Từ cấp 3 trở đi (Cấp 3, 4, 5): CHỈ ĐƯỢC XEM, KHÔNG ĐƯỢC TẢI VỀ
  const canDownload = docLevel <= 2 && docLevel <= userClearanceLevel;
  const isSecretLevel = docLevel >= 3;

  return (
    <div className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-white/[0.08] flex flex-col justify-between hover:border-emerald-600/40 dark:hover:border-emerald-500/40 transition-colors duration-150 group h-full shadow-xs">
      <div>
        {/* Top Badges */}
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span
            data-u308-ph={document.file_id}
            className="font-mono text-xs font-semibold px-1.5 py-0.5 rounded text-amber-800 bg-amber-500/10 border border-amber-600/25 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/25 tracking-wide truncate"
          >
            {document.document_code || '—'}
          </span>
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded border shrink-0 ${getLevelBadgeClass(
              document.security_level_id || 1
            )}`}
          >
            {document.security_name || document.security_level_name || `Cấp ${document.security_level_id}`}
          </span>
        </div>

        {/* Title / Trích yếu nội dung: Chuẩn 3 dòng cho văn bản quân sự dài, không flex để line-clamp chuẩn 100% */}
        <div className="min-h-[3.85rem] mb-2 overflow-hidden">
          <h4
            className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors line-clamp-3 leading-snug"
            title={document.title}
          >
            {document.title}
          </h4>
        </div>

        {/* Summary: Cố định chuẩn chiều cao 2.25rem, tách biệt hoàn toàn không bị đè chữ */}
        <div className="min-h-[2.25rem] mb-3 overflow-hidden">
          {document.summary ? (
            <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed" title={document.summary}>
              {document.summary}
            </p>
          ) : (
            <p className="text-[11px] text-slate-400/80 dark:text-slate-500/80 italic line-clamp-1 leading-relaxed">
              Văn bản số hóa lưu trữ chuẩn Trung tâm dữ liệu số
            </p>
          )}
        </div>

        {/* Metadata Details: Mỗi dòng chuẩn 1 dòng duy nhất, không co giãn gây lệch hàng */}
        <div className="space-y-1.5 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800/80 pt-2.5">
          <div className="flex items-center justify-between gap-2.5">
            <span className="text-slate-400 dark:text-slate-500 shrink-0">Thể loại:</span>
            <span
              className="text-slate-700 dark:text-slate-300 font-medium text-right flex-1 truncate"
              title={document.doc_type_name || document.type_name}
            >
              {document.doc_type_name || document.type_name || '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2.5">
            <span className="text-slate-400 dark:text-slate-500 shrink-0">Đơn vị:</span>
            <span
              className="text-slate-700 dark:text-slate-300 font-medium text-right flex-1 truncate"
              title={document.unit_name}
            >
              {document.unit_name || '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2.5">
            <span className="text-slate-400 dark:text-slate-500 shrink-0">Ngày BH:</span>
            <span className="text-slate-700 dark:text-slate-300 font-medium text-right">
              {formatDate(document.issued_date || document.issue_date)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2.5">
            <span className="text-slate-400 dark:text-slate-500 shrink-0">Dung lượng:</span>
            <span className="text-slate-700 dark:text-slate-300 font-medium text-right">
              {formatFileSize(document.file_size ?? document.file_size_bytes)}
            </span>
          </div>
        </div>
      </div>

      {/* Action Footer: Luôn ghim sát đáy thẻ */}
      <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
        {isRestricted ? (
          <div className="w-full min-h-[40px] py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-center justify-center gap-1.5">
            <Lock className="w-3.5 h-3.5" />
            <span>Giới hạn quyền truy cập</span>
          </div>
        ) : (
          <>
            <button
              onClick={() => {
                try {
                  if (typeof window !== 'undefined' && !window.document.fullscreenElement) {
                    window.document.documentElement.requestFullscreen().catch(() => {});
                  }
                } catch (_) {}
                onPreview(document);
              }}
              className="qk7-ipad-touch-btn flex-1 min-h-[40px] py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Xem văn bản PDF</span>
            </button>
            <CompactDownloadButton
              onDownload={(signal) => onDownload(document, signal)}
              onCancel={() => onCancelDownload?.(document)}
              disabled={!canDownload}
              disabledTitle={
                isSecretLevel
                  ? 'Tài liệu từ Cấp 3 trở lên chỉ duy nhất cho phép xem trực tiếp, không được phép tải về máy'
                  : `Cấp độ bảo mật (Cấp ${userClearanceLevel}) không đủ để tải văn bản Cấp ${docLevel}`
              }
              fileSize={formatFileSize(document.file_size ?? document.file_size_bytes)}
              size="normal"
            />
          </>
        )}
      </div>
    </div>
  );
};
