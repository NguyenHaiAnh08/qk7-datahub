/* Lucian UX/UI Prompt #240 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#240 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Minimize2, Wrench, X } from 'lucide-react';
import type { RadarClassroom, RadarSessionSummary, TeachingSchedule } from '../../types/lecture';
import './ClassroomInspectorDrawer.css';

export interface ClassroomInspectorDrawerProps {
  open: boolean;
  room: RadarClassroom | null;
  activeSession: RadarSessionSummary | TeachingSchedule | null;
  canManageMaintenance: boolean;
  onToggleMaintenance?: (room: RadarClassroom) => void;
  onClose: () => void;
  children: React.ReactNode;
}

export const ClassroomInspectorDrawer: React.FC<ClassroomInspectorDrawerProps> = ({
  open,
  room,
  activeSession,
  canManageMaintenance,
  onToggleMaintenance,
  onClose,
  children,
}) => {
  const [rendered, setRendered] = useState(open);
  const [isVisible, setIsVisible] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open && room) {
      setRendered(true);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setIsVisible(true));
      });
      return () => cancelAnimationFrame(raf);
    }
    setIsVisible(false);
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => {
      setRendered(false);
      setIsFullScreen(false);
    }, reduced ? 20 : 460);
    return () => window.clearTimeout(timer);
  }, [open, room]);

  useEffect(() => {
    if (!isVisible) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const focusTimer = window.setTimeout(() => {
      closeBtnRef.current?.focus({ preventScroll: true });
    }, 120);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(focusTimer);
    };
  }, [isVisible, onClose]);

  if (!rendered || !room) return null;

  const isBusy = Boolean(activeSession);
  const isMaint = Boolean(room.is_maintenance && !isBusy);
  const capacity = Math.max(1, room.capacity || 0);
  const studentCount = activeSession?.student_count || 0;
  const occupancyPct = isBusy
    ? Math.min(100, Math.max(8, Math.round((studentCount / capacity) * 100)))
    : 100;

  const statusBadge = isBusy
    ? 'Đang dạy'
    : isMaint
      ? 'Bảo trì'
      : 'Sẵn sàng';

  const statusBannerClass = isBusy
    ? 'is-busy'
    : isMaint
      ? 'is-maint'
      : 'is-ok';

  const content = (
    <div className={`u240${isVisible ? ' is-open' : ''}`}>
      <div className="u240-ov" aria-hidden="true" onClick={onClose} />
      <aside
        className={`u240-dr${isFullScreen ? ' is-full' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={`Chi tiết ${room.room_name}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="u240-dh">
          <div className="u240-dh-title">
            <b>
              <span className="truncate">{room.room_name}</span>
              <i className={isBusy ? 'is-busy' : isMaint ? 'is-maint' : undefined}>
                {statusBadge}
              </i>
            </b>
            <div className="u240-dh-sub truncate">
              {room.building_name} • Tầng {room.floor_number} • Sức chứa {room.capacity} HV • Hàng {room.grid_row} • Cột {room.grid_col}
            </div>
          </div>

          {canManageMaintenance && onToggleMaintenance && (
            <button
              type="button"
              className="u240-icon-btn"
              onClick={() => onToggleMaintenance(room)}
              title={room.is_maintenance ? 'Gỡ bảo trì' : 'Thiết lập bảo trì'}
              aria-label={room.is_maintenance ? 'Gỡ bảo trì' : 'Thiết lập bảo trì'}
            >
              <Wrench className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            className="u240-icon-btn hidden sm:grid"
            onClick={() => setIsFullScreen((v) => !v)}
            title={isFullScreen ? 'Thu gọn nửa màn hình' : 'Mở rộng toàn màn hình'}
            aria-label={isFullScreen ? 'Thu gọn nửa màn hình' : 'Mở rộng toàn màn hình'}
          >
            {isFullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            ref={closeBtnRef}
            type="button"
            className="u240-icon-btn"
            onClick={onClose}
            title="Đóng chi tiết giảng đường"
            aria-label="Đóng chi tiết giảng đường"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className={`u240-fs ${statusBannerClass}`} aria-live="polite">
          {isBusy && activeSession ? (
            <span>
              Đang giảng dạy: <b>{studentCount}/{room.capacity}</b> học viên ({occupancyPct}% sức chứa)
            </span>
          ) : isMaint ? (
            <span>
              Đang bảo trì kỹ thuật{room.maintenance_reason ? ` · ${room.maintenance_reason}` : ''}
            </span>
          ) : (
            <span>
              Sẵn sàng tiếp nhận ca giảng dạy · Sức chứa <b>{room.capacity} học viên</b>
            </span>
          )}
          <div className="u240-bar">
            <i style={{ width: `${occupancyPct}%` }} />
          </div>
        </div>

        <div className="u240-ls space-y-4">
          {children}
        </div>
      </aside>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};

export default ClassroomInspectorDrawer;
