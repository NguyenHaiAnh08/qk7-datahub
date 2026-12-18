import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  FileText,
  Info,
  KeyRound,
  Loader2,
  Lock,
  RotateCcw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { ApprovalRequest } from '../../services/approvalService';
import { getInitials } from './ApprovalDiffModal';

export interface ApprovalTargetMeta {
  kind: 'document' | 'user' | 'role' | 'unit';
  id: string;
  redacted?: boolean;
  document_code?: string;
  title?: string;
  subtitle?: string;
  signer?: string;
  issued_date?: string;
  security_level_id?: number;
  security_level_name?: string;
  issuing_unit_name?: string;
}

export type EnrichedApprovalRequest = ApprovalRequest & {
  requester_position?: string;
  requester_unit_id?: string;
  requester_unit_name?: string;
  required_permission_name?: string;
  required_permission_code?: string;
  target_meta?: ApprovalTargetMeta;
};

export interface StandardApprovalModalProps {
  request: EnrichedApprovalRequest | null;
  onClose: () => void;
  onApprove: (approveNote?: string) => Promise<void>;
  onReject: () => Promise<void>;
  rejectNote: string;
  onRejectNoteChange: (val: string) => void;
  actionInputMode: 'idle' | 'reject' | 'explain';
  onActionInputModeChange: (mode: 'idle' | 'reject' | 'explain') => void;
  isProcessing: boolean;
  isSelfRequest: boolean;
  blockSelfApprove: boolean;
  isDelegate: boolean;
  formatActionLabel: (method: string, path: string) => string;
  formatPermissionLabel: (permCode: string) => string;
}

type RiskTone = 'rose' | 'amber' | 'emerald' | 'sky' | 'teal';

interface RequestProfile {
  isPin: boolean;
  tone: RiskTone;
  categoryLabel: string;
  headline: string;
  consequenceTitle: string;
  consequenceText: string;
  targetIdChip?: string;
  icon: 'pin' | 'purge' | 'trash' | 'restore' | 'view' | 'delete' | 'shield';
}

const TONE_CLASSES: Record<
  RiskTone,
  {
    topBar: string;
    iconBox: string;
    badge: string;
    impactBox: string;
    impactTitle: string;
  }
> = {
  rose: {
    topBar: 'bg-gradient-to-r from-rose-600 via-red-500 to-amber-500',
    iconBox: 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400',
    badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/35',
    impactBox: 'bg-rose-50/75 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/60 text-rose-900 dark:text-rose-200',
    impactTitle: 'text-rose-700 dark:text-rose-300',
  },
  amber: {
    topBar: 'bg-gradient-to-r from-amber-500 via-orange-400 to-emerald-600',
    iconBox: 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400',
    badge: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35',
    impactBox: 'bg-amber-50/80 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/60 text-amber-950 dark:text-amber-200',
    impactTitle: 'text-amber-800 dark:text-amber-300',
  },
  emerald: {
    topBar: 'bg-gradient-to-r from-emerald-700 via-emerald-500 to-teal-500',
    iconBox: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/35',
    impactBox: 'bg-emerald-50/75 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60 text-emerald-950 dark:text-emerald-200',
    impactTitle: 'text-emerald-700 dark:text-emerald-300',
  },
  sky: {
    topBar: 'bg-gradient-to-r from-sky-600 via-cyan-500 to-teal-500',
    iconBox: 'bg-sky-500/10 border-sky-500/30 text-sky-600 dark:text-sky-400',
    badge: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/35',
    impactBox: 'bg-sky-50/75 dark:bg-sky-950/25 border-sky-200 dark:border-sky-800/60 text-sky-950 dark:text-sky-200',
    impactTitle: 'text-sky-700 dark:text-sky-300',
  },
  teal: {
    topBar: 'bg-gradient-to-r from-[#166534] via-emerald-600 to-teal-500',
    iconBox: 'bg-teal-500/10 border-teal-500/30 text-teal-600 dark:text-teal-400',
    badge: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/35',
    impactBox: 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200',
    impactTitle: 'text-slate-700 dark:text-slate-300',
  },
};

const PAYLOAD_FIELD_LABELS: Record<string, string> = {
  reason: 'Lý do thực hiện',
  deleted_reason: 'Lý do gỡ bỏ',
  note: 'Ghi chú kèm theo',
  full_name: 'Họ và tên',
  username: 'Tên đăng nhập',
  rank: 'Cấp bậc',
  position: 'Chức vụ',
  unit_id: 'Mã đơn vị',
  role_id: 'Mã vai trò',
  role_ids: 'Danh sách vai trò',
  roles: 'Vai trò phân quyền',
  permission_ids: 'Danh sách quyền',
  permissions: 'Quyền chi tiết',
  clearance_level_id: 'Mức độ mật tài khoản',
  security_level_id: 'Cấp độ mật tài liệu',
  status: 'Trạng thái mới',
  name: 'Tên đối tượng',
  description: 'Mô tả chi tiết',
  code: 'Mã định danh',
  lecture_id: 'Mã bài giảng số',
  is_active: 'Kích hoạt hoạt động',
};

const SENSITIVE_KEYS = new Set(['password', 'new_password', 'pin', 'pin_code', 'token', 'secret', 'password_hash']);

const APPROVE_QUICK_NOTES = [
  'Đồng ý thực thi theo đề nghị',
  'Đã rà soát hồ sơ hợp lệ',
  'Thực hiện đúng thẩm quyền đơn vị',
];

const REJECT_QUICK_REASONS = [
  'Chưa đủ căn cứ để phê duyệt',
  'Sai đối tượng hoặc đơn vị quản lý',
  'Vui lòng bổ sung thêm lý do chi tiết',
];

function getSecurityBadgeClass(level?: number): string {
  switch (Number(level || 1)) {
    case 5:
      return 'bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-700/60';
    case 4:
      return 'bg-orange-50 text-orange-800 border-orange-300 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-700/60';
    case 3:
      return 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700/60';
    case 2:
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function formatRelativeTimeVi(iso?: string): string {
  if (!iso) return 'Vừa xong';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Vừa gửi';
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} giờ trước`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} ngày trước`;
}

function formatExactTimeVi(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())} · ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function describeApprovalRequest(
  req: EnrichedApprovalRequest,
  formatActionLabel: (method: string, path: string) => string
): RequestProfile {
  const method = String(req.http_method || '').toUpperCase();
  const path = String(req.http_path || '').split('?')[0].replace(/\/+$/, '');
  const isPin =
    path.includes('/pin') ||
    req.required_permission === 'PIN_GENERATE' ||
    req.required_permission === 'PERM-USR-08';

  const idMatch = path.match(/\/([^/]+?)(?:\/(?:restore|purge|roles|permissions|unlock))?$/i);
  const extractedId =
    req.target_meta?.id ||
    (idMatch && !['users', 'roles', 'units', 'documents', 'library', 'sessions', 'pin'].includes(idMatch[1].toLowerCase())
      ? idMatch[1]
      : undefined);

  if (isPin) {
    return {
      isPin: true,
      tone: 'amber',
      categoryLabel: 'Bảo mật 2FA · Mã PIN',
      headline: 'Cấp mới hoặc xác nhận mã PIN truy cập văn kiện mật',
      consequenceTitle: 'Quy tắc cấp phát bảo mật',
      consequenceText:
        'Chưa có mã hoặc mã cũ không giải mã được thì cấp mã mới (6 chữ số, mã hóa AES-256-GCM); nếu mã hiện hành còn hợp lệ thì giữ nguyên.',
      targetIdChip: req.requester_id,
      icon: 'pin',
    };
  }

  if (method === 'DELETE' && path.includes('/purge')) {
    const isLib = path.includes('/library');
    return {
      isPin: false,
      tone: 'rose',
      categoryLabel: 'Cảnh báo cao · Xóa vĩnh viễn',
      headline: isLib ? 'Xóa vĩnh viễn tài liệu khỏi Thư viện số' : 'Xóa vĩnh viễn văn bản khỏi hệ thống',
      consequenceTitle: 'Hành động không thể hoàn tác',
      consequenceText:
        'Sau khi phê duyệt, bản ghi và tệp PDF vật lý đính kèm sẽ bị hủy vĩnh viễn khỏi cơ sở dữ liệu và không thể khôi phục.',
      targetIdChip: extractedId,
      icon: 'purge',
    };
  }

  if (method === 'DELETE' && /^\/api\/(?:documents|library)\/[^/]+$/i.test(path)) {
    const isLib = path.includes('/library');
    return {
      isPin: false,
      tone: 'amber',
      categoryLabel: 'Chuyển Thùng rác · Có thể khôi phục',
      headline: isLib ? 'Xóa tạm tài liệu thư viện' : 'Xóa tạm văn bản vào Thùng rác',
      consequenceTitle: 'Tác động khi phê duyệt',
      consequenceText: isLib
        ? 'Tài liệu sẽ được chuyển vào Thùng rác thư viện và tạm ẩn khỏi danh sách đọc chung. Quản trị viên / Chỉ huy có thể khôi phục lại.'
        : 'Văn bản sẽ được chuyển vào Thùng rác (xóa mềm) và tạm ẩn khỏi danh sách tra cứu. Quản trị viên hoặc Chỉ huy vẫn có thể khôi phục lại khi cần.',
      targetIdChip: extractedId,
      icon: 'trash',
    };
  }

  if (path.includes('/restore')) {
    const isLib = path.includes('/library');
    return {
      isPin: false,
      tone: 'emerald',
      categoryLabel: 'Khôi phục dữ liệu',
      headline: isLib ? 'Khôi phục tài liệu từ Thùng rác' : 'Khôi phục văn bản từ Thùng rác',
      consequenceTitle: 'Tác động khi phê duyệt',
      consequenceText:
        'Đối tượng sẽ được đưa trở lại trạng thái hoạt động bình thường cùng nguyên trạng phân cấp bảo mật và đơn vị quản lý.',
      targetIdChip: extractedId,
      icon: 'restore',
    };
  }

  if (method === 'GET') {
    return {
      isPin: false,
      tone: 'sky',
      categoryLabel: 'Mở khóa tra cứu tạm thời',
      headline: formatActionLabel(req.http_method, req.http_path),
      consequenceTitle: 'Phạm vi cấp quyền tạm thời',
      consequenceText:
        'Cán bộ yêu cầu sẽ được mở khóa quyền truy cập đối với phân hệ đang bảo vệ trong thời hạn hiệu lực do hệ thống quy định.',
      targetIdChip: extractedId,
      icon: 'view',
    };
  }

  if (method === 'DELETE') {
    return {
      isPin: false,
      tone: 'rose',
      categoryLabel: 'Tác vụ hủy / gỡ bỏ',
      headline: formatActionLabel(req.http_method, req.http_path),
      consequenceTitle: 'Lưu ý trước khi thực thi',
      consequenceText: path.includes('/sessions')
        ? 'Phiên làm việc mục tiêu sẽ bị ngắt kết nối ngay lập tức và yêu cầu người dùng đăng nhập lại.'
        : 'Thao tác gỡ bỏ sẽ có hiệu lực ngay sau khi phê duyệt và ghi nhận đầy đủ vào nhật ký kiểm toán an ninh.',
      targetIdChip: extractedId,
      icon: 'delete',
    };
  }

  return {
    isPin: false,
    tone: 'teal',
    categoryLabel: 'Tác vụ quản trị phân cấp',
    headline: formatActionLabel(req.http_method, req.http_path),
    consequenceTitle: 'Cơ chế thực thi tự động',
    consequenceText:
      'Sau khi bạn phê duyệt, hệ thống sẽ thực thi chính xác yêu cầu gốc một lần duy nhất dưới cơ chế khóa bảo vệ 4 mắt.',
    targetIdChip: extractedId,
    icon: 'shield',
  };
}

function parseBodyEntries(rawBody?: string | null): Array<{ key: string; label: string; value: string; masked?: boolean }> {
  if (!rawBody || !rawBody.trim()) return [];
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const entries: Array<{ key: string; label: string; value: string; masked?: boolean }> = [];
    for (const [key, val] of Object.entries(parsed)) {
      if (val === undefined || val === null || val === '') continue;
      const lower = key.toLowerCase();
      if (SENSITIVE_KEYS.has(lower)) {
        entries.push({ key, label: PAYLOAD_FIELD_LABELS[key] || key, value: '•••••• (Đã ẩn)', masked: true });
        continue;
      }
      let formatted = '';
      if (Array.isArray(val)) {
        formatted = val.length > 0 ? val.join(', ') : '(Trống)';
      } else if (typeof val === 'boolean') {
        formatted = val ? 'Có' : 'Không';
      } else if (typeof val === 'object') {
        formatted = JSON.stringify(val);
      } else {
        formatted = String(val);
      }
      entries.push({
        key,
        label: PAYLOAD_FIELD_LABELS[key] || key,
        value: formatted,
      });
    }
    return entries;
  } catch {
    return [];
  }
}

export const StandardApprovalModal: React.FC<StandardApprovalModalProps> = ({
  request,
  onClose,
  onApprove,
  onReject,
  rejectNote,
  onRejectNoteChange,
  actionInputMode,
  onActionInputModeChange,
  isProcessing,
  isSelfRequest,
  blockSelfApprove,
  isDelegate,
  formatActionLabel,
  formatPermissionLabel,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [approveNote, setApproveNote] = useState('');
  const [showTechDetails, setShowTechDetails] = useState(false);

  // Reset ghi chú nội bộ mỗi khi chuyển sang yêu cầu khác
  useEffect(() => {
    setApproveNote('');
    setShowTechDetails(false);
  }, [request?.request_id]);

  // Hỗ trợ phím Esc để đóng nhanh
  useEffect(() => {
    if (!request) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [request, isProcessing, onClose]);

  const profile = useMemo(
    () => (request ? describeApprovalRequest(request, formatActionLabel) : null),
    [request, formatActionLabel]
  );

  const bodyEntries = useMemo(
    () => (request ? parseBodyEntries(request.http_body) : []),
    [request]
  );

  if (!request || !profile) {
    return <AnimatePresence>{null}</AnimatePresence>;
  }

  const tone = TONE_CLASSES[profile.tone];
  const rawPermLabel = formatPermissionLabel(request.required_permission_code || request.required_permission);
  const permissionText =
    request.required_permission_name ||
    (request.required_permission === 'PERM-USR-08'
      ? 'Cấp mã PIN bảo mật'
      : /^PERM-[A-Z]+-\d+$/i.test(rawPermLabel)
      ? `${profile.headline} (${rawPermLabel})`
      : rawPermLabel);
  const meta = request.target_meta;
  const requesterUnit = request.requester_unit_name || request.requester_unit_id || 'Đơn vị trực thuộc QK7';
  const requesterRoleLine = [request.requester_rank, request.requester_position].filter(Boolean).join(' · ') || 'Cán bộ / Quân nhân';

  const renderHeaderIcon = () => {
    switch (profile.icon) {
      case 'pin':
        return <KeyRound className="w-5 h-5" />;
      case 'purge':
      case 'delete':
        return <ShieldAlert className="w-5 h-5" />;
      case 'trash':
        return <Trash2 className="w-5 h-5" />;
      case 'restore':
        return <RotateCcw className="w-5 h-5" />;
      case 'view':
        return <Eye className="w-5 h-5" />;
      default:
        return <ShieldCheck className="w-5 h-5" />;
    }
  };

  const hasValidated = Boolean(request.validated_by);

  return createPortal(
    <AnimatePresence>
      <div key={request.request_id} className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 font-sans">
        {/* Nền mờ */}
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={() => !isProcessing && onClose()}
          className="fixed inset-0 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md cursor-pointer transition-colors duration-200"
        />

        {/* Hộp thoại chính */}
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.97, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="std-approval-modal-title"
          className="relative z-10 w-full max-w-3xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-[0_24px_64px_-12px_rgba(15,23,42,0.18)] dark:shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Dải nhấn sắc thái phân loại tác vụ */}
          <div className={`h-1.5 w-full shrink-0 ${tone.topBar}`} />

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* 1. STICKY HEADER                                               */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 backdrop-blur-md flex items-start sm:items-center justify-between gap-3 shrink-0">
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <div className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 shadow-xs ${tone.iconBox}`}>
                {renderHeaderIcon()}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3
                    id="std-approval-modal-title"
                    className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight"
                  >
                    Kiểm Duyệt Yêu Cầu
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold tabular-nums border border-slate-300/80 dark:border-slate-700">
                    {request.request_id}
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${tone.badge}`}>
                    {profile.categoryLabel}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 mt-1 flex-wrap">
                  <span>Phê duyệt tác vụ phân cấp & kiểm soát an toàn dữ liệu</span>
                  <span className="hidden sm:inline text-slate-300 dark:text-slate-700">•</span>
                  <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    {formatRelativeTimeVi(request.created_at)} ({formatExactTimeVi(request.created_at)})
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={isProcessing}
              aria-label="Đóng hộp thoại kiểm duyệt"
              title="Đóng (Esc)"
              className="min-w-[40px] min-h-[40px] rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center transition cursor-pointer disabled:opacity-50 shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* 2. SCROLLABLE CONTENT                                          */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          <div className="p-5 sm:p-6 space-y-4 overflow-y-auto text-xs sm:text-sm">
            {/* Cảnh báo khóa nguyên tắc 4 mắt nếu tự duyệt yêu cầu của mình */}
            {blockSelfApprove && (
              <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 flex items-start gap-2.5">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="text-xs leading-relaxed">
                  <span className="font-bold block">Nguyên tắc kiểm soát 4 mắt:</span>
                  Đây là yêu cầu do chính bạn khởi tạo. Hệ thống không cho phép tự phê duyệt tác vụ của bản thân.
                </div>
              </div>
            )}

            {/* Thông báo thẩm định từ bước trước (nếu có) */}
            {request.status === 'PENDING' && hasValidated && (
              <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 text-sky-800 dark:text-sky-200 flex items-start gap-2.5">
                <UserCheck className="w-4 h-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
                <div className="text-xs leading-relaxed">
                  <span className="font-bold">
                    Đã được {request.validated_by_name || request.validated_by} thẩm định (
                    {request.validate_decision === 'REJECT' ? 'đề nghị từ chối' : 'đề nghị phê duyệt'})
                  </span>
                  {request.validate_note ? ` — "${request.validate_note}"` : ''} · Hiện chờ Chỉ huy cấp trên xác nhận quyết định cuối cùng.
                </div>
              </div>
            )}

            {/* LƯỚI BỐI CẢNH QUÂN NHÂN & TIẾN TRÌNH PHÊ DUYỆT */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Cột trái: Hồ sơ Cán bộ yêu cầu */}
              <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 flex flex-col justify-between gap-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2.5">
                    Cán bộ đề xuất
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-full bg-emerald-700 bg-gradient-to-br from-[#166534] to-emerald-700 !text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-xs ring-2 ring-emerald-500/20">
                      <span className="!text-white select-none">
                        {getInitials(request.requester_name)}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {request.requester_name || request.requester_id}
                        </span>
                        {isSelfRequest && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
                            Của bạn
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        Mã quân nhân: <span className="font-semibold text-slate-700 dark:text-slate-300">{request.requester_id}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2.5 border-t border-slate-200/80 dark:border-slate-800 text-xs">
                  <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <Shield className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="truncate">{requesterRoleLine}</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <Building2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="truncate">{requesterUnit}</span>
                  </div>
                </div>
              </div>

              {/* Cột phải: Tiến trình 3 bước & Quyền khóa bảo vệ */}
              <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 flex flex-col justify-between gap-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-3">
                    Luồng phê duyệt phân cấp
                  </div>

                  {/* Stepper 3 bước gọn, dễ quét */}
                  <div className="grid grid-cols-3 gap-2 relative">
                    {/* Bước 1 */}
                    <div className="flex flex-col items-start gap-1">
                      <div className="flex items-center gap-1.5 w-full">
                        <span className="w-6 h-6 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        </span>
                        <div className="h-0.5 flex-1 bg-emerald-500/50 rounded-full" />
                      </div>
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 mt-1">
                        1. Gửi yêu cầu
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatRelativeTimeVi(request.created_at)}
                      </span>
                    </div>

                    {/* Bước 2 */}
                    <div className="flex flex-col items-start gap-1">
                      <div className="flex items-center gap-1.5 w-full">
                        {hasValidated ? (
                          <span className="w-6 h-6 rounded-full bg-sky-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          </span>
                        ) : isDelegate && !profile.isPin ? (
                          <span className="w-6 h-6 rounded-full bg-amber-500 text-white font-bold text-[11px] flex items-center justify-center shrink-0 ring-4 ring-amber-500/20">
                            2
                          </span>
                        ) : (
                          <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-bold text-[11px] flex items-center justify-center shrink-0">
                            2
                          </span>
                        )}
                        <div className={`h-0.5 flex-1 rounded-full ${hasValidated ? 'bg-emerald-500/50' : 'bg-slate-200 dark:bg-slate-800'}`} />
                      </div>
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 mt-1">
                        2. Thẩm định
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-full">
                        {hasValidated
                          ? request.validated_by_name || 'Đã thẩm định'
                          : profile.isPin
                          ? 'Cấp trực tiếp'
                          : isDelegate
                          ? 'Bước hiện tại của bạn'
                          : 'Duyệt thẳng'}
                      </span>
                    </div>

                    {/* Bước 3 */}
                    <div className="flex flex-col items-start gap-1">
                      <div className="flex items-center gap-1.5 w-full">
                        <span
                          className={`w-6 h-6 rounded-full font-bold text-[11px] flex items-center justify-center shrink-0 ${
                            !isDelegate || profile.isPin
                              ? 'bg-[#166534] text-white ring-4 ring-emerald-500/20'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          3
                        </span>
                      </div>
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 mt-1">
                        {profile.isPin ? '3. Cấp mã PIN' : '3. Duyệt & Thực thi'}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {isDelegate && !profile.isPin ? 'Chờ Chỉ huy chốt' : 'Chờ bạn quyết định'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Dải khóa bảo vệ */}
                <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Khóa bảo vệ áp dụng:</span>
                  </span>
                  <span className="px-2.5 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200">
                    {permissionText}
                  </span>
                </div>
              </div>
            </div>

            {/* ═══════════════════════════════════════════════════════════════ */}
            {/* TÁC VỤ & ĐỐI TƯỢNG TÁC ĐỘNG                                   */}
            {/* ═══════════════════════════════════════════════════════════════ */}
            {profile.isPin ? (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-gradient-to-br from-amber-50/90 to-white dark:from-amber-950/25 dark:to-slate-900 p-4 sm:p-5 space-y-4">
                <div className="flex items-start gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-amber-100 dark:bg-amber-500/20 border border-amber-300/70 dark:border-amber-600/40 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      {profile.headline}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                      Quân nhân{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {request.requester_name} ({request.requester_id})
                      </strong>{' '}
                      đề nghị cấp mã PIN xác thực 2FA phục vụ truy xuất văn kiện từ Cấp 3 đến Cấp 5.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-amber-200/70 dark:border-amber-800/50">
                    <span className="font-bold text-amber-800 dark:text-amber-300 block mb-1">1. Chưa có / Lỗi giải mã</span>
                    <span className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      Hệ thống tự sinh mã PIN 6 số mới, lưu mã hóa AES-256-GCM và vô hiệu hóa mã cũ.
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-amber-200/70 dark:border-amber-800/50">
                    <span className="font-bold text-amber-800 dark:text-amber-300 block mb-1">2. Đã có PIN hợp lệ</span>
                    <span className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      Giữ nguyên mã hiện hành để không làm gián đoạn xác thực của quân nhân.
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-amber-200/70 dark:border-amber-800/50">
                    <span className="font-bold text-amber-800 dark:text-amber-300 block mb-1">3. Riêng tư tuyệt đối</span>
                    <span className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      Mã PIN không hiển thị tại đây; quân nhân quét vân tay để tự xem lại.
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5 shadow-xs">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Nội dung tác vụ cần duyệt
                    </div>
                    <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white mt-0.5">
                      {profile.headline}
                    </h4>
                  </div>
                  {profile.targetIdChip && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold tabular-nums border border-slate-200 dark:border-slate-700">
                      Mã đối tượng: {profile.targetIdChip}
                    </span>
                  )}
                </div>

                {/* Chi tiết đối tượng (Văn bản / Tài khoản / Vai trò / Đơn vị) nếu Backend làm giàu */}
                {meta && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800">
                    {meta.kind === 'document' && meta.redacted ? (
                      <div className="flex items-center gap-2.5 text-xs text-amber-700 dark:text-amber-300">
                        <Lock className="w-4 h-4 shrink-0" />
                        <span>
                          Hồ sơ <strong className="tabular-nums">{meta.id}</strong> có độ mật Cấp {meta.security_level_id} — nội dung chi tiết được ẩn theo phân cấp tài khoản.
                        </span>
                      </div>
                    ) : meta.kind === 'document' ? (
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-slate-900 dark:text-white leading-snug">
                                {meta.title || request.doc_title || `Văn bản ${meta.id}`}
                              </div>
                              {(meta.document_code || request.document_code) && (
                                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                                  Số ký hiệu: <strong className="text-slate-700 dark:text-slate-200">{meta.document_code || request.document_code}</strong>
                                </div>
                              )}
                            </div>
                          </div>
                          {meta.security_level_name && (
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${getSecurityBadgeClass(meta.security_level_id)}`}>
                              Cấp {meta.security_level_id} · {meta.security_level_name}
                            </span>
                          )}
                        </div>
                        {(meta.issuing_unit_name || meta.signer) && (
                          <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 flex-wrap">
                            {meta.issuing_unit_name && (
                              <span>Đơn vị ban hành: <strong className="text-slate-700 dark:text-slate-300">{meta.issuing_unit_name}</strong></span>
                            )}
                            {meta.signer && (
                              <span>Người ký: <strong className="text-slate-700 dark:text-slate-300">{meta.signer}</strong></span>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2.5">
                        <Users className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                        <div className="text-xs">
                          <span className="font-bold text-slate-900 dark:text-white">{meta.title || meta.id}</span>
                          {meta.subtitle && <span className="text-slate-500 dark:text-slate-400 ml-2">({meta.subtitle})</span>}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Thông báo hệ quả khi phê duyệt */}
                <div className={`p-3 rounded-xl border flex items-start gap-2.5 text-xs ${tone.impactBox}`}>
                  {profile.tone === 'rose' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <div className="leading-relaxed">
                    <span className={`font-bold ${tone.impactTitle}`}>{profile.consequenceTitle}: </span>
                    <span>{profile.consequenceText}</span>
                  </div>
                </div>

                {/* Dữ liệu tham số gửi kèm (nếu có JSON body hữu ích) */}
                {bodyEntries.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Thông tin dữ liệu thay đổi
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {bodyEntries.map((entry) => (
                        <div key={entry.key} className="px-3.5 py-2 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-3 text-xs">
                          <span className="font-semibold text-slate-500 dark:text-slate-400">{entry.label}</span>
                          <span className={`sm:col-span-2 break-words ${entry.masked ? 'italic text-slate-400' : 'font-medium text-slate-800 dark:text-slate-200'}`}>
                            {entry.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Chi tiết kỹ thuật API thu gọn (chỉ mở khi cần đối chiếu) */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowTechDetails((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer transition"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    <span>{showTechDetails ? 'Ẩn thông số kỹ thuật lệnh gọi' : 'Xem thông số kỹ thuật lệnh gọi'}</span>
                    {showTechDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                  {showTechDetails && (
                    <div className="mt-2 p-2.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 space-y-1 tabular-nums">
                      <div>
                        <span className="font-bold text-slate-700 dark:text-slate-300">Endpoint:</span>{' '}
                        {request.http_method} {request.http_path}
                      </div>
                      <div>
                        <span className="font-bold text-slate-700 dark:text-slate-300">Mã quyền khóa:</span>{' '}
                        {request.required_permission}
                        {request.required_permission_code ? ` (${request.required_permission_code})` : ''}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* LÝ DO ĐỀ XUẤT TỪ NGƯỜI YÊU CẦU */}
            {request.request_reason && (
              <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/50">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 mb-1">
                  Lý do từ người yêu cầu
                </div>
                <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 italic leading-relaxed">
                  "{request.request_reason}"
                </p>
              </div>
            )}

            {/* GHI CHÚ PHÊ DUYỆT TÙY CHỌN (KHI ĐANG Ở CHẾ ĐỘ XEM XÉT) */}
            {actionInputMode === 'idle' && !blockSelfApprove && (
              <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label
                    htmlFor="std-approval-note"
                    className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Ghi chú phê duyệt (không bắt buộc)</span>
                  </label>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    Lưu vết vào nhật ký kiểm duyệt
                  </span>
                </div>
                <input
                  id="std-approval-note"
                  type="text"
                  value={approveNote}
                  onChange={(e) => setApproveNote(e.target.value)}
                  disabled={isProcessing}
                  maxLength={300}
                  placeholder="Nhập ý kiến chỉ đạo hoặc ghi chú khi duyệt (bỏ trống nếu không cần)..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/40 focus:border-emerald-600 disabled:opacity-50"
                />
                <div className="flex items-center gap-1.5 flex-wrap">
                  {APPROVE_QUICK_NOTES.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={isProcessing}
                      onClick={() => setApproveNote(chip)}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500/50 hover:text-emerald-700 dark:hover:text-emerald-300 transition cursor-pointer disabled:opacity-50"
                    >
                      + {chip}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* KHUNG NHẬP LÝ DO TỪ CHỐI (BẮT BUỘC) */}
            {actionInputMode === 'reject' && (
              <div className="p-4 rounded-xl bg-rose-50/90 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800/70 space-y-2.5">
                <label
                  htmlFor="std-reject-reason"
                  className="block text-xs font-bold text-rose-800 dark:text-rose-300"
                >
                  Lý do từ chối yêu cầu (Bắt buộc):
                </label>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {REJECT_QUICK_REASONS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={isProcessing}
                      onClick={() => onRejectNoteChange(chip)}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 transition cursor-pointer disabled:opacity-50"
                    >
                      + {chip}
                    </button>
                  ))}
                </div>
                <textarea
                  id="std-reject-reason"
                  value={rejectNote}
                  onChange={(e) => onRejectNoteChange(e.target.value)}
                  placeholder="Nêu rõ lý do chưa chấp thuận để thông báo cho cán bộ yêu cầu..."
                  className="w-full p-3 border border-rose-300 dark:border-rose-700 rounded-xl bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50"
                  rows={2}
                  autoFocus
                  disabled={isProcessing}
                />
              </div>
            )}
          </div>

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* 3. STICKY FOOTER ACTION BAR                                    */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-950/85 backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
              {blockSelfApprove
                ? 'Yêu cầu của chính bạn chỉ có Chỉ huy cấp trên hoặc Admin xử lý.'
                : actionInputMode === 'reject'
                ? 'Lý do từ chối sẽ được gửi trực tiếp về hàng đợi của người đề xuất.'
                : 'Nhấn Esc hoặc dấu × để đóng mà chưa thay đổi trạng thái yêu cầu.'}
            </div>

            <div className="flex items-center justify-end gap-2.5 w-full sm:w-auto">
              {blockSelfApprove ? (
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs sm:text-sm transition cursor-pointer"
                >
                  Đóng hộp thoại
                </button>
              ) : actionInputMode === 'reject' ? (
                <>
                  <button
                    type="button"
                    onClick={() => onActionInputModeChange('idle')}
                    disabled={isProcessing}
                    className="min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
                  >
                    Quay lại
                  </button>
                  <button
                    type="button"
                    onClick={onReject}
                    disabled={isProcessing || !rejectNote.trim()}
                    className="min-h-[44px] flex-1 sm:flex-none px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-50"
                  >
                    {isProcessing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>Xác nhận từ chối</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onActionInputModeChange('reject')}
                    disabled={isProcessing}
                    className="min-h-[44px] flex-1 sm:flex-none px-4 py-2.5 border border-rose-500/80 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs sm:text-sm font-bold rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                  >
                    <X className="w-4 h-4" />
                    <span>Từ chối</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onApprove(approveNote)}
                    disabled={isProcessing}
                    className={`min-h-[44px] flex-1 sm:flex-none px-5 py-2.5 text-white text-xs sm:text-sm font-bold rounded-xl flex items-center justify-center gap-2 transition cursor-pointer active:scale-[0.98] disabled:opacity-50 shadow-lg ${
                      profile.isPin
                        ? 'bg-amber-600 hover:bg-amber-500 shadow-amber-950/20'
                        : profile.tone === 'rose'
                        ? 'bg-rose-600 hover:bg-rose-500 shadow-rose-950/20'
                        : 'bg-[#166534] hover:bg-emerald-700 shadow-emerald-950/20'
                    }`}
                  >
                    {isProcessing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4 stroke-[2.5]" />
                    )}
                    <span>
                      {profile.isPin
                        ? 'Duyệt & Cấp PIN'
                        : isDelegate
                        ? 'Thẩm định (chờ Chỉ huy xác nhận)'
                        : 'Phê duyệt & Thực thi'}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
};
