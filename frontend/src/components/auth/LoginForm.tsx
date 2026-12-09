/* <!-- Lucian UX/UI Prompt #025 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#025 --> */
import React, { useId, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Lock,
  User as UserIcon,
  Eye,
  EyeOff,
  UserCheck,
  Zap,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { authService } from '../../services/authService';
import { useAuth } from '../../hooks/useAuth';
import { isUserAdmin, getDestinationByRole } from '../../contexts/AuthContext';
import { User } from '../../types/user';
import { useNavigate } from 'react-router-dom';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { NotchedInput } from './NotchedInput';
import { QuickAccounts, useQuickAccounts } from './QuickAccounts';
import { FingerprintScanModal } from '../users/FingerprintScanModal';

export interface LoginFormProps {
  onSuccess?: (user: User) => void;
  onToast?: (message: string, type: 'success' | 'error' | 'info') => void;
  isSplitDeck?: boolean;
  compact?: boolean;
}

export const LoginForm: React.FC<LoginFormProps> = ({ onSuccess, onToast, isSplitDeck = false, compact = false }) => {
  const uid = useId();
  const navigate = useNavigate();
  const { continueAsGuest: authContinueAsGuest, saveUserSession } = useAuth(); 
  const quick = useQuickAccounts();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  // ✅ States phục vụ luồng xác thực vân tay Admin (2FA)
  const [adminFpModalOpen, setAdminFpModalOpen] = useState(false);
  const [tempTicket, setTempTicket] = useState('');

  // States quản lý lỗi và rung lắc (Shake UX #025) cho từng ô
  const [usernameError, setUsernameError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [usernameShake, setUsernameShake] = useState(0);
  const [passwordShake, setPasswordShake] = useState(0);

  const handleUsernameChange = (val: string) => {
    setUsername(val);
    if (usernameError) setUsernameError('');
    if (passwordError) setPasswordError('');
  };

  const handlePasswordChange = (val: string) => {
    setPassword(val);
    if (passwordError) setPasswordError('');
    if (usernameError) setUsernameError('');
  };

  const pickAccount = (name: string, pass: string) => {
    setUsernameError('');
    setPasswordError('');
    setUsername(name);
    setPassword(pass);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let hasError = false;

    // Kích hoạt rung lắc ngang nếu để trống tài khoản hoặc mật khẩu
    if (!username.trim()) {
      setUsernameError('Vui lòng nhập tài khoản quân nhân!');
      setUsernameShake((prev) => prev + 1);
      hasError = true;
    }

    if (!password.trim()) {
      setPasswordError('Mật khẩu không được để trống!');
      setPasswordShake((prev) => prev + 1);
      hasError = true;
    }

    if (hasError) {
      return;
    }

    setUsernameError('');
    setPasswordError('');
    setLoading(true);

    try {
      // ✅ SỬ DỤNG authService.login TRỰC TIẾP ĐỂ BẮT ĐƯỢC RESPONSE 202
      const res: any = await authService.login(username, password, 'datahub');

      // ✅ NẾU BACKEND YÊU CẦU VÂN TAY (Mã 202)
      if (res && res.require_admin_fp) {
        setTempTicket(res.temp_ticket);
        setAdminFpModalOpen(true); // Mở Modal quét vân tay
        setLoading(false);
        return;
      }

      // Nếu login bình thường, lấy thông tin user
      const loggedInUser = res?.user || (await authService.getMe());

      saveUserSession(loggedInUser);

      if (onSuccess) {
        onSuccess(loggedInUser);
      } else {
        if (onToast) {
          onToast(`Xin chào ${loggedInUser.full_name} (${loggedInUser.clearance_name || 'Đã xác thực'})`, 'success');
        }
        if (isUserAdmin(loggedInUser)) {
          navigate(ROUTE_PATHS.ADMIN, { replace: true });
        } else {
          navigate(getDestinationByRole(loggedInUser), { replace: true });
        }
      }
    } catch (err: any) {
      console.error('[Đăng nhập thất bại]:', err?.message || err);
      const isLoadFailed =
        err?.name === 'TypeError' ||
        err?.message === 'Load failed' ||
        (err?.message && (err.message.includes('fetch') || err.message.includes('Load failed')));
      // Kích hoạt rung lắc và hiển thị dòng lỗi trượt mượt (.u025-help) trực tiếp dưới ô bị lỗi
      const rawMsg = err?.message || '';
      const lower = rawMsg.toLowerCase();

      // 1. Lỗi xác thực tài khoản/mật khẩu chung (chống user enumeration hoặc sai cặp thông tin)
      const isGeneralAuthFail =
        lower.includes('tên đăng nhập hoặc mật khẩu') ||
        lower.includes('tài khoản hoặc mật khẩu') ||
        lower.includes('sai tài khoản') ||
        lower.includes('không chính xác') ||
        lower.includes('invalid credential') ||
        (lower.includes('đăng nhập') && lower.includes('mật khẩu'));

      // 2. Lỗi riêng mật khẩu (chỉ khi tài khoản đúng nhưng mật khẩu sai)
      const isPasswordSpecific =
        !isGeneralAuthFail &&
        (lower.includes('mật khẩu không đúng') ||
          lower.includes('sai mật khẩu') ||
          (lower.includes('mật khẩu') && !lower.includes('tài khoản') && !lower.includes('đăng nhập')));

      // 3. Lỗi riêng tài khoản (tài khoản bị khóa, vô hiệu hóa...)
      const isUsernameSpecific =
        !isGeneralAuthFail &&
        (lower.includes('bị khóa') ||
          lower.includes('vô hiệu hóa') ||
          lower.includes('không tìm thấy') ||
          ((lower.includes('tài khoản') || lower.includes('tên đăng nhập') || lower.includes('username')) &&
            !lower.includes('mật khẩu')));

      if (isGeneralAuthFail) {
        // Cả 2 ô đều chuyển sang trạng thái lỗi và rung lắc đồng bộ
        setUsernameError('Tên đăng nhập hoặc mật khẩu không chính xác');
        setPasswordError('Vui lòng kiểm tra lại tài khoản và mật khẩu');
        setUsernameShake((prev) => prev + 1);
        setPasswordShake((prev) => prev + 1);
      } else if (isPasswordSpecific && !isUsernameSpecific) {
        setPasswordError(rawMsg || 'Mật khẩu không đúng. Vui lòng kiểm tra lại!');
        setPasswordShake((prev) => prev + 1);
      } else if (isUsernameSpecific && !isPasswordSpecific) {
        setUsernameError(rawMsg || 'Tài khoản quân nhân không chính xác!');
        setUsernameShake((prev) => prev + 1);
      } else {
        setUsernameError('Sai tài khoản hoặc mật khẩu quân nhân');
        setPasswordError('Vui lòng kiểm tra lại thông tin mật khẩu');
        setUsernameShake((prev) => prev + 1);
        setPasswordShake((prev) => prev + 1);
      }

      if (isLoadFailed && onToast) {
        onToast('Không thể kết nối đến máy chủ backend (Port 8000). Vui lòng đảm bảo backend đang chạy!', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  // ✅ HÀM XỬ LÝ KHI QUÉT VÂN TAY ADMIN THÀNH CÔNG
  const handleAdminFpSuccess = async (finalToken: string) => {
    setAdminFpModalOpen(false);
    if (!finalToken) return;
    
    // Xóa sạch mọi token vân tay xem tài liệu còn sót lại từ các phiên trước
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem('qk7_fp_token');
        Object.keys(sessionStorage).forEach((key) => {
          if (key.startsWith('qk7_fp_token')) {
            sessionStorage.removeItem(key);
          }
        });
      } catch (e) {}
    }

    // Lưu token đăng nhập thật vào sessionStorage
    sessionStorage.setItem('qk7_token', finalToken);
    
    try {
      const me = await authService.getMe();
      
      saveUserSession(me);

      if (onSuccess) {
        onSuccess(me);
      } else {
        if (onToast) onToast('Xác thực vân tay Quản trị viên thành công!', 'success');
        if (isUserAdmin(me)) {
          navigate(ROUTE_PATHS.ADMIN, { replace: true });
        } else {
          navigate(getDestinationByRole(me), { replace: true });
        }
      }
    } catch (err: any) {
      if (onToast) onToast('Lỗi khi lấy thông tin người dùng sau khi xác thực: ' + err.message, 'error');
    }
  };

  const handleContinueAsGuest = () => {
    if (onToast) onToast('Đang chuyển hướng chế độ Đại biểu Thư viện số...', 'info');
    authContinueAsGuest();
  };

  // ══════════════════════════════════════════════════════════════════════
  // BRANCH A: BỐ CỤC 2 CỘT NGANG CHO IPAD AIR M4 LANDSCAPE (1210 x 802)
  // Vừa vặn 100% trong khung hình 802px, KHÔNG cần cuộn trang!
  // ══════════════════════════════════════════════════════════════════════
  if (isSplitDeck) {
    return (
      <>
        <form onSubmit={handleLoginSubmit} method="POST" action="/login" className="w-full">
          <input type="hidden" name="_csrf" value="qk7_csrf_token_protected" />
          <div className="grid grid-cols-12 gap-6 items-stretch">
            {/* CỘT TRÁI (col-span-7): Tiêu đề nhỏ + Form nhập + Nút đăng nhập + Khách */}
            <div className={`${quick ? 'col-span-7' : 'col-span-12'} flex flex-col justify-between space-y-3.5`}>
              {/* Header gọn */}
              <div className="flex items-center gap-3">
                <img
                  src="/Logo_QSQK7.png"
                  alt="Logo Trường Quân Sự Quân Khu 7"
                  style={{ aspectRatio: '1074 / 1465' }}
                  className="h-12 w-auto object-contain shrink-0 drop-shadow-md"
                />
                <div>
                  <h1 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight leading-tight">
                    Đăng nhập
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Hệ Thống Quản Lý Dữ Liệu Tập Trung
                  </p>
                </div>
              </div>

              {/* Input Tài khoản quân nhân */}
              <NotchedInput
                id={`${uid}-username-split`}
                name="username"
                autoComplete="username"
                label="Tài khoản quân nhân"
                value={username}
                onChange={handleUsernameChange}
                icon={<UserIcon className="w-4 h-4" />}
                errorMessage={usernameError}
                shakeKey={usernameShake}
                compact={true}
                required
              />

              {/* Input Mật khẩu */}
              <NotchedInput
                id={`${uid}-password-split`}
                name="password"
                autoComplete="current-password"
                label="Mật khẩu"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={handlePasswordChange}
                icon={<Lock className="w-4 h-4" />}
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                    title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                }
                errorMessage={passwordError}
                shakeKey={passwordShake}
                compact={true}
                required
              />

              {/* Nút Đăng nhập */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#14532d] via-[#166534] to-[#15803d] hover:from-[#166534] hover:to-[#15803d] text-white font-semibold text-xs shadow-md shadow-emerald-950/20 border border-amber-500/25 disabled:opacity-50 flex items-center justify-center space-x-2 transition cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang xác thực thông tin...</span>
                  </>
                ) : (
                  <>
                    <UserCheck className="w-4 h-4" />
                    <span>Đăng Nhập Hệ Thống</span>
                  </>
                )}
              </button>

              {/* Nút Khách Tra Cứu */}
              <button
                type="button"
                onClick={handleContinueAsGuest}
                className="w-full py-2.5 px-3 qk7-ipad-touch-row rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800 dark:text-slate-300 font-medium text-xs border border-slate-200 dark:border-slate-700/60 transition cursor-pointer"
              >
                Đại biểu tham quan (Thư viện số QK7)
              </button>
            </div>

            {quick && (
              <div className="col-span-5 border-l border-slate-200 dark:border-slate-800/80 pl-6">
                <QuickAccounts accounts={quick.accounts} password={quick.password} current={username} layout="column" onPick={pickAccount} />
              </div>
            )}
          </div>
        </form>

        {/* Modal Quét vân tay dành riêng cho Admin Login */}
        <FingerprintScanModal
          open={adminFpModalOpen}
          purpose="admin_login"
          tempTicket={tempTicket}
          portal="datahub"
          onSuccess={handleAdminFpSuccess}
          onCancel={() => setAdminFpModalOpen(false)}
        />
      </>
    );
  }

  // ══════════════════════════════════════════════════════════════════════
  // BRANCH B: BỐ CỤC ĐỨNG TRUYỀN THỐNG (PC HOẶC IPAD PORTRAIT 834 x 1178)
  // ══════════════════════════════════════════════════════════════════════
  return (
    <>
      <form onSubmit={handleLoginSubmit} method="POST" action="/login" className={compact ? 'space-y-3' : 'space-y-4'}>
        <input type="hidden" name="_csrf" value="qk7_csrf_token_protected" />
        {/* Input Tài khoản quân nhân */}
        <NotchedInput
          id={`${uid}-username-vertical`}
          name="username"
          autoComplete="username"
          label="Tài khoản quân nhân"
          value={username}
          onChange={handleUsernameChange}
          icon={<UserIcon className="w-4.5 h-4.5" />}
          errorMessage={usernameError}
          shakeKey={usernameShake}
          compact={compact}
          required
        />

        {/* Input Mật khẩu */}
        <NotchedInput
          id={`${uid}-password-vertical`}
          name="password"
          autoComplete="current-password"
          label="Mật khẩu"
          type={showPassword ? 'text' : 'password'}
          value={password}
          onChange={handlePasswordChange}
          icon={<Lock className="w-4.5 h-4.5" />}
          rightElement={
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
              title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          }
          errorMessage={passwordError}
          shakeKey={passwordShake}
          compact={compact}
          required
        />

        {quick && (
          <QuickAccounts accounts={quick.accounts} password={quick.password} current={username} layout="grid" onPick={pickAccount} />
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#14532d] via-[#166534] to-[#15803d] hover:from-[#166534] hover:to-[#15803d] text-white font-medium text-sm shadow-md shadow-emerald-950/20 border border-amber-500/25 disabled:opacity-50 flex items-center justify-center space-x-2 transition-all duration-200 cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Đang xác thực thông tin...</span>
            </>
          ) : (
            <>
              <UserCheck className="w-4 h-4" />
              <span>Đăng Nhập Hệ Thống</span>
            </>
          )}
        </button>

        <div className="relative flex py-0.5 items-center">
          <div className="flex-grow border-t border-slate-200 dark:border-slate-800"></div>
          <span className="flex-shrink mx-4 text-slate-400 text-xs">hoặc</span>
          <div className="flex-grow border-t border-slate-200 dark:border-slate-800"></div>
        </div>

        <button
          type="button"
          onClick={handleContinueAsGuest}
          className="w-full py-2.5 px-4 qk7-ipad-touch-row rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800 dark:text-slate-300 dark:hover:text-white font-medium text-xs border border-slate-200 dark:border-slate-700/60 transition-colors cursor-pointer"
        >
          Đại biểu tham quan (Thư viện số QK7)
        </button>
      </form>

      {/* Modal Quét vân tay dành riêng cho Admin Login */}
      <FingerprintScanModal
        open={adminFpModalOpen}
        purpose="admin_login"
        tempTicket={tempTicket}
        portal="datahub"
        onSuccess={handleAdminFpSuccess}
        onCancel={() => setAdminFpModalOpen(false)}
      />
    </>
  );
};