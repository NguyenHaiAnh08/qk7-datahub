import React, { useCallback, useMemo } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { GUEST_TOURS } from '../../constants/guestTours';
import { buildTours } from '../../constants/tours';
import type { GuestTourId, TourAudience, TourStep, TourViewer } from '../../types/tour';
import { atPath } from '../../utils/tourDom';
import { isSystemManager } from '../../utils/portal';
import { CommandWelcome } from './CommandWelcome';
import { GuestWelcome } from './GuestWelcome';
import { SpotlightTour } from './SpotlightTour';
import { StaffWelcome } from './StaffWelcome';
import { toast } from './Toast';

export interface TourLayerProps {
  audience: TourAudience;
  dialog: 'welcome' | 'menu' | null;
  activeTour: string | null;
  startHere: boolean;
  justFinished: string | null;
  done: string[];
  touch: boolean;
  onStart: (id: string) => void;
  onFinish: (id: string) => void;
  onClose: () => void;
  onStep: (step: TourStep, tourPath?: string) => void;
}

/** Phần hiển thị của hướng dẫn: màn chào và thẻ dẫn từng bước, khác nhau theo người xem */
const TourLayer: React.FC<TourLayerProps> = ({
  audience, dialog, activeTour, startHere, justFinished, done, touch, onStart, onFinish, onClose, onStep,
}) => {
  const { user, isAdmin, hasPermission } = useAuth();
  const isGuest = audience === 'guest';

  // Chụp quyền một lần cho mỗi lượt xem: dựng lại giữa chừng sẽ làm bước đang dẫn chạy lại
  const staff = useMemo(() => {
    if (audience === 'guest') return null;
    const viewer: TourViewer = {
      name: user?.full_name?.trim() || '',
      rank: user?.rank_name?.trim() || '',
      unit: user?.unit_name?.trim() || '',
      clearance: user?.clearance_level_id || 1,
      clearanceName: user?.clearance_name || `Mức ${user?.clearance_level_id || 1}`,
      has: hasPermission,
      isAdmin,
      isManager: isAdmin || isSystemManager(user),
      hasUnit: Boolean(user?.unit_id || user?.unit_name) && hasPermission('DOC_VIEW'),
      pad: touch,
    };
    return { viewer, tours: buildTours(audience, viewer) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audience, user?.user_id, touch]);

  const leave = useCallback(() => {
    onClose();
    toast.info(
      `Cần xem lại, ${isGuest ? 'quý đại biểu' : 'đồng chí'} bấm nút "Khám phá hệ thống" trên trang hoặc mục "Hướng dẫn sử dụng" trong bảng tài khoản.`
    );
  }, [onClose, isGuest]);

  if (activeTour) {
    const tour = staff ? staff.tours.find((t) => t.id === activeTour) : GUEST_TOURS[activeTour as GuestTourId];
    if (!tour) return null;
    const here = startHere && staff ? tour.steps.findIndex((s) => atPath(s.path ?? tour.path)) : 0;
    return (
      <SpotlightTour
        key={activeTour}
        tour={tour}
        touch={touch}
        skin={isGuest ? 'guest' : audience === 'training' ? 'command' : 'staff'}
        startIndex={Math.max(0, here)}
        onStepChange={(step) => onStep(step, tour.path)}
        onFinish={() => onFinish(activeTour)}
        onSkip={leave}
      />
    );
  }

  if (!dialog) return null;

  if (!staff) {
    return (
      <GuestWelcome
        key={dialog}
        mode={dialog}
        justFinished={justFinished as GuestTourId | null}
        done={done as GuestTourId[]}
        touch={touch}
        onStart={onStart}
        onClose={dialog === 'welcome' ? leave : onClose}
      />
    );
  }

  const Welcome = audience === 'training' ? CommandWelcome : StaffWelcome;
  return (
    <Welcome
      key={dialog}
      viewer={staff.viewer}
      tours={staff.tours}
      mode={dialog}
      justFinished={justFinished}
      done={done}
      touch={touch}
      onStart={onStart}
      onClose={onClose}
    />
  );
};

export default TourLayer;
