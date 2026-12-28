import React from 'react';
import { Compass } from 'lucide-react';
import { useDeviceMode } from '../../contexts/DeviceModeContext';
import { useGuestTour } from '../../contexts/GuestTourContext';
import type { GuestTourId } from '../../types/guestTour';

/** Nút mở hướng dẫn của trang đang xem. Chỉ tài khoản Đại biểu nhìn thấy. */
export const GuestTourButton: React.FC<{ tour: GuestTourId }> = ({ tour }) => {
  const { available, startTour } = useGuestTour();
  const { deviceMode } = useDeviceMode();
  if (!available) return null;
  return (
    <button
      type="button"
      onClick={() => startTour(tour)}
      className={`${deviceMode === 'ipad' ? 'min-h-[44px] px-3.5' : 'min-h-[36px] px-3'} rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer select-none shrink-0 whitespace-nowrap active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600`}
      title="Xem hướng dẫn từng phần của trang này"
    >
      <Compass className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
      <span>Khám phá hệ thống</span>
    </button>
  );
};

export default GuestTourButton;
