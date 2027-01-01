import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Switch } from 'antd';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  ArrowUpDown,
  ArrowUpRight,
  BookOpen,
  Building2,
  CheckCircle2,
  Clock,
  FileCheck2,
  Library,
  Loader2,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { libraryService } from '../../services/libraryService';
import { documentsApi } from '../../services/documentsApi';
import { documentService } from '../../services/documentService';
import { approvalService } from '../../services/approvalService';
import { useAuth } from '../../hooks/useAuth';
import { useApprovalContext } from '../../contexts/ApprovalContext';
import { isUserAdmin } from '../../contexts/AuthContext';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { isApprovalRequired } from '../../utils/approvalUtils';
import { toast } from '../common/Toast';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { SegmentedTabs } from '../common/SegmentedTabs';
import { PaginationBar } from '../common/PaginationBar';
import { TacticalEmptyState } from '../common/TacticalEmptyState';
import { ApprovalDiffModal, DiffProposalData, getInitials } from '../document-desk/ApprovalDiffModal';
import { OwnerReviewSection } from '../document-desk/OwnerReviewSection';
import { LibraryCover } from './LibraryCover';
import type { LibraryCategory } from '../../types/library';

interface LibraryProposalItem extends DiffProposalData {
  file_id: string;
  [key: string]: any;
}

const isLibraryProposal = (p: { file_id?: string }) => /^LIB-/i.test(p.file_id || '');

const isNewUploadProposal = (p: LibraryProposalItem): boolean =>
  p.deleted_reason === 'PENDING_APPROVAL' ||
  Boolean(p.is_new_upload) ||
  Boolean(p.note && p.note.includes('Đăng tải'));

const formatTimestampVi = (iso?: string): string => {
  if (!iso) return 'Vừa gửi';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())} · ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};

// ═══════════════════════════════════════════════════════════════════════════════
// 1. ĐỀ XUẤT CHỜ DUYỆT THƯ VIỆN SỐ (Quản trị > Thư viện số > Đề xuất chờ duyệt)
// ═══════════════════════════════════════════════════════════════════════════════
export const LibraryProposalsAdminPanel: React.FC<{ onCountChange?: (count: number) => void }> = ({
  onCountChange,
}) => {
  const { user, hasPermission } = useAuth();
  const { refresh: refreshApprovalCount } = useApprovalContext();
  const navigate = useNavigate();

  const [proposals, setProposals] = useState<LibraryProposalItem[]>([]);
  const [ownerWaiting, setOwnerWaiting] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'new' | 'edit'>('all');
  const [diffIndex, setDiffIndex] = useState<number | null>(null);
  const [processing, setProcessing] = useState(false);

  const roles = user?.roles || [];
  const canApprove =
    isUserAdmin(user) ||
    roles.includes('ROL-01') ||
    roles.includes('ROL-02') ||
    hasPermission('APPROVAL_VALIDATE');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [propRes, ownerRes] = await Promise.allSettled([
        documentsApi.getPendingProposals(),
        approvalService.awaitingOwner(),
      ]);

      const nextProposals =
        propRes.status === 'fulfilled'
          ? ((propRes.value?.items || []).filter(isLibraryProposal) as LibraryProposalItem[])
          : [];
      const nextOwnerCount =
        ownerRes.status === 'fulfilled'
          ? (ownerRes.value?.items || []).filter(isLibraryProposal).length
          : 0;

      setProposals(nextProposals);
      setOwnerWaiting(nextOwnerCount);
      onCountChange?.(nextProposals.length + nextOwnerCount);
    } catch (err: any) {
      toast.error('Không tải được đề xuất thư viện số: ' + (err?.message || 'Lỗi kết nối'));
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return proposals.filter((p) => {
      const isNew = isNewUploadProposal(p);
      if (kindFilter === 'new' && !isNew) return false;
      if (kindFilter === 'edit' && isNew) return false;
      if (!q) return true;
      return (
        String(p.title || '').toLowerCase().includes(q) ||
        String(p.proposal_id || '').toLowerCase().includes(q) ||
        String(p.document_code || '').toLowerCase().includes(q) ||
        String(p.library_category_name || '').toLowerCase().includes(q) ||
        String(p.requester_name || '').toLowerCase().includes(q) ||
        String(p.requester_unit_name || '').toLowerCase().includes(q)
      );
    });
  }, [proposals, search, kindFilter]);

  const newCount = useMemo(() => proposals.filter(isNewUploadProposal).length, [proposals]);
  const totalWaiting = proposals.length + ownerWaiting;

  const handleApprove = async (proposalId: string, note?: string) => {
    setProcessing(true);
    try {
      const res = await documentService.approveProposal(
        proposalId,
        note?.trim() || 'Chỉ huy / Quản trị viên đã phê duyệt đề xuất thư viện số'
      );
      if ((res as any)?.validated) {
        toast.info(res.message || 'Đã thẩm định — chờ Chỉ huy cấp trên xác nhận');
      } else {
        toast.success(res.message || 'Đã phê duyệt đề xuất tài liệu thư viện thành công');
      }
      setDiffIndex(null);
      await Promise.all([load(), refreshApprovalCount()]);
    } catch (err: any) {
      toast.error('Lỗi phê duyệt: ' + (err?.message || 'Không thể thực thi'));
    } finally {
      setProcessing(false);
    }
  };

  const handleReject = async (proposalId: string, reason: string) => {
    setProcessing(true);
    try {
      const res = await documentService.rejectProposal(proposalId, reason);
      if ((res as any)?.validated) {
        toast.info(res.message || 'Đã ghi nhận đề nghị từ chối — chờ Chỉ huy cấp trên xác nhận');
      } else {
        toast.success(res.message || 'Đã từ chối đề xuất thành công');
      }
      setDiffIndex(null);
      await Promise.all([load(), refreshApprovalCount()]);
    } catch (err: any) {
      toast.error('Lỗi từ chối: ' + (err?.message || 'Không thể thực thi'));
    } finally {
      setProcessing(false);
    }
  };

  const activeDiffProposal =
    diffIndex !== null && filtered[diffIndex] ? filtered[diffIndex] : null;

  return (
    <div className="space-y-4 font-sans">
      {/* Header */}
      <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 border-l-4 border-l-teal-700 dark:border-l-emerald-500 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 flex items-center justify-center shrink-0 text-amber-700 dark:text-amber-400">
              <Clock className="w-5 h-5 stroke-[2]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Đề Xuất Chờ Duyệt Thư Viện Số
                </h2>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums border ${
                    totalWaiting > 0
                      ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30'
                      : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                  }`}
                >
                  {totalWaiting} chờ duyệt
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                Kiểm duyệt tài liệu thư viện đăng tải mới và các đề xuất chỉnh sửa biên mục từ cán bộ, giảng viên.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-stretch sm:self-start lg:self-center shrink-0">
            <button
              type="button"
              onClick={() => load()}
              disabled={loading}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/80 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <RotateCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`} />
              <span>Làm mới</span>
            </button>
            <button
              type="button"
              onClick={() => navigate(ROUTE_PATHS.LIBRARY)}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-400 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Library className="w-3.5 h-3.5" />
              <span>Mở Thư viện số</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Đề xuất chờ người đăng ban đầu xem xét (chỉ lọc LIB-) */}
      <OwnerReviewSection
        filePrefix="LIB-"
        onCount={(n) => {
          setOwnerWaiting(n);
          onCountChange?.(proposals.length + n);
        }}
        onChanged={load}
      />

      {/* Toolbar tìm kiếm & lọc loại đề xuất */}
      <div className="p-2.5 sm:p-3 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên tài liệu, mã đề xuất, thể loại, cán bộ đề xuất..."
            aria-label="Tìm kiếm đề xuất thư viện số"
            className="w-full min-h-[38px] pl-9 pr-8 py-2 bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700/80 rounded-xl text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#166534] dark:focus:border-emerald-500 transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <SegmentedTabs
          ariaLabel="Lọc loại đề xuất thư viện"
          value={kindFilter}
          onChange={setKindFilter}
          items={[
            { value: 'all', label: 'Tất cả', count: proposals.length, activeTone: 'neutral' },
            { value: 'new', label: 'Đăng tải mới', count: newCount, activeTone: 'emerald' },
            { value: 'edit', label: 'Đề xuất sửa', count: proposals.length - newCount, activeTone: 'amber' },
          ]}
        />
      </div>

      {/* Danh sách đề xuất */}
      {loading && proposals.length === 0 ? (
        <div className="p-14 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2.5 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
          <span>Đang tải danh sách đề xuất thư viện số...</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200 dark:border-slate-800 p-6">
          <TacticalEmptyState
            icon={<CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />}
            title={proposals.length === 0 ? 'Không có đề xuất thư viện chờ duyệt' : 'Không tìm thấy đề xuất phù hợp'}
            description={
              proposals.length === 0
                ? 'Toàn bộ tài liệu thư viện đăng tải mới và đề xuất chỉnh sửa biên mục đã được xử lý xong.'
                : 'Thử điều chỉnh từ khóa tìm kiếm hoặc chuyển bộ lọc trạng thái đề xuất.'
            }
            searchQuery={search || undefined}
            onClearFilters={
              search || kindFilter !== 'all'
                ? () => {
                    setSearch('');
                    setKindFilter('all');
                  }
                : undefined
            }
            onRefresh={proposals.length === 0 ? load : undefined}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filtered.map((p, idx) => {
            const isNew = isNewUploadProposal(p);
            const coverUrl = libraryService.proposalCoverUrl(p.proposal_id, p.library_media?.cover_version);

            return (
              <div
                key={p.proposal_id}
                className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 dark:hover:border-emerald-500/40 transition-all shadow-xs hover:shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  <LibraryCover
                    url={coverUrl}
                    authenticated
                    alt={p.title}
                    title={p.title}
                    author={p.signer}
                    categoryName={p.library_category_name}
                    className="w-12 h-16 shrink-0"
                  />

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 tabular-nums border border-slate-200 dark:border-slate-700">
                        {p.proposal_id}
                      </span>
                      {isNew ? (
                        <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/30">
                          <BookOpen className="w-3 h-3" /> Đăng tải mới
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold border border-amber-500/30">
                          <Pencil className="w-3 h-3" /> Đề xuất chỉnh sửa
                        </span>
                      )}
                      {p.library_category_name && (
                        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 font-semibold border border-teal-200 dark:border-teal-500/30">
                          <Tags className="w-3 h-3" />
                          {p.library_category_name}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <Clock className="w-3 h-3" />
                        {formatTimestampVi(p.created_at)}
                      </span>
                    </div>

                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug line-clamp-2">
                      {p.title || p.current_title}
                    </h3>

                    <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300 flex-wrap">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="w-5 h-5 rounded-full bg-emerald-700 bg-gradient-to-br from-[#166534] to-emerald-700 qk7-avatar-white !text-white text-[9px] font-bold flex items-center justify-center shrink-0">
                          <span className="!text-white select-none">{getInitials(p.requester_name)}</span>
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {p.requester_name || p.requester_id}
                        </span>
                        {p.requester_rank && <span className="text-slate-400">· {p.requester_rank}</span>}
                      </div>
                      {(p.requester_unit_name || p.issuing_unit_name) && (
                        <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                          <Building2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          {p.requester_unit_name || p.issuing_unit_name}
                        </span>
                      )}
                    </div>

                    {p.note && (
                      <p className="text-xs italic text-slate-500 dark:text-slate-400 line-clamp-1">
                        “{p.note}”
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setDiffIndex(idx)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#166534] hover:bg-[#14532d] dark:bg-emerald-600 dark:hover:bg-emerald-500 !text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer active:scale-[0.98]"
                  >
                    <FileCheck2 className="w-4 h-4" />
                    <span>{canApprove ? 'Kiểm Duyệt & Đối Chiếu' : 'Xem chi tiết'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ApprovalDiffModal
        open={Boolean(activeDiffProposal)}
        proposal={activeDiffProposal}
        proposals={filtered}
        currentIndex={diffIndex ?? 0}
        onNavigate={(nextIdx) => setDiffIndex(nextIdx)}
        onClose={() => !processing && setDiffIndex(null)}
        onApprove={handleApprove}
        onReject={handleReject}
        isProcessing={processing}
      />
    </div>
  );
};

// ═══════════════════════════════════════════════════════════════════════════════
// 2. DANH MỤC THỂ LOẠI THƯ VIỆN SỐ (Quản trị > Thư viện số > Thể loại)
// ═══════════════════════════════════════════════════════════════════════════════
const EMPTY_CATEGORY_FORM = { name: '', description: '', sort_order: 100, active: true };
const CAT_PAGE_SIZE = 12;

export const LibraryCategoriesAdminPanel: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const navigate = useNavigate();

  const [categories, setCategories] = useState<LibraryCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [sortBy, setSortBy] = useState<'order_asc' | 'name_asc' | 'name_desc' | 'count_desc'>('order_asc');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LibraryCategory | null>(null);
  const [form, setForm] = useState(EMPTY_CATEGORY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LibraryCategory | null>(null);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    try {
      const res = await libraryService.categories();
      setCategories(res.items || []);
    } catch (err: any) {
      toast.error('Lỗi tải thể loại thư viện: ' + (err?.message || 'Không thể kết nối'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, sortBy]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) setModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen, saving]);

  const activeCount = useMemo(() => categories.filter((c) => c.active).length, [categories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = categories.filter((c) => {
      if (statusFilter === 'active' && !c.active) return false;
      if (statusFilter === 'inactive' && c.active) return false;
      if (!q) return true;
      return (
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.description || '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'name_asc') return a.name.localeCompare(b.name, 'vi');
      if (sortBy === 'name_desc') return b.name.localeCompare(a.name, 'vi');
      if (sortBy === 'count_desc') return (b.item_count || 0) - (a.item_count || 0);
      return (a.sort_order ?? 100) - (b.sort_order ?? 100) || a.name.localeCompare(b.name, 'vi');
    });
  }, [categories, search, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / CAT_PAGE_SIZE));
  const pagedItems = useMemo(
    () => filtered.slice((page - 1) * CAT_PAGE_SIZE, page * CAT_PAGE_SIZE),
    [filtered, page]
  );

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_CATEGORY_FORM);
    setModalOpen(true);
  };

  const openEdit = (cat: LibraryCategory) => {
    setEditing(cat);
    setForm({
      name: cat.name || '',
      description: cat.description || '',
      sort_order: cat.sort_order ?? 100,
      active: Boolean(cat.active),
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.warning('Vui lòng nhập tên thể loại thư viện');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        sort_order: Number(form.sort_order) || 100,
        active: form.active,
      };
      const res = editing
        ? await libraryService.updateCategory(editing.category_id, payload)
        : await libraryService.createCategory(payload);
      if (!isApprovalRequired(res)) {
        toast.success(editing ? 'Đã cập nhật thể loại thư viện' : 'Đã thêm thể loại thư viện mới');
      }
      setModalOpen(false);
      await loadCategories();
    } catch (err: any) {
      toast.error(err?.message || 'Không lưu được thể loại');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      const res = await libraryService.deleteCategory(target.category_id);
      if (!isApprovalRequired(res)) {
        toast.success(`Đã xóa thể loại "${target.name}"`);
      }
      await loadCategories();
    } catch (err: any) {
      toast.error(err?.message || 'Không thể xóa thể loại');
    }
  };

  return (
    <div className="space-y-4 font-sans">
      {/* Header */}
      <div data-tour="adm-lcat-head" className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 border-l-4 border-l-[#166534] dark:border-l-emerald-500 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 flex items-center justify-center shrink-0 text-[#166534] dark:text-emerald-400">
              <Tags className="w-5 h-5 stroke-[2]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Danh Mục Thể Loại Thư Viện Số
                </h2>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-bold tabular-nums bg-emerald-50 dark:bg-emerald-500/15 text-[#166534] dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30">
                  {categories.length} thể loại
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                Quản lý nhóm sách, giáo trình quân sự, chuyên khảo, tạp chí và thứ tự hiển thị trên kệ Thư viện số.
              </p>
            </div>
          </div>

          <div data-tour="adm-lcat-actions" className="flex items-center gap-2 self-stretch sm:self-start lg:self-center shrink-0">
            <button
              type="button"
              onClick={loadCategories}
              disabled={loading}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/80 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <RotateCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#166534] dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`} />
              <span>Đồng bộ</span>
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="min-h-[38px] flex-1 sm:flex-none px-4 py-2 bg-[#166534] hover:bg-[#14532d] dark:bg-emerald-600 dark:hover:bg-emerald-500 !text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer shadow-xs shrink-0 active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm thể loại</span>
            </button>
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div data-tour="adm-lcat-filters" className="p-2.5 sm:p-3 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên thể loại hoặc mô tả..."
            aria-label="Tìm kiếm thể loại thư viện số"
            className="w-full min-h-[38px] pl-9 pr-8 py-2 bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700/80 rounded-xl text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#166534] dark:focus:border-emerald-500 transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <SegmentedTabs
            ariaLabel="Lọc theo trạng thái sử dụng"
            value={statusFilter}
            onChange={setStatusFilter}
            items={[
              { value: 'all', label: 'Tất cả', count: categories.length, activeTone: 'neutral' },
              { value: 'active', label: 'Đang dùng', count: activeCount, activeTone: 'emerald' },
              { value: 'inactive', label: 'Ngừng dùng', count: categories.length - activeCount, activeTone: 'amber' },
            ]}
          />

          <div className="relative flex items-center">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              aria-label="Sắp xếp thể loại thư viện"
              className="min-h-[34px] pl-8 pr-3 py-1.5 text-[11px] font-semibold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#166534] dark:focus:border-emerald-500 cursor-pointer"
            >
              <option value="order_asc">Thứ tự hiển thị</option>
              <option value="name_asc">Tên: A → Z</option>
              <option value="name_desc">Tên: Z → A</option>
              <option value="count_desc">Nhiều tài liệu nhất</option>
            </select>
          </div>
        </div>
      </div>

      {/* Table */}
      <div data-tour="adm-lcat-table" className="bg-white dark:bg-[#111827] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300 min-w-[700px]">
            <thead className="bg-slate-50 dark:bg-slate-900/90 text-slate-500 dark:text-slate-400 uppercase text-[11px] border-b border-slate-200 dark:border-slate-800 font-semibold tracking-wider select-none">
              <tr>
                <th className="py-3.5 px-4 w-24 text-center whitespace-nowrap">Thứ tự</th>
                <th className="py-3.5 px-4 w-64 whitespace-nowrap">Tên thể loại</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Mô tả chi tiết</th>
                <th className="py-3.5 px-4 w-36 text-center whitespace-nowrap">Số tài liệu</th>
                <th className="py-3.5 px-4 w-32 text-center whitespace-nowrap">Trạng thái</th>
                <th className="py-3.5 px-4 w-28 text-right whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {loading && categories.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                      Đang tải danh mục thể loại...
                    </span>
                  </td>
                </tr>
              ) : pagedItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6">
                    <TacticalEmptyState
                      icon={<Tags className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />}
                      title={categories.length === 0 ? 'Chưa có thể loại thư viện nào' : 'Không có thể loại phù hợp bộ lọc'}
                      description={
                        categories.length === 0
                          ? 'Bấm nút "Thêm thể loại" ở góc trên để khởi tạo phân loại tài liệu cho Thư viện số.'
                          : 'Thử xóa từ khóa tìm kiếm hoặc chọn bộ lọc "Tất cả".'
                      }
                      searchQuery={search || undefined}
                      onClearFilters={
                        categories.length > 0
                          ? () => {
                              setSearch('');
                              setStatusFilter('all');
                            }
                          : undefined
                      }
                      onRefresh={categories.length === 0 ? loadCategories : undefined}
                    />
                  </td>
                </tr>
              ) : (
                pagedItems.map((cat) => (
                  <tr
                    key={cat.category_id}
                    className="hover:bg-emerald-50/40 dark:hover:bg-emerald-500/10 transition-colors"
                  >
                    <td className="py-3.5 px-4 text-center">
                      <span className="inline-flex items-center justify-center min-w-[36px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold tabular-nums border border-slate-200 dark:border-slate-700">
                        {cat.sort_order}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-bold text-slate-900 dark:text-white">
                      {cat.name}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                      {cat.description ? (
                        <span className="line-clamp-2">{cat.description}</span>
                      ) : (
                        <span className="italic text-slate-400">Chưa có mô tả</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      {cat.item_count > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`${ROUTE_PATHS.LIBRARY}?category=${encodeURIComponent(cat.category_id)}`)
                          }
                          title={`Mở ${cat.item_count} tài liệu thuộc thể loại ${cat.name}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[28px] qk7-ipad-touch-btn rounded-full bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-bold tabular-nums border border-emerald-200 dark:border-emerald-500/30 transition cursor-pointer"
                        >
                          <span>{cat.item_count}</span>
                          <span className="font-medium">tài liệu</span>
                        </button>
                      ) : (
                        <span className="text-slate-400 tabular-nums">0 tài liệu</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center whitespace-nowrap">
                      {cat.active ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                          Đang dùng
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                          Ngừng dùng
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(cat)}
                          title={`Sửa thể loại ${cat.name}`}
                          aria-label={`Sửa thể loại ${cat.name}`}
                          className="p-2 qk7-ipad-action-icon rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-600 hover:text-emerald-800 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-emerald-500/20 dark:hover:text-emerald-300 transition cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(cat)}
                          title={`Xóa thể loại ${cat.name}`}
                          aria-label={`Xóa thể loại ${cat.name}`}
                          className="p-2 qk7-ipad-action-icon rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200/70 dark:bg-rose-950/50 dark:hover:bg-rose-900/70 dark:text-rose-400 dark:border-transparent transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="tabular-nums">
              Hiển thị {(page - 1) * CAT_PAGE_SIZE + 1}–{Math.min(page * CAT_PAGE_SIZE, filtered.length)} / {filtered.length} thể loại
            </span>
            <PaginationBar
              currentPage={page}
              totalPages={totalPages}
              onPageChange={setPage}
              ariaLabel="Phân trang danh mục thể loại thư viện"
            />
          </div>
        )}
      </div>

      {/* Modal Thêm / Sửa Thể loại (đồng bộ Light trắng mờ / Dark tối mờ) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {modalOpen && (
              <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 font-sans">
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => !saving && setModalOpen(false)}
                  className="fixed inset-0 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md cursor-pointer transition-colors duration-200"
                />
                <motion.form data-tour="adm-lcat-form"
                  onSubmit={handleSave}
                  initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.96, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
                  onClick={(e) => e.stopPropagation()}
                  className="relative z-10 w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-[0_24px_64px_-12px_rgba(15,23,42,0.18)] dark:shadow-2xl overflow-hidden"
                >
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/60 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center text-[#166534] dark:text-emerald-400">
                        <Tags className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                          {editing ? 'Chỉnh Sửa Thể Loại Thư Viện' : 'Thêm Thể Loại Thư Viện Mới'}
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Phân loại tài liệu hiển thị trên kệ Thư viện số
                        </p>
                      </div>
                    </div>
                    <button data-tour="adm-lcat-close"
                      type="button"
                      onClick={() => !saving && setModalOpen(false)}
                      className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-5 space-y-4 text-xs sm:text-sm">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                          Tên thể loại <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={150}
                          value={form.name}
                          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                          placeholder="Ví dụ: Giáo trình quân sự..."
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-[#166534]"
                          autoFocus
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                          Thứ tự hiển thị
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          value={form.sort_order}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, sort_order: Number(e.target.value) || 0 }))
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-[#166534]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                        Mô tả (không bắt buộc)
                      </label>
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={form.description}
                        onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                        placeholder="Mô tả ngắn phạm vi tài liệu thuộc thể loại này..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-[#166534]"
                      />
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800">
                      <div>
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          Trạng thái sử dụng
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Thể loại đang dùng sẽ hiển thị cho cán bộ lựa chọn khi biên mục.
                        </div>
                      </div>
                      <Switch
                        checked={form.active}
                        onChange={(checked) => setForm((f) => ({ ...f, active: checked }))}
                      />
                    </div>
                  </div>

                  <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-950/80 flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setModalOpen(false)}
                      disabled={saving}
                      className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="min-h-[40px] px-5 py-2 rounded-xl bg-[#166534] hover:bg-[#14532d] dark:bg-emerald-600 dark:hover:bg-emerald-500 !text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50"
                    >
                      {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{editing ? 'Lưu thay đổi' : 'Thêm thể loại'}</span>
                    </button>
                  </div>
                </motion.form>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xóa thể loại thư viện?"
        message={
          deleteTarget
            ? `Bạn muốn xóa thể loại "${deleteTarget.name}"? Chỉ xóa được khi thể loại chưa có tài liệu gắn kết.`
            : ''
        }
        confirmText="Xóa thể loại"
        confirmVariant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
