import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  RotateCw,
  Eraser,
  Building,
  BarChart2,
  ChevronDown,
  Clock,
} from 'lucide-react';
import { Header } from '../components/common/Header';
import { TourButton } from '../components/common/TourButton';
import { useTour } from '../contexts/TourContext';
import { toast } from '../components/common/Toast';
import { UnitOverviewStrip } from '../components/portal/UnitOverviewStrip';
import { PortalDocumentList } from '../components/portal/PortalDocumentList';
import { DocumentTable } from '../components/document-desk/DocumentTable';
import { DocumentPreviewModal } from '../components/document-desk/DocumentPreviewModal';
import { PendingProposalsModal, PendingProposalItem } from '../components/document-desk/PendingProposalsModal';
import { isUserAdmin, isUserManager } from '../contexts/AuthContext';
import { DateRangePicker } from '../components/common/DateRangePicker';
import { FilterReflowChips } from '../components/common/FilterReflowGallery';
import { GridListToggle, useGridListMorph } from '../components/common/GridListMorph';
import { documentsApi } from '../services/documentsApi';
import { dashboardApi } from '../services/dashboardApi';
import { useDebounce } from '../hooks/useDebounce';
import { documentService, MyUnitDocumentResponse } from '../services/documentService';
import { useAuth } from '../hooks/useAuth';
import { DocumentItem, MetaData } from '../types';

const ITEMS_PER_PAGE = 30;

export const MyUnitPage: React.FC = () => {
  const { user } = useAuth();

  const [meta, setMeta] = useState<MetaData>({ types: [], units: [], levels: [] });

  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebounce(searchQuery, 500);
  const [selectedType, setSelectedType] = useState('');
  const [selectedLevel, setSelectedLevel] = useState<number | ''>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [selectedUnitId, setSelectedUnitId] = useState<string>(() => user?.unit_id || '');
  const [unitScopeFilter, setUnitScopeFilter] = useState<string>('');
  const [subtreeUnitIds, setSubtreeUnitIds] = useState<string[]>([]);
  const [, setCanSelectUnit] = useState(false);
  const [currentUnit, setCurrentUnit] = useState<{ unit_id: string; name: string; parent_id?: string | null; parent_name?: string } | null>(() => {
    if (user?.unit_id && user?.unit_name) {
      return { unit_id: user.unit_id, name: user.unit_name };
    }
    return null;
  });

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [allUnitDocuments, setAllUnitDocuments] = useState<DocumentItem[]>([]);
  const [proposalsModalOpen, setProposalsModalOpen] = useState(false);
  const [pendingProposals, setPendingProposals] = useState<PendingProposalItem[]>([]);

  // Quyền duyệt dành cho Chỉ huy đơn vị (hoặc Quản trị viên)
  const canApproveProposals = useMemo(() => {
    if (!user || user.user_id === 'GUEST') return false;

    // 1. Quản trị viên
    const isAdmin =
      isUserAdmin(user) ||
      user.user_id === 'USR-001' ||
      (user.roles || []).some(
        (r) => String(r).toUpperCase() === 'ROL-01' || String(r).toLowerCase() === 'admin'
      );

    // 2. Chỉ huy đơn vị: ROL-02, hoặc role/position có từ khóa chỉ huy, trưởng phòng, thủ trưởng
    const pos = (user.position || '').toLowerCase();
    const isCommander =
      (user.roles || []).some((r) => String(r).toUpperCase() === 'ROL-02') ||
      (user.role_names || []).some((r) => {
        const s = String(r).toLowerCase();
        return (
          s.includes('chỉ huy') ||
          s.includes('trưởng phòng') ||
          s.includes('thủ trưởng') ||
          s.includes('chủ nhiệm')
        );
      }) ||
      pos.includes('chỉ huy') ||
      pos.includes('trưởng phòng') ||
      pos.includes('thủ trưởng') ||
      pos.includes('chủ nhiệm') ||
      pos.includes('phó trưởng phòng') ||
      isUserManager(user) ||
      (user.permissions || []).includes('APPROVAL_VALIDATE') ||
      (user.permissions || []).includes('DOC_EDIT_APPROVE');

    return isAdmin || isCommander;
  }, [user]);

  const loadPendingProposals = useCallback(async () => {
    if (!canApproveProposals) return;
    try {
      const res = await documentService.getPendingProposals();
      setPendingProposals(res.items || []);
    } catch (e) {
      console.error('[loadPendingProposals]', e);
    }
  }, [canApproveProposals]);

  useEffect(() => {
    if (canApproveProposals) {
      loadPendingProposals();
    }
  }, [canApproveProposals, loadPendingProposals]);
  const [showStats, setShowStats] = useState(true);
  const { activeTour } = useTour();
  // Đang xem hướng dẫn Văn bản số thì luôn mở khung thống kê để chỉ vào được
  const statsVisible = showStats || activeTour === 'vanban';
  const [refreshKey, setRefreshKey] = useState(0);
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

  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);

  const handleRefresh = async () => {
    setRefreshKey((prev) => prev + 1);
    if (selectedUnitId) {
      documentService
        .getMyUnitDocuments({ unit_id: selectedUnitId })
        .then((res) => {
          setAllUnitDocuments(res.items || []);
        })
        .catch(() => {});
    }
    await loadDocuments();
  };

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    if (type === 'error') toast.error(message);
    else if (type === 'info') toast.info(message);
    else toast.success(message);
  };

  // Đồng bộ tức thời thông tin đơn vị từ user phiên đăng nhập để tránh hiện tượng giật hiển thị
  useEffect(() => {
    if (user?.unit_id && !selectedUnitId) {
      setSelectedUnitId(user.unit_id);
    }
    if (user?.unit_name && (!currentUnit || currentUnit.name !== user.unit_name)) {
      setCurrentUnit({ unit_id: user.unit_id || '', name: user.unit_name });
    }
  }, [user?.unit_id, user?.unit_name]);

  useEffect(() => {
    dashboardApi.getMeta().then(setMeta).catch((err) => console.error('[meta]', err));
  }, []);


  const loadDocuments = async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const unitToQuery = selectedUnitId || user?.unit_id;
      const res: MyUnitDocumentResponse = await documentService.getMyUnitDocuments({
        unit_id: unitToQuery || undefined,
        // code: searchQuery || undefined,
        q: debouncedSearch || undefined,
        type: selectedType || undefined,
        lv: selectedLevel !== '' ? Number(selectedLevel) : undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      if (reqId !== requestIdRef.current) return;
      setDocuments(res.items || []);
      setCanSelectUnit(res.can_select_unit);
      setCurrentUnit(res.unit);
      setSubtreeUnitIds(res.subtree_unit_ids || []);
      if (!selectedUnitId && res.selected_unit_id) {
        setSelectedUnitId(res.selected_unit_id);
      }
      // Cập nhật allUnitDocuments khi không có bộ lọc phụ hoặc khi chưa có dữ liệu
      const isFiltered = Boolean(searchQuery || selectedType || selectedLevel !== '' || dateFrom || dateTo);
      if (!isFiltered || allUnitDocuments.length === 0) {
        setAllUnitDocuments(res.items || []);
      }
      setCurrentPage(1);
      setHasLoadedOnce(true);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      showToast('Lỗi tải tài liệu: ' + (err.message || 'Không xác định'), 'error');
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  };

  // Đồng bộ nạp toàn bộ tài liệu của đơn vị để số liệu thẻ tổng quan KPI luôn chính xác
  useEffect(() => {
    if (selectedUnitId) {
      documentService
        .getMyUnitDocuments({ unit_id: selectedUnitId })
        .then((res) => {
          setAllUnitDocuments(res.items || []);
        })
        .catch(() => {});
    }
  }, [selectedUnitId]);

  // Nạp tức thì (0ms delay cho dropdown/chip, vì debouncedSearch đã được debounce sẵn)
  useEffect(() => {
    loadDocuments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, selectedType, selectedLevel, selectedUnitId, dateFrom, dateTo]);

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedType('');
    setSelectedLevel('');
    setDateFrom('');
    setDateTo('');
    setUnitScopeFilter('');
    setCurrentPage(1);
    if (user?.unit_id) {
      setSelectedUnitId(user.unit_id);
    }
  };

  const handleDownload = async (doc: DocumentItem, signal?: AbortSignal) => {
    const userClearance = user?.clearance_level_id || 1;
    const docLevel = doc.security_level_id || 1;
    if (docLevel >= 3) {
      toast.securityAlert(
        'Tài liệu từ Cấp 3 trở lên chỉ duy nhất cho phép xem trực tiếp có xác thực vân tay 2FA, tuyệt đối không được phép tải về máy.',
        { title: 'QUY ĐỊNH BẢO MẬT ĐƠN VỊ', badge: 'LEVEL-3+' }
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

  const userClearance = user?.clearance_level_id || 1;
  const userLevelObj = meta.levels.find((l) => l.level_id === userClearance);
  const userLevelName =
    userLevelObj?.name ||
    (userClearance === 1
      ? 'Công khai'
      : userClearance === 2
      ? 'Nội bộ'
      : userClearance === 3
      ? 'Mật'
      : userClearance === 4
      ? 'Tối mật'
      : 'Tuyệt mật');

  // Xác định đơn vị cha nếu là đơn vị con cấp dưới của một phòng ban trực thuộc Nhà trường
  const parentUnit = useMemo(() => {
    const curId = currentUnit?.unit_id || user?.unit_id;
    if (!curId) return null;

    // 1. Kiểm tra từ currentUnit nếu backend đã trả parent_name
    const currentAny = currentUnit as any;
    if (currentAny?.parent_name && currentAny?.parent_id) {
      const pid = currentAny.parent_id;
      if (pid !== 'TQS-QK7' && pid !== 'TQS' && pid !== 'U-TQS' && pid !== 'QK7') {
        return { unit_id: pid, name: currentAny.parent_name };
      }
    }

    // 2. Tra cứu từ meta.units
    if (meta.units && meta.units.length > 0) {
      const cur = meta.units.find((u) => u.unit_id === curId);
      if (cur && cur.parent_id) {
        if (
          cur.parent_id !== 'TQS-QK7' &&
          cur.parent_id !== 'TQS' &&
          cur.parent_id !== 'U-TQS' &&
          cur.parent_id !== 'QK7'
        ) {
          const p = meta.units.find((u) => u.unit_id === cur.parent_id);
          if (p) return p;
        }
      }
    }

    return null;
  }, [currentUnit, user?.unit_id, meta.units]);

  // Danh sách các đơn vị được phép lọc trong "Đơn vị của tôi" (bao gồm Đơn vị cha & Đơn vị con trực thuộc)
  const unitFilterOptions = useMemo(() => {
    const options: Array<{ unit_id: string; name: string; badge: string }> = [];
    const seen = new Set<string>();
    const curId = currentUnit?.unit_id || user?.unit_id || '';
    const curName = currentUnit?.name || user?.unit_name || '';

    // 1. Đơn vị cha (nếu có, vd: Phòng Tham mưu - Hành chính)
    if (parentUnit?.unit_id && parentUnit?.name) {
      options.push({
        unit_id: parentUnit.unit_id,
        name: parentUnit.name,
        badge: 'Đơn vị cha',
      });
      seen.add(parentUnit.unit_id);
    }

    // 2. Đơn vị hiện tại (vd: Công Nghệ Thông Tin)
    if (curId && curName && !seen.has(curId)) {
      options.push({
        unit_id: curId,
        name: curName,
        badge: parentUnit ? 'Đơn vị con' : 'Đơn vị cha',
      });
      seen.add(curId);
    }

    // 3. Các đơn vị con trực thuộc khác nằm trong phạm vi subtree được backend cấp quyền
    for (const uid of subtreeUnitIds) {
      if (!uid || seen.has(uid)) continue;
      if (uid === 'TQS-QK7' || uid === 'TQS' || uid === 'U-TQS' || uid === 'QK7') continue;
      const metaUnit = meta.units.find((u) => u.unit_id === uid);
      if (metaUnit) {
        options.push({
          unit_id: metaUnit.unit_id,
          name: metaUnit.name,
          badge: 'Đơn vị con',
        });
        seen.add(uid);
      }
    }

    return options;
  }, [currentUnit, user?.unit_id, user?.unit_name, parentUnit, subtreeUnitIds, meta.units]);

  // Lọc tài liệu theo đơn vị cha / con đã chọn (trên tập tài liệu đã qua kiểm soát bảo mật 3 tầng từ backend)
  const filteredDocuments = useMemo(() => {
    if (!unitScopeFilter) return documents;
    const selectedOpt = unitFilterOptions.find((u) => u.unit_id === unitScopeFilter);
    const targetName = selectedOpt?.name?.trim().toLowerCase();
    return documents.filter((doc) => {
      const docUnitId = doc.issuing_unit_id || doc.unit_id || '';
      if (docUnitId && docUnitId === unitScopeFilter) return true;
      if (!docUnitId && targetName && (doc.unit_name || '').trim().toLowerCase() === targetName) return true;
      return false;
    });
  }, [documents, unitScopeFilter, unitFilterOptions]);

  const scopedAllUnitDocuments = useMemo(() => {
    const base = allUnitDocuments.length > 0 ? allUnitDocuments : documents;
    if (!unitScopeFilter) return base;
    const selectedOpt = unitFilterOptions.find((u) => u.unit_id === unitScopeFilter);
    const targetName = selectedOpt?.name?.trim().toLowerCase();
    return base.filter((doc) => {
      const docUnitId = doc.issuing_unit_id || doc.unit_id || '';
      if (docUnitId && docUnitId === unitScopeFilter) return true;
      if (!docUnitId && targetName && (doc.unit_name || '').trim().toLowerCase() === targetName) return true;
      return false;
    });
  }, [allUnitDocuments, documents, unitScopeFilter, unitFilterOptions]);

  const totalPages = Math.max(1, Math.ceil(filteredDocuments.length / ITEMS_PER_PAGE));
  const paginatedDocs = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredDocuments.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredDocuments, currentPage]);

  const unitHeadingTitle = useMemo(() => {
    const baseName = currentUnit?.name || user?.unit_name || 'Trường Quân sự Quân khu 7';
    if (parentUnit && parentUnit.name && parentUnit.name.toLowerCase() !== baseName.toLowerCase()) {
      return `${baseName} - ${parentUnit.name}`;
    }
    return baseName;
  }, [currentUnit?.name, user?.unit_name, parentUnit]);

  return (
    <div className="min-h-screen bg-slate-200 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-200">
      <Header
        activeNav="myunit"
        title="Trường Quân Sự Quân Khu 7"
        subtitle="Trung tâm dữ liệu số"
      />

      <main className="flex-1 min-w-0 p-3.5 sm:p-5 lg:p-6 xl:p-8 pb-20 max-w-7xl w-full mx-auto space-y-6">
        {/* Banner */}
        <div data-tour="unit-banner" className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-emerald-600/10 dark:bg-emerald-500/10 border border-emerald-600/25 dark:border-emerald-500/30 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
              <Building className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 uppercase tracking-wide">
                <span className="whitespace-nowrap">Trường Quân Sự Quân Khu 7</span>
                <span className="text-slate-400 dark:text-slate-600">›</span>
                <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">Đơn vị trực thuộc</span>
              </div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white truncate mt-0.5">
                {unitHeadingTitle}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                Hệ thống hiển thị theo đơn vị của bạn.
              </p>
            </div>
          </div>

          {/* Cụm Nút Tác Vụ Đơn Vị (Dành cho Chỉ huy & Khai thác) */}
          <div className="flex items-center gap-2.5 shrink-0 self-start lg:self-auto flex-wrap">
            <TourButton area="vanban" />
            {canApproveProposals && (
              <button
                type="button"
                id="btn-unit-commander-approval"
                onClick={() => {
                  loadPendingProposals();
                  setProposalsModalOpen(true);
                }}
                className={`qk7-ipad-touch-btn btn-tactile px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer shadow-md active:scale-95 group ${
                  pendingProposals.length > 0
                    ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-amber-900/30 ring-2 ring-amber-400/50'
                    : 'bg-emerald-700 hover:bg-emerald-600 text-white shadow-emerald-950/30'
                }`}
                title="Xét duyệt các đề xuất chỉnh sửa văn bản của đơn vị"
              >
                <Clock className="w-4 h-4 text-white group-hover:rotate-12 transition-transform" />
                <span>Duyệt Yêu Cầu</span>
                {pendingProposals.length > 0 ? (
                  <span className="px-2 py-0.5 bg-white text-amber-800 rounded-full text-[10px] font-black animate-pulse shadow-xs">
                    {pendingProposals.length} chờ duyệt
                  </span>
                ) : (
                  <span className="px-2 py-0.5 bg-white/20 text-white rounded-full text-[10px] font-semibold">
                    0
                  </span>
                )}
              </button>
            )}

            {/* Toggle Thống kê Đơn vị */}
            <button
              type="button"
              data-tour="unit-stats-toggle"
              onClick={() => setShowStats((prev) => !prev)}
              className="qk7-ipad-touch-btn btn-tactile px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer shrink-0 group"
              title={showStats ? 'Thu gọn khung thông số tổng quan' : 'Mở rộng khung thông số tổng quan'}
            >
              <BarChart2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 group-hover:scale-110 transition-transform" />
              <span>{showStats ? 'Ẩn thống kê' : 'Hiện thống kê'}</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-300 ${showStats ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {/* Khung Thông Số Tổng Quan & Phân Bố Đơn Vị */}
        <AnimatePresence initial={false}>
          {statsVisible && (
            <motion.div
              key="unit-kpi-strip"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
              className="overflow-hidden space-y-3.5"
            >
              <UnitOverviewStrip
                documents={filteredDocuments}
                allUnitDocuments={scopedAllUnitDocuments}
                unscopedUnitDocuments={allUnitDocuments.length > 0 ? allUnitDocuments : documents}
                meta={meta}
                unitName={unitHeadingTitle}
                userClearanceLevel={userClearance}
                userLevelName={userLevelName}
                userName={user?.full_name}
                selectedLevel={selectedLevel}
                onSelectLevel={(lv) => {
                  setSelectedLevel(lv);
                  setCurrentPage(1);
                }}
                selectedType={selectedType}
                onSelectType={(tId) => {
                  setSelectedType(tId);
                  setCurrentPage(1);
                }}
                unitOptions={unitFilterOptions}
                selectedUnitScope={unitScopeFilter}
                onSelectUnitScope={(uid) => {
                  setUnitScopeFilter(uid);
                  setCurrentPage(1);
                }}
                onResetFilters={handleResetFilters}
                onCardClickToast={(msg) => toast.info(msg, { title: 'THÔNG BÁO ĐƠN VỊ' })}
                refreshKey={refreshKey}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Filter */}
        <div data-tour="unit-filters" className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-white/[0.08] space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label
                htmlFor={unitFilterOptions.length > 1 ? 'myunit-unit-select' : 'myunit-unit-input'}
                className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1"
              >
                Đơn vị
              </label>
              {unitFilterOptions.length > 1 ? (
                <select
                  id="myunit-unit-select"
                  name="myunit_unit"
                  value={unitScopeFilter}
                  onChange={(e) => {
                    setUnitScopeFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 cursor-pointer [&>option]:bg-white [&>option]:text-slate-800 dark:[&>option]:bg-slate-900 dark:[&>option]:text-slate-100"
                >
                  <option value="">Tất cả</option>
                  {unitFilterOptions.map((u) => (
                    <option key={u.unit_id} value={u.unit_id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="myunit-unit-input"
                  name="myunit_unit"
                  type="text"
                  readOnly
                  value={currentUnit?.name || user?.unit_name || 'Trường Quân sự Quân khu 7'}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-white/[0.02] border border-slate-200 dark:border-white/10 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:outline-none cursor-default select-none truncate"
                  title={currentUnit?.name || user?.unit_name || 'Trường Quân sự Quân khu 7'}
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                Tìm kiếm
              </label>
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  id="myunit-search-input"
                  name="myunit_search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Số hiệu, trích yếu..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-white/[0.02] border border-slate-200 dark:border-white/10 rounded-lg text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                Loại văn bản
              </label>
              <select
                id="myunit-type-select"
                name="myunit_type"
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 [&>option]:bg-white [&>option]:text-slate-800 dark:[&>option]:bg-slate-900 dark:[&>option]:text-slate-100"
              >
                <option value="">Tất cả thể loại</option>
                {meta.types.map((t) => (
                  <option key={t.type_id} value={t.type_id}>{t.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                Mức bảo mật
              </label>
              <select
                id="myunit-level-select"
                name="myunit_level"
                value={selectedLevel}
                onChange={(e) => setSelectedLevel(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 [&>option]:bg-white [&>option]:text-slate-800 dark:[&>option]:bg-slate-900 dark:[&>option]:text-slate-100"
              >
                <option value="">Tất cả cấp độ</option>
                {meta.levels.map((l) => (
                  <option key={l.level_id} value={l.level_id}>{l.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div data-tour="unit-tools" className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
            <div className="flex items-center space-x-2 text-xs">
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
            </div>

            <div className="flex items-center space-x-2 justify-end">
              <GridListToggle
                ariaLabel="Chế độ hiển thị tài liệu đơn vị"
                value={viewMode}
                gridValue="grid"
                listValue="table"
                gridLabel="Dạng lưới"
                listLabel="Dạng bảng"
                onChange={handleViewModeChange}
              />
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.04] hover:bg-slate-200 dark:hover:bg-white/[0.08] text-slate-700 dark:text-slate-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Xóa bộ lọc</span>
              </button>
              <button
                type="button"
                onClick={handleRefresh}
                className="px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 border border-emerald-300/80 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Làm mới</span>
              </button>
            </div>
          </div>

          {/* Dải chip lọc nhanh theo cấp độ bảo mật chuẩn Lucian #292 + số đếm cuộn luôn cố định */}
          {meta.levels.length > 0 && (
            <div data-tour="unit-level-chips" className="pt-2.5 border-t border-slate-100 dark:border-white/[0.05]">
              <FilterReflowChips<string>
                ariaLabel="Lọc nhanh văn bản đơn vị theo mức bảo mật"
                labelPrefix="Mức bảo mật:"
                value={selectedLevel === '' ? '' : String(selectedLevel)}
                onChange={(val) => {
                  setSelectedLevel(val === '' ? '' : Number(val));
                  setCurrentPage(1);
                }}
                showingCount={filteredDocuments.length}
                countPrefix="Hiển thị"
                countSuffix="văn bản"
                items={[
                  {
                    value: '',
                    label: 'Tất cả',
                    count: scopedAllUnitDocuments.length > 0 ? scopedAllUnitDocuments.length : undefined,
                  },
                  ...meta.levels.map((l) => ({
                    value: String(l.level_id),
                    label: l.name,
                    count: scopedAllUnitDocuments.length > 0
                      ? scopedAllUnitDocuments.filter((d) => (d.security_level_id || 1) === l.level_id).length
                      : undefined,
                    tone: (l.level_id >= 5 ? 'rose' : l.level_id >= 3 ? 'amber' : l.level_id === 2 ? 'sky' : 'emerald') as 'emerald' | 'sky' | 'amber' | 'rose',
                  })),
                ]}
              />
            </div>
          )}

          {/* Active Filter Chips (Shopify Polaris Pattern) */}
          {(unitScopeFilter || searchQuery || selectedType || selectedLevel !== '' || dateFrom || dateTo) && (
            <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100 dark:border-white/[0.04]">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium mr-1">Đang lọc theo:</span>
              {unitScopeFilter && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 font-medium">
                  <span>
                    Đơn vị: {unitFilterOptions.find((u) => u.unit_id === unitScopeFilter)?.name || unitScopeFilter}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setUnitScopeFilter('');
                      setCurrentPage(1);
                    }}
                    className="hover:text-rose-500 cursor-pointer font-bold"
                  >
                    ×
                  </button>
                </span>
              )}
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

        <div data-tour="unit-list" ref={morphStageRef} className="u308-stage">
          {viewMode === 'grid' ? (
            <PortalDocumentList
              documents={paginatedDocs}
              userClearanceLevel={user?.clearance_level_id || 1}
              loading={loading && !hasLoadedOnce}
              fetching={loading && hasLoadedOnce}
              filterKey={`${selectedUnitId}|${unitScopeFilter}|${selectedType}|${selectedLevel}|${dateFrom}|${dateTo}|${debouncedSearch}`}
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredDocuments.length}
              searchQuery={searchQuery}
              onClearFilters={handleResetFilters}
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
              filterKey={`${selectedUnitId}|${unitScopeFilter}|${selectedType}|${selectedLevel}|${dateFrom}|${dateTo}|${debouncedSearch}`}
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredDocuments.length}
              searchQuery={searchQuery}
              onClearFilters={handleResetFilters}
              onPageChange={setCurrentPage}
              onPreview={(doc) => setPreviewDoc(doc)}
              onDownload={handleDownload}
              onCancelDownload={handleCancelDownload}
            />
          )}
        </div>
      </main>

      <DocumentPreviewModal
        open={Boolean(previewDoc)}
        document={previewDoc}
        userClearanceLevel={user?.clearance_level_id || 1}
        onClose={() => setPreviewDoc(null)}
      />

      {/* Modal Phê Duyệt Đề Xuất Của Đơn Vị (Dành cho Chỉ huy) */}
      <PendingProposalsModal
        open={proposalsModalOpen}
        proposals={pendingProposals}
        canApprove={canApproveProposals}
        onClose={() => setProposalsModalOpen(false)}
        onRefresh={() => {
          loadPendingProposals();
          loadDocuments();
        }}
      />
    </div>
  );
};

export default MyUnitPage;