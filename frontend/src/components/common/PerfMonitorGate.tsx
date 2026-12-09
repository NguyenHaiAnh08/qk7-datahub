/**
 * Cổng hiển thị bảng đo hiệu năng: chỉ Quản trị viên (ROL-01) được mở qua menu tài khoản hoặc Ctrl+Shift+M.
 * Máy chủ kiểm tra lại quyền ở mọi API /api/admin/perf. Mã của bảng chỉ được tải khi mở.
 */
import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Gauge } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import './PerfMonitorGate.css';

const PerfMonitorPopup = React.lazy(() => import('./PerfMonitorPopup'));
const OPEN_KEY = 'qk7_perf_open';
const POS_KEY = 'qk7_perf_launch_pos';
export const PERF_MONITOR_TOGGLE_EVENT = 'qk7:toggle-perf-monitor';

type Pos = { x: number; y: number };

/** Giữ nút luôn nằm trong màn hình. */
const clamp = (p: Pos, el: HTMLElement): Pos => ({
  x: Math.min(Math.max(0, p.x), Math.max(0, window.innerWidth - el.offsetWidth)),
  y: Math.min(Math.max(0, p.y), Math.max(0, window.innerHeight - el.offsetHeight)),
});

/** Nút mở kéo thả được; nhớ vị trí trên máy này. Kéo quá 4px thì không tính là bấm. */
const LaunchButton: React.FC<{ onOpen: () => void }> = ({ onOpen }) => {
  const ref = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const [pos, setPos] = useState<Pos | null>(() => {
    try {
      const p = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? p : null;
    } catch { return null; }
  });

  useEffect(() => {
    const fit = () => setPos((p) => (p && ref.current ? clamp(p, ref.current) : p));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  useEffect(() => {
    try { if (pos) localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch { /* bỏ qua */ }
  }, [pos]);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, moved: false };
    dragged.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    d.moved = true;
    dragged.current = true;
    setPos(clamp({ x: e.clientX - d.dx, y: e.clientY - d.dy }, e.currentTarget));
  };
  const endDrag = () => { drag.current = null; };

  return (
    <button
      ref={ref}
      type="button"
      className="qk7perf-launch"
      data-perf-ignore
      style={pos ? { left: pos.x, top: pos.y, bottom: 'auto' } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={(e) => { if (e.detail === 0 || !dragged.current) onOpen(); }}
      title="Bấm để mở bảng đo hiệu năng (Ctrl+Shift+M), kéo để di chuyển"
    >
      <Gauge size={18} /><span>Đo hiệu năng</span>
    </button>
  );
};

export const PerfMonitorGate: React.FC = () => {
  const { hasRole } = useAuth();
  const allowed = hasRole('ROL-01');
  const [open, setOpen] = useState<boolean>(() => {
    try { return sessionStorage.getItem(OPEN_KEY) === '1'; } catch { return false; }
  });

  useEffect(() => {
    try { sessionStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch { /* bỏ qua */ }
  }, [open]);

  useEffect(() => {
    if (!allowed) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyM') { e.preventDefault(); setOpen((o) => !o); }
    };
    const onToggle = () => setOpen((o) => !o);
    window.addEventListener('keydown', onKey);
    window.addEventListener(PERF_MONITOR_TOGGLE_EVENT, onToggle);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(PERF_MONITOR_TOGGLE_EVENT, onToggle);
    };
  }, [allowed]);

  if (!allowed) return null;
  if (!open) return <LaunchButton onOpen={() => setOpen(true)} />;
  return (
    <Suspense fallback={null}>
      <PerfMonitorPopup onHide={() => setOpen(false)} />
    </Suspense>
  );
};
