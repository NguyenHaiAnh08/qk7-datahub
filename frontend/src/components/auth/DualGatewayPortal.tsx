/* Khung đăng nhập chung cho hai cổng, chuyển bằng viên thuốc trượt dưới logo · Trường Quân Sự Quân Khu 7 */
import React, { useLayoutEffect, useRef } from 'react';
import { User } from '../../types/user';
import { LoginForm } from './LoginForm';
import { TrainingLoginForm } from './TrainingLoginForm';
import { PillTab, PortalPillTabs } from './PortalPillTabs';

type Portal = 'datahub' | 'training';

export interface DualGatewayPortalProps {
  activePortal: Portal;
  onPortalChange: (portal: Portal) => void;
  onLoginSuccess: (user: User) => void;
  onToast: (message: string, type: 'success' | 'error' | 'info') => void;
  onOpenTrainingSupport: () => void;
}

const PORTALS: PillTab<Portal>[] = [
  { value: 'datahub', label: 'Trung Tâm Dữ Liệu Số', tabId: 'portal-tab-datahub', panelId: 'portal-panel-datahub' },
  { value: 'training', label: 'Hệ Thống Quản Lý Đào Tạo', tabId: 'portal-tab-training', panelId: 'portal-panel-training' },
];

const SLIDE_MS = 520;
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
/** Hàng càng thấp đi càng sau, tối đa chừng này */
const STAGGER_MS = 140;

/** Từng hàng nhìn thấy được của một biểu mẫu: dòng phụ đề, ô nhập, thẻ tài khoản, nút bấm */
const rowsOf = (parent: Element): HTMLElement[] =>
  (Array.from(parent.children) as HTMLElement[])
    .flatMap((el) => (el.matches('form, .grid, [class*="space-y"]') ? rowsOf(el) : [el]))
    .filter((el) => el.offsetHeight > 0);

export const DualGatewayPortal: React.FC<DualGatewayPortalProps> = ({
  activePortal,
  onPortalChange,
  onLoginSuccess,
  onToast,
  onOpenTrainingSupport,
}) => {
  // Chỗ đứng (slot) luôn cao bằng biểu mẫu dài hơn để logo và viên thuốc không xê dịch;
  // khung (card) thì cao vừa biểu mẫu đang mở.
  const slotRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelsRef = useRef<HTMLDivElement>(null);

  const shownPortal = useRef(activePortal);
  const slides = useRef(new Map<HTMLElement, Animation>());

  // Hai biểu mẫu đi như hai trang liền nhau, cách đúng một bề rộng khung nên không bao giờ đè lên nhau.
  // Phải đứng trước phần đặt chiều cao để khung kịp bật chuyển động.
  useLayoutEffect(() => {
    if (shownPortal.current === activePortal) return;
    shownPortal.current = activePortal;
    const card = cardRef.current!;
    const running = slides.current;
    const settle = () => {
      running.forEach((slide) => slide.cancel());
      running.clear();
      delete card.dataset.moving;
    };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return settle();

    const width = card.clientWidth;
    const top = panelsRef.current!.getBoundingClientRect().top;
    const shown = document.getElementById(`portal-panel-${activePortal}`)!;
    const plan = (Array.from(panelsRef.current!.children) as HTMLElement[]).flatMap((face) => {
      const entering = face === shown;
      const away = `translateX(${face.dataset.side === 'left' ? -width : width}px)`;
      return rowsOf(face).map((row) => {
        // Bấm lại khi đang trượt: đi tiếp từ đúng chỗ hiện tại, không giật về đầu
        const from = running.has(row) ? getComputedStyle(row).transform : entering ? away : 'none';
        return { row, entering, from, to: entering ? 'none' : away, y: row.getBoundingClientRect().top - top };
      });
    });
    const interrupted = running.size > 0;
    settle();
    const lower = plan.some(({ entering, y }) => !entering && y >= shown.offsetHeight);
    card.dataset.moving = lower ? 'shrink' : '';
    plan.forEach(({ row, entering, from, to, y }) => {
      // Hàng cũ nằm dưới đáy biểu mẫu mới thì đi ngay, khung đợi chúng đi rồi mới co đáy lên
      const waits = !interrupted && (entering || y < shown.offsetHeight);
      running.set(
        row,
        row.animate([{ transform: from }, { transform: to }], {
          duration: SLIDE_MS,
          delay: waits ? Math.min(y / 3.5, STAGGER_MS) : 0,
          easing: EASE,
          fill: 'both',
        }),
      );
    });
    Promise.all(Array.from(running.values(), (slide) => slide.finished)).then(settle, () => {});
  }, [activePortal]);

  useLayoutEffect(() => {
    const running = slides.current;
    return () => running.forEach((slide) => slide.cancel());
  }, []);

  useLayoutEffect(() => {
    const [slot, card, body, panels] = [slotRef.current!, cardRef.current!, bodyRef.current!, panelsRef.current!];
    const fit = () => {
      const border = card.offsetHeight - card.clientHeight;
      const face = document.getElementById(`portal-panel-${activePortal}`)!;
      slot.style.height = `${body.offsetHeight + border}px`;
      card.style.height = `${body.offsetHeight + border - (panels.offsetHeight - face.offsetHeight)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(body);
    Array.from(panels.children).forEach((face) => observer.observe(face));
    return () => observer.disconnect();
  }, [activePortal]);

  const isTraining = activePortal === 'training';
  const subtitle =
    'mb-4 [@media(max-height:780px)]:mb-2 text-center text-[11px] font-medium text-slate-500 dark:text-slate-400';

  return (
    <div ref={slotRef} className="w-full max-w-[460px] my-auto shrink-0">
      <div
        ref={cardRef}
        className="u039-card relative rounded-[28px] overflow-clip bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-[0_24px_80px_rgba(0,0,0,0.2)]"
      >
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#14532d] via-[#10b981] to-[#d4af37]" />
        <div
          className={`u039-bar absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#1e3a8a] via-[#d4af37] to-[#2563eb] ${
            isTraining ? '' : 'opacity-0'
          }`}
        />

        <div ref={bodyRef} className="p-5 sm:px-7 sm:py-6 [@media(max-height:780px)]:py-3">
          <img
            src="/Logo_QSQK7.png"
            alt="Logo Trường Quân Sự Quân Khu 7"
            style={{ aspectRatio: '1074 / 1465' }}
            className="h-20 sm:h-[84px] [@media(min-height:741px)_and_(max-height:780px)]:h-[68px] [@media(max-height:740px)]:h-[58px] w-auto mx-auto mb-3.5 [@media(max-height:780px)]:mb-2 object-contain drop-shadow-md"
          />
          <h1 className="sr-only">Đăng nhập {PORTALS[isTraining ? 1 : 0].label}</h1>

          <PortalPillTabs
            items={PORTALS}
            value={activePortal}
            onChange={onPortalChange}
            ariaLabel="Chọn cổng đăng nhập"
          />

          {/* Cả hai biểu mẫu luôn được giữ, nên chữ đã gõ không mất khi chuyển qua lại */}
          <div ref={panelsRef} className="u039-panels mt-3 [@media(max-height:780px)]:mt-2">
            <div
              id="portal-panel-datahub"
              role="tabpanel"
              aria-labelledby="portal-tab-datahub"
              data-side="left"
              className={`u039-face ${isTraining ? 'is-off' : ''}`}
            >
              <p className={subtitle}>Hệ Thống Quản Lý Dữ Liệu Tập Trung</p>
              <LoginForm onSuccess={onLoginSuccess} onToast={onToast} compact={true} />
            </div>
            <div
              id="portal-panel-training"
              role="tabpanel"
              aria-labelledby="portal-tab-training"
              data-side="right"
              className={`u039-face ${isTraining ? '' : 'is-off'}`}
            >
              <p className={subtitle}>Cổng Điều Hành Giám Sát — Admin • Chỉ huy • Nhân viên IT</p>
              <TrainingLoginForm onSuccess={onLoginSuccess} onToast={onToast} onForgotPassword={onOpenTrainingSupport} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
