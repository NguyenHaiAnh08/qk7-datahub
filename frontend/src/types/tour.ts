/** Hướng dẫn sử dụng từng phần: tài khoản Đại biểu, cán bộ ở cổng Dữ liệu số và cổng Quản lý đào tạo */
export type TourAudience = 'guest' | 'datahub' | 'training';

/** Mảng giao diện mà nút "Khám phá hệ thống" trên trang đang đứng muốn mở */
export type TourArea = 'vanban' | 'baigiang' | 'thuvien' | 'giamsat' | 'quantri';

export type GuestTourId = 'header' | 'portal' | 'lectures' | 'library';

export type TourFigureName =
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
  | 'reader-keys'
  | 'approval-flow'
  | 'doc-gate'
  | 'doc-reading'
  | 'doc-pipeline'
  | 'doc-diff'
  | 'gauge'
  | 'room-states';

export interface TourPoint {
  term: string;
  text: string;
}

/** Bấm mở một khung trước khi chỉ vào: chỉ bấm khi `until` chưa hiện, rời bước thì bấm `close` */
export interface TourOpen {
  click: string;
  until: string;
  close?: string;
}

export type TourUi = 'account-menu' | 'nav-portal' | 'nav-lectures' | 'nav-library';

export interface TourStep {
  id: string;
  /** Phần lớn (chỉ hướng dẫn dài mới dùng), ví dụ "Hệ thống & Bảo mật" */
  part?: string;
  /** Tên chương; các bước liền nhau cùng chương gom thành một đoạn trên thanh tiến độ */
  chapter: string;
  title: string;
  body: string;
  points?: TourPoint[];
  note?: string;
  figure?: TourFigureName;
  /**
   * Bộ chọn CSS, thử lần lượt và lấy phần tử đầu tiên đang hiện. Thêm " >> chữ" để lọc theo chữ,
   * nhãn hoặc gợi ý của phần tử. Bỏ trống = thẻ đứng giữa màn hình.
   */
  targets?: string[];
  /** Khoanh chung mọi phần tử tìm được trong `targets` thay vì chỉ phần tử đầu tiên */
  union?: boolean;
  /** Phần giao diện chung cần mở sẵn khi tới bước này */
  ui?: TourUi;
  /** Trang cần đứng khi ở bước này, kể cả ?tab= */
  path?: string;
  /** Mở khung, biểu mẫu hay thẻ phụ trước khi chỉ vào */
  open?: TourOpen[];
  /** Không thấy mục tiêu thì lặng lẽ sang bước kế (dữ liệu hoặc quyền không có) */
  optional?: boolean;
}

export interface Tour {
  id: string;
  name: string;
  summary: string;
  /** Trang của các bước không ghi `path` riêng. Bỏ trống = chạy được ở mọi trang */
  path?: string;
  steps: TourStep[];
}

/** Ai đang xem, để mỗi người chỉ được dẫn qua đúng những gì mình nhìn thấy */
export interface TourViewer {
  name: string;
  rank: string;
  unit: string;
  clearance: number;
  clearanceName: string;
  has: (permission: string) => boolean;
  isAdmin: boolean;
  /** Quản trị viên hoặc Nhân viên IT */
  isManager: boolean;
  hasUnit: boolean;
  pad: boolean;
}
