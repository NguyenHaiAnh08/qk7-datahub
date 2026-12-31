import React from 'react';
import { Navigate, useLocation, Outlet } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { getDestinationByRole } from '../../contexts/AuthContext';
import { authService } from '../../services/authService';
import { isSystemManager } from '../../utils/portal';

export interface ProtectedRouteProps {
  children?: React.ReactNode;
  adminOnly?: boolean;
  managersOnly?: boolean;             // Chỉ Admin và Nhân viên IT (khu Quản trị)
  staffOnly?: boolean;
  minClearance?: number;
  redirectToLogin?: string;
  requiredPermission?: string;        // ⭐ MỚI
  requiredAnyOf?: string[];           // ⭐ MỚI
  allowGuest?: boolean;               // ⭐ Cho phép phiên Đại biểu truy cập tài nguyên công khai
  requiredPortal?: 'training';        // Chỉ phiên đăng nhập qua cổng Quản lý đào tạo (khu giám sát) mới vào được
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  adminOnly,
  managersOnly,
  staffOnly,
  minClearance,
  redirectToLogin = ROUTE_PATHS.LOGIN,
  requiredPermission,
  requiredAnyOf,
  allowGuest = false,
  requiredPortal,
}) => {
  const { user, isAuthenticated, isAdmin, isStaff, hasPermission, hasAnyPermission } = useAuth();
  const location = useLocation();

  if ((!isAuthenticated || !user || user.user_id === 'GUEST') && !allowGuest) {
    return <Navigate to={redirectToLogin} state={{ from: location }} replace />;
  }

  if (requiredPortal && authService.getCurrentPortal() !== requiredPortal) {
    return <Navigate to={ROUTE_PATHS.PORTAL} replace />;
  }

  if (adminOnly && !isAdmin) {
    return <Navigate to={getDestinationByRole(user)} replace />;
  }

  if (managersOnly && !isAdmin && !isSystemManager(user)) {
    return <Navigate to={getDestinationByRole(user)} replace />;
  }

  if (staffOnly && !isStaff && !isAdmin) {
    return <Navigate to={ROUTE_PATHS.PORTAL} replace />;
  }

  if (minClearance && minClearance > 1 && (user?.clearance_level_id || 1) < minClearance) {
    return <Navigate to={ROUTE_PATHS.PORTAL} replace />;
  }

    // ⭐ Permission checks
  if (requiredPermission && !hasPermission(requiredPermission)) {
    // Đẩy về Portal nếu không đủ quyền, tránh lặp vô hạn
    return <Navigate to={ROUTE_PATHS.PORTAL} replace />;
  }

  if (requiredAnyOf && requiredAnyOf.length > 0 && !hasAnyPermission(requiredAnyOf)) {
    // Đẩy về Portal nếu không đủ quyền
    return <Navigate to={ROUTE_PATHS.PORTAL} replace />;
  }

  return children ? <>{children}</> : <Outlet />;
};

export default ProtectedRoute;
