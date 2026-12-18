import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { http } from '../../services/http';
import { useAuth } from '../../hooks/useAuth';
import { toast } from './Toast';

interface Service {
  name: string;
  label: string;
  state: 'chay' | 'dang-khoi-dong' | 'dang-ban' | 'tat' | 'khong-phan-hoi' | 'bo-cuoc';
  count: number;
  last_restart: { at: string; reason: string } | null;
}

interface Status {
  installed: boolean;
  alive: boolean;
  paused?: boolean;
  max_restarts?: number;
  services: Service[];
  history: { at: string; service: string; event: string }[];
}

const STATE: Record<Service['state'], [string, string]> = {
  'chay': ['Đang chạy', 'text-emerald-700 dark:text-emerald-400'],
  'dang-khoi-dong': ['Đang khởi động', 'text-cyan-700 dark:text-cyan-400'],
  'dang-ban': ['Đang bận', 'text-cyan-700 dark:text-cyan-400'],
  'tat': ['Đã tắt', 'text-amber-700 dark:text-amber-400'],
  'khong-phan-hoi': ['Không phản hồi', 'text-amber-700 dark:text-amber-400'],
  'bo-cuoc': ['Đã dừng thử, cần xử lý', 'text-red-700 dark:text-red-400'],
};

const when = (iso: string) => new Date(iso).toLocaleString('vi-VN');

const useServiceStatus = (enabled: boolean) => {
  const [status, setStatus] = useState<Status | null>(null);
  const load = useCallback(async () => {
    try {
      setStatus(await http<Status>('/api/system/services', { skipErrorNotification: true }));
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
      <Link to="/admin-dashboard?tab=ocr-progress" className="underline">Xem tình trạng</Link>
    </div>
  );
};

/** Bảng tình trạng dịch vụ trên trang Tiến độ đọc toàn văn. */
export const ServicePanel: React.FC = () => {
  const { hasRole } = useAuth();
  const isAdmin = hasRole('ROL-01');
  const { status, load } = useServiceStatus(true);

  const retry = async (s: Service) => {
    try {
      const r = await http<{ message: string }>(`/api/system/services/${s.name}/retry`, { method: 'POST' });
      toast.success(r.message);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Không gửi được yêu cầu');
    }
  };

  if (!status) return null;

  return (
    <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-700 dark:text-slate-300">
      <div className="font-bold text-slate-900 dark:text-white mb-2">Tình trạng dịch vụ</div>
      {!status.installed ? (
        <p>Chưa chạy bộ giám sát. Mở <code className="font-mono">scripts\giam-sat.bat</code> trên máy chủ.</p>
      ) : (
        <>
          {!status.alive && <p className="font-bold text-red-700 dark:text-red-400 mb-2">Bộ giám sát đã ngừng, số liệu dưới đây là số cũ.</p>}
          {status.paused && <p className="font-bold text-amber-700 dark:text-amber-400 mb-2">Đang tạm ngưng can thiệp, chỉ theo dõi.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-left min-w-[560px]">
              <thead className="text-[11px] uppercase text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-1.5 pr-3">Dịch vụ</th>
                  <th className="py-1.5 pr-3">Tình trạng</th>
                  <th className="py-1.5 pr-3">Lần thử liên tiếp</th>
                  <th className="py-1.5 pr-3">Lần gần nhất</th>
                  <th className="py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {status.services.map((s) => (
                  <tr key={s.name}>
                    <td className="py-1.5 pr-3 font-semibold">{s.label}</td>
                    <td className={`py-1.5 pr-3 font-bold ${STATE[s.state]?.[1] || ''}`}>{STATE[s.state]?.[0] || s.state}</td>
                    <td className="py-1.5 pr-3 font-mono tabular-nums">{s.count}/{status.max_restarts ?? 5}</td>
                    <td className="py-1.5 pr-3">{s.last_restart ? `${when(s.last_restart.at)}, ${s.last_restart.reason}` : '—'}</td>
                    <td className="py-1.5 text-right">
                      {isAdmin && s.state === 'bo-cuoc' && (
                        <button type="button" onClick={() => retry(s)} className="px-2.5 py-1 qk7-ipad-touch-row rounded-lg border border-red-500/50 text-red-700 dark:text-red-400 font-bold cursor-pointer">
                          Thử lại
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {status.history.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-slate-500 dark:text-slate-400">Lịch sử ({status.history.length})</summary>
              <ul className="mt-1 space-y-0.5 max-h-48 overflow-y-auto">
                {[...status.history].reverse().map((h, i) => (
                  <li key={i}><span className="font-mono tabular-nums">{when(h.at)}</span> · {h.service}: {h.event}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
};
