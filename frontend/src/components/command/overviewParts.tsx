import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';

// Mảnh giao diện dùng chung cho các khối trên trang Giám sát

export const SectionTitle: React.FC<{
  icon: React.ReactNode;
  title: string;
  hint?: string;
  to?: string;
  toLabel?: string;
}> = ({ icon, title, hint, to, toLabel }) => (
  <div className="flex items-center justify-between gap-3 mb-3.5">
    <div className="flex items-center gap-2.5 min-w-0">
      <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/15 dark:ring-emerald-400/25 flex items-center justify-center shrink-0">
        {icon}
      </span>
      <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
        <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white truncate">
          {title}
        </h3>
        {hint && (
          <span className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate hidden sm:inline">
            {hint}
          </span>
        )}
      </div>
    </div>
    {to && (
      <Link
        to={to}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors min-h-[36px] sm:min-h-0 shrink-0 whitespace-nowrap"
      >
        {toLabel || 'Xem chi tiết'}
        <ArrowUpRight className="w-3.5 h-3.5" />
      </Link>
    )}
  </div>
);

export const Row: React.FC<{
  label: string;
  value: React.ReactNode;
  danger?: boolean;
}> = ({ label, value, danger }) => (
  <li className="flex items-center justify-between gap-3 py-2.5 text-xs sm:text-[13px]">
    <span className="text-slate-600 dark:text-slate-300 font-medium truncate">{label}</span>
    <span
      className={`tabular-nums font-bold shrink-0 ${
        danger ? 'text-rose-700 dark:text-rose-400' : 'text-slate-900 dark:text-white'
      }`}
    >
      {value}
    </span>
  </li>
);
