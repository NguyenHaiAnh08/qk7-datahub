import React, { useEffect, useRef, useState } from 'react';
import { RollingNumber } from '../common/RollingNumber';
import './Dashboard.css';

export type Tone = 'green' | 'amber' | 'red' | 'sky' | 'slate';

/** Số cuộn (#098). Trình đọc màn hình chỉ đọc giá trị, không đọc dãy chữ số đang cuộn. */
export const Roll: React.FC<{ value: string | number }> = ({ value }) => (
  <>
    <span className="sr-only">{value}</span>
    <span aria-hidden="true"><RollingNumber value={value} /></span>
  </>
);

/** Bật sau khung hình đầu để vòng và thanh chạy từ 0 đến giá trị thật */
export function useDrawn() {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setDrawn(true), 40);
    return () => window.clearTimeout(t);
  }, []);
  return drawn;
}

export const Bar: React.FC<{ pct: number; tone?: Tone; thin?: boolean; live?: boolean }> = ({ pct, tone = 'green', thin, live }) => {
  const drawn = useDrawn();
  return (
    <div className={`qk7d-bar ${thin ? 'is-thin' : ''} ${live ? 'is-live' : ''}`} data-tone={tone} aria-hidden="true">
      <i style={{ transform: `scaleX(${drawn ? Math.min(100, Math.max(0, pct)) / 100 : 0})` }} />
    </div>
  );
};

export const Ring: React.FC<{ pct: number | null; tone?: Tone; size?: number; stroke?: number; children?: React.ReactNode }> = ({
  pct, tone = 'green', size = 92, stroke = 9, children,
}) => {
  const drawn = useDrawn();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const part = drawn ? Math.min(100, Math.max(0, pct ?? 0)) / 100 : 0;
  return (
    <div className="qk7d-ring" data-tone={tone} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="qk7d-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
        <circle
          className="qk7d-ring-value" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none"
          strokeDasharray={c} strokeDashoffset={c * (1 - part)} strokeLinecap={part > 0 ? 'round' : 'butt'}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="qk7d-ring-center">{children}</div>
    </div>
  );
};

export const Donut: React.FC<{ parts: { label: string; value: number; color: string }[]; unit: string }> = ({ parts, unit }) => {
  const drawn = useDrawn();
  const [hover, setHover] = useState<number | null>(null);
  const total = parts.reduce((a, p) => a + p.value, 0);
  const size = 132, stroke = 16, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const shown = parts.filter((p) => p.value > 0).length;
  let used = 0;
  return (
    <div className="qk7d-donut">
      <div className="qk7d-ring" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <circle className="qk7d-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
          {parts.map((p, i) => {
            if (!p.value || !total) return null;
            const len = (p.value / total) * c;
            const start = used;
            used += len;
            const gap = shown > 1 ? 2 : 0; // khe 2px giữa các phần
            return (
              <circle
                key={p.label} className="qk7d-donut-part" cx={size / 2} cy={size / 2} r={r} fill="none"
                stroke={p.color} strokeWidth={hover === i ? stroke + 3 : stroke}
                strokeDasharray={`${drawn ? Math.max(0, len - gap) : 0} ${c}`} strokeDashoffset={-start}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
              />
            );
          })}
        </svg>
        <div className="qk7d-ring-center">
          <b className="qk7d-donut-total"><Roll value={hover === null ? total : parts[hover].value} /></b>
          <span>{hover === null ? unit : parts[hover].label}</span>
        </div>
      </div>
      <ul className="qk7d-legend">
        {parts.map((p, i) => (
          <li key={p.label} data-on={hover === i || undefined} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <i style={{ background: p.color }} aria-hidden="true" />
            <span>{p.label}</span>
            <b>{p.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
};

export interface TrendPoint { at: number; a: number | null; b: number | null }

/** Hai đường cùng thang 0–100%. Rê chuột hoặc dùng phím mũi tên để đọc từng thời điểm. */
export const TrendChart: React.FC<{ points: TrendPoint[]; aLabel: string; bLabel: string }> = ({ points, aLabel, bLabel }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const height = 190, left = 34, right = 64, top = 10, bottom = 22;
  const plotW = Math.max(0, width - left - right), plotH = height - top - bottom;
  const x = (i: number) => left + (points.length > 1 ? (i / (points.length - 1)) * plotW : 0);
  const y = (v: number) => top + (1 - Math.min(100, Math.max(0, v)) / 100) * plotH;
  const path = (key: 'a' | 'b') => {
    let d = '', pen = false;
    points.forEach((p, i) => {
      const v = p[key];
      if (v === null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const clock = (t: number) => new Date(t).toLocaleTimeString('vi-VN');
  const show = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);

  const last = points[points.length - 1];
  // Nhãn cuối đường: hai giá trị sát nhau thì tách ra cho khỏi đè
  let aY = y(last?.a ?? 0), bY = y(last?.b ?? 0);
  if (Math.abs(aY - bY) < 14) {
    const mid = (aY + bY) / 2;
    const aOnTop = aY <= bY;
    aY = mid + (aOnTop ? -7 : 7);
    bY = mid + (aOnTop ? 7 : -7);
  }
  const hover = at === null ? null : points[at];

  const pick = (clientX: number) => {
    const box = boxRef.current;
    if (!box || !plotW) return;
    const rel = (clientX - box.getBoundingClientRect().left - left) / plotW;
    setAt(Math.round(Math.min(1, Math.max(0, rel)) * (points.length - 1)));
  };

  return (
    <div>
      <div className="qk7d-legend is-row">
        <span><i className="qk7d-key-a" aria-hidden="true" />{aLabel}</span>
        <span><i className="qk7d-key-b" aria-hidden="true" />{bLabel}</span>
      </div>
      <div
        ref={boxRef} className="qk7d-trend" tabIndex={0} role="group"
        aria-label={`Biểu đồ ${aLabel} và ${bLabel}. Mới nhất: ${aLabel} ${show(last?.a ?? null)}, ${bLabel} ${show(last?.b ?? null)}. Dùng phím mũi tên để xem từng thời điểm.`}
        onPointerMove={(e) => pick(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const step = e.key === 'ArrowLeft' ? -1 : 1;
          setAt((i) => Math.min(points.length - 1, Math.max(0, (i ?? points.length - 1) + step)));
        }}
      >
        {width > 0 && last && (
          <svg width={width} height={height} aria-hidden="true">
            {[0, 25, 50, 75, 100].map((v) => (
              <g key={v}>
                <line className="qk7d-grid" x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} />
                <text className="qk7d-axis" x={left - 6} y={y(v) + 3} textAnchor="end">{v}%</text>
              </g>
            ))}
            <text className="qk7d-axis" x={left} y={height - 6}>{clock(points[0].at)}</text>
            <text className="qk7d-axis" x={left + plotW} y={height - 6} textAnchor="end">{clock(last.at)}</text>
            {(['a', 'b'] as const).map((key) => (
              <g key={key} className={`qk7d-series-${key}`}>
                <path className="qk7d-area" d={points.every((p) => p[key] !== null) ? `${path(key)}L${x(points.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z` : ''} />
                <path className="qk7d-line" d={path(key)} pathLength={1} />
                {last[key] !== null && <circle className="qk7d-dot" cx={x(points.length - 1)} cy={y(last[key] as number)} r={4} />}
              </g>
            ))}
            <text className="qk7d-end" x={left + plotW + 8} y={aY + 3}>{aLabel} {show(last.a)}</text>
            <text className="qk7d-end" x={left + plotW + 8} y={bY + 3}>{bLabel} {show(last.b)}</text>
            {hover && (
              <g>
                <line className="qk7d-cross" x1={x(at!)} x2={x(at!)} y1={top} y2={top + plotH} />
                {hover.a !== null && <circle className="qk7d-dot qk7d-series-a" cx={x(at!)} cy={y(hover.a)} r={4} />}
                {hover.b !== null && <circle className="qk7d-dot qk7d-series-b" cx={x(at!)} cy={y(hover.b)} r={4} />}
              </g>
            )}
          </svg>
        )}
        {hover && (
          <div className="qk7d-tip" style={{ left: Math.min(Math.max(x(at!), 70), width - 70) }}>
            <span>{clock(hover.at)}</span>
            <b><i className="qk7d-key-a" />{aLabel} {show(hover.a)}</b>
            <b><i className="qk7d-key-b" />{bLabel} {show(hover.b)}</b>
          </div>
        )}
      </div>
      <p className="sr-only" aria-live="polite">{hover ? `${clock(hover.at)}: ${aLabel} ${show(hover.a)}, ${bLabel} ${show(hover.b)}` : ''}</p>
    </div>
  );
};
