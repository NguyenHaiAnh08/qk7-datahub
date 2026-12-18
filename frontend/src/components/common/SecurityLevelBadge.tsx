import React from 'react';

// Huy hiệu cấp mật 1-5, màu theo bảng màu thống nhất: xám, lục, vàng, cam, đỏ.
// Badge for clearance levels 1-5 using the shared palette: gray, green, amber, orange, red.
const STYLES: Record<number, { box: string; dot: string }> = {
  1: { box: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600', dot: 'bg-slate-500' },
  2: { box: 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700', dot: 'bg-emerald-600' },
  3: { box: 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700', dot: 'bg-amber-500' },
  4: { box: 'bg-orange-50 text-orange-800 border-orange-300 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-700', dot: 'bg-orange-600' },
  5: { box: 'bg-red-50 text-red-800 border-red-300 dark:bg-red-950/50 dark:text-red-300 dark:border-red-700', dot: 'bg-red-600' },
};

/** Lấy số cấp từ "Cấp 3 - Mật" hoặc số; ngoài 1-5 thì trả 0. / Parse level from a label or number; 0 if unknown. */
export function parseSecurityLevel(value?: string | number | null): number {
  if (typeof value === 'number') return value >= 1 && value <= 5 ? value : 0;
  const m = /([1-5])/.exec(String(value || ''));
  return m ? Number(m[1]) : 0;
}

export const SecurityLevelBadge: React.FC<{ level: number; className?: string }> = ({ level, className = '' }) => {
  const style = STYLES[level];
  if (!style) return null;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold leading-none shrink-0 ${style.box} ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
      Cấp {level}
    </span>
  );
};
