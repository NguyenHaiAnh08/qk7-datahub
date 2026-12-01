import React from 'react';
import { BookOpen, Library, Users, ClipboardCheck, Layers, TrendingUp, Archive } from 'lucide-react';
import { StatCard } from '../dashboard/StatCard';
import { DistributionChart } from '../dashboard/DistributionChart';
import type { CommandLibrary } from '../../services/commandService';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatFileSize } from '../../utils/formatFileSize';
import { SectionTitle, Row } from './overviewParts';

export interface LibraryMonitorSectionProps {
  data: CommandLibrary;
  /** true khi người xem chỉ thấy đơn vị mình và cấp dưới */
  restricted: boolean;
  refreshKey: number;
}

/** Khối Thư viện số trên trang giám sát (chỉ đọc, số tổng hợp) */
export const LibraryMonitorSection: React.FC<LibraryMonitorSectionProps> = ({ data, restricted, refreshKey }) => {
  const r = data.reading;
  const waiting = data.pending_uploads + data.pending_edits;

  return (
    <div>
      <SectionTitle
        icon={<Library className="w-4 h-4" />}
        title="Thư viện số"
        hint={restricted
          ? 'Kho sách toàn trường; người đọc và hàng chờ tính trong phạm vi đơn vị'
          : 'Kho sách dùng chung toàn trường'}
        to={ROUTE_PATHS.LIBRARY}
        toLabel="Mở thư viện"
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-3 sm:mb-4">
        <StatCard
          label="Tài liệu thư viện"
          value={data.total}
          icon={<BookOpen className="w-4 h-4" />}
          color="emerald"
          subtext={`+${data.new_30d} trong 30 ngày`}
          refreshKey={refreshKey}
        />
        <StatCard
          label="Người đọc 7 ngày qua"
          value={r ? r.readers_7d : '—'}
          icon={<Users className="w-4 h-4" />}
          color="cyan"
          subtext={r ? 'Đã đăng nhập' : 'Chưa có dữ liệu'}
          refreshKey={refreshKey}
        />
        <StatCard
          label="Lượt đang đọc"
          value={r ? r.in_progress : '—'}
          icon={<TrendingUp className="w-4 h-4" />}
          color="emerald"
          subtext={r ? `${r.completed} lượt đã đọc xong` : undefined}
          refreshKey={refreshKey}
        />
        <StatCard
          label="Chờ duyệt"
          value={waiting}
          icon={<ClipboardCheck className="w-4 h-4" />}
          color="amber"
          subtext={`${data.pending_uploads} mới · ${data.pending_edits} sửa`}
          refreshKey={refreshKey}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4">
        <DistributionChart
          title="Theo thể loại"
          icon={<Layers className="w-4 h-4" />}
          items={data.by_category.map((c) => ({ id: c.category_id, label: c.name, count: c.n }))}
          barColor="emerald"
          refreshKey={refreshKey}
        />
        <DistributionChart
          title="Nhiều người đọc nhất"
          icon={<Users className="w-4 h-4" />}
          items={data.most_read.map((b) => ({ id: b.file_id, label: b.title, count: b.n }))}
          barColor="blue"
          emptyMessage="Chưa có lượt đọc nào"
          refreshKey={refreshKey}
        />
        <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] p-4 sm:p-5 min-w-0">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-2">
            <Archive className="w-4 h-4" />
            <span>Kho lưu trữ</span>
          </h3>
          <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {data.total_pages !== null && <Row label="Tổng số trang" value={data.total_pages.toLocaleString('vi-VN')} />}
            <Row label="Dung lượng" value={formatFileSize(data.total_bytes)} />
            {data.total_views !== null && <Row label="Tổng lượt xem" value={data.total_views.toLocaleString('vi-VN')} />}
            <Row label="Trong thùng rác" value={data.trashed} />
          </ul>
        </div>
      </div>
    </div>
  );
};
