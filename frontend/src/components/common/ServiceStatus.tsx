import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { http } from '../../services/http';
import { useAuth } from '../../hooks/useAuth';
import { toast } from './Toast';
import type { Tone } from '../dashboard/DashboardWidgets';

interface Service {
  name: string;
  label: string;
  state: 'chay' | 'dang-khoi-dong' | 'dang-ban' | 'tat' | 'khong-phan-hoi' | 'bo-cuoc';
  count: number;
  last_restart: { at: string; reason: string } | null;
}

export interface ServiceStatusData {
  installed: boolean;
  alive: boolean;
  paused?: boolean;
  max_restarts?: number;
  services: Service[];
  history: { at: string; service: string; event: string }[];
}

const STATE: Record<Service['state'], [string, Tone]> = {
  'chay': ['Đang chạy', 'green'],
  'dang-khoi-dong': ['Đang khởi động', 'sky'],
  'dang-ban': ['Đang bận', 'sky'],
  'tat': ['Đã tắt', 'amber'],
  'khong-phan-hoi': ['Không phản hồi', 'amber'],
  'bo-cuoc': ['Đã dừng thử, cần xử lý', 'red'],
};

const when = (iso: string) => new Date(iso).toLocaleString('vi-VN');

const useServiceStatus = (enabled: boolean) => {
  const [status, setStatus] = useState<ServiceStatusData | null>(null);
  const load = useCallback(async () => {
    try {
      setStatus(await http<ServiceStatusData>('/api/system/services', { skipErrorNotification: true }));
    } catch {
      setStatus(null);
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [enabled, load]);
  return { status, load };
};

/** Dải đỏ trên đầu mọi trang, chỉ Admin thấy, khi bộ giám sát đã bó tay hoặc đã ngừng. */
export const ServiceAlert: React.FC = () => {
  const { hasRole } = useAuth();
  const { status } = useServiceStatus(hasRole('ROL-01'));
  if (!status?.installed) return null;
  const broken = status.services.filter((s) => s.state === 'bo-cuoc').map((s) => s.label);
  if (status.alive && !broken.length) return null;
  return (
    <div role="alert" className="px-4 py-2 bg-red-700 text-white text-xs font-semibold flex flex-wrap items-center gap-2">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span>
        {status.alive
          ? `Dịch vụ cần xử lý: ${broken.join(', ')}. Tự khởi động lại nhiều lần không được.`
          : 'Bộ giám sát dịch vụ đã ngừng. Kiểm tra trên máy chủ.'}
      </span>
      <Link to="/admin-dashboard?tab=health" className="underline">Xem tình trạng</Link>
    </div>
  );
};

/** Bảng tình trạng dịch vụ trên trang Sức khoẻ hệ thống. */
export const ServiceTable: React.FC<{ status: ServiceStatusData; onReload: () => unknown }> = ({ status, onReload }) => {
  const { hasRole } = useAuth();
  const isAdmin = hasRole('ROL-01');
  const max = status.max_restarts ?? 5;

  const retry = async (s: Service) => {
    try {
      const r = await http<{ message: string }>(`/api/system/services/${s.name}/retry`, { method: 'POST' });
      toast.success(r.message);
      await onReload();
    } catch (err: any) {
      toast.error(err?.message || 'Không gửi được yêu cầu');
    }
  };

  if (!status.installed) {
    return <p className="qk7d-card text-xs">Chưa chạy bộ giám sát. Mở <code>scripts\giam-sat.bat</code> trên máy chủ.</p>;
  }

  return (
    <div className="qk7d-glide">
      <table className="qk7d-table min-w-[640px]" aria-label="Tình trạng dịch vụ">
        <thead>
          <tr>
            <th scope="col">Dịch vụ</th>
            <th scope="col">Tình trạng</th>
            <th scope="col">Lần thử liên tiếp</th>
            <th scope="col">Lần gần nhất</th>
            <th scope="col"><span className="sr-only">Thao tác</span></th>
          </tr>
        </thead>
        <tbody>
          {status.services.map((s) => {
            const [label, tone] = STATE[s.state] || [s.state, 'slate' as Tone];
            return (
              <tr key={s.name}>
                <th scope="row" className="font-bold">{s.label}</th>
                <td>
                  <span className="qk7d-pill" data-tone={tone}>
                    <span className={`qk7d-dot-state ${s.state === 'chay' ? '' : 'is-live'}`} aria-hidden="true" />
                    {label}
                  </span>
                </td>
                <td>
                  <span className="inline-flex items-center gap-2 tabular-nums">
                    <span className="qk7d-tries" data-tone={s.count >= max ? 'red' : 'amber'} aria-hidden="true">
                      {Array.from({ length: max }, (_, k) => <i key={k} data-on={k < s.count || undefined} />)}
                    </span>
                    {s.count}/{max}
                  </span>
                </td>
                <td className="tabular-nums">{s.last_restart ? `${when(s.last_restart.at)}, ${s.last_restart.reason}` : '—'}</td>
                <td className="text-right">
                  {isAdmin && s.state === 'bo-cuoc' && (
                    <button type="button" onClick={() => retry(s)} className="px-2.5 py-1 qk7-ipad-touch-row rounded-lg border border-red-500/50 text-red-700 dark:text-red-400 font-bold cursor-pointer">
                      Thử lại
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

/** Lịch sử can thiệp của bộ giám sát, mới nhất ở trên. */
export const ServiceHistory: React.FC<{ history: ServiceStatusData['history'] }> = ({ history }) => (
  <div className="qk7d-card text-xs">
    {history.length === 0 ? (
      <p className="qk7d-muted">Chưa có lịch sử.</p>
    ) : (
      <ol className="qk7d-timeline">
        {[...history].reverse().map((h, i) => (
          <li key={`${h.at}-${h.service}-${i}`} style={{ '--i': Math.min(i, 8) } as React.CSSProperties}>
            <span className="tabular-nums qk7d-muted">{when(h.at)}</span> · <b>{h.service}</b>: {h.event}
          </li>
        ))}
      </ol>
    )}
  </div>
);
