import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Radio, RefreshCw, AlertTriangle, Clock, Users, Building2, User,
  Square, Monitor, CheckCircle2,
  X, Wrench, Calendar, ShieldCheck,
  LayoutGrid, List, School, ArrowRight, Maximize2
} from 'lucide-react';
import { lectureService } from '../../services/lectureService';
import { toast } from '../common/Toast';
import {
  TeachingSchedule,
  RadarKpis,
  RadarBuilding,
  RadarClassroom,
  RadarSessionSummary,
} from '../../types/lecture';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { TacticalEmptyState } from '../common/TacticalEmptyState';
import { PaginationBar } from '../common/PaginationBar';
import { SegmentedTabs } from '../common/SegmentedTabs';
import { ClusteredColumnChart, EditorialKpiCard, SegmentedStackedBar } from '../common/EditorialKpiPrimitives';
import { usePageTransition } from '../common/PageTransitionStage';
import { FilterReflowChips, useFilterReflow } from '../common/FilterReflowGallery';
import { ClassroomInspectorDrawer } from './ClassroomInspectorDrawer';
import { useAuth } from '../../hooks/useAuth';
import { useDeviceMode } from '../../contexts/DeviceModeContext';

// Nhịp tự làm mới màn hình giám sát. Nút "Làm mới" và bấm chọn phòng vẫn tải ngay.
const MONITOR_REFRESH_MS = 10_000;

interface Props {
  currentUserId?: string;
  canForceEnd?: boolean;
  isAdmin?: boolean;
}

export const LiveMonitorPanel: React.FC<Props> = ({
  currentUserId,
  isAdmin: propIsAdmin,
}) => {
  const { user: authUser, isAdmin: authIsAdmin } = useAuth();
  const { deviceMode } = useDeviceMode();
  const isIPad = deviceMode === 'ipad';
  const isAdministrator = Boolean(propIsAdmin ?? (authIsAdmin || (authUser?.roles || []).includes('ROL-01')));
  // Đồng bộ quyền bảo trì với Backend (Admin / Chỉ huy ROL-02 / Trưởng khoa / Trưởng BM / Trưởng phòng)
  const canManageMaintenance = useMemo(() => {
    if (isAdministrator) return true;
    const roles = authUser?.roles || [];
    if (roles.includes('ROL-02')) return true;
    const pos = (authUser?.position || '').toLowerCase();
    return pos.includes('trưởng khoa') || pos.includes('trưởng bộ môn') || pos.includes('trưởng phòng');
  }, [isAdministrator, authUser]);

  // Responsive state
  const [windowWidth, setWindowWidth] = useState<number>(
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Chỉ ghim cột chi tiết bên cạnh trên PC màn hình rất rộng (>= 1440px, không ở chế độ iPad);
  // các độ phân giải khác hoặc chế độ iPad mở ngăn kéo trượt Lucian #240 (hỗ trợ nửa màn / toàn màn hình).
  const isDesktop = !isIPad && windowWidth >= 1440;

  // View mode: 'radar' (Sơ đồ mặt bằng) | 'list' (Danh sách ca dạy)
  const [viewMode, setViewMode] = useState<'radar' | 'list'>('radar');

  // Radar state
  const [kpis, setKpis] = useState<RadarKpis>({
    total_rooms: 0,
    in_session: 0,
    available: 0,
    upcoming: 0,
    maintenance: 0,
    alert: 0,
  });
  const [buildings, setBuildings] = useState<RadarBuilding[]>([]);
  // null = chưa chọn khu nào: chỉ hiện danh sách khu kèm số phòng trống/bận; bấm vào khu mới hiện sơ đồ phòng
  const [selectedBuilding, setSelectedBuilding] = useState<string | null>(null);
  const [floorRooms, setFloorRooms] = useState<RadarClassroom[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);

  // Inspector detail state
  const [roomDetail, setRoomDetail] = useState<{
    room: RadarClassroom;
    current_session: RadarSessionSummary | null;
    today_schedules: RadarSessionSummary[];
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  // Legacy list sessions
  const [sessions, setSessions] = useState<TeachingSchedule[]>([]);

  // Phân trang cho các phòng học trên Sơ đồ giảng đường (tối đa 30 phòng / trang)
  const [roomPage, setRoomPage] = useState<number>(1);
  const ROOMS_PAGE_SIZE = 30;

  // Phân trang cho Lịch sử dạy học hôm nay của phòng (tối đa 30 ca / trang)
  const [todayPage, setTodayPage] = useState<number>(1);
  const TODAY_PAGE_SIZE = 30;

  // Common UI states
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchingFloor, setFetchingFloor] = useState<boolean>(false);
  const [hasLoadedFloorOnce, setHasLoadedFloorOnce] = useState<boolean>(false);
  const floorReqIdRef = useRef<number>(0);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [endingId, setEndingId] = useState<string | null>(null);

  // Maintenance dialog state
  const [maintDialogTarget, setMaintDialogTarget] = useState<RadarClassroom | null>(null);
  const [maintReason, setMaintReason] = useState<string>('');
  const [savingMaint, setSavingMaint] = useState<boolean>(false);

  // Confirm dialog state for ending session
  const [confirmTarget, setConfirmTarget] = useState<{
    scheduleId: string;
    lectureTitle: string;
    presenterName: string;
    venueName: string;
    isForce: boolean;
  } | null>(null);

  // ─── DATA FETCHING ──────────────────────────────────────────

  // Load Overview (KPIs + Buildings)
  const loadOverview = useCallback(async () => {
    try {
      const res = await lectureService.getRadarOverview();
      if (res?.kpis) setKpis(res.kpis);
      if (res?.buildings) {
        setBuildings(res.buildings);
        // Tự động ưu tiên chọn khu đang có ca dạy để người dùng thấy ngay
        setSelectedBuilding((prev) => {
          if (prev && res.buildings.some((b) => b.building_code === prev)) return prev;
          const activeBuilding = res.buildings.find((b) => (b.in_session_count ?? 0) > 0);
          return activeBuilding ? activeBuilding.building_code : res.buildings[0]?.building_code || null;
        });
      }
      setLastUpdate(new Date());
    } catch (err) {
      console.error('Load radar overview failed:', err);
    }
  }, []);

  // Load Floor Plan
  // Chuỗi các tầng của khu đang chọn (ổn định theo giá trị để không làm đổi identity của loadFloorPlan mỗi lần làm mới)
  const floorsKey = useMemo(
    () => (selectedBuilding ? (buildings.find((b) => b.building_code === selectedBuilding)?.floors || []).join(',') : ''),
    [buildings, selectedBuilding]
  );

  const loadFloorPlan = useCallback(async (silent = false) => {
    const reqId = ++floorReqIdRef.current;
    if (!selectedBuilding) {
      setFloorRooms([]);
      setFetchingFloor(false);
      return;
    }
    if (!silent) setFetchingFloor(true);
    const floors = floorsKey ? floorsKey.split(',').map(Number) : [1];
    try {
      const results = await Promise.all(
        floors.map((fl) =>
          lectureService.getRadarFloorPlan({
            building_code: selectedBuilding,
            floor_number: fl,
            time_shift: 'live',
          })
        )
      );
      if (reqId !== floorReqIdRef.current) return;
      setFloorRooms(results.flatMap((r) => r?.rooms || []));
      setHasLoadedFloorOnce(true);
    } catch (err) {
      console.error('Load floor plan failed:', err);
    } finally {
      if (reqId === floorReqIdRef.current) {
        setFetchingFloor(false);
      }
    }
  }, [selectedBuilding, floorsKey]);

  // Load Legacy Live Schedules
  const loadLegacySessions = useCallback(async () => {
    try {
      const res = await lectureService.getLiveSchedules();
      setSessions(res.items || []);
    } catch (err) {
      console.error('Load live sessions failed:', err);
    }
  }, []);

  // Full Refresh
  const refreshAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([loadOverview(), loadFloorPlan(), loadLegacySessions()]);
    setLoading(false);
  }, [loadOverview, loadFloorPlan, loadLegacySessions]);

  const selectedRoomIdRef = useRef<string | null>(null);
  selectedRoomIdRef.current = selectedRoomId;

  // Tải lần đầu và tự làm mới định kỳ (chế độ silent không làm nháy trạng thái lọc)
  useEffect(() => {
    refreshAll();
    const timer = setInterval(() => {
      loadOverview();
      loadFloorPlan(true);
      loadLegacySessions();
      if (selectedRoomIdRef.current) {
        lectureService.getRadarRoomDetail(selectedRoomIdRef.current).then((res) => {
          setRoomDetail(res);
        }).catch(() => {});
      }
    }, MONITOR_REFRESH_MS);
    return () => clearInterval(timer);
  }, [refreshAll, loadOverview, loadFloorPlan, loadLegacySessions]);

  // Reload floor plan when building or shift changes
  useEffect(() => {
    loadFloorPlan(false);
  }, [loadFloorPlan]);

  // Load Room Detail when a room is selected
  const handleSelectRoom = async (roomId: string) => {
    setSelectedRoomId(roomId);
    if (!isDesktop) {
      setDrawerOpen(true);
    }
    setLoadingDetail(true);
    try {
      const res = await lectureService.getRadarRoomDetail(roomId);
      setRoomDetail(res);
    } catch (err: any) {
      toast.error(err?.message || 'Không thể tải chi tiết phòng học');
    } finally {
      setLoadingDetail(false);
    }
  };

  // Close Inspector (Both Drawer & Docked Column)
  const handleCloseInspector = () => {
    setDrawerOpen(false);
    setSelectedRoomId(null);
    setRoomDetail(null);
  };

  // Handle End Schedule
  const handleConfirmEnd = async () => {
    if (!confirmTarget) return;
    const { scheduleId, isForce } = confirmTarget;
    setEndingId(scheduleId);
    try {
      if (isForce) {
        await lectureService.forceEndSchedule(scheduleId);
      } else {
        await lectureService.endSchedule(scheduleId);
      }
      toast.success('Đã kết thúc ca giảng dạy thành công!');
      refreshAll();
      if (selectedRoomId) {
        handleSelectRoom(selectedRoomId);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Không thể kết thúc ca dạy');
    } finally {
      setEndingId(null);
      setConfirmTarget(null);
    }
  };

  // Handle Toggle Maintenance
  const handleSaveMaintenance = async () => {
    if (!maintDialogTarget) return;
    setSavingMaint(true);
    try {
      const newStatus = !maintDialogTarget.is_maintenance;
      await lectureService.toggleRoomMaintenance(maintDialogTarget.room_id, {
        is_maintenance: newStatus,
        maintenance_reason: newStatus ? maintReason : undefined,
      });
      toast.success(newStatus ? 'Đã bật bảo trì cho phòng học!' : 'Đã gỡ bảo trì, phòng học sẵn sàng hoạt động!');
      setMaintDialogTarget(null);
      setMaintReason('');
      refreshAll();
      if (selectedRoomId === maintDialogTarget.room_id) {
        handleSelectRoom(maintDialogTarget.room_id);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Không thể cập nhật bảo trì');
    } finally {
      setSavingMaint(false);
    }
  };

  // Current active building object
  const currentBuilding = useMemo(() => {
    return selectedBuilding ? buildings.find((b) => b.building_code === selectedBuilding) : undefined;
  }, [buildings, selectedBuilding]);

  // Selected room object from current floor
  const activeRoom = useMemo(() => {
    return floorRooms.find((r) => r.room_id === selectedRoomId) || roomDetail?.room;
  }, [floorRooms, selectedRoomId, roomDetail]);

  // ─── LIVE SYNCHRONIZED SESSION ───
  // Đồng bộ thời gian thực giữa Danh sách ca dạy (sessions) và Chi tiết giảng đường (roomDetail)
  const activeSession = useMemo(() => {
    if (!activeRoom) return undefined;
    const fromLive = sessions.find((s) =>
      (roomDetail?.current_session?.schedule_id && s.schedule_id === roomDetail.current_session.schedule_id) ||
      (s.room_id && s.room_id === activeRoom.room_id) ||
      (s.venue_name && activeRoom.room_name && s.venue_name.trim().toLowerCase() === activeRoom.room_name.trim().toLowerCase())
    );
    if (fromLive) {
      return {
        ...(roomDetail?.current_session || {}),
        ...fromLive,
        slide_index: fromLive.slide_index ?? roomDetail?.current_session?.slide_index,
        slide_total: fromLive.slide_total ?? roomDetail?.current_session?.slide_total,
        scorm_progress: fromLive.scorm_progress ?? roomDetail?.current_session?.scorm_progress,
        current_page: fromLive.current_page ?? roomDetail?.current_session?.current_page,
        content_type: fromLive.content_type ?? roomDetail?.current_session?.content_type,
      };
    }
    return roomDetail?.current_session;
  }, [activeRoom, sessions, roomDetail]);

  // Bộ lọc trạng thái phòng chuẩn Lucian #292 (Tất cả / Đang dạy / Trống / Bảo trì)
  const [roomStatusFilter, setRoomStatusFilter] = useState<'ALL' | 'IN_SESSION' | 'AVAILABLE' | 'MAINTENANCE'>('ALL');

  // Chuyển khu giảng đường đồng bộ trong 1 chu kỳ render (chống render kép và giữ snapshot #292 tới khi phòng khu mới tải xong)
  const handleSelectBuilding = useCallback((nextCode: string | null) => {
    if (nextCode === selectedBuilding) return;
    setRoomPage(1);
    setRoomStatusFilter('ALL');
    if (nextCode) {
      setFetchingFloor(true);
      setSelectedBuilding(nextCode);
    } else {
      floorReqIdRef.current += 1;
      setFetchingFloor(false);
      setFloorRooms([]);
      setSelectedBuilding(null);
    }
  }, [selectedBuilding]);

  const handleRoomStatusFilterChange = useCallback((nextFilter: 'ALL' | 'IN_SESSION' | 'AVAILABLE' | 'MAINTENANCE') => {
    setRoomStatusFilter(nextFilter);
    setRoomPage(1);
  }, []);

  // Reset trang lịch sử hôm nay khi chọn phòng khác
  useEffect(() => {
    setTodayPage(1);
  }, [selectedRoomId]);

  // Bảng tra O(1) trạng thái trực tuyến của từng phòng (tránh quét tuyến tính O(N*S) trên khu 997+ phòng khi bấm đổi chip lọc)
  const liveStatusByRoomId = useMemo(() => {
    const byScheduleId = new Map<string, TeachingSchedule>();
    const byRoomId = new Map<string, TeachingSchedule>();
    const byVenueName = new Map<string, TeachingSchedule>();
    sessions.forEach((s) => {
      if (s.schedule_id) byScheduleId.set(s.schedule_id, s);
      if (s.room_id) byRoomId.set(s.room_id, s);
      if (s.venue_name) byVenueName.set(s.venue_name.trim().toLowerCase(), s);
    });

    const map = new Map<
      string,
      {
        session: TeachingSchedule | RadarSessionSummary | null | undefined;
        status: RadarClassroom['computed_status'];
      }
    >();
    floorRooms.forEach((room) => {
      const liveSession =
        (room.current_session?.schedule_id ? byScheduleId.get(room.current_session.schedule_id) : undefined) ||
        byRoomId.get(room.room_id) ||
        (room.room_name ? byVenueName.get(room.room_name.trim().toLowerCase()) : undefined) ||
        room.current_session;
      map.set(room.room_id, {
        session: liveSession,
        status: liveSession ? 'IN_SESSION' : room.computed_status,
      });
    });
    return map;
  }, [floorRooms, sessions]);

  const roomStatusCounts = useMemo(() => {
    let busy = 0;
    let available = 0;
    let maintenance = 0;
    floorRooms.forEach((r) => {
      const st = liveStatusByRoomId.get(r.room_id)?.status ?? r.computed_status;
      if (st === 'IN_SESSION' || st === 'ALERT') busy += 1;
      else if (st === 'MAINTENANCE') maintenance += 1;
      else available += 1;
    });
    return { total: floorRooms.length, busy, available, maintenance };
  }, [floorRooms, liveStatusByRoomId]);

  const filteredFloorRooms = useMemo(() => {
    if (!currentBuilding) return [];
    if (roomStatusFilter === 'ALL') return floorRooms;
    return floorRooms.filter((r) => {
      const st = liveStatusByRoomId.get(r.room_id)?.status ?? r.computed_status;
      if (roomStatusFilter === 'IN_SESSION') return st === 'IN_SESSION' || st === 'ALERT';
      if (roomStatusFilter === 'MAINTENANCE') return st === 'MAINTENANCE';
      return st !== 'IN_SESSION' && st !== 'ALERT' && st !== 'MAINTENANCE';
    });
  }, [currentBuilding, floorRooms, roomStatusFilter, liveStatusByRoomId]);

  // Tính toán phân trang phòng học Sơ đồ giảng đường (tối đa 30 phòng / trang)
  const totalRoomPages = Math.max(1, Math.ceil(filteredFloorRooms.length / ROOMS_PAGE_SIZE));
  const currentRoomPage = Math.min(roomPage, totalRoomPages);
  const roomsGridRef = usePageTransition<HTMLDivElement>(currentRoomPage, { cols: 3, mode: 'grid' });
  const pagedRooms = useMemo(() => {
    const start = (currentRoomPage - 1) * ROOMS_PAGE_SIZE;
    return filteredFloorRooms.slice(start, start + ROOMS_PAGE_SIZE);
  }, [filteredFloorRooms, currentRoomPage]);

  const pagedRoomIdsKey = useMemo(() => pagedRooms.map((r) => r.room_id).join(','), [pagedRooms]);
  useFilterReflow<HTMLDivElement>(pagedRoomIdsKey, `${selectedBuilding || ''}|${roomStatusFilter}`, {
    externalRef: roomsGridRef,
    fetching: fetchingFloor,
    enabled: hasLoadedFloorOnce,
    page: currentRoomPage,
  });

  // Tính toán phân trang lịch sử dạy học hôm nay của phòng (tối đa 30 ca / trang)
  const todaySchedulesList = useMemo(() => roomDetail?.today_schedules || [], [roomDetail]);
  const totalTodayPages = Math.max(1, Math.ceil(todaySchedulesList.length / TODAY_PAGE_SIZE));
  const currentTodayPage = Math.min(todayPage, totalTodayPages);
  const pagedTodaySchedules = useMemo(() => {
    const start = (currentTodayPage - 1) * TODAY_PAGE_SIZE;
    return todaySchedulesList.slice(start, start + TODAY_PAGE_SIZE);
  }, [todaySchedulesList, currentTodayPage]);

  // ─── HELPER: TIẾN ĐỘ BÀI GIẢNG ĐẲNG CẤP (DÙNG CHUNG TOÀN HỆ THỐNG) ───
  const renderLectureProgressBox = (session: {
    slide_index?: number;
    slide_total?: number;
    scorm_progress?: number;
    current_page?: number;
    start_time?: string;
    duration_minutes?: number;
    is_hanging?: boolean;
    content_type?: string;
  }) => {
    const slidePercent = session.slide_total && session.slide_total > 0
      ? Math.round(((session.slide_index || 0) / session.slide_total) * 100)
      : 0;
    const rawPercent = session.scorm_progress !== undefined && session.scorm_progress !== null
      ? Math.round(session.scorm_progress * 100)
      : slidePercent;
    const percent = Math.min(100, Math.max(0, rawPercent));
    const isDone = percent >= 100;
    const isRunning = percent > 0 && percent < 100;
    const elapsedMinutes = session.start_time
      ? Math.max(0, Math.floor((Date.now() - new Date(session.start_time).getTime()) / 60000))
      : (session.duration_minutes || 0);

    return (
      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 space-y-2.5 shadow-2xs">
        {/* Tiêu đề tiến độ + Vị trí / Đoạn bài giảng đang dạy */}
        <div className="flex items-center justify-between text-xs font-semibold gap-2">
          <span className="text-slate-950 dark:text-white flex items-center gap-1.5 font-black">
            <Monitor className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Tiến độ bài giảng
          </span>

          {/* Đoạn bài giảng / Slide đang dạy */}
          <div className="flex items-center gap-1.5 shrink-0">
            {session.slide_total ? (
              <span className="font-mono text-emerald-800 dark:text-emerald-300 text-[11px] font-black tabular-nums bg-emerald-100 dark:bg-emerald-950/80 px-2 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-700/60 shadow-2xs">
                Đang dạy: {session.content_type === 'PDF' ? 'Trang' : 'Slide'} {session.slide_index || Math.max(1, Math.ceil((percent / 100) * session.slide_total))}/{session.slide_total}
              </span>
            ) : isDone ? (
              <span className="text-[10px] font-black text-emerald-800 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-700">
                Trọn bài
              </span>
            ) : (
              <span className="text-[10px] text-slate-700 dark:text-slate-300 font-mono font-bold">
                {session.current_page ? `Trang ${session.current_page}` : 'Khởi động ca'}
              </span>
            )}
          </div>
        </div>

        {/* Thanh Track Tiến độ sống động */}
        <progress
          max={100}
          value={Math.max(percent, isRunning ? 2 : 0)}
          aria-label="Tiến độ bài giảng"
          className={`w-full h-3 rounded-full overflow-hidden border border-slate-300 dark:border-slate-700 shadow-inner [&::-webkit-progress-bar]:bg-slate-200 dark:[&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:transition-all [&::-webkit-progress-value]:duration-700 ${
            isDone
              ? '[&::-webkit-progress-value]:bg-emerald-500 [&::-moz-progress-bar]:bg-emerald-500 accent-emerald-500'
              : isRunning
              ? '[&::-webkit-progress-value]:bg-emerald-600 dark:[&::-webkit-progress-value]:bg-emerald-500 [&::-moz-progress-bar]:bg-emerald-600 accent-emerald-600'
              : '[&::-webkit-progress-value]:bg-slate-400 dark:[&::-webkit-progress-value]:bg-slate-600 [&::-moz-progress-bar]:bg-slate-400 accent-slate-500'
          }`}
        />

        {/* Dòng trạng thái: Đã dạy X phút ĐƯỢC ĐƯA LÊN TRÊN DÒNG 100% Hoàn thành để tránh đè chữ */}
        <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
          {/* 1. DÒNG TRÊN: Thời gian ca dạy / Cảnh báo quá giờ */}
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="text-slate-500 dark:text-slate-400 font-medium">Thời gian diễn ra:</span>
            {session.is_hanging ? (
              <span className="text-rose-600 dark:text-rose-400 animate-pulse font-black flex items-center gap-1 text-[10px] whitespace-nowrap">
                ⚠️ CẢNH BÁO QUÁ GIỜ ({elapsedMinutes} phút)
              </span>
            ) : (
              <span className="text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap">
                Đã dạy {elapsedMinutes} phút
              </span>
            )}
          </div>

          {/* 2. DÒNG DƯỚI: Tiến độ ca dạy: 100% Hoàn thành */}
          <div className="flex items-center justify-between gap-2">
            {isDone ? (
              <div className="flex items-center gap-1.5 font-black text-emerald-700 dark:text-emerald-400 whitespace-nowrap min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 stroke-[2.5] shrink-0" />
                <span className="whitespace-nowrap">Tiến độ ca dạy: <strong className="font-black font-mono text-emerald-700 dark:text-emerald-400 text-xs sm:text-sm whitespace-nowrap">100% Hoàn thành</strong></span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 font-bold whitespace-nowrap min-w-0">
                <span className="text-slate-900 dark:text-slate-200 font-bold whitespace-nowrap">Tiến độ ca dạy:</span>
                <strong className="font-black font-mono text-emerald-600 dark:text-emerald-400 text-xs sm:text-sm whitespace-nowrap">
                  {percent}%
                </strong>
                {isRunning && (
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping inline-block shrink-0" />
                )}
              </div>
            )}
          </div>

          {/* Khi 100% hoàn thành: Huy hiệu "✓ Sẵn sàng kết thúc ca" xuống dòng riêng biệt, vừa vặn khung thẻ */}
          {isDone && (
            <div className="pt-0.5 flex items-center justify-start">
              <span className="text-emerald-800 dark:text-emerald-300 font-black text-xs bg-emerald-100 dark:bg-emerald-950/80 px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 inline-flex items-center gap-1.5 shadow-2xs whitespace-nowrap">
                <span>✓ Sẵn sàng kết thúc ca</span>
              </span>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* ═════════════════════════════════════════════════════════════ */}
      {/* 1. TOP OPERATIONAL KPI BAR (4 KPI METRICS CHUẨN EDITORIAL QK7) */}
      {/* ═════════════════════════════════════════════════════════════ */}
      <div className="space-y-3">
        <div data-tour="live-kpi" className={`grid grid-cols-1 sm:grid-cols-2 ${isIPad ? '' : 'lg:grid-cols-4'} gap-3.5`}>
          {/* KPI 1: Tổng phòng học */}
          <EditorialKpiCard
            tone="sky"
            label="Tổng phòng học"
            icon={<School className="w-[18px] h-[18px]" />}
            badge={
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-sky-50 text-sky-800 ring-1 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300">
                {buildings.length} khu giảng đường
              </span>
            }
            gauge={{
              label: 'Tỷ lệ sẵn sàng phục vụ',
              rightLabel: `${kpis.total_rooms > 0 ? Math.round((kpis.available / kpis.total_rooms) * 100) : 0}%`,
              percent: kpis.total_rooms > 0 ? Math.round((kpis.available / kpis.total_rooms) * 100) : 0,
              tone: 'emerald',
            }}
            footerLeft="Toàn bộ phòng học trong hệ thống"
          >
            <span>{kpis.total_rooms.toLocaleString('vi-VN')}</span>
            <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">phòng</span>
          </EditorialKpiCard>

          {/* KPI 2: Đang giảng dạy */}
          <EditorialKpiCard
            tone={kpis.in_session > 0 ? 'rose' : 'slate'}
            label="Đang giảng dạy"
            icon={<Radio className={`w-[18px] h-[18px] ${kpis.in_session > 0 ? 'motion-safe:animate-pulse' : ''}`} />}
            badge={
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ring-1 ${
                  kpis.in_session > 0
                    ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300'
                    : 'bg-slate-100 text-slate-600 ring-slate-300/60 dark:bg-white/[0.06] dark:text-slate-300'
                }`}
              >
                {kpis.in_session > 0 ? 'Đang trực tuyến' : 'Chưa có ca mở'}
              </span>
            }
            gauge={{
              label: 'Tỷ lệ khai thác mặt bằng',
              rightLabel: `${kpis.total_rooms > 0 ? Math.round((kpis.in_session / kpis.total_rooms) * 100) : 0}%`,
              percent: kpis.total_rooms > 0 ? Math.round((kpis.in_session / kpis.total_rooms) * 100) : 0,
              tone: kpis.in_session > 0 ? 'rose' : 'slate',
            }}
            footerLeft="Đồng bộ tự động mỗi 10 giây"
          >
            <span className={kpis.in_session > 0 ? 'text-rose-700 dark:text-rose-400' : ''}>
              {kpis.in_session}
            </span>
            <span className={`text-xs font-semibold ${kpis.in_session > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
              ca học
            </span>
          </EditorialKpiCard>

          {/* KPI 3: Phòng trống */}
          <EditorialKpiCard
            tone="emerald"
            label="Phòng trống sẵn sàng"
            icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
            badge={
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300">
                Sẵn sàng mở ca
              </span>
            }
            gauge={{
              label: 'Phòng trống / Tổng phòng',
              rightLabel: `${kpis.available}/${kpis.total_rooms}`,
              percent: kpis.total_rooms > 0 ? Math.round((kpis.available / kpis.total_rooms) * 100) : 0,
            }}
            footerLeft="Có thể điều phối lịch giảng ngay"
          >
            <span>{kpis.available.toLocaleString('vi-VN')}</span>
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">phòng</span>
          </EditorialKpiCard>

          {/* KPI 4: Bảo trì / Cảnh báo */}
          <EditorialKpiCard
            tone={kpis.alert > 0 ? 'rose' : kpis.maintenance > 0 ? 'amber' : 'slate'}
            label="Bảo trì / Cảnh báo"
            icon={kpis.alert > 0 ? <AlertTriangle className="w-[18px] h-[18px]" /> : <Wrench className="w-[18px] h-[18px]" />}
            badge={
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ring-1 ${
                  kpis.alert > 0
                    ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300'
                    : 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300'
                }`}
              >
                {kpis.alert > 0 ? `${kpis.alert} cảnh báo quá giờ` : 'Bình thường'}
              </span>
            }
            gauge={{
              label: 'Tỷ lệ phòng đang bảo trì',
              rightLabel: `${kpis.maintenance}/${kpis.total_rooms}`,
              percent: kpis.total_rooms > 0 ? Math.round((kpis.maintenance / kpis.total_rooms) * 100) : 0,
              tone: kpis.alert > 0 ? 'rose' : 'amber',
            }}
            footerLeft={kpis.alert > 0 ? 'Cần kiểm tra ca dạy vượt thời lượng' : 'Không ghi nhận sự cố giảng đường'}
          >
            <span className={kpis.alert > 0 ? 'text-rose-700 dark:text-rose-400' : ''}>
              {kpis.maintenance}
            </span>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {kpis.alert > 0 ? `(+${kpis.alert} cảnh báo)` : 'bảo trì'}
            </span>
          </EditorialKpiCard>
        </div>

        {/* Thanh phân bổ trạng thái mặt bằng giảng đường theo thời gian thực */}
        <SegmentedStackedBar
          title="Trạng thái mặt bằng giảng đường:"
          unitLabel="phòng"
          segments={[
            {
              id: 'busy',
              label: 'Đang giảng dạy',
              count: kpis.in_session,
              barClass: 'bg-rose-600 dark:bg-rose-500',
              dotClass: 'bg-rose-600 dark:bg-rose-400',
              textClass: 'text-rose-700 dark:text-rose-400',
            },
            {
              id: 'avail',
              label: 'Phòng trống sẵn sàng',
              count: kpis.available,
              barClass: 'bg-emerald-600 dark:bg-emerald-500',
              dotClass: 'bg-emerald-600 dark:bg-emerald-400',
              textClass: 'text-emerald-700 dark:text-emerald-400',
            },
            {
              id: 'maint',
              label: 'Đang bảo trì',
              count: kpis.maintenance,
              barClass: 'bg-amber-500 dark:bg-amber-400',
              dotClass: 'bg-amber-500 dark:bg-amber-400',
              textClass: 'text-amber-700 dark:text-amber-400',
            },
          ]}
        />

        {/* Biểu đồ cột nhóm đối chiếu quy mô & phòng trống theo từng Khu giảng đường */}
        {buildings.length > 0 && (
          <div data-tour="live-compare" className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-1 ring-sky-600/20 dark:ring-sky-400/25 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    Đối chiếu sức chứa & phòng sẵn sàng theo khu giảng đường
                  </h3>
                  <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                    Bấm vào cột khu giảng đường bất kỳ để mở nhanh sơ đồ phòng chi tiết bên dưới
                  </p>
                </div>
              </div>
              {selectedBuilding && (
                <button
                  type="button"
                  onClick={() => handleSelectBuilding(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 hover:bg-emerald-100 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
                >
                  Đang xem khu {selectedBuilding} <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <ClusteredColumnChart
              groups={buildings.map((b) => ({
                id: b.building_code,
                label: b.building_name || b.building_code,
                valueA: b.total_rooms,
                valueB: Math.max(0, b.total_rooms - b.in_session_count - b.maintenance_count),
              }))}
              seriesA={{
                label: 'Tổng số phòng',
                barClass: 'bg-sky-500/85 dark:bg-sky-400/80',
                dotClass: 'bg-sky-500 dark:bg-sky-400',
              }}
              seriesB={{
                label: 'Phòng trống sẵn sàng',
                barClass: 'bg-emerald-600 dark:bg-emerald-500',
                dotClass: 'bg-emerald-600 dark:bg-emerald-400',
              }}
              selectedId={selectedBuilding}
              onSelect={(code) => handleSelectBuilding(selectedBuilding === code ? null : code)}
            />
          </div>
        )}
      </div>

      {/* ═════════════════════════════════════════════════════════════ */}
      {/* 2. OPERATIONS CONTROL BAR (LIVE STATUS + VIEW SWITCH)         */}
      {/* ═════════════════════════════════════════════════════════════ */}
      <div data-tour="live-toolbar" className="bg-white dark:bg-[#111827] p-3 sm:p-4 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-wrap items-center justify-between gap-3">
        {/* Left: Real-time Live Status Badge */}
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
          </span>
          <span className="font-extrabold text-xs sm:text-sm text-slate-900 dark:text-white uppercase tracking-wider">
            Giám Sát Giảng Đường Trực Tiếp (Live)
          </span>
          {lastUpdate && (
            <span className="hidden sm:inline-block text-[11px] text-slate-400 dark:text-slate-500 font-mono">
              • Cập nhật {lastUpdate.toLocaleTimeString('vi-VN')}
            </span>
          )}
        </div>

        {/* Right: View Mode Toggle & Refresh Button */}
        <div className="flex flex-wrap items-center gap-2 ml-auto">

          {/* View mode toggle */}
          <SegmentedTabs
            ariaLabel="Chuyển chế độ hiển thị giảng đường"
            value={viewMode}
            onChange={setViewMode}
            items={[
              {
                value: 'radar',
                label: 'Sơ đồ giảng đường',
                icon: <LayoutGrid className="w-3.5 h-3.5" />,
                activeTone: 'emerald-text',
              },
              {
                value: 'list',
                label: 'Danh sách',
                count: sessions.length,
                icon: <List className="w-3.5 h-3.5" />,
                activeTone: 'emerald-text',
              },
            ]}
          />

          {/* Refresh button */}
          <button
            type="button"
            onClick={refreshAll}
            disabled={loading}
            className="p-2 sm:px-3 sm:py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 transition active:scale-95 cursor-pointer disabled:opacity-50"
            title={lastUpdate ? `Cập nhật lần cuối: ${lastUpdate.toLocaleTimeString('vi-VN')}` : 'Làm mới'}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Làm mới</span>
          </button>
        </div>
      </div>

      {/* ═════════════════════════════════════════════════════════════ */}
      {/* 3. RADAR MAP VIEW (MASTER - DETAIL - INSPECTOR PATTERN)     */}
      {/* ═════════════════════════════════════════════════════════════ */}
      {viewMode === 'radar' && (
        <div>
          {/* Main 3-Column or 2-Column Responsive Container */}
          <div className="flex items-start gap-4">
            {/* ── COLUMN 2: DETAIL (SƠ ĐỒ PHÒNG HỌC KIỂU RẠP CHIẾU PHIM) ── */}
            <div className="flex-1 min-w-0 space-y-4">
              <div data-tour="live-map" className="qk7-cq bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 sm:p-5 shadow-xs">
                {/* Header Sơ Đồ */}
                <div data-tour="live-map-head" className="flex flex-wrap items-center justify-between pb-4 border-b border-slate-200 dark:border-white/[0.08] gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center font-bold">
                      <LayoutGrid className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-black text-sm sm:text-base text-slate-950 dark:text-white flex items-center gap-2">
                        <span>Sơ Đồ Giảng Đường{currentBuilding ? `: ${currentBuilding.building_name}` : ''}</span>
                      </h3>
                      <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5 font-bold">
                        Chọn khu giảng đường để xem các phòng — bấm vào phòng để kiểm tra sĩ số và tiến độ
                      </p>
                    </div>
                  </div>
                </div>

                {/* CHỌN KHU GIẢNG ĐƯỜNG — mỗi khu hiện tổng phòng / trống / đang dạy */}
                <div className="mt-4 p-1 qk7-monitor-buildings" role="group" aria-label="Chọn khu giảng đường">
                  {buildings.map((b) => {
                    const busy = b.in_session_count;
                    const free = Math.max(0, b.total_rooms - busy - b.maintenance_count);
                    const active = selectedBuilding === b.building_code;
                    const hasActiveSession = busy > 0;
                    return (
                      <button
                        key={b.building_code}
                        type="button"
                        onClick={() => handleSelectBuilding(active ? null : b.building_code)}
                        aria-pressed={active}
                        className={`min-h-[60px] text-left rounded-xl border-2 p-3 transition cursor-pointer flex flex-col justify-between relative ${
                          active && hasActiveSession
                            ? 'border-rose-500 bg-rose-50/80 dark:bg-rose-950/30 shadow-[0_0_0_2px_rgba(244,63,94,0.24),0_1px_2px_0_rgba(15,23,42,0.06)]'
                            : active
                            ? 'border-emerald-600 dark:border-emerald-400 bg-emerald-50/90 dark:bg-emerald-500/15 shadow-[0_0_0_2px_rgba(16,185,129,0.26),0_1px_2px_0_rgba(15,23,42,0.06)]'
                            : hasActiveSession
                            ? 'border-rose-400/80 hover:border-rose-500 bg-rose-50/35 hover:bg-rose-50/70 dark:bg-rose-950/20 dark:hover:bg-rose-950/40 shadow-xs'
                            : 'border-slate-200 dark:border-white/10 bg-slate-50 hover:bg-white dark:bg-slate-900/50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 w-full">
                          <span className="flex items-start gap-2 text-sm font-black text-slate-950 dark:text-white min-w-0">
                            <Building2 className={`w-4 h-4 shrink-0 mt-0.5 ${hasActiveSession ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`} />
                            <span className="leading-snug line-clamp-2 break-words">{b.building_name}</span>
                          </span>
                          {hasActiveSession && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-600 text-white shadow-xs flex items-center gap-1.5 animate-pulse shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                              {busy} CA DẠY
                            </span>
                          )}
                        </div>
                        <span className="mt-2.5 flex items-center flex-wrap gap-x-3 gap-y-1 text-xs font-mono tabular-nums border-t border-slate-200 dark:border-white/[0.08] pt-2 w-full">
                          <span className="text-slate-900 dark:text-slate-200 font-bold whitespace-nowrap">{b.total_rooms} phòng</span>
                          <span className="flex items-center gap-1 text-slate-700 dark:text-slate-300 font-medium whitespace-nowrap">
                            <span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-500 shrink-0" /> {free} trống
                          </span>
                          <span className={`flex items-center gap-1 font-black whitespace-nowrap ${hasActiveSession ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
                            <span className={`w-2 h-2 rounded-full shrink-0 ${hasActiveSession ? 'bg-rose-500 animate-pulse' : 'bg-slate-300 dark:bg-slate-600'}`} />
                            {busy} đang dạy
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Bộ lọc trạng thái phòng chuẩn Lucian #292 + số đếm cuộn (luôn cố định khi đã chọn khu để không giật chiều cao khi khu có 0 phòng) */}
                {currentBuilding && (
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
                    <FilterReflowChips<'ALL' | 'IN_SESSION' | 'AVAILABLE' | 'MAINTENANCE'>
                      ariaLabel="Lọc giảng đường theo trạng thái"
                      value={roomStatusFilter}
                      onChange={handleRoomStatusFilterChange}
                      showingCount={filteredFloorRooms.length}
                      countPrefix="Hiển thị"
                      countSuffix="phòng"
                      touch={isIPad}
                      items={[
                        { value: 'ALL', label: 'Tất cả', count: roomStatusCounts.total },
                        { value: 'IN_SESSION', label: 'Đang dạy', count: roomStatusCounts.busy, dotClass: 'bg-rose-500', tone: 'rose' },
                        { value: 'AVAILABLE', label: 'Trống', count: roomStatusCounts.available, dotClass: 'bg-emerald-500', tone: 'emerald' },
                        { value: 'MAINTENANCE', label: 'Bảo trì', count: roomStatusCounts.maintenance, dotClass: 'bg-amber-500', tone: 'amber' },
                      ]}
                    />
                  </div>
                )}

                {/* GRID CÁC PHÒNG HỌC (luôn giữ roomsGridRef được mount để chuyển cảnh 0 <-> N phòng mượt 60fps không bị khựng) */}
                <div
                  ref={roomsGridRef}
                  data-tour="live-rooms"
                  className={`u043 qk7-monitor-rooms ${pagedRooms.length > 0 ? 'p-1.5 mt-3' : 'p-0 mt-0'}`}
                >
                  {pagedRooms.map((room) => {
                    const isSelected = selectedRoomId === room.room_id;
                    const liveEntry = liveStatusByRoomId.get(room.room_id);
                    const session = liveEntry?.session;
                    const status = liveEntry?.status ?? room.computed_status;
                    const upcoming = room.upcoming_session;

                    const cardSurfaceCls =
                      status === 'IN_SESSION'
                        ? 'bg-rose-50/75 dark:bg-rose-950/30 shadow-md shadow-rose-500/10'
                        : status === 'ALERT'
                        ? 'bg-rose-50/70 dark:bg-rose-950/30 shadow-rose-500/5'
                        : status === 'UPCOMING'
                        ? 'bg-amber-50/60 dark:bg-amber-950/20'
                        : status === 'MAINTENANCE'
                        ? 'bg-slate-100/80 dark:bg-slate-900/60 opacity-85'
                        : 'bg-white hover:bg-slate-50 dark:bg-slate-800/50 dark:hover:bg-slate-800 shadow-2xs hover:shadow-xs';

                    const cardBorderCls = isSelected
                      ? status === 'IN_SESSION' || status === 'ALERT'
                        ? 'border-rose-600 dark:border-rose-400 shadow-[0_0_0_2px_rgba(225,29,72,0.28),0_10px_22px_-8px_rgba(225,29,72,0.28)] z-10'
                        : 'border-emerald-600 dark:border-emerald-400 shadow-[0_0_0_2px_rgba(16,185,129,0.32),0_10px_22px_-8px_rgba(16,185,129,0.24)] z-10'
                      : status === 'IN_SESSION'
                      ? 'border-rose-500 dark:border-rose-500 hover:shadow-md hover:-translate-y-0.5'
                      : status === 'ALERT'
                      ? 'border-rose-500/60 hover:shadow-md hover:-translate-y-0.5'
                      : status === 'UPCOMING'
                      ? 'border-amber-400/60 hover:shadow-md hover:-translate-y-0.5'
                      : status === 'MAINTENANCE'
                      ? 'border-slate-300 dark:border-slate-700 hover:shadow-md'
                      : 'border-slate-200 dark:border-white/[0.08] hover:shadow-md hover:-translate-y-0.5';

                    return (
                      <div
                        key={room.room_id}
                        data-u292-id={room.room_id}
                        onClick={() => handleSelectRoom(room.room_id)}
                        className={`rounded-2xl border-2 p-4 sm:p-4.5 transition-[border-color,box-shadow,background-color,transform] duration-200 flex flex-col justify-between cursor-pointer relative group ${cardSurfaceCls} ${cardBorderCls}`}
                      >
                          <div>
                            {/* Dòng 1: Mã Phòng & Tầng (bên trái) + Huy hiệu Trạng thái (bên phải) */}
                            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-white/[0.08]">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`px-2.5 py-1 rounded-lg font-mono font-black text-xs shrink-0 shadow-2xs ${
                                  status === 'IN_SESSION'
                                    ? 'bg-rose-600 text-white shadow-xs'
                                    : status === 'ALERT'
                                    ? 'bg-rose-600 text-white animate-pulse'
                                    : status === 'MAINTENANCE'
                                    ? 'bg-slate-400 dark:bg-slate-700 text-slate-950 dark:text-slate-100'
                                    : status === 'UPCOMING'
                                    ? 'bg-amber-500 text-white shadow-xs'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-950 dark:text-white border border-slate-300 dark:border-slate-700'
                                }`}>
                                  {room.room_id.replace(/^RM-|^H\d+-/i, '') || room.room_id}
                                </span>
                                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                                  Tầng {room.floor_number || 1}
                                </span>
                              </div>

                              {/* Status Badge */}
                              <div className="shrink-0">
                                {status === 'IN_SESSION' ? (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-600 text-white border border-rose-700 flex items-center gap-1.5 whitespace-nowrap shadow-sm animate-pulse tracking-wide">
                                    <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                                    ĐANG DẠY
                                  </span>
                                ) : status === 'ALERT' ? (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-600 text-white border border-rose-700 flex items-center gap-1 whitespace-nowrap animate-pulse">
                                    <AlertTriangle className="w-3 h-3 text-white" />
                                    TREO CA
                                  </span>
                                ) : status === 'UPCOMING' ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-white border border-amber-600 whitespace-nowrap">
                                    SẮP HỌC
                                  </span>
                                ) : status === 'MAINTENANCE' ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-300 text-slate-800 dark:bg-slate-800 dark:text-slate-300 border border-slate-400 dark:border-slate-700 flex items-center gap-1 whitespace-nowrap">
                                    <Wrench className="w-3 h-3" />
                                    BẢO TRÌ
                                  </span>
                                ) : (
                                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-300 dark:border-slate-700 whitespace-nowrap">
                                    TRỐNG
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Dòng 2: Tên Giảng Đường (Toàn bộ bề ngang thẻ — không bao giờ bị cắt xén) */}
                            <div className="mt-2.5">
                              <h4 className="font-black text-base text-slate-950 dark:text-white leading-snug line-clamp-2" title={room.room_name}>
                                {room.room_name}
                              </h4>
                              <div className="text-xs text-slate-700 dark:text-slate-300 flex items-center gap-1.5 mt-1 font-bold">
                                <Users className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 shrink-0" />
                                <span>Sức chứa: <strong className="font-mono text-slate-950 dark:text-white font-black">{room.capacity ? `${room.capacity} học viên` : 'Chưa thiết lập'}</strong></span>
                              </div>
                            </div>

                            {/* Session Information Snippet */}
                            {session && (
                              <div className="mt-3 p-3.5 rounded-xl bg-white dark:bg-slate-900 border-2 border-rose-500/80 dark:border-rose-500/80 space-y-2.5 text-xs shadow-sm shadow-rose-500/5">
                                <div className="font-black text-slate-950 dark:text-white line-clamp-1 flex items-center gap-1.5">
                                  {session.is_restricted ? (
                                    <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0" />
                                  ) : (
                                    <Monitor className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 animate-pulse" />
                                  )}
                                  <span className="truncate">{session.lecture_title}</span>
                                </div>
                                <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300 gap-2">
                                  <span className="truncate">
                                    GV: <strong className="text-slate-950 dark:text-white font-black">{session.presenter_rank ? `${session.presenter_rank} ` : ''}{session.presenter_name}</strong>
                                  </span>
                                  <span className="font-mono text-rose-700 dark:text-rose-300 font-black shrink-0 bg-rose-100/90 dark:bg-rose-950/80 px-2 py-0.5 rounded-md border border-rose-300 dark:border-rose-700/60 shadow-2xs">
                                    {session.student_count || 0} HV
                                  </span>
                                </div>

                                {/* Slide / Progress Bar */}
                                {renderLectureProgressBox(session)}
                              </div>
                            )}

                            {/* Upcoming Info */}
                            {!session && upcoming && (
                              <div className="mt-3 p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/40 text-xs space-y-1">
                                <div className="font-black text-amber-950 dark:text-amber-200 truncate">
                                  Ca tiếp theo: {upcoming.lecture_title}
                                </div>
                                <div className="text-[11px] text-amber-900 dark:text-amber-300 font-bold truncate">
                                  GV: {upcoming.presenter_name} • {upcoming.class_name}
                                </div>
                              </div>
                            )}

                            {/* Maintenance Reason */}
                            {status === 'MAINTENANCE' && (
                              <div className="mt-3 p-2.5 rounded-xl bg-slate-200/80 dark:bg-slate-800/80 text-xs text-slate-800 dark:text-slate-200 font-bold">
                                <span>{room.maintenance_reason || 'Bảo trì kỹ thuật định kỳ'}</span>
                              </div>
                            )}

                            {/* Available Empty Cue */}
                            {status === 'AVAILABLE' && (
                              <div className="mt-3 py-3 px-3 text-center text-xs text-slate-700 dark:text-slate-300 font-bold bg-white/70 dark:bg-slate-900/40 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl flex items-center justify-center gap-2">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                <span>Phòng sẵn sàng tiếp nhận ca giảng dạy</span>
                              </div>
                            )}
                          </div>

                          {/* Footer Action Hint */}
                          <div className="mt-3.5 pt-2.5 border-t border-slate-200 dark:border-white/[0.08] flex items-center justify-between text-[11px]">
                            <span className="font-mono text-[10px] text-slate-700 dark:text-slate-300 font-bold">
                              Hàng {room.grid_row} • Cột {room.grid_col}
                            </span>
                            <span className={`font-black flex items-center gap-1 group-hover:translate-x-0.5 transition-transform whitespace-nowrap shrink-0 ${
                              status === 'IN_SESSION' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                            }`}>
                              <span>Chi tiết</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </span>
                          </div>
                        </div>
                      );
                    })}
                </div>

                {!currentBuilding ? (
                  <div className="u292-empty-enter py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    Chọn một khu giảng đường ở trên để xem sơ đồ các phòng.
                  </div>
                ) : filteredFloorRooms.length === 0 && !fetchingFloor ? (
                  <div className="py-8">
                    <TacticalEmptyState
                      title={roomStatusFilter === 'ALL' ? 'Không có phòng học nào trong khu này' : 'Không có phòng khớp trạng thái đã chọn'}
                      description={roomStatusFilter === 'ALL' ? 'Chưa cấu hình phòng học nào thuộc khu vực hiện tại.' : 'Bấm "Tất cả" để xem lại toàn bộ phòng học trong khu này.'}
                      icon={<School className="w-10 h-10 text-slate-400" />}
                      onClearFilters={roomStatusFilter !== 'ALL' ? () => handleRoomStatusFilterChange('ALL') : undefined}
                      onRefresh={() => loadFloorPlan(false)}
                    />
                  </div>
                ) : null}

                {/* Phân trang chuẩn Sơ đồ giảng đường (tối đa 30 phòng / trang, sang phòng 31 là trang 2) */}
                {totalRoomPages > 1 && (
                  <div data-tour="live-paging" className="mt-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 bg-white dark:bg-[#111827] p-3.5 rounded-2xl border border-slate-200 dark:border-white/[0.08] shadow-xs">
                    <div>
                      Đang hiển thị phòng <strong className="text-slate-800 dark:text-slate-200 font-bold">{(currentRoomPage - 1) * ROOMS_PAGE_SIZE + 1} - {Math.min(currentRoomPage * ROOMS_PAGE_SIZE, filteredFloorRooms.length)}</strong> / {filteredFloorRooms.length}
                      {' '}— Khu <strong className="text-emerald-700 dark:text-emerald-400 font-bold">{currentBuilding?.building_name || selectedBuilding}</strong> (Trang {currentRoomPage}/{totalRoomPages})
                    </div>
                    <PaginationBar
                      currentPage={currentRoomPage}
                      totalPages={totalRoomPages}
                      onPageChange={(p) => setRoomPage(p)}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* ── COLUMN 3: INSPECTOR (DOCK PANEL ON >= 1440PX PC) ── */}
            {isDesktop && !drawerOpen && activeRoom && (
              <div data-tour="live-dock" className="w-[21rem] lg:w-[23rem] xl:w-96 shrink-0 sticky top-[calc(7.75rem+env(safe-area-inset-top,0px))] self-start z-10 space-y-3">
                <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 sm:p-5 shadow-xs space-y-4 max-h-[calc(100dvh-8.75rem-env(safe-area-inset-top,0px))] overflow-y-auto animate-in fade-in slide-in-from-right-4 duration-200">
                  {/* Header */}
                  <div className="flex items-start justify-between pb-3 border-b border-slate-100 dark:border-white/[0.04]">
                    <div className="min-w-0 pr-2">
                      <div className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-400 tracking-wider">
                        Chi Tiết Giảng Đường
                      </div>
                      <h4 className="font-black text-base text-slate-900 dark:text-white mt-0.5 truncate">
                        {activeRoom.room_name}
                      </h4>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">{activeRoom.building_name}</span>
                        <span>•</span>
                        <span>Tầng {activeRoom.floor_number}</span>
                        <span>•</span>
                        <span className="font-mono font-medium">Sức chứa {activeRoom.capacity} HV</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {/* Pop out to Lucian #240 half/full-screen side drawer */}
                      <button
                        type="button"
                        onClick={() => setDrawerOpen(true)}
                        className="p-1.5 rounded-xl text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:text-emerald-300 dark:hover:bg-emerald-500/10 transition cursor-pointer"
                        title="Mở rộng sang ngăn kéo trượt"
                        aria-label="Mở rộng sang ngăn kéo trượt"
                      >
                        <Maximize2 className="w-4 h-4" />
                      </button>

                      {/* Maintenance Toggle Button */}
                      {canManageMaintenance && (
                        <button
                          type="button"
                          onClick={() => {
                            setMaintDialogTarget(activeRoom);
                            setMaintReason(activeRoom.maintenance_reason || '');
                          }}
                          className={`p-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                            activeRoom.is_maintenance
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                          title={activeRoom.is_maintenance ? 'Gỡ bảo trì' : 'Thiết lập bảo trì'}
                        >
                          <Wrench className="w-4 h-4" />
                        </button>
                      )}

                      {/* Close button */}
                      <button
                        type="button"
                        onClick={handleCloseInspector}
                        className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                        title="Đóng bảng chi tiết"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                    {/* Active Session in Inspector (Đồng bộ thời gian thực siêu tốc) */}
                    {activeSession ? (
                      <div className="space-y-3">
                        <div className="p-3.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/40 border-2 border-rose-400/80 dark:border-rose-700/60 space-y-2.5 shadow-sm">
                          <div className="flex items-center justify-between text-xs font-black text-rose-900 dark:text-rose-300">
                            <span className="flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                              ĐANG GIẢNG BÀI
                            </span>
                            <span className="font-mono text-rose-700 dark:text-rose-400 font-bold">
                              Đã dạy {activeSession.duration_minutes || 0} phút
                            </span>
                          </div>

                          <div
                            className="font-black text-base text-slate-950 dark:text-white line-clamp-2 [overflow-wrap:anywhere] [word-break:break-word]"
                            title={activeSession.lecture_title}
                          >
                            {activeSession.lecture_title}
                          </div>

                          {/* Presenter & Class */}
                          <div className="pt-2 border-t border-rose-200/80 dark:border-rose-800/60 space-y-1.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="text-slate-700 dark:text-slate-300 font-bold">Giảng viên:</span>
                              <strong className="text-slate-950 dark:text-white font-black">
                                {activeSession.presenter_rank ? `${activeSession.presenter_rank} ` : ''}
                                {activeSession.presenter_name}
                              </strong>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-slate-700 dark:text-slate-300 font-bold">Lớp học:</span>
                              <strong className="text-slate-950 dark:text-white font-black">
                                {activeSession.class_name}
                              </strong>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-slate-700 dark:text-slate-300 font-bold">Sĩ số tham gia:</span>
                              <strong className="font-mono text-rose-700 dark:text-rose-400 font-black">
                                {activeSession.student_count || 0} học viên
                              </strong>
                            </div>
                          </div>

                          {/* 🆕 TIẾN ĐỘ BÀI GIẢNG ĐẲNG CẤP TRÊN INSPECTOR */}
                          {renderLectureProgressBox(activeSession)}
                        </div>

                        {/* Inspector Actions */}
                        <div className="flex items-center gap-2 pt-2">
                          {isAdministrator && (
                            <button
                              type="button"
                              onClick={() => {
                                const s = activeSession;
                                setConfirmTarget({
                                  scheduleId: s.schedule_id,
                                  lectureTitle: s.lecture_title || '',
                                  presenterName: s.presenter_name || '',
                                  venueName: activeRoom.room_name,
                                  isForce: true,
                                });
                              }}
                              disabled={endingId === activeSession.schedule_id}
                              className="w-full py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 dark:bg-rose-950/30 dark:hover:bg-rose-900/40 dark:text-rose-300 dark:border-rose-800/40 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer disabled:opacity-50"
                            >
                              <Square className="w-3.5 h-3.5 fill-current" />
                              <span>Kết thúc ca dạy</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-white/[0.06] text-center space-y-2">
                        <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                        <div className="font-bold text-sm text-slate-800 dark:text-slate-200">
                          Phòng hiện đang trống
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Sẵn sàng tiếp nhận ca giảng dạy mới của các khoa và bộ môn.
                        </p>
                      </div>
                    )}

                    {/* Today Schedules in Room */}
                    {roomDetail?.today_schedules && roomDetail.today_schedules.length > 0 && (
                      <div className="pt-3 border-t border-slate-100 dark:border-white/[0.04]">
                        <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>Lịch sử dạy học hôm nay ({roomDetail.today_schedules.length})</span>
                        </div>
                        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                          {pagedTodaySchedules.map((ts) => (
                            <div
                              key={ts.schedule_id}
                              className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/[0.04] text-xs flex items-center justify-between"
                            >
                              <div className="truncate mr-2">
                                <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                                  {ts.lecture_title}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {ts.presenter_name} • {ts.class_name}
                                </div>
                              </div>
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 border ${
                                ts.status === 'ONGOING'
                                  ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-700/60 font-black animate-pulse'
                                  : 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-700/60 font-black'
                              }`}>
                                {ts.status === 'ONGOING' ? 'Đang dạy' : 'Đã xong'}
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Phân trang chuẩn Lucian #449 + #043 cho Lịch sử dạy học hôm nay */}
                        {totalTodayPages > 1 && (
                          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500 pt-2.5 mt-2 border-t border-slate-100 dark:border-white/[0.04]">
                            <span className="tabular-nums">
                              Trang <strong className="text-slate-800 dark:text-slate-200 font-bold">{currentTodayPage}</strong>/{totalTodayPages} ({todaySchedulesList.length} ca)
                            </span>
                            <PaginationBar
                              currentPage={currentTodayPage}
                              totalPages={totalTodayPages}
                              onPageChange={(p) => setTodayPage(p)}
                              ariaLabel="Phân trang lịch sử dạy học hôm nay"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
          </div>

          {/* ── LUCIAN #240 SLIDING INSPECTOR DRAWER (IPAD / < 1440PX / EXPANDED) ── */}
          <ClassroomInspectorDrawer
            open={Boolean((!isDesktop || drawerOpen) && drawerOpen && activeRoom)}
            room={activeRoom ?? null}
            activeSession={activeSession ?? null}
            canManageMaintenance={canManageMaintenance}
            onToggleMaintenance={(room) => {
              setMaintDialogTarget(room);
              setMaintReason(room.maintenance_reason || '');
            }}
            onClose={handleCloseInspector}
          >
            {loadingDetail ? (
              <div className="py-12 text-center text-slate-500 flex flex-col items-center gap-2">
                <RefreshCw className="w-6 h-6 animate-spin text-emerald-600" />
                <span className="text-xs">Đang tải dữ liệu giảng đường...</span>
              </div>
            ) : activeSession && activeRoom ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-rose-50/80 dark:bg-rose-950/40 border-2 border-rose-400/80 dark:border-rose-700/60 space-y-3 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-black text-rose-900 dark:text-rose-300">
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                      ĐANG GIẢNG BÀI
                    </span>
                    <span className="font-mono text-rose-700 dark:text-rose-400 font-bold">
                      Đã dạy {activeSession.duration_minutes || 0} phút
                    </span>
                  </div>

                  <div
                    className="font-black text-base text-slate-950 dark:text-white line-clamp-2 [overflow-wrap:anywhere] [word-break:break-word]"
                    title={activeSession.lecture_title}
                  >
                    {activeSession.lecture_title}
                  </div>

                  <div className="space-y-2 pt-2 border-t border-rose-200/80 dark:border-rose-800/60 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-300 font-bold">Giảng viên:</span>
                      <strong className="text-slate-950 dark:text-white font-black text-right">
                        {activeSession.presenter_rank ? `${activeSession.presenter_rank} ` : ''}
                        {activeSession.presenter_name}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-300 font-bold">Lớp học:</span>
                      <strong className="text-slate-950 dark:text-white font-black text-right">
                        {activeSession.class_name}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-300 font-bold">Sĩ số học viên:</span>
                      <strong className="font-mono text-rose-700 dark:text-rose-400 font-black">
                        {activeSession.student_count || 0} học viên
                      </strong>
                    </div>
                  </div>

                  {renderLectureProgressBox(activeSession)}
                </div>

                {isAdministrator && (
                  <button
                    type="button"
                    onClick={() => {
                      const s = activeSession;
                      setConfirmTarget({
                        scheduleId: s.schedule_id,
                        lectureTitle: s.lecture_title || '',
                        presenterName: s.presenter_name || '',
                        venueName: activeRoom.room_name,
                        isForce: true,
                      });
                    }}
                    disabled={endingId === activeSession.schedule_id}
                    className="w-full py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 dark:bg-rose-950/30 dark:hover:bg-rose-900/40 dark:text-rose-300 dark:border-rose-800/40 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer disabled:opacity-50"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    <span>Kết thúc ca giảng dạy (Quyền Admin)</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="p-6 rounded-2xl bg-slate-50 dark:bg-slate-900/40 border border-slate-200 dark:border-white/[0.06] text-center space-y-3">
                <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                <div className="font-bold text-base text-slate-800 dark:text-slate-200">
                  Phòng học đang trống
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  Giảng đường sẵn sàng tiếp nhận ca giảng dạy mới theo kế hoạch đào tạo của Quân khu.
                </p>
              </div>
            )}

            {canManageMaintenance && activeRoom && (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50/50 dark:bg-slate-900/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Wrench className="w-4 h-4 text-slate-500" />
                    Trạng thái bảo trì
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMaintDialogTarget(activeRoom);
                      setMaintReason(activeRoom.maintenance_reason || '');
                    }}
                    className="px-3 py-1 rounded-lg text-xs font-bold bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition cursor-pointer"
                  >
                    {activeRoom.is_maintenance ? 'Gỡ bảo trì' : 'Bật bảo trì'}
                  </button>
                </div>
                {activeRoom.is_maintenance && activeRoom.maintenance_reason && (
                  <p className="text-xs text-slate-500 mt-1">
                    Lý do: {activeRoom.maintenance_reason}
                  </p>
                )}
              </div>
            )}

            {roomDetail?.today_schedules && roomDetail.today_schedules.length > 0 && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <h5 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-slate-400" />
                  <span>Lịch sử dạy học hôm nay ({roomDetail.today_schedules.length})</span>
                </h5>
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {pagedTodaySchedules.map((ts) => (
                    <div
                      key={ts.schedule_id}
                      className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-white/[0.04] text-xs flex items-center justify-between"
                    >
                      <div className="truncate mr-2">
                        <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {ts.lecture_title}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ts.presenter_name} • {ts.class_name}
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 border ${
                        ts.status === 'ONGOING'
                          ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-700/60 font-black animate-pulse'
                          : 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-700/60 font-black'
                      }`}>
                        {ts.status === 'ONGOING' ? 'Đang dạy' : 'Đã xong'}
                      </span>
                    </div>
                  ))}
                </div>

                {totalTodayPages > 1 && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500 pt-2.5 mt-2 border-t border-slate-100 dark:border-white/[0.04]">
                    <span className="tabular-nums">
                      Trang <strong className="text-slate-800 dark:text-slate-200 font-bold">{currentTodayPage}</strong>/{totalTodayPages} ({todaySchedulesList.length} ca)
                    </span>
                    <PaginationBar
                      currentPage={currentTodayPage}
                      totalPages={totalTodayPages}
                      onPageChange={(p) => setTodayPage(p)}
                      ariaLabel="Phân trang lịch sử dạy học hôm nay"
                    />
                  </div>
                )}
              </div>
            )}
          </ClassroomInspectorDrawer>
        </div>
      )}

      {/* ═════════════════════════════════════════════════════════════ */}
      {/* 4. LEGACY LIST VIEW (DANH SÁCH CARD CA DẠY TRUYỀN THỐNG)    */}
      {/* ═════════════════════════════════════════════════════════════ */}
      {viewMode === 'list' && (
        <div data-tour="live-list">
          {sessions.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200 dark:border-white/[0.08] shadow-xs">
              <TacticalEmptyState
                title="Tất cả các giảng đường hiện đang trống"
                description="Hiện không có ca giảng dạy nào đang diễn ra trong phân hệ. Ca học sẽ tự động xuất hiện trên Sơ đồ giảng đường khi giảng viên bấm 'Mở ca dạy' từ danh sách bài giảng đã xuất bản."
                icon={<Monitor className="w-10 h-10 text-emerald-600 dark:text-emerald-400" />}
                onRefresh={refreshAll}
              />
            </div>
          ) : (
            <div className="u292-empty-enter grid grid-cols-1 md:grid-cols-2 gap-4">
              {sessions.map((s) => {
                const isOwner = s.presenter_id === currentUserId;

                return (
                  <div
                    key={s.schedule_id}
                    className={`bg-white dark:bg-[#111827] rounded-2xl border-2 p-5 flex flex-col gap-3.5 transition-all shadow-xs relative ${
                      s.is_hanging
                        ? 'border-amber-500/80 bg-amber-50/30 dark:bg-amber-950/20 shadow-amber-500/10'
                        : 'border-rose-500/80 bg-rose-50/30 dark:bg-rose-950/20 shadow-sm'
                    }`}
                  >
                    {/* Giảng đường & Trạng thái */}
                    <div className="flex items-start justify-between gap-2 border-b border-slate-200 dark:border-white/[0.08] pb-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center shrink-0 text-rose-600 dark:text-rose-400 font-bold">
                          <Building2 className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-black text-sm text-slate-950 dark:text-white truncate">
                            {s.venue_name.toLowerCase().startsWith('giảng đường') ? s.venue_name : `Giảng đường: ${s.venue_name}`}
                          </div>
                          <div className="text-xs text-slate-700 dark:text-slate-300 truncate font-bold">
                            Lớp: <strong className="text-slate-950 dark:text-white font-black">{s.class_name || 'Học viên'}</strong>
                          </div>
                        </div>
                      </div>

                      {s.is_hanging ? (
                        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300 border border-amber-400 dark:border-amber-500/40 shrink-0 flex items-center gap-1 animate-pulse">
                          <AlertTriangle className="w-3 h-3 text-amber-600" />
                          CẢNH BÁO TREO CA
                        </span>
                      ) : (
                        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-rose-600 text-white border border-rose-700 shrink-0 flex items-center gap-1.5 shadow-sm animate-pulse tracking-wide">
                          <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                          ĐANG GIẢNG BÀI
                        </span>
                      )}
                    </div>

                    {/* Tiêu đề bài giảng */}
                    <div className="min-w-0 overflow-hidden">
                      <h4 className="font-black text-sm text-slate-950 dark:text-white line-clamp-2 [overflow-wrap:anywhere] [word-break:break-word]" title={s.lecture_title}>
                        {s.lecture_title}
                      </h4>
                      <p className="text-xs text-slate-700 dark:text-slate-300 truncate mt-0.5 font-bold">
                        Môn: <strong className="text-slate-900 dark:text-white">{s.subject_name || 'Quân sự'}</strong>
                      </p>
                    </div>

                    {/* Thông tin chi tiết */}
                    <div className="space-y-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.06] flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 flex items-center justify-center shrink-0 border border-rose-300/40">
                          <User className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <span className="block text-[10px] text-slate-600 dark:text-slate-400 font-bold leading-none uppercase tracking-wider">
                            Cán bộ giảng dạy
                          </span>
                          <span className={`font-black text-slate-950 dark:text-white truncate block mt-0.5 text-xs ${isOwner ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                            {s.presenter_rank ? `${s.presenter_rank} ` : ''}{s.presenter_name}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.06] flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0 border border-blue-300/40">
                            <Users className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0">
                            <span className="block text-[10px] text-slate-600 dark:text-slate-400 font-bold leading-none uppercase tracking-wider">
                              Sĩ số
                            </span>
                            <span className="font-black text-slate-950 dark:text-white font-mono truncate block mt-0.5 text-xs">
                              {s.student_count}
                              {s.class_student_total != null && (
                                <span className="text-amber-600 dark:text-amber-400">
                                  {' / '}{s.class_student_total}
                                </span>
                              )}
                              <span className="font-bold text-slate-700 dark:text-slate-300"> HV</span>
                            </span>
                          </div>
                        </div>

                        {(() => {
                          const elapsedMinutes = s.start_time
                            ? Math.max(0, Math.floor((Date.now() - new Date(s.start_time).getTime()) / 60000))
                            : (s.duration_minutes || 0);

                          return (
                            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.06] flex items-center gap-2.5">
                              <div className="w-7 h-7 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0 border border-amber-300/40">
                                <Clock className="w-3.5 h-3.5" />
                              </div>
                              <div className="min-w-0">
                                <span className="block text-[10px] text-slate-600 dark:text-slate-400 font-bold leading-none uppercase tracking-wider">
                                  Thời lượng
                                </span>
                                <span className="font-black text-slate-950 dark:text-white font-mono truncate block mt-0.5 text-xs">
                                  {elapsedMinutes} phút
                                </span>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    </div>

                    {/* 🆕 TIẾN ĐỘ CA DẠY — UX/UI ĐẲNG CẤP, RÕ RÀNG % VÀ ĐOẠN ĐANG DẠY */}
                    {renderLectureProgressBox(s)}

                    {/* Nút kết thúc ca */}
                    {isAdministrator && (
                      <div className="mt-auto pt-2 border-t border-slate-100 dark:border-white/[0.04] flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmTarget({
                            scheduleId: s.schedule_id,
                            lectureTitle: s.lecture_title || '',
                            presenterName: s.presenter_name || '',
                            venueName: s.venue_name,
                            isForce: true,
                          })}
                          disabled={endingId === s.schedule_id}
                          className="px-3.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/30 dark:hover:bg-rose-900/50 dark:text-rose-300 dark:border-rose-800/50 rounded-xl text-xs font-bold flex items-center gap-1.5 transition active:scale-95 cursor-pointer disabled:opacity-50"
                          title="Quyền Quản trị viên: Kết thúc ca giảng dạy này"
                        >
                          {endingId === s.schedule_id ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Square className="w-3.5 h-3.5 fill-current" />
                          )}
                          <span>Kết thúc ca dạy</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ═════════════════════════════════════════════════════════════ */}
      {/* 5. MAINTENANCE MODAL DIALOG                                  */}
      {/* ═════════════════════════════════════════════════════════════ */}
      {maintDialogTarget && (
        <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md transition-opacity"
            onClick={() => setMaintDialogTarget(null)}
          />
          <div className="relative bg-white dark:bg-[#111827] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 z-10 space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
                <Wrench className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  {maintDialogTarget.is_maintenance ? 'Gỡ Trạng Thái Bảo Trì' : 'Thiết Lập Bảo Trì Giảng Đường'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {maintDialogTarget.room_name} ({maintDialogTarget.building_name})
                </p>
              </div>
            </div>

            {!maintDialogTarget.is_maintenance ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Khi chuyển sang trạng thái bảo trì, giảng đường sẽ hiển thị khóa trên sơ đồ giảng đường và tạm thời không thể tiếp nhận ca dạy mới.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Lý do bảo trì:
                  </label>
                  <input
                    type="text"
                    value={maintReason}
                    onChange={(e) => setMaintReason(e.target.value)}
                    placeholder="VD: Bảo trì máy chiếu, hệ thống âm thanh, sửa chữa đường truyền..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Đồng chí xác nhận đã hoàn tất công tác bảo dưỡng kỹ thuật và muốn mở lại phòng <strong>{maintDialogTarget.room_name}</strong> để sẵn sàng nhận ca giảng dạy?
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              <button
                type="button"
                onClick={() => setMaintDialogTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSaveMaintenance}
                disabled={savingMaint}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                {savingMaint && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>{maintDialogTarget.is_maintenance ? 'Xác nhận gỡ bảo trì' : 'Lưu bảo trì'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═════════════════════════════════════════════════════════════ */}
      {/* 6. CONFIRM DIALOG FOR ENDING SCHEDULE                        */}
      {/* ═════════════════════════════════════════════════════════════ */}
      <ConfirmDialog
        open={!!confirmTarget}
        title="Xác nhận Kết Thúc Ca Giảng Dạy"
        description={
          confirmTarget
            ? `Đồng chí Quản trị viên (Admin) đang thực hiện kết thúc ca giảng dạy "${confirmTarget.lectureTitle}" của giảng viên ${confirmTarget.presenterName}. Hành động này sẽ hoàn tất phiên học và giải phóng giảng đường "${confirmTarget.venueName}".`
            : ''
        }
        confirmText="Xác nhận kết thúc"
        cancelText="Quay lại"
        isDestructive={true}
        onConfirm={handleConfirmEnd}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
};
