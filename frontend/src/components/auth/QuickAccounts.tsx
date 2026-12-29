/* Chọn nhanh tài khoản thử nghiệm. Chỉ hiện khi máy chủ bật QUICK_LOGIN trong .env. */
import React, { useEffect, useState } from 'react';
import { UserCheck, KeyRound, FileEdit, FileText, Monitor, ShieldAlert, GraduationCap } from 'lucide-react';
import { http } from '../../services/http';

export interface QuickAccount {
  key: string;
  code: string;
  title: string;
  subtitle: string;
  username: string;
  full_name: string;
  training: boolean;
}

export interface QuickLoginData {
  enabled: boolean;
  password?: string;
  accounts?: QuickAccount[];
}

/** null = đang tắt (hoặc chưa tải xong): trang đăng nhập không dựng phần chọn nhanh */
export function useQuickAccounts(): Required<QuickLoginData> | null {
  const [data, setData] = useState<Required<QuickLoginData> | null>(null);
  useEffect(() => {
    let cancelled = false;
    http<QuickLoginData>('/api/auth/quick-accounts', { skipErrorNotification: true })
      .then((r) => { if (!cancelled && r?.enabled && r.accounts?.length) setData(r as Required<QuickLoginData>); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return data;
}

const STYLE: Record<string, { Icon: typeof UserCheck; icon: string; active: string }> = {
  chihuy: { Icon: UserCheck, icon: 'text-blue-500 dark:text-blue-400', active: 'bg-blue-50 dark:bg-blue-950/70 border-blue-500/60 text-blue-800 dark:text-blue-200' },
  coyeu: { Icon: KeyRound, icon: 'text-red-500 dark:text-red-400', active: 'bg-red-50 dark:bg-red-950/70 border-red-500/60 text-red-800 dark:text-red-200' },
  troly: { Icon: FileEdit, icon: 'text-teal-500 dark:text-teal-400', active: 'bg-teal-50 dark:bg-teal-950/70 border-teal-500/60 text-teal-800 dark:text-teal-200' },
  vanthu: { Icon: FileText, icon: 'text-emerald-500 dark:text-emerald-400', active: 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-500/60 text-emerald-800 dark:text-emerald-200' },
  it: { Icon: Monitor, icon: 'text-cyan-500 dark:text-cyan-400', active: 'bg-cyan-50 dark:bg-cyan-950/70 border-cyan-500/60 text-cyan-800 dark:text-cyan-200' },
  admin: { Icon: ShieldAlert, icon: 'text-amber-500 dark:text-amber-400', active: 'bg-amber-50 dark:bg-amber-950/70 border-amber-500/60 text-amber-800 dark:text-amber-200' },
  giaovien: { Icon: GraduationCap, icon: 'text-indigo-500 dark:text-indigo-400', active: 'bg-indigo-50 dark:bg-indigo-950/70 border-indigo-500/60 text-indigo-800 dark:text-indigo-200' },
};

const IDLE = 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800 dark:border-slate-700/80 dark:text-slate-200';

export const QuickAccounts: React.FC<{
  accounts: QuickAccount[];
  password: string;
  current: string;
  layout: 'grid' | 'column';
  onPick: (username: string, password: string) => void;
}> = ({ accounts, password, current, layout, onPick }) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-[11px]">
      <span className="font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-400">
        Tài khoản kiểm thử nhanh:
      </span>
      <span className="text-[10px] text-amber-700 dark:text-amber-400 font-mono font-medium">Pass: {password}</span>
    </div>
    <div className={layout === 'grid' ? 'grid grid-cols-2 gap-1.5 sm:gap-2' : 'space-y-1.5'}>
      {accounts.map((a, i) => {
        const { Icon, icon, active } = STYLE[a.key] || STYLE.chihuy;
        const selected = current.trim().toLowerCase() === a.username.toLowerCase();
        // Số thẻ lẻ trong lưới 2 cột: thẻ cuối chiếm trọn hàng
        const wide = layout === 'grid' && accounts.length % 2 === 1 && i === accounts.length - 1;
        return (
          <button
            key={a.key}
            type="button"
            onClick={() => onPick(a.username, password)}
            title={a.full_name}
            className={`w-full p-1.5 sm:p-2 [@media(max-height:860px)]:!py-1 rounded-xl border text-left transition flex items-center justify-between cursor-pointer ${wide ? 'col-span-2' : ''} ${selected ? active : IDLE}`}
          >
            <div className="min-w-0 pr-1">
              <div className="font-bold text-xs flex items-center gap-1">
                <span>{a.title}</span>
                <span className="text-[10px] font-mono text-slate-400">{a.code}</span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{a.subtitle}</div>
            </div>
            <Icon className={`w-4 h-4 shrink-0 ${icon}`} />
          </button>
        );
      })}
    </div>
  </div>
);
