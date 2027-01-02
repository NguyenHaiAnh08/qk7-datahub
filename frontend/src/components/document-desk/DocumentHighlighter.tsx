import React, { useRef, useEffect, useImperativeHandle, forwardRef, useCallback } from 'react';

export interface HighlighterStroke {
  color: string;
  width: number;
  points: { x: number; y: number }[];
}

export interface DocumentHighlighterRef {
  clear: () => void;
  undo: () => void;
  getStrokeCount: () => number;
}

export interface DocumentHighlighterProps {
  fileId: string;
  active: boolean;
  color: string;
  strokeWidth?: number;
  onStrokesChange?: (count: number) => void;
}

export const HIGHLIGHTER_COLORS = [
  { id: 'yellow', name: 'Vàng dạ quang', value: '#facc15', bgClass: 'bg-yellow-400', borderClass: 'border-yellow-300' },
  { id: 'green', name: 'Xanh lá dạ quang', value: '#4ade80', bgClass: 'bg-emerald-400', borderClass: 'border-emerald-300' },
  { id: 'blue', name: 'Xanh dương dạ quang', value: '#38bdf8', bgClass: 'bg-sky-400', borderClass: 'border-sky-300' },
  { id: 'rose', name: 'Hồng cam dạ quang', value: '#fb7185', bgClass: 'bg-rose-400', borderClass: 'border-rose-300' },
];

function drawSmoothHighlighterStroke(ctx: CanvasRenderingContext2D, stroke: HighlighterStroke) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 0.4;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  if (pts.length === 1) {
    const half = Math.max(4, stroke.width * 0.35);
    ctx.moveTo(pts[0].x - half, pts[0].y);
    ctx.lineTo(pts[0].x + half, pts[0].y);
  } else if (pts.length === 2) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
  } else {
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
  ctx.restore();
}

export const DocumentHighlighter = forwardRef<DocumentHighlighterRef, DocumentHighlighterProps>(
  ({ fileId, active, color, strokeWidth = 20, onStrokesChange }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const strokesRef = useRef<HighlighterStroke[]>([]);
    const isDrawingRef = useRef(false);
    const currentStrokeRef = useRef<HighlighterStroke | null>(null);

    const storageKey = `qk7_highlighter_${fileId}`;

    // Vẽ lại toàn bộ nét ghi chú cố định (kèm nét đang kéo) trong 1 path liên tục để màu đều 100%
    const redrawAll = useCallback((activeStroke?: HighlighterStroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();

      strokesRef.current.forEach((stroke) => {
        drawSmoothHighlighterStroke(ctx, stroke);
      });

      if (activeStroke && activeStroke.points.length > 0) {
        drawSmoothHighlighterStroke(ctx, activeStroke);
      }
    }, []);

    // Khởi tạo kích thước canvas theo container
    const resizeCanvas = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas || !canvas.parentElement) return;
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;

      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(dpr, dpr);
      }
      redrawAll();
    }, [redrawAll]);

    // Load strokes từ localStorage khi đổi fileId
    useEffect(() => {
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          strokesRef.current = JSON.parse(saved);
        } else {
          strokesRef.current = [];
        }
      } catch (_) {
        strokesRef.current = [];
      }
      onStrokesChange?.(strokesRef.current.length);
      resizeCanvas();
    }, [storageKey, resizeCanvas, onStrokesChange]);

    // Lắng nghe resize window
    useEffect(() => {
      const handleResize = () => resizeCanvas();
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, [resizeCanvas]);

    // Phím tắt Ctrl + Z để Hoàn tác (Undo) nét vẽ khi đang bật bút
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
          if (strokesRef.current.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            strokesRef.current.pop();
            try {
              localStorage.setItem(storageKey, JSON.stringify(strokesRef.current));
            } catch (_) {}
            redrawAll();
            onStrokesChange?.(strokesRef.current.length);
          }
        }
      };
      window.addEventListener('keydown', handleKeyDown, true);
      return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [storageKey, redrawAll, onStrokesChange]);

    // Expose methods cho parent component
    useImperativeHandle(ref, () => ({
      clear: () => {
        strokesRef.current = [];
        try {
          localStorage.removeItem(storageKey);
        } catch (_) {}
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
          }
        }
        onStrokesChange?.(0);
      },
      undo: () => {
        if (strokesRef.current.length > 0) {
          strokesRef.current.pop();
          try {
            localStorage.setItem(storageKey, JSON.stringify(strokesRef.current));
          } catch (_) {}
          redrawAll();
          onStrokesChange?.(strokesRef.current.length);
        }
      },
      getStrokeCount: () => strokesRef.current.length,
    }));

    // Tọa độ pointer chuẩn xác theo khung nhìn tài liệu
    const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!active) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      isDrawingRef.current = true;

      const pos = getPointerPos(e);
      const newStroke: HighlighterStroke = {
        color,
        width: strokeWidth,
        points: [pos],
      };
      currentStrokeRef.current = newStroke;

      redrawAll(newStroke);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!active || !isDrawingRef.current || !currentStrokeRef.current) return;

      const pos = getPointerPos(e);
      const points = currentStrokeRef.current.points;
      const prevPos = points[points.length - 1];

      // Chỉ thêm điểm khi chuột di chuyển > 2px để nét vẽ mềm mại
      const dist = Math.hypot(pos.x - prevPos.x, pos.y - prevPos.y);
      if (dist < 2) return;

      points.push(pos);
      redrawAll(currentStrokeRef.current);
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!active || !isDrawingRef.current) return;
      isDrawingRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch (_) {}

      if (currentStrokeRef.current && currentStrokeRef.current.points.length > 0) {
        strokesRef.current.push(currentStrokeRef.current);
        currentStrokeRef.current = null;

        // Lưu vào localStorage
        try {
          localStorage.setItem(storageKey, JSON.stringify(strokesRef.current));
        } catch (_) {}

        onStrokesChange?.(strokesRef.current.length);
        redrawAll();
      }
    };

    return (
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`absolute inset-0 z-20 w-full h-full select-none opacity-100 transition-opacity duration-150 ${
          active ? 'cursor-crosshair' : 'pointer-events-none'
        }`}
        style={{
          touchAction: active ? 'none' : 'auto',
          mixBlendMode: 'multiply',
        }}
      />
    );
  }
);

DocumentHighlighter.displayName = 'DocumentHighlighter';
