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

export interface LibraryCommunityStats {
  total_active_users: number;
  active_readers: number;
  active_readers_7d: number;
  reading_sessions: number;
  completed_sessions: number;
  avg_progress_pct: number;
  total_pages_read: number;
  total_favorites: number;
  total_bookmarks: number;
}

export interface LibraryCategoryCoverage {
  category_id: string;
  name: string;
  total_books: number;
  viewed_books: number;
  total_views: number;
}

export interface LibraryDailyActivity {
  day: string;
  sessions: number;
  readers: number;
}

export interface LibraryReaderDetail {
  user_id: string;
  full_name: string;
  rank?: string | null;
  position?: string | null;
  unit_name?: string | null;
  books_opened: number;
  books_completed: number;
  avg_progress_pct: number;
  pages_read: number;
  favorites_count: number;
  bookmarks_count: number;
  last_read_at?: string | null;
}

export interface LibraryStats {
  total: number;
  total_bytes: number;
  total_views?: number;
  /** Số cuốn sách đã có ít nhất 1 lượt mở đọc trực tuyến */
  books_viewed?: number;
  new_30_days: number;
  standardized: number;
  latest_at?: string | null;
  /** Thống kê mức độ khai thác thư viện của toàn bộ độc giả (ẩn danh, không chứa PII) */
  community?: LibraryCommunityStats | null;
  /** Độ phủ và lượt đọc từng thể loại để đánh giá hiệu quả kho sách */
  category_coverage?: LibraryCategoryCoverage[];
  /** Chuỗi 7 ngày hoạt động đọc gần nhất */
  daily_activity_7d?: LibraryDailyActivity[];
  /** Chi tiết từng độc giả — chỉ server trả cho Admin / Chỉ huy / IT */
  admin_analytics?: { readers: LibraryReaderDetail[] } | null;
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
