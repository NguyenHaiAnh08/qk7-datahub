// <!-- Lucian UX/UI Prompt #074 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#074 -->
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { CheckCircle2, ClipboardCheck, FilePenLine, KeyRound, MonitorPlay, type LucideIcon } from 'lucide-react';
import './BellDropdown.css';

export type BellKind = 'approval' | 'owner' | 'lecture' | 'pin';

export interface BellItem {
  id: string;
  kind: BellKind;
  /** Phần in đậm đầu dòng: tên người gửi hoặc loại việc */
  lead: string;
  text: string;
  /** Tên để lấy chữ cái làm ảnh đại diện; không có thì hiện biểu tượng loại việc */
  person?: string;
  time: string;
  fullTime?: string;
}

const KIND: Record<BellKind, { icon: LucideIcon; gradient: string }> = {
  approval: { icon: ClipboardCheck, gradient: 'linear-gradient(140deg,#d97706,#92400e)' },
  owner: { icon: FilePenLine, gradient: 'linear-gradient(140deg,#15803d,#14532d)' },
  lecture: { icon: MonitorPlay, gradient: 'linear-gradient(140deg,#0284c7,#075985)' },
  pin: { icon: KeyRound, gradient: 'linear-gradient(140deg,#dc2626,#b45309)' },
};

const initials = (name: string) => {
  const words = name.trim().split(/\s+/);
  return words.slice(-2).map((w) => w[0]).join('').toUpperCase();
};

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Props {
  size: 'md' | 'lg';
  items: BellItem[];
  unread: ReadonlySet<string>;
  /** Việc vừa đến ở lượt tải này: chuông rung, hàng mới đẩy vào đầu danh sách */
  arrival: { seq: number; ids: string[] };
  onPick: (id: string) => void;
  onRead: (id: string) => void;
  onOpen?: () => void;
}

export const BellDropdown: React.FC<Props> = ({ size, items, unread, arrival, onPick, onRead, onOpen }) => {
  const panelId = `u074-${useId().replace(/:/g, '')}`;
  const { pathname } = useLocation();
  const bellRef = useRef<HTMLButtonElement>(null);
  const badgeRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [settled, setSettled] = useState(0); // lượt hàng mới đã đẩy vào xong
  const [pos, setPos] = useState({ top: 72, right: 8, width: 340, arrow: 22 });

  const count = unread.size;
  const prevCount = useRef(count);
  const pending = items.length;

  const place = useCallback(() => {
    const bell = bellRef.current;
    if (!bell) return;
    const r = bell.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const width = Math.min(340, vw - 16);
    const right = Math.min(Math.max(vw - r.right, 8), vw - width - 8);
    const arrow = Math.min(Math.max(vw - right - (r.left + r.width / 2) - 7, 14), width - 28);
    setPos({ top: r.bottom + 12, right, width, arrow });
  }, []);

  const close = useCallback((focusBell: boolean) => {
    setOpen(false);
    if (focusBell) bellRef.current?.focus({ preventScroll: true });
  }, []);

  // Bảng nằm ngoài <header> (header cắt phần tràn) nên phải tự đặt vị trí và đóng khi bấm ra ngoài
  useEffect(() => {
    if (!open) return undefined;
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panelRef.current?.contains(target) && !bellRef.current?.contains(target)) setOpen(false);
    };
    const keys = (e: KeyboardEvent) => { if (e.key === 'Escape') close(true); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keys);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', keys);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, close, place]);

  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    const panel = panelRef.current;
    if (panel) panel.inert = !open;
  }, [open]);

  useEffect(() => () => timers.current.forEach(window.clearTimeout), []);

  useLayoutEffect(() => {
    const bell = bellRef.current;
    if (!arrival.ids.length || !bell) return;
    void panelRef.current?.offsetWidth; // chốt trạng thái "new" trước khi bỏ để hàng trượt vào
    setSettled(arrival.seq);
    bell.classList.remove('ring');
    void bell.offsetWidth;
    bell.classList.add('ring');
  }, [arrival]);

  useEffect(() => {
    if (count > prevCount.current && !reducedMotion()) {
      badgeRef.current?.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.5)' }, { transform: 'scale(1)' }],
        { duration: 450, easing: 'cubic-bezier(.34,1.5,.64,1)' },
      );
    }
    prevCount.current = count;
  }, [count]);

  const toggle = () => {
    if (open) { close(false); return; }
    place();
    setOpen(true);
    onOpen?.();
  };

  const markAll = () => {
    timers.current.forEach(window.clearTimeout);
    timers.current = items
      .filter((i) => unread.has(i.id))
      .map((item, index) => window.setTimeout(() => onRead(item.id), index * 110));
  };

  const focusables = () => Array.from(
    panelRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])') || [],
  ).filter((el) => el.tabIndex >= 0 && el.offsetParent !== null);

  const onBellKey = (e: React.KeyboardEvent) => {
    if (!open || e.key !== 'Tab' || e.shiftKey) return;
    e.preventDefault();
    focusables()[0]?.focus();
  };

  const onPanelKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const list = focusables();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && at === 0) { e.preventDefault(); bellRef.current?.focus(); }
    else if (!e.shiftKey && at === list.length - 1) close(true); // Tab tiếp đi từ chuông
  };

  const onTabKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = tab === 'all' ? 'unread' : 'all';
    setTab(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };

  const shown = tab === 'unread' ? items.filter((i) => unread.has(i.id)) : items;
  const label = pending ? `${pending} việc chưa làm, ${count} chưa đọc` : 'Việc cần xử lý';

  return (
    <div className="u074">
      <button
        ref={bellRef}
        type="button"
        className={`u074-bell ${size === 'lg' ? 'u074-lg' : ''}`}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        title="Việc cần xử lý"
        onClick={toggle}
        onKeyDown={onBellKey}
        onAnimationEnd={(e) => e.currentTarget.classList.remove('ring')}
      >
        <svg viewBox="0 0 22 22" aria-hidden="true">
          <path d="M5.5 15V10a5.5 5.5 0 0 1 11 0v5l1.5 1.5h-14zM9 18.5a2 2 0 0 0 4 0" />
        </svg>
        <span ref={badgeRef} className={`u074-badge ${count ? '' : 'zero'}`} aria-hidden="true">
          {count > 99 ? '99+' : count}
        </span>
        {/* Đã đọc hết nhưng việc vẫn còn: giữ một chấm nhỏ để không quên */}
        {!count && pending > 0 && <span className="u074-left" aria-hidden="true" />}
      </button>

      {createPortal(
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Việc cần xử lý"
          className={`u074-pan ${open ? '' : 'is-closed'}`}
          style={{
            top: pos.top,
            right: pos.right,
            width: pos.width,
            maxHeight: `min(438px, calc(100dvh - ${pos.top + 12}px))`,
            '--u074-arrow': `${pos.arrow}px`,
          } as React.CSSProperties}
          onKeyDown={onPanelKey}
        >
          <div className="u074-title">
            <b>Việc cần xử lý</b>
            {pending > 0 && <span>{pending} việc chưa làm</span>}
          </div>
          <div className="u074-ph">
            <div role="tablist" aria-label="Lọc việc" className="u074-tabs" onKeyDown={onTabKey}>
              {([['all', 'Tất cả'], ['unread', 'Chưa đọc']] as const).map(([key, name]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  data-tab={key}
                  className="u074-tab"
                  aria-selected={tab === key}
                  tabIndex={tab === key ? 0 : -1}
                  onClick={() => setTab(key)}
                >
                  {name}
                </button>
              ))}
            </div>
            <button type="button" className="u074-all" disabled={!count} onClick={markAll}>
              Đánh dấu đã đọc
            </button>
          </div>

          {shown.length === 0 && (
            <div className="u074-empty">
              <CheckCircle2 aria-hidden="true" />
              <p>{pending === 0 ? 'Không có việc nào.' : 'Bạn đã đọc hết.'}</p>
            </div>
          )}
          <ul className="u074-list" aria-live="polite">
            {shown.map((item) => {
              const { icon: Icon, gradient } = KIND[item.kind];
              const isUnread = unread.has(item.id);
              const fresh = settled !== arrival.seq && arrival.ids.includes(item.id);
              return (
                <li key={item.id} className={`u074-it ${fresh ? 'new' : ''}`}>
                  <div>
                    <button
                      type="button"
                      className={`u074-row ${isUnread ? '' : 'read'}`}
                      aria-label={`${item.lead} ${item.text}, ${item.time}${isUnread ? ', chưa đọc' : ''}`}
                      onClick={() => { setOpen(false); onPick(item.id); }}
                    >
                      <span className="u074-av" style={{ '--g': gradient } as React.CSSProperties} aria-hidden="true">
                        {item.person ? <i className="qk7-avatar-white">{initials(item.person)}</i> : <Icon className="u074-av-icon" />}
                        {item.person && <em><Icon /></em>}
                      </span>
                      <span className="u074-tx">
                        <b>{item.lead}</b>
                        <span> {item.text}</span>
                        <small title={item.fullTime}>{item.time}</small>
                      </span>
                      <span className="u074-dot" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>,
        document.body,
      )}
    </div>
  );
};

export default BellDropdown;
