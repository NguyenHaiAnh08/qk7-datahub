import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BookOpen, Check, Library, MonitorPlay, PanelTop, ShieldCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Tour, TourViewer } from '../../types/tour';
import { trapTab } from '../../utils/focusTrap';
import { getVietnameseInitials } from '../../utils/avatarUtils';
import './StaffWelcome.css';

export interface WelcomeProps {
  viewer: TourViewer;
  tours: Tour[];
  /** welcome: mở từ bảng tài khoản. menu: vừa đi hết một phần */
  mode: 'welcome' | 'menu';
  justFinished: string | null;
  done: string[];
  touch?: boolean;
  onStart: (id: string) => void;
  onClose: () => void;
}

const ICONS: Record<string, LucideIcon> = { header: PanelTop, vanban: BookOpen, baigiang: MonitorPlay, thuvien: Library };

/** Khoá cuộn, giữ Tab trong hộp thoại, Esc để đóng; trả con trỏ về chỗ cũ */
export const useWelcomeDialog = (cardRef: React.RefObject<HTMLElement>, onClose: () => void) => {
  const mainRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    document.documentElement.classList.add('gt-lock');
    mainRef.current?.focus({ preventScroll: true });
    return () => {
      document.documentElement.classList.remove('gt-lock');
      opener?.focus?.({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') trapTab(e, cardRef.current);
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [cardRef, onClose]);
  return mainRef;
};

/** Màn chào cán bộ cổng Dữ liệu số: tên hiện dần, lộ trình các phần nối thành một đường */
export const StaffWelcome: React.FC<WelcomeProps> = ({ viewer, tours, mode, justFinished, done, touch = false, onStart, onClose }) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useWelcomeDialog(cardRef, onClose);
  const next = tours.find((t) => !done.includes(t.id));
  const main = next ?? tours[0];
  const finished = tours.find((t) => t.id === justFinished);
  const fullName = [viewer.rank, viewer.name].filter(Boolean).join(' - ');
  const words = `Đồng chí ${fullName}`.split(' ');

  return createPortal(
    <div className={`sw-root${touch ? ' is-touch' : ''}`}>
      <div ref={cardRef} className="sw-card" role="dialog" aria-modal="true" aria-labelledby="sw-title" aria-describedby="sw-lead">
        <header className="sw-head">
          <img className="sw-drum" src="/bronze-drum2.jpg" alt="" aria-hidden="true" />
          <span className="sw-glow" aria-hidden="true" />

          <div className="sw-brand">
            <img src="/Logo_QSQK7.png" alt="Logo Trường Quân sự Quân khu 7" />
            <span>Trường Quân sự Quân khu 7</span>
          </div>

          <div className="sw-who">
            <span className="sw-avatar" aria-hidden="true">
              <svg viewBox="0 0 80 80">
                <circle className="sw-ring-track" cx="40" cy="40" r="36" />
                <circle className="sw-ring" cx="40" cy="40" r="36" pathLength="100" />
              </svg>
              <span className="sw-initial">{getVietnameseInitials(viewer.name)}</span>
            </span>

            <div className="sw-greet">
              <h1 id="sw-title">
                <span className="sw-hello">Xin chào mừng quý</span>
                <span className="sw-name" aria-label={`Đồng chí ${fullName}`}>
                  {words.map((w, i) => (
                    <span key={`${w}-${i}`} aria-hidden="true" style={{ animationDelay: `${260 + i * 70}ms` }}>{w} </span>
                  ))}
                </span>
                <span className="sw-to">đến với <b>Trung Tâm Dữ liệu số</b> của Trường Quân sự Quân khu&nbsp;7</span>
              </h1>
              <ul className="sw-tags">
                {viewer.unit && <li>{viewer.unit}</li>}
                <li><ShieldCheck aria-hidden="true" /> Xem tới cấp {viewer.clearanceName}</li>
              </ul>
            </div>
          </div>
        </header>

        <div className="sw-body">
          <p id="sw-lead" className="sw-lead" role="status">
            {mode === 'menu' && finished
              ? next
                ? `Đồng chí vừa xem xong phần ${finished.name}. Phần tiếp theo đang được đánh dấu bên dưới.`
                : `Đồng chí đã xem đủ cả ${tours.length} phần. Bấm vào phần bất kỳ để xem lại.`
              : 'Chọn một phần để được dẫn đi từng bước, đúng theo quyền của tài khoản này. Nên bắt đầu từ thanh đầu trang.'}
          </p>

          <ol className="sw-path" style={{ '--n': tours.length } as React.CSSProperties}>
            {tours.map((t, i) => {
              const Icon = ICONS[t.id] ?? BookOpen;
              const isDone = done.includes(t.id);
              const isNext = next?.id === t.id;
              return (
                <li key={t.id} style={{ '--i': i } as React.CSSProperties}>
                  <button type="button" className={`sw-stop${isDone ? ' is-done' : ''}${isNext ? ' is-next' : ''}`} onClick={() => onStart(t.id)}>
                    <span className={`sw-icon sw-anim-${t.id}`}>
                      <Icon aria-hidden="true" />
                      {isDone && <span className="sw-check"><Check aria-hidden="true" /></span>}
                    </span>
                    <span className="sw-stop-text">
                      <span className="sw-stop-name">{t.name}</span>
                      <span className="sw-stop-sum">{t.summary}</span>
                    </span>
                    <span className="sw-stop-go">
                      {isDone ? 'Đã xem' : `${t.steps.length} bước`}
                      <ArrowRight aria-hidden="true" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="sw-actions">
            <button ref={mainRef} type="button" className="sw-btn sw-btn-main" onClick={() => onStart(main.id)}>
              <span>{next?.id === 'header' || !next ? 'Bắt đầu từ thanh đầu trang' : `Xem tiếp ${next.name}`}</span>
              <ArrowRight aria-hidden="true" />
            </button>
            <button type="button" className="sw-btn sw-btn-quiet" onClick={onClose}>Để sau</button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default StaffWelcome;
