export interface LibraryItem {
  file_id: string;
  document_code?: string | null;
  title: string;
  summary?: string | null;
  author?: string | null;
  category_id: string;
  category_name: string;
  publisher?: string | null;
  publish_year?: number | null;
  issuing_unit_id?: string | null;
  unit_name?: string | null;
  original_name?: string;
  file_size?: number | string;
  /** null: chưa đếm; 0: không đếm được */
  page_count?: number | null;
  /** Đổi mỗi khi đổi ảnh bìa; null = chưa có bìa */
  cover_version?: string | null;
  /** true: bìa do người đăng chọn, thay tệp PDF không làm đổi bìa */
  cover_custom?: boolean;
  /** Giai đoạn 4: lượt đọc, tổng lượt yêu thích, trạng thái yêu thích & số kẹp trang của tôi */
  view_count?: number;
  favorite_count?: number;
  is_favorited?: boolean;
  bookmark_count?: number;
  uploaded_by?: string | null;
  uploaded_by_name?: string | null;
  created_at?: string;
  updated_at?: string;
  // Chỉ có ở thùng rác
  deleted_at?: string | null;
  deleted_reason?: string | null;
  deleted_by_name?: string | null;
}

export interface LibraryCategory {
  category_id: string;
  name: string;
  description?: string | null;
  sort_order: number;
  active: boolean;
  item_count: number;
}

export type LibrarySort = 'newest' | 'most_viewed' | 'most_favorited' | 'title_asc';

export interface LibraryFilterParams {
  q?: string;
  category?: string;
  unit?: string;
  include_children?: 1;
  year?: number;
  sort?: LibrarySort;
  favorite_only?: 1;
  page?: number;
  page_size?: number;
}

export interface LibraryBookmark {
  bookmark_id: number;
  file_id: string;
  page_number: number;
  note?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LibraryListResponse {
  total: number;
  page: number;
  page_size: number;
  items: LibraryItem[];
}

export interface LibraryStats {
  total: number;
  total_bytes: number;
  total_views?: number;
  new_30_days: number;
  standardized: number;
  latest_at?: string | null;
  by_category: { category_id: string; name: string; count: number }[];
  by_unit: { unit_id: string | null; count: number }[];
  by_year: { year: number | null; count: number }[];
  /** null với Đại biểu hoặc khi chưa có bảng lưu tiến độ */
  my_reading: { reading: number; completed: number } | null;
  /** Số sách đã yêu thích của tài khoản hiện tại (null với Đại biểu) */
  my_favorites?: number | null;
}

export interface LibraryReadingProgress {
  last_page: number;
  max_page: number;
  total_pages: number;
  completed: boolean;
  last_read_at: string;
}

export type LibraryReadingItem = LibraryItem & LibraryReadingProgress;

export interface LibrarySaveResponse {
  success?: boolean;
  file_id?: string;
  pending_approval?: boolean;
  proposal_id?: string;
  message?: string;
  /** 'APPROVAL_REQUIRED' khi quyền đang bị khóa bảo vệ */
  code?: string;
  request_id?: string;
}
