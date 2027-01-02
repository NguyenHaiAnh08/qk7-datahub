/* So sánh 1-1: bên trái là trang PDF gốc, bên phải là tờ cùng kích thước chứa chữ đã lưu trong CSDL.
   Chỉ vẽ một trang mỗi lần để máy yếu không đầy RAM. */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { http, getAuthHeaders } from '../../services/http';
import { LINE_STEP, cellDraft, cellSave, fitCell } from './cellText';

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
  n?: number[]; // ô bảng: số ký tự (không kể dấu cách) của từng dòng trong bản quét
  k?: string; // lý do máy nghi ngờ
  x?: string[]; // từ không phải tiếng Việt
  o?: string; // bản máy đọc, trước khi sửa tay
  ok?: boolean; // người đã kiểm
  g?: number; // số đoạn đã lưu cùng văn bản
  img?: boolean; // máy không đọc được: hiện bằng ảnh cắt từ PDF
}

const suspect = (item: Item) => !item.img && Boolean(item.k || item.x?.length);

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

/** Gom các dòng thành đoạn (mỗi đoạn là danh sách vị trí dòng), theo các luật của bộ OCR2DOCX:
    - Tiêu đề căn giữa, dòng thụt sang phải (ngày tháng, chức danh ký) và ô bảng luôn đứng riêng.
    - Dòng đầu mục (1. a) - •) và dòng Điều/Chương/Mục/Phần luôn mở đoạn mới.
    - Nối vào đoạn trên khi nằm sát ngay dưới, không thụt đầu dòng, và dòng trên chạy gần hết bề ngang
      hoặc chưa kết thúc câu (không có dấu . : ; ! ?). */
const BULLET = /^(?:[•–-]\s?|(?:\d+|[a-zA-Zđ])[.)]\s)/;
const HEADING = /^(?:Điều|Chương|Mục|Phần|[IVX]+\.)\s/;
const SENTENCE_END = /[.:;!?]["”)]?$/;

const paragraphs = (layout: Layout): number[][] => {
  if (layout.items.every((i) => typeof i.g === 'number')) { // đoạn đã được lưu cùng văn bản
    const stored = new Map<number, number[]>();
    layout.items.forEach((i, index) => stored.set(i.g!, [...(stored.get(i.g!) || []), index]));
    return [...stored.values()];
  }
  const at = (values: number[], q: number) => values.sort((a, b) => a - b)[Math.floor(q * (values.length - 1))] || 0;
  const lines = layout.items.filter((i) => !i.cell);
  const wide = lines.filter((i) => i.b[2] - i.b[0] > layout.w * 0.4);
  const left = at((wide.length ? wide : lines).map((i) => i.b[0]), 0.1);
  const right = at(lines.map((i) => i.b[2]), 0.95);
  const span = Math.max(1, right - left);
  const unit = at(lines.map((i) => i.b[3] - i.b[1]), 0.5) || 12;
  const centre = layout.w / 2;
  const blockCentre = (left + right) / 2;

  /** Dòng đứng riêng: tiêu đề căn giữa hoặc dòng ngắn nằm hẳn bên phải */
  const alone = (item: Item) => {
    const width = item.b[2] - item.b[0];
    const mid = (item.b[0] + item.b[2]) / 2;
    const letters = item.t.replace(/[^\p{L}]/gu, '');
    const caps = letters.length >= 3 && letters === letters.toUpperCase();
    const centred = width < span * 0.89
      && (Math.abs(mid - centre) < Math.max(10, width * 0.035) || Math.abs(mid - blockCentre) < Math.max(9, width * 0.027))
      && (item.b[0] - left > unit * 1.1 || caps);
    const right_side = item.b[0] > Math.max(layout.w * 0.47, left + 70) && item.t.length <= 92 && item.b[2] < right - unit * 3; // chạy tới lề phải thì là dòng nối tiếp, không phải dòng ký
    return centred || right_side;
  };

  const groups: number[][] = [];
  layout.items.forEach((item, index) => {
    const last = groups[groups.length - 1];
    const prev = last && layout.items[last[last.length - 1]];
    const text = item.t.trim();
    const prevText = prev ? prev.t.trim() : '';
    const reachesRight = prev ? prev.b[2] >= left + span * 0.76 : false;
    const joins = prev && !item.cell && !prev.cell
      && item.b[1] - prev.b[3] < unit * 0.9 && item.b[1] > prev.b[1] + unit * 0.4
      && item.b[0] < left + unit * 1.2
      && item.b[2] > prev.b[0] // hai cột (nơi nhận, chữ ký) không nối vào nhau
      && !BULLET.test(text) && !HEADING.test(text)
      && !alone(item) && !alone(prev)
      && (reachesRight || (!SENTENCE_END.test(prevText) && !HEADING.test(prevText) && prev.b[2] > right - unit * 8));
    if (joins) last.push(index);
    else groups.push([index]);
  });
  return groups;
};

/** Đặt từng dòng đúng khung đã đọc được; chữ co giãn ngang cho khớp bề rộng dòng */
const LayoutSheet: React.FC<{ layout: Layout; width: number; selected: number[]; image: string; onSelect: (index: number) => void }> = ({ layout, width, selected, image, onSelect }) => {
  const heights = layout.items.filter((i) => !i.cell).map((i) => i.b[3] - i.b[1]).sort((a, b) => a - b);
  const body = Math.min(14, Math.max(7, heights[heights.length >> 1] || 11));
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = '100px "Times New Roman", serif';
  // ô vẽ trước, dòng chữ vẽ sau: dòng ngoài ô nằm chồng mép ô vẫn bấm được
  const order = layout.items.map((item, index) => ({ item, index })).sort((a, b) => Number(!a.item.cell) - Number(!b.item.cell));

  return (
    <svg className="qk7-times bg-white shadow-md block select-text" width={width} height={(width * layout.h) / layout.w} viewBox={`0 0 ${layout.w} ${layout.h}`}>
      {order.map(({ item, index }) => {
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
        if (item.img) {
          return (
            <g key={index} className="cursor-pointer" onClick={() => onSelect(index)}>
              <title>Máy không đọc được chỗ này, đang hiện ảnh gốc. Bấm để gõ chữ.</title>
              {/* cắt đúng vùng này từ ảnh trang PDF */}
              <svg x={x0} y={y0} width={Math.max(0, w)} height={Math.max(0, h)} viewBox={`${x0} ${y0} ${Math.max(0.1, w)} ${Math.max(0.1, h)}`} preserveAspectRatio="none">
                {image && <image href={image} x={0} y={0} width={layout.w} height={layout.h} preserveAspectRatio="none" />}
              </svg>
              <rect x={x0} y={y0} width={Math.max(0, w)} height={Math.max(0, h)} fill={selected.includes(index) ? '#93c5fd' : 'transparent'} fillOpacity={0.5} />
            </g>
          );
        }
        if (item.cell) {
          // từ lạ được tô đậm nên rộng hơn: đo đúng kiểu chữ sẽ vẽ
          const widthOf = (s: string) => s.split(/(\p{L}+)/u).reduce((sum, part) => {
            measure.font = `${item.x?.includes(part) ? 'bold ' : ''}100px "Times New Roman", serif`;
            return sum + measure.measureText(part).width / 100;
          }, 0);
          const { size, lines, overflow } = fitCell(item.t, w - 3, h - 1, body, Math.max(5.5, body * 0.5), widthOf, item.n);
          measure.font = '100px "Times New Roman", serif';
          return (
            <g key={index} className="cursor-pointer" onClick={() => onSelect(index)}>
              {mark}
              <rect x={x0} y={y0} width={w} height={h} fill="none" stroke="#737373" strokeWidth={0.5} />
              {/* khung con cắt phần chữ tràn khỏi ô */}
              <svg x={x0} y={y0} width={Math.max(0, w)} height={Math.max(0, h)}>
                <text fontSize={size} fontFamily="Times New Roman, serif" fill="#0f172a">
                  {lines.map((line, n) => (
                    <tspan key={n} x={1.5} y={size * (0.95 + n * LINE_STEP)}>{marked({ ...item, t: line })}</tspan>
                  ))}
                </text>
              </svg>
              {overflow && (
                <path d={`M ${x1 - 7} ${y0} L ${x1} ${y0} L ${x1} ${y0 + 7} Z`} fill="#dc2626">
                  <title>{`Chữ dài hơn ô, bấm để xem đủ: ${item.t}`}</title>
                </path>
              )}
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

interface Similar { page: number; index: number; before: string; after: string }

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tìm các dòng khác trong tài liệu chứa đúng cụm vừa sửa (kèm tối đa 2 từ hai bên) để sửa giống như vậy.
    Không khớp từ lẻ lẻ một mình: "to" ở chỗ khác có thể đúng. Dòng đã kiểm và dòng có dấu | bị bỏ qua. */
const similarLines = (changes: { before: string; after: string }[], pages: Map<number, OcrPage>): Similar[] => {
  const rules: { pattern: RegExp; to: string }[] = [];
  for (const { before, after } of changes) {
    const a = before.trim().split(/\s+/);
    const b = after.trim().split(/\s+/);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
    let j = 0;
    while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j += 1;
    const from = a.slice(i, a.length - j);
    const to = b.slice(i, b.length - j);
    const left = a.slice(Math.max(0, i - 2), i);
    const right = a.slice(a.length - j, a.length - j + 2);
    if (!from.length || !to.length || left.length + from.length + right.length < 3) continue;
    rules.push({
      pattern: new RegExp(`(^|\\s)${[...left, ...from, ...right].map(escapeRe).join('\\s+')}(?=\\s|$)`, 'g'),
      to: [...left, ...to, ...right].join(' '),
    });
  }
  const found: Similar[] = [];
  [...pages.values()].sort((x, y) => x.page_no - y.page_no).forEach((p) => {
    parseLayout(p.layout)?.items.forEach((it, index) => {
      if (it.ok || it.img) return;
      let text = it.t;
      for (const rule of rules) text = text.replace(rule.pattern, (_m, lead: string) => lead + rule.to);
      if (text !== it.t && !text.includes('|')) found.push({ page: p.page_no, index, before: it.t, after: text });
    });
  });
  return found;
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
  const [opened, setOpened] = useState(''); // chữ lúc mở khung sửa, để biết người dùng đã đổi gì
  const [moving, setMoving] = useState<number[] | null>(null); // các dòng đang chờ chuyển vào ô
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [similar, setSimilar] = useState<{ list: Similar[]; chosen: Set<string>; next?: { page: number; index: number } } | null>(null);
  const [applying, setApplying] = useState(false);
  const paneRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pageImage, setPageImage] = useState(''); // ảnh trang đang xem, để cắt các vùng máy không đọc được

  useEffect(() => {
    let cancelled = false;
    let task: pdfjsLib.PDFDocumentLoadingTask | null = null;
    (async () => {
      try {
        // Đường riêng cho so sánh: máy chủ kiểm tra quyền, cấp mật (Admin xem được mọi cấp) và ghi nhật ký
        const res = await fetch(`/api/ai/ocr-progress/${encodeURIComponent(fileId)}/file`, { headers: getAuthHeaders() });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Lỗi HTTP ${res.status}`);
        const blob = await res.blob();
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
      setPageImage('');
      await render.promise;
      if (!cancelled) setPageImage(canvas.toDataURL('image/jpeg', 0.85));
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
    setMoving(null);
    setPage(Math.min(Math.max(1, n), total || 1));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') { setSelected(null); setMoving(null); setPage((p) => Math.max(1, p - 1)); }
      if (e.key === 'ArrowRight') { setSelected(null); setMoving(null); setPage((p) => Math.min(total || 1, p + 1)); }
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
  // ô bảng: được xuống dòng trong khung sửa, nhưng cả ô vẫn là một dòng chữ
  const inCell = items.length === 1 && Boolean(items[0].cell);
  const cell = inCell && draft !== opened ? cellSave(draft) : null;
  const typed = inCell ? [cell ? cell.text : items[0].t] : draft.split('\n');
  const unchanged = inCell ? !cell : items.every((it, i) => (typed[i] ?? '').trim() === it.t) && typed.length === items.length;
  const movable = items.length > 0 && items.every((it) => !it.cell && !it.img) && Boolean(layout?.items.some((it) => it.cell));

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
    setMoving(null);
    const picked = paragraphs(sheet)[index].map((i) => sheet.items[i]);
    const text = picked.length === 1 && picked[0].cell ? cellDraft(picked[0].t, picked[0].n) : picked.map((it) => it.t).join('\n');
    setDraft(text);
    setOpened(text);
  };

  const move = async (to: number) => {
    if (!moving || !layout || saving) return;
    if (!layout.items[to].cell) { setSaveError('Hãy bấm vào một ô của bảng'); return; }
    setSaving(true);
    setSaveError('');
    try {
      const saved = await http<{ content: string; layout: string }>(`/api/ai/ocr-progress/${encodeURIComponent(fileId)}/pages/${page}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: moving.map((index) => ({ index, before: layout.items[index].t })), to, toBefore: layout.items[to].t }),
        skipErrorNotification: true,
      });
      setPages((old) => new Map(old).set(page, { ...old.get(page)!, ...saved }));
      setMoving(null);
      setSelected(null);
    } catch (err: any) {
      setSaveError(err?.message || 'Không chuyển được');
    } finally {
      setSaving(false);
    }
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
        body: JSON.stringify({ edits: chosen.map((index, i) => ({ index, before: items[i].t, text: typed[i], n: cell?.n })) }),
        skipErrorNotification: true,
      });
      const merged = new Map(pages).set(page, { ...pages.get(page)!, ...saved });
      setPages(merged);
      const next = items.some(suspect) ? nextAfter(selected) : undefined;
      const changes = items.map((it, i) => ({ before: it.t, after: typed[i].trim() })).filter((c) => c.before !== c.after);
      const list = changes.length ? similarLines(changes, merged) : [];
      if (list.length) {
        // có chỗ giống nhau: hỏi người dùng trước, chưa chuyển sang lỗi tiếp theo
        setSimilar({ list, chosen: new Set(list.map((s) => `${s.page}#${s.index}`)), next });
        setSelected(null);
      } else if (next) select(next.page, next.index);
      else setSelected(null);
    } catch (err: any) {
      setSaveError(err?.message || 'Không lưu được');
    } finally {
      setSaving(false);
    }
  };
  const finishSimilar = () => {
    const next = similar?.next;
    setSimilar(null);
    setSaveError('');
    if (next) select(next.page, next.index);
    else setSelected(null);
  };

  const applySimilar = async () => {
    if (!similar || applying) return;
    setApplying(true);
    setSaveError('');
    const byPage = new Map<number, Similar[]>();
    similar.list.filter((s) => similar.chosen.has(`${s.page}#${s.index}`)).forEach((s) => byPage.set(s.page, [...(byPage.get(s.page) || []), s]));
    const failed: string[] = [];
    for (const [pageNo, list] of byPage) {
      try {
        const saved = await http<{ content: string; layout: string }>(`/api/ai/ocr-progress/${encodeURIComponent(fileId)}/pages/${pageNo}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ edits: list.map((s) => ({ index: s.index, before: s.before, text: s.after })) }),
          skipErrorNotification: true,
        });
        setPages((old) => new Map(old).set(pageNo, { ...old.get(pageNo)!, ...saved }));
        setSimilar((cur) => cur && { ...cur, list: cur.list.filter((s) => s.page !== pageNo || !list.includes(s)) });
      } catch (err: any) {
        failed.push(`trang ${pageNo}: ${err?.message || 'lỗi'}`);
      }
    }
    setApplying(false);
    if (failed.length) setSaveError(`Chưa sửa được ${failed.join('; ')}`);
    else finishSimilar();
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
            {size && layout && <LayoutSheet layout={layout} width={size.width} selected={chosen} image={pageImage} onSelect={(i) => (moving ? move(i) : select(page, groups.findIndex((g) => g.includes(i))))} />}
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

      {similar && (
        <div className="px-4 py-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
          <div className="text-sm font-bold mb-1">
            Tìm thấy {similar.list.length} dòng khác có đúng cụm vừa sửa, ở {new Set(similar.list.map((s) => s.page)).size} trang. Bỏ tick chỗ không muốn sửa.
          </div>
          <div className="max-h-52 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-lg divide-y divide-slate-200 dark:divide-slate-700 qk7-times text-base">
            {similar.list.map((s) => {
              const key = `${s.page}#${s.index}`;
              return (
                <label key={key} className="flex items-start gap-2 px-2 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1.5"
                    checked={similar.chosen.has(key)}
                    onChange={() => setSimilar((cur) => {
                      if (!cur) return cur;
                      const chosen = new Set(cur.chosen);
                      if (chosen.has(key)) chosen.delete(key); else chosen.add(key);
                      return { ...cur, chosen };
                    })}
                  />
                  <span className="font-mono text-[11px] text-slate-500 mt-1.5 whitespace-nowrap">Tr.{s.page}</span>
                  <span className="min-w-0">
                    <span className="line-through text-red-600 dark:text-red-400 break-words">{s.before}</span>
                    <br />
                    <span className="text-emerald-700 dark:text-emerald-400 break-words">{s.after}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="flex items-center gap-2 mt-2">
            <button type="button" onClick={applySimilar} disabled={applying || !similar.chosen.size} className="min-h-[40px] px-4 rounded-lg bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-50">
              {applying ? 'Đang sửa…' : `Sửa ${similar.chosen.size} chỗ đã chọn`}
            </button>
            <button type="button" onClick={finishSimilar} disabled={applying} className="min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-sm cursor-pointer">Bỏ qua</button>
          </div>
          {saveError && <div className="text-xs mt-1 text-red-600 dark:text-red-400">{saveError}</div>}
        </div>
      )}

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
          {(moving || inCell) && (
            <div className="text-xs mb-1 font-semibold text-blue-700 dark:text-blue-300">
              {moving ? 'Bấm vào ô của bảng để chuyển chữ vào đó (Esc: bỏ)' : 'Shift + Enter: xuống dòng trong ô • Enter: lưu'}
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              autoFocus
              key={`${page}-${selected}`}
              value={draft}
              rows={inCell ? Math.min(8, Math.max(3, draft.split('\n').length)) : Math.min(8, items.length)}
              wrap="off"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !(inCell && e.shiftKey)) { e.preventDefault(); save(); }
                if (e.key === 'Escape') { if (moving) setMoving(null); else setSelected(null); }
              }}
              className="flex-1 min-w-0 resize-y px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-lg leading-7 qk7-times"
              aria-label="Chữ của đoạn đang sửa"
            />
            <button type="button" onClick={save} disabled={saving} className="min-h-[40px] px-4 rounded-lg bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-50">
              {saving ? 'Đang lưu…' : unchanged ? 'Đúng rồi' : 'Lưu'}
            </button>
            {movable && (
              <button
                type="button"
                onClick={() => { setMoving(moving ? null : chosen); setSaveError(''); }}
                disabled={saving}
                className="min-h-[40px] px-3 rounded-lg border border-blue-600 text-blue-700 dark:text-blue-300 text-sm font-bold whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {moving ? 'Bỏ chuyển' : 'Chuyển vào ô'}
              </button>
            )}
            <button type="button" onClick={() => { setSelected(null); setMoving(null); }} className="min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-sm cursor-pointer">Hủy</button>
          </div>
          {saveError && <div className="text-xs mt-1 text-red-600 dark:text-red-400">{saveError}</div>}
        </div>
      )}
    </div>
  );
};
