import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  RefreshCw, FileSearch, AlertTriangle, Columns2, RotateCcw, DatabaseZap, Ban, Settings,
  Files, CheckCircle2, ScanLine, Clock3, XCircle, CircleDashed, ShieldAlert, FileText, BookOpen, Inbox,
} from 'lucide-react';
import { Header } from '../components/common/Header';
import { toast } from '../components/common/Toast';
import { http } from '../services/http';
import { OcrCompareModal } from '../components/ocr/OcrCompareModal';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { OcrSettingsModal } from '../components/common/OcrSettingsModal';
import { useAuth } from '../hooks/useAuth';
import { SegmentedTabs, SegmentedGlidePanel } from '../components/common/SegmentedTabs';
import { SlidingPillTabs } from '../components/common/SlidingPillTabs';
import { Bar, Donut, Ring, Roll, Tone } from '../components/dashboard/DashboardWidgets';
import { useRowGlide } from '../hooks/useRowGlide';

interface OcrItem {
  file_id: string;
  document_code: string | null;
  title: string | null;
  original_name: string | null;
  security_level_id: number;
  status: 'none' | 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  priority: number | null;
  done_pages: number;
  total_pages: number | null;
  percent: number;
  slices: number | null;
  red_flags: number | null;
  busy_seconds: number | null;
  needs_admin: boolean | null;
  interrupted: number;
  saved_pages: number;
  ai_synced_at: string | null;
  last_error: string | null;
  tree_error?: string | null;
  tree_warn?: string | null;
  updated_at: string | null;
  force_read?: boolean | null;
  module: 'vanban' | 'sach';
  ocr_version: string | null;
}

interface OcrSummary {
  documents: number;
  done: number;
  running: number;
  queued: number;
  failed: number;
  cancelled?: number;
  not_queued: number;
  needs_admin: number;
  pages_total: number;
  pages_done: number;
  percent: number;
}

interface OcrProgress {
  enabled: boolean;
  summary: OcrSummary | null;
  current_version?: string | null;
  ocr_problem?: 'service' | 'engine' | null;
  items: OcrItem[];
}

// Ước lượng theo lần đọc trước; chưa có số liệu thì lấy 30 giây mỗi trang
const rereadEstimate = (i: OcrItem) => {
  const pages = i.total_pages || i.saved_pages || 1;
  const perPage = i.status === 'done' && i.busy_seconds ? i.busy_seconds / pages : 30;
  const minutes = Math.max(1, Math.round((pages * perPage) / 60));
  const time = minutes < 60 ? `${minutes} phút` : `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`;
  return `${pages} trang, khoảng ${time}`;
};

const MODULES = [
  { key: 'all', label: 'Cả hai phân hệ' },
  { key: 'vanban', label: 'Văn bản số' },
  { key: 'sach', label: 'Thư viện số' },
] as const;
const MODULE_ORDER = MODULES.map((m) => m.key);

// Số liệu tổng theo đúng phân hệ đang chọn
const summarize = (list: OcrItem[]): OcrSummary => {
  const count = (status: string) => list.filter((i) => i.status === status).length;
  const total = list.reduce((a, i) => a + (i.total_pages || 0), 0);
  const done = list.reduce((a, i) => a + (i.status === 'done' ? i.total_pages || 0 : i.done_pages), 0);
  return {
    documents: list.length,
    done: count('done'),
    running: count('running'),
    queued: count('queued'),
    failed: count('failed'),
    cancelled: count('cancelled'),
    not_queued: count('none'),
    needs_admin: list.filter((i) => i.needs_admin).length,
    pages_total: total,
    pages_done: done,
    percent: total ? Math.floor((done * 100) / total) : 0,
  };
};

// So phiên bản đã đọc với phiên bản đang chạy; chỉ xét tài liệu đã xong, dịch vụ OCR tắt thì không kết luận
const versionState = (i: OcrItem, current?: string | null): 'latest' | 'old' | 'unknown' | null => {
  if (i.status !== 'done' || !current) return null;
  if (!i.ocr_version) return 'unknown';
  return i.ocr_version === current ? 'latest' : 'old';
};

const VERSION_LABEL = {
  latest: ['Mới nhất', 'text-emerald-700 dark:text-emerald-400'],
  old: ['Có bản OCR mới', 'text-amber-700 dark:text-amber-400'],
  unknown: ['Chưa rõ phiên bản', 'text-slate-500 dark:text-slate-400'],
} as const;

const STATUS_LABEL: Record<string, string> = {
  none: 'Chưa xếp hàng',
  queued: 'Đang chờ',
  running: 'Đang đọc',
  done: 'Đã xong',
  failed: 'Lỗi',
  cancelled: 'Đã hủy',
};

const STATUS_TONE: Record<string, Tone> = {
  none: 'slate',
  queued: 'amber',
  running: 'sky',
  done: 'green',
  failed: 'red',
  cancelled: 'slate',
};

const FILTERS: { key: string; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'running', label: 'Đang đọc' },
  { key: 'queued', label: 'Đang chờ' },
  { key: 'done', label: 'Đã xong' },
  { key: 'failed', label: 'Lỗi' },
  { key: 'cancelled', label: 'Đã hủy' },
  { key: 'none', label: 'Chưa xếp hàng' },
];

export const OcrProgressPage: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const [data, setData] = useState<OcrProgress | null>(null);
  const { hasRole } = useAuth();
  const [showSettings, setShowSettings] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [moduleKey, setModuleKey] = useState<(typeof MODULES)[number]['key']>('all');
  const [search, setSearch] = useState('');
  const { boxRef, glide, moving } = useRowGlide();
  const [checking, setChecking] = useState<string | null>(null);

  const [checkingAll, setCheckingAll] = useState(false);
  const [comparing, setComparing] = useState<OcrItem | null>(null);

  const recheckAll = async () => {
    setCheckingAll(true);
    try {
      const r = await http<{ checked: number; requeued: number; errors: number }>(
        '/api/ai/ocr-progress/recheck-all',
        { method: 'POST' }
      );
      if (r.checked === 0) toast.info('Không có văn bản nào bị ngắt, lỗi hay thiếu trang.');
      else toast.success(`Đã kiểm tra ${r.checked} văn bản có vấn đề: xếp lại ${r.requeued}${r.errors ? `, không xử lý được ${r.errors}` : ''}.`);
      await load(true);
    } catch (err: any) {
      toast.error(err?.message || 'Không kiểm tra lại được');
    } finally {
      setCheckingAll(false);
    }
  };

  const [confirmingSync, setConfirmingSync] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const syncAI = async () => {
    setConfirmingSync(false);
    setSyncing(true);
    try {
      const r = await http<{ ocr_queue?: { queued: number } }>('/api/ai/sync-all', { method: 'POST' });
      const queued = r.ocr_queue?.queued || 0;
      toast.success(
        'Đã bắt đầu đồng bộ kho AI. Tài liệu đã đọc đủ đang được chuyển sang ngầm' +
          (queued ? `; ${queued} tài liệu chưa đọc đã được xếp hàng.` : '.')
      );
      await load(true);
    } catch (err: any) {
      toast.error(err?.message || 'Không đồng bộ được. Kiểm tra dịch vụ AI (cổng 8001).');
    } finally {
      setSyncing(false);
    }
  };

  const recheck = async (item: OcrItem) => {
    setChecking(item.file_id);
    try {
      const r = await http<{ message: string; action: string }>(
        `/api/ai/ocr-progress/${encodeURIComponent(item.file_id)}/recheck`,
        { method: 'POST' }
      );
      if (r.action === 'requeued') toast.success(r.message);
      else toast.info(r.message);
      await load(true);
    } catch (err: any) {
      toast.error(err?.message || 'Không kiểm tra lại được');
    } finally {
      setChecking(null);
    }
  };

  const [cancelling, setCancelling] = useState<string | null>(null);
  const [confirmingCancelAll, setConfirmingCancelAll] = useState(false);

  const cancelOne = async (item: OcrItem) => {
    setCancelling(item.file_id);
    try {
      await http(`/api/ai/ocr-progress/${encodeURIComponent(item.file_id)}/cancel`, { method: 'POST' });
      toast.success('Đã hủy việc đang chờ. Muốn đọc lại thì bấm "Kiểm tra lại".');
    } catch (err: any) {
      toast.error(err?.message || 'Không hủy được');
    } finally {
      setCancelling(null);
      await load(true);
    }
  };

  const cancelAll = async () => {
    setConfirmingCancelAll(false);
    setCancelling('*');
    try {
      const r = await http<{ cancelled: number }>('/api/ai/ocr-progress/cancel-all', { method: 'POST' });
      if (r.cancelled) toast.success(`Đã hủy ${r.cancelled} việc đang chờ. Việc đang đọc vẫn chạy tiếp.`);
      else toast.info('Không có việc nào đang chờ để hủy.');
    } catch (err: any) {
      toast.error(err?.message || 'Không hủy được');
    } finally {
      setCancelling(null);
      await load(true);
    }
  };

  const [rereading, setRereading] = useState<OcrItem | null>(null);

  const reread = async (item: OcrItem) => {
    setRereading(null);
    try {
      const r = await http<{ message: string }>(
        `/api/ai/ocr-progress/${encodeURIComponent(item.file_id)}/reread`,
        { method: 'POST' }
      );
      toast.success(r.message);
      await load(true);
    } catch (err: any) {
      toast.error(err?.message || 'Không đọc lại được');
    }
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      setData(await http<OcrProgress>('/api/ai/ocr-progress'));
    } catch (err: any) {
      toast.error('Không tải được tiến độ đọc văn bản: ' + (err?.message || 'lỗi không xác định'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => load(true), 15000);
    return () => clearInterval(t);
  }, [load]);

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items || []).filter((i) => {
      if (moduleKey !== 'all' && i.module !== moduleKey) return false;
      if (filter !== 'all' && i.status !== filter) return false;
      if (!q) return true;
      return [i.document_code, i.title, i.original_name, i.file_id].some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [data, filter, search, moduleKey]);

  const inModule = (data?.items || []).filter((i) => moduleKey === 'all' || i.module === moduleKey);
  const s = data?.enabled ? summarize(inModule) : null;
  const moduleLabel = moduleKey === 'all' ? 'Toàn hệ thống' : MODULES.find((m) => m.key === moduleKey)?.label;

  const changeFilter = (key: string, dir: 1 | -1) => {
    glide(dir);
    setFilter(key);
  };
  const changeModule = (key: (typeof MODULES)[number]['key']) => {
    if (key === moduleKey) return;
    glide(MODULE_ORDER.indexOf(key) > MODULE_ORDER.indexOf(moduleKey) ? 1 : -1);
    setModuleKey(key);
  };

  const kpis: [string, number, Tone, React.ReactNode][] = s ? [
    ['Tổng văn bản', s.documents, 'sky', <Files />],
    ['Đã xong', s.done, 'green', <CheckCircle2 />],
    ['Đang đọc', s.running, 'sky', <ScanLine />],
    ['Đang chờ', s.queued, 'amber', <Clock3 />],
    ['Lỗi', s.failed, 'red', <XCircle />],
    ['Chưa xếp hàng', s.not_queued, 'slate', <CircleDashed />],
    ['Cần quản trị', s.needs_admin, 'red', <ShieldAlert />],
  ] : [];

  return (
    <div className={embedded ? 'qk7d flex flex-col font-sans' : 'qk7d min-h-screen bg-slate-200 dark:bg-slate-950 flex flex-col font-sans transition-colors duration-200'}>
      {hasRole('ROL-01') && <OcrSettingsModal open={showSettings} onClose={() => setShowSettings(false)} />}
      {!embedded && <Header activeNav="admin" title="Trường Quân Sự Quân Khu 7" subtitle="Trung tâm dữ liệu số" />}

      <main className={embedded ? 'flex-1 w-full space-y-5' : 'flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-5'}>
        <div data-tour="adm-ocr-head" className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center shrink-0">
                <FileSearch className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
              </div>
              <span>Tiến độ đọc toàn văn</span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Văn bản số và sách Thư viện số đã được đọc bao nhiêu phần trăm. Tự làm mới sau 15 giây.
            </p>
          </div>
          <div data-tour="adm-ocr-actions" className="flex flex-wrap gap-2 self-start 2xl:self-auto 2xl:justify-end">
          <button
            type="button"
            onClick={recheckAll}
            disabled={checkingAll}
            title="Xếp lại mọi văn bản bị ngắt giữa chừng, báo lỗi hoặc thiếu trang; đọc tiếp từ trang thiếu"
            className="px-3.5 py-2 qk7-ipad-touch-row whitespace-nowrap shrink-0 rounded-xl border border-cyan-500/50 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-500/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingAll ? 'animate-spin' : ''}`} />
            <span>Kiểm tra lại tất cả văn bản có vấn đề</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmingCancelAll(true)}
            disabled={cancelling !== null || !data?.summary?.queued}
            title="Hủy mọi việc đang chờ; việc đang đọc vẫn chạy tiếp"
            className="px-3.5 py-2 qk7-ipad-touch-row whitespace-nowrap shrink-0 rounded-xl border border-red-600/50 text-red-700 dark:text-red-400 hover:bg-red-500/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Ban className="w-3.5 h-3.5" />
            <span>Hủy tất cả đang chờ{data?.summary?.queued ? ` (${data.summary.queued})` : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmingSync(true)}
            disabled={syncing || !data?.enabled}
            title="Chuyển lại chữ đã đọc từ cơ sở dữ liệu sang kho AI"
            className="px-3.5 py-2 qk7-ipad-touch-row whitespace-nowrap shrink-0 rounded-xl border border-emerald-600/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <DatabaseZap className={`w-3.5 h-3.5 ${syncing ? 'animate-pulse' : ''}`} />
            <span>{syncing ? 'Đang đồng bộ...' : 'Đồng bộ kho AI'}</span>
          </button>
          {hasRole('ROL-01') && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              title="Số tài liệu đọc cùng lúc, hạn đọc một trang: tự động theo máy hoặc tự chỉnh"
              className="px-3.5 py-2 qk7-ipad-touch-row whitespace-nowrap shrink-0 rounded-xl border border-slate-400/60 text-slate-700 dark:text-slate-200 hover:bg-slate-500/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Cài đặt OCR</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => load()}
            disabled={loading}
            className="px-3.5 py-2 qk7-ipad-touch-row whitespace-nowrap shrink-0 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/90 border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-emerald-600' : ''}`} />
            <span>Làm mới</span>
          </button>
          </div>
        </div>

        {data && !data.enabled && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300 flex gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>Hàng đợi đọc ngầm chưa bật (chưa có bảng trong CSDL hoặc backend chưa khởi động lại).</span>
          </div>
        )}

        <SegmentedTabs
          ariaLabel="Chọn phân hệ"
          size="md"
          surface="card"
          panelId="qk7-ocr-overview"
          value={moduleKey}
          onChange={changeModule}
          items={MODULES.map((m) => ({
            value: m.key,
            label: m.label,
            count: (data?.items || []).filter((i) => m.key === 'all' || i.module === m.key).length,
          }))}
        />

        {/* Đang có tài liệu được đọc thì dịch vụ chỉ bận, trả lời chậm: không cảnh báo */}
        {data?.enabled && data.ocr_problem && !data.items.some((i) => i.status === 'running') && (
          <div role="alert" className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300 flex gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>
              {data.ocr_problem === 'service'
                ? 'Dịch vụ OCR (cổng 8002) không phản hồi. Kiểm tra cửa sổ "QK7 OCR" trên máy chủ: nhấn Enter trong cửa sổ đó, chưa được thì khởi động lại.'
                : 'Bộ OCR nâng cao (cổng 8003) chưa sẵn sàng. Nếu vừa khởi động thì chờ vài phút, không thì kiểm tra cửa sổ "QK7 OCR nang cao" trên máy chủ.'}
              {' '}Tài liệu đang chờ sẽ chưa được đọc cho tới khi dịch vụ chạy lại.
            </span>
          </div>
        )}

        {s && (
          <>
            <div data-tour="adm-ocr-summary" className="grid gap-3 lg:grid-cols-5">
              <SegmentedGlidePanel
                id="qk7-ocr-overview"
                activeKey={moduleKey}
                order={MODULE_ORDER}
                className="lg:col-span-3 [&>.u416-pn]:flex-1 [&>.u416-pn>div]:h-full"
              >
                <div className="qk7d-card flex flex-col sm:flex-row items-center gap-5">
                  <Ring pct={s.percent} size={138} stroke={13}>
                    <b style={{ fontSize: 28 }}><Roll value={`${s.percent}%`} /></b>
                    <span>đã đọc</span>
                  </Ring>
                  <div className="flex-1 min-w-0 w-full">
                    <div className="qk7d-muted font-semibold">{moduleLabel}</div>
                    <div className="mt-1 mb-3 text-2xl font-extrabold tabular-nums tracking-tight">
                      <Roll value={s.pages_done} />/<Roll value={s.pages_total} /> trang • <Roll value={`${s.percent}%`} />
                    </div>
                    <Bar pct={s.percent} />
                    {moduleKey === 'all' && (
                      <div className="grid sm:grid-cols-2 gap-x-4 gap-y-2 mt-3">
                        {MODULES.filter((m) => m.key !== 'all').map((m) => {
                          const part = summarize(inModule.filter((i) => i.module === m.key));
                          return (
                            <div key={m.key}>
                              <div className="flex justify-between gap-2 qk7d-muted mb-1">
                                <span>{m.label}</span>
                                <span className="tabular-nums font-semibold">{part.pages_done}/{part.pages_total} • {part.percent}%</span>
                              </div>
                              <Bar pct={part.percent} tone={m.key === 'vanban' ? 'sky' : 'green'} thin />
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <p className="text-[11px] mt-3 text-slate-500 dark:text-slate-400">
                      Chỉ tính các văn bản đã xếp hàng. Văn bản "chưa xếp hàng" chưa biết số trang nên chưa nằm trong phần trăm.
                    </p>
                  </div>
                </div>
              </SegmentedGlidePanel>

              <div data-tour="adm-ocr-donut" className="qk7d-card qk7d-rise lg:col-span-2">
                <h2 className="qk7d-title">Phân bố trạng thái</h2>
                <Donut
                  unit="văn bản"
                  parts={[
                    { label: 'Đã xong', value: s.done, color: 'var(--d-green)' },
                    { label: 'Đang đọc', value: s.running, color: 'var(--d-sky)' },
                    { label: 'Đang chờ', value: s.queued, color: 'var(--d-amber)' },
                    { label: 'Lỗi', value: s.failed, color: 'var(--d-red)' },
                    { label: 'Đã hủy', value: s.cancelled || 0, color: 'var(--d-slate)' },
                    { label: 'Chưa xếp hàng', value: s.not_queued, color: 'color-mix(in srgb, var(--d-slate) 40%, var(--d-track))' },
                  ]}
                />
              </div>
            </div>

            <div data-tour="adm-ocr-kpis" className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-cols-7 gap-3">
              {kpis.map(([label, value, tone, icon], index) => (
                <div
                  key={label}
                  className="qk7d-card qk7d-kpi qk7d-rise !p-3"
                  data-tone={value > 0 ? tone : 'slate'}
                  style={{ '--i': index } as React.CSSProperties}
                >
                  <div className="qk7d-kpi-head">
                    <span className="whitespace-nowrap">{label}</span>
                    <span className="qk7d-icon" aria-hidden="true">{icon}</span>
                  </div>
                  <b className="qk7d-kpi-value"><Roll value={value} /></b>
                  <Bar pct={s.documents ? (value * 100) / s.documents : 0} tone={tone} thin />
                </div>
              ))}
            </div>
          </>
        )}

        <div data-tour="adm-ocr-filters" className="flex flex-col 2xl:flex-row gap-3 2xl:items-center justify-between">
          <SlidingPillTabs
            ariaLabel="Lọc theo trạng thái"
            panelId="qk7-ocr-list"
            value={filter}
            onChange={changeFilter}
            items={FILTERS.map((f) => ({
              value: f.key,
              label: f.label,
              count: data ? inModule.filter((i) => f.key === 'all' || i.status === f.key).length : undefined,
            }))}
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm số hiệu, tên, mã tệp..."
            aria-label="Tìm số hiệu, tên, mã tệp"
            className="w-full 2xl:w-80 qk7-ipad-touch-row px-4 py-2.5 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200"
          />
        </div>

        <div data-tour="adm-ocr-list" id="qk7-ocr-list" role="tabpanel" ref={boxRef} className="qk7d-glide" data-moving={moving || undefined}>
          <table className="qk7d-table min-w-[790px]">
            <thead>
              <tr>
                <th scope="col" className="w-full">Văn bản</th>
                <th scope="col" className="text-center">Trạng thái</th>
                <th scope="col">Đã đọc</th>
                <th scope="col" className="text-center">Lượt / cờ đỏ</th>
                <th scope="col" className="text-center">Thời gian đọc</th>
                <th scope="col" className="text-center">Sang kho AI</th>
                <th scope="col" className="text-center">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr data-glide>
                  <td colSpan={7} className="!py-12 text-center text-slate-500 dark:text-slate-400">
                    <Inbox className="w-8 h-8 mx-auto mb-2 opacity-60" aria-hidden />
                    {loading ? 'Đang tải...' : 'Không có văn bản nào'}
                  </td>
                </tr>
              ) : (
                items.map((i) => (
                  <tr key={i.file_id} data-glide>
                    <td className="max-w-0">
                      <div className="flex items-center gap-3 min-w-[150px]">
                        <span className="qk7d-art" data-module={i.module} aria-hidden="true">
                          {i.module === 'sach' ? <BookOpen /> : <FileText />}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-[13px] text-slate-900 dark:text-white truncate" title={i.title || ''}>
                            {i.title || i.original_name || i.file_id}
                          </div>
                          <div className="tabular-nums text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                            {i.document_code || i.file_id}
                            {i.module === 'sach' && <span className="ml-2 text-slate-500 dark:text-slate-400">Thư viện số</span>}
                          </div>
                          {i.tree_error && (
                            <div className="text-[11px] text-red-600 dark:text-red-400 mt-0.5 truncate" title={i.tree_error}>
                              Chưa dựng được cây điều khoản: {i.tree_error}
                            </div>
                          )}
                          {!i.tree_error && i.tree_warn && (
                            <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5 truncate" title={i.tree_warn}>
                              Cây điều khoản cần kiểm tra: {i.tree_warn}
                            </div>
                          )}
                          {i.last_error && (
                            <div className="text-[11px] text-red-600 dark:text-red-400 mt-0.5 truncate" title={i.last_error}>
                              {i.last_error}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <span className="qk7d-pill" data-tone={STATUS_TONE[i.status] || 'slate'}>
                        <span className={`qk7d-dot-state ${i.status === 'running' ? 'is-live' : ''}`} aria-hidden="true" />
                        {STATUS_LABEL[i.status] || i.status}
                      </span>
                      {(() => {
                        const v = versionState(i, data?.current_version);
                        return v ? <div className={`text-[10px] font-bold mt-1 ${VERSION_LABEL[v][1]}`}>{VERSION_LABEL[v][0]}</div> : null;
                      })()}
                      {i.force_read ? (
                        <div className="text-[10px] font-bold text-amber-700 dark:text-amber-400 mt-1">Đang đọc lại từ đầu</div>
                      ) : null}
                      {i.interrupted ? (
                        <div className="text-[10px] font-bold text-red-600 dark:text-red-400 mt-1">Nghi bị ngắt giữa chừng</div>
                      ) : null}
                      {i.needs_admin ? (
                        <div className="text-[10px] font-bold text-red-600 dark:text-red-400 mt-1">Cần quản trị xử lý</div>
                      ) : null}
                    </td>
                    <td>
                      {i.status === 'none' ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <div className="min-w-[120px]">
                          <div className="flex items-center justify-between gap-2 whitespace-nowrap tabular-nums text-[11px] text-slate-600 dark:text-slate-300 mb-1.5">
                            <span title={`Đã lưu ${i.saved_pages} trang trong CSDL`}>{i.done_pages}/{i.total_pages ?? '?'} trang</span>
                            <span className="font-bold">{i.percent}%</span>
                          </div>
                          <Bar pct={i.percent} tone={i.status === 'failed' ? 'red' : i.status === 'running' ? 'sky' : 'green'} live={i.status === 'running'} />
                        </div>
                      )}
                    </td>
                    <td className="text-center tabular-nums text-slate-600 dark:text-slate-300">
                      {i.status === 'none' ? '—' : `${i.slices ?? 0} / ${i.red_flags ?? 0}`}
                    </td>
                    <td className="text-center tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {i.status === 'none' ? '—' : `${Math.round((i.busy_seconds || 0) / 60 * 10) / 10} phút`}
                    </td>
                    <td className="text-center tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {i.ai_synced_at ? (
                        <>
                          <div>{new Date(i.ai_synced_at).toLocaleTimeString('vi-VN')}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{new Date(i.ai_synced_at).toLocaleDateString('vi-VN')}</div>
                        </>
                      ) : '—'}
                    </td>
                    <td>
                      <div data-tour="adm-ocr-row-actions" className="qk7d-actions">
                        {i.saved_pages > 0 && (
                          <button
                            type="button"
                            onClick={() => setComparing(i)}
                            title="Xem tệp PDF và chữ đã đọc cạnh nhau"
                            className="px-2.5 py-1.5 qk7-ipad-touch-row rounded-lg border border-emerald-600/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 text-[11px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
                          >
                            <Columns2 className="w-3 h-3" />
                            <span>So sánh</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => recheck(i)}
                          disabled={checking === i.file_id}
                          title="Đối chiếu số trang đã lưu, nếu bị ngắt hoặc thiếu thì đọc tiếp từ trang thiếu đầu tiên"
                          className="px-2.5 py-1.5 qk7-ipad-touch-row rounded-lg border border-cyan-500/50 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-500/10 text-[11px] font-bold cursor-pointer disabled:opacity-40 inline-flex items-center gap-1"
                        >
                          <RefreshCw className={`w-3 h-3 ${checking === i.file_id ? 'animate-spin' : ''}`} />
                          <span>{i.status === 'none' ? 'Đọc' : 'Kiểm tra lại'}</span>
                        </button>
                        {i.status === 'queued' && (
                          <button
                            type="button"
                            onClick={() => cancelOne(i)}
                            disabled={cancelling !== null}
                            title="Hủy việc đang chờ của tài liệu này"
                            className="px-2.5 py-1.5 qk7-ipad-touch-row rounded-lg border border-red-600/50 text-red-700 dark:text-red-400 hover:bg-red-500/10 text-[11px] font-bold cursor-pointer disabled:opacity-40 inline-flex items-center gap-1"
                          >
                            <Ban className="w-3 h-3" />
                            <span>Hủy</span>
                          </button>
                        )}
                        {(i.status === 'failed' || (i.status === 'done' && versionState(i, data?.current_version) !== 'latest')) && (
                          <button
                            type="button"
                            onClick={() => setRereading(i)}
                            title="Đọc lại từ trang 1 bằng bộ OCR hiện tại (rất lâu)"
                            className="px-2.5 py-1.5 qk7-ipad-touch-row rounded-lg border border-amber-600/50 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Đọc lại</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(rereading)}
        title="Đọc lại từ đầu? Việc này sẽ rất lâu"
        description={rereading ? `${rereading.document_code || rereading.title || rereading.file_id}: ${rereadEstimate(rereading)}, chưa kể thời gian chờ đến lượt. Chữ cũ vẫn dùng được cho tới khi từng trang được đọc đè. Trang đã sửa tay được giữ nguyên. Việc đang chờ hủy được bằng nút Hủy; việc đang đọc thì không.` : ''}
        confirmText="Đọc lại" confirmVariant="warning"
        cancelText="Thôi"
        onConfirm={() => {
          if (rereading) return reread(rereading);
        }}
        onCancel={() => setRereading(null)}
      />

      <ConfirmDialog
        open={confirmingCancelAll}
        title="Hủy mọi việc đang chờ?"
        description={`${data?.summary?.queued ?? 0} tài liệu đang chờ sẽ không được đọc nữa. Việc đang đọc vẫn chạy tiếp. Tài liệu đã hủy không tự xếp lại khi đồng bộ; muốn đọc lại thì bấm "Kiểm tra lại" ở từng dòng.`}
        confirmText="Hủy tất cả" confirmVariant="danger"
        cancelText="Thôi"
        onConfirm={() => cancelAll()}
        onCancel={() => setConfirmingCancelAll(false)}
      />

      <ConfirmDialog
        open={confirmingSync}
        title="Đồng bộ kho AI?"
        description="Chữ đã đọc của mọi tài liệu trong cơ sở dữ liệu được chuyển lại sang kho AI; tài liệu chưa đọc được xếp hàng đọc. Việc này chạy ngầm, có thể lâu và làm trợ lý AI trả lời chậm hơn trong lúc chạy."
        confirmText="Đồng bộ" confirmVariant="warning"
        cancelText="Thôi"
        onConfirm={() => syncAI()}
        onCancel={() => setConfirmingSync(false)}
      />

      {comparing && createPortal(
        <OcrCompareModal
          fileId={comparing.file_id}
          title={`${comparing.document_code || comparing.file_id} — ${comparing.title || comparing.original_name || ''}`}
          onClose={() => setComparing(null)}
        />,
        document.body
      )}
    </div>
  );
};

export default OcrProgressPage;
