import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  RotateCw,
  Eraser,
  Shield,
  X,
} from 'lucide-react';
import { Header } from '../components/common/Header';
import { toast } from '../components/common/Toast';
import { SecurityBanner } from '../components/portal/SecurityBanner';
import { SchoolOverviewSection } from '../components/portal/SchoolOverviewSection';
import { PortalDocumentList } from '../components/portal/PortalDocumentList';
import { DocumentTable } from '../components/document-desk/DocumentTable';
import { DocumentPreviewModal } from '../components/document-desk/DocumentPreviewModal';
import { DateRangePicker } from '../components/common/DateRangePicker';
import { FilterReflowChips } from '../components/common/FilterReflowGallery';
import { GridListToggle, useGridListMorph } from '../components/common/GridListMorph';
import { SpotlightTour } from '../components/common/SpotlightTour';
import { documentsApi } from '../services/documentsApi';
import { dashboardApi } from '../services/dashboardApi';
import { useAuth } from '../hooks/useAuth';
import { DocumentItem, MetaData } from '../types';
import { getMainIssuingUnits, getSchoolDepartmentsTree, isSchoolUnitId, findSchoolUnit } from '../utils/unitTree';
import { useDebounce } from '../hooks/useDebounce';

const ITEMS_PER_PAGE = 30;

export const PortalPage: React.FC = () => {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();

  // Metadata
  const [meta, setMeta] = useState<MetaData>({ types: [], units: [], levels: [] });

  // Filters (hỗ trợ mở trực tiếp từ Tổng Quan Hệ Thống qua URL query ?dept=&unit=&type=&lv=)
  const initialDeptParam = searchParams.get('dept') || '';
  const initialUnitParam = searchParams.get('unit') || (initialDeptParam ? 'TQS-QK7' : '');
  const initialLevelRaw = searchParams.get('lv');
  const initialLevelNum = initialLevelRaw ? Number(initialLevelRaw) : NaN;

  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebounce(searchQuery, 500);
  const [selectedType, setSelectedType] = useState(searchParams.get('type') || '');
  const [selectedUnit, setSelectedUnit] = useState(initialUnitParam);
  const [selectedDepartment, setSelectedDepartment] = useState(initialDeptParam);
  const [selectedLevel, setSelectedLevel] = useState<number | ''>(
    !isNaN(initialLevelNum) && initialLevelNum >= 1 && initialLevelNum <= 5 ? initialLevelNum : ''
  );
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Documents
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [allSchoolDocuments, setAllSchoolDocuments] = useState<DocumentItem[]>([]);
  const [showStats, setShowStats] = useState(true);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const requestIdRef = useRef(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const { stageRef: morphStageRef, captureBeforeMorph } = useGridListMorph<HTMLDivElement>(viewMode === 'table');
  const handleViewModeChange = (next: 'grid' | 'table') => {
    if (next !== viewMode) captureBeforeMorph();
    setViewMode(next);
  };

  // Modals
  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);
  const [showSecurityPolicy, setShowSecurityPolicy] = useState(false);
  const [isTourOpen, setIsTourOpen] = useState(false);

  // Tự động kích hoạt tour hướng dẫn cho khách vãng lai lần đầu truy cập (First-time Guest)
  useEffect(() => {
    const isGuest = !user || user.user_id === 'GUEST';
    if (isGuest) {
      const tourSeen = localStorage.getItem('qk7_guest_tour_seen');
      if (!tourSeen) {
        const timer = setTimeout(() => {
          setIsTourOpen(true);
        }, 800);
        return () => clearTimeout(timer);
      }
    }
  }, [user]);

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    if (type === 'error') toast.error(message);
    else if (type === 'info') toast.info(message);
    else toast.success(message);
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setSelectedType('');
    setSelectedUnit('');
    setSelectedDepartment('');
    setSelectedLevel('');
    setDateFrom('');
    setDateTo('');
    setCurrentPage(1);
  };

  // Load toàn bộ dữ liệu văn bản vĩ mô toàn trường phục vụ 4 thẻ KPI và Radar Tiến Độ Phòng Ban
  useEffect(() => {
    documentsApi
      .getDocuments({})
      .then((res) => {
        setAllSchoolDocuments(res.items || []);
      })
      .catch((err) => {
        if (import.meta.env.DEV) {
          console.warn('[loadAllSchoolDocuments] Lỗi tải tổng kho toàn trường:', err?.message);
        }
      });
  }, [user]);

  // Load Metadata
  useEffect(() => {
    dashboardApi
      .getMeta()
      .then((res) => {
        setMeta(res);
        if (initialDeptParam) {
          const school = findSchoolUnit(res.units || []);
          if (school?.unit_id) {
            setSelectedUnit((prev) => (prev === 'TQS-QK7' || !prev ? school.unit_id : prev));
          }
        }
      })
      .catch((err) => console.error('[loadMeta]', err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Danh mục các phòng ban / đơn vị trực thuộc Trường Quân sự Quân khu 7
  const tqsDepartments = useMemo(() => {
    return getSchoolDepartmentsTree(meta.units);
  }, [meta.units]);

  // Danh sách cơ quan ban hành chính (loại bỏ các đơn vị con của TQS để không bị bung)
  const mainUnits = useMemo(() => {
    return getMainIssuingUnits(meta.units);
  }, [meta.units]);

  // Load Documents
  const loadDocuments = async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      let queryUnit: string | undefined = undefined;
      let includeChildren: boolean | undefined = undefined;

      const isSchool = isSchoolUnitId(selectedUnit, meta.units);
      if (isSchool) {
        if (selectedDepartment) {
          queryUnit = selectedDepartment;
          includeChildren = true;
        } else {
          queryUnit = selectedUnit;
          includeChildren = true;
        }
      } else if (selectedUnit) {
        queryUnit = selectedUnit;
        includeChildren = true;
      }

      const res = await documentsApi.getDocuments({
        q: debouncedSearch || undefined,
        type: selectedType || undefined,
        unit: queryUnit,
        include_children: includeChildren,
        lv: selectedLevel !== '' ? Number(selectedLevel) : undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      if (reqId !== requestIdRef.current) return;
      setDocuments(res.items || []);
      setCurrentPage(1);
      setHasLoadedOnce(true);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      if (err?.status === 401) {
        return;
      }
      showToast('Lỗi tải tài liệu: ' + err.message, 'error');
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  };

  // Tự động tải lại danh sách khi các bộ lọc hoặc từ khóa tìm kiếm (đã debounce 500ms) thay đổi
  useEffect(() => {
    loadDocuments();
  }, [debouncedSearch, selectedType, selectedUnit, selectedDepartment, selectedLevel, dateFrom, dateTo]);

  // Xử lý lọc dữ liệu tương tác từ Radar Tiến Độ Phòng Ban
  const handleSelectDepartmentFromRadar = (unitId: string, isDeptOfTqs: boolean) => {
    const schoolUnit = findSchoolUnit(meta.units);
    const schoolId = schoolUnit?.unit_id || 'TQS-QK7';
    const isSchool = isSchoolUnitId(selectedUnit, meta.units);

    if (isDeptOfTqs) {
      if (selectedDepartment === unitId && isSchool) {
        setSelectedDepartment('');
        setSelectedUnit('');
      } else {
        setSelectedUnit(schoolId);
        setSelectedDepartment(unitId);
      }
    } else {
      if (selectedUnit === unitId && !selectedDepartment) {
        setSelectedUnit('');
      } else {
        setSelectedUnit(unitId);
        setSelectedDepartment('');
      }
    }
    setCurrentPage(1);
  };

  const handleSelectTypeFromRadar = (typeId: string) => {
    setSelectedType((prev) => (prev === typeId ? '' : typeId));
    setCurrentPage(1);
  };

  const handleSelectLevelFromRadar = (levelId: number | '') => {
    setSelectedLevel((prev) => (prev === levelId ? '' : levelId));
    setCurrentPage(1);
  };

  // Reset Filters
  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedType('');
    setSelectedUnit('');
    setSelectedDepartment('');
    setSelectedLevel('');
    setDateFrom('');
    setDateTo('');
  };

  // Download Handler with deferred release when UI/UX finishes
  const handleDownload = async (doc: DocumentItem, signal?: AbortSignal) => {
    const userClearance = user?.clearance_level_id || 1;
    const docLevel = doc.security_level_id || 1;

    // Quy định bảo mật: Từ Cấp 3 trở đi chỉ duy nhất cho phép xem, không được tải về
    if (docLevel >= 3) {
      toast.securityAlert(
        'Tài liệu từ Cấp 3 trở lên chỉ duy nhất cho phép xem trực tiếp có xác thực vân tay 2FA, tuyệt đối không được phép tải về máy theo quy định tác chiến.',
        { title: 'QUY ĐỊNH BẢO MẬT QUÂN KHU', badge: 'LEVEL-3+' }
      );
      throw new Error('Tài liệu Cấp 3+ không được phép tải về');
    }

    if (docLevel > userClearance) {
      toast.securityAlert(
        `Cấp độ bảo mật hiện tại của đồng chí (Cấp ${userClearance}) không đủ để tải văn bản Cấp ${docLevel}.`,
        { title: 'TỪ CHỐI TRUY CẬP', badge: 'CLEARANCE-DENIED' }
      );
      throw new Error('Không đủ cấp độ bảo mật');
    }

    toast.info(`Đang truyền phát và chuẩn bị văn bản ${doc.document_code}...`, {
      title: 'ĐANG XỬ LÝ TỆP',
      badge: 'STREAMING',
      duration: 2500,
    });

    // Chuẩn bị tệp tải về và giữ lại (hold) cho đến khi thanh tiến trình UI hoàn tất 100%
    const sanitizedFilename = (doc.original_name || `${doc.document_code}.pdf`).replace(/[\/\\?%*:|"<>]/g, '_');
    const release = await documentsApi.prepareDownload(
      doc.file_id,
      sanitizedFilename,
      undefined,
      signal
    );

    // Trả về hàm release để CompactDownloadButton chỉ kích hoạt tải file về máy khi UI đã 'done'
    return async () => {
      await release();
      toast.success(`Đã tải xuống thành công văn bản ${doc.document_code}`, {
        title: 'TẢI TỆP HOÀN TẤT',
        badge: 'PDF-READY',
      });
    };
  };

  const handleCancelDownload = (doc: DocumentItem) => {
    toast.info(`Đã hủy tải văn bản ${doc.document_code}`, {
      title: 'ĐÃ HỦY TẢI',
      badge: 'CANCELLED',
      duration: 2000,
    });
  };

  // Đóng Modal Quy chế an ninh bằng phím Escape
  useEffect(() => {
    if (!showSecurityPolicy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowSecurityPolicy(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSecurityPolicy]);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(documents.length / ITEMS_PER_PAGE));
  const paginatedDocs = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return documents.slice(start, start + ITEMS_PER_PAGE);
  }, [documents, currentPage]);

  return (
    <div className="min-h-screen bg-slate-200 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans selection:bg-emerald-500 selection:text-white transition-colors duration-200">
      {/* Header */}
      <Header
        activeNav="portal"
        title="Trường Quân Sự Quân Khu 7"
        subtitle="Trung tâm dữ liệu số"
      />

      {/* Main Container */}
      <main className="flex-1 min-w-0 p-3.5 sm:p-5 lg:p-6 xl:p-8 pb-20 max-w-7xl w-full mx-auto space-y-6">
        {/* Security Banner */}
        <SecurityBanner
          user={user}
          onOpenPolicy={() => setShowSecurityPolicy(true)}
          onStartTour={() => setIsTourOpen(true)}
          showStats={showStats}
          onToggleStats={() => setShowStats((prev) => !prev)}
        />

        {/* Hệ Thống KPI Toàn Trường & Radar Tiến Độ Phòng Ban */}
        <AnimatePresence initial={false}>
          {showStats && (
            <motion.div
              key="school-overview-section"
              initial={{ opacity: 0, height: 0, y: -8 }}
              animate={{ opacity: 1, height: 'auto', y: 0 }}
              exit={{ opacity: 0, height: 0, y: -8 }}
              transition={{ duration: 0.25, ease: 'easeInOut' }}
              className="overflow-hidden"
            >
              <SchoolOverviewSection
                documents={allSchoolDocuments.length > 0 ? allSchoolDocuments : documents}
                meta={meta}
                tqsDepartments={tqsDepartments}
                mainUnits={mainUnits}
                selectedUnit={selectedUnit}
                selectedDepartment={selectedDepartment}
                selectedType={selectedType}
                selectedLevel={selectedLevel}
                onSelectDepartment={handleSelectDepartmentFromRadar}
                onSelectType={handleSelectTypeFromRadar}
                onSelectLevel={handleSelectLevelFromRadar}
                onResetFilters={handleResetFilters}
                user={user}
                userClearanceLevel={user?.clearance_level_id || 1}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Filter & View Mode Controls */}
        <div
          id="tour-filter-bar"
          className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-white/[0.08] space-y-4 transition-colors duration-200"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start">
            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none" />
              <input
                id="portal-search-input"
                name="portal_search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                autoComplete="off"
                placeholder="Tìm kiếm số hiệu, trích yếu..."
                className="qk7-ipad-touch-row w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-white/[0.02] border border-slate-200 dark:border-white/10 rounded-lg text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 transition"
              />
            </div>

            {/* Document Type Dropdown */}
            <div>
              <select
                id="portal-doc-type-select"
                name="portal_doc_type"
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value)}
                className="qk7-ipad-touch-row w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20 dark:focus:border-emerald-500 dark:focus:ring-emerald-500/20 transition [&>option]:bg-white [&>option]:text-slate-800 dark:[&>option]:bg-slate-900 dark:[&>option]:text-slate-100"
              >
                <option value="">Tất cả thể loại văn bản</option>
                {meta.types.map((t) => (
                  <option key={t.type_id} value={t.type_id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Issuing Unit Dropdown */}
            <div>
              <select
                id="portal-unit-select"
                name="portal_unit"
                value={selectedUnit}
                onChange={(e) => {
                  setSelectedUnit(e.target.value);
                  setSelectedDepartment('');
                }}
                className="qk7-ipad-touch-row w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20 dark:focus:border-emerald-500 dark:focus:ring-emerald-500/20 transition cursor-pointer [&>option]:bg-white [&>option]:text-slate-800 dark:[&>option]:bg-slate-900 dark:[&>option]:text-slate-100"
              >
                <option value="">Tất cả đơn vị ban hành</option>
                {mainUnits.map((u) => (
                  <option key={u.unit_id} value={u.unit_id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Security Level Dropdown */}
            <div>
              <select
                id="portal-level-select"
                name="portal_level"
                value={selectedLevel}
                onChange={(e) => setSelectedLevel(e.target.value ? Number(e.target.value) : '')}
                className="qk7-ipad-touch-row w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20 dark:focus:border-emerald-500 dark:focus:ring-emerald-500/20 transition [&>option]:bg-white [&>option]:text-slate-800 dark:[&>option]:bg-slate-900 dark:[&>option]:text-slate-100"
              >
                <option value="">Tất cả cấp độ</option>
                {meta.levels.map((l) => (
                  <option key={l.level_id} value={l.level_id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Sub Filters & View Switcher (Gom 1 hàng gọn trên iPad Dọc & Ngang) */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Khung ngày + lọc phòng ban trực thuộc */}
              <div id="tour-date-range" className="flex flex-wrap items-center gap-2.5 text-xs min-w-0">
                <DateRangePicker
                  startDate={dateFrom}
                  endDate={dateTo}
                  onChange={(start, end) => {
                    setDateFrom(start);
                    setDateTo(end);
                  }}
                  onClear={() => {
                    setDateFrom('');
                    setDateTo('');
                  }}
                />

                {isSchoolUnitId(selectedUnit, meta.units) && (
                  <div className="animate-in fade-in duration-200 min-w-[200px]">
                    <select
                      id="portal-department-select"
                      name="portal_department"
                      value={selectedDepartment}
                      onChange={(e) => setSelectedDepartment(e.target.value)}
                      className="qk7-ipad-touch-row w-full px-3 py-2 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-400 dark:border-emerald-700/70 rounded-xl text-xs font-medium text-emerald-950 dark:text-emerald-200 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 transition shadow-sm cursor-pointer [&>option]:bg-white [&>option]:text-slate-800 dark:[&>option]:bg-slate-900 dark:[&>option]:text-slate-100"
                    >
                      <option value="">Tất cả phòng ban</option>
                      {tqsDepartments.map((d: any) => (
                        <option key={d.unit_id} value={d.unit_id}>
                          {d.displayName || d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Nút điều khiển & chuyển chế độ xem (Lucian #308) */}
              <div className="flex items-center gap-2 justify-end shrink-0 ml-auto">
                <GridListToggle
                  ariaLabel="Chế độ hiển thị văn bản"
                  value={viewMode}
                  gridValue="grid"
                  listValue="table"
                  gridLabel="Dạng lưới thẻ"
                  listLabel="Dạng bảng chi tiết"
                  onChange={handleViewModeChange}
                  className="shrink-0"
                />

                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="qk7-ipad-touch-btn px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium flex items-center gap-1 transition cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>Xóa bộ lọc</span>
                </button>
                <button
                  type="button"
                  onClick={() => loadDocuments()}
                  className="qk7-ipad-touch-btn px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-600/20 hover:bg-emerald-100 dark:hover:bg-emerald-600/30 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-400 text-xs font-medium flex items-center gap-1 transition cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Làm mới</span>
                </button>
              </div>
            </div>
          </div>

          {/* Dải chip lọc nhanh theo cấp độ bảo mật chuẩn Lucian #292 + số đếm cuộn luôn cố định */}
          {meta.levels.length > 0 && (
            <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.05]">
              <FilterReflowChips<string>
                ariaLabel="Lọc nhanh văn bản theo mức bảo mật"
                labelPrefix="Mức bảo mật:"
                value={selectedLevel === '' ? '' : String(selectedLevel)}
                onChange={(val) => {
                  setSelectedLevel(val === '' ? '' : Number(val));
                  setCurrentPage(1);
                }}
                showingCount={documents.length}
                countPrefix="Hiển thị"
                countSuffix="văn bản"
                items={[
                  {
                    value: '',
                    label: 'Tất cả',
                    count: allSchoolDocuments.length > 0 ? allSchoolDocuments.length : undefined,
                  },
                  ...meta.levels.map((l) => ({
                    value: String(l.level_id),
                    label: l.name,
                    count: allSchoolDocuments.length > 0
                      ? allSchoolDocuments.filter((d) => (d.security_level_id || 1) === l.level_id).length
                      : undefined,
                    tone: (l.level_id >= 5 ? 'rose' : l.level_id >= 3 ? 'amber' : l.level_id === 2 ? 'sky' : 'emerald') as 'emerald' | 'sky' | 'amber' | 'rose',
                  })),
                ]}
              />
            </div>
          )}

          {/* Active Filter Chips (Shopify Polaris Pattern) */}
          {(searchQuery || selectedType || selectedUnit || selectedDepartment || selectedLevel !== '' || dateFrom || dateTo) && (
            <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100 dark:border-white/[0.04]">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium mr-1">Đang lọc theo:</span>
              {searchQuery && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-100 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10">
                  <span>Tìm kiếm: "{searchQuery}"</span>
                  <button type="button" onClick={() => setSearchQuery('')} className="hover:text-rose-500 cursor-pointer font-bold">×</button>
                </span>
              )}
              {selectedType && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-100 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10">
                  <span>Loại: {meta.types.find((t) => String(t.type_id) === String(selectedType))?.name || selectedType}</span>
                  <button type="button" onClick={() => setSelectedType('')} className="hover:text-rose-500 cursor-pointer font-bold">×</button>
                </span>
              )}
              {selectedUnit && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-100 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10">
                  <span>Đơn vị: {meta.units.find((u) => u.unit_id === selectedUnit)?.name || selectedUnit}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUnit('');
                      setSelectedDepartment('');
                    }}
                    className="hover:text-rose-500 cursor-pointer font-bold"
                  >
                    ×
                  </button>
                </span>
              )}
              {selectedDepartment && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-100 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10">
                  <span>Phòng ban: {tqsDepartments.find((d) => String(d.unit_id) === String(selectedDepartment))?.name || selectedDepartment}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedDepartment('')}
                    className="hover:text-rose-500 cursor-pointer font-bold"
                  >
                    ×
                  </button>
                </span>
              )}
              {selectedLevel !== '' && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border ${
                    Number(selectedLevel) >= 5
                      ? 'bg-red-700/15 text-[#b91c1c] dark:text-red-300 border-red-700/30'
                      : Number(selectedLevel) === 4
                        ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30'
                        : Number(selectedLevel) === 3
                          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                          : Number(selectedLevel) === 2
                            ? 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300 border-sky-300 dark:border-sky-500/35'
                            : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/35'
                  }`}
                >
                  <span>Mức bảo mật: {meta.levels.find((l) => l.level_id === Number(selectedLevel))?.name || `Cấp ${selectedLevel}`}</span>
                  <button type="button" onClick={() => setSelectedLevel('')} className="hover:text-rose-500 cursor-pointer font-bold">×</button>
                </span>
              )}
              {(dateFrom || dateTo) && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-100 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10">
                  <span>Thời gian: {dateFrom || '...'} → {dateTo || '...'}</span>
                  <button type="button" onClick={() => { setDateFrom(''); setDateTo(''); }} className="hover:text-rose-500 cursor-pointer font-bold">×</button>
                </span>
              )}
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs text-rose-600 dark:text-rose-400 hover:underline font-medium ml-1 cursor-pointer"
              >
                Xóa tất cả
              </button>
            </div>
          )}
        </div>

        {/* Document Content View (Lucian #308 Grid ↔ List Morph) */}
        <div id="tour-document-list" ref={morphStageRef} className="u308-stage">
          {viewMode === 'grid' ? (
            <PortalDocumentList
              documents={paginatedDocs}
              userClearanceLevel={user?.clearance_level_id || 1}
              loading={loading && !hasLoadedOnce}
              fetching={loading && hasLoadedOnce}
              filterKey={`${selectedUnit}|${selectedDepartment}|${selectedType}|${selectedLevel}|${dateFrom}|${dateTo}|${debouncedSearch}`}
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={documents.length}
              searchQuery={searchQuery}
              onClearFilters={handleClearFilters}
              onPageChange={setCurrentPage}
              onPreview={(doc) => setPreviewDoc(doc)}
              onDownload={handleDownload}
              onCancelDownload={handleCancelDownload}
            />
          ) : (
            <DocumentTable
              documents={paginatedDocs}
              userClearanceLevel={user?.clearance_level_id || 1}
              loading={loading && !hasLoadedOnce}
              fetching={loading && hasLoadedOnce}
              filterKey={`${selectedUnit}|${selectedDepartment}|${selectedType}|${selectedLevel}|${dateFrom}|${dateTo}|${debouncedSearch}`}
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={documents.length}
              searchQuery={searchQuery}
              onClearFilters={handleClearFilters}
              onPageChange={setCurrentPage}
              onPreview={(doc) => setPreviewDoc(doc)}
              onDownload={handleDownload}
              onCancelDownload={handleCancelDownload}
            />
          )}
        </div>
      </main>

      {/* Preview Modal */}
      <DocumentPreviewModal
        open={Boolean(previewDoc)}
        document={previewDoc}
        userClearanceLevel={user?.clearance_level_id || 1}
        onClose={() => setPreviewDoc(null)}
      />

      {/* Security Policy Modal (Hỗ trợ đóng bằng phím Escape và chạm nền mờ) */}
      <AnimatePresence>
        {showSecurityPolicy && (
          <div
            onClick={() => setShowSecurityPolicy(false)}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md transition-colors duration-200"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Quy chế an ninh dữ liệu Trường Quân sự Quân khu 7"
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl text-xs space-y-4 text-slate-700 dark:text-slate-300 transition-colors duration-200"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-amber-500" />
                  Quy chế an ninh dữ liệu Trường Quân sự Quân khu 7
                </h3>
                <button
                  type="button"
                  onClick={() => setShowSecurityPolicy(false)}
                  aria-label="Đóng quy chế an ninh (Esc)"
                  title="Đóng (Esc)"
                  className="qk7-ipad-action-icon p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-2.5 text-slate-600 dark:text-slate-300">
                <p>
                  1. Nghiêm cấm mọi hành vi sao chép, trích xuất hoặc chia sẻ tài liệu vượt quá phạm vi phân quyền quân nhân.
                </p>
                <p>
                  2. Địa chỉ IP, thời gian truy xuất, mã định danh người dùng và vân tay tệp (SHA-256) được kiểm toán và giám sát liên tục 24/7.
                </p>
                <p>
                  3. Văn bản thuộc cấp độ MẬT, TỐI MẬT, TUYỆT MẬT phải được bảo quản và khai thác theo đúng Quy chuẩn Bảo vệ Bí mật Nhà nước trong Quân đội.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSecurityPolicy(false)}
                className="w-full min-h-[44px] py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl transition cursor-pointer shadow-md shadow-emerald-600/30"
              >
                Tôi đã hiểu và cam kết tuân thủ
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Spotlight Tour tự động kích hoạt cho khách vãng lai */}
      <SpotlightTour
        isOpen={isTourOpen}
        onClose={() => {
          setIsTourOpen(false);
          localStorage.setItem('qk7_guest_tour_seen', 'true');
        }}
      />
    </div>
  );
};
