// Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039
import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2, Clock, Eye, FileEdit, Inbox, KeyRound, Lock, Monitor, RotateCcw,
  ShieldCheck, ShieldQuestion, Trash2, TriangleAlert, UserCog, XCircle, type LucideIcon,
} from 'lucide-react';
import { LIBRARY_PERMISSION_NAMES } from '../../constants/permissionGroups';
import type { ApprovalRequest } from '../../services/approvalService';
import { describeRequest, REQUEST_KIND_LABEL, timeAgo, type RequestKind } from '../../utils/requestText';
import './RequestList.css';

const PERMISSION_NAMES: Record<string, string> = {
  ...LIBRARY_PERMISSION_NAMES,
  'PERM-USR-08': 'Cấp mã PIN',
  DOC_EDIT: 'Sửa văn bản',
  DOC_DELETE: 'Xóa tạm',
  DOC_PURGE: 'Xóa vĩnh viễn',
  USER_DELETE: 'Xóa tài khoản',
  USER_ROLE_ASSIGN: 'Gán vai trò',
  USER_PERMISSION_ASSIGN: 'Cấp quyền',
  USER_CREDENTIALS: 'Đổi mật khẩu',
  ROLE_DELETE: 'Xóa vai trò',
  UNIT_DELETE: 'Xóa đơn vị',
  SESSION_KILL: 'Hủy phiên',
};

const KIND_ICON: Record<RequestKind, LucideIcon> = {
  pin: KeyRound, edit: FileEdit, delete: Trash2, purge: TriangleAlert, restore: RotateCcw,
  account: UserCog, role: ShieldCheck, session: Monitor, view: Eye, other: ShieldQuestion,
};

const statusOf = (req: ApprovalRequest): { tone: string; label: string; icon: LucideIcon } => {
  switch (req.status) {
    case 'PENDING': return { tone: 'wait', label: req.stage === 'WAITING_OWNER' ? 'Chờ người đăng xem' : 'Chờ duyệt', icon: Clock };
    case 'APPROVED': return { tone: 'info', label: 'Đã duyệt', icon: CheckCircle2 };
    case 'EXECUTING': return { tone: 'info', label: 'Đang thực thi', icon: Clock };
    case 'EXECUTED': return { tone: 'ok', label: 'Đã duyệt và thực thi', icon: CheckCircle2 };
    case 'REJECTED': return { tone: 'bad', label: 'Đã bị từ chối', icon: XCircle };
    default: return { tone: 'bad', label: 'Thực thi lỗi', icon: XCircle };
  }
};

export interface Slide { seq: number; dir: 1 | -1; ghost: ApprovalRequest[] | null; ghostEmpty: string; height: number }

/** Đổi bộ lọc: danh sách cũ trượt ra, danh sách mới trượt vào từng hàng theo hướng vừa bấm. */
export function useListSlide() {
  const panelRef = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState<Slide | null>(null);
  const timers = useRef<number[]>([]);
  const seq = useRef(0);

  const clear = () => { timers.current.forEach(window.clearTimeout); timers.current = []; };
  useEffect(() => clear, []);

  const start = (dir: 1 | -1, ghost: ApprovalRequest[], ghostEmpty: string) => {
    clear();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setSlide(null); return; }
    seq.current += 1;
    setSlide({ seq: seq.current, dir, ghost, ghostEmpty, height: panelRef.current?.offsetHeight || 0 });
    timers.current = [
      window.setTimeout(() => setSlide((s) => (s ? { ...s, ghost: null, height: 0 } : s)), 700),
      window.setTimeout(() => setSlide(null), 950),
    ];
  };

  return { panelRef, slide, start };
}

interface CardProps { req: ApprovalRequest; index: number; onWithdraw?: (id: string) => void }

const RequestCard: React.FC<CardProps> = ({ req, index, onWithdraw }) => {
  const { title, kind, path } = describeRequest(req);
  const status = statusOf(req);
  const Icon = KIND_ICON[kind];
  const StatusIcon = status.icon;
  const permission = PERMISSION_NAMES[req.required_permission] || req.required_permission;
  const full = new Date(req.created_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
  const recent = Date.now() - new Date(req.created_at).getTime() < 7 * 86_400_000; // cũ hơn thì ngày giờ đã đủ

  return (
    <li className="u039sd-row" data-tone={status.tone} style={{ '--k': Math.min(index, 8) } as React.CSSProperties}>
      <span className="u039sd-art" data-kind={kind} aria-hidden="true"><Icon /></span>
      <div className="u039sd-body">
        <div className="u039sd-head">
          <b>{title}</b>
          <span className="u039sd-status"><StatusIcon aria-hidden="true" />{status.label}</span>
        </div>
        <small className="u039sd-meta">
          <span>{REQUEST_KIND_LABEL[kind]}</span>
          {recent && <span>{timeAgo(req.created_at)}</span>}
          <span>{full}</span>
        </small>
        {path && <code className="u039sd-path">{path}</code>}
        <div className="u039sd-chips">
          <span className="u039sd-code">{req.request_id}</span>
          <span title={req.required_permission}><Lock aria-hidden="true" />Cần quyền: {permission}</span>
        </div>
        {req.request_reason && (
          <p className="u039sd-note"><b>Lý do đề xuất: </b>{req.request_reason}</p>
        )}
        {(req.status === 'REJECTED' || req.status === 'FAILED') && req.review_note && (
          <p className="u039sd-note is-bad"><b>Lý do từ chối: </b>{req.review_note}</p>
        )}
        {onWithdraw && req.status === 'PENDING' && req.stage === 'WAITING_OWNER' && (
          <button type="button" className="u039sd-withdraw" onClick={() => onWithdraw(req.request_id)}>
            Rút lại đề xuất
          </button>
        )}
      </div>
    </li>
  );
};

const Empty: React.FC<{ text: string }> = ({ text }) => (
  <li className="u039sd-row u039sd-empty">
    <Inbox aria-hidden="true" />
    <p>{text}</p>
  </li>
);

interface ListProps {
  id: string;
  panelRef: React.RefObject<HTMLDivElement>;
  slide: Slide | null;
  filterKey: string;
  items: ApprovalRequest[];
  emptyText: string;
  loading: boolean;
  onWithdraw: (id: string) => void;
}

export const RequestList: React.FC<ListProps> = ({ id, panelRef, slide, filterKey, items, emptyText, loading, onWithdraw }) => (
  <div
    ref={panelRef}
    id={id}
    role="tabpanel"
    className={`u039sd ${slide ? 'is-moving' : ''}`}
    style={{ '--dir': slide?.dir || 1, minHeight: slide?.height || undefined } as React.CSSProperties}
  >
    {slide?.ghost && (
      <ul key={slide.seq} className="u039sd-list u039sd-out" aria-hidden="true" ref={(el) => { if (el) el.inert = true; }}>
        {slide.ghost.length === 0
          ? <Empty text={slide.ghostEmpty} />
          : slide.ghost.map((r, i) => <RequestCard key={r.request_id} req={r} index={i} />)}
      </ul>
    )}
    <ul key={filterKey} className={`u039sd-list ${slide ? 'u039sd-in' : ''}`} aria-busy={loading}>
      {loading
        ? [0, 1, 2].map((i) => <li key={i} className="u039sd-row u039sd-skel" aria-hidden="true"><span /><div><i /><i /></div></li>)
        : items.length === 0
          ? <Empty text={emptyText} />
          : items.map((r, i) => <RequestCard key={r.request_id} req={r} index={i} onWithdraw={onWithdraw} />)}
    </ul>
  </div>
);
