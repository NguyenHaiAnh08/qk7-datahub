import { useApprovalContext } from '../contexts/ApprovalContext';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Plus, FileCheck, Clock } from 'lucide-react';
import { PendingProposalsModal, PendingProposalItem } from '../components/document-desk/PendingProposalsModal';
import { Header } from '../components/common/Header';
import { TourButton } from '../components/common/TourButton';
import { toast } from '../components/common/Toast';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { DocumentFilters } from '../components/document-desk/DocumentFilters';
import { DocumentTable } from '../components/document-desk/DocumentTable';
import { DocumentUploadModal } from '../components/document-desk/DocumentUploadModal';
import { DocumentPreviewModal } from '../components/document-desk/DocumentPreviewModal';
import { documentsApi } from '../services/documentsApi';
import { dashboardApi } from '../services/dashboardApi';
import { approvalService } from '../services/approvalService';
import { useDebounce } from '../hooks/useDebounce';
import { useAuth } from '../hooks/useAuth';
import { isUserAdmin } from '../contexts/AuthContext';
import { useSearchParams } from 'react-router-dom';
import { DocumentItem, MetaData } from '../types';
import { isApprovalRequired } from '../utils/approvalUtils';
import { isSchoolUnitId } from '../utils/unitTree';

const ITEMS_PER_PAGE = 30;

export const DocumentDeskPage: React.FC = () => {
const { user, hasPermission } = useAuth(); 
const canUpload = hasPermission('DOC_UPLOAD');
  // Metadata
  const [meta, setMeta] = useState<MetaData>({ types: [], units: [], levels: [] });

  // Filters State
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebounce(searchQuery, 500);
  const [selectedType, setSelectedType] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedUnit, setSelectedUnit] = useState(searchParams.get('unit') || '');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('');
  const [selectedLevel, setSelectedLevel] = useState<number>(0);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Documents State
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const requestIdRef = useRef(0);
  const [currentPage, setCurrentPage] = useState(1);

  // Modals State
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<DocumentItem | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);
  const [deleteConfirmDoc, setDeleteConfirmDoc] = useState<DocumentItem | null>(null);
  const [proposalsModalOpen, setProposalsModalOpen] = useState(false);
  const [pendingProposals, setPendingProposals] = useState<PendingProposalItem[]>([]);
  const [ownerWaiting, setOwnerWaiting] = useState(0);

  const canApproveProposals = useMemo(() => {
    if (!user) return false;

    const isAdmin =
      isUserAdmin(user) ||
      user.user_id === 'USR-001' ||
      (user.roles || []).includes('ROL-01');

    const isCommander = (user.roles || []).includes('ROL-02');

    // Quyền duyệt do BẢNG QUYỀN quyết định (APPROVAL_VALIDATE): Admin/Chỉ huy duyệt chính thức,
    // người được cấp quyền chỉ thẩm định (chờ Chỉ huy cấp trên xác nhận).
    return isAdmin || isCommander || (user.permissions || []).includes('APPROVAL_VALIDATE');
  }, [user]);

  // Đi từ chuông vào (?duyet=...): mở sẵn hộp duyệt
  const wanted = searchParams.get('duyet');
  useEffect(() => {
    if (wanted) { loadPendingProposals(); setProposalsModalOpen(true); }
  }, [wanted]);
  const closeProposals = () => {
    setProposalsModalOpen(false);
    if (!wanted) return;
    const next = new URLSearchParams(searchParams);
    next.delete('duyet');
    setSearchParams(next, { replace: true });
  };
  const requestCount = useApprovalContext().moduleCounts.documents || 0;
  const loadPendingProposals = useCallback(async () => {
    try {
      const res = await documentsApi.getPendingProposals();
      // Đề xuất của Thư viện số xử lý ở trang Thư viện (và Hàng chờ phê duyệt)
      setPendingProposals((res.items || []).filter((p) => !/^LIB-/i.test(p.file_id)));
    } catch (e) {
      console.error('[loadPendingProposals]', e);
    }
    try {
      const o = await approvalService.awaitingOwner();
      setOwnerWaiting((o.items || []).length);
    } catch {
      setOwnerWaiting(0);
    }
  }, []);

  // Toast Dispatcher (Global AnimatedToast)
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    if (type === 'error') toast.error(message);
    else if (type === 'info') toast.info(message);
    else toast.success(message);
  };

  // Load Metadata
  useEffect(() => {
    dashboardApi
      .getMeta()
      .then((res) => {
        setMeta(res);
      })
      .catch((err) => console.error('[loadMeta]', err));
    loadPendingProposals();
  }, []);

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
        lv: selectedLevel || undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      if (reqId !== requestIdRef.current) return;
      setDocuments(res.items || []);
      setCurrentPage(1);
    } catch (err: any) {
      if (reqId === requestIdRef.current) {
        showToast('Lỗi tải tài liệu: ' + err.message, 'error');
      }
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setHasLoadedOnce(true);
      }
    }
  };

  // Tự động tải lại danh sách khi bộ lọc hoặc từ khóa tìm kiếm (đã debounce 500ms) thay đổi
  useEffect(() => {
    loadDocuments();
  }, [debouncedSearch, selectedType, selectedUnit, selectedDepartment, selectedLevel, dateFrom, dateTo]);

  // Reset Filters
  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedType('');
    setSelectedUnit('');
    setSelectedDepartment('');
    setSelectedLevel(0);
    setDateFrom('');
    setDateTo('');
    showToast('Đã làm mới các bộ lọc', 'info');
  };

  // Save Document (Create or Edit)
  const handleSaveDocument = async (formData: FormData, isEdit: boolean) => {
    let result: any = null;
    if (isEdit && editingDoc) {
      const res: any = await documentsApi.updateDocument(editingDoc.file_id, formData);
      result = res;
      if (res?.pending_approval) {
        toast.info(res.message || 'Đề xuất chỉnh sửa đã được chuyển vào trạng thái treo chờ Chỉ huy / Admin duyệt.', {
          title: 'ĐÃ GỬI ĐỀ XUẤT CHỈNH SỬA',
          badge: 'PENDING-APPROVAL',
          duration: 6000,
        });
      } else {
        toast.success(`Đã cập nhật thành công văn bản ${editingDoc.document_code}`, {
          title: 'HOÀN TẤT',
          badge: 'UPDATED',
        });
      }
    } else {
      const res: any = await documentsApi.uploadDocument(formData);
      result = res;
      if (res?.pending_approval) {
        toast.info(res.message || 'Văn bản đã được tiếp nhận và chuyển vào hàng đợi chờ Chỉ huy / Admin duyệt.', {
          title: 'ĐÃ CHUYỂN CHỈ HUY DUYỆT',
          badge: 'PENDING-APPROVAL',
          duration: 6000,
        });
      } else {
        toast.success('Đã tiếp nhận và lưu trữ văn bản mới thành công', {
          title: 'TIẾP NHẬN THÀNH CÔNG',
          badge: 'UPLOADED',
        });
      }
    }
    await loadDocuments();
    await loadPendingProposals();
    return result;
  };

  // Delete Document
  const handleDeleteConfirm = async () => {
    if (!deleteConfirmDoc) return;
    try {
      const res: any = await documentsApi.deleteDocument(deleteConfirmDoc.file_id);
      setDeleteConfirmDoc(null);
      await loadDocuments();
      if (isApprovalRequired(res)) return;
      toast.success(`Đã xóa văn bản ${deleteConfirmDoc.document_code} khỏi hệ thống văn thư.`, {
        title: 'XÓA TÀI LIỆU THÀNH CÔNG',
        badge: deleteConfirmDoc.document_code,
      });
    } catch (err: any) { /* existing */ }
  };

  // Download Handler
  const handleDownload = async (doc: DocumentItem, signal?: AbortSignal) => {
    const userClearance = user?.clearance_level_id || 1;
    const docLevel = doc.security_level_id || 1;

    // Quy định bảo mật: Từ Cấp 3 trở đi chỉ duy nhất cho phép xem, không được tải về
    if (docLevel >= 3) {
      toast.securityAlert(
        'Tài liệu từ Cấp 3 trở lên chỉ duy nhất cho phép xem trực tiếp có xác thực vân tay 2FA, tuyệt đối không được phép tải về máy.',
        { title: 'QUY ĐỊNH BẢO MẬT VĂN THƯ', badge: 'LEVEL-3+' }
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

    toast.info(`Đang tải văn bản ${doc.document_code}...`, {
      title: 'ĐANG XỬ LÝ TỆP',
      badge: 'STREAMING',
      duration: 2500,
    });

    const sanitizedFilename = (doc.original_name || `${doc.document_code}.pdf`).replace(/[\/\\?%*:|"<>]/g, '_');
    const release = await documentsApi.prepareDownload(
      doc.file_id,
      sanitizedFilename,
      undefined,
      signal
    );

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
        activeNav="desk"
        title="Trường Quân Sự Quân Khu 7"
        subtitle="Trung tâm dữ liệu số"
      />

      {/* Main Container */}
      <main className="flex-1 min-w-0 p-3.5 sm:p-5 lg:p-6 xl:p-8 pb-20 max-w-7xl w-full mx-auto space-y-6">
        {/* Top Action & Title Bar */}
        <div data-tour="desk-hero" className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3.5">
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2.5">
              <FileCheck className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              <span>Trung tâm văn bản</span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Tiếp nhận, xử lý, phân loại và lưu trữ văn bản quân sự tuyệt mật & công khai
            </p>
          </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <TourButton area="vanban" />
          <button
            type="button"
            data-tour="desk-proposals"
            onClick={() => {
              loadPendingProposals();
              setProposalsModalOpen(true);
            }}
            className="qk7-ipad-touch-btn px-3.5 py-2.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 font-semibold rounded-lg text-xs flex items-center gap-2 border border-amber-500/30 transition-colors cursor-pointer shrink-0 active:scale-[0.98]"
            title="Xem và xét duyệt các đề xuất chỉnh sửa văn bản"
          >
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span>Đề Xuất Chờ Duyệt</span>
            {pendingProposals.length + ownerWaiting + requestCount > 0 && (
              <span className="px-1.5 py-0.2 bg-amber-500 text-white rounded-full text-[10px] font-bold">
                {pendingProposals.length + ownerWaiting + requestCount}
              </span>
            )}
          </button>

          {canUpload && (
            <button
              type="button"
              data-tour="desk-upload"
              onClick={() => {
                setEditingDoc(null);
                setUploadModalOpen(true);
              }}
              className="qk7-ipad-touch-btn px-4 py-2.5 bg-[#166534] hover:bg-[#15803d] text-white font-semibold rounded-lg text-xs flex items-center gap-2 border border-emerald-600/40 transition-colors cursor-pointer shrink-0 active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" />
              <span>Tiếp Nhận Văn Bản Mới</span>
            </button>
          )}
        </div>
        </div>

        {/* Filters */}
        <DocumentFilters
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedType={selectedType}
          onTypeChange={setSelectedType}
          selectedUnit={selectedUnit}
          onUnitChange={(u) => {
            setSelectedUnit(u);
            setSelectedDepartment('');
          }}
          selectedDepartment={selectedDepartment}
          onDepartmentChange={setSelectedDepartment}
          selectedLevel={selectedLevel}
          onLevelChange={setSelectedLevel}
          dateFrom={dateFrom}
          onDateFromChange={setDateFrom}
          dateTo={dateTo}
          onDateToChange={setDateTo}
          types={meta.types}
          units={meta.units}
          levels={meta.levels}
          totalMatchingCount={documents.length}
          onReset={handleResetFilters}
          onRefresh={loadDocuments}
        />

        {/* Document Table */}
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
          onClearFilters={handleResetFilters}
          onPageChange={setCurrentPage}
          onPreview={(doc) => setPreviewDoc(doc)}
          onDownload={handleDownload}
          onCancelDownload={handleCancelDownload}
          onEdit={(doc) => {
            setEditingDoc(doc);
            setUploadModalOpen(true);
          }}
          onDelete={(doc) => setDeleteConfirmDoc(doc)}
        />
      </main>

      {/* Upload & Edit Modal */}
      <DocumentUploadModal
        open={uploadModalOpen}
        document={editingDoc}
        types={meta.types}
        units={meta.units}
        levels={meta.levels}
        onClose={() => {
          setUploadModalOpen(false);
          setEditingDoc(null);
        }}
        onSave={handleSaveDocument}
        onToast={showToast}
      />

      {/* Preview Modal */}
      <DocumentPreviewModal
        open={Boolean(previewDoc)}
        document={previewDoc}
        userClearanceLevel={user?.clearance_level_id || 1}
        onClose={() => {
          setPreviewDoc(null);
          try {
            if (typeof window !== 'undefined' && window.document.fullscreenElement && window.document.exitFullscreen) {
              window.document.exitFullscreen().catch(() => {});
            }
          } catch (_) {}
        }}
      />

      {/* Pending Proposals Modal */}
      <PendingProposalsModal
        open={proposalsModalOpen}
        module="documents"
        proposals={pendingProposals}
        canApprove={canApproveProposals}
        onClose={closeProposals}
        onRefresh={async () => {
          await loadPendingProposals();
          await loadDocuments();
        }}
      />

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteConfirmDoc)}
        title="Xác Nhận Xóa Văn Bản"
        message={`Bạn có chắc chắn muốn xóa văn bản ${deleteConfirmDoc?.document_code} (${deleteConfirmDoc?.title}) khỏi hệ thống? Thao tác này không thể hoàn tác.`}
        confirmText="Xác nhận xóa"
        confirmVariant="danger"
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteConfirmDoc(null)}
      />
    </div>
  );
};
