import { isSystemManager } from '../../utils/portal';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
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
import { toast } from '../common/Toast';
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
import { useDeviceMode } from '../../contexts/DeviceModeContext';

const REFRESH_MS = 8_000;
const COLLAPSE_KEY = 'qk7_overview_collapsed';

const buildOverviewSignature = (res: CommandOverview): string =>
  JSON.stringify([
    res.documents?.total,
    res.documents?.new_7d,
    res.documents?.new_30d,
    res.approvals?.pending_requests,
    res.approvals?.pending_proposals,
    res.teaching?.ongoing_now,
    res.teaching?.hanging,
    res.teaching?.completed_today,
    res.rooms?.in_session,
    res.rooms?.maintenance,
    res.security?.failed_logins_24h,
    res.security?.screenshot_attempts_24h,
    res.security?.sensitive_views_24h,
    res.security?.unresolved_failed_logins_24h,
    res.security?.unresolved_screenshot_attempts_24h,
    res.security?.last_ack_at,
    res.library?.total,
    res.library?.total_views,
    res.library?.pending_uploads,
    res.library?.pending_edits,
  ]);

const formatAlertSourceLabel = (action: string, note?: string | null): string => {
  if (action === 'SCREENSHOT_ATTEMPT') return 'Chụp màn hình';
  if (action === 'LOGIN_FAIL_FP') return 'Đăng nhập lỗi · Hệ Thống Quản Lý Đào Tạo (2FA)';
  const lower = (note || '').toLowerCase();
  if (lower.includes('hệ thống quản lý đào tạo') || lower.includes('quản lý đào tạo') || lower.includes('đào tạo')) {
    return 'Đăng nhập lỗi · Hệ Thống Quản Lý Đào Tạo';
  }
  return 'Đăng nhập lỗi · Trung Tâm Dữ Liệu Số';
};

const formatAlertNoteText = (note?: string | null): string =>
  (note || '')
    .replace(/^\s*\[(Hệ Thống Quản Lý Đào Tạo|Trung Tâm Dữ Liệu Số)\]\s*/i, '')
    .trim();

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
  /** Ẩn nút Làm mới riêng khi trang chứa đã có nút đồng bộ chung */
  hideRefresh?: boolean;
}

/**
 * Tổng quan toàn hệ thống cho chỉ huy/quản lý (chỉ đọc).
 * Chỉ nên render khi người dùng có quyền COMMAND_VIEW; backend cũng kiểm tra lại.
 */
export const SystemOverviewPanel: React.FC<SystemOverviewPanelProps> = ({
  refreshSignal = 0,
  hideRefresh = false,
}) => {
  const { user, hasPermission } = useAuth();
  const { deviceMode } = useDeviceMode();
  const isIPad = deviceMode === 'ipad';
  const [data, setData] = useState<CommandOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
  const [ackingAlerts, setAckingAlerts] = useState(false);
  const [showAlertDetails, setShowAlertDetails] = useState(false);
  const criticalNotifiedRef = useRef(false);
  const lastSigRef = useRef<string>('');

  const load = useCallback(async (opts?: { silent?: boolean; forceTick?: boolean }) => {
    const silent = Boolean(opts?.silent);
    const forceTick = Boolean(opts?.forceTick);
    if (!silent) setLoading(true);
    try {
      const res = await commandService.getOverview();
      const nextSig = buildOverviewSignature(res);
      const changed = nextSig !== lastSigRef.current;
      lastSigRef.current = nextSig;
      setData(res);
      setError(null);
      if (forceTick || changed) {
        setTick((t) => t + 1);
      }
    } catch (e: any) {
      if (!silent) {
        setError(e?.message || 'Không tải được số liệu tổng quan');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load({ forceTick: true });
    const id = window.setInterval(() => {
      if (!document.hidden) load({ silent: true });
    }, REFRESH_MS);
    const onFocusOrVisible = () => {
      if (!document.hidden) load({ silent: true });
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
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
  const totalFailed24h = sec?.failed_logins_24h ?? 0;
  const totalScreenshots24h = sec?.screenshot_attempts_24h ?? 0;
  const totalViews24h = sec?.sensitive_views_24h ?? 0;
  const securityRisks24h = totalFailed24h + totalScreenshots24h;
  const unresolvedFailed24h = sec?.unresolved_failed_logins_24h ?? totalFailed24h;
  const unresolvedScreenshots24h = sec?.unresolved_screenshot_attempts_24h ?? totalScreenshots24h;
  const unresolvedRisks24h = unresolvedFailed24h + unresolvedScreenshots24h;
  const acknowledgedRisks24h = Math.max(0, securityRisks24h - unresolvedRisks24h);
  const canAuditSecurity = hasPermission('AUDIT_VIEW');
  const canManageSystem = isSystemManager(user); // liên kết sang Quản trị chỉ cho Admin / Nhân viên IT

  const approvalFlowPct = pendingTotal === 0 ? 100 : Math.max(0, Math.round((docTotal / (docTotal + pendingTotal)) * 100));
  // Mỗi sự cố chưa rà soát trừ 10%, hạ sàn về 0%: 0 sự cố = 100% (xanh), 1-2 = 90-80% (vàng), >=3 = <=70% (đỏ), <=40% = trầm trọng
  const securityHealthPct = unresolvedRisks24h === 0 ? 100 : Math.max(0, 100 - unresolvedRisks24h * 10);
  const securityTone: 'emerald' | 'amber' | 'rose' =
    unresolvedRisks24h === 0 ? 'emerald' : unresolvedRisks24h <= 2 ? 'amber' : 'rose';
  const isCriticalSecurity = unresolvedRisks24h > 0 && securityHealthPct <= 40;
  const initialLoading = loading && !data;

  useEffect(() => {
    if (isCriticalSecurity && !criticalNotifiedRef.current) {
      criticalNotifiedRef.current = true;
      toast.securityAlert(
        `Cảnh báo an ninh mức trầm trọng (${securityHealthPct}%): phát hiện ${unresolvedRisks24h} sự kiện chưa rà soát trong ngày. Vui lòng kiểm tra Nhật ký và Phiên online ngay.`,
        { title: 'CẢNH BÁO AN NINH TRẦM TRỌNG', badge: 'SOC-CRITICAL', duration: 7000 }
      );
    } else if (!isCriticalSecurity) {
      criticalNotifiedRef.current = false;
    }
  }, [isCriticalSecurity, securityHealthPct, unresolvedRisks24h]);

  const handleAckSecurityAlerts = async () => {
    if (ackingAlerts) return;
    setAckingAlerts(true);
    try {
      const res = await commandService.ackSecurityAlerts();
      toast.success(res.message || 'Đã xác nhận rà soát cảnh báo an ninh 24h.');
      setShowAlertDetails(false);
      await load({ forceTick: true });
    } catch (err: any) {
      toast.error(err?.message || 'Không thể xác nhận rà soát cảnh báo.');
    } finally {
      setAckingAlerts(false);
    }
  };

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
        <div data-tour="mon-ov-head" className="flex items-center gap-3 min-w-0">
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
          {!hideRefresh && (
            <button
              type="button"
              onClick={() => load({ forceTick: true })}
              disabled={loading}
              className={`inline-flex items-center gap-2 px-3 ${isIPad ? 'min-h-[44px]' : 'min-h-[44px] sm:min-h-[36px]'} rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-60 transition-colors cursor-pointer`}
            >
              <RotateCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
          )}
          <button data-tour="mon-collapse"
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            className={`inline-flex items-center gap-1.5 px-3 ${isIPad ? 'min-h-[44px]' : 'min-h-[44px] sm:min-h-[36px]'} rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer`}
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${collapsed ? 'rotate-0' : 'rotate-180'}`} />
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
              <button type="button" onClick={() => load({ forceTick: true })} className="font-semibold underline min-h-[44px] sm:min-h-0 cursor-pointer">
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
          <div data-tour="mon-kpi" className={`grid grid-cols-1 sm:grid-cols-2 ${isIPad ? '' : 'lg:grid-cols-4'} gap-3.5`}>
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
            <div data-tour="mon-gauges" className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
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
                tone={securityTone}
                sublabel={
                  isCriticalSecurity
                    ? `Nguy hiểm trầm trọng: ${unresolvedRisks24h} sự kiện chưa rà soát`
                    : unresolvedRisks24h > 0
                      ? `Phát hiện ${unresolvedRisks24h} sự kiện chưa rà soát trong 24 giờ`
                      : securityRisks24h > 0
                        ? `Đã rà soát ${securityRisks24h}/${securityRisks24h} cảnh báo trong 24 giờ`
                        : 'Không ghi nhận đăng nhập lỗi hay chụp màn hình'
                }
                refreshKey={tick}
              />
            </div>
          )}

          {/* ── KHỐI 1: HỆ THỐNG TÀI LIỆU (CỘT ĐỨNG 5 MÀU + XẾP HẠNG ĐƠN VỊ + DONUT THỂ LOẠI) ── */}
          <div data-tour="mon-docs">
            <SectionTitle
              icon={<FileText className="w-4 h-4" />}
              title="Hệ thống tài liệu"
              hint="Chỉ tính tài liệu trong cấp độ mật được phép xem"
              to={ROUTE_PATHS.MY_UNIT}
              toLabel="Mở tài liệu đơn vị"
            />
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Cột 1: Biểu đồ cột đứng 5 cấp độ mật */}
              <div data-tour="mon-doc-levels" className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-3 min-w-0">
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
              <div data-tour="mon-doc-units" className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col gap-3 min-w-0">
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

              {/* Cột 3: Donut loại văn bản (span trọn hàng trên màn 2 cột md để không để lại hố trắng 50%) */}
              <div data-tour="mon-doc-types" className="md:col-span-2 lg:col-span-1 bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col gap-3 min-w-0">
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

          {/* ── KHỐI CẢNH BÁO TRẦM TRỌNG KHI AN TOÀN AN NINH <= 40% (>= 6 SỰ CỐ CHƯA RÀ SOÁT) ── */}
          {isCriticalSecurity && (
            <div data-tour="mon-critical"
              role="alert"
              className="rounded-2xl border-2 border-rose-500/50 dark:border-rose-500/60 bg-rose-50/90 dark:bg-rose-950/35 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5"
            >
              <div className="flex items-start gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-extrabold text-rose-900 dark:text-rose-200">
                      Báo động an ninh mức trầm trọng ({securityHealthPct}%)
                    </h4>
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-rose-600 text-white tabular-nums">
                      {unresolvedRisks24h} sự kiện chưa rà soát trong 24 giờ
                    </span>
                  </div>
                  <p className="text-xs text-rose-800 dark:text-rose-300 leading-relaxed">
                    Khuyến nghị xử lý ngay: 1) Kiểm tra Nhật ký xác định tài khoản &amp; IP vi phạm, 2) Ngắt Phiên online đáng ngờ, 3) Khóa tạm tài khoản tái phạm rồi bấm Xác nhận đã rà soát.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                {canAuditSecurity && canManageSystem && (
                  <Link
                    to={`${ROUTE_PATHS.ADMIN}?tab=logs`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-500/40 text-xs font-bold text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors"
                  >
                    1. Mở Nhật ký
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                )}
                {canManageSystem && hasPermission('SESSION_VIEW') && (
                  <Link
                    to={`${ROUTE_PATHS.ADMIN}?tab=sessions`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-500/40 text-xs font-bold text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors"
                  >
                    2. Ngắt Phiên online
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                )}
                {canManageSystem && hasPermission('USER_VIEW') && (
                  <Link
                    to={`${ROUTE_PATHS.ADMIN}?tab=users`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-500/40 text-xs font-bold text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors"
                  >
                    3. Khóa tài khoản
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* ── KHỐI 3: HUẤN LUYỆN & AN NINH TRONG NGÀY ── */}
          <div className={`grid grid-cols-1 ${isIPad ? 'xl:grid-cols-2' : 'lg:grid-cols-2'} gap-4`}>
            {/* Trái: Bài giảng số & ca dạy */}
            <div data-tour="mon-lectures" className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3.5">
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

            {/* Phải: An ninh trong 24 giờ qua (Vừa Chart tỷ trọng + Vừa 3 KPI + Quy trình rà soát SOC) */}
            <div data-tour="mon-security" className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-7 h-7 rounded-lg ring-1 flex items-center justify-center shrink-0 ${
                      securityTone === 'rose'
                        ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-rose-600/20'
                        : securityTone === 'amber'
                          ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-600/20'
                          : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-600/20'
                    }`}
                  >
                    {unresolvedRisks24h > 0 ? <ShieldAlert className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
                  </span>
                  <div>
                    <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white">
                      An ninh trong 24 giờ qua
                    </h3>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ring-1 ${
                      securityTone === 'rose'
                        ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300'
                        : securityTone === 'amber'
                          ? 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300'
                          : 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300'
                    }`}
                  >
                    {unresolvedRisks24h > 0
                      ? `${unresolvedRisks24h} cảnh báo chưa rà soát`
                      : securityRisks24h > 0
                        ? `Đã rà soát ${acknowledgedRisks24h}/${securityRisks24h} cảnh báo`
                        : 'An toàn — không ghi nhận nguy cơ'}
                  </span>
                  {canAuditSecurity && canManageSystem && (
                    <Link
                      to={`${ROUTE_PATHS.ADMIN}?tab=logs`}
                      className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                    >
                      Nhật ký
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
              </div>

              {/* Thanh tỷ trọng sự kiện an ninh 24h (đối xứng với Cơ cấu bài giảng bên cột trái) */}
              <SegmentedStackedBar
                title="Phân tầng sự kiện 24h:"
                unitLabel="lượt"
                emptyLabel="Chưa phát sinh sự kiện bảo mật trong 24 giờ"
                segments={[
                  {
                    id: 'shot',
                    label: 'Chặn chụp màn hình',
                    count: totalScreenshots24h,
                    barClass: 'bg-rose-600 dark:bg-rose-500',
                    dotClass: 'bg-rose-600 dark:bg-rose-400',
                    textClass: 'text-rose-700 dark:text-rose-400',
                  },
                  {
                    id: 'fail',
                    label: 'Đăng nhập lỗi',
                    count: totalFailed24h,
                    barClass: 'bg-orange-500 dark:bg-orange-400',
                    dotClass: 'bg-orange-500 dark:bg-orange-400',
                    textClass: 'text-orange-700 dark:text-orange-400',
                  },
                  {
                    id: 'views',
                    label: 'Xem mật (2FA)',
                    count: totalViews24h,
                    barClass: 'bg-amber-500 dark:bg-amber-400',
                    dotClass: 'bg-amber-500 dark:bg-amber-400',
                    textClass: 'text-amber-700 dark:text-amber-400',
                  },
                ]}
              />

              {/* 3 Thẻ KPI 24h */}
              <div data-tour="mon-sec-cards" className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div
                  className={`rounded-xl border p-3 ${
                    unresolvedFailed24h > 0
                      ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50/60 dark:bg-rose-500/10'
                      : 'border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Đăng nhập thất bại</span>
                    <UserX
                      className={`w-4 h-4 shrink-0 ${
                        unresolvedFailed24h > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'
                      }`}
                    />
                  </div>
                  <div
                    className={`mt-1.5 text-xl font-extrabold tabular-nums ${
                      unresolvedFailed24h > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    <RollingNumber value={totalFailed24h} refreshKey={tick} />
                  </div>
                  <div className="mt-0.5 text-[11px]">
                    {totalFailed24h > 0 && unresolvedFailed24h === 0 ? (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">Đã rà soát</span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">Lượt sai thông tin</span>
                    )}
                  </div>
                </div>

                <div
                  className={`rounded-xl border p-3 ${
                    unresolvedScreenshots24h > 0
                      ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50/60 dark:bg-rose-500/10'
                      : totalScreenshots24h > 0
                        ? 'border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-500/10'
                        : 'border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Cố chụp màn hình</span>
                    <CameraOff
                      className={`w-4 h-4 shrink-0 ${
                        unresolvedScreenshots24h > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : totalScreenshots24h > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400'
                      }`}
                    />
                  </div>
                  <div
                    className={`mt-1.5 text-xl font-extrabold tabular-nums ${
                      unresolvedScreenshots24h > 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : totalScreenshots24h > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    <RollingNumber value={totalScreenshots24h} refreshKey={tick} />
                  </div>
                  <div className="mt-0.5 text-[11px]">
                    {totalScreenshots24h > 0 && unresolvedScreenshots24h === 0 ? (
                      <span className="text-slate-500 dark:text-slate-400">
                        Lá chắn đã chặn ·{' '}
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">Đã rà soát</span>
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">Lá chắn đã chặn</span>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/75 dark:bg-white/[0.025] p-3">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Xem mật (Cấp 3–5)</span>
                    <Eye className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="mt-1.5 text-xl font-extrabold tabular-nums text-amber-700 dark:text-amber-400">
                    <RollingNumber value={totalViews24h} refreshKey={tick} />
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Đã xác thực vân tay</div>
                </div>
              </div>

              {/* Thanh hành động rà soát cảnh báo SOC dành cho Admin / Kiểm toán (AUDIT_VIEW) */}
              {canAuditSecurity && securityRisks24h > 0 && (
                <div data-tour="mon-sec-actions" className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.02] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setShowAlertDetails((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
                    >
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAlertDetails ? 'rotate-180' : ''}`} />
                      <span>
                        {showAlertDetails
                          ? 'Ẩn chi tiết cảnh báo 24h'
                          : `Xem ${sec?.recent_alerts?.length || securityRisks24h} cảnh báo gần nhất để rà soát`}
                      </span>
                    </button>

                    {unresolvedRisks24h > 0 ? (
                      <button
                        type="button"
                        onClick={handleAckSecurityAlerts}
                        disabled={ackingAlerts}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {ackingAlerts ? 'Đang ghi nhận...' : 'Xác nhận đã rà soát'}
                        </span>
                      </button>
                    ) : (
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        Đã rà soát lúc{' '}
                        {sec?.last_ack_at
                          ? new Date(sec.last_ack_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                          : ''}
                        {sec?.last_ack_by ? ` · ${sec.last_ack_by}` : ''}
                      </span>
                    )}
                  </div>

                  {showAlertDetails && sec?.recent_alerts && sec.recent_alerts.length > 0 && (
                    <div data-tour="mon-sec-details" className="space-y-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06] max-h-[180px] overflow-y-auto pr-1">
                      {sec.recent_alerts.map((al) => (
                        <div
                          key={al.log_id}
                          className="flex items-center justify-between gap-2 text-[11.5px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200/70 dark:border-white/[0.06]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  al.acknowledged
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                    : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                                }`}
                              >
                                {formatAlertSourceLabel(al.action, al.note)}
                              </span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {al.user_name}
                              </span>
                              {al.unit_name && (
                                <span className="text-slate-400 dark:text-slate-500 truncate">
                                  · {al.unit_name}
                                </span>
                              )}
                            </div>
                            {formatAlertNoteText(al.note) && (
                              <div className="mt-0.5 text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                                {formatAlertNoteText(al.note)}
                              </div>
                            )}
                          </div>
                          <span className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0 whitespace-nowrap">
                            {new Date(al.timestamp).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                            {al.acknowledged && (
                              <span className="ml-1 font-semibold text-emerald-700 dark:text-emerald-400">
                                · Đã rà soát
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default SystemOverviewPanel;
