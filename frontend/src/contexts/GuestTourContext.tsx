import React, { createContext, ReactNode, Suspense, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAIChat } from './AIChatContext';
import { useDeviceMode } from './DeviceModeContext';
import { ROUTE_PATHS } from '../routes/routePaths';
import type { GuestTourId } from '../types/guestTour';
import { clearGuestWelcome, isGuestWelcomePending, readToursDone, saveTourDone } from '../utils/guestWelcome';
import { lazyWithRetry } from '../utils/lazyWithRetry';

// Tài khoản khác không bao giờ tải phần hướng dẫn này
const GuestTourLayer = lazyWithRetry(() => import('../components/common/GuestTourLayer'));

export type GuestDialog = 'welcome' | 'menu' | null;

interface GuestTourContextType {
  /** Chỉ đúng với phiên Đại biểu; nút và mục hướng dẫn ẩn hẳn với tài khoản khác */
  available: boolean;
  activeTour: GuestTourId | null;
  /** Bước hiện tại cần bảng tài khoản trên thanh đầu trang mở sẵn */
  accountMenuOpen: boolean;
  startTour: (id: GuestTourId) => void;
  openMenu: () => void;
}

const GuestTourContext = createContext<GuestTourContextType>({
  available: false,
  activeTour: null,
  accountMenuOpen: false,
  startTour: () => {},
  openMenu: () => {},
});

const TOUR_PATHS: Partial<Record<GuestTourId, string>> = {
  portal: ROUTE_PATHS.PORTAL,
  lectures: ROUTE_PATHS.LECTURES,
  library: ROUTE_PATHS.LIBRARY,
};

export const GuestTourProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { isGuest } = useAuth();
  const { closeChat } = useAIChat();
  const { deviceMode } = useDeviceMode();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const available = isGuest && pathname !== ROUTE_PATHS.LOGIN;

  const [dialog, setDialog] = useState<GuestDialog>(null);
  const [activeTour, setActiveTour] = useState<GuestTourId | null>(null);
  const [justFinished, setJustFinished] = useState<GuestTourId | null>(null);
  const [done, setDone] = useState<GuestTourId[]>(readToursDone);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const closeAll = useCallback(() => {
    setDialog(null);
    setActiveTour(null);
    setAccountMenuOpen(false);
  }, []);

  // Vừa bấm nút Đại biểu ở màn hình đăng nhập: chờ trang hiện xong rồi chào
  useEffect(() => {
    if (!available) {
      closeAll();
      return undefined;
    }
    if (!isGuestWelcomePending()) return undefined;
    const timer = window.setTimeout(() => {
      clearGuestWelcome();
      setDone([]);
      setJustFinished(null);
      setDialog('welcome');
    }, 350);
    return () => window.clearTimeout(timer);
  }, [available, closeAll]);

  // Rời trang giữa chừng (nút Lùi của trình duyệt): dừng hướng dẫn của trang cũ
  useEffect(() => {
    const path = activeTour && TOUR_PATHS[activeTour];
    if (path && pathname !== path) closeAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const startTour = useCallback((id: GuestTourId) => {
    const path = TOUR_PATHS[id];
    closeChat();
    setDialog(null);
    setAccountMenuOpen(false);
    setActiveTour(id);
    if (path && pathname !== path) navigate(path);
  }, [closeChat, navigate, pathname]);

  const openMenu = useCallback(() => {
    closeChat();
    setActiveTour(null);
    setAccountMenuOpen(false);
    setJustFinished(null);
    setDialog('menu');
  }, [closeChat]);

  const finishTour = useCallback((id: GuestTourId) => {
    setDone(saveTourDone(id));
    setActiveTour(null);
    setAccountMenuOpen(false);
    setJustFinished(id);
    setDialog('menu');
  }, []);

  const value = useMemo(
    () => ({ available, activeTour: available ? activeTour : null, accountMenuOpen: available && accountMenuOpen, startTour, openMenu }),
    [available, activeTour, accountMenuOpen, startTour, openMenu]
  );

  return (
    <GuestTourContext.Provider value={value}>
      {children}
      {available && (dialog || activeTour) && (
        <Suspense fallback={null}>
          <GuestTourLayer
            dialog={dialog}
            activeTour={activeTour}
            justFinished={justFinished}
            done={done}
            touch={deviceMode === 'ipad'}
            onStart={startTour}
            onFinish={finishTour}
            onClose={closeAll}
            onAccountMenu={setAccountMenuOpen}
          />
        </Suspense>
      )}
    </GuestTourContext.Provider>
  );
};

export const useGuestTour = () => useContext(GuestTourContext);
