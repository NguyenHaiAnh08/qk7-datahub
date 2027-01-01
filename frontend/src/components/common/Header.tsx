/* <!-- Lucian UX/UI Prompt #058 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#058 --> */
import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Popover } from 'antd';
import {
  Compass,
  LogOut,
  ChevronDown,
  Menu,
  LifeBuoy,
  Bot,
  Camera,
  Gauge,
  Settings,
  Shield,
} from 'lucide-react';
import { PERF_MONITOR_TOGGLE_EVENT } from './PerfMonitorGate';
import {
  SCREENSHOT_SWITCH_EVENT, canUseScreenshotSwitch, isScreenshotAllowed, setScreenshotAllowed,
} from '../../utils/screenshotSwitch';
import { authService } from '../../services/authService';
import { isSystemManager, isTrainingPortal } from '../../utils/portal';
import { getDestinationByRole } from '../../contexts/AuthContext';
import { toast } from './Toast';
import { useAuth } from '../../hooks/useAuth';
import { useDeviceMode } from '../../contexts/DeviceModeContext';
import { useNetworkStatus } from '../../contexts/NetworkStatusContext';
import { useAIChat } from '../../contexts/AIChatContext';
import { useTour } from '../../contexts/TourContext';
import { ThemeToggle } from './ThemeToggle';
import { ServiceAlert } from './ServiceStatus';
import { MainNavBar } from './MainNavBar';
import { DeviceModeSwitch } from './DeviceModeSwitch';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { NotificationBell } from './NotificationBell';
import { AiSettingsModal } from './AiSettingsModal';

interface HeaderProps {
  title?: string;
  subtitle?: string;
  showClock?: boolean;
  activeNav?: 'desk' | 'portal' | 'myunit' | 'admin' | 'login' | 'lectures' | 'classrooms' | 'materials' | 'library' | 'data';
  onToggleMobileMenu?: () => void;
  mobileMenuBadgeCount?: number;
  mobileMenuActiveLabel?: string;
}

// ══════════════════════════════════════════════════════════════════════
// HELPER: Lấy chữ cái đầu của tên cuối (tên chính) theo quy chuẩn tiếng Việt
// ══════════════════════════════════════════════════════════════════════
export function getAvatarInitial(name?: string, fallback = 'ĐB'): string {
  if (!name || !name.trim()) return fallback;
  const clean = name.trim();
  if (clean.toLowerCase() === 'đại biểu' || clean.toLowerCase() === 'khách' || clean.toLowerCase() === 'guest') return 'ĐB';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  // Lấy chữ cái đầu của 2 từ cuối cùng: Nguyễn Hải Anh -> HA, Nguyễn Thị Ánh Tuyết -> ÁT
  const penult = parts[parts.length - 2];
  const last = parts[parts.length - 1];
  return (penult.charAt(0) + last.charAt(0)).toUpperCase();
}

// ======================================================================
// KIỂM TRA QUYỀN TRUY CẬP DANH MỤC QUẢN TRỊ (ADMIN / IT / PHÂN BỔ MỤC QUẢN TRỊ)
// ======================================================================
export function checkUserCanAccessAdmin(user: any, isAdmin: boolean): boolean {
  // Quản trị chỉ mở ở cổng điều hành, cho Admin và Nhân viên IT
  return isTrainingPortal() && (isAdmin || isSystemManager(user));
}

export const Header: React.FC<HeaderProps> = ({
  title = 'Trường Quân Sự Quân Khu 7',
  subtitle = 'Trung tâm dữ liệu số',
  showClock = true,
  activeNav,
  onToggleMobileMenu,
  mobileMenuBadgeCount = 0,
  mobileMenuActiveLabel,
}) => {
  const { user, isAdmin, logout, hasRole } = useAuth();
  const currentPortal = useMemo(() => authService.getCurrentPortal(), [user]);
  const isTrainingPortal = currentPortal === 'training';
  const resolvedSubtitle = useMemo(() => {
    const raw = (subtitle || '').trim();
    if (!raw || raw.toLowerCase() === 'trung tâm dữ liệu số') {
      return isTrainingPortal ? 'Hệ thống quản lý đào tạo' : 'Trung tâm dữ liệu số';
    }
    return raw;
  }, [subtitle, isTrainingPortal]);
  const isDatahubSubtitle = resolvedSubtitle.trim().toLowerCase() === 'trung tâm dữ liệu số';
  const isSuperAdmin = hasRole('ROL-01');
  const { deviceMode, orientation } = useDeviceMode();
  const { isOnline, checkConnection } = useNetworkStatus();
  const navigate = useNavigate();
  const [liveClock, setLiveClock] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [userPopoverOpen, setUserPopoverOpen] = useState(false);
  const { isChatOpen, toggleChat, aiStatus } = useAIChat();
  const { available: canOpenGuide, accountMenuOpen: guideOpensAccount, openMenu: openGuide } = useTour();

  useEffect(() => {
    if (!showClock) return;
    const updateTime = () => setLiveClock(new Date().toLocaleTimeString('vi-VN'));
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, [showClock]);

  // 🛡️ Công tắc cho phép chụp màn hình (chỉ Quản trị viên)
  const [screenshotSwitch, setScreenshotSwitch] = useState(() => ({
    visible: canUseScreenshotSwitch(), on: isScreenshotAllowed(),
  }));

  const [showAiSettings, setShowAiSettings] = useState<boolean>(false);

  // Tự động đóng menu tài khoản khi mở khung Trợ lý AI để tránh đè lớp
  useEffect(() => {
    if (isChatOpen) {
      setDropdownOpen(false);
      setUserPopoverOpen(false);
    }
  }, [isChatOpen]);

  const isIPadPortrait = deviceMode === 'ipad' && orientation === 'portrait';
  const isGuestUser = !user || user.user_id === 'GUEST';
  const avatarInitial = getAvatarInitial(user?.full_name);

  const canAccessAdmin = useMemo(
    () => checkUserCanAccessAdmin(user, isAdmin),
    [user, isAdmin]
  );

  useEffect(() => {
    const sync = () => setScreenshotSwitch({ visible: canUseScreenshotSwitch(), on: isScreenshotAllowed() });
    sync();
    window.addEventListener(SCREENSHOT_SWITCH_EVENT, sync);
    return () => window.removeEventListener(SCREENSHOT_SWITCH_EVENT, sync);
  }, []);

  // (liveClock hiện không render – giữ state để tương thích nếu sau này cần hiển thị)
  void liveClock;

  const userPopoverContent = (
    <div id="tour-account-menu" className="w-[380px] max-w-[92vw] max-h-[calc(100dvh-96px)] overflow-y-auto overscroll-contain p-1 text-slate-800 dark:text-slate-200 text-xs">
      <div data-tour="account-info" className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {isGuestUser ? (
              <span className="font-bold text-slate-900 dark:text-white text-sm shrink-0">
                Đại biểu
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 uppercase font-bold tracking-wider shrink-0">
                {user?.user_id || 'Tài khoản'}
              </span>
            )}
            {isOnline ? (
              <span
                className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20 select-none shrink-0"
                title="Kết nối máy chủ LAN cổng 8000 ổn định"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 animate-pulse" />
                <span>Đang trực tuyến</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => checkConnection()}
                className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-rose-700 dark:text-rose-400 bg-rose-500/15 px-1.5 py-0.5 rounded border border-rose-500/40 animate-pulse cursor-pointer select-none shrink-0"
                title="Mất kết nối máy chủ LAN. Bấm để thử kết nối lại!"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-600 shrink-0" />
                <span>Mất kết nối</span>
              </button>
            )}
          </div>
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0 border ${
              (user?.clearance_level_id || 1) >= 5
                ? 'bg-red-500/15 text-[#b91c1c] dark:text-red-300 border-red-500/35'
                : (user?.clearance_level_id || 1) === 4
                ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/35'
                : (user?.clearance_level_id || 1) === 3
                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35'
                : (user?.clearance_level_id || 1) === 2
                ? 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300 border-sky-300 dark:border-sky-500/35'
                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700'
            }`}
          >
            {user?.clearance_name || 'Công khai'}
          </span>
        </div>
        {!isGuestUser && (
          <>
            <div className="font-bold text-slate-900 dark:text-white mt-1.5 text-sm">
              {user?.full_name || 'Cán bộ'}
            </div>
        {(user?.rank_name || user?.position) && (
          <div
            className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 whitespace-nowrap overflow-hidden text-ellipsis"
            title={[user.rank_name, user.position].filter(Boolean).join(' - ')}
          >
            {[user.rank_name, user.position].filter(Boolean).join(' - ')}
          </div>
        )}
        {user?.unit_name && (
          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5 font-medium whitespace-nowrap">
            {user.unit_name}
          </div>
        )}
        {((user?.role_names && user.role_names.length > 0) || (user?.roles && user.roles.length > 0)) && (
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800/60">
            <span className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1 shrink-0 font-medium">
              <Shield className="w-3 h-3 text-amber-600 dark:text-amber-400" />
              <span>Vai trò hệ thống:</span>
            </span>
            {(user.role_names && user.role_names.length > 0 ? user.role_names : user.roles || []).map((roleName, idx) => {
              const roleId = user.roles?.[idx];
              return (
                <span
                  key={idx}
                  className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25 whitespace-nowrap shadow-2xs"
                  title={roleId ? `Mã vai trò: ${roleId}` : undefined}
                >
                  {roleName}
                </span>
              );
            })}
          </div>
        )}
          </>
        )}
      </div>

      {!isGuestUser && (
        <div className="py-1">
          <Link
            data-tour="account-support"
            to={ROUTE_PATHS.MY_APPROVALS}
            onClick={() => {
              setUserPopoverOpen(false);
              setDropdownOpen(false);
            }}
            className="flex items-center px-3 py-1.5 qk7-ipad-touch-row hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition"
          >
            <LifeBuoy className="w-3.5 h-3.5 text-amber-500 mr-2" />
            <span>Gửi yêu cầu hỗ trợ</span>
          </Link>
        </div>
      )}

      {/* Công tắc cho phép chụp màn hình — chỉ Quản trị viên */}
      {screenshotSwitch.visible && (
        <div data-tour="account-screenshot" className="px-3 py-2 my-1 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700/60 space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
              <Camera className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Cho phép chụp màn hình (kiểm thử)</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={screenshotSwitch.on}
              aria-label="Cho phép chụp màn hình"
              onClick={(e) => {
                e.stopPropagation();
                const nextState = !screenshotSwitch.on;
                setScreenshotAllowed(nextState);
                toast.info(
                  nextState
                    ? 'Đã BẬT cho phép chụp màn hình trên tài khoản Quản trị của bạn.'
                    : 'Đã TẮT, khôi phục bảo vệ chống chụp màn hình.',
                  { title: 'CHỤP MÀN HÌNH', badge: nextState ? 'ĐANG CHO PHÉP' : 'ĐANG BẢO VỆ' }
                );
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                screenshotSwitch.on ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-600'
              }`}
              title="Bật/Tắt cho phép chụp màn hình"
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  screenshotSwitch.on ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          <p className="text-[10px] text-slate-400 dark:text-slate-500 leading-tight">
            Chỉ Quản trị viên. Áp dụng cho tài khoản của bạn trên trình duyệt này.
          </p>
        </div>
      )}

      {/* Bảng đo hiệu năng hệ thống — chỉ Quản trị viên (ROL-01), thay thế nút nổi góc dưới trái */}
      {isSuperAdmin && (
        <div className="my-1">
          <button
            type="button"
            data-tour="account-perf"
            onClick={() => {
              setUserPopoverOpen(false);
              setDropdownOpen(false);
              window.dispatchEvent(new CustomEvent(PERF_MONITOR_TOGGLE_EVENT));
            }}
            className="w-full flex items-center justify-between gap-2 px-3 py-1.5 qk7-ipad-touch-row bg-slate-50 hover:bg-emerald-50 dark:bg-slate-800/60 dark:hover:bg-emerald-950/40 text-slate-700 dark:text-slate-200 rounded-xl border border-slate-200 dark:border-slate-700/60 transition text-left cursor-pointer"
            title="Mở / ẩn bảng đo hiệu năng hệ thống (Ctrl+Shift+M)"
          >
            <span className="flex items-center gap-2 font-medium">
              <Gauge className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Đo hiệu năng hệ thống</span>
            </span>
            <kbd className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 shrink-0">
              Ctrl+Shift+M
            </kbd>
          </button>
        </div>
      )}

      {/* Cài đặt Trợ lý AI — chỉ Quản trị viên */}
      {isSuperAdmin && (
        <div className="my-1">
          <button
            type="button"
            data-tour="account-ai-settings"
            onClick={() => {
              setUserPopoverOpen(false);
              setDropdownOpen(false);
              setShowAiSettings(true);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 qk7-ipad-touch-row bg-slate-50 hover:bg-emerald-50 dark:bg-slate-800/60 dark:hover:bg-emerald-950/40 text-slate-700 dark:text-slate-200 rounded-xl border border-slate-200 dark:border-slate-700/60 transition text-left cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="font-medium">Cài đặt AI</span>
          </button>
        </div>
      )}

      {canOpenGuide && (
        <div className="border-t border-slate-100 dark:border-slate-800 py-1">
          <button
            type="button"
            data-tour="account-guide"
            onClick={() => {
              setUserPopoverOpen(false);
              setDropdownOpen(false);
              openGuide();
            }}
            className="w-full flex items-center px-3 py-1.5 qk7-ipad-touch-row hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition text-left cursor-pointer"
          >
            <Compass className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 mr-2" />
            <span>Hướng dẫn sử dụng</span>
          </button>
        </div>
      )}

      <div className="border-t border-slate-100 dark:border-slate-800 pt-1">
        <button
          id="tour-account-logout"
          onClick={() => {
            setUserPopoverOpen(false);
            setDropdownOpen(false);
            void logout();
          }}
          className="w-full flex items-center px-3 py-1.5 qk7-ipad-touch-row text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg transition text-left cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5 mr-2" />
          <span>Đăng xuất</span>
        </button>
      </div>
    </div>
  );

  const extraModals = (
    <>
      {isSuperAdmin && <AiSettingsModal open={showAiSettings} onClose={() => setShowAiSettings(false)} />}
    </>
  );

  const closeAccountMenu = () => {
    setUserPopoverOpen(false);
    setDropdownOpen(false);
  };

  // ══════════════════════════════════════════════════════════════════════
  // BRANCH 1: GIAO DIỆN HEADER CHUYÊN BIỆT CHO IPAD AIR M4
  // ══════════════════════════════════════════════════════════════════════
  if (deviceMode === 'ipad') {
    return (
      <>
        {/* Khung Header + Nav gộp thành một khối dính nguyên khối để không bị rời/hở mép trên iPad Safari */}
        <div id="tour-app-header" className="sticky top-0 z-40 shrink-0 w-full max-w-full bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-xs transition-colors duration-200 select-none">
          <header className="w-full max-w-full overflow-hidden px-2.5 sm:px-3.5 lg:px-6 min-h-[3.75rem] sm:min-h-[4rem] pt-[env(safe-area-inset-top,0px)] flex items-center justify-between gap-1.5 sm:gap-2.5 lg:gap-4 text-slate-900 dark:text-white">
            {/* Cụm Trái: Nút mở Danh mục Quản trị (44×44) + Logo & Tên trường gọn sắc nét không cắt chữ "Quân Khu 7" */}
            <div className="min-w-0 flex items-center gap-1.5 sm:gap-2">
              {onToggleMobileMenu && (
                <button
                  type="button"
                  data-tour="adm-menu"
                  onClick={onToggleMobileMenu}
                  className="relative w-11 h-11 flex items-center justify-center rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-emerald-500/35 dark:border-emerald-500/35 text-emerald-800 dark:text-emerald-300 transition active:scale-95 cursor-pointer shrink-0 shadow-2xs"
                  title={
                    mobileMenuActiveLabel
                      ? `Mở Danh mục quản trị (Đang mở: ${mobileMenuActiveLabel})`
                      : 'Mở Danh mục quản trị'
                  }
                  aria-label="Mở Danh mục quản trị"
                >
                  <Menu className="w-[18px] h-[18px] stroke-[2.4]" />
                  {mobileMenuBadgeCount > 0 && (
                    <span className="absolute -top-1 -right-1 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-none ring-2 ring-white dark:ring-slate-900 tabular-nums">
                      {mobileMenuBadgeCount > 99 ? '99+' : mobileMenuBadgeCount}
                    </span>
                  )}
                </button>
              )}

            <div
              id="tour-nav-brand"
              className="flex items-center gap-1.5 sm:gap-2 cursor-pointer group min-w-0"
              onClick={() => {
                if (onToggleMobileMenu && activeNav === 'admin') {
                  onToggleMobileMenu();
                } else {
                  navigate(getDestinationByRole(user));
                }
              }}
              title={
                onToggleMobileMenu && activeNav === 'admin'
                  ? 'Bấm để mở Danh mục quản trị'
                  : title
              }
            >
              <img
                src="/Logo_QSQK7.png"
                alt="Logo Trường Quân Sự Quân Khu 7"
                style={{ aspectRatio: '1074 / 1465' }}
                className={`${
                  isIPadPortrait ? 'h-7' : 'h-8 lg:h-9'
                } w-auto object-contain shrink-0 group-hover:scale-105 transition-transform drop-shadow-xs`}
              />
              <div className="min-w-0">
                <span
                  className={`block font-extrabold leading-tight bg-gradient-to-r from-slate-900 via-slate-800 to-amber-600 dark:from-white dark:via-slate-100 dark:to-amber-400 bg-clip-text text-transparent whitespace-nowrap ${
                    isIPadPortrait
                      ? 'text-[12.5px] tracking-normal'
                      : 'text-[13.5px] lg:text-sm tracking-wide'
                  }`}
                >
                  {title}
                </span>
                <span
                  className={`block tracking-wide uppercase whitespace-nowrap ${
                    isTrainingPortal
                      ? 'text-blue-600 dark:text-blue-400 font-bold'
                      : isDatahubSubtitle
                      ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                      : 'text-slate-500 dark:text-slate-400 font-semibold'
                  } ${
                    isIPadPortrait ? 'text-[8.5px]' : 'text-[9.5px] lg:text-[10px]'
                  }`}
                >
                  {resolvedSubtitle}
                </span>
              </div>
            </div>
          </div>

          <div className="flex-1 min-w-1" />

          <div id="tour-header-controls-ipad" className="shrink-0 z-20 flex items-center gap-1 sm:gap-1.5 lg:gap-2 whitespace-nowrap">
            {!isOnline && (
              <button
                type="button"
                onClick={() => checkConnection()}
                className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/40 text-[10px] font-mono font-bold shrink-0 animate-pulse cursor-pointer select-none"
                title="Mất kết nối máy chủ LAN. Bấm để thử kết nối lại!"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-ping shrink-0" />
                <span>Mất kết nối</span>
              </button>
            )}

            <div id="tour-device-switch" className="shrink-0">
              <DeviceModeSwitch compact />
            </div>
            <div id="tour-theme-toggle" className="shrink-0">
              <ThemeToggle size="lg" />
            </div>

            {/* ✅ Chuông thông báo PIN — iPad (44×44px) */}
            <div id="tour-bell" className="shrink-0 empty:hidden">
              <NotificationBell size="lg" onOpen={closeAccountMenu} />
            </div>

            {/* Nút Mở Trợ Lý AI - iPad (44×44px) */}
            <button
              id="tour-ai-button"
              type="button"
              onClick={() => {
                setUserPopoverOpen(false);
                setDropdownOpen(false);
                toggleChat();
              }}
              className={`relative flex items-center justify-center w-11 h-11 rounded-xl transition-all duration-200 cursor-pointer border select-none ${
                isChatOpen
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-600 dark:text-emerald-400 shadow-sm ring-2 ring-emerald-500/20'
                  : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-500/40'
              }`}
              title="Trợ lý AI - Trung Tâm dữ liệu số"
              aria-label="Mở Trợ lý AI - Trung Tâm dữ liệu số"
            >
              <Bot className="w-[18px] h-[18px] text-emerald-600 dark:text-emerald-400 transition-transform duration-200 hover:scale-110" />
              <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                    aiStatus === 'online' ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    aiStatus === 'online' ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
              </span>
            </button>

            {/* User Profile Pill - iPad (44px touch target height) */}
            <Popover
              content={userPopoverContent}
              trigger="click"
              open={userPopoverOpen || guideOpensAccount}
              onOpenChange={setUserPopoverOpen}
              placement="bottomRight"
              zIndex={45}
              arrow={{ pointAtCenter: true }}
              styles={{
                root: { maxWidth: 'none', zIndex: 45 },
                container: { padding: 0 },
              }}
            >
              <button
                id="tour-account-button"
                type="button"
                className="flex items-center gap-1.5 h-11 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700/80 text-slate-800 dark:text-slate-200 px-2 sm:px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 transition cursor-pointer shrink-0"
              >
                <div
                  className="relative w-6 h-6 rounded-lg bg-emerald-700 bg-gradient-to-tr from-[#14532d] via-[#166534] to-[#15803d] qk7-avatar-white border border-amber-400/40 flex items-center justify-center shrink-0 shadow-xs"
                >
                  <span
                    className={`!text-white font-black leading-none select-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)] ${
                      avatarInitial.length > 1 ? 'text-[9.5px] tracking-tight' : 'text-xs'
                    }`}
                    style={{ color: '#ffffff' }}
                  >
                    {avatarInitial}
                  </span>
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ring-1 ring-white dark:ring-slate-800 ${
                      isOnline ? 'bg-emerald-500' : 'bg-rose-500'
                    }`}
                    title={isOnline ? 'Đang trực tuyến' : 'Mất kết nối máy chủ'}
                  />
                </div>
                <span className={`${isIPadPortrait ? 'text-[11.5px]' : 'text-xs'} font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap leading-none`}>
                  {user?.full_name || (isGuestUser ? 'Đại biểu' : 'Khách')}
                </span>

                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    (user?.clearance_level_id || 1) >= 4 ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                  title={user?.clearance_name || 'Cấp độ bảo mật'}
                />
              </button>
            </Popover>
          </div>
          </header>

          <MainNavBar activeNav={activeNav} canAccessAdmin={canAccessAdmin} />
        <ServiceAlert />
        </div>

        {/* ✅ Modal xem PIN — render ngoài <header> để tránh bị cắt bởi overflow-hidden */}
        {extraModals}
      </>
    );
  }

  // ══════════════════════════════════════════════════════════════════════
  // BRANCH 2: GIAO DIỆN MÁY TÍNH TIÊU CHUẨN (deviceMode === 'pc')
  // ══════════════════════════════════════════════════════════════════════
  return (
    <>
      <div id="tour-app-header" className="sticky top-0 z-40 shrink-0 w-full max-w-full bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm transition-colors duration-200 select-none">
        <header className="w-full max-w-full overflow-hidden px-3 sm:px-4 lg:px-6 min-h-[4rem] pt-[env(safe-area-inset-top,0px)] flex items-center justify-between gap-2 sm:gap-4 text-slate-900 dark:text-white">
        {/* Vùng Trái: Brand & Optional Drawer Hamburger Button */}
        <div className="shrink-0 z-20 flex items-center space-x-2 sm:space-x-3">
          {onToggleMobileMenu && (
            <button
              data-tour="adm-menu"
              onClick={onToggleMobileMenu}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition cursor-pointer flex lg:hidden shrink-0"
              title="Mở thanh điều hướng"
              aria-label="Mở danh mục menu"
            >
              <Menu className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            </button>
          )}

          <div
            id="tour-nav-brand-pc"
            className="flex items-center space-x-2.5 sm:space-x-3 cursor-pointer group shrink-0"
            onClick={() => navigate(getDestinationByRole(user))}
          >
            <img
              src="/Logo_QSQK7.png"
              alt="Logo Trường Quân Sự Quân Khu 7"
              style={{ aspectRatio: '1074 / 1465' }}
              className="h-9 sm:h-10 w-auto object-contain shrink-0 group-hover:scale-105 transition-transform drop-shadow-sm"
            />
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <span className="font-extrabold text-sm sm:text-base lg:text-lg tracking-wider bg-gradient-to-r from-slate-900 via-slate-800 to-amber-600 dark:from-white dark:via-slate-100 dark:to-amber-400 bg-clip-text text-transparent whitespace-nowrap">
                  {title}
                </span>
              </div>
              <span
                className={`block text-[10px] sm:text-[11px] -mt-0.5 tracking-wider uppercase whitespace-nowrap ${
                  isTrainingPortal
                    ? 'text-blue-600 dark:text-blue-400 font-bold'
                    : isDatahubSubtitle
                    ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                    : 'text-slate-500 dark:text-slate-400 font-medium'
                }`}
              >
                {resolvedSubtitle}
              </span>
            </div>
          </div>
        </div>

        <div className="flex-1" />

        <div id="tour-header-controls" className="flex items-center space-x-1.5 sm:space-x-2 lg:space-x-2.5 shrink-0 z-20">
          {!isOnline && (
            <button
              type="button"
              onClick={() => checkConnection()}
              className="flex items-center space-x-1.5 text-xs font-mono font-bold text-rose-700 dark:text-rose-400 bg-rose-500/15 px-2.5 py-1.5 rounded-lg border border-rose-500/40 shrink-0 animate-pulse cursor-pointer select-none"
              title="Mất kết nối máy chủ LAN. Bấm để thử kết nối lại ngay!"
            >
              <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping shrink-0" />
              <span>Mất kết nối máy chủ</span>
            </button>
          )}

          <div id="tour-device-switch" className="shrink-0">
            <DeviceModeSwitch compact />
          </div>

          <div id="tour-theme-toggle" className="shrink-0">
            <ThemeToggle />
          </div>

          {/* ✅ Chuông thông báo PIN — PC */}
          <div id="tour-bell" className="shrink-0 empty:hidden">
            <NotificationBell onOpen={closeAccountMenu} />
          </div>

          {/* Nút Mở Trợ Lý AI - PC */}
          <div className="shrink-0">
            <button
              id="tour-ai-button"
              type="button"
              onClick={() => {
                setDropdownOpen(false);
                setUserPopoverOpen(false);
                toggleChat();
              }}
              className={`relative flex items-center justify-center w-9 h-9 rounded-xl transition-all duration-200 cursor-pointer border select-none ${
                isChatOpen
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-600 dark:text-emerald-400 shadow-sm ring-2 ring-emerald-500/20'
                  : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-500/40'
              }`}
              title="Trợ lý AI - Trung Tâm dữ liệu số"
              aria-label="Mở Trợ lý AI - Trung Tâm dữ liệu số"
            >
              <Bot className="w-4 h-4 text-emerald-600 dark:text-emerald-400 transition-transform duration-200 hover:scale-110" />
              <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                    aiStatus === 'online' ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    aiStatus === 'online' ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
              </span>
            </button>
          </div>

          {/* User profile menu Desktop */}
          <div className="shrink-0 z-20">
            <Popover
              content={userPopoverContent}
              trigger="click"
              open={dropdownOpen || guideOpensAccount}
              onOpenChange={setDropdownOpen}
              placement="bottomRight"
              zIndex={45}
              arrow={{ pointAtCenter: true }}
              styles={{
                root: { maxWidth: 'none', zIndex: 45 },
                container: { padding: 0 },
              }}
            >
              <button
                id="tour-account-button"
                type="button"
                className="flex items-center space-x-1.5 sm:space-x-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700/80 text-slate-800 dark:text-slate-200 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 transition cursor-pointer shrink-0"
              >
                <div
                  className="relative w-7 h-7 rounded-lg bg-emerald-700 bg-gradient-to-tr from-[#14532d] via-[#166534] to-[#15803d] qk7-avatar-white border border-amber-400/40 flex items-center justify-center shrink-0 shadow-xs"
                >
                  <span
                    className={`!text-white font-black leading-none select-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)] ${
                      avatarInitial.length > 1 ? 'text-[10px] tracking-tight' : 'text-xs'
                    }`}
                    style={{ color: '#ffffff' }}
                  >
                    {avatarInitial}
                  </span>
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white dark:ring-slate-800 ${
                      isOnline ? 'bg-emerald-500' : 'bg-rose-500'
                    }`}
                    title={isOnline ? 'Đang trực tuyến' : 'Mất kết nối máy chủ'}
                  />
                </div>
                <div className="text-left hidden md:block whitespace-nowrap">
                  <span className="block text-xs font-bold text-slate-800 dark:text-slate-200 leading-tight">
                    {user?.full_name || (isGuestUser ? 'Đại biểu' : 'Khách')}
                  </span>
                  <span className="block text-[10px] text-amber-600 dark:text-amber-400 leading-tight font-medium">
                    {user?.clearance_name || `Mức ${user?.clearance_level_id || 1}`}
                  </span>
                </div>

                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-200 ${
                    dropdownOpen ? 'rotate-180 text-emerald-600 dark:text-emerald-400' : ''
                  }`}
                />
              </button>
            </Popover>
          </div>
        </div>
        </header>

        <MainNavBar activeNav={activeNav} canAccessAdmin={canAccessAdmin} />
        <ServiceAlert />
      </div>

      {/* ✅ Modal xem PIN — render ngoài <header> để tránh bị cắt bởi overflow-hidden */}
      {extraModals}
    </>
  );
};

export default Header;