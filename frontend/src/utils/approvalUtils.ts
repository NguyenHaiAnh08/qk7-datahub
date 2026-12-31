export interface ApprovalResponse {
  code: 'APPROVAL_REQUIRED';
  request_id: string;
  message?: string;
  required_permission?: string;
}

export function isApprovalRequired(res: any): res is ApprovalResponse {
  return res?.code === 'APPROVAL_REQUIRED' && !!res?.request_id;
}

export type ApprovalModule = 'documents' | 'library' | 'lectures';

/**
 * Yêu cầu này duyệt ở đâu: ngay trên trang (documents/library/lectures), ở Quản trị ('admin'),
 * hay đã có nút "Đề xuất chờ duyệt" lo ('proposal'). Xoá cứng và khôi phục là việc của Quản trị.
 */
export function approvalModuleOf(item: { request_id: string; http_path?: string }): ApprovalModule | 'admin' | 'proposal' {
  if (item.request_id.startsWith('PROP-')) return 'proposal';
  const m = /^\/api\/(documents|library|lectures)(?:\/|$)/.exec(item.http_path || '');
  if (!m || /\/(purge|restore)(?:\/|\?|$)/.test(item.http_path || '')) return 'admin';
  return m[1] as ApprovalModule;
}
