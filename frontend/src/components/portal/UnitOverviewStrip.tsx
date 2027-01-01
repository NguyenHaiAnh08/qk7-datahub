import React, { useMemo } from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Building2,
  FileCheck2,
  KeyRound,
  Layers,
  PieChart,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { DocumentItem, MetaData } from '../../types';
import { formatDate } from '../../utils/dateUtils';
import { formatFileSize } from '../../utils/formatFileSize';
import { RollingNumber } from '../common/RollingNumber';
import {
  ClusteredColumnChart,
  EditorialAreaTrendChart,
  EditorialDonutChart,
  EditorialKpiCard,
  RadialArcGauge,
  DOCUMENT_SECURITY_LEVEL_COLORS,
  SegmentedStackedBar,
  VerticalColumnChart,
} from '../common/EditorialKpiPrimitives';
import { useDeviceMode } from '../../contexts/DeviceModeContext';

export interface UnitScopeOption {
  unit_id: string;
  name: string;
  badge: string;
}

export interface UnitOverviewStripProps {
  /** Danh sách văn bản đang hiển thị (sau khi áp dụng bộ lọc) */
  documents: DocumentItem[];
  /** Toàn bộ văn bản của phạm vi đơn vị đang chọn (không bị lọc loại/mức mật) */
  allUnitDocuments?: DocumentItem[];
  /** Toàn bộ văn bản của cả cây đơn vị trực thuộc (dùng so sánh bộ phận trực thuộc khi lọc 1 đơn vị con) */
  unscopedUnitDocuments?: DocumentItem[];
  /** Metadata thể loại & cấp độ mật */
  meta?: MetaData;
  /** Tên đơn vị đang hiển thị */
  unitName?: string;
  /** Cấp độ bảo mật của user hiện tại */
  userClearanceLevel: number;
  /** Tên cấp độ bảo mật của user */
  userLevelName: string;
  /** Tên người dùng */
  userName?: string;
  /** Bộ lọc độ mật hiện tại */
  selectedLevel: number | '';
  /** Callback lọc nhanh theo mức độ mật */
  onSelectLevel: (level: number | '') => void;
  /** Bộ lọc thể loại hiện tại */
  selectedType?: string;
  /** Callback lọc nhanh theo thể loại */
  onSelectType?: (typeId: string) => void;
  /** Danh sách đơn vị cha / con trong phạm vi đơn vị của tôi */
  unitOptions?: UnitScopeOption[];
  /** Đơn vị con/cha đang lọc */
  selectedUnitScope?: string;
  /** Callback lọc nhanh theo đơn vị con/cha */
  onSelectUnitScope?: (unitId: string) => void;
  /** Callback reset toàn bộ bộ lọc */
  onResetFilters: () => void;
  /** Callback hiển thị thông báo toast nhỏ nếu cần */
  onCardClickToast?: (message: string) => void;
  /** Key kích hoạt hiệu ứng lăn số lại khi dữ liệu tải xong */
  refreshKey?: number | string;
}

const SECURITY_LEVELS = [
  { id: 1, label: 'Công khai', shortLabel: 'Cấp 1', barClass: 'bg-emerald-600 dark:bg-emerald-500', textClass: 'text-emerald-700 dark:text-emerald-400' },
  { id: 2, label: 'Nội bộ', shortLabel: 'Cấp 2', barClass: 'bg-sky-600 dark:bg-sky-400', textClass: 'text-sky-700 dark:text-sky-400' },
  { id: 3, label: 'Mật', shortLabel: 'Cấp 3', barClass: 'bg-amber-500 dark:bg-amber-400', textClass: 'text-amber-700 dark:text-amber-400' },
  { id: 4, label: 'Tối mật', shortLabel: 'Cấp 4', barClass: 'bg-orange-600 dark:bg-orange-400', textClass: 'text-orange-700 dark:text-orange-400' },
  { id: 5, label: 'Tuyệt mật', shortLabel: 'Cấp 5', barClass: 'bg-rose-600 dark:bg-rose-500', textClass: 'text-rose-700 dark:text-rose-400' },
] as const;

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export const UnitOverviewStrip: React.FC<UnitOverviewStripProps> = ({
  documents,
  allUnitDocuments,
  unscopedUnitDocuments,
  meta,
  unitName,
  userClearanceLevel,
  userLevelName,
  selectedLevel,
  onSelectLevel,
  selectedType = '',
  onSelectType,
  unitOptions = [],
  selectedUnitScope = '',
  onSelectUnitScope,
  onResetFilters,
  onCardClickToast,
  refreshKey,
}) => {
  const { deviceMode } = useDeviceMode();
  const isIPad = deviceMode === 'ipad';
  const sourceDocs = allUnitDocuments && allUnitDocuments.length > 0 ? allUnitDocuments : documents;
  const subUnitBaseDocs =
    unscopedUnitDocuments && unscopedUnitDocuments.length > 0 ? unscopedUnitDocuments : sourceDocs;

  // 1. Chỉ số tổng hợp KPI cốt lõi của đơn vị
  const metrics = useMemo(() => {
    const total = sourceDocs.length;
    const totalBytes = sourceDocs.reduce(
      (sum, d) => sum + (Number(d.file_size_bytes ?? d.file_size) || 0),
      0
    );

    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const recentCount = sourceDocs.filter((d) => {
      const raw = d.issued_date || d.issue_date || d.created_at;
      if (!raw) return false;
      const t = new Date(raw).getTime();
      return !isNaN(t) && t >= thirtyDaysAgo;
    }).length;

    const lv1 = sourceDocs.filter((d) => (d.security_level_id || 1) === 1).length;
    const lv2 = sourceDocs.filter((d) => (d.security_level_id || 1) === 2).length;
    const lv3 = sourceDocs.filter((d) => (d.security_level_id || 1) === 3).length;
    const lv4 = sourceDocs.filter((d) => (d.security_level_id || 1) === 4).length;
    const lv5 = sourceDocs.filter((d) => (d.security_level_id || 1) === 5).length;

    const publicInternalCount = lv1 + lv2;
    const classifiedCount = lv3 + lv4 + lv5;
    const topSecretCount = lv4 + lv5;

    const accessibleCount = sourceDocs.filter(
      (d) => (d.security_level_id || 1) <= userClearanceLevel
    ).length;
    const restrictedCount = Math.max(0, total - accessibleCount);

    const standardizedCount = sourceDocs.filter(
      (d) =>
        Boolean(d.issuing_unit_id || d.unit_id || d.unit_name) &&
        Boolean(d.doc_type_id || d.type_id || d.doc_type_name || d.type_name)
    ).length;

    const sortedDates = [...sourceDocs]
      .filter((d) => d.issued_date || d.issue_date || d.created_at)
      .sort(
        (a, b) =>
          new Date(b.issued_date || b.issue_date || b.created_at || 0).getTime() -
          new Date(a.issued_date || a.issue_date || a.created_at || 0).getTime()
      );
    const latestDateStr = sortedDates[0]
      ? formatDate(sortedDates[0].issued_date || sortedDates[0].issue_date || sortedDates[0].created_at)
      : 'Chưa có văn bản';

    const preferredSecretLevel: number =
      lv3 > 0 ? 3 : lv4 > 0 ? 4 : lv5 > 0 ? 5 : 3;

    return {
      total,
      totalBytes,
      recentCount,
      lv1,
      lv2,
      lv3,
      lv4,
      lv5,
      publicInternalCount,
      classifiedCount,
      topSecretCount,
      accessibleCount,
      restrictedCount,
      standardizedCount,
      latestDateStr,
      preferredSecretLevel,
      publicPct: total > 0 ? pct(publicInternalCount, total) : 100,
      classifiedPct: pct(classifiedCount, total),
      accessiblePct: total > 0 ? pct(accessibleCount, total) : 100,
      standardizedPct: total > 0 ? pct(standardizedCount, total) : 100,
    };
  }, [sourceDocs, userClearanceLevel]);

  // 2. Dữ liệu Biểu đồ Cột đứng 5 cấp độ mật
  const levelColumnItems = useMemo(() => {
    const labelMap = new Map<number, string>();
    (meta?.levels || []).forEach((l) => labelMap.set(l.level_id, l.name));

    return SECURITY_LEVELS.map((cfg) => ({
      id: String(cfg.id),
      label: labelMap.get(cfg.id) || cfg.label,
      shortLabel: labelMap.get(cfg.id) || cfg.label,
      count: sourceDocs.filter((d) => (d.security_level_id || 1) === cfg.id).length,
      barClass: cfg.barClass,
      textClass: cfg.textClass,
    }));
  }, [sourceDocs, meta?.levels]);

  // 3. Dữ liệu Biểu đồ Donut cơ cấu thể loại văn bản
  const typeDonutItems = useMemo(() => {
    const countsById: Record<string, number> = {};
    const countsByName: Record<string, number> = {};
    const fallbackLabels: Record<string, string> = {};

    sourceDocs.forEach((d) => {
      const tId = d.doc_type_id || d.type_id || '';
      const tName = (d.doc_type_name || d.type_name || 'Văn bản khác').trim();
      if (tId) {
        countsById[tId] = (countsById[tId] || 0) + 1;
        if (!fallbackLabels[tId]) fallbackLabels[tId] = tName;
      }
      const norm = tName.toLowerCase();
      countsByName[norm] = (countsByName[norm] || 0) + 1;
    });

    if (meta?.types && meta.types.length > 0) {
      return meta.types
        .map((t) => ({
          id: t.type_id,
          label: t.name,
          count: countsById[t.type_id] ?? countsByName[t.name.trim().toLowerCase()] ?? 0,
        }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'vi'));
    }

    return Object.entries(countsById)
      .map(([id, count]) => ({
        id,
        label: fallbackLabels[id] || id,
        count,
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'vi'));
  }, [sourceDocs, meta?.types]);

  const activeTypesCount = typeDonutItems.filter((t) => t.count > 0).length;

  // 4. Dữ liệu Biểu đồ Vùng xu hướng ban hành 6 tháng gần nhất
  const monthlyTrend = useMemo(() => {
    const dates = sourceDocs
      .map((d) => new Date(d.issued_date || d.issue_date || d.created_at || ''))
      .filter((dt) => !isNaN(dt.getTime()));
    const now = new Date();
    const anchor = dates.length
      ? new Date(Math.max(now.getTime(), ...dates.map((d) => d.getTime())))
      : now;

    const buckets = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(anchor.getFullYear(), anchor.getMonth() - (5 - i), 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return {
        key,
        label: `T${d.getMonth() + 1}/${String(d.getFullYear()).slice(-2)}`,
        fullLabel: `Tháng ${d.getMonth() + 1}/${d.getFullYear()}`,
        value: 0,
      };
    });
    const byKey = new Map(buckets.map((b) => [b.key, b]));
    dates.forEach((dt) => {
      const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const hit = byKey.get(k);
      if (hit) hit.value += 1;
    });
    const total6m = buckets.reduce((s, b) => s + b.value, 0);
    const peak = buckets.reduce((best, cur) => (cur.value > best.value ? cur : best), buckets[0]);
    const avgRounded = Math.round(total6m / 6);
    const avgLabel =
      total6m === 0
        ? '0'
        : total6m % 6 === 0
          ? String(avgRounded)
          : `~${avgRounded}`;
    return {
      points: buckets.map((b) => ({
        key: b.key,
        label: b.label,
        value: b.value,
        tooltip: `${b.fullLabel}: ${b.value} Văn bản`,
      })),
      total6m,
      peak,
      avgPerMonth: avgLabel,
    };
  }, [sourceDocs]);

  // 5. Dữ liệu Biểu đồ Cột nhóm đối chiếu bộ phận trực thuộc (khi có > 1 đơn vị cha/con)
  const subUnitClusteredGroups = useMemo(() => {
    if (unitOptions.length <= 1) return [];
    return unitOptions
      .map((opt) => {
        const targetNorm = opt.name.trim().toLowerCase();
        const unitDocs = subUnitBaseDocs.filter((d) => {
          const docUid = d.issuing_unit_id || d.unit_id || '';
          if (docUid) return docUid === opt.unit_id;
          return (d.unit_name || '').trim().toLowerCase() === targetNorm;
        });
        const secretDocs = unitDocs.filter((d) => (d.security_level_id || 1) >= 3).length;
        return {
          id: opt.unit_id,
          label: opt.name,
          valueA: unitDocs.length,
          valueB: secretDocs,
        };
      })
      .sort((a, b) => b.valueA - a.valueA || a.label.localeCompare(b.label, 'vi'))
      .slice(0, 6);
  }, [unitOptions, subUnitBaseDocs]);

  const hasSubUnitComparison = subUnitClusteredGroups.length > 1;
  const hasActiveFilters = Boolean(selectedType || selectedLevel !== '' || selectedUnitScope);

  const handleClassifiedClick = () => {
    if (metrics.classifiedCount === 0) {
      onCardClickToast?.('Đơn vị hiện chưa có hồ sơ Cấp Mật trở lên.');
      return;
    }
    const isFilteringSecret = selectedLevel !== '' && Number(selectedLevel) >= 3;
    onSelectLevel(isFilteringSecret ? '' : metrics.preferredSecretLevel);
  };

  const handleClearanceClick = () => {
    if (selectedLevel === userClearanceLevel) {
      onSelectLevel('');
    } else {
      onSelectLevel(userClearanceLevel);
    }
  };

  return (
    <div className="space-y-4">
      {/* ── HÀNG 1: 4 THẺ KPI TỔNG QUAN ĐƠN VỊ (EDITORIAL KPI CARDS) ── */}
      <div data-tour="unit-kpi" className={`grid grid-cols-1 sm:grid-cols-2 ${isIPad ? '' : 'xl:grid-cols-4'} gap-3.5`}>
        <EditorialKpiCard
          tone="emerald"
          label="Văn bản đơn vị"
          icon={<FileCheck2 className="w-[18px] h-[18px]" />}
          onClick={onResetFilters}
          hint="Nhấn để đặt lại bộ lọc và hiển thị toàn bộ văn bản đơn vị"
          badge={
            metrics.recentCount > 0 ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25">
                <Sparkles className="w-3 h-3" />+{metrics.recentCount} mới
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">
                Kho sẵn sàng
              </span>
            )
          }
          gauge={{
            label: 'Phổ thông (Cấp 1–2) / Toàn đơn vị',
            rightLabel: `${metrics.publicInternalCount}/${metrics.total} (${metrics.publicPct}%)`,
            percent: metrics.publicPct,
          }}
          footerLeft={`Dung lượng: ${formatFileSize(metrics.totalBytes)}`}
          footerRight={
            <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400 group-hover:underline">
              Xem tất cả
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          }
        >
          <RollingNumber value={metrics.total} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Văn bản</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone={metrics.topSecretCount > 0 ? 'rose' : 'amber'}
          label="Hồ sơ Mật & Tối mật"
          icon={<ShieldAlert className="w-[18px] h-[18px]" />}
          active={selectedLevel !== '' && Number(selectedLevel) >= 3}
          onClick={handleClassifiedClick}
          hint="Văn bản Cấp 3–5 bảo vệ bằng xác thực vân tay 2FA — nhấn để lọc"
          badge={
            metrics.classifiedCount > 0 ? (
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ring-1 ${
                  metrics.topSecretCount > 0
                    ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25'
                    : 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25'
                }`}
              >
                2FA vân tay
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300">
                Phổ thông
              </span>
            )
          }
          gauge={{
            label: 'Tỷ trọng văn bản mật (Cấp 3–5)',
            rightLabel: `${metrics.classifiedCount}/${metrics.total} (${metrics.classifiedPct}%)`,
            percent: metrics.classifiedPct,
          }}
          footerLeft={`Mật: ${metrics.lv3} • Tối mật: ${metrics.lv4} • Tuyệt mật: ${metrics.lv5}`}
          footerRight={
            metrics.classifiedCount > 0 ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700 dark:text-amber-400 group-hover:underline">
                Lọc Cấp 3+
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            ) : undefined
          }
        >
          <RollingNumber value={metrics.classifiedCount} refreshKey={refreshKey} />
          <span
            className={`text-xs font-semibold ${
              metrics.topSecretCount > 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            Văn bản
          </span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone="sky"
          label="Quyền khai thác của bạn"
          icon={<KeyRound className="w-[18px] h-[18px]" />}
          active={selectedLevel === userClearanceLevel}
          onClick={handleClearanceClick}
          hint="Nhấn để lọc văn bản ở cấp độ mật cao nhất trong thẩm quyền của bạn"
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-sky-50 text-sky-800 ring-1 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25">
              Cấp {userClearanceLevel} · {metrics.accessiblePct}%
            </span>
          }
          gauge={{
            label: `Thẩm quyền: ${userLevelName}`,
            rightLabel: `${metrics.accessibleCount}/${metrics.total} Văn bản`,
            percent: metrics.accessiblePct,
          }}
          footerLeft={
            metrics.restrictedCount > 0
              ? `${metrics.restrictedCount} Văn bản vượt thẩm quyền hiện tại`
              : 'Đủ thẩm quyền toàn bộ kho đơn vị'
          }
          footerRight={
            <span className="inline-flex items-center gap-0.5 font-semibold text-sky-700 dark:text-sky-400 group-hover:underline">
              Lọc quyền
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          }
        >
          <RollingNumber value={metrics.accessibleCount} refreshKey={refreshKey} />
          <span className="text-base font-semibold text-slate-400 dark:text-slate-500">/{metrics.total}</span>
          <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">khả dụng</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone="teal"
          label="Chuẩn hóa & Cập nhật kho"
          icon={<Activity className="w-[18px] h-[18px]" />}
          hint="Tỷ lệ văn bản được biên mục đầy đủ thể loại và đơn vị ban hành"
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-teal-50 text-teal-800 ring-1 ring-teal-600/20 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-400/25">
              {metrics.standardizedCount}/{metrics.total} chuẩn
            </span>
          }
          gauge={{
            label: 'Đủ thể loại & đơn vị ban hành',
            rightLabel: `${metrics.standardizedPct}%`,
            percent: metrics.standardizedPct,
          }}
          footerLeft={`Mới nhất: ${metrics.latestDateStr}`}
          footerRight={
            <span className="font-semibold text-teal-700 dark:text-teal-400 tabular-nums">
              {activeTypesCount} thể loại
            </span>
          }
        >
          <RollingNumber value={metrics.standardizedPct} refreshKey={refreshKey} />
          <span className="text-lg font-bold text-teal-700 dark:text-teal-400">%</span>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">chuẩn hóa</span>
        </EditorialKpiCard>
      </div>

      {/* ── HÀNG 2: BỘ 3 ĐỒNG HỒ VÒNG CUNG (RADIAL ARC GAUGES) + THANH PHÂN TẦNG MẬT ĐỘ ── */}
      <section data-tour="unit-gauges" className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-4">
        <div className="flex items-center justify-between gap-2.5 flex-wrap pb-3 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/15 dark:ring-emerald-400/25 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                Chỉ Số Sức Khỏe & Kiểm Soát Kho Đơn Vị
              </h2>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                {unitName
                  ? `Đánh giá tổng thể phạm vi ${unitName} theo thẩm quyền, độ chuẩn hóa và tỷ trọng mật`
                  : 'Đánh giá tổng thể độ sẵn sàng khai thác, chuẩn hóa biên mục và tỷ trọng kiểm soát 2FA'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 hover:bg-emerald-100 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
              >
                Đặt lại bộ lọc <X className="w-3 h-3" />
              </button>
            )}
            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold tabular-nums bg-slate-100 text-slate-700 dark:bg-white/[0.06] dark:text-slate-300">
              Hiển thị {documents.length}/{metrics.total} Văn bản
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <RadialArcGauge
            title="Khả năng khai thác theo quyền"
            valuePct={metrics.accessiblePct}
            sublabel={`${metrics.accessibleCount}/${metrics.total} Văn bản trong Cấp ${userClearanceLevel}`}
            targetPct={90}
            targetLabel="90%"
            tone="sky"
            refreshKey={refreshKey}
          />
          <RadialArcGauge
            title="Chuẩn hóa biên mục hồ sơ"
            valuePct={metrics.standardizedPct}
            sublabel={`${metrics.standardizedCount}/${metrics.total} Văn bản đủ đơn vị & thể loại`}
            targetPct={100}
            targetLabel="100%"
            tone="emerald"
            refreshKey={refreshKey}
          />
          <RadialArcGauge
            title="Tỷ trọng kiểm soát 2FA (Cấp 3–5)"
            valuePct={metrics.classifiedPct}
            sublabel={`${metrics.classifiedCount}/${metrics.total} Văn bản yêu cầu vân tay`}
            targetPct={30}
            targetLabel="30%"
            tone={metrics.topSecretCount > 0 ? 'rose' : 'amber'}
            refreshKey={refreshKey}
          />
        </div>

        <SegmentedStackedBar
          title="Phân tầng độ mật đơn vị:"
          unitLabel="Văn bản"
          segments={[
            {
              id: 'lv1',
              label: 'Công khai',
              count: metrics.lv1,
              barClass: DOCUMENT_SECURITY_LEVEL_COLORS[1].bar,
              dotClass: DOCUMENT_SECURITY_LEVEL_COLORS[1].dot,
              textClass: DOCUMENT_SECURITY_LEVEL_COLORS[1].text,
            },
            {
              id: 'lv2',
              label: 'Nội bộ',
              count: metrics.lv2,
              barClass: DOCUMENT_SECURITY_LEVEL_COLORS[2].bar,
              dotClass: DOCUMENT_SECURITY_LEVEL_COLORS[2].dot,
              textClass: DOCUMENT_SECURITY_LEVEL_COLORS[2].text,
            },
            {
              id: 'lv3',
              label: 'Mật',
              count: metrics.lv3,
              barClass: DOCUMENT_SECURITY_LEVEL_COLORS[3].bar,
              dotClass: DOCUMENT_SECURITY_LEVEL_COLORS[3].dot,
              textClass: DOCUMENT_SECURITY_LEVEL_COLORS[3].text,
            },
            {
              id: 'lv45',
              label: 'Tối / Tuyệt mật',
              count: metrics.topSecretCount,
              barClass: DOCUMENT_SECURITY_LEVEL_COLORS[5].bar,
              dotClass: DOCUMENT_SECURITY_LEVEL_COLORS[5].dot,
              textClass: DOCUMENT_SECURITY_LEVEL_COLORS[5].text,
            },
          ]}
        />
      </section>

      {/* ── HÀNG 3: CỘT ĐỨNG 5 CẤP ĐỘ MẬT (6 CỘT) + DONUT THỂ LOẠI VĂN BẢN (6 CỘT) ── */}
      <div className={`grid grid-cols-1 ${isIPad ? '' : 'lg:grid-cols-12'} gap-4`}>
        <section data-tour="unit-levels" className={`${isIPad ? '' : 'lg:col-span-6'} bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-4 min-w-0`}>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-1 ring-amber-600/20 dark:ring-amber-400/25 flex items-center justify-center shrink-0">
                  <BarChart3 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                    Phân Bổ Theo 5 Cấp Độ Mật
                  </h3>
                  <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                    Biểu đồ cột đứng đa sắc phản ánh số lượng & tỷ trọng từng bậc bảo mật
                  </p>
                </div>
              </div>
              <span className="text-[11.5px] font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {levelColumnItems.filter((i) => i.count > 0).length}/5 bậc
              </span>
            </div>

            <VerticalColumnChart
              items={levelColumnItems}
              unitLabel="Văn bản"
              selectedId={selectedLevel !== '' ? String(selectedLevel) : null}
              onSelect={(id) => {
                const lv = Number(id);
                onSelectLevel(selectedLevel === lv ? '' : lv);
              }}
              emptyMessage="Chưa có văn bản phân bổ theo cấp độ mật."
            />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
            <span>Bấm trực tiếp vào cột cấp độ để lọc danh sách văn bản bên dưới.</span>
            {selectedLevel !== '' && (
              <button
                type="button"
                onClick={() => onSelectLevel('')}
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
              >
                Xóa lọc <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </section>

        <section data-tour="unit-types" className={`${isIPad ? '' : 'lg:col-span-6'} bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-4 min-w-0`}>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/15 dark:ring-emerald-400/25 flex items-center justify-center shrink-0">
                  <PieChart className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                    Cơ Cấu Theo Thể Loại Văn Bản
                  </h3>
                  <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                    Biểu đồ Donut tương tác phân bổ tỷ trọng nhóm văn bản của đơn vị
                  </p>
                </div>
              </div>
              <span className="text-[11.5px] font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {activeTypesCount} nhóm có dữ liệu
              </span>
            </div>

            <EditorialDonutChart
              items={typeDonutItems}
              total={metrics.total}
              unitLabel="Văn bản"
              subSummary={`${activeTypesCount} thể loại`}
              selectedId={selectedType || null}
              onSelect={
                onSelectType
                  ? (id) => onSelectType(selectedType === id ? '' : id)
                  : undefined
              }
              refreshKey={refreshKey}
              maxListHeightClass="max-h-[240px]"
            />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
            <span>Bấm vào lát biểu đồ hoặc tên thể loại để lọc nhanh văn bản.</span>
            {selectedType && onSelectType && (
              <button
                type="button"
                onClick={() => onSelectType('')}
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
              >
                Xóa lọc <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </section>
      </div>

      {/* ── HÀNG 4: XU HƯỚNG BAN HÀNH 6 THÁNG (AREA CHART) + ĐỐI CHIẾU BỘ PHẬN TRỰC THUỘC (CLUSTERED COLUMNS) ── */}
      {hasSubUnitComparison ? (
        <div className={`grid grid-cols-1 ${isIPad ? '' : 'lg:grid-cols-12'} gap-4`}>
          <section data-tour="unit-trend" className={`${isIPad ? '' : 'lg:col-span-7'} bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-3.5 min-w-0`}>
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap pb-3 border-b border-slate-100 dark:border-white/[0.06]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 ring-1 ring-teal-600/20 dark:ring-teal-400/25 flex items-center justify-center shrink-0">
                    <TrendingUp className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                      Xu Hướng Ban Hành Văn Bản (6 Tháng)
                    </h3>
                    <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                      Biểu đồ vùng theo dõi nhịp độ cập nhật kho số của đơn vị
                    </p>
                  </div>
                </div>
                <span className="text-[11.5px] font-bold text-teal-700 dark:text-teal-400 tabular-nums shrink-0">
                  6 tháng: {monthlyTrend.total6m} Văn bản
                </span>
              </div>

              <EditorialAreaTrendChart
                points={monthlyTrend.points}
                unitLabel="Văn bản"
                tone="emerald"
              />
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3 py-2">
                <span className="block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">Cao điểm</span>
                <span
                  className={`text-xs font-extrabold tabular-nums whitespace-nowrap ${
                    monthlyTrend.total6m > 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {monthlyTrend.total6m > 0
                    ? `${monthlyTrend.peak.label} · ${monthlyTrend.peak.value} Văn bản`
                    : 'Chưa phát sinh'}
                </span>
              </div>
              <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3 py-2">
                <span className="block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">TB / tháng</span>
                <span className="text-xs font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                  {monthlyTrend.avgPerMonth} Văn bản
                </span>
              </div>
              <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3 py-2">
                <span className="block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">Mới 30 ngày</span>
                <span className="text-xs font-extrabold text-teal-700 dark:text-teal-400 tabular-nums whitespace-nowrap">
                  +{metrics.recentCount} Văn bản
                </span>
              </div>
            </div>
          </section>

          <section data-tour="unit-compare" className={`${isIPad ? '' : 'lg:col-span-5'} bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-3.5 min-w-0`}>
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-1 ring-sky-600/20 dark:ring-sky-400/25 flex items-center justify-center shrink-0">
                    <Layers className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                      Đối Chiếu Bộ Phận Trực Thuộc
                    </h3>
                    <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                      Cột nhóm so sánh Tổng Văn bản với Hồ sơ Mật+ theo từng bộ phận
                    </p>
                  </div>
                </div>
                <span className="text-[11.5px] font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {subUnitClusteredGroups.length} bộ phận
                </span>
              </div>

              <ClusteredColumnChart
                groups={subUnitClusteredGroups}
                seriesA={{
                  label: 'Tổng Văn bản',
                  barClass: 'bg-emerald-600 dark:bg-emerald-500',
                  dotClass: 'bg-emerald-600 dark:bg-emerald-400',
                }}
                seriesB={{
                  label: 'Mật+ (Cấp 3–5)',
                  barClass: 'bg-amber-500 dark:bg-amber-400',
                  dotClass: 'bg-amber-500 dark:bg-amber-400',
                }}
                selectedId={selectedUnitScope || null}
                onSelect={
                  onSelectUnitScope
                    ? (id) => onSelectUnitScope(selectedUnitScope === id ? '' : id)
                    : undefined
                }
                emptyMessage="Chưa có dữ liệu so sánh bộ phận trực thuộc."
              />
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
              <span>Bấm cột bộ phận để lọc nhanh danh sách văn bản tương ứng.</span>
              {selectedUnitScope && onSelectUnitScope && (
                <button
                  type="button"
                  onClick={() => onSelectUnitScope('')}
                  className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                >
                  Tất cả <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </section>
        </div>
      ) : (
        <section data-tour="unit-trend" className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2 flex-wrap pb-3 mb-3.5 border-b border-slate-100 dark:border-white/[0.06]">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 ring-1 ring-teal-600/20 dark:ring-teal-400/25 flex items-center justify-center shrink-0">
                <TrendingUp className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                  Xu Hướng Ban Hành Văn Bản Đơn Vị (6 Tháng)
                </h3>
                <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                  Biểu đồ vùng theo dõi nhịp độ cập nhật và số hóa văn bản theo từng tháng
                </p>
              </div>
            </div>
            <span className="text-[11.5px] font-bold text-teal-700 dark:text-teal-400 tabular-nums shrink-0">
              Tổng 6 tháng: {monthlyTrend.total6m} Văn bản
            </span>
          </div>

          <div className={`grid grid-cols-1 ${isIPad ? '' : 'lg:grid-cols-12'} gap-4 items-center`}>
            <div className={isIPad ? 'min-w-0' : 'lg:col-span-8'}>
              <EditorialAreaTrendChart
                points={monthlyTrend.points}
                unitLabel="Văn bản"
                tone="emerald"
              />
            </div>

            <div className={`${isIPad ? 'grid grid-cols-1 sm:grid-cols-3' : 'lg:col-span-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1'} gap-2.5`}>
              <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3.5 py-2.5 flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400">Tháng cao điểm</span>
                <span
                  className={`text-xs sm:text-sm font-extrabold tabular-nums whitespace-nowrap ${
                    monthlyTrend.total6m > 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {monthlyTrend.total6m > 0
                    ? `${monthlyTrend.peak.label} · ${monthlyTrend.peak.value} Văn bản`
                    : 'Chưa phát sinh'}
                </span>
              </div>
              <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3.5 py-2.5 flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400">Trung bình / tháng</span>
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                  {monthlyTrend.avgPerMonth} Văn bản
                </span>
              </div>
              <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3.5 py-2.5 flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400">Bổ sung 30 ngày</span>
                <span className="text-xs sm:text-sm font-extrabold text-teal-700 dark:text-teal-400 tabular-nums whitespace-nowrap">
                  +{metrics.recentCount} Văn bản
                </span>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

export default UnitOverviewStrip;
