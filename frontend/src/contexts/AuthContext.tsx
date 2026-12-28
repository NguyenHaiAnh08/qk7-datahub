import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { User } from '../types/user';
import { authService } from '../services/authService';
import { DefaultPasswordPrompt } from '../components/auth/DefaultPasswordPrompt';
import { http } from '../services/http';
import { ROUTE_PATHS } from '../routes/routePaths';
import { setScreenshotAdmin } from '../utils/screenshotSwitch';
import { requestGuestWelcome } from '../utils/guestWelcome';

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isStaff: boolean;
  isManager: boolean;
  isGuest: boolean;
  roles: string[];
  role_names: string[];
  permissions: string[];
  hasRole: (roleOrName: string) => boolean;
  hasPermission: (code: string) => boolean;
  hasAnyPermission: (codes: string[]) => boolean;
  hasAllPermissions: (codes: string[]) => boolean;
  login: (userId: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  continueAsGuest: () => void;
  saveUserSession: (user: User) => void;
  refreshProfile: () => Promise<User | null>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const isUserAdmin = (user: User | null): boolean => {
  if (!user || user.user_id === 'GUEST') return false;
  const roles = user.roles || [];
  const roleNames = user.role_names || [];
  return (
    roles.includes('ROL-01') ||
    roles.some((r) => r.toLowerCase() === 'admin') ||
    roleNames.some((n) => n.toLowerCase().includes('admin') || n.toLowerCase().includes('quản trị'))
  );
};

export const isUserStaff = (user: User | null): boolean => {
  if (!user || user.user_id === 'GUEST') return false;
  const roles = user.roles || [];
  const roleNames = user.role_names || [];
  return (
    roles.includes('ROL-04') || roles.includes('ROL-07') ||
    roleNames.some((n) => {
      const l = n.toLowerCase();
      return l.includes('thư ký') || l.includes('văn thư') || l.includes('staff');
    })
  );
};

export const isUserManager = (user: User | null): boolean => {
  if (!user || user.user_id === 'GUEST') return false;
  const roles = user.roles || [];
  const roleNames = user.role_names || [];
  return (
    roles.includes('ROL-02') ||
    roleNames.some((n) => {
      const l = n.toLowerCase();
      return l.includes('chỉ huy') || l.includes('thủ trưởng') || l.includes('trưởng phòng');
    })
  );
};

export const getDestinationByRole = (user?: User | null): string => {
  if (!user || user.user_id === 'GUEST') return ROUTE_PATHS.PORTAL;
  
  // 1. Nếu là Admin -> Vào trang Quản trị
  if (isUserAdmin(user)) return ROUTE_PATHS.ADMIN;

  const roles = user.roles || [];
  const roleNames = user.role_names || [];

  // 2. Ưu tiên kiểm tra: Nếu là Giáo viên (ROL-07 hoặc tên chứa "Giáo viên") -> Vào Bài giảng số
  const isTeacher = roles.includes('ROL-07') || roleNames.some(name => {
    const lower = name.toLowerCase();
    return lower.includes('giáo viên') || lower.includes('giảng viên');
  });
  
  if (isTeacher) {
    return ROUTE_PATHS.LECTURES; // Trả về đường dẫn /lectures
  }

  // 3. Kiểm tra quyền thực tế: Nếu có quyền thao tác văn bản -> Vào Bàn làm việc (Desk)
  const hasDeskPermission = user.permissions?.some(p => 
    ['DOC_UPLOAD', 'DOC_EDIT', 'DOC_DELETE', 'DOC_PARSE'].includes(p)
  );
  
  if (hasDeskPermission) {
    return ROUTE_PATHS.DESK; // Trả về /document-desk
  }

  // 3b. Chỉ huy (có quyền COMMAND_VIEW, không thao tác văn bản) -> Giảng đường (có tổng quan hệ thống)
  if (user.permissions?.includes('COMMAND_VIEW')) {
    return ROUTE_PATHS.CLASSROOMS;
  }

  // 4. Các trường hợp còn lại (Trợ lý, Cán bộ thường) -> Về Cổng thông tin
  return ROUTE_PATHS.PORTAL;
};

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => authService.getCurrentSession());
  const navigate = useNavigate();

  const saveUserSession = useCallback((userData: User) => {
    try {
      sessionStorage.removeItem('qk7_guest_mode');
    } catch (_) {}
    authService.saveSession(userData);
    setUser(userData);
  }, []);

  const refreshProfile = useCallback(async (): Promise<User | null> => {
    const current = authService.getCurrentSession();
    if (!current || current.user_id === 'GUEST') return null;
    try {
      const fresh = await authService.getMe();
      if (fresh && fresh.user_id) {
        saveUserSession(fresh);
        return fresh;
      }
    } catch (err) {
      console.warn('[AuthProvider] refreshProfile:', err);
    }
    return current;
  }, [saveUserSession]);

  useEffect(() => {
    const session = authService.getCurrentSession();
    setUser(session);
    if (session && session.user_id !== 'GUEST' && (!session.permissions || session.permissions.length === 0)) {
      refreshProfile().catch(() => {});
    }
  }, [refreshProfile]);

  // Nhịp tim: báo máy chủ "trình duyệt còn mở" mỗi 60s để phiên không bị coi là bỏ trống
  // (tắt trình duyệt mà chưa đăng xuất → sau vài phút người khác đăng nhập được).
  const heartbeatUserId = user?.user_id;
  useEffect(() => {
    if (!heartbeatUserId || heartbeatUserId === 'GUEST') return;
    const beat = () => {
      http('/api/auth/ping', { method: 'GET', silent: true, skipErrorNotification: true } as any).catch(() => {});
    };
    const t = setInterval(beat, 60_000);
    return () => clearInterval(t);
  }, [heartbeatUserId]);

  useEffect(() => {
    const handleExpired = () => {
      try {
        sessionStorage.removeItem('qk7_guest_mode');
      } catch (_) {}
      authService.clearSession();
      setUser(null);
      navigate(ROUTE_PATHS.LOGIN, { replace: true });
    };
    window.addEventListener('qk7:session-expired', handleExpired);
    return () => window.removeEventListener('qk7:session-expired', handleExpired);
  }, [navigate]);

  const login = useCallback(async (userId: string, password: string) => {
    const res = await authService.login(userId, password);
    if (res.success && res.user) {
      saveUserSession(res.user);
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.removeItem('qk7_screenshot_violation_count');
          sessionStorage.removeItem('qk7_account_locked_screenshot');
          sessionStorage.removeItem('qk7_guest_mode');
        } catch (_) {}
      }
      return res.user;
    }
    throw new Error('Đăng nhập thất bại');
  }, [saveUserSession]);

  // Công tắc cho phép chụp màn hình: chỉ mở khi MÁY CHỦ xác nhận đúng tài khoản này là Quản trị viên
  const sessionUserId = user?.user_id;
  useEffect(() => {
    setScreenshotAdmin(null);
    if (!sessionUserId || sessionUserId === 'GUEST') return undefined;
    let cancelled = false;
    authService.getMe()
      .then((me) => {
        if (!cancelled && me.user_id === sessionUserId && me.roles?.includes('ROL-01')) {
          setScreenshotAdmin(me.user_id);
        }
      })
      .catch(() => {}); // không xác nhận được thì giữ trạng thái bảo vệ
    return () => {
      cancelled = true;
      setScreenshotAdmin(null);
    };
  }, [sessionUserId]);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } catch (_) {}
    try {
      sessionStorage.removeItem('qk7_guest_mode');
    } catch (_) {}
    authService.clearSession();
    setUser(null);
    navigate(ROUTE_PATHS.LOGIN, { replace: true });

    if (typeof window !== 'undefined') {
      try {
        Object.keys(sessionStorage)
          .filter(k => k.startsWith('qk7_fp_token'))
          .forEach(k => sessionStorage.removeItem(k));
        sessionStorage.removeItem('qk7_screenshot_violation_count');
        sessionStorage.removeItem('qk7_account_locked_screenshot');
        sessionStorage.removeItem('qk7_guest_mode');

        // Dọn dẹp an toàn các phiên bài giảng số trong localStorage khi đăng xuất
        Object.keys(localStorage)
          .filter(k => k.startsWith('qk7_active_session'))
          .forEach(k => localStorage.removeItem(k));
      } catch (e) {}
    }
  }, [navigate]);

  const continueAsGuest = useCallback(() => {
    authService.clearSession();
    try {
      sessionStorage.setItem('qk7_guest_mode', 'true');
    } catch (_) {}
    requestGuestWelcome();
    const guest: User = {
      user_id: 'GUEST',
      full_name: 'Đại biểu',
      clearance_level_id: 2, // Công khai và Nội bộ
      clearance_name: 'Nội bộ',
      roles: ['DELEGATE'],
      role_names: ['Đại biểu'],
      permissions: ['DOC_VIEW', 'DOC_DOWNLOAD', 'LECTURE_VIEW'],
    };
    setUser(guest);
    navigate(ROUTE_PATHS.PORTAL);
  }, [navigate]);

  const isAuthenticated = !!user && user.user_id !== 'GUEST';
  const isAdmin = isUserAdmin(user);
  const isManager = isUserManager(user);
  const isStaff = isUserStaff(user);
  const isGuest = !user || user.user_id === 'GUEST';
  const roles = user?.roles || [];
  const role_names = user?.role_names || [];
  const permissions = user?.permissions || [];
  const isAdminBypass = roles.includes('ROL-01');

  const hasRole = useCallback((roleOrName: string) => {
    if (!user) return false;
    const l = roleOrName.toLowerCase();
    return (
      (user.roles || []).some((r) => r.toLowerCase() === l) ||
      (user.role_names || []).some((n) => n.toLowerCase() === l)
    );
  }, [user]);

  const hasPermission = useCallback((code: string) => {
    if (!user) return false;
    if (isAdminBypass) return true;        // ⭐ Admin bypass
    return (user.permissions || []).includes(code);
  }, [user, isAdminBypass]);

  const hasAnyPermission = useCallback((codes: string[]) => {
    if (!user) return false;
    if (isAdminBypass) return true;
    return codes.some((c) => (user.permissions || []).includes(c));
  }, [user, isAdminBypass]);

  const hasAllPermissions = useCallback((codes: string[]) => {
    if (!user) return false;
    if (isAdminBypass) return true;
    return codes.every((c) => (user.permissions || []).includes(c));
  }, [user, isAdminBypass]);

  return (
    <AuthContext.Provider
      value={{
        user, isAuthenticated, isAdmin, isStaff, isManager, isGuest,
        roles, role_names, permissions,
        hasRole, hasPermission, hasAnyPermission, hasAllPermissions,
        login, logout, continueAsGuest, saveUserSession, refreshProfile,
      }}
    >
      {children}
      <DefaultPasswordPrompt userId={isAuthenticated ? user!.user_id : null} />
    </AuthContext.Provider>
  );
};

export function useAuthContext(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuthContext phải được dùng trong AuthProvider');
  return ctx;
}

export const useAuth = useAuthContext;