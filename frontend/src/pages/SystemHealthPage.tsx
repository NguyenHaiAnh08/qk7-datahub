import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  HeartPulse, RefreshCw, ShieldCheck, AlertTriangle, AlertOctagon, Cpu, MemoryStick, HardDrive,
  MessagesSquare, ScanText, CircuitBoard,
} from 'lucide-react';
import { perfService, SystemReport } from '../services/perfService';
import { http, HttpError } from '../services/http';
import { ServiceHistory, ServiceTable, ServiceStatusData } from '../components/common/ServiceStatus';
import { SegmentedTabs, SegmentedGlidePanel } from '../components/common/SegmentedTabs';
import { Bar, Ring, Roll, TrendChart, Tone } from '../components/dashboard/DashboardWidgets';

/**
 * Sức khoẻ hệ thống: màn tổng hợp đọc lại số liệu của bảng đo hiệu năng, bộ giám sát và tiến độ OCR.
 * Máy chủ kiểm quyền ở từng API (số liệu máy chủ chỉ ROL-01 xem được).
 */
const REFRESH_MS = 15000;

type Level = 'ok' | 'warn' | 'bad' | 'none';
interface OcrSummary { running: number; queued: number; failed: number }

const TONE: Record<Level, Tone> = { ok: 'green', warn: 'amber', bad: 'red', none: 'sky' };
const TAB_ORDER = ['components', 'services', 'history'] as const;
type Tab = (typeof TAB_ORDER)[number];

const levelOf = (pct: number | null, warn: number, bad: number): Level =>
  pct === null ? 'none' : pct >= bad ? 'bad' : pct >= warn ? 'warn' : 'ok';
const num = (v: number, digits = 0) => v.toLocaleString('vi-VN', { maximumFractionDigits: digits });
const gb = (mb: number) => `${num(mb / 1024, 1)} GB`;

// Tên dịch vụ trong báo cáo -> tên thành phần gắn cho tiến trình (backend/src/perf-system.js)
const PROCESS_OF: [RegExp, string][] = [
  [/nâng cao/i, 'OCR nâng cao'], [/ocr/i, 'OCR'], [/chat|boxchat|\bai\b/i, 'Chat AI'],
  [/sql/i, 'SQL Server'], [/rerank|xếp hạng/i, 'Xếp hạng lại câu'], [/vân tay/i, 'Đầu đọc vân tay'],
  [/ollama/i, 'Ollama (model trên máy)'], [/web|backend|gateway/i, 'Máy chủ web'],
];
const processName = (service: string) => PROCESS_OF.find(([re]) => re.test(service))?.[1] ?? service;

export const SystemHealthPage: React.FC = () => {
  const [report, setReport] = useState<SystemReport | null>(null);
  const [watchdog, setWatchdog] = useState<ServiceStatusData | null>(null);
  const [tab, setTab] = useState<Tab>('components');
  const tabChosen = useRef(false);
  const [ocr, setOcr] = useState<OcrSummary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const quiet = { silent: true, skipErrorNotification: true } as const;
    const [r, w, o] = await Promise.allSettled([
      perfService.system(),
      http<ServiceStatusData>('/api/system/services', quiet),
      http<{ summary: OcrSummary | null }>('/api/ai/ocr-progress', quiet),
    ]);
    if (r.status === 'fulfilled') { setReport(r.value); setError(''); }
    else setError(r.reason instanceof HttpError && r.reason.status === 403
      ? 'Chỉ Quản trị viên tối cao được xem số liệu máy chủ.'
      : 'Không lấy được số liệu máy chủ.');
    setWatchdog(w.status === 'fulfilled' ? w.value : null);
    // Vào từ dải đỏ "Dịch vụ cần xử lý" thì mở sẵn tab dịch vụ, chỉ lần đầu
    if (w.status === 'fulfilled' && !tabChosen.current) {
      tabChosen.current = true;
      if (w.value.services?.some((x) => x.state === 'bo-cuoc')) setTab('services');
    }
    setOcr(o.status === 'fulfilled' ? o.value.summary : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  const services = report && Array.isArray(report.services) ? report.services : [];
  const processes = report && Array.isArray(report.processes) ? report.processes as (Extract<SystemReport['processes'], unknown[]>[number] & { service?: string | null })[] : [];
  const gpus = report && Array.isArray(report.gpu) ? report.gpu : [];
  const disk = report && 'used_pct' in report.disk ? report.disk : null;

  const cpu = report?.current.cpu_system_pct ?? null;
  const ramPct = report ? (100 * report.current.mem_used_mb) / report.host.mem_total_mb : null;
  const diskPct = disk?.used_pct ?? null;

  // Thành phần có tiến trình nhưng không nằm trong danh sách dịch vụ được dò (máy chủ web, OCR nâng cao…)
  const listed = new Set(services.map((s) => processName(s.name)));
  const extra = [...new Set(processes.map((p) => p.service))]
    .filter((n): n is string => !!n && !listed.has(n))
    .map((n) => ({ name: n, up: true, ms: null as number | null }));

  const rows = [...services, ...extra].map((s) => {
    const mine = processes.filter((p) => p.service === processName(s.name));
    return {
      name: s.name,
      up: s.up,
      ms: s.ms,
      ram: mine.length ? mine.reduce((a, p) => a + p.memory_mb, 0) : null,
      cpu: mine.some((p) => p.cpu_pct !== null) ? mine.reduce((a, p) => a + (p.cpu_pct ?? 0), 0) : null,
    };
  });

  // Đánh giá chung: chỉ nêu những gì đo được
  const problems: { level: 'warn' | 'bad'; text: string }[] = [];
  for (const s of rows) if (!s.up) problems.push({ level: 'bad', text: `${s.name} không phản hồi` });
  if (watchdog?.installed && !watchdog.alive) problems.push({ level: 'bad', text: 'Bộ giám sát dịch vụ đã ngừng' });
  for (const [label, pct, warn, bad] of [['CPU', cpu, 85, 95], ['RAM', ramPct, 85, 93], ['Ổ đĩa', diskPct, 85, 93]] as const) {
    const level = levelOf(pct, warn, bad);
    if (level === 'warn' || level === 'bad') problems.push({ level, text: `${label} đang dùng ${num(pct as number)}%` });
  }
  if (ocr?.failed) problems.push({ level: 'warn', text: `${ocr.failed} tài liệu đọc chữ bị lỗi` });
  const overall: Level = problems.some((p) => p.level === 'bad') ? 'bad' : problems.length ? 'warn' : 'ok';

  const gauges: { label: string; pct: number | null; note: string; level: Level; icon: React.ReactNode }[] = report ? [
    { label: 'CPU máy chủ', pct: cpu, note: `${report.host.cpu_count} luồng`, level: levelOf(cpu, 85, 95), icon: <Cpu /> },
    { label: 'RAM', pct: ramPct, note: `${gb(report.current.mem_used_mb)} / ${gb(report.host.mem_total_mb)}`, level: levelOf(ramPct, 85, 93), icon: <MemoryStick /> },
    { label: 'Ổ đĩa', pct: diskPct, note: disk ? `còn ${num(disk.free_gb, 1)} GB` : '', level: levelOf(diskPct, 85, 93), icon: <HardDrive /> },
  ] : [];
  const counters: { label: string; value: string; note: string; tone: Tone; icon: React.ReactNode }[] = report ? [
    { label: 'Câu chat đang xử lý', value: num(report.chat_active ?? 0), note: `${num(report.current.active_requests)} yêu cầu web đang chạy`, tone: 'sky', icon: <MessagesSquare /> },
    { label: 'Tài liệu chờ đọc chữ', value: ocr ? num(ocr.queued) : '—', note: ocr ? `${num(ocr.running)} đang đọc` : 'chưa lấy được', tone: 'amber', icon: <ScanText /> },
  ] : [];

  const trend = report
    ? report.history.map((h) => ({ at: h.at, a: h.cpu_system_pct, b: (100 * h.mem_used_mb) / report.host.mem_total_mb }))
    : [];
  const trendMinutes = trend.length > 1 ? Math.max(1, Math.round((trend[trend.length - 1].at - trend[0].at) / 60000)) : 0;

  const downServices = watchdog?.installed ? watchdog.services.filter((x) => x.state !== 'chay').length : 0;
  const tabs = [
    { value: 'components' as Tab, label: 'Từng thành phần', count: report ? rows.length : undefined },
    ...(watchdog ? [
      { value: 'services' as Tab, label: 'Tình trạng dịch vụ', badge: downServices || undefined },
      { value: 'history' as Tab, label: 'Lịch sử', count: watchdog.history?.length ?? 0 },
    ] : []),
  ];
  const activeTab: Tab = watchdog ? tab : 'components';
  const maxOf = (values: (number | null)[]) => Math.max(1, ...values.map((v) => v ?? 0));
  const maxMs = maxOf(rows.map((x) => x.ms)), maxRam = maxOf(rows.map((x) => x.ram));

  // Ô số có thanh so sánh giữa các thành phần
  const metric = (value: number | null, pct: number, digits = 0) => (
    <td className="text-right tabular-nums">
      {value === null ? '—' : (
        <div className="inline-block w-24 text-right">
          <div className="mb-1 font-semibold">{num(value, digits)}</div>
          <Bar pct={pct} tone="sky" thin />
        </div>
      )}
    </td>
  );

  const OverallIcon = overall === 'ok' ? ShieldCheck : overall === 'warn' ? AlertTriangle : AlertOctagon;

  return (
    <div className="qk7d space-y-4">
      <div data-tour="adm-hl-head" className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2.5">
          <span className="qk7d-icon !w-9 !h-9 !rounded-xl" data-tone="green" aria-hidden="true">
            <HeartPulse className="qk7d-beat !w-5 !h-5" />
          </span>
          Sức khoẻ hệ thống
        </h1>
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          {report && <span className="tabular-nums">Cập nhật {new Date(report.at).toLocaleTimeString('vi-VN')}</span>}
          <button type="button" onClick={load} disabled={loading}
            className="min-h-[44px] px-4 rounded-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60 transition-transform active:scale-95">
            <RefreshCw className={`w-4 h-4 ${loading ? 'motion-safe:animate-spin' : ''}`} aria-hidden />
            Làm mới
          </button>
        </div>
      </div>

      {error && <div role="alert" className="qk7d-card text-sm text-red-700 dark:text-red-400">{error}</div>}
      {!report && !error && <div className="qk7d-card qk7d-muted !text-sm">Đang đo…</div>}

      {watchdog?.installed && !watchdog.alive && (
        <p className="qk7d-card text-xs font-bold !text-red-700 dark:!text-red-400">Bộ giám sát đã ngừng, số liệu dịch vụ là số cũ.</p>
      )}
      {watchdog?.paused && (
        <p className="qk7d-card text-xs font-bold !text-amber-700 dark:!text-amber-400">Đang tạm ngưng can thiệp, chỉ theo dõi.</p>
      )}

      {report && (
        <>
          <div data-tour="adm-hl-banner" className="qk7d-card qk7d-banner qk7d-rise" role="status" data-tone={TONE[overall]}>
            <span className="qk7d-icon" aria-hidden="true"><OverallIcon /></span>
            <div className="min-w-0 self-center">
              <div className="text-base font-extrabold" style={{ color: 'var(--tone)' }}>
                {overall === 'ok' ? 'Hệ thống bình thường' : overall === 'warn' ? 'Cần chú ý' : 'Có sự cố'}
              </div>
              {problems.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {problems.map((p) => (
                    <li key={p.text} className="qk7d-pill !whitespace-normal" data-tone={TONE[p.level]}>
                      <span className="qk7d-dot-state is-live" aria-hidden="true" />
                      {p.text}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div data-tour="adm-hl-gauges" className="grid gap-3 grid-cols-2 sm:grid-cols-3 xl:grid-cols-5">
            {gauges.map((g, index) => (
              <div key={g.label} className="qk7d-card qk7d-kpi qk7d-rise flex flex-col items-center text-center gap-2"
                data-tone={g.pct === null ? 'slate' : TONE[g.level]} style={{ '--i': index + 1 } as React.CSSProperties}>
                <div className="qk7d-kpi-head w-full">
                  <span>{g.label}</span>
                  <span className="qk7d-icon" aria-hidden="true">{g.icon}</span>
                </div>
                <Ring pct={g.pct} tone={TONE[g.level]} size={104} stroke={10}>
                  <b style={{ color: 'var(--tone)' }}><Roll value={g.pct === null ? '—' : `${num(g.pct)}%`} /></b>
                </Ring>
                <div className="qk7d-muted tabular-nums">{g.note}</div>
              </div>
            ))}
            {counters.map((t, index) => (
              <div key={t.label} className="qk7d-card qk7d-kpi qk7d-rise flex flex-col gap-2"
                data-tone={t.tone} style={{ '--i': index + 4 } as React.CSSProperties}>
                <div className="qk7d-kpi-head">
                  <span>{t.label}</span>
                  <span className="qk7d-icon" aria-hidden="true">{t.icon}</span>
                </div>
                <b className="flex-1 flex items-center justify-center text-5xl font-extrabold tabular-nums tracking-tight">
                  <Roll value={t.value} />
                </b>
                <div className="qk7d-muted tabular-nums text-center">{t.note}</div>
              </div>
            ))}
          </div>

          {trend.length > 1 && (
            <div data-tour="adm-hl-trend" className="qk7d-card qk7d-rise" style={{ '--i': 6 } as React.CSSProperties}>
              <h2 className="qk7d-title">CPU và RAM trong {trendMinutes} phút gần nhất</h2>
              <TrendChart points={trend} aLabel="CPU" bLabel="RAM" />
            </div>
          )}
        </>
      )}

      {(report || watchdog) && (
        <div data-tour="adm-hl-detail" className="space-y-2">
          <SegmentedTabs ariaLabel="Chi tiết hệ thống" size="md" surface="card" panelId="qk7-health-panel"
            items={tabs} value={activeTab} onChange={setTab} />
          <SegmentedGlidePanel id="qk7-health-panel" activeKey={activeTab} order={TAB_ORDER}>
            {activeTab === 'components' && (report ? (
              <>
                <div className="qk7d-glide">
                  <table className="qk7d-table min-w-[640px]" aria-label="Từng thành phần">
                    <thead>
                      <tr>
                        <th scope="col">Thành phần</th>
                        <th scope="col">Trạng thái</th>
                        <th scope="col" className="!text-right">Phản hồi (ms)</th>
                        <th scope="col" className="!text-right">RAM (MB)</th>
                        <th scope="col" className="!text-right">CPU (%)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((s) => (
                        <tr key={s.name}>
                          <th scope="row" className="font-bold">{s.name}</th>
                          <td>
                            <span className="qk7d-pill" data-tone={s.up ? 'green' : 'red'}>
                              <span className={`qk7d-dot-state ${s.up ? '' : 'is-live'}`} aria-hidden="true" />
                              {s.up ? 'Đang chạy' : 'Không phản hồi'}
                            </span>
                          </td>
                          {metric(s.ms, ((s.ms ?? 0) * 100) / maxMs, 1)}
                          {metric(s.ram, ((s.ram ?? 0) * 100) / maxRam)}
                          {metric(s.cpu, s.cpu ?? 0, 1)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {gpus.map((g) => (
                  <div key={g.name} className="qk7d-card mt-1 flex items-center gap-4">
                    <span className="qk7d-icon" data-tone="sky" aria-hidden="true"><CircuitBoard /></span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold tabular-nums mb-2">
                        GPU {g.name}: {num(g.util_pct)}% · {gb(g.memory_used_mb)} / {gb(g.memory_total_mb)}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Bar pct={g.util_pct} tone="sky" />
                        <Bar pct={(100 * g.memory_used_mb) / Math.max(1, g.memory_total_mb)} tone="amber" />
                      </div>
                    </div>
                  </div>
                ))}
              </>
            ) : (
              <p className="qk7d-card qk7d-muted">Chưa có số liệu máy chủ.</p>
            ))}
            {activeTab === 'services' && watchdog && <ServiceTable status={watchdog} onReload={load} />}
            {activeTab === 'history' && watchdog && <ServiceHistory history={watchdog.history || []} />}
          </SegmentedGlidePanel>
        </div>
      )}
    </div>
  );
};
