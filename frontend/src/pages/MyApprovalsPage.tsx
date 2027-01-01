import React, { useCallback, useEffect, useState } from 'react';
import { LifeBuoy, RotateCw } from 'lucide-react';
import { Header } from '../components/common/Header';
import { SlidingPillTabs } from '../components/common/SlidingPillTabs';
import { toast } from '../components/common/Toast';
import { OwnerReviewSection } from '../components/document-desk/OwnerReviewSection';
import { RequestList, useListSlide } from '../components/support/RequestList';
import { SupportSummary } from '../components/support/SupportSummary';
import { useAuth } from '../hooks/useAuth';
import { approvalService, ApprovalRequest } from '../services/approvalService';

type FilterType = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED';

const TABS: Array<{ k: FilterType; l: string; empty: string }> = [
  { k: 'ALL',      l: 'Tất cả',   empty: 'Bạn chưa gửi yêu cầu nào' },
  { k: 'PENDING',  l: 'Đang chờ', empty: 'Không có yêu cầu nào đang chờ xét duyệt' },
  { k: 'APPROVED', l: 'Đã duyệt', empty: 'Chưa có yêu cầu nào được phê duyệt' },
  { k: 'REJECTED', l: 'Từ chối',  empty: 'Không có yêu cầu nào bị từ chối' },
];

// Cùng quy tắc với bộ lọc ?status= của máy chủ
const matches = (item: ApprovalRequest, filter: FilterType) =>
  filter === 'ALL'
  || (filter === 'APPROVED' ? item.status === 'APPROVED' || item.status === 'EXECUTED' : item.status === filter);

export const MyApprovalsPage: React.FC = () => {
  const { user } = useAuth();
  const [items, setItems] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState<FilterType>('ALL');
  const { panelRef, slide, start } = useListSlide();

  // Tải một lần cả danh sách rồi lọc tại chỗ: đổi tab là có ngay, số trên tab luôn khớp
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await approvalService.listMine('ALL');
      setItems(res.items || []);
      setLoaded(true);
    } catch (err: any) {
      toast.error('Lỗi tải yêu cầu: ' + err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Auto-refresh mỗi 30s
  useEffect(() => {
    const t = setInterval(() => load(true), 30000);
    return () => clearInterval(t);
  }, [load]);

  const withdraw = async (id: string) => {
    if (!window.confirm('Rút lại đề xuất này? Người đăng văn bản sẽ không còn thấy đề xuất nữa.')) return;
    try {
      await approvalService.withdrawProposal(id);
      toast.success('Đã rút lại đề xuất');
      load(true);
    } catch (err: any) {
      toast.error('Không rút lại được: ' + err.message);
    }
  };

  const tab = TABS.find((t) => t.k === filter)!;
  const shown = items.filter((i) => matches(i, filter));

  const changeFilter = (next: FilterType, dir: 1 | -1) => {
    start(dir, shown, tab.empty);
    setFilter(next);
  };

  return (
    <div className="min-h-screen bg-slate-200 dark:bg-slate-950 flex flex-col">
      <Header activeNav="desk" title="Trường Quân Sự Quân Khu 7" subtitle="Trung tâm dữ liệu số" />

      <main className="flex-1 w-full max-w-6xl mx-auto p-4 sm:p-6 lg:p-8 pb-20 space-y-5">
        <div data-tour="support-hero" className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-12 h-12 shrink-0 rounded-2xl grid place-items-center bg-gradient-to-br from-[#15803d] to-[#14532d] border border-amber-400/40 shadow-md">
              <LifeBuoy className="w-6 h-6 !text-white" style={{ color: '#ffffff' }} />
            </span>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Gửi yêu cầu hỗ trợ</h1>
              <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 mt-0.5">
                {(user?.clearance_level_id || 1) >= 4 ? 'Mã PIN và các yêu cầu bạn đã gửi' : 'Các yêu cầu bạn đã gửi'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => load()}
            disabled={loading}
            className="qk7-ipad-touch-btn px-4 py-2 rounded-full bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer active:scale-95 transition disabled:opacity-60"
          >
            <RotateCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            Làm mới
          </button>
        </div>

        <div className="grid gap-5 items-start lg:grid-cols-[340px_minmax(0,1fr)]">
          <aside className="min-w-0 lg:sticky lg:top-36">
            <SupportSummary items={items} ready={loaded} />
          </aside>

          <section className="min-w-0 space-y-4" aria-label="Yêu cầu đã gửi">
            {/* Đề xuất sửa văn bản do tôi đăng, chờ tôi xem trước khi chuyển lên cấp trên */}
            <OwnerReviewSection onChanged={() => load(true)} />

            <SlidingPillTabs
              ariaLabel="Lọc yêu cầu theo trạng thái"
              panelId="qk7-my-requests"
              value={filter}
              onChange={changeFilter}
              items={TABS.map((t) => ({
                value: t.k,
                label: t.l,
                count: loaded ? items.filter((i) => matches(i, t.k)).length : undefined,
              }))}
            />

            <RequestList
              id="qk7-my-requests"
              panelRef={panelRef}
              slide={slide}
              filterKey={filter}
              items={shown}
              emptyText={tab.empty}
              loading={loading && items.length === 0}
              onWithdraw={withdraw}
            />
          </section>
        </div>
      </main>
    </div>
  );
};

export default MyApprovalsPage;
