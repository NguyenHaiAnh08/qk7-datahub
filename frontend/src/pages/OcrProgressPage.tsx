import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, FileSearch, AlertTriangle, Columns2, RotateCcw, DatabaseZap, Ban, Settings } from 'lucide-react';
import { Header } from '../components/common/Header';
import { toast } from '../components/common/Toast';
import { http } from '../services/http';
import { OcrCompareModal } from '../components/ocr/OcrCompareModal';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { ServicePanel } from '../components/common/ServiceStatus';
import { OcrSettingsModal } from '../components/common/OcrSettingsModal';
import { useAuth } from '../hooks/useAuth';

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

const STATUS_STYLE: Record<string, string> = {
  none: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30',
  queued: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
  running: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border-cyan-500/30',
  done: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
  failed: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30',
  cancelled: 'bg-slate-500/10 text-slate-500 border-slate-500/30',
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

  const s = data?.enabled ? summarize(data.items.filter((i) => moduleKey === 'all' || i.module === moduleKey)) : null;

  return (
    <div className={embedded ? 'flex flex-col font-sans' : 'min-h-screen bg-slate-200 dark:bg-slate-950 flex flex-col font-sans transition-colors duration-200'}>
      {hasRole('ROL-01') && <OcrSettingsModal open={showSettings} onClose={() => setShowSettings(false)} />}
      {!embedded && <Header activeNav="admin" title="Trường Quân Sự Quân Khu 7" subtitle="Trung tâm dữ liệu số" />}

      <main className={embedded ? 'flex-1 w-full space-y-5' : 'flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-5'}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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
          <div className="flex flex-wrap gap-2 self-start sm:self-auto shrink-0">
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

        <ServicePanel />

        {data && !data.enabled && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300 flex gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>Hàng đợi đọc ngầm chưa bật (chưa có bảng trong CSDL hoặc backend chưa khởi động lại).</span>
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {MODULES.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setModuleKey(m.key)}
              className={`px-3.5 py-2 qk7-ipad-touch-row rounded-xl border text-xs font-bold cursor-pointer ${
                moduleKey === m.key
                  ? 'bg-cyan-700 text-white border-cyan-700'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
              }`}
            >
              {m.label} ({(data?.items || []).filter((i) => m.key === 'all' || i.module === m.key).length})
            </button>
          ))}
        </div>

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
            <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="flex items-end justify-between mb-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{moduleKey === 'all' ? 'Toàn hệ thống' : MODULES.find((m) => m.key === moduleKey)?.label}</span>
                <span className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white">
                  {s.pages_done}/{s.pages_total} trang • {s.percent}%
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all" style={{ width: `${s.percent}%` }} />
              </div>
              <p className="text-[11px] text-slate-400 mt-2">
                Chỉ tính các văn bản đã xếp hàng. Văn bản "chưa xếp hàng" chưa biết số trang nên chưa nằm trong phần trăm.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {[
                ['Tổng văn bản', s.documents],
                ['Đã xong', s.done],
                ['Đang đọc', s.running],
                ['Đang chờ', s.queued],
                ['Lỗi', s.failed],
                ['Chưa xếp hàng', s.not_queued],
                ['Cần quản trị', s.needs_admin],
              ].map(([label, value]) => (
                <div key={label as string} className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{label}</div>
                  <div className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-white">{value}</div>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`px-3 py-1.5 qk7-ipad-touch-row rounded-lg border text-xs font-semibold cursor-pointer ${
                  filter === f.key
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm số hiệu, tên, mã tệp..."
            className="w-full sm:w-80 qk7-ipad-touch-row px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200"
          />
        </div>

        <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left min-w-[960px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800/80">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">Văn bản</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Trạng thái</th>
                  <th className="py-3 px-4 w-56 min-w-[168px] whitespace-nowrap">Đã đọc</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Lượt / cờ đỏ</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Thời gian đọc</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Sang kho AI</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap qk7-sticky-action-th">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      {loading ? 'Đang tải...' : 'Không có văn bản nào'}
                    </td>
                  </tr>
                ) : (
                  items.map((i) => (
                    <tr key={i.file_id} className="hover:bg-slate-100/70 dark:hover:bg-slate-800/50">
                      <td className="py-3 px-4 max-w-md">
                        <div className="font-semibold text-slate-900 dark:text-white truncate" title={i.title || ''}>
                          {i.title || i.original_name || i.file_id}
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
                          {i.document_code || i.file_id}
                          {i.module === 'sach' && <span className="ml-2 font-sans text-slate-500 dark:text-slate-400">Thư viện số</span>}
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
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span className={`inline-block px-2.5 py-1 rounded-full border text-[11px] font-bold ${STATUS_STYLE[i.status] || STATUS_STYLE.none}`}>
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
                      <td className="py-3 px-4 min-w-[168px]">
                        {i.status === 'none' ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-2 whitespace-nowrap font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300 mb-1">
                              <span title={`Đã lưu ${i.saved_pages} trang trong CSDL`}>{i.done_pages}/{i.total_pages ?? '?'} trang</span>
                              <span className="font-semibold">{i.percent}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full ${i.status === 'failed' ? 'bg-red-500' : 'bg-emerald-600 dark:bg-emerald-500'}`}
                                style={{ width: `${i.percent}%` }}
                              />
                            </div>
                          </>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {i.status === 'none' ? '—' : `${i.slices ?? 0} / ${i.red_flags ?? 0}`}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {i.status === 'none' ? '—' : `${Math.round((i.busy_seconds || 0) / 60 * 10) / 10} phút`}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {i.ai_synced_at ? new Date(i.ai_synced_at).toLocaleString('vi-VN') : '—'}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap qk7-sticky-action-td">
                        {i.saved_pages > 0 && (
                          <button
                            type="button"
                            onClick={() => setComparing(i)}
                            title="Xem tệp PDF và chữ đã đọc cạnh nhau"
                            className="mr-1.5 px-2.5 py-1.5 qk7-ipad-touch-row rounded-lg border border-emerald-600/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 text-[11px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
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
                            className="ml-1.5 px-2.5 py-1.5 qk7-ipad-touch-row rounded-lg border border-red-600/50 text-red-700 dark:text-red-400 hover:bg-red-500/10 text-[11px] font-bold cursor-pointer disabled:opacity-40 inline-flex items-center gap-1"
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
                            className="ml-1.5 px-2.5 py-1.5 qk7-ipad-touch-row rounded-lg border border-amber-600/50 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Đọc lại</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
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
