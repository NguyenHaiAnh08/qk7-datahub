/**
 * Chuông: danh sách việc phải xử lý của cổng đang đăng nhập.
 * Chỉ liệt kê việc còn đang chờ; xử lý xong thì biến mất.
 * "Đã đọc" chỉ là dấu nhớ trên trình duyệt này, không làm việc đó biến mất.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useApprovalContext } from '../../contexts/ApprovalContext';
import { http } from '../../services/http';
import { approvalService, ApprovalRequest } from '../../services/approvalService';
import { lectureService } from '../../services/lectureService';
import { UserViewPinModal } from '../users/UserViewPinModal';
import { BellDropdown, type BellItem } from './BellDropdown';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { approvalModuleOf } from '../../utils/approvalUtils';
import { describeRequest, timeAgo } from '../../utils/requestText';
import { isSystemManager, isTrainingPortal } from '../../utils/portal';
import { reviewStageOf } from '../../types/lecture';

interface Task extends Omit<BellItem, 'time' | 'fullTime'> { at?: string; to?: string; pin?: boolean }

interface Feed { tasks: Task[]; arrival: { seq: number; ids: string[] } }

const SCHOOL_BOARD_UNIT = 'BGH-TQSQK'; // trùng LECTURE_SCHOOL_WIDE_UNITS ở máy chủ

// Mỗi trang dựng lại Header: nhớ ngoài component để chuông không rung lại và số không chớp về 0
const feeds = new Map<string, Feed>();
const seen = new Map<string, Set<string>>();

const readKey = (scope: string) => `qk7_bell_read_${scope}`;
const loadRead = (scope: string): string[] => {
  try {
    const list = JSON.parse(localStorage.getItem(readKey(scope)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
};
const saveRead = (scope: string, ids: string[]) => {
  try { localStorage.setItem(readKey(scope), JSON.stringify(ids.slice(-300))); } catch { /* đầy hoặc bị chặn */ }
};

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
  const [showPin, setShowPin] = useState(false);

  const signedIn = Boolean(user?.user_id && user.user_id !== 'GUEST');
  const training = isTrainingPortal();
  const manager = isAdmin || isSystemManager(user);
  const canApprove = hasPermission('APPROVAL_VALIDATE') || isAdmin;
  const scope = `${user?.user_id || 'GUEST'}_${training ? 'training' : 'datahub'}`;

  const [feed, setFeed] = useState<Feed>(() => feeds.get(scope) || { tasks: [], arrival: { seq: 0, ids: [] } });
  const [read, setRead] = useState<string[]>(() => loadRead(scope));

  const load = useCallback(async () => {
    if (!signedIn || document.hidden) return;
    const quiet = { silent: true, skipErrorNotification: true };
    // Một nguồn lỗi thì các nguồn còn lại vẫn hiện
    const safe = async (job: () => Promise<Task[]>) => { try { return await job(); } catch { return null; } };

    const groups = await Promise.all([
      safe(async () => {
        if (!canApprove || (training && !manager)) return [];
        const res = await http<{ items: ApprovalRequest[] }>('/api/admin/approval-requests?status=PENDING', quiet);
        const mine = (res.items || []).filter((i) => (approvalModuleOf(i) === 'admin') === training && i.requester_id !== user?.user_id);
        return mine.map((i): Task => ({
          id: i.request_id, kind: 'approval', lead: i.requester_name || i.requester_id, person: i.requester_name,
          text: describeRequest(i).title, at: i.created_at, to: linkOf(i),
        }));
      }),
      safe(async () => {
        if (training) return [];
        const res = await approvalService.awaitingOwner();
        return (res.items || []).map((p): Task => ({
          id: `owner-${p.proposal_id}`, kind: 'owner', lead: p.requester_name || p.requester_id, person: p.requester_name,
          text: `đề xuất sửa văn bản của bạn: ${p.current_document_code || p.file_id}`,
          at: p.created_at, to: `${ROUTE_PATHS.DESK}?duyet=owner`,
        }));
      }),
      safe(async () => {
        if (training || !hasPermission('LECTURE_APPROVE')) return [];
        const res = await lectureService.list({ scope: 'compose' } as any);
        const board = manager || user?.unit_id === SCHOOL_BOARD_UNIT;
        return (res.items || [])
          .filter((l) => reviewStageOf(l) === 'PENDING_FACULTY' || (board && reviewStageOf(l) === 'PENDING_TRAINING'))
          .map((l): Task => ({
            id: `lec-${l.lecture_id}-${reviewStageOf(l)}`, kind: 'lecture', lead: 'Bài giảng chờ duyệt:', text: l.title,
            at: (l as any).updated_at || (l as any).created_at,
            to: `${ROUTE_PATHS.LECTURES_COMPOSE}?bai=${encodeURIComponent(l.lecture_id)}`,
          }));
      }),
      safe(async () => {
        if ((user?.clearance_level_id || 1) < 4) return [];
        const res = await http<{ has_new_pin?: boolean }>('/api/user/check-new-pin', quiet);
        return res?.has_new_pin
          ? [{ id: 'pin', kind: 'pin', lead: 'Mã PIN mới:', text: 'bạn vừa được cấp, bấm để xem', pin: true } as Task]
          : [];
      }),
    ]);

    const tasks = groups.flatMap((g) => g || []);
    tasks.sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime());

    const known = seen.get(scope);
    const fresh = known ? tasks.filter((t) => !known.has(t.id)).map((t) => t.id) : [];
    const all = known || new Set<string>();
    tasks.forEach((t) => all.add(t.id));
    seen.set(scope, all);

    const next: Feed = { tasks, arrival: { seq: (feeds.get(scope)?.arrival.seq || 0) + 1, ids: fresh } };
    // Bản nhớ không giữ danh sách vừa đến: chuyển trang không được rung lại cho việc cũ
    feeds.set(scope, { tasks, arrival: { seq: next.arrival.seq, ids: [] } });
    setFeed(next);

    // Đủ mọi nguồn thì bỏ dấu "đã đọc" của việc không còn nữa (việc quay lại sẽ là chưa đọc)
    if (groups.every(Boolean)) {
      const current = new Set(tasks.map((t) => t.id));
      setRead((prev) => {
        const kept = prev.filter((id) => current.has(id));
        if (kept.length === prev.length) return prev;
        saveRead(scope, kept);
        return kept;
      });
    }
  }, [signedIn, training, manager, canApprove, user, hasPermission, scope]);

  useEffect(() => {
    setFeed(feeds.get(scope) || { tasks: [], arrival: { seq: 0, ids: [] } });
    setRead(loadRead(scope));
  }, [scope]);

  useEffect(() => {
    if (!signedIn) return undefined;
    load();
    const timer = window.setInterval(load, 30_000);
    return () => window.clearInterval(timer);
  }, [signedIn, load, approvalCount]);

  const markRead = useCallback((id: string) => {
    setRead((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      saveRead(scope, next);
      return next;
    });
  }, [scope]);

  if (!signedIn) return null;

  const items: BellItem[] = feed.tasks.map((t) => ({
    ...t,
    time: [timeAgo(t.at), 'Chưa làm'].filter(Boolean).join(' · '),
    fullTime: t.at ? new Date(t.at).toLocaleString('vi-VN') : undefined,
  }));
  const readSet = new Set(read);
  const unread = new Set(feed.tasks.filter((t) => !readSet.has(t.id)).map((t) => t.id));

  const pick = (id: string) => {
    const task = feed.tasks.find((t) => t.id === id);
    if (!task) return;
    markRead(id);
    if (task.pin) setShowPin(true);
    else if (task.to) navigate(task.to);
  };

  return (
    <div className="shrink-0 relative">
      <BellDropdown
        size={size}
        items={items}
        unread={unread}
        arrival={feed.arrival}
        onPick={pick}
        onRead={markRead}
        onOpen={() => { onOpen?.(); load(); }}
      />
      <UserViewPinModal open={showPin} onClose={() => { setShowPin(false); load(); }} />
    </div>
  );
};

export default NotificationBell;
