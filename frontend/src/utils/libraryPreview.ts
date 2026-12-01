import type { DocumentItem } from '../types';
import type { LibraryItem } from '../types/library';

export const NEW_BOOK_DAYS = 7;

/** Xác định tài liệu mới đăng trong đúng 1 tuần (7 ngày) kể từ lúc tạo; quá 7 ngày tem MỚI tự động ẩn */
export function isNewLibraryBook(createdAt?: string | null, days = NEW_BOOK_DAYS): boolean {
  if (!createdAt) return false;
  const ts = Date.parse(createdAt);
  if (Number.isNaN(ts)) return false;
  const ageMs = Date.now() - ts;
  return ageMs >= -5 * 60 * 1000 && ageMs <= days * 24 * 60 * 60 * 1000;
}

/** Chuyển tài liệu thư viện sang dạng mà trình xem tài liệu dùng chung hiểu được */
export function toPreviewDocument(item: LibraryItem): DocumentItem {
  return {
    ...item,
    document_code: item.document_code || item.category_name,
    unit_name: item.unit_name || undefined,
    security_level_id: 1, // thư viện luôn công khai
  } as DocumentItem;
}
