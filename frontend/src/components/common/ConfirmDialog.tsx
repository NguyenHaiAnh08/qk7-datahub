// Lucian UX/UI Prompt #436 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#436
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import './ConfirmDialog.css';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  isDestructive?: boolean;
  confirmVariant?: 'danger' | 'warning' | 'primary' | string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  message,
  confirmText = 'Xác nhận xóa',
  cancelText = 'Hủy',
  isDestructive = true,
  confirmVariant,
  onConfirm,
  onCancel,
}) => {
  const variant = confirmVariant || (isDestructive ? 'danger' : 'warning');
  const isDanger = variant === 'danger';
  const isPrimary = variant === 'primary';
  const displayText = message || description || '';

  const uid = useId().replace(/:/g, '');
  const titleId = `u436t-${uid}`;
  const descId = `u436p-${uid}`;
  const clipId = `u436c-${uid}`;

  const [isDeleting, setIsDeleting] = useState(false);
  const [isGone, setIsGone] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const okBtnRef = useRef<HTMLButtonElement | null>(null);
  const busyRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (open) {
      busyRef.current = false;
      setIsDeleting(false);
      setIsGone(false);
      setLiveStatus('');
      const raf = requestAnimationFrame(() => {
        cancelBtnRef.current?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(raf);
    }
    window.clearTimeout(timerRef.current);
    busyRef.current = false;
    setIsDeleting(false);
    setIsGone(false);
    return undefined;
  }, [open]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const handleCancel = useCallback(() => {
    if (busyRef.current) return;
    onCancel();
  }, [onCancel]);

  const handleConfirm = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;

    if (!isDanger) {
      try {
        await onConfirm();
      } finally {
        busyRef.current = false;
      }
      return;
    }

    // Hiệu ứng Lucian #436: mở nắp thùng rác -> thả tài liệu vào -> nảy thân thùng rồi thực thi xóa
    setIsDeleting(true);
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const delayMs = reduced ? 160 : 1050;

    timerRef.current = window.setTimeout(async () => {
      setLiveStatus('Đang thực hiện xóa');
      setIsGone(true);
      try {
        await onConfirm();
      } finally {
        busyRef.current = false;
      }
    }, delayMs);
  }, [isDanger, onConfirm]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current?.contains(document.activeElement)) {
        const active = document.activeElement;
        if (e.shiftKey && active === cancelBtnRef.current) {
          e.preventDefault();
          okBtnRef.current?.focus({ preventScroll: true });
        } else if (!e.shiftKey && active === okBtnRef.current) {
          e.preventDefault();
          cancelBtnRef.current?.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, handleCancel]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.18 } }}
          onClick={handleCancel}
          className={`u436-wrap fixed inset-0 z-[100] flex items-center justify-center p-4 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md transition-colors duration-200${
            isDeleting ? ' is-del' : ''
          }${isGone ? ' is-gone' : ''}`}
        >
          <motion.div
            ref={dialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.92, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 10, transition: { duration: 0.16 } }}
            transition={{ type: 'spring', stiffness: 360, damping: 26, mass: 0.78 }}
            onClick={(e) => e.stopPropagation()}
            className="u436-d"
          >
            <div
              className={`u436-ic${
                isPrimary ? ' u436-ic--primary' : !isDanger ? ' u436-ic--warn' : ''
              }`}
              aria-hidden="true"
            >
              {isDanger ? (
                <svg viewBox="0 0 32 32">
                  <defs>
                    <clipPath id={clipId}>
                      <rect x="-10" y="-30" width="52" height="40.5" />
                    </clipPath>
                  </defs>
                  <g clipPath={`url(#${clipId})`}>
                    <g className="doc">
                      <path d="M12.5 -1.5h5l3 3v8h-8z" />
                      <path d="M14.5 3.5h3.5M14.5 6h3.5" strokeWidth="1.2" />
                    </g>
                  </g>
                  <g className="lid">
                    <path d="M5.5 9.5h21" />
                    <path d="M12.5 9V7a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 19.5 7v2" />
                  </g>
                  <g className="bd">
                    <path d="M8 10.5l1.3 14.6a2.4 2.4 0 0 0 2.4 2.2h8.6a2.4 2.4 0 0 0 2.4-2.2L24 10.5" />
                    <path d="M13.5 15v7.5M18.5 15v7.5" />
                  </g>
                </svg>
              ) : isPrimary ? (
                <CheckCircle2 className="w-8 h-8" />
              ) : (
                <AlertTriangle className="w-8 h-8" />
              )}
            </div>

            <h3 id={titleId}>{title}</h3>
            <p id={descId}>{displayText}</p>

            <div className="u436-bs">
              <button
                ref={cancelBtnRef}
                type="button"
                className="u436-no"
                aria-disabled={isDeleting ? 'true' : undefined}
                onClick={handleCancel}
              >
                {cancelText}
              </button>
              <button
                ref={okBtnRef}
                type="button"
                className={`u436-ok${
                  isPrimary ? ' u436-ok--primary' : !isDanger ? ' u436-ok--warn' : ''
                }`}
                aria-disabled={isDeleting ? 'true' : undefined}
                onClick={handleConfirm}
              >
                {isDeleting ? 'Đang xóa…' : confirmText}
              </button>
            </div>

            <p className="u436-live" role="status" aria-live="polite">
              {liveStatus}
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
