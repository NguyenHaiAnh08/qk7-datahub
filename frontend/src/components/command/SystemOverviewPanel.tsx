import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CameraOff,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Eye,
  FileText,
  Gauge,
  GraduationCap,
  Layers,
  Lock,
  Radio,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  UserX,
} from 'lucide-react';
import { RollingNumber } from '../common/RollingNumber';
import {
  EditorialDonutChart,
  EditorialKpiCard,
  QK7_CHART_PALETTE,
  RadialArcGauge,
  SECURITY_LEVEL_COLORS,
  SegmentedStackedBar,
  VerticalColumnChart,
} from '../common/EditorialKpiPrimitives';
import { SectionTitle } from './overviewParts';
import { LibraryMonitorSection } from './LibraryMonitorSection';
import { commandService, CommandOverview } from '../../services/commandService';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { useAuth } from '../../hooks/useAuth';

const REFRESH_MS = 60_000;
const COLLAPSE_KEY = 'qk7_overview_collapsed';

const LECTURE_STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Bản nháp',
  PENDING_FACULTY: 'Chờ khoa duyệt',
  PENDING_TRAINING: 'Chờ phòng đào tạo duyệt',
  PUBLISHED: 'Đã phát hành',
  REJECTED: 'Bị từ chối',
  ARCHIVED: 'Đã lưu trữ',
};
const LECTURE_STATUS_ORDER = ['PUBLISHED', 'PENDING_TRAINING', 'PENDING_FACULTY', 'DRAFT', 'REJECTED', 'ARCHIVED'];

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

const formatMinutes = (m: number): string => {
  const v = Math.max(0, Math.round(m || 0));
  const h = Math.floor(v / 60);
  const r = v % 60;
  if (h === 0) return `${r} phút`;
  return r === 0 ? `${h} giờ` : `${h}g ${r}p`;
};

const readCollapsed = (): boolean => {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
};

export interface SystemOverviewPanelProps {
  /** Đổi giá trị này để buộc tải lại (vd: nút Làm mới của trang chứa) */
  refreshSignal?: number;
}

/**
 * Tổng quan toàn hệ thống cho chỉ huy/quản lý (chỉ đọc).
 * Chỉ nên render khi người dùng có quyền COMMAND_VIEW; backend cũng kiểm tra lại.
 */
export const SystemOverviewPanel: React.FC<SystemOverviewPanelProps> = ({ refreshSignal = 0 }) => {
  const { user, hasPermission } = useAuth();
  const [data, setData] = useState<CommandOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await commandService.getOverview();
      setData(res);
      setError(null);
      setTick((t) => t + 1);
    } catch (e: any) {
      setError(e?.message || 'Không tải được số liệu tổng quan');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(load, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load, refreshSignal]);

  const toggle = () => {
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        /* bỏ qua */
      }
      return next;
    });
  };

  const levelColumnItems = useMemo(
    () =>
      (data?.by_level || []).map((l) => {
        const num = Number(l.level_id);
        const color = SECURITY_LEVEL_COLORS[num] || QK7_CHART_PALETTE[0];
        return {
          id: String(l.level_id),
          label: l.name,
          shortLabel: l.name,
          count: l.n,
          barClass: color.bar,
          textClass: color.text,
        };
      }),
    [data]
  );

  const unitRows = useMemo(() => (data?.by_unit || []).slice(0, 6), [data]);
  const maxUnitDocs = Math.max(1, ...unitRows.map((u) => u.n));
  const totalUnitDocs = unitRows.reduce((s, u) => s + u.n, 0);

  const typeDonutItems = useMemo(
    () =>
      (data?.by_type || []).map((t) => ({
        id: String(t.type_id),
        label: t.name,
        count: t.n,
      })),
    [data]
  );

  const lectureRows = useMemo(() => {
    const s = data?.lectures.by_status || {};
    const keys = [
      ...LECTURE_STATUS_ORDER.filter((k) => s[k] !== undefined),
      ...Object.keys(s).filter((k) => !LECTURE_STATUS_ORDER.includes(k)),
    ];
    return keys.map((k) => ({ key: k, label: LECTURE_STATUS_LABEL[k] || k, n: s[k] }));
  }, [data]);

  const pendingTotal = (data?.approvals.pending_requests || 0) + (data?.approvals.pending_proposals || 0);
  const totalLectures = lectureRows.reduce((a, r) => a + r.n, 0);
  const published = data?.lectures.by_status?.PUBLISHED ?? 0;
  const pendingLectures =
    (data?.lectures.by_status?.PENDING_FACULTY ?? 0) + (data?.lectures.by_status?.PENDING_TRAINING ?? 0);
  const draftOtherLectures = Math.max(0, totalLectures - published - pendingLectures);
  const publishedPct = pct(published, totalLectures);
  const docTotal = data?.documents.total ?? 0;
  const docNew30Pct = pct(data?.documents.new_30d ?? 0, docTotal);

  const t = data?.teaching;
  const sec = data?.security;
  const securityRisks24h = (sec?.failed_logins_24h ?? 0) + (sec?.screenshot_attempts_24h ?? 0);
  const approvalFlowPct = pendingTotal === 0 ? 100 : Math.max(0, Math.round((docTotal / (docTotal + pendingTotal)) * 100));
  const securityHealthPct = securityRisks24h === 0 ? 100 : Math.max(15, 100 - securityRisks24h * 15);
  const initialLoading = loading && !data;

  const scopeText = data?.scope.restricted
    ? `${user?.unit_name || data.scope.root_unit || 'Đơn vị của bạn'} và các đơn vị trực thuộc`
    : 'Toàn trường';

  return (
    <section
      aria-label="Tổng quan toàn hệ thống"
      className="bg-white/95 dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-xs"
    >
      {/* Header Tổng quan toàn hệ thống */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 sm:p-5 border-b border-slate-100 dark:border-white/[0.06]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 ring-1 ring-emerald-600/20 dark:ring-emerald-400/25 flex items-center justify-center text-emerald-700 dark:text-emerald-300 shrink-0">
            <Gauge className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-snug">
              Tổng quan toàn hệ thống
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              Phạm vi: <strong className="text-slate-700 dark:text-slate-200">{scopeText}</strong>
              {data && ` · Tài liệu đến cấp ${data.clearance}`}
              {data && ` · Cập nhật ${new Date(data.generated_at).toLocaleTimeString('vi-VN')}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3 min-h-[44px] sm:min-h-[36px] rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RotateCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            className="inline-flex items-center gap-1.5 px-3 min-h-[44px] sm:min-h-[36px] rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
            {collapsed ? 'Mở rộng' : 'Thu gọn'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-4 sm:p-5 space-y-6">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-300 px-4 py-3 text-sm flex items-center justify-between gap-3"
            >
              <span>{error}</span>
              <button type="button" onClick={load} className="font-semibold underline min-h-[44px] sm:min-h-0 cursor-pointer">
                Thử lại
              </button>
            </div>
          )}

          {data && data.degraded.length > 0 && (
            <div
              role="status"
              className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 px-4 py-3 text-sm flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>Một số khối số liệu chưa tải được ({data.degraded.join(', ')}). Các khối còn lại vẫn chính xác.</span>
            </div>
          )}

          {/* ── 4 THẺ KPI CHỦ CHỐT TOÀN HỆ THỐNG ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <EditorialKpiCard
              tone="emerald"
              label="Tài liệu số"
              icon={<FileText className="w-[18px] h-[18px]" />}
              loading={initialLoading}
              badge={
                data && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300">
                    +{data.documents.new_7d} / 7 ngày
                  </span>
                )
              }
              gauge={
                data
                  ? {
                      label: 'Bổ sung mới trong 30 ngày',
                      rightLabel: `+${data.documents.new_30d} (${docNew30Pct}%)`,
                      percent: docNew30Pct,
                    }
                  : undefined
              }
              footerLeft={data ? `Phạm vi đến Cấp ${data.clearance}` : undefined}
            >
              {data ? (
                <>
                  <RollingNumber value={data.documents.total} refreshKey={tick} />
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">văn bản</span>
                </>
              ) : (
                '—'
              )}
            </EditorialKpiCard>

            <EditorialKpiCard
              tone={pendingTotal > 0 ? 'amber' : 'emerald'}
              label="Chờ phê duyệt"
              icon={<ClipboardCheck className="w-[18px] h-[18px]" />}
              loading={initialLoading}
              badge={
                data && (
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ring-1 ${
                      pendingTotal === 0
                        ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300'
                        : 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300'
                    }`}
                  >
                    {pendingTotal === 0 ? 'Không tồn đọng' : 'Cần xử lý'}
                  </span>
                )
              }
              gauge={
                data
                  ? {
                      label: 'Đề xuất sửa / Yêu cầu quyền',
                      rightLabel: `${data.approvals.pending_proposals} sửa · ${data.approvals.pending_requests} YC`,
                      percent: pendingTotal > 0 ? pct(data.approvals.pending_proposals, pendingTotal) : 0,
                      tone: 'amber',
                    }
                  : undefined
              }
              footerLeft="Hàng chờ phê duyệt bảo mật"
            >
              {data ? (
                <>
                  <RollingNumber value={pendingTotal} refreshKey={tick} />
                  <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">hồ sơ</span>
                </>
              ) : (
                '—'
              )}
            </EditorialKpiCard>

            <EditorialKpiCard
              tone="sky"
              label="Bài giảng đã phát hành"
              icon={<GraduationCap className="w-[18px] h-[18px]" />}
              loading={initialLoading}
              badge={
                data && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-sky-50 text-sky-800 ring-1 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300">
                    {publishedPct}% sẵn sàng
                  </span>
                )
              }
              gauge={
                data
                  ? {
                      label: 'Sẵn sàng giảng dạy / Tổng bài',
                      rightLabel: `${published}/${totalLectures} bài`,
                      percent: publishedPct,
                    }
                  : undefined
              }
              footerLeft={`${t?.ongoing_now ?? 0} ca đang giảng dạy trực tiếp`}
            >
              {data ? (
                <>
                  <RollingNumber value={published} refreshKey={tick} />
                  <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">bài giảng</span>
                </>
              ) : (
                '—'
              )}
            </EditorialKpiCard>

            <EditorialKpiCard
              tone={(t?.hanging ?? 0) > 0 ? 'rose' : 'teal'}
              label="Giờ giảng hôm nay"
              icon={<Clock className="w-[18px] h-[18px]" />}
              loading={initialLoading}
              badge={
                t && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-teal-50 text-teal-800 ring-1 ring-teal-600/20 dark:bg-teal-500/15 dark:text-teal-300">
                    {t.completed_today} ca xong
                  </span>
                )
              }
              gauge={
                t
                  ? {
                      label: 'Tỷ trọng hôm nay / 30 ngày',
                      rightLabel: `30 ngày: ${formatMinutes(t.minutes_30d)}`,
                      percent: pct(t.minutes_today, t.minutes_30d),
                    }
                  : undefined
              }
              footerLeft={
                (t?.hanging ?? 0) > 0
                  ? `Cảnh báo: ${t?.hanging} ca quá giờ chưa đóng`
                  : 'Tiến độ giảng đường ổn định'
              }
            >
              {t ? <span>{formatMinutes(t.minutes_today)}</span> : '—'}
            </EditorialKpiCard>
          </div>

          {/* ── CỤM 3 ĐỒNG HỒ CUNG TRÒN SỨC KHỎE HỆ THỐNG (RADIAL ARC GAUGES) ── */}
          {data && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <RadialArcGauge
                title="Độ sẵn sàng bài giảng"
                valuePct={publishedPct}
                targetPct={90}
                tone={publishedPct >= 90 ? 'emerald' : 'amber'}
                sublabel={`${published}/${totalLectures} bài giảng đã xuất bản`}
                refreshKey={tick}
              />
              <RadialArcGauge
                title="Thông suốt phê duyệt"
                valuePct={approvalFlowPct}
                targetPct={95}
                tone={pendingTotal === 0 ? 'sky' : 'amber'}
                sublabel={
                  pendingTotal === 0
                    ? 'Không có hồ sơ tồn đọng chờ duyệt'
                    : `Còn ${pendingTotal} hồ sơ đang chờ xử lý`
                }
                refreshKey={tick}
              />
              <RadialArcGauge
                title="An toàn an ninh 24 giờ"
                valuePct={securityHealthPct}
                targetPct={100}
                tone={securityRisks24h === 0 ? 'emerald' : 'rose'}
                sublabel={
                  securityRisks24h === 0
                    ? 'Không ghi nhận đăng nhập lỗi hay chụp màn hình'
                    : `Phát hiện ${securityRisks24h} sự kiện cần rà soát`
                }
                refreshKey={tick}
              />
            </div>
          )}

          {/* ── KHỐI 1: HỆ THỐNG TÀI LIỆU (CỘT ĐỨNG 5 MÀU + XẾP HẠNG ĐƠN VỊ + DONUT THỂ LOẠI) ── */}
          <div>
            <SectionTitle
              icon={<FileText className="w-4 h-4" />}
              title="Hệ thống tài liệu"
              hint="Chỉ tính tài liệu trong cấp độ mật được phép xem"
              to={ROUTE_PATHS.MY_UNIT}
              toLabel="Mở tài liệu đơn vị"
            />
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Cột 1: Biểu đồ cột đứng 5 cấp độ mật */}
              <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Phân bổ 5 cấp độ mật</span>
                  </h4>
                  <span className="text-[11px] font-semibold text-slate-400 tabular-nums">{docTotal} Văn bản</span>
                </div>
                <VerticalColumnChart
                  items={levelColumnItems}
                  unitLabel="Văn bản"
                  emptyMessage="Chưa có dữ liệu cấp độ mật."
                />
                <p className="text-[11px] text-slate-400 dark:text-slate-500 pt-2 border-t border-slate-100 dark:border-white/[0.05]">
                  Cấp 3–5 bắt buộc xác thực sinh trắc học vân tay khi mở xem.
                </p>
              </div>

              {/* Cột 2: Đơn vị ban hành (xếp hạng rõ tỷ trọng) */}
              <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>Theo đơn vị ban hành</span>
                  </h4>
                  <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                    {unitRows.length} đơn vị
                  </span>
                </div>
                {unitRows.length > 0 ? (
                  <div className="space-y-2.5 flex-1">
                    {unitRows.map((u, idx) => {
                      const barPct = Math.max(8, Math.round((u.n / maxUnitDocs) * 100));
                      const sharePct = pct(u.n, totalUnitDocs);
                      return (
                        <div
                          key={u.unit_id}
                          className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-white/[0.025] border border-slate-100 dark:border-white/[0.05] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="w-5 h-5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-[10px] font-extrabold tabular-nums flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {u.name}
                              </span>
                            </span>
                            <span className="tabular-nums font-bold text-slate-900 dark:text-white shrink-0 whitespace-nowrap">
                              {u.n}
                              <span className="ml-1 font-medium text-slate-400">({sharePct}%)</span>
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-emerald-700 to-teal-500 dark:from-emerald-500 dark:to-teal-400 motion-safe:transition-[width] motion-safe:duration-300"
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-500 dark:text-slate-400">
                    Chưa có dữ liệu đơn vị ban hành.
                  </div>
                )}
              </div>

              {/* Cột 3: Donut loại văn bản */}
              <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span>Theo loại văn bản</span>
                  </h4>
                  <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                    {typeDonutItems.length} loại
                  </span>
                </div>
                <EditorialDonutChart
                  size="sm"
                  items={typeDonutItems}
                  total={docTotal}
                  unitLabel="Văn bản"
                  subSummary={`${typeDonutItems.filter((x) => x.count > 0).length} thể loại`}
                  refreshKey={tick}
                  maxListHeightClass="max-h-[210px]"
                />
              </div>
            </div>
          </div>

          {/* ── KHỐI 2: THƯ VIỆN SỐ ── */}
          {data?.library && (
            <LibraryMonitorSection
              data={data.library}
              restricted={data.scope.restricted}
              refreshKey={tick}
            />
          )}

          {/* ── KHỐI 3: HUẤN LUYỆN & AN NINH 24 GIỜ QUA ── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Trái: Bài giảng số & ca dạy */}
            <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3.5">
              <SectionTitle
                icon={<GraduationCap className="w-4 h-4" />}
                title="Bài giảng số và ca dạy"
                to={hasPermission('LECTURE_VIEW') ? ROUTE_PATHS.LECTURES : undefined}
                toLabel="Mở bài giảng"
              />

              <SegmentedStackedBar
                title="Cơ cấu bài giảng:"
                unitLabel="bài"
                segments={[
                  {
                    id: 'pub',
                    label: 'Đã phát hành',
                    count: published,
                    barClass: 'bg-emerald-600 dark:bg-emerald-500',
                    dotClass: 'bg-emerald-600 dark:bg-emerald-400',
                    textClass: 'text-emerald-700 dark:text-emerald-400',
                  },
                  {
                    id: 'pend',
                    label: 'Chờ duyệt',
                    count: pendingLectures,
                    barClass: 'bg-amber-500 dark:bg-amber-400',
                    dotClass: 'bg-amber-500 dark:bg-amber-400',
                    textClass: 'text-amber-700 dark:text-amber-400',
                  },
                  {
                    id: 'other',
                    label: 'Nháp / Khác',
                    count: draftOtherLectures,
                    barClass: 'bg-slate-400 dark:bg-slate-500',
                    dotClass: 'bg-slate-400 dark:bg-slate-500',
                  },
                ]}
              />

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025] p-3">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Đã phát hành
                  </div>
                  <div className="mt-1.5 text-xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {published}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025] p-3">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    Ca đang diễn ra
                  </div>
                  <div className="mt-1.5 text-xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                    {t?.ongoing_now ?? 0}
                  </div>
                </div>

                <div
                  className={`rounded-xl border p-3 col-span-2 sm:col-span-1 ${
                    (t?.hanging ?? 0) > 0
                      ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50/70 dark:bg-rose-500/10'
                      : 'border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025]'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <AlertTriangle
                      className={`w-3.5 h-3.5 ${(t?.hanging ?? 0) > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'}`}
                    />
                    Ca quá giờ
                  </div>
                  <div
                    className={`mt-1.5 text-xl font-extrabold tabular-nums ${
                      (t?.hanging ?? 0) > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {t?.hanging ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* Phải: An ninh trong 24 giờ qua */}
            <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-7 h-7 rounded-lg ring-1 flex items-center justify-center shrink-0 ${
                      securityRisks24h > 0
                        ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-rose-600/20'
                        : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-600/20'
                    }`}
                  >
                    {securityRisks24h > 0 ? <ShieldAlert className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
                  </span>
                  <div>
                    <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white">
                      An ninh trong 24 giờ qua
                    </h3>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ring-1 ${
                    securityRisks24h > 0
                      ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300'
                      : 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300'
                  }`}
                >
                  {securityRisks24h > 0 ? `${securityRisks24h} cảnh báo cần lưu ý` : 'An toàn — không ghi nhận nguy cơ'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div
                  className={`rounded-xl border p-3.5 ${
                    (sec?.failed_logins_24h ?? 0) > 0
                      ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50/60 dark:bg-rose-500/10'
                      : 'border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Đăng nhập thất bại</span>
                    <UserX
                      className={`w-4 h-4 shrink-0 ${
                        (sec?.failed_logins_24h ?? 0) > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'
                      }`}
                    />
                  </div>
                  <div
                    className={`mt-2 text-2xl font-extrabold tabular-nums ${
                      (sec?.failed_logins_24h ?? 0) > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {sec?.failed_logins_24h ?? 0}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Lượt sai thông tin</div>
                </div>

                <div
                  className={`rounded-xl border p-3.5 ${
                    (sec?.screenshot_attempts_24h ?? 0) > 0
                      ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50/60 dark:bg-rose-500/10'
                      : 'border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Cố chụp màn hình</span>
                    <CameraOff
                      className={`w-4 h-4 shrink-0 ${
                        (sec?.screenshot_attempts_24h ?? 0) > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'
                      }`}
                    />
                  </div>
                  <div
                    className={`mt-2 text-2xl font-extrabold tabular-nums ${
                      (sec?.screenshot_attempts_24h ?? 0) > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {sec?.screenshot_attempts_24h ?? 0}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Lá chắn đã chặn</div>
                </div>

                <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025] p-3.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Xem mật (Cấp 3–5)</span>
                    <Eye className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="mt-2 text-2xl font-extrabold tabular-nums text-amber-700 dark:text-amber-400">
                    {sec?.sensitive_views_24h ?? 0}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Đã xác thực vân tay</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default SystemOverviewPanel;
