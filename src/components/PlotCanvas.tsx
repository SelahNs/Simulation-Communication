/**
 * High-DPI HTML5 Canvas scientific plotter for ECEG-3174.
 * Supports multi-trace line/stem/scatter plots, labeled axes with units,
 * markers, legend, and interactive hover crosshair.
 */

import { useEffect, useRef, useState } from 'react';

export interface PlotSeries {
  label: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  color: string;
  dashed?: boolean;
  lineWidth?: number;
  mode?: 'line' | 'stem' | 'scatter';
}

export interface PlotMarker {
  axis: 'x' | 'y';
  value: number;
  label: string;
  color?: string;
}

interface PlotCanvasProps {
  title: string;
  subtitle?: string;
  xLabel: string;
  yLabel: string;
  series: PlotSeries[];
  markers?: PlotMarker[];
  xRange?: [number, number];
  yRange?: [number, number];
  heightPx?: number;
  testId?: string;
}

const PAD_LEFT = 72;
const PAD_RIGHT = 18;
const PAD_TOP = 16;
const PAD_BOTTOM = 42;

function formatTick(val: number, span: number): string {
  if (!Number.isFinite(val)) return '0';
  if (Math.abs(val) < 1e-12) return '0';
  const absSpan = Math.abs(span);
  if (absSpan >= 1000 || Math.abs(val) >= 10000) {
    return val.toFixed(0);
  }
  if (absSpan >= 10) return val.toFixed(1);
  if (absSpan >= 1) return val.toFixed(2);
  if (absSpan >= 0.05) return val.toFixed(3);
  return val.toExponential(1);
}

function niceBounds(minVal: number, maxVal: number, padFraction: number = 0.08): [number, number] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [-1, 1];
  if (minVal === maxVal) {
    const delta = minVal === 0 ? 1 : Math.abs(minVal) * 0.2;
    return [minVal - delta, maxVal + delta];
  }
  const span = maxVal - minVal;
  return [minVal - span * padFraction, maxVal + span * padFraction];
}

export function PlotCanvas({
  title,
  subtitle,
  xLabel,
  yLabel,
  series,
  markers = [],
  xRange,
  yRange,
  heightPx = 250,
  testId,
}: PlotCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [widthPx, setWidthPx] = useState<number>(640);
  const [hoverCoord, setHoverCoord] = useState<{ x: number; y: number } | null>(null);

  // Track container width cleanly
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(280, Math.floor(el.clientWidth));
      setWidthPx(next);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute data bounds
  let xMin = xRange ? xRange[0] : Infinity;
  let xMax = xRange ? xRange[1] : -Infinity;
  let yMin = yRange ? yRange[0] : Infinity;
  let yMax = yRange ? yRange[1] : -Infinity;

  if (!xRange || !yRange) {
    for (const s of series) {
      const n = Math.min(s.x.length, s.y.length);
      for (let i = 0; i < n; i++) {
        const xv = s.x[i];
        const yv = s.y[i];
        if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
        if (!xRange) {
          if (xv < xMin) xMin = xv;
          if (xv > xMax) xMax = xv;
        }
        if (!yRange) {
          if (yv < yMin) yMin = yv;
          if (yv > yMax) yMax = yv;
        }
      }
    }
  }

  if (!xRange) {
    [xMin, xMax] = Number.isFinite(xMin) ? niceBounds(xMin, xMax, 0.0) : [0, 1];
  }
  if (!yRange) {
    [yMin, yMax] = Number.isFinite(yMin) ? niceBounds(yMin, yMax, 0.1) : [-1, 1];
  }

  const plotW = Math.max(10, widthPx - PAD_LEFT - PAD_RIGHT);
  const plotH = Math.max(10, heightPx - PAD_TOP - PAD_BOTTOM);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(widthPx * dpr);
    canvas.height = Math.round(heightPx * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Clear canvas
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, widthPx, heightPx);

    const xSpan = xMax - xMin || 1;
    const ySpan = yMax - yMin || 1;
    const mapX = (xv: number) => PAD_LEFT + ((xv - xMin) / xSpan) * plotW;
    const mapY = (yv: number) => PAD_TOP + (1 - (yv - yMin) / ySpan) * plotH;

    // Grid lines
    const xTicks = 6;
    const yTicks = 5;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.font = '11px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillStyle = '#475569';

    // Vertical grid + X ticks
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= xTicks; i++) {
      const frac = i / xTicks;
      const xv = xMin + frac * xSpan;
      const px = Math.round(PAD_LEFT + frac * plotW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, PAD_TOP);
      ctx.lineTo(px, PAD_TOP + plotH);
      ctx.stroke();
      ctx.fillText(formatTick(xv, xSpan), px, PAD_TOP + plotH + 6);
    }

    // Horizontal grid + Y ticks
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= yTicks; i++) {
      const frac = i / yTicks;
      const yv = yMin + (1 - frac) * ySpan;
      const py = Math.round(PAD_TOP + frac * plotH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, py);
      ctx.lineTo(PAD_LEFT + plotW, py);
      ctx.stroke();
      ctx.fillText(formatTick(yv, ySpan), PAD_LEFT - 8, py);
    }

    // Zero reference axes if inside range
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1;
    if (yMin < 0 && yMax > 0) {
      const py0 = Math.round(mapY(0)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, py0);
      ctx.lineTo(PAD_LEFT + plotW, py0);
      ctx.stroke();
    }
    if (xMin < 0 && xMax > 0) {
      const px0 = Math.round(mapX(0)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px0, PAD_TOP);
      ctx.lineTo(px0, PAD_TOP + plotH);
      ctx.stroke();
    }

    // Clip plot area for series and markers
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD_LEFT, PAD_TOP, plotW, plotH);
    ctx.clip();

    // Draw markers with automatic label collision staggering
    const placedXLabels: Array<{ x0: number; x1: number; row: number }> = [];
    for (const m of markers) {
      ctx.save();
      ctx.strokeStyle = m.color ?? '#D97706';
      ctx.fillStyle = m.color ?? '#B45309';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';

      if (m.axis === 'x' && m.value >= xMin && m.value <= xMax) {
        const px = mapX(m.value);
        ctx.beginPath();
        ctx.moveTo(px, PAD_TOP);
        ctx.lineTo(px, PAD_TOP + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        const textW = ctx.measureText(m.label).width;
        const alignRight = px + 4 + textW > PAD_LEFT + plotW - 4;
        const tx = alignRight ? px - 4 : px + 4;
        const x0 = alignRight ? tx - textW - 2 : tx - 2;
        const x1 = alignRight ? tx + 2 : tx + textW + 2;

        let row = 0;
        while (
          row < 4 &&
          placedXLabels.some((b) => b.row === row && !(x1 < b.x0 - 4 || x0 > b.x1 + 4))
        ) {
          row++;
        }
        placedXLabels.push({ x0, x1, row });

        const ty = PAD_TOP + 4 + row * 14;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.fillRect(x0, ty - 1, x1 - x0, 12);
        ctx.fillStyle = m.color ?? '#B45309';
        ctx.textAlign = alignRight ? 'right' : 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(m.label, tx, ty);
      } else if (m.axis === 'y' && m.value >= yMin && m.value <= yMax) {
        const py = mapY(m.value);
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, py);
        ctx.lineTo(PAD_LEFT + plotW, py);
        ctx.stroke();
        ctx.setLineDash([]);

        const textW = ctx.measureText(m.label).width;
        const rx = PAD_LEFT + plotW - 4;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.fillRect(rx - textW - 3, py - 13, textW + 5, 12);
        ctx.fillStyle = m.color ?? '#B45309';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(m.label, rx, py - 2);
      }
      ctx.restore();
    }

    // Draw data series
    for (const s of series) {
      const n = Math.min(s.x.length, s.y.length);
      if (n === 0) continue;

      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.lineWidth ?? 1.6;
      if (s.dashed) ctx.setLineDash([5, 4]);

      const mode = s.mode ?? 'line';
      if (mode === 'stem') {
        const baseY = mapY(Math.max(yMin, Math.min(yMax, 0)));
        for (let i = 0; i < n; i++) {
          const px = mapX(s.x[i]);
          const py = mapY(s.y[i]);
          ctx.beginPath();
          ctx.moveTo(px, baseY);
          ctx.lineTo(px, py);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(px, py, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (mode === 'scatter') {
        for (let i = 0; i < n; i++) {
          const px = mapX(s.x[i]);
          const py = mapY(s.y[i]);
          ctx.beginPath();
          ctx.arc(px, py, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Peak-preserving min/max decimation when dense to avoid visual aliasing
        const maxBuckets = Math.floor(plotW * 2);
        ctx.beginPath();
        if (n <= maxBuckets) {
          let started = false;
          for (let i = 0; i < n; i++) {
            const xv = s.x[i];
            const yv = s.y[i];
            if (!Number.isFinite(xv) || !Number.isFinite(yv)) {
              started = false;
              continue;
            }
            const px = mapX(xv);
            const py = mapY(yv);
            if (!started) {
              ctx.moveTo(px, py);
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
          }
        } else {
          const buckets = Math.floor(plotW);
          const step = n / buckets;
          let started = false;
          for (let b = 0; b < buckets; b++) {
            const start = Math.floor(b * step);
            const end = Math.min(n, Math.floor((b + 1) * step));
            if (start >= end) continue;
            let lo = Infinity;
            let hi = -Infinity;
            let xMid = s.x[start];
            for (let i = start; i < end; i++) {
              const yv = s.y[i];
              if (yv < lo) lo = yv;
              if (yv > hi) hi = yv;
            }
            xMid = s.x[Math.floor((start + end) / 2)];
            const px = mapX(xMid);
            const pyHi = mapY(hi);
            const pyLo = mapY(lo);
            if (!started) {
              ctx.moveTo(px, pyHi);
              started = true;
            } else {
              ctx.lineTo(px, pyHi);
            }
            if (Math.abs(pyLo - pyHi) > 0.5) {
              ctx.lineTo(px, pyLo);
            }
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // Hover crosshair
    if (hoverCoord) {
      const hx = mapX(hoverCoord.x);
      const hy = mapY(hoverCoord.y);
      ctx.save();
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, PAD_TOP);
      ctx.lineTo(hx, PAD_TOP + plotH);
      ctx.moveTo(PAD_LEFT, hy);
      ctx.lineTo(PAD_LEFT + plotW, hy);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    // Plot frame border
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD_LEFT + 0.5, PAD_TOP + 0.5, plotW, plotH);

    // Axis titles
    ctx.fillStyle = '#0F172A';
    ctx.font = '500 11px "IBM Plex Sans", ui-sans-serif, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(xLabel, PAD_LEFT + plotW / 2, heightPx - 4);

    ctx.save();
    ctx.translate(14, PAD_TOP + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }, [widthPx, heightPx, plotW, plotH, series, markers, xMin, xMax, yMin, yMax, xLabel, yLabel, hoverCoord]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    if (mx < PAD_LEFT || mx > PAD_LEFT + plotW || my < PAD_TOP || my > PAD_TOP + plotH) {
      setHoverCoord(null);
      return;
    }
    const xVal = xMin + ((mx - PAD_LEFT) / plotW) * (xMax - xMin);
    const yVal = yMin + (1 - (my - PAD_TOP) / plotH) * (yMax - yMin);
    setHoverCoord({ x: xVal, y: yVal });
  };

  return (
    <div ref={containerRef} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      {/* Header bar with title, subtitle, legend, and crosshair readout */}
      <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 truncate">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 truncate">{subtitle}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          {/* Legend */}
          {series.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {series.map((s) => (
                <div key={s.label} className="flex items-center gap-1.5 text-slate-700">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3.5 h-0.5"
                    style={{
                      backgroundColor: s.dashed ? 'transparent' : s.color,
                      borderTop: s.dashed ? `2px dashed ${s.color}` : undefined,
                    }}
                  />
                  <span>{s.label}</span>
                </div>
              ))}
            </div>
          )}

          {/* Hover coordinate HUD */}
          {hoverCoord && (
            <span className="font-mono tabular-nums text-[11px] text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
              x={formatTick(hoverCoord.x, xMax - xMin)}, y={formatTick(hoverCoord.y, yMax - yMin)}
            </span>
          )}
        </div>
      </div>

      {/* Canvas */}
      <div className="px-1 py-1">
        <canvas
          ref={canvasRef}
          data-testid={testId}
          style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
          className="block cursor-crosshair select-none"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverCoord(null)}
        />
      </div>
    </div>
  );
}
