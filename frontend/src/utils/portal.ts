/**
 * Hai cổng tách hẳn: "datahub" chỉ có Văn bản số, Bài giảng số, Thư viện số;
 * "training" chỉ có Giám sát và Quản trị. Đây là phần giao diện, máy chủ chặn riêng (backend/src/portal.js).
 */
import { ROUTE_PATHS } from '../routes/routePaths';
import { authService } from '../services/authService';
import { User } from '../types/user';

export type Portal = 'datahub' | 'training';

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

const TRAINING = [ROUTE_PATHS.ADMIN, ROUTE_PATHS.USERS, '/admin', ROUTE_PATHS.CLASSROOMS, '/classrooms', '/giang-duong'];
const DATAHUB = [ROUTE_PATHS.PORTAL, ROUTE_PATHS.MY_UNIT, ROUTE_PATHS.DESK, ROUTE_PATHS.LECTURES, ROUTE_PATHS.LIBRARY, ROUTE_PATHS.MATERIALS];

/** Đường dẫn thuộc cổng nào; null = dùng chung (đăng nhập, trang lỗi, "Yêu cầu của tôi"). */
export const portalOfPath = (path: string): Portal | null => {
  if (TRAINING.some((base) => under(path, base))) return 'training';
  if (DATAHUB.some((base) => under(path, base))) return 'datahub';
  return null;
};

export const isTrainingPortal = () => authService.getCurrentPortal() === 'training';

/** Được vào Quản trị: Admin và Nhân viên IT. Chỉ huy ở cổng điều hành chỉ có Giám sát. */
export const isSystemManager = (user?: User | null): boolean => {
  const roles = user?.roles || [];
  return roles.includes('ROL-01') || roles.includes('ROL-06');
};
