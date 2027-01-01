/** Chữ tiếng Việt cho yêu cầu chờ duyệt và thời gian, dùng chung cho chuông và trang hỗ trợ. */

export type RequestKind = 'pin' | 'edit' | 'delete' | 'purge' | 'restore' | 'account' | 'role' | 'session' | 'view' | 'other';

export const REQUEST_KIND_LABEL: Record<RequestKind, string> = {
  pin: 'Mã PIN',
  edit: 'Sửa đổi',
  delete: 'Xóa tạm',
  purge: 'Xóa vĩnh viễn',
  restore: 'Khôi phục',
  account: 'Tài khoản',
  role: 'Vai trò và quyền',
  session: 'Phiên đăng nhập',
  view: 'Xin xem',
  other: 'Yêu cầu khác',
};

export interface RequestText {
  title: string;
  kind: RequestKind;
  /** Chỉ có khi không dịch được: giữ lại đường dẫn để tra cứu */
  path?: string;
}

interface RequestLike {
  request_id: string;
  http_method: string;
  http_path: string;
  target_summary?: string;
}

type Rule = [methods: string, pattern: RegExp, kind: RequestKind, title: (m: RegExpExecArray) => string];

const RULES: Rule[] = [
  ['POST', /^\/api\/admin\/users\/([^/]+)\/pin(?:\/generate)?$/, 'pin', (m) => `Cấp mã PIN cho quân nhân (${m[1]})`],
  ['PUT', /^\/api\/admin\/users\/([^/]+)\/credentials$/, 'account', (m) => `Đổi mật khẩu quân nhân (${m[1]})`],
  ['POST', /^\/api\/admin\/users\/([^/]+)\/roles$/, 'role', (m) => `Gán vai trò cho quân nhân (${m[1]})`],
  ['DELETE', /^\/api\/admin\/users\/([^/]+)\/roles\/([^/]+)$/, 'role', (m) => `Gỡ vai trò ${m[2]} của quân nhân (${m[1]})`],
  ['POST', /^\/api\/admin\/users\/([^/]+)\/permissions$/, 'role', (m) => `Cấp quyền trực tiếp cho quân nhân (${m[1]})`],
  ['DELETE', /^\/api\/admin\/users\/([^/]+)\/permissions\/([^/]+)$/, 'role', (m) => `Thu hồi quyền ${m[2]} của quân nhân (${m[1]})`],
  ['DELETE', /^\/api\/admin\/users\/([^/]+)$/, 'account', (m) => `Xóa tài khoản quân nhân (${m[1]})`],
  ['PUT', /^\/api\/admin\/users\/([^/]+)$/, 'account', (m) => `Cập nhật hồ sơ quân nhân (${m[1]})`],
  ['DELETE', /^\/api\/admin\/roles\/([^/]+)$/, 'role', (m) => `Xóa vai trò (${m[1]})`],
  ['DELETE', /^\/api\/admin\/units\/([^/]+)$/, 'delete', (m) => `Xóa đơn vị (${m[1]})`],
  ['DELETE', /^\/api\/admin\/sessions\/user\/([^/]+)$/, 'session', (m) => `Hủy toàn bộ phiên của quân nhân (${m[1]})`],
  ['DELETE', /^\/api\/admin\/sessions\/([^/]+)$/, 'session', (m) => `Hủy phiên đăng nhập (${m[1]})`],
  ['DELETE', /^\/api\/documents\/([^/]+)\/purge$/, 'purge', (m) => `Xóa vĩnh viễn văn bản (${m[1]})`],
  ['POST PUT', /^\/api\/documents\/([^/]+)\/restore$/, 'restore', (m) => `Khôi phục văn bản (${m[1]})`],
  ['PUT', /^\/api\/documents\/([^/]+)$/, 'edit', (m) => `Chỉnh sửa thông tin văn bản (${m[1]})`],
  ['DELETE', /^\/api\/documents\/([^/]+)$/, 'delete', (m) => `Xóa tạm văn bản (${m[1]})`],
  ['DELETE', /^\/api\/library\/([^/]+)\/purge$/, 'purge', (m) => `Xóa vĩnh viễn tài liệu thư viện (${m[1]})`],
  ['PUT', /^\/api\/library\/([^/]+)$/, 'edit', (m) => `Chỉnh sửa tài liệu thư viện (${m[1]})`],
  ['DELETE', /^\/api\/library\/([^/]+)$/, 'delete', (m) => `Xóa tài liệu thư viện (${m[1]})`],
  ['DELETE', /^\/api\/lectures\/([^/]+)$/, 'delete', (m) => `Xóa bài giảng (${m[1]})`],
  ['PUT PATCH', /^\/api\/lectures\/([^/]+)$/, 'edit', (m) => `Chỉnh sửa bài giảng (${m[1]})`],
];

// Máy chủ ghi target_summary dạng "DELETE /api/..." hoặc "XEM /api/..." khi không có câu tiếng Việt
const RAW_SUMMARY = /^(GET|POST|PUT|PATCH|DELETE|XEM)\s+\/api\//i;

export function describeRequest(item: RequestLike): RequestText {
  const method = String(item.http_method || '').toUpperCase();
  const path = String(item.http_path || '').split('?')[0];
  const summary = (item.target_summary || '').trim();
  const written = summary && !RAW_SUMMARY.test(summary) ? summary : '';

  let found: RequestText | null = null;
  for (const [methods, pattern, kind, title] of RULES) {
    if (!methods.split(' ').includes(method)) continue;
    const m = pattern.exec(path);
    if (m) { found = { kind, title: title(m) }; break; }
  }
  if (!found && method === 'GET') found = { kind: 'view', title: 'Xin quyền xem dữ liệu đang khóa bảo vệ' };
  if (!found && item.request_id.startsWith('PROP-')) found = { kind: 'edit', title: 'Đề xuất chỉnh sửa tài liệu' };

  if (written) return { kind: found?.kind || 'other', title: written };
  if (found) return found.kind === 'view' ? { ...found, path } : found;
  return { kind: 'other', title: 'Thao tác cần phê duyệt', path: `${method} ${path}` };
}

/** "Vừa xong", "12 phút trước", "Hôm qua"... quá một tuần thì ghi ngày. */
export function timeAgo(value?: string | null, now = Date.now()): string {
  if (!value) return '';
  const date = new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time)) return '';
  const minutes = Math.floor((now - time) / 60_000);
  // Lệch đồng hồ vài phút vẫn coi là vừa xong; lệch xa thì ghi ngày
  if (minutes < -5) return date.toLocaleDateString('vi-VN');
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(time)) / 86_400_000);
  if (days === 0) return `${Math.floor(minutes / 60)} giờ trước`;
  if (days === 1) return 'Hôm qua';
  if (days < 7) return `${days} ngày trước`;
  return date.toLocaleDateString('vi-VN');
}
