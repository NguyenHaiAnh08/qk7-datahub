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

interface Layout {
  w: number;
  h: number;
  turn?: number;
  items: { b: [number, number, number, number]; t: string; cell?: boolean }[];
}

const parseLayout = (raw?: string | null): Layout | null => {
  try {
    const data = raw ? (JSON.parse(raw) as Layout) : null;
    return data && data.w > 0 && data.h > 0 && Array.isArray(data.items) && data.items.length ? data : null;
  } catch {
    return null;
  }
};

/** Đặt từng dòng đúng khung đã đọc được; chữ co giãn ngang cho khớp bề rộng dòng */
const LayoutSheet: React.FC<{ layout: Layout; width: number }> = ({ layout, width }) => {
  const heights = layout.items.filter((i) => !i.cell).map((i) => i.b[3] - i.b[1]).sort((a, b) => a - b);
  const body = Math.min(14, Math.max(7, heights[heights.length >> 1] || 11));
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = '100px "Times New Roman", serif';

  return (
    <svg className="bg-white shadow-md block select-text" width={width} height={(width * layout.h) / layout.w} viewBox={`0 0 ${layout.w} ${layout.h}`}>
      {layout.items.map((item, index) => {
        const [x0, y0, x1, y1] = item.b;
        const unit = measure.measureText(item.t).width / 100;
        const w = x1 - x0;
        const h = y1 - y0;
        if (item.cell) {
          const size = Math.max(3, Math.min(body, h * 0.8, unit ? (w - 3) / unit : body));
          return (
            <g key={index}>
              <rect x={x0} y={y0} width={w} height={h} fill="none" stroke="#737373" strokeWidth={0.5} />
              <text x={x0 + 1.5} y={y0 + size} fontSize={size} fontFamily="Times New Roman, serif" fill="#0f172a">{item.t}</text>
            </g>
          );
        }
        if (!unit || w <= 0) return null;
        const size = Math.min(1.25 * h, Math.max(0.7 * h, w / unit));
        return (
          <text key={index} x={x0} y={y1 - 0.22 * h} fontSize={size} textLength={w} lengthAdjust="spacingAndGlyphs" fontFamily="Times New Roman, serif" fill="#0f172a">
            {item.t}
          </text>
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
      <pre ref={ref} className="m-0 whitespace-pre-wrap break-words text-slate-900 font-serif" style={{ lineHeight: 1.35 }}>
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

  useEffect(() => {
    if (!doc || paneWidth < 100) return;
    let cancelled = false;
    let render: pdfjsLib.RenderTask | null = null;
    (async () => {
      const pdfPage = await doc.getPage(page);
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const width = paneWidth - 24;
      const rotation = (pdfPage.rotate + (parseLayout(pages.get(page)?.layout)?.turn || 0)) % 360;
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
  }, [doc, page, paneWidth, pages]);

  const total = doc?.numPages || 0;
  const go = (n: number) => setPage(Math.min(Math.max(1, n), total || 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setPage((p) => Math.max(1, p - 1));
      if (e.key === 'ArrowRight') setPage((p) => Math.min(total || 1, p + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, total]);

  const current = pages.get(page);
  const layout = parseLayout(current?.layout);
  const btn = 'p-2 min-w-[40px] min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center cursor-pointer disabled:opacity-30';

  return (
    <div className="fixed inset-0 z-[1000] flex flex-col bg-slate-200 dark:bg-slate-950 text-slate-800 dark:text-slate-100" role="dialog" aria-modal="true">
      <div className="flex items-center gap-3 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0 flex-1 text-sm font-bold truncate" title={title}>{title}</div>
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
            <canvas ref={canvasRef} className="bg-white shadow-md" style={size ? { width: size.width, height: size.height } : { display: 'none' }} />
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
            {size && layout && <LayoutSheet layout={layout} width={size.width} />}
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
    </div>
  );
};
