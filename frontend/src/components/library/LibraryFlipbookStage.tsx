import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { PageFlip } from 'page-flip/dist/js/page-flip.module.js';

export interface LibraryFlipbookHandle {
  flipNext: () => void;
  flipPrev: () => void;
  flipToPage: (page1Based: number, animate?: boolean) => void;
}

export interface LibraryFlipbookStageProps {
  /** Đối tượng pdfjs PDFDocumentProxy đã nạp sẵn */
  pdfDoc: any;
  numPages: number;
  pageAspect: number; // width / height của trang 1
  initialPage: number; // 1-based
  viewLayout: 'double' | 'single';
  zoom: number; // 0.75 -> 2.0
  fallbackWatermarkText?: string;
  onPageChange: (page1Based: number) => void;
  /** Nhấn đúp lên trang sách để phóng to nhanh 100% ↔ 150% */
  onToggleQuickZoom?: () => void;
  /** Lăn con lăn chuột trực tiếp để phóng to / thu nhỏ */
  onWheelZoom?: (deltaY: number) => void;
  /** Chụm / mở 2 ngón trên iPad để thu nhỏ / phóng to mượt mà */
  onPinchZoom?: (nextZoom: number) => void;
}

interface SingleSheetTransition {
  id: number;
  dir: 'next' | 'prev';
  leavingPageIdx: number;
  leavingUrl: string | null;
}

const RENDER_WINDOW = 4; // Render sắc nét ±4 trang quanh trang hiện tại
const MAX_CACHED_BLOBS = 18;
const WHEEL_ZOOM_COOLDOWN_MS = 110;
const SINGLE_TRANSITION_MS = 270;

/**
 * Sân khấu đọc sách đa chế độ:
 * - Chế độ 2 trang (`double`): Lật cong 3D thực thụ bằng StPageFlip (bìa cứng căn giữa, gáy sách đổ bóng, xấp giấy động, bìa lót cứng)
 * - Chế độ 1 trang (`single`): Chuyển trang kiểu Lá Giấy Trượt Mượt (Paper Sheet Glide — gọn trong khung, không bóng trôi ngoài lề, hỗ trợ vuốt tay iPad)
 * - Dùng chung bộ nhớ đệm HiDPI LRU (tới 2200px khi phóng to), hỗ trợ lăn chuột phóng to/thu nhỏ, nhấn đúp zoom 100%↔150% và Grab-to-Pan khi phóng to
 */
export const LibraryFlipbookStage = React.forwardRef<LibraryFlipbookHandle, LibraryFlipbookStageProps>(
  (
    {
      pdfDoc,
      numPages,
      pageAspect,
      initialPage,
      viewLayout,
      zoom,
      fallbackWatermarkText,
      onPageChange,
      onToggleQuickZoom,
      onWheelZoom,
      onPinchZoom,
    },
    ref
  ) => {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const hostRef = useRef<HTMLDivElement | null>(null);
    const flipRef = useRef<PageFlip | null>(null);
    const pageImgsRef = useRef<Array<HTMLImageElement | null>>([]);
    const pagePlaceholdersRef = useRef<Array<HTMLDivElement | null>>([]);
    const cacheRef = useRef<Map<number, { url: string; qualityKey: string; lastUsed: number }>>(new Map());
    const renderingRef = useRef<Set<string>>(new Set());
    const onPageChangeRef = useRef(onPageChange);
    onPageChangeRef.current = onPageChange;
    const onWheelZoomRef = useRef(onWheelZoom);
    onWheelZoomRef.current = onWheelZoom;
    const onPinchZoomRef = useRef(onPinchZoom);
    onPinchZoomRef.current = onPinchZoom;
    const zoomRef = useRef(zoom);
    zoomRef.current = zoom;
    const lastWheelZoomAtRef = useRef(0);
    const singleTransitionTimerRef = useRef<number | undefined>(undefined);
    const transitionIdRef = useRef(0);

    // Chụm / mở 2 ngón (Pinch-to-Zoom) trên iPad / màn hình cảm ứng
    const [isPinching, setIsPinching] = useState(false);
    const pinchStateRef = useRef<{ active: boolean; startDist: number; startZoom: number; lastEndedAt: number }>({
      active: false,
      startDist: 0,
      startZoom: 1,
      lastEndedAt: 0,
    });

    // Chạm vuốt ngang chuyển trang ở chế độ 1 trang trên iPad / màn hình cảm ứng
    const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

    // Kéo tay di chuyển (Grab-to-Pan) khi đang phóng to > 100%
    const [isPanning, setIsPanning] = useState(false);
    const panStateRef = useRef<{ active: boolean; startX: number; startY: number; scrollLeft: number; scrollTop: number }>({
      active: false,
      startX: 0,
      startY: 0,
      scrollLeft: 0,
      scrollTop: 0,
    });

    const [stageSize, setStageSize] = useState<{ w: number; h: number } | null>(null);
    const [currentPageIndex, setCurrentPageIndex] = useState<number>(Math.max(0, initialPage - 1));
    const [cacheVersion, setCacheVersion] = useState<number>(0);
    const [singleTransition, setSingleTransition] = useState<SingleSheetTransition | null>(null);

    const currentIndexRef = useRef(currentPageIndex);
    currentIndexRef.current = currentPageIndex;

    const isPortrait = viewLayout === 'single';
    const isPortraitRef = useRef(isPortrait);
    isPortraitRef.current = isPortrait;
    const isPannable = zoom > 1.01;

    // Đo đồng bộ vùng khả dụng của sân khấu ngay trước lần vẽ đầu tiên
    useLayoutEffect(() => {
      const el = viewportRef.current;
      if (!el) return;
      const measure = () => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 120 && rect.height > 120) {
          setStageSize((prev) =>
            prev && Math.abs(prev.w - rect.width) < 4 && Math.abs(prev.h - rect.height) < 4
              ? prev
              : { w: rect.width, h: rect.height }
          );
        }
      };
      measure();
      if (typeof ResizeObserver === 'undefined') {
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
      }
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    // Tự căn chỉnh kích thước 1 trang sách vừa khít khung hình và giữ CHÍNH XÁC tỷ lệ gốc của PDF
    const measuredW = stageSize?.w ?? 0;
    const measuredH = stageSize?.h ?? 0;
    const padX = measuredW < 768 ? 28 : 172;
    const padY = measuredW < 768 ? 32 : 54;
    const availW = Math.max(240, measuredW - padX);
    const availH = Math.max(280, measuredH - padY);
    const safeAspect = Math.min(1.6, Math.max(0.5, pageAspect || 0.707));

    const maxPageW = isPortrait ? availW : availW / 2;
    let pageW = maxPageW;
    let pageH = pageW / safeAspect;
    if (pageH > availH) {
      pageH = availH;
      pageW = pageH * safeAspect;
    }

    const dimsBucketH = stageSize ? Math.max(240, Math.floor(pageH / 8) * 8) : 0;
    const dimsBucketW = stageSize
      ? Math.min(Math.floor(maxPageW), Math.max(180, Math.round(dimsBucketH * safeAspect)))
      : 0;

    // Render một trang PDF ra Blob URL sắc nét (HiDPI tới 2200px khi phóng to)
    const renderPageToImg = useCallback(
      async (pageIdx0: number, targetW: number, zoomFactor: number) => {
        if (!pdfDoc || pageIdx0 < 0 || pageIdx0 >= numPages) return;
        const pageNum = pageIdx0 + 1;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderBucket = Math.ceil((targetW * Math.min(zoomFactor, 2) * dpr) / 160) * 160;
        const qualityKey = `${pageNum}@${renderBucket}`;

        const cached = cacheRef.current.get(pageIdx0);
        const imgEl = pageImgsRef.current[pageIdx0];
        const phEl = pagePlaceholdersRef.current[pageIdx0];

        if (cached && cached.qualityKey === qualityKey) {
          cached.lastUsed = Date.now();
          if (imgEl && imgEl.src !== cached.url) {
            imgEl.src = cached.url;
            imgEl.classList.add('is-loaded');
          }
          if (phEl) phEl.style.display = 'none';
          return;
        }

        if (renderingRef.current.has(qualityKey)) return;
        renderingRef.current.add(qualityKey);

        try {
          const page = await pdfDoc.getPage(pageNum);
          const baseVp = page.getViewport({ scale: 1 });
          const desiredW = Math.min(2200, Math.max(680, renderBucket));
          const scale = desiredW / baseVp.width;
          const viewport = page.getViewport({ scale });

          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext('2d', { alpha: false });
          if (!ctx) return;

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({ canvasContext: ctx, viewport }).promise;

          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.93)
          );
          canvas.width = 0;
          canvas.height = 0;
          if (!blob) return;

          const url = URL.createObjectURL(blob);
          const old = cacheRef.current.get(pageIdx0);
          cacheRef.current.set(pageIdx0, { url, qualityKey, lastUsed: Date.now() });
          if (old && old.url !== url) {
            setTimeout(() => URL.revokeObjectURL(old.url), 1000);
          }

          const latestImg = pageImgsRef.current[pageIdx0];
          const latestPh = pagePlaceholdersRef.current[pageIdx0];
          if (latestImg) {
            latestImg.src = url;
            latestImg.classList.add('is-loaded');
          }
          if (latestPh) latestPh.style.display = 'none';

          // Thông báo chế độ 1 trang cập nhật ngay khi trang hiện tại (hoặc trang kề cận) vừa render xong
          if (isPortraitRef.current && Math.abs(pageIdx0 - currentIndexRef.current) <= 1) {
            setCacheVersion((v) => v + 1);
          }

          if (cacheRef.current.size > MAX_CACHED_BLOBS) {
            const center = currentIndexRef.current;
            const entries = [...cacheRef.current.entries()]
              .filter(([idx]) => Math.abs(idx - center) > RENDER_WINDOW + 1)
              .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
            while (cacheRef.current.size > MAX_CACHED_BLOBS && entries.length > 0) {
              const [evictIdx, entry] = entries.shift()!;
              cacheRef.current.delete(evictIdx);
              const evImg = pageImgsRef.current[evictIdx];
              const evPh = pagePlaceholdersRef.current[evictIdx];
              if (evImg) {
                evImg.removeAttribute('src');
                evImg.classList.remove('is-loaded');
              }
              if (evPh) evPh.style.display = '';
              URL.revokeObjectURL(entry.url);
            }
          }
        } catch {
          // Trang có thể bị hủy khi người dùng đóng sách hoặc lật quá nhanh
        } finally {
          renderingRef.current.delete(qualityKey);
        }
      },
      [pdfDoc, numPages]
    );

    const ensureWindowRendered = useCallback(
      (centerIdx: number, widthHint: number, zoomFactor: number) => {
        if (widthHint <= 0) return;
        const immediate: number[] = [centerIdx];
        if (!isPortrait && centerIdx > 0) {
          const mate = centerIdx % 2 === 1 ? centerIdx + 1 : centerIdx - 1;
          if (mate >= 0 && mate < numPages) immediate.push(mate);
        }

        const rest: number[] = [];
        for (let offset = 1; offset <= RENDER_WINDOW; offset++) {
          if (centerIdx + offset < numPages && !immediate.includes(centerIdx + offset)) {
            rest.push(centerIdx + offset);
          }
          if (centerIdx - offset >= 0 && !immediate.includes(centerIdx - offset)) {
            rest.push(centerIdx - offset);
          }
        }

        (async () => {
          await Promise.all(immediate.map((idx) => renderPageToImg(idx, widthHint, zoomFactor)));
          for (const idx of rest) {
            await renderPageToImg(idx, widthHint, zoomFactor);
          }
        })();
      },
      [isPortrait, numPages, renderPageToImg]
    );

    // Chuyển trang mượt kiểu Lá Giấy Trượt (Phương án 1) dành riêng cho chế độ 1 trang
    const navigateSinglePage = useCallback(
      (targetIdx: number, animate = true) => {
        const clamped = Math.min(Math.max(0, targetIdx), numPages - 1);
        const prevIdx = currentIndexRef.current;
        if (clamped === prevIdx) return;

        window.clearTimeout(singleTransitionTimerRef.current);

        const reducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        if (animate && !reducedMotion) {
          const dir: 'next' | 'prev' = clamped > prevIdx ? 'next' : 'prev';
          const prevUrl = cacheRef.current.get(prevIdx)?.url ?? null;
          const nextId = ++transitionIdRef.current;
          setSingleTransition({
            id: nextId,
            dir,
            leavingPageIdx: prevIdx,
            leavingUrl: prevUrl,
          });
          singleTransitionTimerRef.current = window.setTimeout(() => {
            setSingleTransition((curr) => (curr && curr.id === nextId ? null : curr));
          }, SINGLE_TRANSITION_MS);
        } else {
          setSingleTransition(null);
        }

        currentIndexRef.current = clamped;
        setCurrentPageIndex(clamped);
        onPageChangeRef.current(clamped + 1);
        ensureWindowRendered(clamped, dimsBucketW, zoomRef.current);
      },
      [numPages, dimsBucketW, ensureWindowRendered]
    );

    // Khởi tạo PageFlip CHỈ cho chế độ mở đôi 2 trang (`!isPortrait`)
    useEffect(() => {
      if (isPortrait) {
        flipRef.current = null;
        if (pdfDoc && numPages > 0 && dimsBucketW > 0) {
          ensureWindowRendered(currentIndexRef.current, dimsBucketW, zoomRef.current);
        }
        return;
      }

      const host = hostRef.current;
      if (!host || !pdfDoc || numPages <= 0 || dimsBucketW <= 0 || dimsBucketH <= 0) return;

      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      host.innerHTML = '';
      const mount = document.createElement('div');
      mount.className = 'lbr-book-mount';
      mount.style.width = `${dimsBucketW * 2}px`;
      mount.style.height = `${dimsBucketH}px`;
      host.appendChild(mount);

      const pageEls: HTMLElement[] = [];
      pageImgsRef.current = new Array(numPages).fill(null);
      pagePlaceholdersRef.current = new Array(numPages).fill(null);

      for (let i = 0; i < numPages; i++) {
        const pageDiv = document.createElement('div');
        const isCover = i === 0 || (numPages > 1 && i === numPages - 1 && numPages % 2 === 0);
        pageDiv.className = `lbr-page${i === 0 ? ' is-cover' : ''}`;
        if (isCover) pageDiv.dataset.density = 'hard';

        const ph = document.createElement('div');
        ph.className = 'lbr-page-placeholder';
        ph.innerHTML = `<span>Trang ${i + 1}</span>`;
        pageDiv.appendChild(ph);

        const img = document.createElement('img');
        img.className = 'lbr-page-img';
        img.alt = `Trang ${i + 1}`;
        img.draggable = false;

        const existing = cacheRef.current.get(i);
        if (existing) {
          img.src = existing.url;
          img.classList.add('is-loaded');
          ph.style.display = 'none';
        }
        pageDiv.appendChild(img);

        if (fallbackWatermarkText) {
          const wm = document.createElement('div');
          wm.className = 'lbr-page-watermark';
          const span = document.createElement('span');
          span.textContent = fallbackWatermarkText;
          wm.appendChild(span);
          pageDiv.appendChild(wm);
        }

        pageImgsRef.current[i] = img;
        pagePlaceholdersRef.current[i] = ph;
        pageEls.push(pageDiv);
      }

      const startIdx = Math.min(Math.max(0, currentIndexRef.current), numPages - 1);

      const pf = new PageFlip(mount, {
        width: dimsBucketW,
        height: dimsBucketH,
        size: 'fixed',
        minWidth: dimsBucketW,
        maxWidth: dimsBucketW,
        minHeight: dimsBucketH,
        maxHeight: dimsBucketH,
        startPage: startIdx,
        showCover: numPages > 1,
        usePortrait: false,
        autoSize: false,
        drawShadow: !reducedMotion,
        maxShadowOpacity: 0.45,
        flippingTime: reducedMotion ? 100 : 520,
        mobileScrollSupport: false,
        showPageCorners: !reducedMotion,
        disableFlipByClick: false,
        swipeDistance: 30,
      });

      pf.on('flip', (ev) => {
        const nextIdx = typeof ev.data === 'number' ? ev.data : pf.getCurrentPageIndex();
        currentIndexRef.current = nextIdx;
        setCurrentPageIndex(nextIdx);
        onPageChangeRef.current(nextIdx + 1);
        ensureWindowRendered(nextIdx, dimsBucketW, zoomRef.current);
      });

      pf.loadFromHTML(pageEls);
      flipRef.current = pf;

      ensureWindowRendered(startIdx, dimsBucketW, zoomRef.current);

      return () => {
        flipRef.current = null;
        try {
          const r = pf.getRender();
          if (r) {
            r.render = () => {};
            r.drawFrame = () => {};
          }
          pf.getPageCollection()?.destroy?.();
          pf.destroy();
        } catch {
          // Bỏ qua lỗi dọn dẹp nếu mount đã bị tháo
        }
        host.innerHTML = '';
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pdfDoc, numPages, isPortrait, dimsBucketW, dimsBucketH, fallbackWatermarkText]);

    // Debounce 180ms khi đổi zoom để vẽ lại độ nét siêu cao mà không gây khựng khung hình
    useEffect(() => {
      if (!pdfDoc || numPages <= 0 || dimsBucketW <= 0) return;
      const timer = window.setTimeout(() => {
        ensureWindowRendered(currentIndexRef.current, dimsBucketW, zoom);
      }, 180);
      return () => window.clearTimeout(timer);
    }, [zoom, pdfDoc, numPages, dimsBucketW, ensureWindowRendered]);

    // Lăn con lăn chuột trực tiếp để phóng to / thu nhỏ mượt mà (chặn zoom trang web khi giữ Ctrl)
    useEffect(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const onWheel = (e: WheelEvent) => {
        // Bỏ qua thao tác vuốt ngang bàn di chuột để không zoom nhầm
        if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        if (Math.abs(e.deltaY) < 4) return;
        e.preventDefault();
        const now = Date.now();
        if (now - lastWheelZoomAtRef.current < WHEEL_ZOOM_COOLDOWN_MS) return;
        lastWheelZoomAtRef.current = now;
        onWheelZoomRef.current?.(e.deltaY);
      };
      vp.addEventListener('wheel', onWheel, { passive: false });
      return () => vp.removeEventListener('wheel', onWheel);
    }, []);

    // Thao tác 2 ngón (Pinch-to-Zoom) kéo ra phóng to / chụm vô thu nhỏ trên iPad
    useEffect(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const getTouchDist = (touches: TouchList) => {
        if (touches.length < 2) return 0;
        const dx = touches[0].clientX - touches[1].clientX;
        const dy = touches[0].clientY - touches[1].clientY;
        return Math.hypot(dx, dy);
      };

      const onTouchStart = (e: TouchEvent) => {
        if (e.touches.length === 2) {
          swipeStartRef.current = null;
          panStateRef.current.active = false;
          setIsPanning(false);
          const dist = Math.max(12, getTouchDist(e.touches));
          pinchStateRef.current = {
            active: true,
            startDist: dist,
            startZoom: zoomRef.current,
            lastEndedAt: 0,
          };
          setIsPinching(true);
          e.preventDefault();
          e.stopPropagation();
        }
      };

      const onTouchMove = (e: TouchEvent) => {
        if (!pinchStateRef.current.active || e.touches.length !== 2) return;
        e.preventDefault();
        e.stopPropagation();
        const dist = getTouchDist(e.touches);
        if (dist <= 0 || pinchStateRef.current.startDist <= 0) return;
        const ratio = dist / pinchStateRef.current.startDist;
        const rawZoom = pinchStateRef.current.startZoom * ratio;
        const clamped = Math.round(Math.min(2.25, Math.max(0.75, rawZoom)) * 100) / 100;
        onPinchZoomRef.current?.(clamped);
      };

      const onTouchEnd = (e: TouchEvent) => {
        if (!pinchStateRef.current.active) return;
        if (e.touches.length < 2) {
          pinchStateRef.current.active = false;
          pinchStateRef.current.lastEndedAt = Date.now();
          setIsPinching(false);
        }
      };

      vp.addEventListener('touchstart', onTouchStart, { passive: false, capture: true });
      vp.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
      vp.addEventListener('touchend', onTouchEnd, { capture: true });
      vp.addEventListener('touchcancel', onTouchEnd, { capture: true });
      return () => {
        vp.removeEventListener('touchstart', onTouchStart, { capture: true } as any);
        vp.removeEventListener('touchmove', onTouchMove, { capture: true } as any);
        vp.removeEventListener('touchend', onTouchEnd, { capture: true } as any);
        vp.removeEventListener('touchcancel', onTouchEnd, { capture: true } as any);
      };
    }, []);

    // Kéo tay di chuyển (Grab-to-Pan) khi zoom > 100%
    useEffect(() => {
      const onMove = (e: PointerEvent) => {
        if (!panStateRef.current.active) return;
        const vp = viewportRef.current;
        if (!vp) return;
        const dx = e.clientX - panStateRef.current.startX;
        const dy = e.clientY - panStateRef.current.startY;
        vp.scrollLeft = panStateRef.current.scrollLeft - dx;
        vp.scrollTop = panStateRef.current.scrollTop - dy;
      };
      const onUp = () => {
        if (!panStateRef.current.active) return;
        panStateRef.current.active = false;
        setIsPanning(false);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      return () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
    }, []);

    // Dọn toàn bộ ObjectURL & timer khi unmount hoặc đổi sách
    useEffect(() => {
      return () => {
        window.clearTimeout(singleTransitionTimerRef.current);
        cacheRef.current.forEach((entry) => URL.revokeObjectURL(entry.url));
        cacheRef.current.clear();
        renderingRef.current.clear();
      };
    }, [pdfDoc]);

    useImperativeHandle(
      ref,
      () => ({
        flipNext: () => {
          if (isPortraitRef.current) {
            navigateSinglePage(currentIndexRef.current + 1, true);
            return;
          }
          const pf = flipRef.current;
          if (!pf || currentIndexRef.current >= numPages - 1) return;
          pf.flipNext('bottom');
        },
        flipPrev: () => {
          if (isPortraitRef.current) {
            navigateSinglePage(currentIndexRef.current - 1, true);
            return;
          }
          const pf = flipRef.current;
          if (!pf || currentIndexRef.current <= 0) return;
          pf.flipPrev('bottom');
        },
        flipToPage: (page1Based: number, animate = true) => {
          const targetIdx = Math.min(Math.max(0, page1Based - 1), numPages - 1);
          if (isPortraitRef.current) {
            navigateSinglePage(targetIdx, animate);
            return;
          }
          const pf = flipRef.current;
          if (!pf) return;
          ensureWindowRendered(targetIdx, dimsBucketW, zoomRef.current);

          const collection = pf.getPageCollection?.();
          const currSpread = collection?.getCurrentSpreadIndex?.();
          const targetSpread = collection?.getSpreadIndexByPage?.(targetIdx);
          if (typeof currSpread === 'number' && typeof targetSpread === 'number' && currSpread === targetSpread) {
            return;
          }

          if (animate) {
            try {
              if (pf.getState?.() !== 'read') {
                pf.getRender?.()?.finishAnimation?.();
              }
            } catch {}
            pf.flip(targetIdx, 'bottom');
          } else {
            pf.turnToPage(targetIdx);
          }
        },
      }),
      [numPages, dimsBucketW, ensureWindowRendered, navigateSinglePage]
    );

    // Tính độ dày xấp mép giấy động 2 bên & bìa lót cứng khi mở đôi 2 trang
    const isCoverOnly = !isPortrait && numPages > 1 && currentPageIndex === 0;
    const isBackCoverOnly =
      !isPortrait && numPages > 1 && numPages % 2 === 0 && currentPageIndex >= numPages - 1;
    const hasHardcoverBoard = !isPortrait && !isCoverOnly && !isBackCoverOnly && numPages > 1;
    const progressRatio = numPages > 1 ? currentPageIndex / (numPages - 1) : 0;
    const maxStackPx = Math.min(14, Math.max(4, Math.round(numPages / 12)));
    const leftStackPx =
      !hasHardcoverBoard || currentPageIndex <= 0
        ? 0
        : Math.max(3, Math.round(maxStackPx * progressRatio));
    const rightStackPx =
      !hasHardcoverBoard || currentPageIndex >= numPages - 1
        ? 0
        : Math.max(3, Math.round(maxStackPx * (1 - progressRatio)));

    const hostW = isPortrait ? dimsBucketW : dimsBucketW * 2;
    const boardPadX = hasHardcoverBoard ? 12 : 0;
    const boardPadY = hasHardcoverBoard ? 10 : 0;
    const totalBaseW = hostW + leftStackPx + rightStackPx + boardPadX;
    const totalBaseH = dimsBucketH + boardPadY;

    // Đọc ảnh trang hiện tại từ cache chung (cacheVersion đảm bảo re-render ngay khi trang vừa vẽ xong)
    void cacheVersion;
    const currentSingleUrl = isPortrait ? cacheRef.current.get(currentPageIndex)?.url ?? null : null;

    return (
      <div
        ref={viewportRef}
        className="lbr-stage-viewport"
        data-pannable={isPannable ? 'true' : 'false'}
        data-panning={isPanning ? 'true' : 'false'}
        data-pinching={isPinching ? 'true' : 'false'}
        onPointerDown={(e) => {
          if (!isPannable || e.button !== 0) return;
          const vp = viewportRef.current;
          if (!vp) return;
          panStateRef.current = {
            active: true,
            startX: e.clientX,
            startY: e.clientY,
            scrollLeft: vp.scrollLeft,
            scrollTop: vp.scrollTop,
          };
          setIsPanning(true);
        }}
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('.lbr-paper-stack')) return;
          onToggleQuickZoom?.();
        }}
      >
        {dimsBucketW > 0 && dimsBucketH > 0 && (
          <div
            className="lbr-book-shell"
            style={{
              width: `${Math.round(totalBaseW * zoom)}px`,
              height: `${Math.round(totalBaseH * zoom)}px`,
            }}
          >
            <div
              className="lbr-book-zoom-layer"
              style={{
                width: `${totalBaseW}px`,
                height: `${totalBaseH}px`,
                transform: zoom !== 1 ? `scale(${zoom})` : undefined,
              }}
            >
              <div
                className={`lbr-book-frame${isPortrait ? ' is-single-mode' : ''}${isCoverOnly ? ' is-cover-only' : ''}${isBackCoverOnly ? ' is-back-cover-only' : ''}`}
              >
                {isPortrait ? (
                  /* ── CHẾ ĐỘ 1 TRANG ĐƠN: LÁ GIẤY TRƯỢT MƯỢT (PAPER SHEET GLIDE) ── */
                  <div
                    className="lbr-single-stage"
                    style={{
                      width: `${dimsBucketW}px`,
                      height: `${dimsBucketH}px`,
                    }}
                    onTouchStart={(e) => {
                      if (
                        isPannable ||
                        pinchStateRef.current.active ||
                        Date.now() - pinchStateRef.current.lastEndedAt < 350 ||
                        e.touches.length !== 1
                      ) {
                        swipeStartRef.current = null;
                        return;
                      }
                      swipeStartRef.current = {
                        x: e.touches[0].clientX,
                        y: e.touches[0].clientY,
                        time: Date.now(),
                      };
                    }}
                    onTouchEnd={(e) => {
                      const start = swipeStartRef.current;
                      swipeStartRef.current = null;
                      if (
                        !start ||
                        isPannable ||
                        pinchStateRef.current.active ||
                        Date.now() - pinchStateRef.current.lastEndedAt < 350 ||
                        e.changedTouches.length !== 1
                      ) {
                        return;
                      }
                      const dx = e.changedTouches[0].clientX - start.x;
                      const dy = e.changedTouches[0].clientY - start.y;
                      const dt = Date.now() - start.time;
                      if (dt < 550 && Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                        if (dx < 0) navigateSinglePage(currentIndexRef.current + 1, true);
                        else navigateSinglePage(currentIndexRef.current - 1, true);
                      }
                    }}
                  >
                    {/* Tờ giấy đang rời đi (đứng gọn trong khung, không tràn bóng ra ngoài không trung) */}
                    {singleTransition && (
                      <div
                        key={`leave-${singleTransition.id}`}
                        className={`lbr-single-sheet ${
                          singleTransition.dir === 'next'
                            ? 'lbr-single-sheet--leave-next'
                            : 'lbr-single-sheet--leave-prev'
                        }`}
                      >
                        {singleTransition.leavingUrl ? (
                          <img
                            src={singleTransition.leavingUrl}
                            alt={`Trang ${singleTransition.leavingPageIdx + 1}`}
                            className="lbr-page-img is-loaded"
                            draggable={false}
                          />
                        ) : (
                          <div className="lbr-page-placeholder">
                            <span>Trang {singleTransition.leavingPageIdx + 1}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Tờ giấy hiện tại (giữ nguyên key theo currentPageIndex để không remount/nháy sau khi animation kết thúc) */}
                    <div
                      key={`curr-${currentPageIndex}`}
                      className={`lbr-single-sheet ${
                        singleTransition
                          ? singleTransition.dir === 'next'
                            ? 'lbr-single-sheet--enter-next'
                            : 'lbr-single-sheet--enter-prev'
                          : ''
                      }`}
                    >
                      {!currentSingleUrl && (
                        <div className="lbr-page-placeholder">
                          <span>Trang {currentPageIndex + 1}</span>
                        </div>
                      )}
                      {currentSingleUrl && (
                        <img
                          src={currentSingleUrl}
                          alt={`Trang ${currentPageIndex + 1}`}
                          className="lbr-page-img is-loaded"
                          draggable={false}
                        />
                      )}
                      {fallbackWatermarkText && (
                        <div className="lbr-page-watermark">
                          <span>{fallbackWatermarkText}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* ── CHẾ ĐỘ MỞ ĐÔI 2 TRANG: LẬT CONG 3D STPAGEFLIP ── */
                  <>
                    {leftStackPx > 0 && (
                      <div
                        className="lbr-paper-stack lbr-paper-stack--left"
                        style={{ width: `${leftStackPx}px` }}
                        title="Lật về trang trước"
                        onClick={() => flipRef.current?.flipPrev('bottom')}
                      />
                    )}

                    <div
                      ref={hostRef}
                      style={{
                        width: `${hostW}px`,
                        height: `${dimsBucketH}px`,
                      }}
                    />

                    {rightStackPx > 0 && (
                      <div
                        className="lbr-paper-stack lbr-paper-stack--right"
                        style={{ width: `${rightStackPx}px` }}
                        title="Lật sang trang tiếp"
                        onClick={() => flipRef.current?.flipNext('bottom')}
                      />
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);

LibraryFlipbookStage.displayName = 'LibraryFlipbookStage';

export default LibraryFlipbookStage;
