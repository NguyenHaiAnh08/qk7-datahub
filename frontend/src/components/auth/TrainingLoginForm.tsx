/* <!-- Tactical Training Gateway Login Form · Trường Quân Sự Quân Khu 7 --> */
import React, { useId, useState } from 'react';
import {
  Lock,
  GraduationCap,
  Eye,
  EyeOff,
  UserCheck,
  Loader2,
} from 'lucide-react';
import { authService } from '../../services/authService';
import { useAuth } from '../../hooks/useAuth';
import { isUserAdmin, getDestinationByRole } from '../../contexts/AuthContext';
import { User } from '../../types/user';
import { useNavigate } from 'react-router-dom';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { NotchedInput } from './NotchedInput';
import { FingerprintScanModal } from '../users/FingerprintScanModal';
import { QuickAccounts, useQuickAccounts } from './QuickAccounts';

export interface TrainingLoginFormProps {
  onSuccess?: (user: User) => void;
  onToast?: (message: string, type: 'success' | 'error' | 'info') => void;
  onForgotPassword?: () => void;
}

export const TrainingLoginForm: React.FC<TrainingLoginFormProps> = ({
  onSuccess,
  onToast,
}) => {
  const uid = useId();
  const navigate = useNavigate();
  const { saveUserSession } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const quick = useQuickAccounts();
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  // Admin bắt buộc quét vân tay 2FA (backend trả 202) — dùng chung modal với cổng Dữ liệu số
  const [adminFpModalOpen, setAdminFpModalOpen] = useState(false);
  const [tempTicket, setTempTicket] = useState('');

  // States quản lý lỗi và rung lắc (Shake UX #025)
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let hasError = false;

    if (!username.trim()) {
      setUsernameError('Vui lòng nhập tài khoản Quản trị / Chỉ huy / Nhân viên IT!');
      setUsernameShake((prev) => prev + 1);
      hasError = true;
    }

    if (!password.trim()) {
      setPasswordError('Mật khẩu đào tạo không được để trống!');
      setPasswordShake((prev) => prev + 1);
      hasError = true;
    }

    if (hasError) return;

    setUsernameError('');
    setPasswordError('');
    setLoading(true);

    try {
      const res: any = await authService.login(username, password, 'training');

      // Admin cần quét vân tay 2FA (HTTP 202)
      if (res && res.require_admin_fp) {
        setTempTicket(res.temp_ticket);
        setAdminFpModalOpen(true);
        setLoading(false);
        return;
      }

      const loggedInUser = res?.user || (await authService.getMe());
      saveUserSession(loggedInUser);

      if (onSuccess) {
        onSuccess(loggedInUser);
      } else {
        if (onToast) {
          onToast(
            `Chào mừng đồng chí ${loggedInUser.full_name || username} đã truy cập Hệ Thống Quản Lý Đào Tạo!`,
            'success'
          );
        }
        // Cổng giám sát chỉ có Admin / Chỉ huy / Nhân viên IT (backend đã chặn vai trò khác)
        if (isUserAdmin(loggedInUser)) {
          navigate(ROUTE_PATHS.ADMIN, { replace: true });
        } else {
          navigate(getDestinationByRole(loggedInUser), { replace: true });
        }
      }
    } catch (err: any) {
      console.error('[Đăng nhập Đào tạo thất bại]:', err?.message || err);
      const rawMsg = err?.message || '';
      if (err?.data?.code === 'PORTAL_FORBIDDEN') {
        // Mật khẩu đúng nhưng tài khoản không thuộc Admin/Chỉ huy/IT → hiển thị rõ ngay dưới ô tài khoản
        setUsernameError(rawMsg);
        setPasswordError('');
        setUsernameShake((prev) => prev + 1);
      } else {
        setUsernameError('Tài khoản hoặc mật khẩu không chính xác');
        setPasswordError(rawMsg || 'Vui lòng kiểm tra lại thông tin xác thực');
        setUsernameShake((prev) => prev + 1);
        setPasswordShake((prev) => prev + 1);
      }

      if (onToast) {
        onToast(err?.message || 'Đăng nhập phân hệ Đào tạo thất bại!', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  // Sau khi quét vân tay Admin thành công: lưu token, lấy thông tin, vào trang quản trị
  const handleAdminFpSuccess = async (finalToken: string) => {
    setAdminFpModalOpen(false);
    if (!finalToken) return;
    try {
      Object.keys(sessionStorage).forEach((key) => {
        if (key.startsWith('qk7_fp_token')) sessionStorage.removeItem(key);
      });
    } catch (_) {}
    sessionStorage.setItem('qk7_token', finalToken);
    try {
      const me = await authService.getMe();
      saveUserSession(me);
      if (onSuccess) {
        onSuccess(me);
      } else {
        if (onToast) onToast('Xác thực vân tay Quản trị viên thành công!', 'success');
        navigate(isUserAdmin(me) ? ROUTE_PATHS.ADMIN : getDestinationByRole(me), { replace: true });
      }
    } catch (err: any) {
      if (onToast) onToast('Lỗi khi lấy thông tin người dùng sau khi xác thực: ' + err.message, 'error');
    }
  };

  return (
    <>
    <form onSubmit={handleSubmit} className="w-full space-y-3.5">
      <input type="hidden" name="_csrf" value="qk7_training_auth" />

      {/* Header Phân Hệ Đào Tạo: Logo Trường Quân Sự QK7 + Tên Hệ Thống (Đồng bộ với Trung Tâm Dữ Liệu Số) */}
      <div className="text-center mb-3.5">
        <div className="inline-flex items-center justify-center mb-1.5">
          <img
            src="/Logo_QSQK7.png"
            alt="Logo Trường Quân Sự Quân Khu 7"
            style={{ aspectRatio: '1074 / 1465' }}
            className="h-12 sm:h-14 w-auto object-contain drop-shadow-md"
          />
        </div>
        <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-tight leading-tight">
          Hệ Thống Quản Lý Đào Tạo
        </h2>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
          Cổng Điều Hành Giám Sát — Admin • Chỉ huy • Nhân viên IT
        </p>
      </div>

      {/* Input Fields có lớp bọc .u025-training kích hoạt sắc Xanh Cobalt trong NotchedInput */}
      <div className="u025-training space-y-3.5">
        {/* Input Tài khoản Quản trị / Chỉ huy / Nhân viên IT */}
        <NotchedInput
          id={`${uid}-training-username`}
          name="training_username"
          autoComplete="username"
          label="Tài khoản Quản trị / Chỉ huy / Nhân viên IT"
          value={username}
          onChange={handleUsernameChange}
          icon={<GraduationCap className="w-4.5 h-4.5 text-blue-600 dark:text-blue-400" />}
          errorMessage={usernameError}
          shakeKey={usernameShake}
          compact={true}
          required
        />

        {/* Input Mật khẩu */}
        <NotchedInput
          id={`${uid}-training-password`}
          name="training_password"
          autoComplete="current-password"
          label="Mật khẩu"
          type={showPassword ? 'text' : 'password'}
          value={password}
          onChange={handlePasswordChange}
          icon={<Lock className="w-4.5 h-4.5 text-blue-600 dark:text-blue-400" />}
          rightElement={
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
              title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          }
          errorMessage={passwordError}
          shakeKey={passwordShake}
          compact={true}
          required
        />
      </div>

      {/* Chỉ các vai trò được vào cổng Đào tạo: Chỉ huy, Nhân viên IT, Admin */}
      {quick && (
        <QuickAccounts
          accounts={quick.accounts.filter((a) => a.training)}
          password={quick.password}
          current={username}
          layout="grid"
          onPick={pickAccount}
        />
      )}

      {/* Nút Đăng nhập chính - Màu Xanh Cobalt Quân Sự */}
      <button
        type="submit"
        disabled={loading}
        className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#1E3A8A] via-[#2563EB] to-[#3B82F6] hover:from-[#172554] hover:to-[#1D4ED8] text-white font-bold text-xs sm:text-sm shadow-lg shadow-blue-900/25 border border-blue-400/30 disabled:opacity-50 flex items-center justify-center space-x-2 transition-all duration-200 active:scale-98 cursor-pointer"
      >
        {loading ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Đang xác thực Đào tạo...</span>
          </>
        ) : (
          <>
            <UserCheck className="w-4 h-4" />
            <span>Đăng Nhập Quản Lý Đào Tạo</span>
          </>
        )}
      </button>
    </form>

    {/* Modal quét vân tay 2FA cho Admin (cổng Đào tạo) */}
    <FingerprintScanModal
      open={adminFpModalOpen}
      purpose="admin_login"
      tempTicket={tempTicket}
      portal="training"
      onSuccess={handleAdminFpSuccess}
      onCancel={() => setAdminFpModalOpen(false)}
    />
    </>
  );
};
