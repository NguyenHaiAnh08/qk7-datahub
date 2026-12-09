/* So sánh 1-1: bên trái là trang PDF gốc, bên phải là tờ cùng kích thước chứa chữ đã lưu trong CSDL.
   Chỉ vẽ một trang mỗi lần để máy yếu không đầy RAM. */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { http } from '../../services/http';
import { fileService } from '../../services/fileService';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

interface OcrPage {
  page_no: number;
  content: string | null;
  source: string | null;
  confidence: number | null;
  layout?: string | null;
}

interface Item {
  b: [number, number, number, number];
  t: string;
  cell?: boolean;
  k?: string; // lý do máy nghi ngờ
  x?: string[]; // từ không phải tiếng Việt
  o?: string; // bản máy đọc, trước khi sửa tay
  ok?: boolean; // người đã kiểm
}

const suspect = (item: Item) => Boolean(item.k || item.x?.length);

/** Tô đỏ các từ không phải tiếng Việt trong dòng */
const marked = (item: Item): React.ReactNode =>
  item.x?.length
    ? item.t.split(/(\p{L}+)/u).map((part, i) => (item.x!.includes(part) ? <tspan key={i} fill="#dc2626" fontWeight="bold">{part}</tspan> : part))
    : item.t;

interface Layout {
  w: number;
  h: number;
  turn?: number;
  items: Item[];
}

const parseLayout = (raw?: string | null): Layout | null => {
  try {
    const data = raw ? (JSON.parse(raw) as Layout) : null;
    return data && data.w > 0 && data.h > 0 && Array.isArray(data.items) && data.items.length ? data : null;
  } catch {
    return null;
  }
};

/** Gom các dòng thành đoạn (mỗi đoạn là danh sách vị trí dòng). Dòng được nối vào đoạn trên khi nằm sát ngay dưới,
    không thụt đầu dòng và dòng trên chạy tới lề phải. Mỗi ô bảng là một đoạn riêng. */
const paragraphs = (layout: Layout): number[][] => {
  const at = (values: number[], q: number) => values.sort((a, b) => a - b)[Math.floor(q * (values.length - 1))] || 0;
  const lines = layout.items.filter((i) => !i.cell);
  const wide = lines.filter((i) => i.b[2] - i.b[0] > layout.w * 0.4);
  const left = at((wide.length ? wide : lines).map((i) => i.b[0]), 0.1);
  const right = at(lines.map((i) => i.b[2]), 0.95);
  const unit = at(lines.map((i) => i.b[3] - i.b[1]), 0.5) || 12;
  const groups: number[][] = [];
  layout.items.forEach((item, index) => {
    const last = groups[groups.length - 1];
    const prev = last && layout.items[last[last.length - 1]];
    const joins = prev && !item.cell && !prev.cell
      && item.b[1] - prev.b[3] < unit * 0.9 && item.b[1] > prev.b[1] + unit * 0.4
      && item.b[0] < left + unit * 1.5 && prev.b[2] > right - unit * 3
      && item.b[2] > prev.b[0]; // hai cột (nơi nhận, chữ ký) không nối vào nhau
    if (joins) last.push(index);
    else groups.push([index]);
  });
  return groups;
};

/** Đặt từng dòng đúng khung đã đọc được; chữ co giãn ngang cho khớp bề rộng dòng */
const LayoutSheet: React.FC<{ layout: Layout; width: number; selected: number[]; onSelect: (index: number) => void }> = ({ layout, width, selected, onSelect }) => {
  const heights = layout.items.filter((i) => !i.cell).map((i) => i.b[3] - i.b[1]).sort((a, b) => a - b);
  const body = Math.min(14, Math.max(7, heights[heights.length >> 1] || 11));
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = '100px "Times New Roman", serif';

  return (
    <svg className="qk7-times bg-white shadow-md block select-text" width={width} height={(width * layout.h) / layout.w} viewBox={`0 0 ${layout.w} ${layout.h}`}>
      {layout.items.map((item, index) => {
        const [x0, y0, x1, y1] = item.b;
        const unit = measure.measureText(item.t).width / 100;
        const w = x1 - x0;
        const h = y1 - y0;
        const fill = selected.includes(index) ? '#93c5fd' : suspect(item) ? '#fde68a' : item.ok ? '#bbf7d0' : 'transparent';
        const mark = (
          <>
            {suspect(item) && <title>{item.k || `Từ lạ: ${item.x!.join(', ')}`}</title>}
            <rect x={x0} y={y0} width={Math.max(0, w)} height={Math.max(0, h)} fill={fill} />
          </>
        );
        if (item.cell) {
          const size = Math.max(3, Math.min(body, h * 0.8, unit ? (w - 3) / unit : body));
          return (
            <g key={index} className="cursor-pointer" onClick={() => onSelect(index)}>
              {mark}
              <rect x={x0} y={y0} width={w} height={h} fill="none" stroke="#737373" strokeWidth={0.5} />
              <text x={x0 + 1.5} y={y0 + size} fontSize={size} fontFamily="Times New Roman, serif" fill="#0f172a">{marked(item)}</text>
            </g>
          );
        }
        if (!unit || w <= 0) return null;
        const size = Math.min(1.25 * h, Math.max(0.7 * h, w / unit));
        return (
          <g key={index} className="cursor-pointer" onClick={() => onSelect(index)}>
            {mark}
            <text x={x0} y={y1 - 0.22 * h} fontSize={size} textLength={w} lengthAdjust="spacingAndGlyphs" fontFamily="Times New Roman, serif" fill="#0f172a">
              {marked(item)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

/** Chữ giữ nguyên; chỉ chọn cỡ chữ lớn nhất sao cho cả trang nằm vừa tờ giấy */
const TextSheet: React.FC<{ text: string; width: number; height: number }> = ({ text, width, height }) => {
  const ref = useRef<HTMLPreElement>(null);
  const pad = Math.round(width * 0.07);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lo = 4;
    let hi = Math.max(5, width * 0.022);
    for (let i = 0; i < 9; i += 1) {
      const mid = (lo + hi) / 2;
      el.style.fontSize = `${mid}px`;
      if (el.scrollHeight <= height - pad * 2) lo = mid;
      else hi = mid;
    }
    el.style.fontSize = `${lo}px`;
  }, [text, width, height, pad]);

  return (
    <div className="bg-white shadow-md shrink-0 overflow-auto" style={{ width, height, padding: pad }}>
      <pre ref={ref} className="m-0 whitespace-pre-wrap break-words text-slate-900 qk7-times" style={{ lineHeight: 1.35 }}>
        {text}
      </pre>
    </div>
  );
};

export const OcrCompareModal: React.FC<{ fileId: string; title: string; onClose: () => void }> = ({ fileId, title, onClose }) => {
  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<Map<number, OcrPage>>(new Map());
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [paneWidth, setPaneWidth] = useState(0);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const paneRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let task: pdfjsLib.PDFDocumentLoadingTask | null = null;
    (async () => {
      try {
        // Lấy tệp qua đường xem tài liệu để máy chủ kiểm tra quyền, cấp mật và ghi nhật ký
        const { blob } = await fileService.fetchFileBlobWithMeta(fileId);
        const saved = await http<{ pages: OcrPage[] }>(`/api/ai/ocr-progress/${encodeURIComponent(fileId)}/pages`, { skipErrorNotification: true });
        if (cancelled) return;
        task = pdfjsLib.getDocument({ data: await blob.arrayBuffer() });
        const pdf = await task.promise;
        if (cancelled) return;
        setPages(new Map(saved.pages.map((p) => [p.page_no, p])));
        setDoc(pdf);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Không mở được tài liệu');
      }
    })();
    return () => {
      cancelled = true;
      task?.destroy();
    };
  }, [fileId]);

  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setPaneWidth(Math.floor(el.clientWidth)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // chỉ vẽ lại PDF khi góc xoay đổi, không phải mỗi lần lưu chữ
  const turn = parseLayout(pages.get(page)?.layout)?.turn || 0;

  useEffect(() => {
    if (!doc || paneWidth < 100) return;
    let cancelled = false;
    let render: pdfjsLib.RenderTask | null = null;
    (async () => {
      const pdfPage = await doc.getPage(page);
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const width = paneWidth - 24;
      const rotation = (pdfPage.rotate + turn) % 360;
      const base = pdfPage.getViewport({ scale: 1, rotation });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = pdfPage.getViewport({ scale: (width / base.width) * ratio, rotation });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      setSize({ width, height: Math.round(viewport.height / ratio) });
      render = pdfPage.render({ canvasContext: canvas.getContext('2d')!, viewport });
      await render.promise;
    })().catch((err) => {
      if (!cancelled && err?.name !== 'RenderingCancelledException') setError('Không vẽ được trang này');
    });
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [doc, page, paneWidth, turn]);

  const total = doc?.numPages || 0;
  const go = (n: number) => {
    setSelected(null);
    setPage(Math.min(Math.max(1, n), total || 1));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') { setSelected(null); setPage((p) => Math.max(1, p - 1)); }
      if (e.key === 'ArrowRight') { setSelected(null); setPage((p) => Math.min(total || 1, p + 1)); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, total]);

  const current = pages.get(page);
  const layout = parseLayout(current?.layout);
  const groups = layout ? paragraphs(layout) : [];
  const chosen = (selected != null && groups[selected]) || [];
  const items = chosen.map((i) => layout!.items[i]);
  const box = items.length
    ? [Math.min(...items.map((i) => i.b[0])), Math.min(...items.map((i) => i.b[1])), Math.max(...items.map((i) => i.b[2])), Math.max(...items.map((i) => i.b[3]))]
    : null;
  const typed = draft.split('\n');
  const unchanged = items.every((it, i) => (typed[i] ?? '').trim() === it.t) && typed.length === items.length;

  // Mọi đoạn còn nghi ngờ của cả tài liệu, theo thứ tự trang
  const pending = [...pages.values()]
    .sort((a, b) => a.page_no - b.page_no)
    .flatMap((p) => {
      const sheet = parseLayout(p.layout);
      return sheet ? paragraphs(sheet).flatMap((g, index) => (g.some((i) => suspect(sheet.items[i])) ? [{ page: p.page_no, index }] : [])) : [];
    });

  const select = (pageNo: number, index: number) => {
    const sheet = parseLayout(pages.get(pageNo)?.layout);
    if (!sheet) return;
    setPage(pageNo);
    setSelected(index);
    setSaveError('');
    setDraft(paragraphs(sheet)[index].map((i) => sheet.items[i].t).join('\n'));
  };

  const nextAfter = (index: number) => pending.find((s) => s.page > page || (s.page === page && s.index > index)) || pending.find((s) => s.page !== page || s.index !== index);

  const save = async () => {
    if (selected == null || !items.length || saving) return;
    if (typed.length !== items.length) {
      setSaveError(`Giữ đúng ${items.length} dòng như bản scan (đang có ${typed.length} dòng)`);
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      const saved = await http<{ content: string; layout: string }>(`/api/ai/ocr-progress/${encodeURIComponent(fileId)}/pages/${page}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edits: chosen.map((index, i) => ({ index, before: items[i].t, text: typed[i] })) }),
        skipErrorNotification: true,
      });
      setPages((old) => new Map(old).set(page, { ...old.get(page)!, ...saved }));
      const next = items.some(suspect) ? nextAfter(selected) : undefined;
      if (next) select(next.page, next.index);
      else setSelected(null);
    } catch (err: any) {
      setSaveError(err?.message || 'Không lưu được');
    } finally {
      setSaving(false);
    }
  };
  const btn = 'p-2 min-w-[40px] min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center cursor-pointer disabled:opacity-30';

  return (
    <div className="fixed inset-0 z-[1000] flex flex-col bg-slate-200 dark:bg-slate-950 text-slate-800 dark:text-slate-100" role="dialog" aria-modal="true">
      <div className="flex items-center gap-3 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0 flex-1 text-sm font-bold truncate" title={title}>{title}</div>
        <button
          type="button"
          className="min-h-[40px] px-3 rounded-lg bg-amber-500 text-slate-900 text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-30"
          disabled={!pending.length}
          onClick={() => {
            const next = nextAfter(selected ?? -1);
            if (next) select(next.page, next.index);
          }}
        >
          Lỗi tiếp theo ({pending.length})
        </button>
        <button type="button" className={btn} onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Trang trước"><ChevronLeft className="w-4 h-4" /></button>
        <span className="font-mono tabular-nums text-xs whitespace-nowrap">
          Trang <input type="number" min={1} max={total || 1} value={page} onChange={(e) => go(Number(e.target.value) || 1)} className="w-16 px-1 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-center" /> / {total || '…'}
        </span>
        <button type="button" className={btn} onClick={() => go(page + 1)} disabled={page >= total} aria-label="Trang sau"><ChevronRight className="w-4 h-4" /></button>
        <button type="button" className={btn} onClick={onClose} aria-label="Đóng"><X className="w-4 h-4" /></button>
      </div>

      {error && <div className="p-4 text-sm text-red-600 dark:text-red-400">{error}</div>}

      <div className="flex-1 overflow-y-auto" style={{ scrollbarGutter: 'stable' }}>
        <div className="grid grid-cols-2 divide-x divide-slate-300 dark:divide-slate-800">
          <div ref={paneRef} className="min-w-0 p-3">
            <div className="text-[11px] font-semibold mb-2 text-slate-500 dark:text-slate-400">Tệp PDF gốc</div>
            {!doc && !error && <Loader2 className="w-6 h-6 animate-spin mx-auto my-10" />}
            <div className="relative w-fit">
              <canvas ref={canvasRef} className="bg-white shadow-md block" style={size ? { width: size.width, height: size.height } : { display: 'none' }} />
              {size && layout && box && (
                <div
                  ref={(el) => el?.scrollIntoView({ block: 'nearest' })}
                  className="absolute border-2 border-blue-600 bg-blue-400/20 pointer-events-none"
                  style={{
                    left: (box[0] * size.width) / layout.w - 3,
                    top: (box[1] * size.width) / layout.w - 3,
                    width: ((box[2] - box[0]) * size.width) / layout.w + 6,
                    height: ((box[3] - box[1]) * size.width) / layout.w + 6,
                  }}
                />
              )}
            </div>
          </div>
          <div className="min-w-0 p-3">
            <div className="text-[11px] font-semibold mb-2 text-slate-500 dark:text-slate-400">
              Chữ đã lưu
              {current && ` • ${current.source === 'text' ? 'lấy từ lớp chữ của PDF' : 'đọc bằng OCR'}`}
              {current && current.source !== 'text' && current.confidence != null && ` • độ tin cậy ${Math.round(current.confidence * 100)}%`}
            </div>
            {current && !layout && (
              <div className="text-[11px] mb-2 text-amber-700 dark:text-amber-400">Trang này chưa có tọa độ nên chữ xếp liền từ trên xuống.</div>
            )}
            {size && layout && <LayoutSheet layout={layout} width={size.width} selected={chosen} onSelect={(i) => select(page, groups.findIndex((g) => g.includes(i)))} />}
            {doc && size && !layout && (
              <TextSheet
                text={current ? current.content || '(Trang này không có chữ)' : '(Trang này chưa được đọc)'}
                width={size.width}
                height={size.height}
              />
            )}
          </div>
        </div>
      </div>

      {items.length > 0 && (
        <div className="px-4 py-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
          <div className="text-[11px] mb-1 max-h-16 overflow-y-auto text-slate-500 dark:text-slate-400">
            {items.every((it) => !suspect(it) && !it.o) && <div>{items.every((it) => it.ok) ? 'Đã kiểm' : 'Đoạn này máy không đánh dấu'}</div>}
            {items.map((it, i) => (suspect(it) || it.o) && (
              <div key={chosen[i]}>
                Dòng {i + 1}: {it.k || (it.x?.length ? `Từ lạ: ${it.x.join(', ')}` : 'đã sửa')}
                {it.o && ` • Máy đọc: ${it.o}`}
              </div>
            ))}
          </div>
          <div className="flex items-end gap-2">
            <textarea
              autoFocus
              key={`${page}-${selected}`}
              value={draft}
              rows={Math.min(8, items.length)}
              wrap="off"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); save(); }
                if (e.key === 'Escape') setSelected(null);
              }}
              className="flex-1 min-w-0 resize-y px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-lg leading-7 qk7-times"
              aria-label="Chữ của đoạn đang sửa"
            />
            <button type="button" onClick={save} disabled={saving} className="min-h-[40px] px-4 rounded-lg bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-50">
              {saving ? 'Đang lưu…' : unchanged ? 'Đúng rồi' : 'Lưu'}
            </button>
            <button type="button" onClick={() => setSelected(null)} className="min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-sm cursor-pointer">Hủy</button>
          </div>
          {saveError && <div className="text-xs mt-1 text-red-600 dark:text-red-400">{saveError}</div>}
        </div>
      )}
    </div>
  );
};
