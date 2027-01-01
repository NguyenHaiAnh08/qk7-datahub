/** Phần hướng dẫn cán bộ đã xem, nhớ theo tài khoản và cổng trên trình duyệt này */
const key = (userId: string, audience: string) => `qk7_tour_done_${audience}_${userId}`;

export const readStaffDone = (userId: string, audience: string): string[] => {
  try {
    const list = JSON.parse(localStorage.getItem(key(userId, audience)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

export const saveStaffDone = (userId: string, audience: string, id: string): string[] => {
  const next = Array.from(new Set([...readStaffDone(userId, audience), id]));
  try { localStorage.setItem(key(userId, audience), JSON.stringify(next)); } catch { /* đầy hoặc bị chặn */ }
  return next;
};
