import React from 'react';
import { Compass } from 'lucide-react';
import { useDeviceMode } from '../../contexts/DeviceModeContext';
import { useTour } from '../../contexts/TourContext';
import type { TourArea } from '../../types/tour';

/** Nút mở hướng dẫn của trang đang xem. Chỉ hiện khi tài khoản có phần hướng dẫn cho mảng này. */
export const TourButton: React.FC<{ area: TourArea; className?: string }> = ({ area, className = '' }) => {
  const { tourFor, startTour } = useTour();
  const { deviceMode } = useDeviceMode();
  const id = tourFor(area);
  if (!id) return null;
  return (
    <button
      type="button"
      onClick={() => startTour(id, true)}
      className={`${deviceMode === 'ipad' ? 'min-h-[44px] px-3.5' : 'min-h-[36px] px-3'} rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer select-none shrink-0 whitespace-nowrap active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${className}`}
      title="Xem hướng dẫn từng phần của trang này"
      data-tour="tour-button"
    >
      <Compass className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
      <span>Khám phá hệ thống</span>
    </button>
  );
};

export default TourButton;
