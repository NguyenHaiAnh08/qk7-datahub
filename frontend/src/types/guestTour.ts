/** Phần hướng dẫn dành riêng cho tài khoản Đại biểu */
export type GuestTourId = 'header' | 'portal' | 'lectures' | 'library';

export type GuestTourFigure =
  | 'ai-chat'
  | 'clearance'
  | 'kpi-card'
  | 'bullet'
  | 'document-viewer'
  | 'lecture-pdf'
  | 'lecture-html5'
  | 'session-open'
  | 'session-live'
  | 'session-end'
  | 'book-detail'
  | 'book-flip'
  | 'reader-modes'
  | 'reader-find'
  | 'reader-comfort'
  | 'reader-keys';

export interface GuestTourPoint {
  term: string;
  text: string;
}

export interface GuestTourStep {
  id: string;
  /** Tên chương; các bước liền nhau cùng chương gom thành một đoạn trên thanh tiến độ */
  chapter: string;
  title: string;
  body: string;
  points?: GuestTourPoint[];
  note?: string;
  figure?: GuestTourFigure;
  /** Bộ chọn CSS, thử lần lượt và lấy phần tử đầu tiên đang hiện. Bỏ trống = thẻ đứng giữa màn hình */
  targets?: string[];
  /** Khoanh chung mọi phần tử tìm được trong `targets` thay vì chỉ phần tử đầu tiên */
  union?: boolean;
  /** Phần giao diện cần mở sẵn khi tới bước này */
  ui?: 'account-menu';
}

export interface GuestTour {
  id: GuestTourId;
  name: string;
  summary: string;
  /** Trang cần mở. Bỏ trống = chạy được ở mọi trang */
  path?: string;
  steps: GuestTourStep[];
}
