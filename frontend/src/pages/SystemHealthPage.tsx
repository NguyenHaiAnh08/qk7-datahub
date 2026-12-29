import React, { useCallback, useEffect, useState } from 'react';
import { HeartPulse, RefreshCw } from 'lucide-react';
import { perfService, SystemReport } from '../services/perfService';
import { http, HttpError } from '../services/http';
import { ServicePanel } from '../components/common/ServiceStatus';

/**
 * Sức khoẻ hệ thống: màn tổng hợp đọc lại số liệu của bảng đo hiệu năng, bộ giám sát và tiến độ OCR.
 * Máy chủ kiểm quyền ở từng API (số liệu máy chủ chỉ ROL-01 xem được).
 */
const REFRESH_MS = 15000;

type Level = 'ok' | 'warn' | 'bad' | 'none';
interface Watchdog { installed: boolean; alive: boolean; services: { label: string; state: string }[] }
interface OcrSummary { running: number; queued: number; failed: number }

const TEXT: Record<Level, string> = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  warn: 'text-amber-700 dark:text-amber-400',
  bad: 'text-red-700 dark:text-red-400',
  none: 'text-slate-900 dark:text-white',
};
const CARD = 'bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200 dark:border-slate-800 p-4';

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
  const [watchdog, setWatchdog] = useState<Watchdog | null>(null);
  const [ocr, setOcr] = useState<OcrSummary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const quiet = { silent: true, skipErrorNotification: true } as const;
    const [r, w, o] = await Promise.allSettled([
      perfService.system(),
      http<Watchdog>('/api/system/services', quiet),
      http<{ summary: OcrSummary | null }>('/api/ai/ocr-progress', quiet),
    ]);
    if (r.status === 'fulfilled') { setReport(r.value); setError(''); }
    else setError(r.reason instanceof HttpError && r.reason.status === 403
      ? 'Chỉ Quản trị viên tối cao được xem số liệu máy chủ.'
      : 'Không lấy được số liệu máy chủ.');
    setWatchdog(w.status === 'fulfilled' ? w.value : null);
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

  const tiles: { label: string; value: string; note: string; level: Level }[] = report ? [
    { label: 'CPU máy chủ', value: cpu === null ? '—' : `${num(cpu)}%`, note: `${report.host.cpu_count} luồng`, level: levelOf(cpu, 85, 95) },
    { label: 'RAM', value: `${num(ramPct as number)}%`, note: `${gb(report.current.mem_used_mb)} / ${gb(report.host.mem_total_mb)}`, level: levelOf(ramPct, 85, 93) },
    { label: 'Ổ đĩa', value: diskPct === null ? '—' : `${num(diskPct)}%`, note: disk ? `còn ${num(disk.free_gb, 1)} GB` : '', level: levelOf(diskPct, 85, 93) },
    { label: 'Câu chat đang xử lý', value: num(report.chat_active ?? 0), note: `${num(report.current.active_requests)} yêu cầu web đang chạy`, level: 'none' },
    { label: 'Tài liệu chờ đọc chữ', value: ocr ? num(ocr.queued) : '—', note: ocr ? `${num(ocr.running)} đang đọc` : 'chưa lấy được', level: 'none' },
  ] : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2.5">
          <HeartPulse className="w-6 h-6 text-emerald-700 dark:text-emerald-400" aria-hidden />
          Sức khoẻ hệ thống
        </h1>
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          {report && <span className="font-mono tabular-nums">Cập nhật {new Date(report.at).toLocaleTimeString('vi-VN')}</span>}
          <button type="button" onClick={load} disabled={loading}
            className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60">
            <RefreshCw className={`w-4 h-4 ${loading ? 'motion-safe:animate-spin' : ''}`} aria-hidden />
            Làm mới
          </button>
        </div>
      </div>

      {error && <div role="alert" className={`${CARD} text-sm ${TEXT.bad}`}>{error}</div>}
      {!report && !error && <div className={`${CARD} text-sm text-slate-500`}>Đang đo…</div>}

      {report && (
        <>
          <div className={CARD} role="status">
            <div className={`text-base font-extrabold ${TEXT[overall]}`}>
              {overall === 'ok' ? 'Hệ thống bình thường' : overall === 'warn' ? 'Cần chú ý' : 'Có sự cố'}
            </div>
            {problems.length > 0 && (
              <ul className="mt-1 text-xs list-disc pl-4">
                {problems.map((p) => <li key={p.text} className={TEXT[p.level]}>{p.text}</li>)}
              </ul>
            )}
          </div>

          <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
            {tiles.map((t) => (
              <div key={t.label} className={CARD}>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">{t.label}</div>
                <div className={`mt-1 text-2xl font-extrabold font-mono tabular-nums ${TEXT[t.level]}`}>{t.value}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{t.note}</div>
              </div>
            ))}
          </div>

          <div className={`${CARD} overflow-x-auto`}>
            <table className="w-full text-xs text-slate-700 dark:text-slate-300">
              <caption className="text-left font-bold text-sm text-slate-900 dark:text-white mb-2">Từng thành phần</caption>
              <thead>
                <tr className="text-left text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <th scope="col" className="py-2 pr-3">Thành phần</th>
                  <th scope="col" className="py-2 pr-3">Trạng thái</th>
                  <th scope="col" className="py-2 pr-3 text-right">Phản hồi (ms)</th>
                  <th scope="col" className="py-2 pr-3 text-right">RAM (MB)</th>
                  <th scope="col" className="py-2 text-right">CPU (%)</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {rows.map((s) => (
                  <tr key={s.name} className="border-b border-slate-100 dark:border-slate-800/60">
                    <th scope="row" className="py-2 pr-3 text-left font-sans font-semibold">{s.name}</th>
                    <td className={`py-2 pr-3 font-sans font-semibold ${TEXT[s.up ? 'ok' : 'bad']}`}>{s.up ? 'Đang chạy' : 'Không phản hồi'}</td>
                    <td className="py-2 pr-3 text-right">{s.ms === null ? '—' : num(s.ms, 1)}</td>
                    <td className="py-2 pr-3 text-right">{s.ram === null ? '—' : num(s.ram)}</td>
                    <td className="py-2 text-right">{s.cpu === null ? '—' : num(s.cpu, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {gpus.map((g) => (
              <p key={g.name} className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                GPU {g.name}: {num(g.util_pct)}% · {gb(g.memory_used_mb)} / {gb(g.memory_total_mb)}
              </p>
            ))}
          </div>
        </>
      )}

      <ServicePanel />
    </div>
  );
};
