import { http } from './http';
import type { ParseDocumentResult } from './documentService';
import type {
  LibraryBookmark,
  LibraryCategory,
  LibraryFilterParams,
  LibraryItem,
  LibraryListResponse,
  LibraryReadingItem,
  LibraryReadingProgress,
  LibrarySaveResponse,
  LibraryStats,
} from '../types/library';

/** Sự kiện đồng bộ số lượt đọc, yêu thích & kẹp trang giữa Phòng đọc 3D và Kệ sách */
export const LIBRARY_ENGAGEMENT_EVENT = 'qk7:library-engagement-changed';

export interface LibraryEngagementDetail {
  file_id: string;
  view_count?: number;
  favorited?: boolean;
  favorite_count?: number;
  bookmark_count?: number;
}

const emitEngagement = (detail: LibraryEngagementDetail) => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<LibraryEngagementDetail>(LIBRARY_ENGAGEMENT_EVENT, { detail }));
  }
};

const BASE = '/api/library';
const itemUrl = (fileId: string) => `${BASE}/${encodeURIComponent(fileId)}`;
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** Chuỗi xác nhận dọn thùng rác, khớp backend/src/library-routes.js */
const EMPTY_TRASH_CONFIRM = 'DON-SACH-THUNG-RAC';

export const libraryService = {
  coverUrl: (fileId: string, version?: string | null) =>
    (version ? `${itemUrl(fileId)}/cover?v=${encodeURIComponent(version)}` : null),

  proposalCoverUrl: (proposalId: string, version?: string | null) =>
    (version ? `${BASE}/proposals/${encodeURIComponent(proposalId)}/cover?v=${encodeURIComponent(version)}` : null),

  list: (params: LibraryFilterParams = {}) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') sp.append(key, String(value));
    });
    const qs = sp.toString();
    return http<LibraryListResponse>(`${BASE}${qs ? `?${qs}` : ''}`, { skipErrorNotification: true });
  },

  get: (fileId: string) => http<LibraryItem>(itemUrl(fileId)),

  create: (formData: FormData) =>
    http<LibrarySaveResponse>(BASE, { method: 'POST', body: formData, skipErrorNotification: true }),

  update: (fileId: string, formData: FormData) =>
    http<LibrarySaveResponse>(itemUrl(fileId), { method: 'PUT', body: formData, skipErrorNotification: true }),

  remove: (fileId: string, reason?: string) =>
    http<LibrarySaveResponse>(itemUrl(fileId), json('DELETE', { reason })),

  trash: () => http<{ total: number; items: LibraryItem[] }>(`${BASE}/trash`, { skipErrorNotification: true }),

  restore: (fileId: string) => http<LibrarySaveResponse>(`${itemUrl(fileId)}/restore`, { method: 'POST' }),

  purge: (fileId: string) =>
    http<LibrarySaveResponse>(`${itemUrl(fileId)}/purge`, json('DELETE', { confirm: fileId })),

  emptyTrash: () =>
    http<{ success?: boolean; purged?: number; code?: string }>(`${BASE}/trash`, json('DELETE', { confirm: EMPTY_TRASH_CONFIRM })),

  parse: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return http<ParseDocumentResult>(`${BASE}/parse`, { method: 'POST', body: formData, skipErrorNotification: true });
  },

  stats: () => http<LibraryStats>(`${BASE}/stats`, { skipErrorNotification: true }),

  readingList: () =>
    http<{ total: number; items: LibraryReadingItem[] }>(`${BASE}/reading`, { skipErrorNotification: true }),

  getReading: (fileId: string) =>
    http<{ progress: LibraryReadingProgress | null }>(`${itemUrl(fileId)}/reading`, { skipErrorNotification: true }),

  /** keepalive: yêu cầu vẫn được gửi đi khi người dùng đóng tab */
  saveReading: (fileId: string, data: { page: number; total_pages: number; completed: boolean }, keepalive = false) =>
    http<{ success: boolean }>(`${itemUrl(fileId)}/reading`, { ...json('PUT', data), keepalive, skipErrorNotification: true }),

  removeReading: (fileId: string) =>
    http<{ success: boolean }>(`${itemUrl(fileId)}/reading`, { method: 'DELETE', skipErrorNotification: true }),

  categories: () =>
    http<{ total: number; items: LibraryCategory[] }>(`${BASE}/categories`, { skipErrorNotification: true }),

  createCategory: (data: Partial<LibraryCategory>) =>
    http<{ success?: boolean; code?: string }>(`${BASE}/categories`, { ...json('POST', data), skipErrorNotification: true }),

  updateCategory: (id: string, data: Partial<LibraryCategory>) =>
    http<{ success?: boolean; code?: string }>(`${BASE}/categories/${encodeURIComponent(id)}`, { ...json('PUT', data), skipErrorNotification: true }),

  deleteCategory: (id: string) =>
    http<{ success?: boolean; code?: string }>(`${BASE}/categories/${encodeURIComponent(id)}`, { method: 'DELETE', skipErrorNotification: true }),

  // ─── Giai đoạn 4: Lượt đọc, Yêu thích & Kẹp trang (Bookmark) ──
  recordView: async (fileId: string) => {
    const res = await http<{ success: boolean; file_id: string; view_count: number; counted: boolean }>(
      `${itemUrl(fileId)}/view`,
      { method: 'POST', skipErrorNotification: true }
    );
    emitEngagement({ file_id: fileId, view_count: res.view_count });
    return res;
  },

  toggleFavorite: async (fileId: string) => {
    const res = await http<{ success: boolean; file_id: string; favorited: boolean; favorite_count: number }>(
      `${itemUrl(fileId)}/favorite`,
      { method: 'POST', skipErrorNotification: true }
    );
    emitEngagement({ file_id: fileId, favorited: res.favorited, favorite_count: res.favorite_count });
    return res;
  },

  favorites: () =>
    http<{ total: number; items: LibraryItem[] }>(`${BASE}/favorites`, { skipErrorNotification: true }),

  getBookmarks: (fileId: string) =>
    http<{ total: number; items: LibraryBookmark[] }>(`${itemUrl(fileId)}/bookmarks`, { skipErrorNotification: true }),

  saveBookmark: async (fileId: string, pageNumber: number, note?: string | null) => {
    const res = await http<{ success: boolean; bookmark: LibraryBookmark | null }>(
      `${itemUrl(fileId)}/bookmarks`,
      { ...json('PUT', { page_number: pageNumber, note: note ?? '' }), skipErrorNotification: true }
    );
    return res;
  },

  deleteBookmark: (fileId: string, pageNumber: number) =>
    http<{ success: boolean; removed: number }>(
      `${itemUrl(fileId)}/bookmarks/${encodeURIComponent(String(pageNumber))}`,
      { method: 'DELETE', skipErrorNotification: true }
    ),

  emitBookmarkCount: (fileId: string, bookmarkCount: number) => {
    emitEngagement({ file_id: fileId, bookmark_count: bookmarkCount });
  },
};

export default libraryService;
