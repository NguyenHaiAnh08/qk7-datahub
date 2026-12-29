import type { GuestTourId } from '../types/guestTour';

/** Trạng thái hướng dẫn của phiên Đại biểu, chỉ sống trong thẻ trình duyệt hiện tại */
const WELCOME_KEY = 'qk7_guest_welcome';
const DONE_KEY = 'qk7_guest_tours_done';

/** Gọi khi vừa bấm nút Đại biểu: mỗi lượt khách đều được chào lại từ đầu */
export const requestGuestWelcome = () => {
  try {
    sessionStorage.setItem(WELCOME_KEY, '1');
    sessionStorage.removeItem(DONE_KEY);
  } catch { /* trình duyệt chặn lưu trữ thì bỏ qua màn chào */ }
};

export const isGuestWelcomePending = () => {
  try { return sessionStorage.getItem(WELCOME_KEY) === '1'; } catch { return false; }
};

export const clearGuestWelcome = () => {
  try { sessionStorage.removeItem(WELCOME_KEY); } catch { /* bỏ qua */ }
};

export const readToursDone = (): GuestTourId[] => {
  try { return JSON.parse(sessionStorage.getItem(DONE_KEY) || '[]'); } catch { return []; }
};

export const saveTourDone = (id: GuestTourId): GuestTourId[] => {
  const next = Array.from(new Set([...readToursDone(), id]));
  try { sessionStorage.setItem(DONE_KEY, JSON.stringify(next)); } catch { /* bỏ qua */ }
  return next;
};
