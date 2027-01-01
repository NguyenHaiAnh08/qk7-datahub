import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Award,
  Building2,
  CheckCircle2,
  Filter,
  FolderKanban,
  KeyRound,
  PieChart,
  Sparkles,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { DocumentItem, MetaData, Unit, User } from '../../types';
import { formatDate } from '../../utils/dateUtils';
import { formatFileSize } from '../../utils/formatFileSize';
import { RollingNumber } from '../common/RollingNumber';
import { SegmentedTabs } from '../common/SegmentedTabs';
import {
  EditorialAreaTrendChart,
  EditorialDonutChart,
  EditorialKpiCard,
  SECURITY_LEVEL_COLORS,
  DOCUMENT_SECURITY_LEVEL_COLORS,
  SegmentedStackedBar,
} from '../common/EditorialKpiPrimitives';
import { getMilitaryUnitSortWeight } from '../../utils/unitTree';
import { useDeviceMode } from '../../contexts/DeviceModeContext';

export interface SchoolOverviewSectionProps {
  documents: DocumentItem[];
  meta: MetaData;
  tqsDepartments: Unit[];
  mainUnits: Unit[];
  selectedUnit: string;
  selectedDepartment: string;
  selectedType: string;
  selectedLevel: number | '';
  onSelectDepartment: (unitId: string, isDeptOfTqs: boolean) => void;
  onSelectType: (typeId: string) => void;
  onSelectLevel: (levelId: number | '') => void;
  onResetFilters: () => void;
  userClearanceLevel?: number;
  user?: User | null;
  refreshKey?: number | string;
  mode?: 'portal' | 'dashboard';
}

const TARGET_DOCS_PER_UNIT = 3;

const SECURITY_LEVEL_CONFIGS = [
  { id: 1, label: 'Cấp 1 - Công khai' },
  { id: 2, label: 'Cấp 2 - Nội bộ' },
  { id: 3, label: 'Cấp 3 - Mật' },
  { id: 4, label: 'Cấp 4 - Tối mật' },
  { id: 5, label: 'Cấp 5 - Tuyệt mật' },
] as const;

export const SchoolOverviewSection: React.FC<SchoolOverviewSectionProps> = ({
  documents,
  meta,
  tqsDepartments,
  selectedUnit,
  selectedDepartment,
  selectedType,
  selectedLevel,
  onSelectDepartment,
  onSelectType,
  onSelectLevel,
  onResetFilters,
  userClearanceLevel = 5,
  refreshKey,
  mode = 'portal',
}) => {
  const isDashboard = mode === 'dashboard';
  const [rightPanelTab, setRightPanelTab] = useState<'type' | 'level'>('type');
  const [unitViewMode, setUnitViewMode] = useState<'all' | 'active'>('all');

  const totalCount = documents.length;

  // 1. Tổng dung lượng kho & văn bản mới trong 30 ngày
  const totalBytes = useMemo(
    () => documents.reduce((sum, d) => sum + (Number(d.file_size_bytes ?? d.file_size) || 0), 0),
    [documents]
  );

  const new30DaysCount = useMemo(() => {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    return documents.filter((d) => {
      const dateVal = d.issued_date || d.issue_date || d.created_at;
      if (!dateVal) return false;
      const dt = new Date(dateVal);
      return !isNaN(dt.getTime()) && dt >= thirtyDaysAgo;
    }).length;
  }, [documents]);

  // 2. Thống kê thi đua số hóa theo đơn vị cha trực thuộc Trường Quân sự QK7
  const schoolUnitsList = useMemo(
    () =>
      tqsDepartments
        .filter((d: any) => d.level === 0 || d.level === undefined)
        .map((d) => ({
          unit_id: d.unit_id,
          name: d.unit_id === 'U-BGH' ? 'Ban Giám hiệu' : d.name,
          isDeptOfTqs: true,
        })),
    [tqsDepartments]
  );

  const unitStats = useMemo(() => {
    const tqsDocs = documents.filter((d) => {
      const uId = d.issuing_unit_id;
      return (
        uId === 'TQS' ||
        uId === 'TQS-QK7' ||
        uId === 'U-TQS' ||
        tqsDepartments.some((dept) => dept.unit_id === uId) ||
        (d.unit_name &&
          (d.unit_name.toLowerCase().includes('ban giám hiệu') ||
            d.unit_name.toLowerCase().includes('trường quân sự')))
      );
    });
    const totalSchoolDocs = tqsDocs.length > 0 ? tqsDocs.length : 1;

    const getDescendantIds = (parentUnitId: string): Set<string> => {
      const set = new Set<string>();
      const queue = [parentUnitId];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const u of meta.units) {
          if (u.parent_id === cur && !set.has(u.unit_id)) {
            set.add(u.unit_id);
            queue.push(u.unit_id);
          }
        }
      }
      return set;
    };

    return schoolUnitsList
      .map((unit) => {
        const descendantIds = getDescendantIds(unit.unit_id);
        const unitDocs = documents.filter((d) => {
          if (unit.unit_id === 'U-BGH' || unit.unit_id === 'BGH-TQSQK') {
            return (
              d.issuing_unit_id === 'U-BGH' ||
              d.issuing_unit_id === 'BGH-TQSQK' ||
              d.issuing_unit_id === 'TQS' ||
              d.issuing_unit_id === 'TQS-QK7' ||
              d.issuing_unit_id === 'U-TQS' ||
              Boolean(d.issuing_unit_id && descendantIds.has(d.issuing_unit_id)) ||
              (d.unit_name &&
                (d.unit_name.toLowerCase().includes('ban giám hiệu') ||
                  d.unit_name.toLowerCase().includes('trường quân sự')))
            );
          }
          if (d.issuing_unit_id === unit.unit_id) return true;
          if (d.unit_name && d.unit_name.toLowerCase() === unit.name.toLowerCase()) return true;
          return Boolean(d.issuing_unit_id && descendantIds.has(d.issuing_unit_id));
        });

        const count = unitDocs.length;
        const secretCount = unitDocs.filter((d) => (d.security_level_id || 1) >= 3).length;
        const normalCount = count - secretCount;
        const pctOfTotal = (count / totalSchoolDocs) * 100;

        let slaStatus: 'success' | 'warning' | 'danger';
        let slaLabel: string;
        if (count >= TARGET_DOCS_PER_UNIT) {
          slaStatus = 'success';
          slaLabel = count > TARGET_DOCS_PER_UNIT ? 'Vượt chỉ tiêu' : 'Đạt chuẩn';
        } else if (count >= 1) {
          slaStatus = 'warning';
          slaLabel = 'Cần bổ sung';
        } else {
          slaStatus = 'danger';
          slaLabel = 'Chưa nộp';
        }

        return {
          ...unit,
          count,
          normalCount,
          secretCount,
          pctOfTotal,
          slaStatus,
          slaLabel,
        };
      })
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        const wA = getMilitaryUnitSortWeight(a);
        const wB = getMilitaryUnitSortWeight(b);
        if (wA !== wB) return wA - wB;
        return a.name.localeCompare(b.name, 'vi');
      });
  }, [schoolUnitsList, documents, tqsDepartments, meta.units]);

  const totalUnitsCount = unitStats.length;
  const onTrackUnitsCount = unitStats.filter((u) => u.slaStatus === 'success').length;
  const warningUnitsCount = unitStats.filter((u) => u.slaStatus === 'warning').length;
  const zeroDocUnitsCount = unitStats.filter((u) => u.slaStatus === 'danger').length;
  const unitsWithDocsCount = totalUnitsCount - zeroDocUnitsCount;
  const unitProgressPct =
    totalUnitsCount > 0 ? Math.round((unitsWithDocsCount / totalUnitsCount) * 100) : 100;

  const maxUnitDocs = Math.max(1, ...unitStats.map((u) => u.count));
  const bulletScaleMax = Math.max(5, maxUnitDocs, TARGET_DOCS_PER_UNIT + 1);
  const targetLinePct = (TARGET_DOCS_PER_UNIT / bulletScaleMax) * 100;

  const top3Units = useMemo(
    () => unitStats.filter((u) => u.count > 0).slice(0, 3),
    [unitStats]
  );

  const visibleUnits = useMemo(
    () => (unitViewMode === 'active' ? unitStats.filter((u) => u.count > 0) : unitStats),
    [unitStats, unitViewMode]
  );

  // 3. Cơ cấu bảo mật & thẩm quyền khai thác
  const secretPlusCount = useMemo(
    () => documents.filter((d) => (d.security_level_id || 1) >= 3).length,
    [documents]
  );
  const publicInternalCount = totalCount - secretPlusCount;
  const publicSharePct = totalCount > 0 ? Math.round((publicInternalCount / totalCount) * 100) : 100;

  const accessibleDocsCount = useMemo(
    () => documents.filter((d) => (d.security_level_id || 1) <= userClearanceLevel).length,
    [documents, userClearanceLevel]
  );
  const accessiblePct =
    totalCount > 0 ? Math.round((accessibleDocsCount / totalCount) * 100) : 100;

  const clearanceName = useMemo(() => {
    switch (userClearanceLevel) {
      case 5: return 'Tuyệt mật (Cấp 5)';
      case 4: return 'Tối mật (Cấp 4)';
      case 3: return 'Mật (Cấp 3)';
      case 2: return 'Nội bộ (Cấp 2)';
      default: return 'Công khai (Cấp 1)';
    }
  }, [userClearanceLevel]);

  // 4. Chuẩn hóa phân bổ
  const standardizedCount = useMemo(
    () =>
      documents.filter(
        (d) =>
          Boolean(d.issuing_unit_id) &&
          Boolean(d.doc_type_id || d.type_id || d.doc_type_name)
      ).length,
    [documents]
  );
  const standardizedPct =
    totalCount > 0 ? Math.round((standardizedCount / totalCount) * 100) : 100;

  const latestDateStr = useMemo(() => {
    const sorted = [...documents]
      .filter((d) => d.issued_date || d.issue_date || d.created_at)
      .sort(
        (a, b) =>
          new Date(b.issued_date || b.issue_date || b.created_at || 0).getTime() -
          new Date(a.issued_date || a.issue_date || a.created_at || 0).getTime()
      );
    return sorted[0]
      ? formatDate(sorted[0].issued_date || sorted[0].issue_date || sorted[0].created_at)
      : 'Chưa có văn bản';
  }, [documents]);

  // 5. Dữ liệu biểu đồ Donut: Thể loại & Cấp độ mật
  const typeDonutItems = useMemo(() => {
    const counts: Record<string, number> = {};
    documents.forEach((d) => {
      const typeId = d.doc_type_id || d.type_id || '';
      const typeName = d.doc_type_name || d.type_name || 'Văn bản khác';
      const key = typeId || typeName;
      counts[key] = (counts[key] || 0) + 1;
    });
    return meta.types
      .map((t) => ({
        id: t.type_id,
        label: t.name,
        count: counts[t.type_id] || counts[t.name] || 0,
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'vi'));
  }, [documents, meta.types]);

  const levelDonutItems = useMemo(
    () =>
      SECURITY_LEVEL_CONFIGS.map((cfg) => ({
        id: String(cfg.id),
        label: cfg.label,
        count: documents.filter((d) => (d.security_level_id || 1) === cfg.id).length,
        color: (mode === 'dashboard' ? SECURITY_LEVEL_COLORS : DOCUMENT_SECURITY_LEVEL_COLORS)[cfg.id],
      })),
    [documents, mode]
  );

  // 6. Dữ liệu biểu đồ vùng xu hướng số hóa 6 tháng gần nhất
  const monthlyTrend = useMemo(() => {
    const dates = documents
      .map((d) => new Date(d.issued_date || d.issue_date || d.created_at || ''))
      .filter((dt) => !isNaN(dt.getTime()));
    // Neo theo tháng hiện tại hoặc tháng có văn bản gần nhất để biểu đồ luôn giàu thông tin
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
  }, [documents]);

  const { deviceMode } = useDeviceMode();
  const isIPad = deviceMode === 'ipad';
  const activeTypesCount = typeDonutItems.filter((t) => t.count > 0).length;
  const activeLevelsCount = levelDonutItems.filter((l) => l.count > 0).length;

  return (
    <div className="space-y-4">
      {/* ── HÀNG 1: 4 THẺ KPI TỔNG QUAN VĂN BẢN SỐ (Container Query tránh bóp chữ ở 1280px có Sidebar) ── */}
      <div className="qk7-cq">
      <div id={isDashboard ? undefined : 'tour-kpi-cards'} data-tour={isDashboard ? 'sch-kpi' : undefined} className={isIPad ? 'grid grid-cols-1 sm:grid-cols-2 gap-3.5' : 'qk7-kpi-grid-4'}>
        <EditorialKpiCard
          tone="emerald"
          label="Tổng văn bản toàn trường"
          icon={<FolderKanban className="w-[18px] h-[18px]" />}
          onClick={onResetFilters}
          hint={
            isDashboard
              ? 'Nhấn để mở kho Văn bản số toàn trường'
              : 'Nhấn để bỏ toàn bộ bộ lọc và hiển thị tất cả văn bản'
          }
          badge={
            new30DaysCount > 0 ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25">
                <Sparkles className="w-3 h-3" />+{new30DaysCount} mới
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">
                Kho sẵn sàng
              </span>
            )
          }
          gauge={{
            label: 'Phổ thông (Cấp 1–2) / Toàn kho',
            rightLabel: `${publicInternalCount}/${totalCount} (${publicSharePct}%)`,
            percent: publicSharePct,
          }}
          footerLeft={`Dung lượng: ${formatFileSize(totalBytes)}`}
          footerRight={
            <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400 group-hover:underline">
              {isDashboard ? 'Mở kho' : 'Xem tất cả'}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          }
        >
          <RollingNumber value={totalCount} refreshKey={refreshKey} />
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Văn bản</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone={zeroDocUnitsCount > 0 ? 'rose' : 'emerald'}
          label="Tiến độ số hóa phòng ban"
          icon={<Building2 className="w-[18px] h-[18px]" />}
          badge={
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ring-1 ${
                unitProgressPct === 100
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300'
              }`}
            >
              {unitProgressPct}% tham gia
            </span>
          }
          gauge={{
            label: 'Đơn vị đã có dữ liệu số hóa',
            rightLabel: `${unitsWithDocsCount}/${totalUnitsCount} đơn vị`,
            percent: unitProgressPct,
            tone: unitProgressPct === 100 ? 'emerald' : 'amber',
          }}
          footerLeft={
            zeroDocUnitsCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {zeroDocUnitsCount} đơn vị chưa có dữ liệu
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                100% đơn vị đã tham gia số hóa
              </span>
            )
          }
        >
          <RollingNumber value={unitsWithDocsCount} refreshKey={refreshKey} />
          <span className="text-base font-semibold text-slate-400 dark:text-slate-500">/{totalUnitsCount}</span>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">đơn vị</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone="sky"
          label="Quyền khai thác của bạn"
          icon={<KeyRound className="w-[18px] h-[18px]" />}
          active={selectedLevel === userClearanceLevel}
          onClick={() => onSelectLevel(selectedLevel === userClearanceLevel ? '' : userClearanceLevel)}
          hint="Nhấn để lọc văn bản theo cấp độ mật cao nhất trong thẩm quyền của bạn"
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-sky-50 text-sky-800 ring-1 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25">
              {accessiblePct}% khả dụng
            </span>
          }
          gauge={{
            label: `Thẩm quyền: ${clearanceName}`,
            rightLabel: `${accessibleDocsCount}/${totalCount}`,
            percent: accessiblePct,
          }}
          footerLeft={
            secretPlusCount > 0
              ? `${secretPlusCount} hồ sơ Mật+ cần 2FA vân tay`
              : 'Chưa có hồ sơ cần xác thực 2FA'
          }
          footerRight={
            <span className="inline-flex items-center gap-0.5 font-semibold text-sky-700 dark:text-sky-400 group-hover:underline">
              Lọc quyền
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          }
        >
          <RollingNumber value={accessibleDocsCount} refreshKey={refreshKey} />
          <span className="text-base font-semibold text-slate-400 dark:text-slate-500">/{totalCount}</span>
          <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">khả dụng</span>
        </EditorialKpiCard>

        <EditorialKpiCard
          tone="teal"
          label="Chuẩn hóa phân bổ văn bản"
          icon={<Activity className="w-[18px] h-[18px]" />}
          hint="Tỷ lệ văn bản ghi đầy đủ đơn vị ban hành và thể loại"
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-teal-50 text-teal-800 ring-1 ring-teal-600/20 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-400/25">
              {standardizedCount}/{totalCount} chuẩn
            </span>
          }
          gauge={{
            label: 'Đủ đơn vị ban hành & thể loại',
            rightLabel: `${standardizedPct}%`,
            percent: standardizedPct,
          }}
          footerLeft={`Cập nhật cuối: ${latestDateStr}`}
        >
          <RollingNumber value={standardizedPct} refreshKey={refreshKey} />
          <span className="text-lg font-bold text-teal-700 dark:text-teal-400">%</span>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">chuẩn hóa</span>
        </EditorialKpiCard>
      </div>
      </div>

      {/* ── HÀNG 2: BIỂU ĐỒ BULLET THI ĐUA ĐƠN VỊ (7 CỘT) + DONUT CƠ CẤU VĂN BẢN (5 CỘT) ── */}
      <div className={`grid grid-cols-1 ${isIPad ? '' : 'lg:grid-cols-12'} gap-4`}>
        {/* BẢNG TRÁI (7 CỘT): BIỂU ĐỒ THI ĐUA BULLET + ĐƯỜNG CHỈ TIÊU 3 VĂN BẢN + TOP 3 HUY CHƯƠNG */}
        <section
          id={isDashboard ? undefined : 'tour-department-radar'} data-tour={isDashboard ? 'sch-ranking' : undefined}
          className={`${isIPad ? '' : 'lg:col-span-7'} bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-3.5 min-w-0`}
        >
          <div className="space-y-3">
            {/* Header + Bộ gạt lọc nhanh Tất cả / Đã nộp */}
            <div id={isDashboard ? undefined : 'tour-ranking-head'} data-tour={isDashboard ? 'sch-ranking-head' : undefined} className="space-y-3">
            <div className="flex items-center justify-between gap-2.5 flex-wrap pb-3 border-b border-slate-100 dark:border-white/[0.06]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-1 ring-amber-600/20 dark:ring-amber-400/25 flex items-center justify-center shrink-0">
                  <Trophy className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                    Bảng Thi Đua Số Hóa Theo Đơn Vị
                  </h3>
                  <p className="text-[11.5px] text-slate-500 dark:text-slate-400 line-clamp-2 sm:truncate">
                    Biểu đồ Bullet đối chiếu thực tế với chỉ tiêu {TARGET_DOCS_PER_UNIT} Văn bản giữa {totalUnitsCount} đơn vị
                  </p>
                </div>
              </div>

              <SegmentedTabs<'all' | 'active'>
                ariaLabel="Lọc danh sách đơn vị thi đua"
                size="xs"
                value={unitViewMode}
                onChange={setUnitViewMode}
                items={[
                  { value: 'all', label: `Tất cả (${totalUnitsCount})`, activeTone: 'emerald' },
                  { value: 'active', label: `Đã nộp (${unitsWithDocsCount})`, activeTone: 'amber' },
                ]}
              />
            </div>

            {/* Bục vinh danh Top 3 Huy chương (Vàng / Bạc / Đồng) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {[0, 1, 2].map((rankIdx) => {
                const winner = top3Units[rankIdx];
                const medalCfg = [
                  {
                    badge: 'Hạng 1',
                    ring: 'border-amber-300/90 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-500/10',
                    iconCls: 'bg-amber-500 text-white',
                    countCls: 'text-amber-800 dark:text-amber-300',
                  },
                  {
                    badge: 'Hạng 2',
                    ring: 'border-slate-300/90 dark:border-slate-600/60 bg-slate-50/90 dark:bg-white/[0.04]',
                    iconCls: 'bg-slate-600 dark:bg-slate-500 text-white',
                    countCls: 'text-slate-800 dark:text-slate-200',
                  },
                  {
                    badge: 'Hạng 3',
                    ring: 'border-orange-300/80 dark:border-orange-500/35 bg-orange-50/60 dark:bg-orange-500/10',
                    iconCls: 'bg-amber-800 text-white',
                    countCls: 'text-orange-800 dark:text-orange-300',
                  },
                ][rankIdx];

                if (!winner) {
                  return (
                    <div
                      key={rankIdx}
                      className="rounded-xl border border-dashed border-slate-200 dark:border-white/[0.08] bg-slate-50/40 dark:bg-white/[0.015] px-3 py-2 flex items-center gap-2.5 opacity-75"
                    >
                      <span className="w-7 h-7 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-400 text-[11px] font-bold flex items-center justify-center shrink-0">
                        #{rankIdx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[10.5px] font-bold text-slate-400 uppercase">{medalCfg.badge}</div>
                        <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">Chờ đơn vị tiếp theo</div>
                      </div>
                    </div>
                  );
                }

                return (
                  <button
                    key={winner.unit_id}
                    type="button"
                    onClick={() => onSelectDepartment(winner.unit_id, winner.isDeptOfTqs)}
                    className={`rounded-xl border px-3 py-2 flex items-start gap-2.5 text-left cursor-pointer hover:brightness-[0.98] motion-safe:transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${medalCfg.ring}`}
                    title={`Bấm để xem văn bản của ${winner.name}`}
                  >
                    <span className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 shadow-2xs mt-0.5 ${medalCfg.iconCls}`}>
                      <Award className="w-4 h-4" />
                    </span>
                    <span className="min-w-0 flex-1 block">
                      <span className="flex items-center justify-between gap-2 text-[10.5px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex-wrap">
                        <span className="whitespace-nowrap">{medalCfg.badge}</span>
                        <span className={`tabular-nums font-extrabold whitespace-nowrap ${medalCfg.countCls}`}>
                          {winner.count} Văn bản
                        </span>
                      </span>
                      <span className="block text-xs font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug mt-0.5">
                        {winner.name}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            </div>

            {/* Thanh tổng hợp tỷ trọng 3 mức tiến độ */}
            <div id={isDashboard ? undefined : 'tour-ranking-groups'} data-tour={isDashboard ? 'sch-ranking-groups' : undefined}>
            <SegmentedStackedBar
              title="Phân nhóm thi đua:"
              unitLabel="đơn vị"
              segments={[
                {
                  id: 'ok',
                  label: `Đạt chuẩn (Từ ${TARGET_DOCS_PER_UNIT} Văn bản trở lên)`,
                  count: onTrackUnitsCount,
                  barClass: 'bg-emerald-600 dark:bg-emerald-500',
                  dotClass: 'bg-emerald-600 dark:bg-emerald-400',
                  textClass: 'text-emerald-700 dark:text-emerald-400',
                },
                {
                  id: 'warn',
                  label: 'Cần bổ sung (1–2 Văn bản)',
                  count: warningUnitsCount,
                  barClass: 'bg-amber-500 dark:bg-amber-400',
                  dotClass: 'bg-amber-500 dark:bg-amber-400',
                  textClass: 'text-amber-700 dark:text-amber-400',
                },
                {
                  id: 'danger',
                  label: 'Chưa nộp (0 Văn bản)',
                  count: zeroDocUnitsCount,
                  barClass: 'bg-rose-500 dark:bg-rose-500',
                  dotClass: 'bg-rose-500 dark:bg-rose-400',
                  textClass: 'text-rose-700 dark:text-rose-400',
                },
              ]}
            />
            </div>

            <div id={isDashboard ? undefined : 'tour-ranking-list'} data-tour={isDashboard ? 'sch-ranking-list' : undefined} className="space-y-3">
            {/* Thước đo trục ngang + mốc Chỉ tiêu 3 Văn bản cho Bullet Chart */}
            <div className="relative px-3 pt-6 pb-0.5 text-[10.5px] font-semibold text-slate-400 dark:text-slate-500 tabular-nums select-none">
              <div className="flex items-center justify-between gap-2">
                <span className="whitespace-nowrap">Mốc 0</span>
                <span className="whitespace-nowrap">Thang tối đa: {bulletScaleMax} Văn bản</span>
              </div>
              <span
                style={{ left: `${targetLinePct}%` }}
                className="absolute top-0 -translate-x-1/2 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-bold whitespace-nowrap"
              >
                Chỉ tiêu: {TARGET_DOCS_PER_UNIT} Văn bản
              </span>
            </div>

            {/* Biểu đồ Bullet thanh ngang có đường gạch đứt mốc Chỉ tiêu */}
            <div className="space-y-1.5 max-h-[250px] overflow-y-auto pr-1">
              {visibleUnits.length > 0 ? (
                visibleUnits.map((unit, idx) => {
                  const isSelected =
                    (unit.isDeptOfTqs && selectedDepartment === unit.unit_id) ||
                    (!unit.isDeptOfTqs && selectedUnit === unit.unit_id && !selectedDepartment);
                  const normalWidthPct = (unit.normalCount / bulletScaleMax) * 100;
                  const secretWidthPct = (unit.secretCount / bulletScaleMax) * 100;
                  const rankBadgeCls =
                    unit.count === 0
                      ? 'bg-rose-100/80 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400'
                      : idx === 0
                        ? 'bg-amber-500 text-white'
                        : idx === 1
                          ? 'bg-slate-600 text-white'
                          : idx === 2
                            ? 'bg-amber-800 text-white'
                            : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300';

                  return (
                    <button
                      key={unit.unit_id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => onSelectDepartment(unit.unit_id, unit.isDeptOfTqs)}
                      className={`w-full text-left px-3 py-2 rounded-xl border cursor-pointer motion-safe:transition-all motion-safe:duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                        isSelected
                          ? 'border-emerald-600 bg-emerald-50/90 dark:bg-emerald-500/15 dark:border-emerald-400/70'
                          : unit.count === 0
                            ? 'border-rose-200/60 dark:border-rose-900/40 bg-rose-50/25 dark:bg-rose-950/10 hover:border-rose-300 dark:hover:border-rose-700'
                            : 'border-slate-100 dark:border-white/[0.06] bg-slate-50/65 dark:bg-white/[0.02] hover:bg-slate-50 dark:hover:bg-white/[0.04] hover:border-slate-200 dark:hover:border-white/[0.14]'
                      }`}
                      title={`Nhấn để lọc văn bản của ${unit.name}`}
                    >
                      <span className="flex items-center justify-between gap-2 mb-1.5 w-full">
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-5 h-5 rounded-full text-[10px] font-extrabold tabular-nums flex items-center justify-center shrink-0 ${rankBadgeCls}`}
                          >
                            {idx + 1}
                          </span>
                          <span
                            className={`text-xs font-bold truncate ${
                              isSelected
                                ? 'text-emerald-900 dark:text-emerald-200'
                                : unit.count === 0
                                  ? 'text-rose-800 dark:text-rose-300'
                                  : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {unit.name}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                              unit.slaStatus === 'success'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : unit.slaStatus === 'warning'
                                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {unit.slaLabel}
                          </span>
                        </span>
                        <span className="text-xs font-bold tabular-nums shrink-0 whitespace-nowrap">
                          <span className={unit.count === 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'}>
                            {unit.count} Văn bản
                          </span>
                          <span className="ml-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                            ({Math.round(unit.pctOfTotal)}%)
                          </span>
                        </span>
                      </span>

                      {/* Thanh Bullet có vạch đích dọc Chỉ tiêu 3 Văn bản */}
                      <span className="relative flex w-full h-2.5 bg-slate-200/80 dark:bg-slate-800 rounded-full overflow-hidden">
                        {/* Đường gạch đứt mốc Chỉ tiêu */}
                        <span
                          aria-hidden="true"
                          style={{ left: `${targetLinePct}%` }}
                          className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-dashed border-emerald-700/80 dark:border-emerald-300/80"
                        />
                        {unit.count === 0 ? (
                          <span className="block w-full h-full bg-rose-200/50 dark:bg-rose-950/50" />
                        ) : (
                          <>
                            {unit.normalCount > 0 && (
                              <span
                                style={{ width: `${Math.max(4, normalWidthPct)}%` }}
                                className={`block h-full ${
                                  unit.slaStatus === 'success'
                                    ? 'bg-emerald-600 dark:bg-emerald-500'
                                    : 'bg-amber-500 dark:bg-amber-400'
                                }`}
                                title={`Văn bản phổ thông: ${unit.normalCount} Văn bản`}
                              />
                            )}
                            {unit.secretCount > 0 && (
                              <span
                                style={{ width: `${Math.max(4, secretWidthPct)}%` }}
                                className="block h-full bg-sky-600 dark:bg-sky-400"
                                title={`Văn bản Mật+: ${unit.secretCount} Văn bản`}
                              />
                            )}
                          </>
                        )}
                      </span>
                    </button>
                  );
                })
              ) : (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Chưa có đơn vị nào nộp văn bản trong bộ lọc hiện tại.
                </div>
              )}
            </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">
                Đường đứt dọc biểu thị mốc chỉ tiêu {TARGET_DOCS_PER_UNIT} Văn bản ·{' '}
                {isDashboard ? 'Bấm đơn vị để mở kho Văn bản số đã lọc.' : 'Bấm đơn vị để lọc.'}
              </span>
            </span>
            {(selectedDepartment || selectedUnit) && (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
              >
                Xóa lọc <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </section>

        {/* BẢNG PHẢI (5 CỘT): CƠ CẤU VĂN BẢN VỚI BIỂU ĐỒ DONUT SVG TƯƠNG TÁC */}
        <section
          id={isDashboard ? undefined : 'tour-document-breakdown'} data-tour={isDashboard ? 'sch-breakdown' : undefined}
          className={`${isIPad ? '' : 'lg:col-span-5'} bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-4 min-w-0`}
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap pb-3 border-b border-slate-100 dark:border-white/[0.06]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/15 dark:ring-emerald-400/25 flex items-center justify-center shrink-0">
                  <PieChart className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                    Cơ Cấu Văn Bản
                  </h3>
                  <p className="text-[11.5px] text-slate-500 dark:text-slate-400 line-clamp-2 sm:truncate">
                    {rightPanelTab === 'type'
                      ? 'Phân bổ tỷ trọng theo thể loại văn bản'
                      : 'Phân bổ tỷ trọng theo 5 cấp độ mật quân sự'}
                  </p>
                </div>
              </div>

              <SegmentedTabs<'type' | 'level'>
                ariaLabel="Phân loại cơ cấu văn bản"
                size="xs"
                value={rightPanelTab}
                onChange={setRightPanelTab}
                items={[
                  { value: 'type', label: 'Thể loại', activeTone: 'emerald' },
                  { value: 'level', label: 'Độ mật', activeTone: 'amber' },
                ]}
              />
            </div>

            {rightPanelTab === 'type' ? (
              <EditorialDonutChart
                items={typeDonutItems}
                total={totalCount}
                unitLabel="Văn bản"
                subSummary={`${activeTypesCount} loại có dữ liệu`}
                selectedId={selectedType || null}
                onSelect={(id) => onSelectType(id)}
                refreshKey={refreshKey}
                maxListHeightClass="max-h-[320px]"
              />
            ) : (
              <EditorialDonutChart
                items={levelDonutItems}
                total={totalCount}
                unitLabel="Văn bản"
                subSummary={`${activeLevelsCount}/5 cấp độ mật`}
                selectedId={selectedLevel !== '' ? String(selectedLevel) : null}
                onSelect={(id) => {
                  const num = Number(id);
                  onSelectLevel(selectedLevel === num ? '' : num);
                }}
                refreshKey={refreshKey}
                maxListHeightClass="max-h-[320px]"
              />
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
            <span>
              {isDashboard
                ? 'Bấm vào lát biểu đồ hoặc tên nhóm để mở kho Văn bản số đã lọc.'
                : 'Bấm vào lát biểu đồ hoặc tên nhóm để lọc nhanh danh sách văn bản.'}
            </span>
            {(selectedType || selectedLevel !== '') && (
              <button
                type="button"
                onClick={() => {
                  onSelectType('');
                  onSelectLevel('');
                }}
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
              >
                Xóa lọc <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </section>
      </div>

      {/* ── HÀNG 3: BIỂU ĐỒ VÙNG XU HƯỚNG SỐ HÓA VĂN BẢN 6 THÁNG GẦN NHẤT ── */}
      <section
        id={isDashboard ? undefined : 'tour-monthly-trend'} data-tour={isDashboard ? 'sch-trend' : undefined}
        className="bg-white dark:bg-[#111827] p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap pb-3 mb-3.5 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 ring-1 ring-teal-600/20 dark:ring-teal-400/25 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug truncate">
                Xu Hướng Số Hóa Văn Bản Theo Tháng
              </h3>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                Biểu đồ vùng theo dõi nhịp độ ban hành & nạp văn bản số trong 6 tháng gần nhất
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
              tone="teal"
            />
          </div>

          <div
            id={isDashboard ? undefined : 'tour-trend-stats'} data-tour={isDashboard ? 'sch-trend-stats' : undefined}
            className={`${isIPad ? 'grid grid-cols-1 sm:grid-cols-3' : 'lg:col-span-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1'} gap-2.5`}
          >
            <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3.5 py-2.5 flex flex-col sm:items-start lg:flex-row lg:items-center lg:justify-between gap-1">
              <span className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400">Tháng cao điểm</span>
              <span
                className={`text-xs sm:text-sm font-extrabold tabular-nums whitespace-nowrap ${
                  monthlyTrend.total6m > 0
                    ? 'text-teal-700 dark:text-teal-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {monthlyTrend.total6m > 0
                  ? `${monthlyTrend.peak.label} · ${monthlyTrend.peak.value} Văn bản`
                  : 'Chưa phát sinh'}
              </span>
            </div>
            <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3.5 py-2.5 flex flex-col sm:items-start lg:flex-row lg:items-center lg:justify-between gap-1">
              <span className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400">Trung bình / tháng</span>
              <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                {monthlyTrend.avgPerMonth} Văn bản
              </span>
            </div>
            <div className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.025] px-3.5 py-2.5 flex flex-col sm:items-start lg:flex-row lg:items-center lg:justify-between gap-1">
              <span className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400">Bổ sung 30 ngày</span>
              <span className="text-xs sm:text-sm font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                +{new30DaysCount} Văn bản
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default SchoolOverviewSection;
