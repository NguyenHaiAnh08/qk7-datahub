import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

// Mảnh giao diện dùng chung cho các khối trên trang giám sát

export const SectionTitle: React.FC<{
  icon: React.ReactNode; title: string; hint?: string; to?: string; toLabel?: string;
}> = ({ icon, title, hint, to, toLabel }) => (
  <div className="flex items-center justify-between gap-3 mb-3">
    <div className="flex items-center gap-2 min-w-0">
      <span className="text-emerald-700 dark:text-emerald-400 shrink-0">{icon}</span>
      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate">{title}</h3>
      {hint && <span className="text-xs text-slate-500 dark:text-slate-400 truncate hidden sm:inline">{hint}</span>}
    </div>
    {to && (
      <Link
        to={to}
        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline min-h-[44px] sm:min-h-0 shrink-0"
      >
        {toLabel || 'Xem chi tiết'} <ChevronRight className="w-3.5 h-3.5" />
      </Link>
    )}
  </div>
);

export const Row: React.FC<{ label: string; value: React.ReactNode; danger?: boolean }> = ({ label, value, danger }) => (
  <li className="flex items-center justify-between py-2.5 text-sm">
    <span className="text-slate-700 dark:text-slate-300">{label}</span>
    <span className={`font-mono tabular-nums font-bold ${danger ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-white'}`}>
      {value}
    </span>
  </li>
);
