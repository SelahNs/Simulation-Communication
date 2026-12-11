/**
 * Step 2 Chunk 5 (S2-09): Spectrum Waterfall (STFT Spectrogram, Hann Window)
 * High-DPI HTML5 Canvas spectrogram with labeled dB colour bar, axes with units
 * (Time ms, Frequency kHz, Magnitude dB), interactive hover readout, frame-size
 * & dynamic-range controls, and fc zoom toggle. Works for every modulation scheme.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { stft } from '../dsp/spectral';

export interface WaterfallCanvasProps {
  samples: Float64Array;
  fsHz: number;
  title: string;
  subtitle?: string;
  fcHz?: number;
  btHz?: number;
  heightPx?: number;
  testId?: string;
}

/** Perceptual dark-navy -> royal-blue -> teal -> amber -> bright-yellow colormap. */
function heatColorRgb(norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, norm));
  const stops: Array<[number, number, number, number]> = [
    [0.0, 12, 18, 42],
    [0.22, 24, 58, 128],
    [0.45, 16, 134, 152],
    [0.68, 222, 166, 36],
    [0.88, 245, 108, 32],
    [1.0, 255, 250, 205],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const s0 = stops[i];
    const s1 = stops[i + 1];
    if (t >= s0[0] && t <= s1[0]) {
      const u = (t - s0[0]) / Math.max(1e-9, s1[0] - s0[0]);
      return [
        Math.round(s0[1] + u * (s1[1] - s0[1])),
        Math.round(s0[2] + u * (s1[2] - s0[2])),
        Math.round(s0[3] + u * (s1[3] - s0[3])),
      ];
    }
  }
  return [255, 250, 205];
}

export function WaterfallCanvas({
  samples,
  fsHz,
  title,
  subtitle,
  fcHz,
  btHz,
  heightPx = 235,
  testId = 'waterfall-canvas',
}: WaterfallCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [widthPx, setWidthPx] = useState(760);

  const [frameSize, setFrameSize] = useState<256 | 512 | 1024>(512);
  const [dynRangeDb, setDynRangeDb] = useState<60 | 80 | 100>(80);
  const [zoomFc, setZoomFc] = useState<boolean>(Boolean(fcHz && fcHz > 0));
  const [hoverInfo, setHoverInfo] = useState<{
    tMs: number;
    fKhz: number;
    magDb: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 760;
      if (w > 120) setWidthPx(Math.floor(w));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Compute STFT with Hann window (75% overlap for crisp time-frequency tracks)
  const stftData = useMemo(() => {
    const effectiveFrame = Math.min(frameSize, Math.max(64, samples.length >= 256 ? frameSize : 128));
    const hop = Math.max(16, Math.floor(effectiveFrame / 4));
    // Cap input length at 32768 samples so UI remains instant across all presets
    const slice = samples.length > 32768 ? samples.subarray(0, 32768) : samples;
    const res = stft(slice, fsHz, {
      frameSize: effectiveFrame,
      hopSize: hop,
      windowType: 'hann',
    });

    // Determine visible frequency bin range
    const nyquistHz = fsHz / 2;
    let fMinHz = 0;
    let fMaxHz = nyquistHz;
    if (zoomFc && fcHz && fcHz > 0 && fcHz < nyquistHz) {
      const halfSpan = Math.max(
        (btHz ? btHz * 1.4 : fcHz * 0.35),
        Math.min(fcHz * 0.45, 28_000),
        6_000,
      );
      fMinHz = Math.max(0, fcHz - halfSpan);
      fMaxHz = Math.min(nyquistHz, fcHz + halfSpan);
    }

    let binMin = 0;
    let binMax = res.numBins - 1;
    for (let k = 0; k < res.numBins; k++) {
      if (res.fHz[k] <= fMinHz) binMin = k;
      if (res.fHz[k] <= fMaxHz) binMax = k;
    }
    if (binMax <= binMin + 2) {
      binMin = 0;
      binMax = res.numBins - 1;
    }

    // Peak dB in visible band for adaptive colour scale
    let maxDb = -120;
    for (let f = 0; f < res.numFrames; f++) {
      const row = res.magDbFrames[f];
      for (let k = binMin; k <= binMax; k++) {
        if (row[k] > maxDb) maxDb = row[k];
      }
    }
    if (!Number.isFinite(maxDb) || maxDb < -100) maxDb = 0;
    const topDb = Math.ceil(maxDb / 5) * 5;
    const floorDb = topDb - dynRangeDb;

    return {
      res,
      binMin,
      binMax,
      fMinKhz: res.fHz[binMin] / 1000,
      fMaxKhz: res.fHz[binMax] / 1000,
      tMinMs: (res.timesSec[0] ?? 0) * 1000,
      tMaxMs: (res.timesSec[res.numFrames - 1] ?? slice.length / fsHz) * 1000,
      topDb,
      floorDb,
    };
  }, [samples, fsHz, frameSize, dynRangeDb, zoomFc, fcHz, btHz]);

  const pad = { left: 58, right: 74, top: 14, bottom: 38 };
  const plotW = Math.max(60, widthPx - pad.left - pad.right);
  const plotH = Math.max(60, heightPx - pad.top - pad.bottom);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(widthPx * dpr);
    canvas.height = Math.round(heightPx * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, widthPx, heightPx);

    const { res, binMin, binMax, fMinKhz, fMaxKhz, tMinMs, tMaxMs, topDb, floorDb } = stftData;
    const numVisBins = Math.max(1, binMax - binMin + 1);
    const numFrames = Math.max(1, res.numFrames);
    const dbSpan = Math.max(1, topDb - floorDb);

    // Draw spectrogram pixels onto offscreen ImageData then blit smoothly into plot region
    const off = document.createElement('canvas');
    off.width = numFrames;
    off.height = numVisBins;
    const offCtx = off.getContext('2d');
    if (offCtx) {
      const img = offCtx.createImageData(numFrames, numVisBins);
      const data = img.data;
      for (let f = 0; f < numFrames; f++) {
        const frame = res.magDbFrames[f];
        for (let b = 0; b < numVisBins; b++) {
          const binIdx = binMin + b;
          const dbVal = frame[binIdx];
          const norm = (dbVal - floorDb) / dbSpan;
          const [r, g, bl] = heatColorRgb(norm);
          // y=0 at top corresponds to highest frequency (binMax)
          const py = numVisBins - 1 - b;
          const idx = (py * numFrames + f) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = bl;
          data[idx + 3] = 255;
        }
      }
      offCtx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, pad.left, pad.top, plotW, plotH);
    }

    // Optional fc dashed horizontal line and Carson / bandwidth bounds
    const fToY = (fKhzVal: number) =>
      pad.top + plotH * (1 - (fKhzVal - fMinKhz) / Math.max(1e-9, fMaxKhz - fMinKhz));

    if (fcHz && fcHz > 0) {
      const fcKhz = fcHz / 1000;
      if (fcKhz >= fMinKhz && fcKhz <= fMaxKhz) {
        const yFc = fToY(fcKhz);
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(pad.left, yFc);
        ctx.lineTo(pad.left + plotW, yFc);
        ctx.stroke();
        ctx.fillStyle = 'rgba(15,23,42,0.78)';
        ctx.fillRect(pad.left + 6, yFc - 15, 76, 14);
        ctx.fillStyle = '#F8FAFC';
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`fc ${fcKhz.toFixed(1)} kHz`, pad.left + 9, yFc - 4);
        ctx.restore();
      }
      if (btHz && btHz > 0) {
        const halfBtKhz = btHz / 2000;
        for (const edgeKhz of [fcKhz - halfBtKhz, fcKhz + halfBtKhz]) {
          if (edgeKhz > fMinKhz && edgeKhz < fMaxKhz) {
            const yE = fToY(edgeKhz);
            ctx.save();
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
            ctx.setLineDash([3, 3]);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(pad.left, yE);
            ctx.lineTo(pad.left + plotW, yE);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }

    // Plot border
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    // Y-axis ticks (Frequency kHz)
    ctx.fillStyle = '#475569';
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const yTicks = 5;
    for (let i = 0; i <= yTicks; i++) {
      const frac = i / yTicks;
      const y = pad.top + plotH * (1 - frac);
      const val = fMinKhz + frac * (fMaxKhz - fMinKhz);
      ctx.beginPath();
      ctx.moveTo(pad.left - 4, y);
      ctx.lineTo(pad.left, y);
      ctx.strokeStyle = '#94A3B8';
      ctx.stroke();
      ctx.fillText(val >= 100 ? val.toFixed(0) : val.toFixed(1), pad.left - 7, y);
    }

    // X-axis ticks (Time ms)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xTicks = 6;
    for (let i = 0; i <= xTicks; i++) {
      const frac = i / xTicks;
      const x = pad.left + frac * plotW;
      const val = tMinMs + frac * (tMaxMs - tMinMs);
      ctx.beginPath();
      ctx.moveTo(x, pad.top + plotH);
      ctx.lineTo(x, pad.top + plotH + 4);
      ctx.strokeStyle = '#94A3B8';
      ctx.stroke();
      ctx.fillText(val < 10 ? val.toFixed(2) : val.toFixed(1), x, pad.top + plotH + 6);
    }

    // Axis titles with units
    ctx.fillStyle = '#334155';
    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Time (ms)', pad.left + plotW / 2, heightPx - 3);

    ctx.save();
    ctx.translate(13, pad.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Frequency (kHz)', 0, 0);
    ctx.restore();

    // Right-hand labeled dB colour bar
    const barX = pad.left + plotW + 14;
    const barW = 14;
    for (let py = 0; py < plotH; py++) {
      const norm = 1 - py / Math.max(1, plotH - 1);
      const [r, g, b] = heatColorRgb(norm);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(barX, pad.top + py, barW, 1.5);
    }
    ctx.strokeStyle = '#94A3B8';
    ctx.strokeRect(barX, pad.top, barW, plotH);

    // dB colour bar ticks & unit label
    ctx.fillStyle = '#475569';
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const cbTicks = 4;
    for (let i = 0; i <= cbTicks; i++) {
      const frac = i / cbTicks;
      const y = pad.top + plotH * (1 - frac);
      const db = floorDb + frac * (topDb - floorDb);
      ctx.fillText(`${db.toFixed(0)}`, barX + barW + 4, y);
    }
    ctx.fillStyle = '#334155';
    ctx.font = '600 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('dB', barX + barW / 2, pad.top + plotH + 6);
  }, [stftData, widthPx, heightPx, plotW, plotH, pad.left, pad.top, fcHz, btHz]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    if (mx < pad.left || mx > pad.left + plotW || my < pad.top || my > pad.top + plotH) {
      setHoverInfo(null);
      return;
    }
    const { res, binMin, binMax } = stftData;
    const fx = (mx - pad.left) / plotW;
    const fy = 1 - (my - pad.top) / plotH;
    const frameIdx = Math.max(0, Math.min(res.numFrames - 1, Math.round(fx * (res.numFrames - 1))));
    const binIdx = Math.max(
      binMin,
      Math.min(binMax, Math.round(binMin + fy * (binMax - binMin))),
    );
    setHoverInfo({
      tMs: (res.timesSec[frameIdx] ?? 0) * 1000,
      fKhz: (res.fHz[binIdx] ?? 0) / 1000,
      magDb: res.magDbFrames[frameIdx]?.[binIdx] ?? -120,
    });
  };

  return (
    <div
      ref={containerRef}
      data-testid={testId}
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="px-3.5 py-2 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900">{title}</div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            {subtitle ??
              `STFT (Hann window, 75% overlap) · N_frame = ${stftData.res.frameSize} · ${stftData.res.numFrames} frames · df = ${(fsHz / stftData.res.frameSize).toFixed(0)} Hz`}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {hoverInfo && (
            <span className="font-mono tabular-nums bg-slate-100 text-slate-800 px-2 py-0.5 rounded border border-slate-200">
              t={hoverInfo.tMs.toFixed(2)} ms · f={hoverInfo.fKhz.toFixed(2)} kHz ·{' '}
              {hoverInfo.magDb.toFixed(1)} dB
            </span>
          )}
          <label className="inline-flex items-center gap-1 text-slate-600">
            <span>N:</span>
            <select
              value={frameSize}
              onChange={(e) => setFrameSize(Number(e.target.value) as 256 | 512 | 1024)}
              className="border border-slate-200 rounded px-1.5 py-0.5 bg-white text-slate-800 font-mono"
            >
              <option value={256}>256</option>
              <option value={512}>512</option>
              <option value={1024}>1024</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1 text-slate-600">
            <span>Range:</span>
            <select
              value={dynRangeDb}
              onChange={(e) => setDynRangeDb(Number(e.target.value) as 60 | 80 | 100)}
              className="border border-slate-200 rounded px-1.5 py-0.5 bg-white text-slate-800 font-mono"
            >
              <option value={60}>60 dB</option>
              <option value={80}>80 dB</option>
              <option value={100}>100 dB</option>
            </select>
          </label>
          {fcHz && fcHz > 0 && (
            <button
              type="button"
              onClick={() => setZoomFc((z) => !z)}
              className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-blue-700 font-medium"
            >
              {zoomFc ? 'Full Nyquist' : 'Zoom fc'}
            </button>
          )}
        </div>
      </div>

      <div className="p-1.5">
        <canvas
          ref={canvasRef}
          style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverInfo(null)}
          className="block cursor-crosshair"
        />
      </div>
    </div>
  );
}
