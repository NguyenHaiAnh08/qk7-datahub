import React, { createContext, ReactNode, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAIChat } from './AIChatContext';
import { useDeviceMode } from './DeviceModeContext';
import { ROUTE_PATHS } from '../routes/routePaths';
import type { TourArea, TourAudience, TourStep } from '../types/tour';
import { clearGuestWelcome, isGuestWelcomePending, readToursDone, saveTourDone } from '../utils/guestWelcome';
import { readStaffDone, saveStaffDone } from '../utils/tourProgress';
import { isSystemManager, isTrainingPortal } from '../utils/portal';
import { atPath } from '../utils/tourDom';
import { lazyWithRetry } from '../utils/lazyWithRetry';

// Nội dung hướng dẫn chỉ tải khi có người bấm mở
const TourLayer = lazyWithRetry(() => import('../components/common/TourLayer'));

export type TourDialog = 'welcome' | 'menu' | null;
export type NavPanel = 'portal' | 'lectures' | 'library' | null;

interface TourContextType {
  audience: TourAudience | null;
  /** Đang có người đăng nhập: hiện mục "Hướng dẫn sử dụng" */
  available: boolean;
  activeTour: string | null;
  /** Bước hiện tại cần bảng tài khoản trên thanh đầu trang mở sẵn */
  accountMenuOpen: boolean;
  /** Bước hiện tại cần menu xổ của mục này mở sẵn */
  navPanel: NavPanel;
  /** `here`: bắt đầu từ phần của trang đang đứng */
  startTour: (id: string, here?: boolean) => void;
  openMenu: () => void;
  /** Mã hướng dẫn của một mảng, hoặc null khi tài khoản không có mảng đó */
  tourFor: (area: TourArea) => string | null;
}

const TourContext = createContext<TourContextType>({
  audience: null,
  available: false,
  activeTour: null,
  accountMenuOpen: false,
  navPanel: null,
  startTour: () => {},
  openMenu: () => {},
  tourFor: () => null,
});

const GUEST_AREAS: Partial<Record<TourArea, string>> = { vanban: 'portal', baigiang: 'lectures', thuvien: 'library' };

export const TourProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { user, isGuest, isAdmin, hasPermission } = useAuth();
  const { closeChat } = useAIChat();
  const { deviceMode } = useDeviceMode();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  const signedIn = Boolean(user) && pathname !== ROUTE_PATHS.LOGIN;
  const audience: TourAudience | null = !signedIn ? null : isGuest ? 'guest' : isTrainingPortal() ? 'training' : 'datahub';
  const userId = user?.user_id ?? '';

  const [dialog, setDialog] = useState<TourDialog>(null);
  const [activeTour, setActiveTour] = useState<string | null>(null);
  const [startHere, setStartHere] = useState(false);
  const [justFinished, setJustFinished] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [navPanel, setNavPanel] = useState<NavPanel>(null);
  /** Trang hướng dẫn đang đứng; đổi sang trang khác (bấm Lùi) thì đóng */
  const expectedPath = useRef<string | null>(null);
  /** Trang lúc bắt đầu, đi hết hướng dẫn thì quay về */
  const originPath = useRef<string | null>(null);

  const closeAll = useCallback(() => {
    setDialog(null);
    setActiveTour(null);
    setAccountMenuOpen(false);
    setNavPanel(null);
    expectedPath.current = null;
  }, []);

  const loadDone = useCallback(
    () => (audience === 'guest' ? readToursDone() : audience ? readStaffDone(userId, audience) : []),
    [audience, userId]
  );

  // Đổi người đăng nhập hoặc đăng xuất: bỏ hướng dẫn đang dở
  useEffect(() => {
    closeAll();
    setJustFinished(null);
  }, [audience, userId, closeAll]);

  // Vừa bấm nút Đại biểu ở màn hình đăng nhập: chờ trang hiện xong rồi chào
  useEffect(() => {
    if (audience !== 'guest' || !isGuestWelcomePending()) return undefined;
    const timer = window.setTimeout(() => {
      clearGuestWelcome();
      setDone([]);
      setJustFinished(null);
      setDialog('welcome');
    }, 350);
    return () => window.clearTimeout(timer);
  }, [audience]);

  // Rời trang giữa chừng (nút Lùi của trình duyệt): dừng hướng dẫn
  useEffect(() => {
    if (activeTour && expectedPath.current && pathname !== expectedPath.current) closeAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const goPath = useCallback((path: string) => {
    expectedPath.current = new URL(path, window.location.origin).pathname;
    if (!atPath(path)) navigate(path, { replace: true });
  }, [navigate]);

  const startTour = useCallback((id: string, here = false) => {
    closeChat();
    setDialog(null);
    setAccountMenuOpen(false);
    setNavPanel(null);
    setDone(loadDone());
    originPath.current = pathname + search;
    expectedPath.current = pathname;
    setStartHere(here);
    setActiveTour(id);
  }, [closeChat, loadDone, pathname, search]);

  const openMenu = useCallback(() => {
    closeChat();
    setActiveTour(null);
    setAccountMenuOpen(false);
    setNavPanel(null);
    setJustFinished(null);
    setDone(loadDone());
    // Cán bộ luôn được chào bằng tên; đại biểu vào thẳng bảng chọn phần
    setDialog(audience === 'guest' ? 'menu' : 'welcome');
  }, [audience, closeChat, loadDone]);

  const finishTour = useCallback((id: string) => {
    if (!audience) return;
    setDone(audience === 'guest' ? saveTourDone(id as never) : saveStaffDone(userId, audience, id));
    setActiveTour(null);
    setAccountMenuOpen(false);
    setNavPanel(null);
    expectedPath.current = null;
    if (originPath.current && originPath.current !== window.location.pathname + window.location.search) {
      navigate(originPath.current, { replace: true });
    }
    setJustFinished(id);
    setDialog('menu');
  }, [audience, userId, navigate]);

  const applyStep = useCallback((step: TourStep, tourPath?: string) => {
    setAccountMenuOpen(step.ui === 'account-menu');
    setNavPanel(step.ui?.startsWith('nav-') ? (step.ui.slice(4) as NavPanel) : null);
    const path = step.path ?? tourPath;
    if (path) goPath(path);
    else expectedPath.current = window.location.pathname;
  }, [goPath]);

  const tourFor = useCallback((area: TourArea) => {
    if (!audience) return null;
    if (audience === 'guest') return GUEST_AREAS[area] ?? null;
    const training = audience === 'training';
    const allowed: Record<TourArea, boolean> = {
      vanban: !training,
      baigiang: !training && hasPermission('LECTURE_VIEW'),
      thuvien: !training,
      giamsat: training && hasPermission('COMMAND_VIEW'),
      quantri: training && (isAdmin || isSystemManager(user)),
    };
    return allowed[area] ? area : null;
  }, [audience, hasPermission, isAdmin, user]);

  const value = useMemo(
    () => ({
      audience,
      available: Boolean(audience),
      activeTour: audience ? activeTour : null,
      accountMenuOpen: Boolean(audience) && accountMenuOpen,
      navPanel: audience ? navPanel : null,
      startTour,
      openMenu,
      tourFor,
    }),
    [audience, activeTour, accountMenuOpen, navPanel, startTour, openMenu, tourFor]
  );

  return (
    <TourContext.Provider value={value}>
      {children}
      {audience && (dialog || activeTour) && (
        <Suspense fallback={null}>
          <TourLayer
            audience={audience}
            dialog={dialog}
            activeTour={activeTour}
            startHere={startHere}
            justFinished={justFinished}
            done={done}
            touch={deviceMode === 'ipad'}
            onStart={startTour}
            onFinish={finishTour}
            onClose={closeAll}
            onStep={applyStep}
          />
        </Suspense>
      )}
    </TourContext.Provider>
  );
};

export const useTour = () => useContext(TourContext);
