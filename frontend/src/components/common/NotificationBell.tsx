/**
 * Chuông: danh sách việc phải xử lý của cổng đang đăng nhập.
 * Chỉ liệt kê việc còn đang chờ ("Chưa làm"); xử lý xong thì biến mất.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Popover } from 'antd';
import { Bell } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useApprovalContext } from '../../contexts/ApprovalContext';
import { http } from '../../services/http';
import { approvalService, ApprovalRequest } from '../../services/approvalService';
import { lectureService } from '../../services/lectureService';
import { UserViewPinModal } from '../users/UserViewPinModal';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { approvalModuleOf } from '../../utils/approvalUtils';
import { isSystemManager, isTrainingPortal } from '../../utils/portal';
import { reviewStageOf } from '../../types/lecture';

interface Task { id: string; title: string; who?: string; at?: string; to?: string; pin?: boolean }

const SCHOOL_BOARD_UNIT = 'BGH-TQSQK'; // trùng LECTURE_SCHOOL_WIDE_UNITS ở máy chủ

const linkOf = (item: ApprovalRequest): string => {
  const module = approvalModuleOf(item);
  const q = `duyet=${encodeURIComponent(item.request_id)}`;
  if (module === 'admin') return `${ROUTE_PATHS.ADMIN}?tab=approvals&${q}`;
  if (module === 'library' || /^\/api\/library/.test(item.http_path || '')) return `${ROUTE_PATHS.LIBRARY}?${q}`;
  if (module === 'lectures') return `${ROUTE_PATHS.LECTURES_COMPOSE}?${q}`;
  return `${ROUTE_PATHS.DESK}?${q}`;
};

export const NotificationBell: React.FC<{ size?: 'md' | 'lg'; onOpen?: () => void }> = ({ size = 'md', onOpen }) => {
  const { user, isAdmin, hasPermission } = useAuth();
  const navigate = useNavigate();
  const { count: approvalCount } = useApprovalContext(); // đổi khi vừa duyệt xong thì tải lại ngay
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [showPin, setShowPin] = useState(false);

  const signedIn = Boolean(user?.user_id && user.user_id !== 'GUEST');
  const training = isTrainingPortal();
  const manager = isAdmin || isSystemManager(user);
  const canApprove = hasPermission('APPROVAL_VALIDATE') || isAdmin;

  const load = useCallback(async () => {
    if (!signedIn || document.hidden) return;
    const quiet = { silent: true, skipErrorNotification: true };
    // Một nguồn lỗi thì các nguồn còn lại vẫn hiện
    const safe = async (job: () => Promise<Task[]>) => { try { return await job(); } catch { return []; } };

    const groups = await Promise.all([
      safe(async () => {
        if (!canApprove || (training && !manager)) return [];
        const res = await http<{ items: ApprovalRequest[] }>('/api/admin/approval-requests?status=PENDING', quiet);
        const mine = (res.items || []).filter((i) => (approvalModuleOf(i) === 'admin') === training && i.requester_id !== user?.user_id);
        return mine.map((i) => ({
          id: i.request_id, title: i.target_summary || i.request_id, who: i.requester_name, at: i.created_at,
          to: linkOf(i),
        }));
      }),
      safe(async () => {
        if (training) return [];
        const res = await approvalService.awaitingOwner();
        return (res.items || []).map((p) => ({
          id: `owner-${p.proposal_id}`, title: `Đề xuất sửa văn bản của bạn: ${p.current_document_code || p.file_id}`,
          who: p.requester_name, at: p.created_at, to: `${ROUTE_PATHS.DESK}?duyet=owner`,
        }));
      }),
      safe(async () => {
        if (training || !hasPermission('LECTURE_APPROVE')) return [];
        const res = await lectureService.list({ scope: 'compose' } as any);
        const board = manager || user?.unit_id === SCHOOL_BOARD_UNIT;
        return (res.items || [])
          .filter((l) => reviewStageOf(l) === 'PENDING_FACULTY' || (board && reviewStageOf(l) === 'PENDING_TRAINING'))
          .map((l) => ({
            id: `lec-${l.lecture_id}`, title: `Bài giảng chờ duyệt: ${l.title}`, at: (l as any).updated_at || (l as any).created_at,
            to: `${ROUTE_PATHS.LECTURES_COMPOSE}?bai=${encodeURIComponent(l.lecture_id)}`,
          }));
      }),
      safe(async () => {
        if ((user?.clearance_level_id || 1) < 4) return [];
        const res = await http<{ has_new_pin?: boolean }>('/api/user/check-new-pin', quiet);
        return res?.has_new_pin ? [{ id: 'pin', title: 'Bạn có mã PIN mới, bấm để xem', pin: true }] : [];
      }),
    ]);

    const all: Task[] = groups.flat();
    all.sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime());
    setTasks(all);
  }, [signedIn, training, manager, canApprove, user, hasPermission]);

  useEffect(() => {
    if (!signedIn) { setTasks([]); return undefined; }
    load();
    const timer = window.setInterval(load, 30_000);
    return () => window.clearInterval(timer);
  }, [signedIn, load, approvalCount]);

  if (!signedIn) return null;
  const waiting = tasks.length;

  const pick = (task: Task) => {
    setOpen(false);
    if (task.pin) setShowPin(true);
    else if (task.to) navigate(task.to);
  };

  const list = (
    <div className="w-[360px] max-w-[90vw] max-h-[70vh] overflow-y-auto text-slate-800 dark:text-slate-200">
      <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 text-sm font-bold">
        Việc cần xử lý {waiting > 0 && <span className="text-rose-600">({waiting})</span>}
      </div>
      {tasks.length === 0 && <p className="px-3 py-6 text-center text-xs text-slate-500">Không có việc nào.</p>}
      {tasks.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => pick(t)}
          className="w-full text-left px-3 py-2.5 flex gap-2.5 border-b border-slate-100 dark:border-slate-800 cursor-pointer bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20"
        >
          <span className="w-2 h-2 mt-1.5 mx-1 shrink-0 rounded-full bg-rose-500" />
          <span className="min-w-0 flex-1">
            <span className="block text-xs leading-snug font-bold">{t.title}</span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {[t.who, t.at ? new Date(t.at).toLocaleDateString('vi-VN') : '', 'Chưa làm'].filter(Boolean).join(' · ')}
            </span>
          </span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="shrink-0 relative">
      <Popover
        content={list}
        trigger="click"
        placement="bottomRight"
        open={open}
        onOpenChange={(v) => { setOpen(v); if (v) { onOpen?.(); load(); } }}
        styles={{ container: { padding: 0 } }}
      >
        <button
          type="button"
          aria-label={waiting ? `${waiting} việc chưa làm` : 'Việc cần xử lý'}
          title="Việc cần xử lý"
          className={`relative flex items-center justify-center ${size === 'lg' ? 'w-11 h-11' : 'w-9 h-9'} rounded-xl border cursor-pointer transition-colors bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700`}
        >
          <Bell className="w-4 h-4" />
          {waiting > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
              {waiting > 99 ? '99+' : waiting}
            </span>
          )}
        </button>
      </Popover>
      <UserViewPinModal open={showPin} onClose={() => { setShowPin(false); load(); }} />
    </div>
  );
};

export default NotificationBell;
