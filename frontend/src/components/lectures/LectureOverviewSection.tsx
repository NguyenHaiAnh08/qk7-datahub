import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  GitBranch,
  Layers,
  PieChart,
  X,
} from 'lucide-react';
import { RollingNumber } from '../common/RollingNumber';
import { SegmentedTabs } from '../common/SegmentedTabs';
import {
  ClusteredColumnChart,
  EditorialDonutChart,
  EditorialKpiCard,
  PipelineFlowChart,
  QK7_CHART_PALETTE,
  SECURITY_LEVEL_COLORS,
  SegmentedStackedBar,
} from '../common/EditorialKpiPrimitives';
import { Lecture, LectureStatus, Subject, reviewStageOf } from '../../types/lecture';
import { useDeviceMode } from '../../contexts/DeviceModeContext';

export interface LectureOverviewSectionProps {
  lectures: Lecture[];
  subjects: Subject[];
  statusFilter: LectureStatus | '';
  subjectFilter: string;
  onSelectStatus: (status: LectureStatus | '') => void;
  onSelectSubject: (subjectId: string) => void;
  onResetFilters: () => void;
  refreshKey?: number | string;
  mode?: 'compose' | 'dashboard';
  hideChartsToggle?: boolean;
}

type DonutPerspective = 'status' | 'format' | 'level';

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

const STATUS_META: ReadonlyArray<{
  id: LectureStatus;
  label: string;
  color: (typeof QK7_CHART_PALETTE)[number];
}> = [
  { id: 'PUBLISHED', label: 'Đã xuất bản', color: QK7_CHART_PALETTE[0] },
  { id: 'PENDING_FACULTY', label: 'Chờ Khoa duyệt', color: QK7_CHART_PALETTE[1] },
  { id: 'PENDING_TRAINING', label: 'Chờ BGH / Đào tạo', color: QK7_CHART_PALETTE[2] },
  { id: 'DRAFT', label: 'Bản nháp', color: QK7_CHART_PALETTE[7] },
  { id: 'REJECTED', label: 'Trả hiệu chỉnh', color: QK7_CHART_PALETTE[4] },
];

const LEVEL_LABELS: Record<number, string> = {
  1: 'Cấp 1 - Công khai',
  2: 'Cấp 2 - Nội bộ',
  3: 'Cấp 3 - Mật',
  4: 'Cấp 4 - Tối mật',
  5: 'Cấp 5 - Tuyệt mật',
};

export const LectureOverviewSection: React.FC<LectureOverviewSectionProps> = ({
  lectures,
  subjects,
  statusFilter,
  subjectFilter,
  onSelectStatus,
  onSelectSubject,
  onResetFilters,
  refreshKey,
  mode = 'compose',
  hideChartsToggle = false,
}) => {
  const isDashboard = mode === 'dashboard';
  const [donutTab, setDonutTab] = useState<DonutPerspective>('status');
  const [showCharts, setShowCharts] = useState(true);

  const active = useMemo(
    () => lectures.filter((l) => l.status !== 'DELETED' && l.status !== 'ARCHIVED'),
    [lectures]
  );

  const metrics = useMemo(() => {
    const total = active.length;
    const published = active.filter((l) => l.status === 'PUBLISHED').length;
    const pendingFaculty = active.filter((l) => reviewStageOf(l) === 'PENDING_FACULTY').length;
    const pendingTraining = active.filter((l) => reviewStageOf(l) === 'PENDING_TRAINING').length;
    const pending = pendingFaculty + pendingTraining;
    const rejected = active.filter((l) => reviewStageOf(l) === 'REJECTED').length;
    const draftOnly = active.filter((l) => l.status === 'DRAFT').length;
    const draft = draftOnly + rejected;
    const scorm = active.filter((l) => l.content_type === 'SCORM').length;
    const pdf = active.filter((l) => l.content_type === 'PDF').length;
    const html5 = active.filter((l) => l.content_type === 'HTML5').length;
    const secret = active.filter((l) => (l.security_level_id || 1) >= 3).length;

    return {
      total,
      published,
      pending,
      pendingFaculty,
      pendingTraining,
      draft,
      draftOnly,
      rejected,
      scorm,
      pdf,
      html5,
      secret,
      readyPct: pct(published, total),
      pendingPct: pct(pending, total),
      draftPct: pct(draft, total),
    };
  }, [active]);

  const statusDonutItems = useMemo(
    () =>
      STATUS_META.map((st) => ({
        id: st.id,
        label: st.label,
        count: active.filter((l) =>
          st.id === 'PUBLISHED' ? l.status === 'PUBLISHED' && !l.update_status : reviewStageOf(l) === st.id
        ).length,
        color: st.color,
      })),
    [active]
  );

  const formatDonutItems = useMemo(
    () => [
      { id: 'SCORM', label: 'Gói SCORM tương tác', count: metrics.scorm, color: QK7_CHART_PALETTE[0] },
      { id: 'PDF', label: 'Giáo án PDF chuẩn', count: metrics.pdf, color: QK7_CHART_PALETTE[2] },
      { id: 'HTML5', label: 'Bài giảng HTML5', count: metrics.html5, color: QK7_CHART_PALETTE[1] },
    ],
    [metrics.scorm, metrics.pdf, metrics.html5]
  );

  // Bài giảng số áp dụng chuẩn 3 cấp độ bảo mật: Công khai (1), Nội bộ (2), Mật (3)
  const levelDonutItems = useMemo(() => {
    const baseLevels = [1, 2, 3].map((lvl) => ({
      id: String(lvl),
      label: LEVEL_LABELS[lvl],
      count: active.filter((l) => (l.security_level_id || 1) === lvl).length,
      color: SECURITY_LEVEL_COLORS[lvl],
    }));
    const legacyHigher = [4, 5]
      .map((lvl) => ({
        id: String(lvl),
        label: LEVEL_LABELS[lvl],
        count: active.filter((l) => (l.security_level_id || 1) === lvl).length,
        color: SECURITY_LEVEL_COLORS[lvl],
      }))
      .filter((item) => item.count > 0);
    return [...baseLevels, ...legacyHigher];
  }, [active]);

  const subjectRows = useMemo(() => {
    const map = new Map<string, { id: string; name: string; total: number; published: number }>();
    subjects.forEach((s) => {
      map.set(s.subject_id, { id: s.subject_id, name: s.name, total: 0, published: 0 });
    });
    active.forEach((lec) => {
      const sid = lec.subject_id || 'OTHER';
      const cur = map.get(sid) || { id: sid, name: lec.subject_name || 'Môn học khác', total: 0, published: 0 };
      cur.total += 1;
      if (lec.status === 'PUBLISHED') cur.published += 1;
      map.set(sid, cur);
    });
    return [...map.values()]
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'vi'));
  }, [active, subjects]);

  const clusteredSubjectGroups = useMemo(
    () =>
      subjectRows.map((row) => ({
        id: row.id,
        label: row.name,
        valueA: row.total,
        valueB: row.published,
      })),
    [subjectRows]
  );

  const handlePendingCardClick = () => {
    if (statusFilter === 'PENDING_FACULTY' || statusFilter === 'PENDING_TRAINING') {
      onSelectStatus('');
    } else if (metrics.pendingFaculty > 0) {
      onSelectStatus('PENDING_FACULTY');
    } else if (metrics.pendingTraining > 0) {
      onSelectStatus('PENDING_TRAINING');
    }
  };

  const handleDraftCardClick = () => {
    if (statusFilter === 'DRAFT' || statusFilter === 'REJECTED') {
      onSelectStatus('');
    } else if (metrics.rejected > 0) {
      onSelectStatus('REJECTED');
    } else {
      onSelectStatus('DRAFT');
    }
  };

  const { deviceMode } = useDeviceMode();
  const isIPad = deviceMode === 'ipad';
  return (
    <div className="space-y-4">
      {/* ── HÀNG 1: 4 THẺ KPI BÀI GIẢNG SỐ (Container Query tránh bóp chữ ở 1280px có Sidebar) ── */}
      <div className="qk7-cq">
      <div data-tour="lec-kpi" className={isIPad ? 'grid grid-cols-1 sm:grid-cols-2 gap-3.5' : 'qk7-kpi-grid-4'}>
        <EditorialKpiCard
          tone="sky"
          label="Tổng số bài giảng"
          icon={<BookOpen className="w-[18px] h-[18px]" />}
          onClick={onResetFilters}
          hint="Nhấn để đặt lại bộ lọc và xem toàn bộ bài giảng"
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-sky-50 text-sky-800 ring-1 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25">
              {subjectRows.length} môn học
            </span>
          }
          gauge={{
            label: 'Tỷ lệ sẵn sàng giảng dạy',
            rightLabel: `${metrics.published}/${metrics.total} (${metrics.readyPct}%)`,
            percent: metrics.readyPct,
            tone: 'emerald',
          }}
          footerLeft={`${metrics.scorm} SCORM · ${metrics.pdf} PDF · ${metrics.html5} HTML5`}
          footerRight={
            <span className="inline-flex items-center gap-0.5 font-semibold text-sky-700 dark:text-sky-400 group-hover:underline">
              Tất cả
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          }
        >
          <RollingNumber value={metrics.total} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">bài giảng</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone="emerald"
          label="Sẵn sàng giảng dạy"
          icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
          active={statusFilter === 'PUBLISHED'}
          onClick={() => onSelectStatus(statusFilter === 'PUBLISHED' ? '' : 'PUBLISHED')}
          hint="Nhấn để lọc các bài giảng đã xuất bản"
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25">
              {metrics.readyPct}% sẵn sàng
            </span>
          }
          gauge={{
            label: 'Đã xuất bản (Published)',
            rightLabel: `${metrics.published}/${metrics.total} bài`,
            percent: metrics.readyPct,
          }}
          footerLeft={
            metrics.secret > 0
              ? `${metrics.secret} bài giảng Mật (Cấp 3 — 2FA)`
              : '100% mức Công khai / Nội bộ'
          }
          footerRight={
            <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400 group-hover:underline">
              Lọc phát hành
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          }
        >
          <RollingNumber value={metrics.published} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">đã xuất bản</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone="amber"
          label="Đang chờ duyệt 2 tầng"
          icon={<Clock className="w-[18px] h-[18px]" />}
          active={statusFilter === 'PENDING_FACULTY' || statusFilter === 'PENDING_TRAINING'}
          onClick={metrics.pending > 0 ? handlePendingCardClick : undefined}
          hint="Cấp Khoa thẩm định → Ban Giám hiệu / Đào tạo phê duyệt"
          badge={
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ring-1 ${
                metrics.pending === 0
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300'
              }`}
            >
              {metrics.pending === 0 ? 'Thông suốt' : 'Cần phê duyệt'}
            </span>
          }
          gauge={{
            label: 'Tỷ lệ hồ sơ trong hàng chờ',
            rightLabel: `${metrics.pending}/${metrics.total} (${metrics.pendingPct}%)`,
            percent: metrics.pendingPct,
          }}
          footerLeft={`Cấp Khoa: ${metrics.pendingFaculty} • BGH / Đào tạo: ${metrics.pendingTraining}`}
          footerRight={
            metrics.pending > 0 ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700 dark:text-amber-400 group-hover:underline">
                Xem hàng chờ
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            ) : undefined
          }
        >
          <RollingNumber value={metrics.pending} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">hồ sơ</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone={metrics.rejected > 0 ? 'rose' : 'slate'}
          label="Bản nháp / Cần sửa"
          icon={<FileText className="w-[18px] h-[18px]" />}
          active={statusFilter === 'DRAFT' || statusFilter === 'REJECTED'}
          onClick={metrics.draft > 0 ? handleDraftCardClick : undefined}
          hint="Nhấn để lọc bản nháp hoặc bài giảng bị trả về hiệu chỉnh"
          badge={
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ring-1 ${
                metrics.rejected > 0
                  ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300'
                  : 'bg-slate-100 text-slate-600 ring-slate-300/60 dark:bg-white/[0.06] dark:text-slate-300 dark:ring-white/10'
              }`}
            >
              {metrics.rejected > 0 ? `${metrics.rejected} trả sửa` : `${metrics.draftOnly} bản nháp`}
            </span>
          }
          gauge={{
            label: 'Tỷ lệ đang hoàn thiện',
            rightLabel: `${metrics.draft}/${metrics.total} (${metrics.draftPct}%)`,
            percent: metrics.draftPct,
          }}
          footerLeft={`Bản nháp: ${metrics.draftOnly} • Trả hiệu chỉnh: ${metrics.rejected}`}
          footerRight={
            metrics.draft > 0 ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-slate-700 dark:text-slate-300 group-hover:underline">
                Lọc cần sửa
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            ) : undefined
          }
        >
          <RollingNumber value={metrics.draft} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">bài</span>
        </EditorialKpiCard>
      </div>
      </div>

      {/* Nút thu gọn / mở rộng biểu đồ */}
      {!hideChartsToggle && (
        <div data-tour="lec-chart-toggle" className="flex items-center justify-end">
          <button
            type="button"
            onClick={() => setShowCharts((v) => !v)}
            aria-expanded={showCharts}
            className="qk7-ipad-touch-btn inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-white/[0.04] text-xs font-semibold text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            {showCharts ? 'Thu gọn biểu đồ bài giảng' : 'Xem biểu đồ cơ cấu & môn học'}
            {showCharts ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      )}

      {/* ── HÀNG 2 & 3: LUỒNG DUYỆT 2 TẦNG + DONUT CƠ CẤU + CỘT NHÓM MÔN HỌC ── */}
      {(hideChartsToggle || showCharts) && (
        <div className="space-y-4">
          {/* BIỂU ĐỒ LUỒNG QUY TRÌNH PHÊ DUYỆT 2 TẦNG (PIPELINE FLOW CHART) */}
          <section data-tour="lec-flow" className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/15 dark:ring-emerald-400/25 flex items-center justify-center shrink-0">
                  <GitBranch className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                    Luồng quy trình phê duyệt bài giảng 2 tầng
                  </h2>
                  <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                    {isDashboard
                      ? 'Bấm trực tiếp vào từng bước để mở nhanh phân hệ Bài giảng số theo trạng thái'
                      : 'Bấm trực tiếp vào từng bước để lọc hồ sơ bài giảng tương ứng bên dưới'}
                  </p>
                </div>
              </div>
              {statusFilter && (
                <button
                  type="button"
                  onClick={() => onSelectStatus('')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 hover:bg-emerald-100 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
                >
                  Bỏ lọc bước <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <PipelineFlowChart
              total={metrics.total}
              refreshKey={refreshKey}
              stages={[
                {
                  id: 'draft',
                  step: 1,
                  label: 'Bản nháp / Hiệu chỉnh',
                  sublabel: `${metrics.draftOnly} nháp · ${metrics.rejected} trả sửa`,
                  count: metrics.draft,
                  tone: metrics.rejected > 0 ? 'rose' : 'slate',
                  active: statusFilter === 'DRAFT' || statusFilter === 'REJECTED',
                  onClick: handleDraftCardClick,
                },
                {
                  id: 'faculty',
                  step: 2,
                  label: 'Chờ Khoa thẩm định',
                  sublabel: 'Tầng 1 · Cấp Khoa',
                  count: metrics.pendingFaculty,
                  tone: 'amber',
                  active: statusFilter === 'PENDING_FACULTY',
                  onClick: () => onSelectStatus(statusFilter === 'PENDING_FACULTY' ? '' : 'PENDING_FACULTY'),
                },
                {
                  id: 'training',
                  step: 3,
                  label: 'Chờ BGH / Đào tạo',
                  sublabel: 'Tầng 2 · Phê duyệt',
                  count: metrics.pendingTraining,
                  tone: 'sky',
                  active: statusFilter === 'PENDING_TRAINING',
                  onClick: () => onSelectStatus(statusFilter === 'PENDING_TRAINING' ? '' : 'PENDING_TRAINING'),
                },
                {
                  id: 'published',
                  step: 4,
                  label: 'Đã xuất bản',
                  sublabel: 'Sẵn sàng mở ca dạy',
                  count: metrics.published,
                  tone: 'emerald',
                  active: statusFilter === 'PUBLISHED',
                  onClick: () => onSelectStatus(statusFilter === 'PUBLISHED' ? '' : 'PUBLISHED'),
                },
              ]}
            />
          </section>

          <div className={`grid grid-cols-1 ${isIPad ? '' : 'lg:grid-cols-12'} gap-4`}>
            {/* TRÁI (5 CỘT): CƠ CẤU BÀI GIẢNG (DONUT 3 GÓC NHÌN) */}
            <section data-tour="lec-donut" className={`${isIPad ? '' : 'lg:col-span-5'} bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-4 min-w-0`}>
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap pb-3 border-b border-slate-100 dark:border-white/[0.06]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/15 dark:ring-emerald-400/25 flex items-center justify-center shrink-0">
                      <PieChart className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                        Cơ cấu bài giảng số
                      </h2>
                      <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                        {donutTab === 'status'
                          ? 'Tỷ trọng theo trạng thái phê duyệt'
                          : donutTab === 'format'
                            ? 'Phân bổ định dạng gói học liệu điện tử'
                            : 'Phân bổ bài giảng theo 3 cấp độ mật (Công khai, Nội bộ, Mật)'}
                      </p>
                    </div>
                  </div>

                  <SegmentedTabs<DonutPerspective>
                    ariaLabel="Chuyển góc nhìn cơ cấu bài giảng"
                    size="xs"
                    value={donutTab}
                    onChange={setDonutTab}
                    items={[
                      { value: 'status', label: 'Trạng thái', activeTone: 'emerald' },
                      { value: 'format', label: 'Định dạng', activeTone: 'slate' },
                      { value: 'level', label: 'Độ mật', activeTone: 'amber' },
                    ]}
                  />
                </div>

                {donutTab === 'status' && (
                  <EditorialDonutChart
                    items={statusDonutItems}
                    total={metrics.total}
                    unitLabel="bài giảng"
                    subSummary={`${metrics.readyPct}% xuất bản`}
                    selectedId={statusFilter || null}
                    onSelect={(id) => onSelectStatus(statusFilter === id ? '' : (id as LectureStatus))}
                    refreshKey={refreshKey}
                    maxListHeightClass="max-h-[240px]"
                  />
                )}

                {donutTab === 'format' && (
                  <EditorialDonutChart
                    items={formatDonutItems}
                    total={metrics.total}
                    unitLabel="bài giảng"
                    subSummary="3 định dạng"
                    refreshKey={refreshKey}
                    maxListHeightClass="max-h-[240px]"
                  />
                )}

                {donutTab === 'level' && (
                  <EditorialDonutChart
                    items={levelDonutItems}
                    total={metrics.total}
                    unitLabel="bài giảng"
                    subSummary={`${metrics.secret} bài Mật`}
                    refreshKey={refreshKey}
                    maxListHeightClass="max-h-[240px]"
                  />
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
                <span>
                  {donutTab === 'status'
                    ? isDashboard
                      ? 'Bấm vào lát biểu đồ hoặc tên trạng thái để mở phân hệ Bài giảng số đã lọc.'
                      : 'Bấm vào lát biểu đồ hoặc tên trạng thái để lọc danh sách bên dưới.'
                    : 'Di chuột lên từng lát biểu đồ để xem chi tiết tỷ trọng.'}
                </span>
                {statusFilter && (
                  <button
                    type="button"
                    onClick={() => onSelectStatus('')}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                  >
                    Bỏ lọc <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </section>

            {/* PHẢI (7 CỘT): BIỂU ĐỒ CỘT NHÓM SO SÁNH TỔNG BÀI vs ĐÃ XUẤT BẢN THEO MÔN HỌC */}
            <section data-tour="lec-subjects-chart" className={`${isIPad ? '' : 'lg:col-span-7'} bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-4 min-w-0`}>
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-1 ring-sky-600/20 dark:ring-sky-400/25 flex items-center justify-center shrink-0">
                      <Layers className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                        Đối chiếu bài giảng theo môn học
                      </h2>
                      <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                        Biểu đồ cột nhóm so sánh Tổng bài soạn với số bài Đã xuất bản của từng môn
                      </p>
                    </div>
                  </div>
                  <span className="text-[11.5px] font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {subjectRows.length} môn có bài
                  </span>
                </div>

                <SegmentedStackedBar
                  title="Tỷ lệ hoàn thiện:"
                  unitLabel="bài"
                  segments={[
                    {
                      id: 'pub',
                      label: 'Đã xuất bản',
                      count: metrics.published,
                      barClass: 'bg-emerald-600 dark:bg-emerald-500',
                      dotClass: 'bg-emerald-600 dark:bg-emerald-400',
                      textClass: 'text-emerald-700 dark:text-emerald-400',
                    },
                    {
                      id: 'pend',
                      label: 'Chờ duyệt 2 tầng',
                      count: metrics.pending,
                      barClass: 'bg-amber-500 dark:bg-amber-400',
                      dotClass: 'bg-amber-500 dark:bg-amber-400',
                      textClass: 'text-amber-700 dark:text-amber-400',
                    },
                    {
                      id: 'draft',
                      label: 'Bản nháp / Sửa',
                      count: metrics.draft,
                      barClass: 'bg-slate-400 dark:bg-slate-500',
                      dotClass: 'bg-slate-400 dark:bg-slate-500',
                    },
                  ]}
                />

                <ClusteredColumnChart
                  groups={clusteredSubjectGroups}
                  seriesA={{
                    label: 'Tổng bài soạn',
                    barClass: 'bg-sky-500/85 dark:bg-sky-400/80',
                    dotClass: 'bg-sky-500 dark:bg-sky-400',
                  }}
                  seriesB={{
                    label: 'Đã xuất bản',
                    barClass: 'bg-emerald-600 dark:bg-emerald-500',
                    dotClass: 'bg-emerald-600 dark:bg-emerald-400',
                  }}
                  selectedId={subjectFilter || null}
                  onSelect={(id) => onSelectSubject(subjectFilter === id ? '' : id)}
                  emptyMessage="Chưa có bài giảng phân bổ theo môn học."
                />
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
                <span>
                  {isDashboard
                    ? 'Bấm vào cột môn học bất kỳ để mở nhanh danh sách bài giảng của môn đó.'
                    : 'Bấm vào cột môn học bất kỳ để lọc nhanh danh sách bài giảng.'}
                </span>
                {subjectFilter && (
                  <button
                    type="button"
                    onClick={() => onSelectSubject('')}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                  >
                    Bỏ lọc môn <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};

export default LectureOverviewSection;
