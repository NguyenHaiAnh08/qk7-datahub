import React, { useEffect, useMemo, Suspense } from 'react';
import { Navigate, useLocation, useRoutes } from 'react-router-dom';
import { getAppRoutes } from './getAppRoutes';
import { LoadingSpinner } from '../components/common/LoadingSpinner';
import { toast } from '../components/common/Toast';
import { useAuth } from '../hooks/useAuth';
import { getDestinationByRole } from '../contexts/AuthContext';
import { isTrainingPortal, portalOfPath } from '../utils/portal';

/**
 * Router component using React Router's useRoutes hook
 * with dynamically discovered routes wrapped in Suspense for lazy-loaded pages.
 */
export const RouterProvider: React.FC = () => {
  const routes = useMemo(() => getAppRoutes(), []);
  const elements = useRoutes(routes);
  const { pathname } = useLocation();
  const { user } = useAuth();

  // Phiên của cổng này mở trang của cổng kia: đưa về trang nhà của cổng đang đăng nhập
  const need = portalOfPath(pathname);
  const wrong = Boolean(user && user.user_id !== 'GUEST' && need && need !== (isTrainingPortal() ? 'training' : 'datahub'));
  useEffect(() => {
    if (!wrong) return;
    toast.info(need === 'training'
      ? 'Giám sát và Quản trị chỉ mở ở cổng Hệ Thống Quản Lý Đào Tạo.'
      : 'Văn bản, bài giảng, thư viện chỉ mở ở cổng Trung Tâm Dữ Liệu Số.');
  }, [wrong, need]);
  if (wrong) return <Navigate to={getDestinationByRole(user)} replace />;

  return (
    <Suspense fallback={<LoadingSpinner fullScreen tip="Đang nạp phân hệ dữ liệu..." />}>
      {elements}
    </Suspense>
  );
};
