/* Lucian UX/UI Prompt #032 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#032 */
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { formatFileSize } from '../../utils/formatFileSize';
import './LibraryPdfDropzone.css';

const MAX_PDF_BYTES = 50 * 1024 * 1024;

const EXT_COLORS: Record<string, string> = {
  pdf: '#DC2626',
  png: '#0284C7',
  jpg: '#15803D',
  jpeg: '#15803D',
  doc: '#2563EB',
  docx: '#2563EB',
  xls: '#15803D',
  xlsx: '#15803D',
};

export interface LibraryPdfDropzoneHandle {
  openPicker: () => void;
}

export interface LibraryPdfDropzoneProps {
  file: File | null;
  isEdit: boolean;
  existingFileName?: string | null;
  existingFileSize?: number | string | null;
  existingPageCount?: number | null;
  parsing?: boolean;
  parseError?: string | null;
  saving?: boolean;
  duplicateTitle?: string | null;
  hasMissingError?: boolean;
  disabled?: boolean;
  onFileAccepted: (file: File) => void;
  onFileClear: () => void;
  onRetryParse?: () => void;
  onValidationError?: (message: string) => void;
}

interface RejectedRow {
  id: number;
  name: string;
  ext: string;
  size: number;
  reason: string;
}

type CheckPhase = 'idle' | 'checking' | 'ready';

export const LibraryPdfDropzone = forwardRef<LibraryPdfDropzoneHandle, LibraryPdfDropzoneProps>(({
  file,
  isEdit,
  existingFileName,
  existingFileSize,
  existingPageCount,
  parsing = false,
  parseError = null,
  saving = false,
  duplicateTitle = null,
  hasMissingError = false,
  disabled = false,
  onFileAccepted,
  onFileClear,
  onRetryParse,
  onValidationError,
}, ref) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const rafRef = useRef<number>(0);
  const [isOver, setIsOver] = useState(false);
  const [phase, setPhase] = useState<CheckPhase>('idle');
  const [progress, setProgress] = useState(0);
  const [rowKey, setRowKey] = useState(0);
  const [rejected, setRejected] = useState<RejectedRow | null>(null);

  const openPicker = useCallback(() => {
    if (disabled) return;
    inputRef.current?.click();
  }, [disabled]);

  useImperativeHandle(ref, () => ({ openPicker }), [openPicker]);

  const stopAnim = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  useEffect(() => () => stopAnim(), [stopAnim]);

  // Reset internal progress when parent clears file (e.g., modal re-opened)
  useEffect(() => {
    if (!file) {
      stopAnim();
      setPhase('idle');
      setProgress(0);
    }
  }, [file, stopAnim]);

  // Smooth active progress animation while parsing or uploading to server
  useEffect(() => {
    if (!file) return undefined;
    if (!parsing && !saving) {
      if (phase === 'ready') setProgress(1);
      return undefined;
    }
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setProgress(0.72);
      return undefined;
    }
    stopAnim();
    const t0 = performance.now();
    const tick = (now: number) => {
      const elapsed = now - t0;
      // Asymptotic ease towards 0.92 while waiting for real server response
      const pct = 0.14 + 0.78 * (1 - Math.exp(-elapsed / (saving ? 1600 : 2800)));
      setProgress(pct);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => stopAnim();
  }, [file, parsing, saving, phase, stopAnim]);

  const animateReadyCheck = useCallback((nextFile: File) => {
    stopAnim();
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setRowKey((k) => k + 1);
    if (reduced) {
      setProgress(1);
      setPhase('ready');
      return;
    }
    setPhase('checking');
    setProgress(0.06);
    const t0 = performance.now();
    const duration = Math.min(820, Math.max(460, 420 + (nextFile.size / MAX_PDF_BYTES) * 340));
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      setProgress(p);
      if (p < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
        setPhase('ready');
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [stopAnim]);

  const handleCandidate = useCallback(async (picked: File | undefined) => {
    if (!picked || disabled) return;
    const ext = (picked.name.split('.').pop() || '').toLowerCase();
    if (ext !== 'pdf') {
      const msg = 'Chỉ chấp nhận tệp định dạng PDF.';
      setRejected({ id: Date.now(), name: picked.name, ext, size: picked.size, reason: msg });
      onValidationError?.(msg);
      return;
    }
    if (picked.size > MAX_PDF_BYTES) {
      const msg = `Tệp ${formatFileSize(picked.size)} vượt giới hạn tối đa 50 MB.`;
      setRejected({ id: Date.now(), name: picked.name, ext, size: picked.size, reason: msg });
      onValidationError?.(msg);
      return;
    }
    // Quick client-side PDF magic header check (%PDF-)
    try {
      const header = await picked.slice(0, 5).text();
      if (!header.startsWith('%PDF-')) {
        const msg = 'Tệp không đúng cấu trúc PDF chuẩn (%PDF-).';
        setRejected({ id: Date.now(), name: picked.name, ext, size: picked.size, reason: msg });
        onValidationError?.(msg);
        return;
      }
    } catch {
      // Nếu trình duyệt không hỗ trợ Blob.text(), để backend kiểm tra định dạng
    }

    setRejected(null);
    onFileAccepted(picked);
    animateReadyCheck(picked);
  }, [disabled, onFileAccepted, onValidationError, animateReadyCheck]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    void handleCandidate(picked);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    if (disabled) return;
    dragDepthRef.current += 1;
    setIsOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDragLeave = () => {
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setIsOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsOver(false);
    if (disabled) return;
    const picked = e.dataTransfer.files?.[0];
    void handleCandidate(picked);
  };

  const activeBusy = Boolean(file && (phase === 'checking' || parsing || saving));
  const activeFail = Boolean(file && !activeBusy && parseError);
  const activeWarn = Boolean(file && !activeBusy && !activeFail && duplicateTitle);
  const activeDone = Boolean(file && !activeBusy && !activeFail && !activeWarn && phase === 'ready');

  const rowStateClass = activeFail
    ? 'fail'
    : activeWarn
      ? 'warn'
      : activeDone
        ? 'done'
        : '';

  const shownProgress = activeFail
    ? 0.62
    : activeWarn
      ? 1
      : activeDone
        ? 1
        : progress;

  const activeSubtitle = (() => {
    if (!file) return '';
    if (saving) return `Đang tải lên máy chủ · ${Math.round(shownProgress * 100)}%`;
    if (parsing) return `Đang trích xuất thông tin PDF · ${Math.round(shownProgress * 100)}%`;
    if (phase === 'checking') {
      const doneBytes = Math.round(file.size * shownProgress);
      return `${formatFileSize(doneBytes)} / ${formatFileSize(file.size)} · ${Math.round(shownProgress * 100)}%`;
    }
    if (parseError) return parseError;
    if (duplicateTitle) return `Trùng nội dung với "${duplicateTitle}"`;
    return `${formatFileSize(file.size)} · Đã kiểm tra PDF hợp lệ`;
  })();

  const existingBytesNum = Number(existingFileSize || 0);
  const existingMeta = [
    existingBytesNum > 0 ? formatFileSize(existingBytesNum) : null,
    existingPageCount && existingPageCount > 0 ? `${existingPageCount} trang` : null,
    'Đang lưu trong thư viện',
  ].filter(Boolean).join(' · ');

  return (
    <div className={`u032${isOver ? ' is-over' : ''}${hasMissingError ? ' is-error' : ''}`}>
      <button
        type="button"
        className="u032-zone"
        disabled={disabled}
        onClick={openPicker}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        aria-label={isEdit ? 'Chọn hoặc kéo tệp PDF mới để thay thế' : 'Chọn hoặc kéo tệp PDF vào đây'}
      >
        <svg className="u032-dash" aria-hidden="true">
          <rect width="100%" height="100%" rx="21" />
        </svg>
        <span className="u032-orb" aria-hidden="true">
          <svg viewBox="0 0 28 28">
            <path d="M8.5 20.5H7a5 5 0 0 1-.6-10 7 7 0 0 1 13.4-1.6A5.5 5.5 0 0 1 21 20.5h-1.5M14 13v10M10.5 16.5L14 13l3.5 3.5" />
          </svg>
        </span>
        <b>
          {isOver ? (
            <>Thả tệp PDF vào đây ngay</>
          ) : isEdit ? (
            <>Kéo tệp PDF mới hoặc <em>chọn để thay thế</em></>
          ) : (
            <>Kéo tệp PDF vào đây hoặc <em>chọn tệp</em></>
          )}
        </b>
        <small>
          {isEdit
            ? 'Để trống nếu giữ tệp hiện tại · Chỉ PDF tối đa 50 MB'
            : 'Chỉ định dạng PDF · Dung lượng tối đa 50 MB'}
        </small>
      </button>

      <input
        ref={inputRef}
        className="u032-file"
        type="file"
        accept=".pdf,application/pdf"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleInputChange}
      />

      {(file || rejected || (isEdit && existingFileName)) && (
        <ul className="u032-list" aria-live="polite">
          {rejected && (
            <li
              key={`rej-${rejected.id}`}
              className="u032-row fail"
              style={{ '--p': '0.62' } as React.CSSProperties}
            >
              <span
                className="u032-ic"
                style={{ '--c': EXT_COLORS[rejected.ext] || '#64748B' } as React.CSSProperties}
                aria-hidden="true"
              >
                {(rejected.ext.slice(0, 3).toUpperCase() || 'FILE')}
              </span>
              <span className="u032-meta">
                <b title={rejected.name}>{rejected.name}</b>
                <small title={rejected.reason}>{rejected.reason}</small>
              </span>
              <span className="u032-actions">
                <button
                  type="button"
                  className="u032-retry"
                  disabled={disabled}
                  onClick={openPicker}
                >
                  Chọn lại
                </button>
                <button
                  type="button"
                  className="u032-clear"
                  aria-label="Đóng thông báo tệp lỗi"
                  onClick={() => setRejected(null)}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
              <span className="u032-bar" aria-hidden="true" />
            </li>
          )}

          {file && (
            <li
              key={`file-${rowKey}-${file.name}`}
              className={`u032-row${rowStateClass ? ` ${rowStateClass}` : ''}`}
              style={{ '--p': shownProgress.toFixed(3) } as React.CSSProperties}
            >
              <span
                className="u032-ic"
                style={{ '--c': EXT_COLORS.pdf } as React.CSSProperties}
                aria-hidden="true"
              >
                PDF
              </span>
              <span className="u032-meta">
                <b title={file.name}>{file.name}</b>
                <small title={activeSubtitle}>{activeSubtitle}</small>
              </span>
              <span className="u032-actions">
                {activeFail && onRetryParse ? (
                  <button
                    type="button"
                    className="u032-retry"
                    disabled={disabled}
                    onClick={onRetryParse}
                  >
                    Thử lại
                  </button>
                ) : activeWarn ? (
                  <button
                    type="button"
                    className="u032-swap"
                    disabled={disabled}
                    onClick={openPicker}
                  >
                    Đổi tệp
                  </button>
                ) : (
                  <span className="u032-st" aria-hidden="true">
                    {activeBusy ? (
                      <span className="u032-spin" />
                    ) : (
                      <svg viewBox="0 0 16 16">
                        <path d="M3.5 8.4l3 3 6-6.4" />
                      </svg>
                    )}
                  </span>
                )}
                {!saving && !parsing && (
                  <button
                    type="button"
                    className="u032-clear"
                    disabled={disabled}
                    aria-label="Gỡ tệp PDF đã chọn"
                    title="Gỡ tệp đã chọn"
                    onClick={onFileClear}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </span>
              <span className="u032-bar" aria-hidden="true" />
            </li>
          )}

          {!file && isEdit && existingFileName && (
            <li
              key={`existing-${existingFileName}`}
              className="u032-row done"
              style={{ '--p': '1' } as React.CSSProperties}
            >
              <span
                className="u032-ic"
                style={{ '--c': EXT_COLORS.pdf } as React.CSSProperties}
                aria-hidden="true"
              >
                PDF
              </span>
              <span className="u032-meta">
                <b title={existingFileName}>{existingFileName}</b>
                <small title={existingMeta}>{existingMeta}</small>
              </span>
              <span className="u032-actions">
                <span className="u032-st" aria-hidden="true">
                  <svg viewBox="0 0 16 16">
                    <path d="M3.5 8.4l3 3 6-6.4" />
                  </svg>
                </span>
              </span>
              <span className="u032-bar" aria-hidden="true" />
            </li>
          )}
        </ul>
      )}
    </div>
  );
});

LibraryPdfDropzone.displayName = 'LibraryPdfDropzone';

export default LibraryPdfDropzone;
