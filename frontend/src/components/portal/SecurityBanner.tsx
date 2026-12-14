import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Lock, AlertTriangle, Compass, BarChart2, ChevronDown } from 'lucide-react';
import { User } from '../../types';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { useDeviceMode } from '../../contexts/DeviceModeContext';

export interface SecurityBannerProps {
  user: User | null;
  onOpenPolicy?: () => void;
  onStartTour?: () => void;
  showStats?: boolean;
  onToggleStats?: () => void;
}

export const SecurityBanner: React.FC<SecurityBannerProps> = ({
  user,
  onOpenPolicy,
  onStartTour,
  showStats,
  onToggleStats,
}) => {
  const { deviceMode } = useDeviceMode();
  const isIPad = deviceMode === 'ipad';
  const level = user?.clearance_level_id || 1;
  const isGuest = !user || user.user_id === 'GUEST';

  // Mã hóa 5 cấp độ mật chuẩn DESIGN.md §2.2
  const getLevelBadge = () => {
    switch (level) {
      case 5:
        return {
          title: 'TUYỆT MẬT (Cấp 5)',
          desc: 'Toàn quyền tra cứu và truy xuất tài liệu tối mật của toàn Trường Quân sự Quân khu 7',
          badgeClass: 'bg-red-700/15 text-[#b91c1c] dark:bg-red-500/20 dark:text-red-400 border-red-700/35',
        };
      case 4:
        return {
          title: 'TỐI MẬT (Cấp 4)',
          desc: 'Được phép tra cứu tài liệu đến cấp Tối mật của toàn Trường Quân sự Quân khu 7',
          badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/35',
        };
      case 3:
        return {
          title: 'MẬT (Cấp 3)',
          desc: 'Được phép tra cứu tài liệu nghiệp vụ đến cấp Mật của toàn Trường Quân sự Quân khu 7',
          badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35',
        };
      case 2:
        return {
          title: 'NỘI BỘ (Cấp 2)',
          desc: 'Tra cứu tài liệu lưu hành nội bộ của toàn Trường Quân sự Quân khu 7',
          badgeClass: 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300 border-sky-300 dark:border-sky-500/35',
        };
      default:
        return {
          title: 'CÔNG KHAI (Cấp 1)',
          desc: 'Chỉ tra cứu văn bản và thông báo công khai của toàn Trường Quân sự Quân khu 7',
          badgeClass: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/35',
        };
    }
  };

  const badgeInfo = getLevelBadge();

  const actionBtnSize = isIPad ? 'min-h-[44px] px-3.5 py-2' : 'px-3 py-1.5';

  return (
    <div
      id="tour-security-banner"
      className={`bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-white/[0.08] flex justify-between transition-colors duration-200 ${
        isIPad
          ? 'flex-col items-stretch gap-3.5'
          : 'flex-col xl:flex-row items-start xl:items-center gap-4'
      }`}
    >
      <div className="flex items-start gap-3.5 min-w-0 flex-1">
        <div className="w-9 h-9 rounded-lg bg-emerald-600/10 dark:bg-emerald-500/10 border border-emerald-600/20 dark:border-emerald-500/25 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5">
          {level >= 3 ? (
            <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
          ) : (
            <Lock className="w-5 h-5 text-slate-500 dark:text-slate-400" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
              Phạm vi tra cứu tài liệu quân sự
            </h3>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded border whitespace-nowrap shrink-0 ${badgeInfo.badgeClass}`}
            >
              {badgeInfo.title}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
            {badgeInfo.desc}
          </p>
          <p className="text-[11.5px] text-slate-400 dark:text-slate-500 mt-0.5 leading-relaxed">
            Mọi thao tác đều được kiểm toán và ghi nhận nhật ký an ninh.
          </p>
        </div>
      </div>

      <div
        className={`flex items-center gap-2 flex-wrap ${
          isIPad
            ? 'w-full pt-3 border-t border-slate-100 dark:border-white/[0.06]'
            : 'w-full xl:w-auto pt-3 xl:pt-0 border-t xl:border-t-0 border-slate-100 dark:border-white/[0.06] xl:justify-end shrink-0'
        }`}
      >
        {onToggleStats && (
          <button
            type="button"
            onClick={onToggleStats}
            className={`${actionBtnSize} rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer select-none shrink-0 group`}
            title={showStats ? 'Thu gọn khung thống kê toàn trường' : 'Mở rộng khung thống kê toàn trường'}
          >
            <BarChart2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 group-hover:scale-110 transition-transform" />
            <span>{showStats ? 'Ẩn thống kê toàn trường' : 'Hiện thống kê toàn trường'}</span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-300 ${showStats ? 'rotate-180' : ''}`} />
          </button>
        )}
        {onStartTour && (
          <button
            type="button"
            onClick={onStartTour}
            className={`${actionBtnSize} rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer select-none shrink-0`}
            title="Xem hướng dẫn nhanh hệ thống"
          >
            <Compass className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Khám phá hệ thống</span>
          </button>
        )}
        {isGuest ? (
          <Link
            id="tour-upgrade-btn"
            to={ROUTE_PATHS.LOGIN}
            className={`${actionBtnSize} rounded-xl bg-gradient-to-r from-[#14532d] via-[#166534] to-[#15803d] hover:from-[#166534] hover:to-[#15803d] text-white font-semibold text-xs flex items-center gap-1.5 transition shadow-md shadow-emerald-950/20 border border-amber-500/25 shrink-0`}
          >
            <span>Đăng nhập nâng cấp quyền</span>
          </Link>
        ) : (
          onOpenPolicy && (
            <button
              onClick={onOpenPolicy}
              className={`${actionBtnSize} rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium flex items-center gap-1.5 transition cursor-pointer shrink-0`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
              <span>Quy chế bảo mật</span>
            </button>
          )
        )}
      </div>
    </div>
  );
};
