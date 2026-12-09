/**
 * Cổng hiển thị bảng đo hiệu năng: chỉ Quản trị viên (ROL-01) được mở qua menu tài khoản hoặc Ctrl+Shift+M.
 * Máy chủ kiểm tra lại quyền ở mọi API /api/admin/perf. Mã của bảng chỉ được tải khi mở.
 */
import React, { Suspense, useEffect, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import './PerfMonitorGate.css';

const PerfMonitorPopup = React.lazy(() => import('./PerfMonitorPopup'));
const OPEN_KEY = 'qk7_perf_open';
export const PERF_MONITOR_TOGGLE_EVENT = 'qk7:toggle-perf-monitor';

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

  if (!allowed || !open) return null;
  return (
    <Suspense fallback={null}>
      <PerfMonitorPopup onHide={() => setOpen(false)} />
    </Suspense>
  );
};
