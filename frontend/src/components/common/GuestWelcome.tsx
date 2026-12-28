import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BookOpen, Check, Library, MonitorPlay, PanelTop } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { GUEST_TOUR_ORDER, GUEST_TOURS } from '../../constants/guestTours';
import type { GuestTourId } from '../../types/guestTour';
import { trapTab } from '../../utils/focusTrap';
import './SpotlightTour.css';

export interface GuestWelcomeProps {
  /** welcome: vừa vào bằng tài khoản Đại biểu. menu: chọn phần muốn xem */
  mode: 'welcome' | 'menu';
  justFinished: GuestTourId | null;
  done: GuestTourId[];
  touch?: boolean;
  onStart: (id: GuestTourId) => void;
  onClose: () => void;
}

const ICONS: Record<GuestTourId, LucideIcon> = {
  header: PanelTop,
  portal: BookOpen,
  lectures: MonitorPlay,
  library: Library,
};

const SECTIONS: { id: GuestTourId; text: string }[] = [
  { id: 'portal', text: 'Công văn, quyết định, báo cáo cùng số liệu tiến độ số hoá' },
  { id: 'lectures', text: 'Giáo án và bài giảng tương tác đã được Nhà trường duyệt' },
  { id: 'library', text: 'Giáo trình, sách, tạp chí đọc trực tuyến như lật sách giấy' },
];

export const GuestWelcome: React.FC<GuestWelcomeProps> = ({ mode, justFinished, done, touch = false, onStart, onClose }) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLButtonElement | null>(null);
  const isWelcome = mode === 'welcome';
  const nextTour = GUEST_TOUR_ORDER.find((id) => !done.includes(id));
  const mainTour: GuestTourId = isWelcome ? 'header' : nextTour ?? 'header';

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
  }, [onClose]);

  return createPortal(
    <div className={`gw-root${touch ? ' is-touch' : ''}`}>
      <div ref={cardRef} className="gw-card" role="dialog" aria-modal="true" aria-labelledby="gw-title" aria-describedby="gw-lead">
        <div className="gw-emblem">
          <img className="gw-drum" src="/bronze-drum2.jpg" alt="" aria-hidden="true" />
          <img className="gw-logo" src="/Logo_QSQK7.png" alt="Logo Trường Quân sự Quân khu 7" />
          <div>
            <div className="gw-emblem-name">Trường Quân sự Quân khu 7</div>
            <div className="gw-emblem-sub">Trung tâm Dữ liệu số</div>
          </div>
        </div>

        <div className="gw-main">
          <h1 id="gw-title" className="gw-title">
            {isWelcome
              ? <>Chào mừng quý đại biểu đến với <span className="gw-keep">Trung tâm Dữ liệu số</span> của Trường Quân sự Quân khu&nbsp;7</>
              : justFinished && nextTour
                ? `Đã xem xong phần ${GUEST_TOURS[justFinished].name}`
                : nextTour
                  ? 'Quý đại biểu muốn tìm hiểu phần nào?'
                  : 'Quý đại biểu đã xem đủ các phần hướng dẫn'}
          </h1>
          <p id="gw-lead" className="gw-lead">
            {isWelcome
              ? 'Hệ thống có ba kho dữ liệu. Trước khi tham quan, mời quý đại biểu làm quen với thanh đầu trang để biết mỗi nút dùng vào việc gì.'
              : nextTour
                ? 'Chọn một phần để được dẫn đi từng bước, hoặc tự khám phá và quay lại đây sau.'
                : 'Mời quý đại biểu tự do tham quan. Phần nào cần xem lại, chỉ việc bấm vào tên phần đó.'}
          </p>

          <ul className="gw-list">
            {isWelcome
              ? SECTIONS.map(({ id, text }) => {
                  const Icon = ICONS[id];
                  return (
                    <li key={id}>
                      <div className="gw-item">
                        <span className="gw-item-icon"><Icon aria-hidden="true" /></span>
                        <span>
                          <span className="gw-item-name">{GUEST_TOURS[id].name}</span>
                          <span className="gw-item-text">{text}</span>
                        </span>
                      </div>
                    </li>
                  );
                })
              : GUEST_TOUR_ORDER.map((id) => {
                  const Icon = ICONS[id];
                  const isDone = done.includes(id);
                  return (
                    <li key={id}>
                      <button type="button" className="gw-item" onClick={() => onStart(id)}>
                        <span className="gw-item-icon"><Icon aria-hidden="true" /></span>
                        <span>
                          <span className="gw-item-name">{GUEST_TOURS[id].name}</span>
                          <span className="gw-item-text">{GUEST_TOURS[id].summary}</span>
                        </span>
                        <span className={`gw-item-go${isDone ? ' is-done' : ''}`}>
                          {isDone ? <><Check aria-hidden="true" /> Đã xem</> : <>{GUEST_TOURS[id].steps.length} bước <ArrowRight aria-hidden="true" /></>}
                        </span>
                      </button>
                    </li>
                  );
                })}
          </ul>

          <div className="gw-actions">
            {(isWelcome || nextTour) && (
              <button ref={mainRef} type="button" className="gt-btn gt-btn-main" onClick={() => onStart(mainTour)}>
                <span>{isWelcome ? 'Bắt đầu tham quan' : `Xem ${GUEST_TOURS[mainTour].name}`}</span>
                <ArrowRight aria-hidden="true" />
              </button>
            )}
            <button
              ref={isWelcome || nextTour ? undefined : mainRef}
              type="button"
              className={`gt-btn ${isWelcome || nextTour ? 'gt-btn-quiet' : 'gt-btn-main'}`}
              onClick={onClose}
            >
              Tự khám phá
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default GuestWelcome;
