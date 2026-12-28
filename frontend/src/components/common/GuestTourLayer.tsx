import React, { useCallback } from 'react';
import { GUEST_TOURS } from '../../constants/guestTours';
import type { GuestTourId, GuestTourStep } from '../../types/guestTour';
import { GuestWelcome } from './GuestWelcome';
import { SpotlightTour } from './SpotlightTour';
import { toast } from './Toast';

export interface GuestTourLayerProps {
  dialog: 'welcome' | 'menu' | null;
  activeTour: GuestTourId | null;
  justFinished: GuestTourId | null;
  done: GuestTourId[];
  touch: boolean;
  onStart: (id: GuestTourId) => void;
  onFinish: (id: GuestTourId) => void;
  onClose: () => void;
  onAccountMenu: (open: boolean) => void;
}

const remindWhereToFind = () =>
  toast.info('Cần xem lại, quý đại biểu bấm nút "Khám phá hệ thống" trên trang hoặc mục "Hướng dẫn sử dụng" trong bảng tài khoản.');

/** Phần hiển thị của hướng dẫn Đại biểu: màn chào, bảng chọn phần và thẻ dẫn từng bước */
const GuestTourLayer: React.FC<GuestTourLayerProps> = ({
  dialog, activeTour, justFinished, done, touch, onStart, onFinish, onClose, onAccountMenu,
}) => {
  const handleStep = useCallback(
    (step: GuestTourStep) => onAccountMenu(step.ui === 'account-menu'),
    [onAccountMenu]
  );

  const leave = useCallback(() => {
    onClose();
    remindWhereToFind();
  }, [onClose]);

  if (activeTour) {
    return (
      <SpotlightTour
        key={activeTour}
        tour={GUEST_TOURS[activeTour]}
        touch={touch}
        onStepChange={handleStep}
        onFinish={() => onFinish(activeTour)}
        onSkip={leave}
      />
    );
  }

  return dialog ? (
    <GuestWelcome
      key={dialog}
      mode={dialog}
      justFinished={justFinished}
      done={done}
      touch={touch}
      onStart={onStart}
      onClose={dialog === 'welcome' ? leave : onClose}
    />
  ) : null;
};

export default GuestTourLayer;
