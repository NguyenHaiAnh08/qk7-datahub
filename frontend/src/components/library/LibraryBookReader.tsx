import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertCircle,
  ArrowLeft,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FileText,
  LayoutGrid,
  ListTree,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  ScrollText,
  Search,
  Sun,
  Sunset,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { LibraryFlipbookStage, type LibraryFlipbookHandle } from './LibraryFlipbookStage';
import { PdfPagesViewer } from '../document-desk/PdfPagesViewer';
import { CompactDownloadButton } from '../common/CompactDownloadButton';
import { HeartBurstButton } from '../common/HeartBurstButton';
import { SecurityScreenShield } from '../common/SecurityScreenShield';
import { toast } from '../common/Toast';
import { fileService } from '../../services/fileService';
import { documentsApi } from '../../services/documentsApi';
import { libraryService } from '../../services/libraryService';
import { useAuth } from '../../hooks/useAuth';
import { useDeviceMode } from '../../hooks/useDeviceMode';
import { useAntiScreenshot } from '../../hooks/useAntiScreenshot';
import { useLibraryReading } from '../../hooks/useLibraryReading';
import { formatUserDisplayName, formatWatermarkDateTime } from '../../hooks/useFloatingWatermark';
import { stampWatermarkOnPdf } from '../../utils/pdfWatermark';
import { toPreviewDocument } from '../../utils/libraryPreview';
import type { LibraryBookmark, LibraryItem } from '../../types/library';
import './LibraryBookReader.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

type ReaderTheme = 'day' | 'sepia' | 'night';
type ViewMode = 'double' | 'single' | 'scroll';
type ActiveDrawer = null | 'toc' | 'thumbs' | 'search' | 'bookmarks';

interface TocEntry {
  id: string;
  title: string;
  page: number | null;
  level: number;
}

interface SearchHit {
  page: number;
  snippetBefore: string;
  matchText: string;
  snippetAfter: string;
  matchIndex: number;
}

export interface LibraryBookReaderProps {
  open: boolean;
  item: LibraryItem | null;
  /** Trang mở đầu (nếu bỏ trống sẽ tự khôi phục từ useLibraryReading) */
  initialPage?: number;
  onClose: () => void;
  onDownload?: (item: LibraryItem, signal?: AbortSignal) => Promise<(() => void) | void>;
}

const THEME_STORAGE_KEY = 'qk7_lib_reader_theme';
const ZOOM_STEPS = [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.25];

const normalizeVietnamese = (input: string) =>
  input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

/** Chuyển đổi danh sách outline lồng nhau của PDF.js thành danh sách phẳng có mức thụt lề + số trang 1-based */
async function extractPdfToc(pdfDoc: any): Promise<TocEntry[]> {
  try {
    const rawOutline = await pdfDoc.getOutline();
    if (!Array.isArray(rawOutline) || rawOutline.length === 0) return [];

    const result: TocEntry[] = [];
    let counter = 0;

    const resolvePage = async (dest: any): Promise<number | null> => {
      if (!dest) return null;
      try {
        const explicit = typeof dest === 'string' ? await pdfDoc.getDestination(dest) : dest;
        if (!Array.isArray(explicit) || !explicit[0]) return null;
        if (typeof explicit[0] === 'number') return explicit[0] + 1;
        const idx = await pdfDoc.getPageIndex(explicit[0]);
        return typeof idx === 'number' ? idx + 1 : null;
      } catch {
        return null;
      }
    };

    const walk = async (nodes: any[], level: number) => {
      for (const node of nodes) {
        if (!node) continue;
        const title = String(node.title || '').trim();
        if (title) {
          const page = await resolvePage(node.dest);
          result.push({
            id: `toc-${counter++}`,
            title,
            page,
            level: Math.min(level, 3),
          });
        }
        if (Array.isArray(node.items) && node.items.length > 0 && result.length < 400) {
          await walk(node.items, level + 1);
        }
      }
    };

    await walk(rawOutline, 0);
    return result;
  } catch {
    return [];
  }
}

/** Thẻ ảnh thu nhỏ từng trang PDF — render lười bằng IntersectionObserver để không tốn RAM trên sách dày */
const LazyThumbnailCard: React.FC<{
  pdfDoc: any;
  pageNum: number;
  active: boolean;
  onSelect: (page: number) => void;
}> = React.memo(({ pdfDoc, pageNum, active, onSelect }) => {
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || !pdfDoc || rendered) return;
    let cancelled = false;
    let renderTask: any = null;

    const draw = async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        const scale = 132 / Math.max(1, baseVp.width);
        const vp = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        canvas.width = Math.ceil(vp.width * dpr);
        canvas.height = Math.ceil(vp.height * dpr);
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.scale(dpr, dpr);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, vp.width, vp.height);
        renderTask = page.render({ canvasContext: ctx, viewport: vp });
        await renderTask.promise;
        if (!cancelled) setRendered(true);
      } catch {
        // Bỏ qua nếu bị hủy khi đóng drawer
      }
    };

    if (typeof IntersectionObserver === 'undefined') {
      draw();
      return () => {
        cancelled = true;
        try {
          renderTask?.cancel?.();
        } catch {}
      };
    }

    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          obs.disconnect();
          draw();
        }
      },
      { rootMargin: '220px 0px' }
    );
    obs.observe(el);

    return () => {
      cancelled = true;
      obs.disconnect();
      try {
        renderTask?.cancel?.();
      } catch {}
    };
  }, [pdfDoc, pageNum, rendered]);

  return (
    <button
      ref={cardRef}
      type="button"
      data-thumb-page={pageNum}
      onClick={() => onSelect(pageNum)}
      className={`group flex flex-col items-center gap-1.5 p-2 rounded-lg border transition-colors text-center cursor-pointer ${
        active
          ? 'border-[var(--lbr-accent)] bg-[var(--lbr-accent-soft)]'
          : 'border-[var(--lbr-bar-border)] hover:bg-[var(--lbr-hover)]'
      }`}
    >
      <div className="w-full aspect-[2/2.8] rounded overflow-hidden bg-white shadow-sm border border-black/10 relative flex items-center justify-center">
        <canvas ref={canvasRef} className="w-full h-full object-contain block" />
        {!rendered && (
          <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold text-slate-400 tabular-nums">
            {pageNum}
          </span>
        )}
      </div>
      <span
        className={`text-xs font-semibold tabular-nums ${
          active ? 'text-[var(--lbr-accent)]' : 'text-[var(--lbr-ink-muted)]'
        }`}
      >
        Trang {pageNum}
      </span>
    </button>
  );
});

LazyThumbnailCard.displayName = 'LazyThumbnailCard';

/** Popover xem trước ảnh thu nhỏ trang sách khi rê chuột / kéo dọc thanh tiến trình đáy */
const ScrubberThumbPreview: React.FC<{
  pdfDoc: any;
  pageNum: number;
  label: string;
  tipRatio: number;
  cacheRef: React.MutableRefObject<Map<number, string>>;
}> = React.memo(({ pdfDoc, pageNum, label, tipRatio, cacheRef }) => {
  const [src, setSrc] = useState<string | null>(() => cacheRef.current.get(pageNum) ?? null);

  useEffect(() => {
    const existing = cacheRef.current.get(pageNum);
    if (existing) {
      setSrc(existing);
      return;
    }
    setSrc(null);
    if (!pdfDoc || pageNum <= 0) return;

    let cancelled = false;
    let renderTask: any = null;

    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        const scale = 128 / Math.max(1, baseVp.width);
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(vp.width);
        canvas.height = Math.ceil(vp.height);
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        renderTask = page.render({ canvasContext: ctx, viewport: vp });
        await renderTask.promise;
        if (cancelled) {
          canvas.width = 0;
          canvas.height = 0;
          return;
        }
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.72)
        );
        canvas.width = 0;
        canvas.height = 0;
        if (!blob || cancelled) return;
        const url = URL.createObjectURL(blob);
        const old = cacheRef.current.get(pageNum);
        if (old && old !== url) URL.revokeObjectURL(old);
        cacheRef.current.set(pageNum, url);
        setSrc(url);
      } catch {
        // Bỏ qua nếu di chuyển chuột nhanh qua nhiều trang
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {}
    };
  }, [pdfDoc, pageNum, cacheRef]);

  return (
    <div
      className="lbr-scrubber-preview"
      style={{
        left: `clamp(64px, calc(var(--lbr-thumb-half) + ${tipRatio} * (100% - var(--lbr-thumb-size))), calc(100% - 64px))`,
      }}
      aria-hidden="true"
    >
      <div className="lbr-scrubber-preview-img">
        {src ? (
          <img src={src} alt={label} draggable={false} />
        ) : (
          <span className="text-[11px] font-semibold text-slate-400 tabular-nums">{pageNum}</span>
        )}
      </div>
      <span className="lbr-scrubber-preview-label">{label}</span>
    </div>
  );
});

ScrubberThumbPreview.displayName = 'ScrubberThumbPreview';

export const LibraryBookReader: React.FC<LibraryBookReaderProps> = ({
  open,
  item,
  initialPage,
  onClose,
  onDownload,
}) => {
  const { user, logout } = useAuth();
  const { deviceMode } = useDeviceMode();
  const isIPad = deviceMode === 'ipad';
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const flipRef = useRef<LibraryFlipbookHandle | null>(null);
  const scrollViewerRef = useRef<{ scrollToPage: (page: number) => void; scrollToTop: () => void; scrollToNext: () => void } | null>(null);
  const savedScrollYRef = useRef<number>(0);
  const isDownloadingRef = useRef<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const thumbsScrollRef = useRef<HTMLDivElement | null>(null);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const scrubberThumbCacheRef = useRef<Map<number, string>>(new Map());
  const searchCancelRef = useRef<number>(0);

  const [readerTheme, setReaderTheme] = useState<ReaderTheme>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'day' || saved === 'sepia' || saved === 'night') return saved;
    } catch {}
    return document.documentElement.classList.contains('dark') ? 'night' : 'day';
  });

  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 900 ? 'single' : 'double'
  );
  const [zoom, setZoom] = useState<number>(1);
  const [zoomHudVisible, setZoomHudVisible] = useState<boolean>(false);
  const zoomHudTimerRef = useRef<number | undefined>(undefined);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [chromePeek, setChromePeek] = useState<boolean>(false);
  const focusRequireLeaveEdgeRef = useRef<boolean>(false);
  const [showHint, setShowHint] = useState<boolean>(false);
  const [drawer, setDrawer] = useState<ActiveDrawer>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [pageAspect, setPageAspect] = useState<number>(0.707);
  const [isBlobWatermarked, setIsBlobWatermarked] = useState<boolean>(true);
  const [watermarkText, setWatermarkText] = useState<string>('');

  const [currentPageState, setCurrentPageState] = useState<number | null>(null);
  const [pageInput, setPageInput] = useState<string>('');
  /** Trang khởi đầu cố định khi chuyển sang chế độ Cuộn dọc (không đổi khi đang cuộn để PdfPagesViewer không reload về đầu trang) */
  const [scrollInitPage, setScrollInitPage] = useState<number>(1);
  /** Trạng thái kéo/rê chuột trên thanh tiến trình đáy */
  const [scrubStopIdx, setScrubStopIdx] = useState<number | null>(null);
  const [hoverStopIdx, setHoverStopIdx] = useState<number | null>(null);
  const scrubbingRef = useRef<boolean>(false);
  const pendingScrubIdxRef = useRef<number | null>(null);

  // Giai đoạn 3: Mục lục & Tìm kiếm trong sách
  const [tocItems, setTocItems] = useState<TocEntry[]>([]);
  const [tocLoaded, setTocLoaded] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [searchScanned, setSearchScanned] = useState<number>(0);
  const [hasSearched, setHasSearched] = useState<boolean>(false);

  // Giai đoạn 4: Yêu thích & Kẹp trang (Bookmark có ghi chú)
  const [isFavorited, setIsFavorited] = useState<boolean>(false);
  const [favoriteCount, setFavoriteCount] = useState<number>(0);
  const [bookmarks, setBookmarks] = useState<LibraryBookmark[]>([]);
  const [bmTargetPage, setBmTargetPage] = useState<number>(1);
  const [bmNote, setBmNote] = useState<string>('');
  const [bmSaving, setBmSaving] = useState<boolean>(false);

  const previewDoc = useMemo(() => (item ? toPreviewDocument(item) : null), [item]);

  // Đóng menu tùy chọn đọc (•••) khi bấm ra ngoài hoặc mở ngăn kéo
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreMenuOpen]);

  useEffect(() => {
    if (drawer !== null) setMoreMenuOpen(false);
  }, [drawer]);

  // Bảo vệ chống chụp màn hình (giữ nguyên chuẩn an ninh toàn hệ thống)
  const { isShieldActive, isPrivacyWarningOnly, violationInfo, violationCount, isAccountLocked, dismissShield } = useAntiScreenshot({
    document: previewDoc,
    enabled: open && Boolean(item),
  });

  // Lưu & khôi phục trang đang đọc theo tài khoản trên SQL Server
  const canTrackReading = Boolean(user) && user?.user_id !== 'GUEST';
  const libraryReading = useLibraryReading(open ? item?.file_id : undefined, canTrackReading);

  const effectiveStartPage = useMemo(() => {
    const raw = initialPage && initialPage > 0 ? initialPage : libraryReading.resumePage || 1;
    if (numPages > 0) return Math.min(Math.max(1, raw), numPages);
    return Math.max(1, raw);
  }, [initialPage, libraryReading.resumePage, numPages]);

  const currentPage = currentPageState ?? effectiveStartPage;

  const changeTheme = (next: ReaderTheme) => {
    setReaderTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {}
  };

  const flashZoomHud = useCallback(() => {
    setZoomHudVisible(true);
    window.clearTimeout(zoomHudTimerRef.current);
    zoomHudTimerRef.current = window.setTimeout(() => setZoomHudVisible(false), 900);
  }, []);

  useEffect(() => {
    return () => window.clearTimeout(zoomHudTimerRef.current);
  }, []);

  // Khóa cuộn trang cha & khôi phục tọa độ cuộn chính xác khi đóng sách
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    savedScrollYRef.current =
      window.scrollY || window.document.documentElement.scrollTop || window.document.body.scrollTop || 0;
    const prevBody = window.document.body.style.overflow;
    const prevHtml = window.document.documentElement.style.overflow;
    window.document.body.style.overflow = 'hidden';
    window.document.documentElement.style.overflow = 'hidden';

    return () => {
      window.document.body.style.overflow = prevBody;
      window.document.documentElement.style.overflow = prevHtml;
      const y = savedScrollYRef.current;
      if (y > 0) {
        requestAnimationFrame(() => window.scrollTo({ top: y, left: 0, behavior: 'instant' }));
      }
    };
  }, [open]);

  // Tích hợp Toàn màn hình + Chế độ đọc tập trung thành 1 tính năng thống nhất:
  // Bấm Toàn màn hình → vào thẳng Toàn màn hình + Chế độ tập trung ngay lập tức (ẩn thanh công cụ & thanh đáy)
  useEffect(() => {
    if (!open) return;
    const onFs = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      setFocusMode(active);
      setChromePeek(false);
      focusRequireLeaveEdgeRef.current = active;
    };
    onFs();
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, [open]);

  const isImmersive = isFullscreen || focusMode;

  const toggleFullscreen = useCallback(() => {
    try {
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (document.fullscreenElement || focusMode) {
        focusRequireLeaveEdgeRef.current = false;
        setFocusMode(false);
        setChromePeek(false);
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
      } else {
        focusRequireLeaveEdgeRef.current = true;
        setDrawer(null);
        setChromePeek(false);
        setFocusMode(true);
        const target = rootRef.current || document.documentElement;
        if (typeof target?.requestFullscreen === 'function') {
          target.requestFullscreen().catch(() => {
            // Trình duyệt di động/iPad không hỗ trợ Fullscreen API vẫn giữ chế độ tập trung rộng tối đa
          });
        }
      }
    } catch {
      setFocusMode((v) => !v);
    }
  }, [focusMode]);

  const handleClose = useCallback(() => {
    try {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } catch {}
    onClose();
  }, [onClose]);

  // Tải luồng PDF qua Gateway + Clock-Skew Guard + Nhúng Watermark + Mở bằng pdfjs-dist
  const loadBook = useCallback(async (target: LibraryItem) => {
    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);
    setTocItems([]);
    setTocLoaded(false);
    setSearchQuery('');
    setSearchHits([]);
    setHasSearched(false);
    setSearchScanned(0);
    pageTextCacheRef.current.clear();

    let createdBlobUrl: string | null = null;
    try {
      const fileResult = await fileService.fetchFileBlobWithMeta(target.file_id, '0');

      const MAX_CLOCK_SKEW_MS = 60 * 1000;
      if (fileResult.clockSkewMs > MAX_CLOCK_SKEW_MS || fileResult.isClockTampered) {
        const skewSec = Math.max(1, Math.round(fileResult.clockSkewMs / 1000));
        const skewStr = skewSec >= 60 ? `${Math.round(skewSec / 60)} phút` : `${skewSec} giây`;
        setError(
          `CẢNH BÁO AN NINH: Đồng hồ máy trạm bị sai lệch ${skewStr} so với máy chủ chuẩn QK7. Vui lòng đồng bộ lại giờ chuẩn trước khi mở tài liệu.`
        );
        setLoading(false);
        return;
      }

      const userDisplayName = formatUserDisplayName(user?.full_name, user?.username);
      const timeStr = formatWatermarkDateTime(fileResult.serverTime);
      const stampedBlob = await stampWatermarkOnPdf(fileResult.blob, {
        userDisplayName,
        timeStr,
        traceId: fileResult.traceId,
        opacity: 0.16,
      });

      setIsBlobWatermarked((stampedBlob as any).__isWatermarked !== false);
      setWatermarkText(`${userDisplayName} - ${timeStr}`);

      createdBlobUrl = URL.createObjectURL(stampedBlob);
      setBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return createdBlobUrl;
      });

      const loadingTask = pdfjsLib.getDocument({
        url: createdBlobUrl,
        cMapUrl: '/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/standard_fonts/',
      });
      const doc = await loadingTask.promise;
      const firstPage = await doc.getPage(1);
      const vp = firstPage.getViewport({ scale: 1 });
      const aspect = vp.height > 0 ? vp.width / vp.height : 0.707;

      // Tự động chọn 1 trang nếu tệp PDF khổ ngang rộng (slide/bảng biểu ngang) hoặc chỉ có 1 trang để trang hiển thị to, cân đối
      if (doc.numPages === 1 || (aspect > 1.12 && window.innerWidth < 1600)) {
        setViewMode('single');
      }

      setPageAspect(aspect);
      setNumPages(doc.numPages);
      setPdfDoc(doc);
      setLoading(false);

      // Ghi nhận lượt mở đọc (chống cộng dồn 30 phút phía server, không chặn hiển thị)
      libraryService.recordView(target.file_id).catch(() => {});

      // Tách mục lục điện tử ngầm không chặn quá trình hiển thị trang bìa
      extractPdfToc(doc).then((entries) => {
        setTocItems(entries);
        setTocLoaded(true);
      });
    } catch (err: any) {
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
      setError(err?.message || 'Không thể mở tài liệu thư viện. Vui lòng thử lại.');
      setLoading(false);
    }
  }, [user?.full_name, user?.username]);

  useEffect(() => {
    if (open && item) {
      setViewMode(window.innerWidth < 900 ? 'single' : 'double');
      setZoom(1);
      setDrawer(null);
      setFocusMode(false);
      setChromePeek(false);
      setShowHint(true);
      setCurrentPageState(null);
      setScrollInitPage(1);
      setScrubStopIdx(null);
      setHoverStopIdx(null);
      setPageInput('');
      setIsFavorited(Boolean(item.is_favorited));
      setFavoriteCount(Number(item.favorite_count) || 0);
      setBookmarks([]);
      setBmNote('');
      scrubberThumbCacheRef.current.forEach((url) => URL.revokeObjectURL(url));
      scrubberThumbCacheRef.current.clear();
      loadBook(item);
      if (canTrackReading) {
        libraryService
          .getBookmarks(item.file_id)
          .then((res) => setBookmarks(res.items || []))
          .catch(() => setBookmarks([]));
      }
    } else {
      searchCancelRef.current++;
      scrubberThumbCacheRef.current.forEach((url) => URL.revokeObjectURL(url));
      scrubberThumbCacheRef.current.clear();
      setFocusMode(false);
      setChromePeek(false);
      setShowHint(false);
      setBookmarks([]);
      setBmNote('');
      setPdfDoc((prev: any) => {
        try {
          prev?.destroy?.();
        } catch {}
        return null;
      });
      setBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setNumPages(0);
      setCurrentPageState(null);
      setPageInput('');
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.file_id]);

  // Đồng bộ ô nhập số trang khi trang khởi đầu đã sẵn sàng
  useEffect(() => {
    if (!open || !pdfDoc || !libraryReading.ready || numPages <= 0) return;
    setPageInput(String(currentPage));
  }, [open, pdfDoc, libraryReading.ready, numPages, currentPage]);

  // Tính cặp trang trái - phải đang mở ở chế độ 2 trang (ShowCover = true)
  const spreadInfo = useMemo(() => {
    if (numPages <= 0) return { left: 1, right: null as number | null, furthest: 1, label: '1' };
    if (viewMode !== 'double' || numPages === 1) {
      return { left: currentPage, right: null, furthest: currentPage, label: `${currentPage}` };
    }
    if (currentPage <= 1) {
      return { left: 1, right: null, furthest: 1, label: 'Bìa' };
    }
    const left = currentPage % 2 === 0 ? currentPage : currentPage - 1;
    const right = left + 1 <= numPages ? left + 1 : null;
    const furthest = right ?? left;
    return {
      left,
      right,
      furthest,
      label: right ? `${left}–${right}` : `${left}`,
    };
  }, [currentPage, numPages, viewMode]);

  // Danh sách các điểm dừng thực tế của thanh tiến trình (khớp 1:1 từng cặp trang mở đôi ở chế độ 2 trang, hoặc từng trang đơn ở chế độ 1 trang/cuộn)
  const scrubberStops = useMemo(() => {
    if (numPages <= 0) return [] as Array<{ targetPage: number; label: string }>;
    if (viewMode === 'double' && numPages > 1) {
      const stops: Array<{ targetPage: number; label: string }> = [{ targetPage: 1, label: 'Trang bìa' }];
      for (let p = 2; p <= numPages; p += 2) {
        const right = p + 1 <= numPages ? p + 1 : null;
        stops.push({
          targetPage: p,
          label: right ? `Trang ${p}–${right}` : `Trang ${p}`,
        });
      }
      return stops;
    }
    return Array.from({ length: numPages }, (_, i) => ({
      targetPage: i + 1,
      label: `Trang ${i + 1}`,
    }));
  }, [numPages, viewMode]);

  const activeStopIdx = useMemo(() => {
    if (scrubberStops.length <= 1) return 0;
    if (viewMode === 'double' && numPages > 1) {
      if (currentPage <= 1) return 0;
      return Math.min(scrubberStops.length - 1, Math.floor(currentPage / 2));
    }
    return Math.min(scrubberStops.length - 1, Math.max(0, currentPage - 1));
  }, [scrubberStops.length, viewMode, numPages, currentPage]);

  const displayedStopIdx = scrubStopIdx ?? activeStopIdx;
  const scrubberRatio =
    scrubberStops.length > 1 ? displayedStopIdx / (scrubberStops.length - 1) : numPages === 1 ? 1 : 0;
  const progressPercent = Math.round(scrubberRatio * 100);

  const switchViewMode = useCallback(
    (nextMode: ViewMode) => {
      if (nextMode === 'scroll' && viewMode !== 'scroll') {
        // Lưu chốt trang hiện tại MỘT LẦN trước khi dựng PdfPagesViewer để việc cuộn không bị reset
        setScrollInitPage(currentPage);
      }
      setScrubStopIdx(null);
      setHoverStopIdx(null);
      setViewMode(nextMode);
    },
    [viewMode, currentPage]
  );

  // Báo tiến độ đọc khi cuộn dọc (memoized để không kích hoạt re-render thừa cho PdfPagesViewer)
  const handleScrollReadingProgress = useCallback(
    (prog: { currentPage: number; totalPages: number; percent: number; isCompleted: boolean }) => {
      setCurrentPageState(prog.currentPage);
      setPageInput(String(prog.currentPage));
      libraryReading.report(prog);
    },
    [libraryReading]
  );

  // Báo tiến độ đọc về máy chủ (debounced bởi useLibraryReading)
  const reportFlipPage = useCallback(
    (page1Based: number) => {
      setCurrentPageState(page1Based);
      setPageInput(String(page1Based));
      if (numPages <= 0) return;
      let furthest = page1Based;
      if (viewMode === 'double' && numPages > 1 && page1Based > 1) {
        const left = page1Based % 2 === 0 ? page1Based : page1Based - 1;
        furthest = left + 1 <= numPages ? left + 1 : left;
      }
      const isCompleted = furthest >= numPages;
      const pct = numPages <= 1 ? 100 : isCompleted ? 100 : Math.round(((furthest - 1) / (numPages - 1)) * 100);
      libraryReading.report({
        currentPage: page1Based,
        totalPages: numPages,
        percent: pct,
        isCompleted,
      });
    },
    [numPages, viewMode, libraryReading]
  );

  const goToPage = useCallback(
    (targetPage: number, animate = true) => {
      if (numPages <= 0) return;
      const clamped = Math.min(Math.max(1, Math.round(targetPage)), numPages);
      setCurrentPageState(clamped);
      setPageInput(String(clamped));
      if (viewMode === 'scroll') {
        scrollViewerRef.current?.scrollToPage(clamped);
        reportFlipPage(clamped);
      } else {
        // Trong chế độ lật trang 3D, cập nhật thanh tiến trình ngay không bị giật ngược rồi cho PageFlip lật cong mượt
        flipRef.current?.flipToPage(clamped, animate);
        if (!animate) {
          reportFlipPage(clamped);
        }
      }
      if (window.innerWidth < 768) {
        setDrawer(null);
      }
    },
    [numPages, viewMode, reportFlipPage]
  );

  // Hoàn tất thao tác kéo/bấm trên thanh tiến trình (kể cả khi thả chuột ngoài thanh trượt)
  useEffect(() => {
    const finishScrub = () => {
      if (!scrubbingRef.current) return;
      scrubbingRef.current = false;
      const targetIdx = pendingScrubIdxRef.current;
      pendingScrubIdxRef.current = null;
      setScrubStopIdx(null);
      if (targetIdx !== null && scrubberStops[targetIdx]) {
        goToPage(scrubberStops[targetIdx].targetPage, true);
      }
    };
    window.addEventListener('pointerup', finishScrub);
    window.addEventListener('pointercancel', finishScrub);
    return () => {
      window.removeEventListener('pointerup', finishScrub);
      window.removeEventListener('pointercancel', finishScrub);
    };
  }, [scrubberStops, goToPage]);

  const stepPrev = useCallback(() => {
    if (viewMode === 'scroll') {
      goToPage(currentPage - 1);
    } else {
      flipRef.current?.flipPrev();
    }
  }, [viewMode, currentPage, goToPage]);

  const stepNext = useCallback(() => {
    if (viewMode === 'scroll') {
      goToPage(currentPage + 1);
    } else {
      flipRef.current?.flipNext();
    }
  }, [viewMode, currentPage, goToPage]);

  const stepZoom = useCallback(
    (dir: 1 | -1 | 0) => {
      if (dir === 0) {
        setZoom(1);
        flashZoomHud();
        return;
      }
      setZoom((curr) => {
        if (dir > 0) {
          return ZOOM_STEPS.find((z) => z > curr + 0.01) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
        }
        return [...ZOOM_STEPS].reverse().find((z) => z < curr - 0.01) ?? ZOOM_STEPS[0];
      });
      flashZoomHud();
    },
    [flashZoomHud]
  );

  // Đồng bộ trang đích kẹp sách mỗi khi mở ngăn kéo Kẹp trang hoặc lật sang trang mới
  useEffect(() => {
    if (drawer !== 'bookmarks') return;
    const defaultPage = spreadInfo.left;
    setBmTargetPage(defaultPage);
    const existing = bookmarks.find((b) => b.page_number === defaultPage);
    setBmNote(existing?.note || '');
  }, [drawer, spreadInfo.left, bookmarks]);

  const handleToggleFavoriteInReader = useCallback(async () => {
    if (!item) return;
    if (!canTrackReading) {
      toast.info('Vui lòng đăng nhập để lưu tài liệu vào danh sách yêu thích.');
      return;
    }
    try {
      const res = await libraryService.toggleFavorite(item.file_id);
      setIsFavorited(res.favorited);
      setFavoriteCount(res.favorite_count);
      toast.success(res.favorited ? 'Đã thêm vào danh sách yêu thích.' : 'Đã bỏ khỏi danh sách yêu thích.');
    } catch (err: any) {
      toast.error(err?.message || 'Không cập nhật được trạng thái yêu thích');
    }
  }, [item, canTrackReading]);

  const handleSaveBookmark = useCallback(
    async (pageNum: number, noteText: string) => {
      if (!item || !canTrackReading || numPages <= 0) return;
      const safePage = Math.min(Math.max(1, pageNum), numPages);
      setBmSaving(true);
      try {
        const res = await libraryService.saveBookmark(item.file_id, safePage, noteText);
        if (res.bookmark) {
          setBookmarks((prev) => {
            const next = [...prev.filter((b) => b.page_number !== safePage), res.bookmark!].sort(
              (a, b) => a.page_number - b.page_number
            );
            libraryService.emitBookmarkCount(item.file_id, next.length);
            return next;
          });
          toast.success(`Đã kẹp Trang ${safePage}.`);
        }
      } catch (err: any) {
        toast.error(err?.message || 'Không lưu được kẹp trang');
      } finally {
        setBmSaving(false);
      }
    },
    [item, canTrackReading, numPages]
  );

  const handleDeleteBookmark = useCallback(
    async (pageNum: number) => {
      if (!item || !canTrackReading) return;
      try {
        await libraryService.deleteBookmark(item.file_id, pageNum);
        setBookmarks((prev) => {
          const next = prev.filter((b) => b.page_number !== pageNum);
          libraryService.emitBookmarkCount(item.file_id, next.length);
          return next;
        });
        if (bmTargetPage === pageNum) setBmNote('');
        toast.info(`Đã gỡ kẹp Trang ${pageNum}.`);
      } catch (err: any) {
        toast.error(err?.message || 'Không gỡ được kẹp trang');
      }
    },
    [item, canTrackReading, bmTargetPage]
  );

  const quickBookmarkCurrentPage = useCallback(() => {
    if (!canTrackReading) {
      toast.info('Vui lòng đăng nhập để dùng tính năng kẹp trang.');
      return;
    }
    const pageNum = spreadInfo.left;
    const exists = bookmarks.some((b) => b.page_number === pageNum);
    if (exists) {
      setDrawer('bookmarks');
    } else {
      handleSaveBookmark(pageNum, '');
    }
  }, [canTrackReading, spreadInfo.left, bookmarks, handleSaveBookmark]);

  const isCurrentSpreadBookmarked = useMemo(
    () => bookmarks.some((b) => b.page_number === spreadInfo.left || (spreadInfo.right !== null && b.page_number === spreadInfo.right)),
    [bookmarks, spreadInfo.left, spreadInfo.right]
  );

  const bookmarkedStopIndices = useMemo(() => {
    if (!bookmarks.length || scrubberStops.length <= 1) return [] as number[];
    const set = new Set<number>();
    for (const bm of bookmarks) {
      const idx =
        viewMode === 'double' && numPages > 1
          ? bm.page_number <= 1
            ? 0
            : Math.min(scrubberStops.length - 1, Math.floor(bm.page_number / 2))
          : Math.min(scrubberStops.length - 1, Math.max(0, bm.page_number - 1));
      set.add(idx);
    }
    return [...set];
  }, [bookmarks, scrubberStops.length, viewMode, numPages]);

  // Phím tắt phòng đọc: ←/→ lật trang, Home/End đầu-cuối, +/- phóng to thu nhỏ, F toàn màn hình, H tập trung, B kẹp trang, Ctrl+F tìm trong sách, Esc đóng
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        setDrawer('search');
        setTimeout(() => searchInputRef.current?.focus(), 60);
        return;
      }

      if (e.key === 'Escape') {
        if (isDownloadingRef.current) return;
        if (drawer) {
          e.preventDefault();
          setDrawer(null);
          return;
        }
        if (document.fullscreenElement) {
          return; // Để trình duyệt thoát fullscreen trước (fullscreenchange sẽ tự tắt focusMode)
        }
        if (focusMode) {
          e.preventDefault();
          setFocusMode(false);
          setChromePeek(false);
          return;
        }
        e.preventDefault();
        handleClose();
        return;
      }

      if (isTyping) return;

      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        stepNext();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        stepPrev();
      } else if (e.key === 'Home') {
        e.preventDefault();
        goToPage(1, true);
      } else if (e.key === 'End') {
        e.preventDefault();
        goToPage(numPages, true);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepZoom(1);
      } else if (e.key === '-') {
        e.preventDefault();
        stepZoom(-1);
      } else if (e.key === '0') {
        e.preventDefault();
        stepZoom(0);
      } else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'b' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        quickBookmarkCurrentPage();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, drawer, focusMode, numPages, stepNext, stepPrev, goToPage, stepZoom, toggleFullscreen, quickBookmarkCurrentPage, handleClose]);

  // Tự ẩn gợi ý phím tắt sau 4.5 giây để giữ không gian đọc sạch thoáng
  useEffect(() => {
    if (!open || !showHint || loading) return;
    const t = window.setTimeout(() => setShowHint(false), 4500);
    return () => window.clearTimeout(t);
  }, [open, showHint, loading]);

  const toggleQuickZoom = useCallback(() => {
    setZoom((curr) => (curr > 1.05 ? 1 : 1.5));
    flashZoomHud();
  }, [flashZoomHud]);

  const handleWheelZoom = useCallback(
    (deltaY: number) => {
      stepZoom(deltaY < 0 ? 1 : -1);
    },
    [stepZoom]
  );

  const handlePinchZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.round(Math.min(2.25, Math.max(0.75, nextZoom)) * 100) / 100;
      setZoom(clamped);
      flashZoomHud();
    },
    [flashZoomHud]
  );

  // Cuộn ô thumbnail đang đọc vào giữa khi mở lưới trang
  useEffect(() => {
    if (drawer !== 'thumbs') return;
    const timer = setTimeout(() => {
      const container = thumbsScrollRef.current;
      if (!container) return;
      const activeCard = container.querySelector(`[data-thumb-page="${spreadInfo.left}"]`) as HTMLElement | null;
      activeCard?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 60);
    return () => clearTimeout(timer);
  }, [drawer, spreadInfo.left]);

  // Giai đoạn 3: Tìm kiếm văn bản bên trong cuốn sách (100% offline qua pdfjs getTextContent + cache theo trang)
  const runInBookSearch = useCallback(
    async (rawQuery: string) => {
      const cleaned = rawQuery.trim();
      const token = ++searchCancelRef.current;
      if (!pdfDoc || numPages <= 0 || cleaned.length < 2) {
        setSearchHits([]);
        setSearching(false);
        setHasSearched(false);
        setSearchScanned(0);
        return;
      }

      const needleNorm = normalizeVietnamese(cleaned);
      setSearching(true);
      setHasSearched(true);
      setSearchHits([]);
      setSearchScanned(0);

      const collected: SearchHit[] = [];
      const MAX_HITS = 120;

      for (let p = 1; p <= numPages; p++) {
        if (token !== searchCancelRef.current) return;
        let text = pageTextCacheRef.current.get(p);
        if (text === undefined) {
          try {
            const page = await pdfDoc.getPage(p);
            const tc = await page.getTextContent();
            const extracted = (tc.items || [])
              .map((it: any) => (typeof it?.str === 'string' ? it.str : ''))
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();
            text = extracted;
            pageTextCacheRef.current.set(p, extracted);
          } catch {
            text = '';
          }
        }

        if (token !== searchCancelRef.current) return;

        if (text) {
          const haystackNorm = normalizeVietnamese(text);
          let idx = haystackNorm.indexOf(needleNorm);
          let perPageHits = 0;
          while (idx !== -1 && perPageHits < 3 && collected.length < MAX_HITS) {
            const start = Math.max(0, idx - 34);
            const end = Math.min(text.length, idx + cleaned.length + 52);
            collected.push({
              page: p,
              snippetBefore: (start > 0 ? '…' : '') + text.slice(start, idx),
              matchText: text.slice(idx, idx + cleaned.length),
              snippetAfter: text.slice(idx + cleaned.length, end) + (end < text.length ? '…' : ''),
              matchIndex: perPageHits,
            });
            perPageHits++;
            idx = haystackNorm.indexOf(needleNorm, idx + needleNorm.length);
          }
        }

        if (p % 6 === 0 || p === numPages) {
          setSearchScanned(p);
          setSearchHits([...collected]);
          await new Promise((r) => setTimeout(r, 0));
        }
        if (collected.length >= MAX_HITS) break;
      }

      if (token === searchCancelRef.current) {
        setSearchScanned(numPages);
        setSearchHits(collected);
        setSearching(false);
      }
    },
    [pdfDoc, numPages]
  );

  const handleDownloadClick = async (signal?: AbortSignal) => {
    if (!item) return;
    isDownloadingRef.current = true;
    try {
      if (onDownload) {
        return await onDownload(item, signal);
      }
      const safeName = (item.original_name || `${item.document_code || item.file_id}.pdf`).replace(
        /[\/\\?%*:|"<>]/g,
        '_'
      );
      return await documentsApi.prepareDownload(item.file_id, safeName, undefined, signal);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        toast.error(`Không tải được tệp: ${err?.message || 'Lỗi không xác định'}`);
      }
      throw err;
    } finally {
      setTimeout(() => {
        isDownloadingRef.current = false;
      }, 900);
    }
  };

  // Xác định mục lục nào đang khớp với trang hiện tại
  const activeTocId = useMemo(() => {
    let best: TocEntry | null = null;
    for (const entry of tocItems) {
      if (entry.page !== null && entry.page <= spreadInfo.furthest) {
        best = entry;
      }
    }
    return best?.id ?? null;
  }, [tocItems, spreadInfo.furthest]);

  if (!open || !item) return null;

  const toggleDrawer = (target: Exclude<ActiveDrawer, null>) => {
    setDrawer((prev) => {
      const next = prev === target ? null : target;
      if (next === 'search') {
        setTimeout(() => searchInputRef.current?.focus(), 60);
      }
      return next;
    });
  };

  const commitPageInput = () => {
    const parsed = parseInt(pageInput, 10);
    if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= numPages) {
      goToPage(parsed, true);
    } else {
      setPageInput(String(currentPage));
    }
  };

  const canGoPrev = currentPage > 1;
  const canGoNext = spreadInfo.furthest < numPages;

  const readerNode = (
    <div
      ref={rootRef}
      className="lbr-root"
      data-reader-theme={readerTheme}
      data-focus-mode={focusMode ? 'true' : 'false'}
      data-chrome-peek={chromePeek || Boolean(drawer) ? 'true' : 'false'}
      role="dialog"
      aria-modal="true"
      aria-label={`Phòng đọc sách: ${item.title}`}
      onMouseMove={(e) => {
        if (!focusMode) return;
        const inStageCenter = e.clientY > 72 && window.innerHeight - e.clientY > 72;
        if (focusRequireLeaveEdgeRef.current) {
          if (inStageCenter) {
            focusRequireLeaveEdgeRef.current = false;
          }
          return;
        }
        const nearTop = chromePeek
          ? e.clientY <= 64
          : e.clientY <= 10 && e.clientX < window.innerWidth - 76;
        const nearBottom = chromePeek
          ? window.innerHeight - e.clientY <= 64
          : window.innerHeight - e.clientY <= 10;
        const shouldPeek = nearTop || nearBottom;
        if (shouldPeek !== chromePeek) setChromePeek(shouldPeek);
      }}
    >
      {/* ── THANH CÔNG CỤ TRÊN CÙNG (taphuan.nxbgd.vn + QK7 Military Triad) ── */}
      <header className="lbr-topbar">
        {/* Khối Trái: Quay lại + Mục lục + Tên sách */}
        <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 flex-1 overflow-hidden">
          <button
            type="button"
            className="lbr-icon-btn shrink-0"
            onClick={handleClose}
            title="Đóng phòng đọc (Esc)"
            aria-label="Quay lại thư viện"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="hidden lg:inline">Thư viện</span>
          </button>

          <button
            type="button"
            className="lbr-icon-btn shrink-0"
            data-active={drawer === 'toc'}
            onClick={() => toggleDrawer('toc')}
            title="Mục lục sách"
            aria-label="Mở mục lục sách"
          >
            <ListTree className="w-4 h-4 shrink-0" />
            <span className="hidden xl:inline">Mục lục</span>
          </button>

          <div className="h-5 w-px bg-[var(--lbr-bar-border)] mx-0.5 hidden lg:block shrink-0" />

          <div className="min-w-0 flex-1 flex items-center gap-2 overflow-hidden">
            <span className="font-bold text-xs sm:text-sm truncate" title={item.title}>
              {item.title}
            </span>
            {item.category_name && (
              <span className="hidden xl:inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--lbr-accent-soft)] text-[var(--lbr-accent)] shrink-0">
                {item.category_name}
              </span>
            )}
          </div>
        </div>

        {/* Khối Giữa: Điều hướng trang nhanh (Đầu / Trước / Ô nhập số trang / Tiếp / Cuối) */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            className="lbr-icon-btn hidden lg:inline-flex"
            disabled={!canGoPrev || loading}
            onClick={() => goToPage(1, true)}
            title="Về trang bìa (Home)"
            aria-label="Về trang đầu"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            className="lbr-icon-btn"
            disabled={!canGoPrev || loading}
            onClick={stepPrev}
            title="Trang trước (←)"
            aria-label="Trang trước"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <form
            className="flex items-center gap-1 mx-0.5 sm:mx-1 px-2 h-8 sm:h-9 rounded-lg border border-[var(--lbr-bar-border)] bg-[var(--lbr-panel-bg)] text-xs font-semibold tabular-nums shrink-0"
            onSubmit={(e) => {
              e.preventDefault();
              commitPageInput();
            }}
          >
            <input
              type="text"
              inputMode="numeric"
              aria-label="Số trang hiện tại"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
              onBlur={commitPageInput}
              className="w-8 sm:w-9 text-center bg-transparent outline-none font-bold text-[var(--lbr-ink)] tabular-nums"
            />
            <span className="text-[var(--lbr-ink-muted)]">/ {numPages || '—'}</span>
          </form>

          <button
            type="button"
            className="lbr-icon-btn"
            disabled={!canGoNext || loading}
            onClick={stepNext}
            title="Trang tiếp theo (→)"
            aria-label="Trang tiếp theo"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            className="lbr-icon-btn hidden lg:inline-flex"
            disabled={!canGoNext || loading}
            onClick={() => goToPage(numPages, true)}
            title="Đến trang cuối (End)"
            aria-label="Đến trang cuối"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        </div>

        {/* Khối Phải: Zoom + Chế độ xem (1 trang / 2 trang / Cuộn) + Lưới trang + Tìm kiếm + Kẹp trang + Yêu thích + Nền đọc + Tải + Toàn màn hình + Menu ••• */}
        <div className="flex items-center gap-1 shrink-0">
          {/* Zoom trực tiếp trên màn ≥ 1024px (iPad Dọc dùng pinch-to-zoom hoặc trong menu •••) */}
          <div className="hidden lg:flex items-center gap-0.5 mr-1">
              <button
                type="button"
                className="lbr-icon-btn"
                disabled={zoom <= ZOOM_STEPS[0]}
                onClick={() => stepZoom(-1)}
                title="Thu nhỏ (-)"
                aria-label="Thu nhỏ"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                className="lbr-icon-btn !px-1.5 text-xs tabular-nums min-w-[46px]"
                onClick={() => stepZoom(0)}
                title="Đặt lại 100% (0)"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="lbr-icon-btn"
                disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                onClick={() => stepZoom(1)}
                title="Phóng to (+)"
                aria-label="Phóng to"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>

          {/* Nhóm chuyển chế độ 1 trang / 2 trang / Cuộn dọc */}
          <div
            className="flex items-center p-0.5 rounded-lg border border-[var(--lbr-bar-border)] bg-[var(--lbr-hover)]"
            role="group"
            aria-label="Chế độ hiển thị trang sách"
          >
            <button
              type="button"
              className="lbr-icon-btn lbr-seg-btn !h-7 !min-w-[30px] !px-1.5"
              data-active={viewMode === 'single'}
              onClick={() => switchViewMode('single')}
              title="Lật 1 trang đơn"
              aria-label="Chế độ 1 trang"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className="lbr-icon-btn lbr-seg-btn !h-7 !min-w-[30px] !px-1.5"
              data-active={viewMode === 'double'}
              onClick={() => switchViewMode('double')}
              title="Mở đôi 2 trang lật 3D"
              aria-label="Chế độ mở 2 trang"
            >
              <BookOpen className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className="lbr-icon-btn lbr-seg-btn !h-7 !min-w-[30px] !px-1.5"
              data-active={viewMode === 'scroll'}
              onClick={() => switchViewMode('scroll')}
              title="Cuộn dọc liên tục (hỗ trợ bôi đen văn bản)"
              aria-label="Chế độ cuộn dọc"
            >
              <ScrollText className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            className="lbr-icon-btn"
            data-active={drawer === 'thumbs'}
            onClick={() => toggleDrawer('thumbs')}
            title="Lưới xem nhanh các trang"
            aria-label="Mở lưới trang"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>

          <button
            type="button"
            className="lbr-icon-btn"
            data-active={drawer === 'search'}
            onClick={() => toggleDrawer('search')}
            title="Tìm kiếm chữ trong sách (Ctrl+F)"
            aria-label="Tìm kiếm trong sách"
          >
            <Search className="w-4 h-4" />
          </button>

          {canTrackReading && (
            <button
              type="button"
              className="lbr-icon-btn relative"
              data-active={drawer === 'bookmarks' || isCurrentSpreadBookmarked}
              onClick={() => toggleDrawer('bookmarks')}
              title="Kẹp trang & ghi chú (B)"
              aria-label="Mở danh sách kẹp trang"
            >
              <Bookmark
                className={`w-4 h-4 ${
                  isCurrentSpreadBookmarked ? 'fill-amber-500 text-amber-500' : ''
                }`}
              />
              {bookmarks.length > 0 && (
                <span className="text-[11px] font-bold tabular-nums">{bookmarks.length}</span>
              )}
            </button>
          )}

          <HeartBurstButton
            liked={isFavorited}
            count={favoriteCount}
            hideZeroCount
            variant="reader"
            touch={isIPad}
            surfaceTheme={readerTheme === 'night' ? 'dark' : readerTheme === 'sepia' ? 'sepia' : 'light'}
            countClassName="hidden xl:inline-grid"
            title={isFavorited ? 'Bỏ yêu thích sách này' : 'Yêu thích sách này'}
            ariaLabel={isFavorited ? 'Bỏ yêu thích' : 'Yêu thích'}
            onToggle={handleToggleFavoriteInReader}
          />

          {/* Chuyển 3 nền đọc trực tiếp trên màn rộng ≥ 1280px */}
          <div
            className="hidden xl:flex items-center p-0.5 rounded-lg border border-[var(--lbr-bar-border)] bg-[var(--lbr-hover)]"
            role="group"
            aria-label="Màu nền phòng đọc"
          >
            <button
              type="button"
              className="lbr-icon-btn lbr-seg-btn !h-7 !min-w-[28px] !px-1"
              data-active={readerTheme === 'day'}
              onClick={() => changeTheme('day')}
              title="Nền sáng"
              aria-label="Nền sáng"
            >
              <Sun className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className="lbr-icon-btn lbr-seg-btn !h-7 !min-w-[28px] !px-1"
              data-active={readerTheme === 'sepia'}
              onClick={() => changeTheme('sepia')}
              title="Giấy ấm (chống mỏi mắt)"
              aria-label="Giấy ấm Sepia"
            >
              <Sunset className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className="lbr-icon-btn lbr-seg-btn !h-7 !min-w-[28px] !px-1"
              data-active={readerTheme === 'night'}
              onClick={() => changeTheme('night')}
              title="Phòng đọc tối (ban đêm)"
              aria-label="Phòng đọc tối"
            >
              <Moon className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="lbr-download-wrap hidden xl:inline-flex">
            <CompactDownloadButton
              size="icon"
              surfaceTheme={readerTheme === 'night' ? 'dark' : 'light'}
              onDownload={(signal) => handleDownloadClick(signal)}
            />
          </div>

          <button
            type="button"
            className="lbr-icon-btn hidden lg:inline-flex"
            data-active={isImmersive}
            onClick={toggleFullscreen}
            title={isImmersive ? 'Thoát toàn màn hình (F)' : 'Toàn màn hình & đọc tập trung (F)'}
            aria-label={isImmersive ? 'Thoát toàn màn hình' : 'Toàn màn hình và đọc tập trung'}
          >
            {isImmersive ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          {/* Menu mở rộng (•••) cho iPad Dọc / Ngang (< 1280px): chứa Zoom, Nền đọc, Về đầu/cuối, Tải về, Toàn màn hình */}
          <div ref={moreMenuRef} className="relative xl:hidden">
            <button
              type="button"
              className="lbr-icon-btn"
              data-active={moreMenuOpen}
              onClick={() => setMoreMenuOpen((v) => !v)}
              title="Tùy chọn phòng đọc"
              aria-label="Tùy chọn phòng đọc"
              aria-expanded={moreMenuOpen}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {moreMenuOpen && (
              <div
                className="absolute right-0 top-[calc(100%+8px)] w-64 rounded-2xl border border-[var(--lbr-bar-border)] bg-[var(--lbr-panel-bg)] text-[var(--lbr-ink)] shadow-2xl p-3 space-y-3 z-50"
                role="menu"
                aria-label="Menu tùy chọn phòng đọc"
              >
                {/* Thu phóng + Đi đầu/cuối (cho màn < 1024px như iPad Dọc) */}
                <div className="lg:hidden space-y-2 pb-2.5 border-b border-[var(--lbr-bar-border)]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--lbr-ink-muted)]">
                    Thu phóng trang sách
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      className="lbr-icon-btn !w-full border border-[var(--lbr-bar-border)]"
                      disabled={zoom <= ZOOM_STEPS[0]}
                      onClick={() => stepZoom(-1)}
                      aria-label="Thu nhỏ"
                    >
                      <ZoomOut className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      className="lbr-icon-btn !w-full border border-[var(--lbr-bar-border)] text-xs tabular-nums"
                      onClick={() => stepZoom(0)}
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      className="lbr-icon-btn !w-full border border-[var(--lbr-bar-border)]"
                      disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                      onClick={() => stepZoom(1)}
                      aria-label="Phóng to"
                    >
                      <ZoomIn className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      className="lbr-icon-btn !w-full border border-[var(--lbr-bar-border)] text-xs"
                      disabled={!canGoPrev || loading}
                      onClick={() => { goToPage(1, true); setMoreMenuOpen(false); }}
                    >
                      <ChevronsLeft className="w-4 h-4" />
                      <span>Trang đầu</span>
                    </button>
                    <button
                      type="button"
                      className="lbr-icon-btn !w-full border border-[var(--lbr-bar-border)] text-xs"
                      disabled={!canGoNext || loading}
                      onClick={() => { goToPage(numPages, true); setMoreMenuOpen(false); }}
                    >
                      <span>Trang cuối</span>
                      <ChevronsRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Màu nền phòng đọc */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--lbr-ink-muted)]">
                    Màu nền phòng đọc
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      className="lbr-icon-btn !w-full border border-[var(--lbr-bar-border)] text-xs"
                      data-active={readerTheme === 'day'}
                      onClick={() => changeTheme('day')}
                    >
                      <Sun className="w-3.5 h-3.5 shrink-0" />
                      <span>Sáng</span>
                    </button>
                    <button
                      type="button"
                      className="lbr-icon-btn !w-full border border-[var(--lbr-bar-border)] text-xs"
                      data-active={readerTheme === 'sepia'}
                      onClick={() => changeTheme('sepia')}
                    >
                      <Sunset className="w-3.5 h-3.5 shrink-0" />
                      <span>Giấy ấm</span>
                    </button>
                    <button
                      type="button"
                      className="lbr-icon-btn !w-full border border-[var(--lbr-bar-border)] text-xs"
                      data-active={readerTheme === 'night'}
                      onClick={() => changeTheme('night')}
                    >
                      <Moon className="w-3.5 h-3.5 shrink-0" />
                      <span>Tối</span>
                    </button>
                  </div>
                </div>

                {/* Tải xuống & Toàn màn hình */}
                <div className="space-y-1.5 pt-2 border-t border-[var(--lbr-bar-border)]">
                  <CompactDownloadButton
                    size="normal"
                    idleLabel="Tải tài liệu PDF"
                    surfaceTheme={readerTheme === 'night' ? 'dark' : 'light'}
                    className="w-full"
                    onDownload={(signal) => handleDownloadClick(signal)}
                  />
                  <button
                    type="button"
                    className="lbr-icon-btn lg:hidden !w-full border border-[var(--lbr-bar-border)] text-xs"
                    data-active={isImmersive}
                    onClick={() => { toggleFullscreen(); setMoreMenuOpen(false); }}
                  >
                    {isImmersive ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                    <span>{isImmersive ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ── SÂN KHẤU ĐỌC SÁCH CHÍNH ── */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        {focusMode && !chromePeek && !drawer && (
          <button
            type="button"
            className="lbr-focus-exit-btn"
            onClick={toggleFullscreen}
            title="Thoát toàn màn hình (Esc / F)"
            aria-label="Thoát toàn màn hình"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="lbr-zoom-hud" data-visible={zoomHudVisible ? 'true' : 'false'} aria-hidden="true">
          {Math.round(zoom * 100)}%
        </div>

        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
            <Loader2 className="w-9 h-9 animate-spin text-[var(--lbr-accent)]" />
            <div className="text-sm font-semibold">Đang mở sách và chuẩn bị trang lật 3D…</div>
            <div className="text-xs text-[var(--lbr-ink-muted)] max-w-md line-clamp-1">{item.title}</div>
          </div>
        ) : error ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center max-w-lg mx-auto">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center"
              style={{ background: 'var(--lbr-danger-soft)', color: 'var(--lbr-danger)' }}
            >
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="text-base font-bold">Không thể mở tài liệu</div>
            <p className="text-sm text-[var(--lbr-ink-muted)] leading-relaxed">{error}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => loadBook(item)}
                className="lbr-primary-btn inline-flex items-center gap-2 px-4 h-9 rounded-lg text-sm font-semibold cursor-pointer transition-colors"
              >
                <RefreshCw className="w-4 h-4" /> Thử lại
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="inline-flex items-center gap-2 px-4 h-9 rounded-lg border border-[var(--lbr-bar-border)] text-sm font-semibold cursor-pointer hover:bg-[var(--lbr-hover)]"
              >
                Quay lại thư viện
              </button>
            </div>
          </div>
        ) : !libraryReading.ready ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2.5 p-8">
            <Loader2 className="w-7 h-7 animate-spin text-[var(--lbr-accent)]" />
            <span className="text-xs text-[var(--lbr-ink-muted)]">Đang khôi phục trang đang đọc…</span>
          </div>
        ) : viewMode === 'scroll' && blobUrl ? (
          <div className="lbr-scroll-stage flex-1 min-h-0 relative">
            <PdfPagesViewer
              blobUrl={blobUrl}
              fileId={item.file_id}
              initialPage={scrollInitPage}
              securityLevel={1}
              isHighlighterActive={false}
              highlighterColor="#fde047"
              viewerRef={scrollViewerRef}
              showFloatingProgressRing={false}
              fallbackWatermarkText={!isBlobWatermarked ? watermarkText : undefined}
              zoom={zoom}
              onPinchZoom={handlePinchZoom}
              onReadingProgressChange={handleScrollReadingProgress}
            />
          </div>
        ) : pdfDoc && numPages > 0 ? (
          <>
            <LibraryFlipbookStage
              ref={flipRef}
              pdfDoc={pdfDoc}
              numPages={numPages}
              pageAspect={pageAspect}
              initialPage={currentPage}
              viewLayout={viewMode === 'single' ? 'single' : 'double'}
              zoom={zoom}
              fallbackWatermarkText={!isBlobWatermarked ? watermarkText : undefined}
              onPageChange={(p) => {
                if (showHint) setShowHint(false);
                reportFlipPage(p);
              }}
              onToggleQuickZoom={toggleQuickZoom}
              onWheelZoom={handleWheelZoom}
              onPinchZoom={handlePinchZoom}
            />

            {/* Nút mũi tên nổi lật trang trái / phải hai bên màn hình */}
            <button
              type="button"
              className="lbr-nav-fab lbr-nav-fab--prev"
              disabled={!canGoPrev}
              onClick={stepPrev}
              title="Lật về trang trước (←)"
              aria-label="Lật trang trước"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              className="lbr-nav-fab lbr-nav-fab--next"
              disabled={!canGoNext}
              onClick={stepNext}
              title="Lật sang trang tiếp theo (→)"
              aria-label="Lật trang tiếp"
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <div className="lbr-hint-pill" data-visible={showHint ? 'true' : 'false'} aria-hidden="true">
              {isIPad
                ? 'Chụm 2 ngón phóng to / thu nhỏ · Vuốt ngang lật trang · Chạm giữ để kéo trang'
                : 'Lăn chuột để phóng to / thu nhỏ · Kéo chuột khi phóng to · ← → lật trang · F toàn màn hình'}
            </div>
          </>
        ) : null}

        {/* Lớp nền mờ bấm ra ngoài để đóng mượt mọi ngăn kéo */}
        <div
          className="lbr-drawer-backdrop"
          data-open={drawer !== null ? 'true' : 'false'}
          onClick={() => setDrawer(null)}
          aria-hidden="true"
        />

        {/* ── NGĂN KÉO TRÁI: MỤC LỤC SÁCH (PDF Outline) ── */}
        <aside className="lbr-drawer lbr-drawer--left" data-open={drawer === 'toc' ? 'true' : 'false'} aria-label="Mục lục sách" aria-hidden={drawer !== 'toc'}>
            <div className="px-4 py-3 border-b border-[var(--lbr-bar-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 font-bold text-sm">
                <ListTree className="w-4 h-4 text-[var(--lbr-accent)]" />
                Mục lục sách
              </div>
              <button type="button" className="lbr-icon-btn" onClick={() => setDrawer(null)} aria-label="Đóng mục lục">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
              {!tocLoaded ? (
                <div className="py-10 text-center text-xs text-[var(--lbr-ink-muted)] flex flex-col items-center gap-2">
                  <Loader2 className="w-5 h-5 animate-spin text-[var(--lbr-accent)]" />
                  Đang đọc cấu trúc mục lục…
                </div>
              ) : tocItems.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-3">
                  <p className="text-sm font-semibold">Tài liệu chưa có mục lục điện tử</p>
                  <p className="text-xs text-[var(--lbr-ink-muted)] leading-relaxed">
                    Tệp PDF này chưa nhúng bookmark chương mục. Đồng chí có thể dùng lưới xem nhanh các trang để di chuyển tức thì.
                  </p>
                  <button
                    type="button"
                    onClick={() => setDrawer('thumbs')}
                    className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-[var(--lbr-accent-soft)] text-[var(--lbr-accent)] text-xs font-bold cursor-pointer hover:opacity-90"
                  >
                    <LayoutGrid className="w-4 h-4" /> Mở lưới xem nhanh trang
                  </button>
                </div>
              ) : (
                tocItems.map((entry) => {
                  const isActive = entry.id === activeTocId;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      disabled={entry.page === null}
                      onClick={() => entry.page !== null && goToPage(entry.page, true)}
                      style={{ paddingLeft: `${12 + entry.level * 14}px` }}
                      className={`w-full text-left pr-3 py-2 rounded-lg text-xs flex items-start justify-between gap-2 transition-colors cursor-pointer disabled:opacity-50 ${
                        isActive
                          ? 'bg-[var(--lbr-accent-soft)] text-[var(--lbr-accent)] font-bold'
                          : 'hover:bg-[var(--lbr-hover)] text-[var(--lbr-ink)] font-medium'
                      }`}
                    >
                      <span className="line-clamp-2 leading-snug">{entry.title}</span>
                      {entry.page !== null && (
                        <span className="tabular-nums text-[11px] text-[var(--lbr-ink-muted)] shrink-0 mt-0.5">
                          {entry.page}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
        </aside>

        {/* ── NGĂN KÉO TRÁI: LƯỚI XEM NHANH CÁC TRANG (Lazy Thumbnails) ── */}
        <aside className="lbr-drawer lbr-drawer--left" data-open={drawer === 'thumbs' ? 'true' : 'false'} aria-label="Lưới trang sách" aria-hidden={drawer !== 'thumbs'}>
            <div className="px-4 py-3 border-b border-[var(--lbr-bar-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 font-bold text-sm">
                <LayoutGrid className="w-4 h-4 text-[var(--lbr-accent)]" />
                <span>Lưới trang</span>
                <span className="px-1.5 py-0.5 rounded-full bg-[var(--lbr-hover)] text-[11px] font-semibold text-[var(--lbr-ink-muted)] tabular-nums">
                  {numPages}
                </span>
              </div>
              <button type="button" className="lbr-icon-btn !h-8 !min-w-[32px]" onClick={() => setDrawer(null)} aria-label="Đóng lưới trang">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div ref={thumbsScrollRef} className="flex-1 overflow-y-auto p-3 grid grid-cols-2 gap-2.5 content-start">
              {drawer === 'thumbs' && pdfDoc &&
                Array.from({ length: numPages }, (_, idx) => {
                  const p = idx + 1;
                  const active = p === spreadInfo.left || (spreadInfo.right !== null && p === spreadInfo.right);
                  return (
                    <LazyThumbnailCard
                      key={p}
                      pdfDoc={pdfDoc}
                      pageNum={p}
                      active={active}
                      onSelect={(targetPage) => goToPage(targetPage, true)}
                    />
                  );
                })}
            </div>
        </aside>

        {/* ── NGĂN KÉO PHẢI: TÌM KIẾM CHỮ BÊN TRONG SÁCH (Offline pdfjs textContent) ── */}
        <aside className="lbr-drawer lbr-drawer--right" data-open={drawer === 'search' ? 'true' : 'false'} aria-label="Tìm kiếm nội dung trong sách" aria-hidden={drawer !== 'search'}>
            <div className="px-4 py-3 border-b border-[var(--lbr-bar-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Search className="w-4 h-4 text-[var(--lbr-accent)]" />
                Tìm trong sách
              </div>
              <button type="button" className="lbr-icon-btn !h-8 !min-w-[32px]" onClick={() => setDrawer(null)} aria-label="Đóng tìm kiếm">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              className="p-3 border-b border-[var(--lbr-bar-border)] flex items-center gap-2 shrink-0"
              onSubmit={(e) => {
                e.preventDefault();
                runInBookSearch(searchQuery);
              }}
            >
              <div className="relative flex-1">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Nhập từ khóa cần tìm (≥ 2 ký tự)…"
                  className="lbr-input w-full h-9 pl-3 pr-8 rounded-lg text-sm outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchHits([]);
                      setHasSearched(false);
                      searchCancelRef.current++;
                      setSearching(false);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--lbr-ink-muted)] hover:text-[var(--lbr-ink)] cursor-pointer"
                    aria-label="Xóa từ khóa"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={searchQuery.trim().length < 2 || !pdfDoc}
                className="lbr-primary-btn px-3 h-9 rounded-lg disabled:opacity-40 text-xs font-bold shrink-0 cursor-pointer transition-colors"
              >
                Tìm
              </button>
            </form>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {searching && (
                <div className="flex items-center gap-2 text-xs text-[var(--lbr-ink-muted)] pb-1 tabular-nums">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--lbr-accent)]" />
                  Đang quét trang {searchScanned}/{numPages} · {searchHits.length} kết quả
                </div>
              )}

              {!hasSearched ? (
                <p className="text-xs text-[var(--lbr-ink-muted)] py-8 text-center leading-relaxed px-2">
                  Nhập cụm từ rồi nhấn <strong>Enter</strong> để tìm trực tiếp trên toàn bộ {numPages} trang của tài liệu (hỗ trợ gõ có dấu hoặc không dấu).
                </p>
              ) : !searching && searchHits.length === 0 ? (
                <div className="text-center py-8 px-3 space-y-1.5">
                  <p className="text-sm font-semibold">Không tìm thấy kết quả khớp</p>
                  <p className="text-xs text-[var(--lbr-ink-muted)]">
                    Thử từ khóa ngắn hơn. Lưu ý: sách scan ảnh chưa qua nhận diện chữ (OCR) không có lớp văn bản để tìm kiếm.
                  </p>
                </div>
              ) : (
                <>
                  {!searching && (
                    <div className="text-xs text-[var(--lbr-ink-muted)] tabular-nums pb-1">
                      Tìm thấy <strong className="text-[var(--lbr-ink)]">{searchHits.length}</strong> vị trí phù hợp
                    </div>
                  )}
                  {searchHits.map((hit) => (
                    <button
                      key={`${hit.page}-${hit.matchIndex}`}
                      type="button"
                      onClick={() => goToPage(hit.page, true)}
                      className="w-full text-left p-2.5 rounded-lg border border-[var(--lbr-bar-border)] hover:border-[var(--lbr-accent)] hover:bg-[var(--lbr-hover)] transition-colors space-y-1 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[var(--lbr-accent)] tabular-nums">
                          Trang {hit.page}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--lbr-ink-muted)] leading-relaxed line-clamp-3">
                        {hit.snippetBefore}
                        <mark className="lbr-mark">
                          {hit.matchText}
                        </mark>
                        {hit.snippetAfter}
                      </p>
                    </button>
                  ))}
                </>
              )}
            </div>
        </aside>

        {/* ── NGĂN KÉO PHẢI: KẸP TRANG & GHI CHÚ (LIBRARY_BOOKMARK — Giai đoạn 4) ── */}
        <aside className="lbr-drawer lbr-drawer--right" data-open={drawer === 'bookmarks' ? 'true' : 'false'} aria-label="Kẹp trang sách" aria-hidden={drawer !== 'bookmarks'}>
            <div className="px-4 py-3 border-b border-[var(--lbr-bar-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Bookmark className="w-4 h-4" style={{ color: 'var(--lbr-gold)' }} />
                <span>Kẹp trang</span>
                <span className="px-1.5 py-0.5 rounded-full bg-[var(--lbr-hover)] text-[11px] font-semibold text-[var(--lbr-ink-muted)] tabular-nums">
                  {bookmarks.length}
                </span>
              </div>
              <button type="button" className="lbr-icon-btn !h-8 !min-w-[32px]" onClick={() => setDrawer(null)} aria-label="Đóng kẹp trang">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Biểu mẫu kẹp trang hiện tại kèm ghi chú ngắn */}
            <form
              className="p-3 border-b border-[var(--lbr-bar-border)] space-y-2.5 shrink-0"
              onSubmit={(e) => {
                e.preventDefault();
                handleSaveBookmark(bmTargetPage, bmNote);
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--lbr-ink-muted)]">Chọn trang kẹp:</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setBmTargetPage(spreadInfo.left);
                      setBmNote(bookmarks.find((b) => b.page_number === spreadInfo.left)?.note || '');
                    }}
                    className={`px-2.5 h-7 rounded-md text-xs font-bold tabular-nums border transition-colors cursor-pointer ${
                      bmTargetPage === spreadInfo.left
                        ? 'bg-[var(--lbr-accent-soft)] text-[var(--lbr-accent)] border-[var(--lbr-accent)]'
                        : 'border-[var(--lbr-bar-border)] text-[var(--lbr-ink-muted)] hover:bg-[var(--lbr-hover)]'
                    }`}
                  >
                    Trang {spreadInfo.left}
                  </button>
                  {spreadInfo.right !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        const rp = spreadInfo.right!;
                        setBmTargetPage(rp);
                        setBmNote(bookmarks.find((b) => b.page_number === rp)?.note || '');
                      }}
                      className={`px-2.5 h-7 rounded-md text-xs font-bold tabular-nums border transition-colors cursor-pointer ${
                        bmTargetPage === spreadInfo.right
                          ? 'bg-[var(--lbr-accent-soft)] text-[var(--lbr-accent)] border-[var(--lbr-accent)]'
                          : 'border-[var(--lbr-bar-border)] text-[var(--lbr-ink-muted)] hover:bg-[var(--lbr-hover)]'
                      }`}
                    >
                      Trang {spreadInfo.right}
                    </button>
                  )}
                </div>
              </div>

              <textarea
                rows={2}
                maxLength={300}
                value={bmNote}
                onChange={(e) => setBmNote(e.target.value)}
                placeholder={`Ghi chú cho Trang ${bmTargetPage} (tùy chọn, tối đa 300 ký tự)…`}
                className="lbr-input w-full p-2.5 rounded-lg text-xs leading-relaxed outline-none resize-none"
              />

              <button
                type="submit"
                disabled={bmSaving || !numPages}
                className="lbr-primary-btn w-full h-9 rounded-lg disabled:opacity-45 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Bookmark className="w-3.5 h-3.5" />
                {bookmarks.some((b) => b.page_number === bmTargetPage)
                  ? `Cập nhật ghi chú Trang ${bmTargetPage}`
                  : `Lưu kẹp Trang ${bmTargetPage}`}
              </button>
            </form>

            {/* Danh sách các trang đã kẹp */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {bookmarks.length === 0 ? (
                <div className="py-10 px-3 text-center space-y-1.5">
                  <p className="text-sm font-semibold">Chưa có trang nào được kẹp</p>
                  <p className="text-xs text-[var(--lbr-ink-muted)] leading-relaxed">
                    Nhấn phím <strong>B</strong> hoặc nút <strong>Lưu kẹp trang</strong> ở trên để đánh dấu nhanh những trang quan trọng. Dữ liệu tự động đồng bộ trên mọi thiết bị.
                  </p>
                </div>
              ) : (
                bookmarks.map((bm) => {
                  const isActive = bm.page_number === spreadInfo.left || bm.page_number === spreadInfo.right;
                  return (
                    <div
                      key={bm.page_number}
                      className={`p-2.5 rounded-lg border transition-colors space-y-1.5 ${
                        isActive
                          ? 'border-[var(--lbr-accent)] bg-[var(--lbr-accent-soft)]'
                          : 'border-[var(--lbr-bar-border)] hover:bg-[var(--lbr-hover)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => goToPage(bm.page_number, true)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--lbr-accent)] hover:underline tabular-nums cursor-pointer"
                        >
                          <Bookmark className="w-3.5 h-3.5 fill-amber-500 text-amber-500 shrink-0" />
                          Trang {bm.page_number}
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setBmTargetPage(bm.page_number);
                              setBmNote(bm.note || '');
                            }}
                            title="Sửa ghi chú"
                            aria-label={`Sửa ghi chú trang ${bm.page_number}`}
                            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[var(--lbr-ink-muted)] hover:text-[var(--lbr-ink)] hover:bg-[var(--lbr-hover)] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBookmark(bm.page_number)}
                            title="Gỡ kẹp trang"
                            aria-label={`Gỡ kẹp trang ${bm.page_number}`}
                            style={{ color: 'var(--lbr-danger)' }}
                            className="w-7 h-7 rounded-md inline-flex items-center justify-center hover:bg-[var(--lbr-danger-soft)] cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => goToPage(bm.page_number, true)}
                        className="w-full text-left text-xs text-[var(--lbr-ink-muted)] leading-relaxed line-clamp-3 cursor-pointer"
                      >
                        {bm.note ? bm.note : <span className="italic opacity-70">Không có ghi chú</span>}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
        </aside>
      </div>

      {/* ── THANH TRƯỢT SCRUBBER DƯỚI ĐÁY (archive.org + Đường tiến độ liền mạch cùng nút tròn) ── */}
      <footer className="lbr-scrubber-bar">
        <span className="text-xs font-bold tabular-nums whitespace-nowrap min-w-[96px]">
          {numPages > 0
            ? scrubStopIdx !== null && scrubberStops[scrubStopIdx]
              ? `${scrubberStops[scrubStopIdx].label} / ${numPages}`
              : `Trang ${spreadInfo.label} / ${numPages}`
            : '—'}
        </span>

        <div
          className="lbr-scrubber-wrap"
          data-scrubbing={scrubStopIdx !== null ? 'true' : 'false'}
          onMouseMove={(e) => {
            if (scrubberStops.length <= 1 || loading) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
            setHoverStopIdx(Math.round(ratio * (scrubberStops.length - 1)));
          }}
          onMouseLeave={() => setHoverStopIdx(null)}
        >
          {/* Xem trước ảnh thu nhỏ trang sách (Thumbnail Preview Popover) khi rê chuột hoặc kéo thanh tiến trình */}
          {(() => {
            const tipIdx = scrubStopIdx ?? hoverStopIdx;
            if (tipIdx === null || !scrubberStops[tipIdx] || scrubberStops.length <= 1 || !pdfDoc) return null;
            const tipRatio = tipIdx / (scrubberStops.length - 1);
            return (
              <ScrubberThumbPreview
                pdfDoc={pdfDoc}
                pageNum={scrubberStops[tipIdx].targetPage}
                label={scrubberStops[tipIdx].label}
                tipRatio={tipRatio}
                cacheRef={scrubberThumbCacheRef}
              />
            );
          })()}

          {/* Đường rãnh nền + Đường line màu xanh lục chạy liền mạch tới đúng tâm hình tròn */}
          <div className="lbr-scrubber-track" aria-hidden="true">
            <div
              className="lbr-scrubber-fill"
              style={{
                width:
                  scrubberRatio <= 0
                    ? '0px'
                    : scrubberRatio >= 1
                      ? '100%'
                      : `calc(${scrubberRatio} * (100% - var(--lbr-thumb-size)) + var(--lbr-thumb-half))`,
              }}
            />
            {scrubberStops.length > 1 && scrubberStops.length <= 20 && (
              <div className="lbr-scrubber-ticks">
                {scrubberStops.map((stop, idx) => {
                  const pct = (idx / (scrubberStops.length - 1)) * 100;
                  return (
                    <span
                      key={stop.targetPage}
                      className={`lbr-scrubber-tick${idx <= displayedStopIdx ? ' is-passed' : ''}`}
                      style={{ left: `${pct}%` }}
                    />
                  );
                })}
              </div>
            )}
            {bookmarkedStopIndices.length > 0 && scrubberStops.length > 1 && (
              <div className="lbr-scrubber-ticks">
                {bookmarkedStopIndices.map((stopIdx) => {
                  const pct = (stopIdx / (scrubberStops.length - 1)) * 100;
                  return (
                    <span
                      key={`bm-${stopIdx}`}
                      className="lbr-scrubber-bm-pin"
                      style={{ left: `${pct}%` }}
                    />
                  );
                })}
              </div>
            )}
          </div>

          <input
            type="range"
            className="lbr-range"
            min={0}
            max={Math.max(0, scrubberStops.length - 1)}
            step={1}
            value={displayedStopIdx}
            disabled={loading || scrubberStops.length <= 1}
            aria-label="Thanh trượt chuyển nhanh trang sách"
            onPointerDown={() => {
              scrubbingRef.current = true;
              pendingScrubIdxRef.current = null;
            }}
            onChange={(e) => {
              const nextIdx = Number(e.target.value);
              const stop = scrubberStops[nextIdx];
              if (!stop) return;
              if (scrubbingRef.current) {
                pendingScrubIdxRef.current = nextIdx;
                setScrubStopIdx(nextIdx);
              } else {
                // Điều hướng bàn phím (←/→ khi focus thanh trượt) → lật trang 3D ngay
                goToPage(stop.targetPage, true);
              }
            }}
          />
        </div>

        <span className="text-xs font-semibold text-[var(--lbr-ink-muted)] tabular-nums whitespace-nowrap min-w-[46px] text-right">
          {progressPercent}%
        </span>
      </footer>

      {/* Lá chắn an ninh chống chụp màn hình đồng bộ với toàn hệ thống QK7 */}
      <SecurityScreenShield
        active={isShieldActive}
        document={previewDoc}
        violationInfo={violationInfo}
        violationCount={violationCount}
        isAccountLocked={isAccountLocked}
        isPrivacyWarningOnly={isPrivacyWarningOnly}
        onDismiss={dismissShield}
        onLockoutLogout={async () => {
          handleClose();
          try {
            await logout();
          } catch {}
          window.location.href = '/login';
        }}
      />
    </div>
  );

  return createPortal(readerNode, document.body);
};

export default LibraryBookReader;
