// Lucian UX/UI Prompt #269 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#269
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Trash2, X } from 'lucide-react';
import './TypeConfirmPurgeModal.css';

export interface TypeConfirmPurgeModalProps {
  open: boolean;
  title: string;
  codeLabel?: string;
  warningTitle: string;
  warningDescription: string;
  confirmPhrase: string;
  confirmText: string;
  cancelText?: string;
  value: string;
  onChange: (next: string) => void;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const TypeConfirmPurgeModal: React.FC<TypeConfirmPurgeModalProps> = ({
  open,
  title,
  codeLabel = 'SEC-PURGE-CONFIRM',
  warningTitle,
  warningDescription,
  confirmPhrase,
  confirmText,
  cancelText = 'Hủy bỏ',
  value,
  onChange,
  onConfirm,
  onCancel,
}) => {
  const uid = useId().replace(/:/g, '');
  const titleId = `u269-ht-${uid}`;

  const inputRef = useRef<HTMLInputElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const fragRef = useRef<HTMLDivElement | null>(null);
  const lastLenRef = useRef<number>(0);
  const busyRef = useRef<boolean>(false);
  const timerRef = useRef<number | undefined>(undefined);

  const [shaking, setShaking] = useState(false);
  const [shattered, setShattered] = useState(false);

  // Tính số ký tự khớp chính xác từ đầu cụm confirmPhrase
  let matchedPrefix = 0;
  while (matchedPrefix < value.length && value[matchedPrefix] === confirmPhrase[matchedPrefix]) {
    matchedPrefix++;
  }
  const isExactMatch = value === confirmPhrase;

  useEffect(() => {
    if (open) {
      busyRef.current = false;
      lastLenRef.current = 0;
      setShaking(false);
      setShattered(false);
      if (fragRef.current) fragRef.current.innerHTML = '';
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const t = window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, reduced ? 0 : 180);
      return () => window.clearTimeout(t);
    }
    window.clearTimeout(timerRef.current);
    busyRef.current = false;
    setShattered(false);
    return undefined;
  }, [open]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    let k = 0;
    while (k < nextVal.length && nextVal[k] === confirmPhrase[k]) k++;

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (nextVal.length > lastLenRef.current && k < nextVal.length && !reduced) {
      setShaking(false);
      requestAnimationFrame(() => setShaking(true));
    }
    lastLenRef.current = nextVal.length;
    onChange(nextVal);
  };

  const runShatter = useCallback(() => {
    const fr = fragRef.current;
    const stage = stageRef.current;
    if (!fr || !stage) return;
    fr.innerHTML = '';

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const w = Math.max(200, Math.round(stage.clientWidth));
    const h = Math.max(56, Math.round(stage.clientHeight));
    const stepX = Math.max(18, Math.round(w / 16));
    const stepY = Math.max(12, Math.round(h / 5));

    for (let y = 0; y < h; y += stepY) {
      for (let x = 0; x < w; x += stepX) {
        const piece = document.createElement('span');
        piece.style.cssText = `left:${x}px;top:${y}px;width:${stepX}px;height:${stepY}px`;
        fr.appendChild(piece);
        if (typeof piece.animate === 'function') {
          piece.animate(
            [
              { transform: 'none', opacity: 1 },
              {
                transform: `translate(${((Math.random() - 0.35) * 90).toFixed(0)}px,${(38 + Math.random() * 110).toFixed(0)}px) rotate(${((Math.random() - 0.5) * 200).toFixed(0)}deg) scale(.4)`,
                opacity: 0,
              },
            ],
            {
              duration: 640 + Math.random() * 260,
              delay: (x / w) * 180 + Math.random() * 70,
              easing: 'cubic-bezier(.5,0,.8,.6)',
              fill: 'forwards',
            }
          );
        }
      }
    }
  }, []);

  const handleConfirmClick = useCallback(() => {
    if (!isExactMatch || busyRef.current) return;
    busyRef.current = true;
    setShattered(true);
    runShatter();

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    timerRef.current = window.setTimeout(async () => {
      try {
        await onConfirm();
      } finally {
        busyRef.current = false;
      }
    }, reduced ? 100 : 540);
  }, [isExactMatch, onConfirm, runShatter]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.16 } }}
          onClick={() => {
            if (!busyRef.current) onCancel();
          }}
          className="u269 fixed inset-0 z-50 flex items-center justify-center p-4 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md transition-colors duration-200"
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={{ opacity: 0, scale: 0.95, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8, transition: { duration: 0.15 } }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="u269-md"
          >
            <div className="u269-head">
              <div className="min-w-0">
                <h4 id={titleId} className="u269-ht">
                  <i aria-hidden="true">!</i>
                  <span>{title}</span>
                </h4>
                {codeLabel && <span className="u269-code">{codeLabel}</span>}
              </div>
              <button
                type="button"
                className="u269-close"
                aria-label="Đóng hộp thoại"
                onClick={() => {
                  if (!busyRef.current) onCancel();
                }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Khối cảnh báo dữ liệu sẽ vỡ vụn khi xác nhận dọn rỗng */}
            <div ref={stageRef} className={`u269-stage${shattered ? ' is-gone' : ''}`}>
              <div className="u269-pc">
                <b>{warningTitle}</b>
                <span>{warningDescription}</span>
              </div>
              <div className="u269-em" aria-hidden="true">
                Đang dọn rỗng thùng rác…
              </div>
              <div ref={fragRef} className="u269-fr" aria-hidden="true" />
            </div>

            <p className="u269-desc">
              Nhập chính xác cụm chữ dưới đây để mở khóa nút xác nhận:
            </p>

            <div className="u269-nm" aria-hidden="true">
              {confirmPhrase.split('').map((ch, idx) => (
                <span key={`${idx}-${ch}`} className={idx < matchedPrefix ? 'is-ok' : undefined}>
                  {ch}
                </span>
              ))}
            </div>

            <input
              ref={inputRef}
              type="text"
              className={`u269-in${shaking ? ' is-shake' : ''}`}
              aria-label={`Nhập chính xác ${confirmPhrase} để xác nhận`}
              placeholder={confirmPhrase}
              value={value}
              disabled={shattered}
              autoComplete="off"
              spellCheck={false}
              onAnimationEnd={() => setShaking(false)}
              onChange={handleInputChange}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && isExactMatch) {
                  e.preventDefault();
                  handleConfirmClick();
                }
              }}
            />

            <div className="u269-bs">
              <button
                type="button"
                className="u269-cx"
                disabled={shattered}
                onClick={onCancel}
              >
                {cancelText}
              </button>
              <button
                type="button"
                className="u269-go"
                disabled={!isExactMatch || shattered}
                onClick={handleConfirmClick}
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>{shattered ? 'Đang xử lý…' : confirmText}</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default TypeConfirmPurgeModal;
