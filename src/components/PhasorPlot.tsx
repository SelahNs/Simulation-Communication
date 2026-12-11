/**
 * Phasor & Complex-Envelope I-Q View for ECEG-3174 (Chunks 3a + 3b):
 * - Panel 1: Complex-envelope trajectory s_tilde(t) = I(t) + j Q(t) in the I-Q plane
 *   - AM / Square-Law / Switching / DSB-SC: stays on real I-axis (shows origin crossing when mu > 1 or DSB-SC)
 *   - SSB tone: circular constant-envelope trajectory (Q != 0)
 *   - VSB: elliptical trajectory (shifted along +I when carrier injected)
 * - Panel 2: Co-rotating Carrier + USB (+fm) + LSB (-fm) phasors using actual measured
 *   carrier, USB, and LSB amplitudes so SSB single-phasor rotation, SSB imbalance leakage,
 *   and VSB asymmetric sidebands are directly visible.
 */

import { useEffect, useRef, useState } from 'react';
import type { AngleModScheme } from '../dsp/angleModulators';
import type { ModScheme } from '../dsp/modulators';

interface PhasorPlotProps {
  scheme: ModScheme | AngleModScheme;
  iEnv: Float64Array;
  qEnv: Float64Array;
  carrierAmpV: number;
  usbAmpV: number;
  lsbAmpV: number;
}

export function PhasorPlot({
  scheme,
  iEnv,
  qEnv,
  carrierAmpV,
  usbAmpV,
  lsbAmpV,
}: PhasorPlotProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phaseDeg, setPhaseDeg] = useState<number>(45);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = 560;
    const height = 250;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    // Compute symmetric scale from actual I/Q trajectory and carrier+sideband phasor lengths
    let maxExtent = Math.max(0.5, carrierAmpV + usbAmpV + lsbAmpV);
    const stride = Math.max(1, Math.floor(iEnv.length / 600));
    let maxAbsQ = 0;
    let hasNegativeI = false;
    for (let k = 0; k < iEnv.length; k += stride) {
      const r = Math.hypot(iEnv[k], qEnv[k]);
      if (r > maxExtent) maxExtent = r;
      if (Math.abs(qEnv[k]) > maxAbsQ) maxAbsQ = Math.abs(qEnv[k]);
      if (iEnv[k] < -1e-4) hasNegativeI = true;
    }
    maxExtent *= 1.18;

    const panels = [
      { cx: 140, cy: 132, radius: 92, title: 'Complex Envelope I-Q Plane' },
      { cx: 420, cy: 132, radius: 92, title: 'Carrier + USB / LSB Phasors' },
    ];

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(280.5, 10);
    ctx.lineTo(280.5, height - 10);
    ctx.stroke();

    const drawAxes = (cx: number, cy: number, radius: number, title: string) => {
      ctx.save();
      ctx.fillStyle = '#0F172A';
      ctx.font = '600 11px "IBM Plex Sans", ui-sans-serif, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(title, cx, 8);

      ctx.strokeStyle = '#F1F5F9';
      ctx.lineWidth = 1;
      for (const f of [0.5, 1.0]) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * f, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.strokeStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(cx - radius - 8, cy);
      ctx.lineTo(cx + radius + 8, cy);
      ctx.moveTo(cx, cy - radius - 8);
      ctx.lineTo(cx, cy + radius + 8);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('+I', cx + radius + 10, cy);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('+Q', cx, cy - radius - 9);
      ctx.restore();
    };

    const drawArrow = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      color: string,
      lineWidth: number = 2,
      dashed: boolean = false,
    ) => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (len < 1.5) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = lineWidth;
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);

      const headLen = Math.min(8, len * 0.4);
      const ang = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - headLen * Math.cos(ang - 0.45), y1 - headLen * Math.sin(ang - 0.45));
      ctx.lineTo(x1 - headLen * Math.cos(ang + 0.45), y1 - headLen * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    // Panel 1: Complex Envelope I-Q trajectory
    const p1 = panels[0];
    drawAxes(p1.cx, p1.cy, p1.radius, p1.title);
    const scale1 = p1.radius / maxExtent;

    ctx.save();
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let started = false;
    for (let k = 0; k < iEnv.length; k += stride) {
      const px = p1.cx + iEnv[k] * scale1;
      const py = p1.cy - qEnv[k] * scale1;
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();

    const isAngleScheme = scheme === 'fm' || scheme === 'pm';
    const isComplexQuadrature = maxAbsQ > maxExtent * 0.03;
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    if (isAngleScheme) {
      ctx.fillStyle = '#1D4ED8';
      ctx.fillText(
        'Constant-envelope arc/circle (abs = Ac)',
        p1.cx,
        p1.cy + p1.radius + 8,
      );
    } else if (isComplexQuadrature) {
      ctx.fillStyle = '#1D4ED8';
      ctx.fillText(
        scheme === 'ssb'
          ? 'Quadrature Q != 0 (SSB rotating locus)'
          : 'Quadrature Q != 0 (VSB asymmetric locus)',
        p1.cx,
        p1.cy + p1.radius + 8,
      );
    } else if (hasNegativeI) {
      ctx.fillStyle = '#DC2626';
      ctx.beginPath();
      ctx.arc(p1.cx, p1.cy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText('Origin crossing (180 deg flip)', p1.cx, p1.cy + p1.radius + 8);
    } else {
      ctx.fillStyle = '#059669';
      ctx.fillText('Stays in I > 0 (no phase flip)', p1.cx, p1.cy + p1.radius + 8);
    }

    const sampleIdx = Math.min(
      iEnv.length - 1,
      Math.max(0, Math.floor((phaseDeg / 360) * Math.min(iEnv.length - 1, Math.max(1, iEnv.length)))),
    );
    if (iEnv.length > 0) {
      const curX = p1.cx + iEnv[sampleIdx] * scale1;
      const curY = p1.cy - qEnv[sampleIdx] * scale1;
      drawArrow(p1.cx, p1.cy, curX, curY, '#D97706', 2);
    }
    ctx.restore();

    // Panel 2: Rotating Carrier + USB (+theta) + LSB (-theta) phasors
    const p2 = panels[1];
    drawAxes(p2.cx, p2.cy, p2.radius, p2.title);
    const thetaRad = (phaseDeg * Math.PI) / 180;
    const scale2 = p2.radius / maxExtent;

    const carrTipX = p2.cx + carrierAmpV * scale2;
    const carrTipY = p2.cy;
    if (carrierAmpV > 1e-4) {
      drawArrow(p2.cx, p2.cy, carrTipX, carrTipY, '#1D4ED8', 2.4);
    }

    // USB vector (+theta, teal) and LSB vector (-theta, purple; inverted sign J_{-1} = -J_1 for FM/PM)
    const lsbSign = isAngleScheme ? -1 : 1;
    const usbTipX = carrTipX + usbAmpV * Math.cos(thetaRad) * scale2;
    const usbTipY = carrTipY - usbAmpV * Math.sin(thetaRad) * scale2;
    if (usbAmpV > 1e-4) {
      drawArrow(carrTipX, carrTipY, usbTipX, usbTipY, '#0D9488', 2);
    }

    const lsbTipX = usbTipX + lsbSign * lsbAmpV * Math.cos(-thetaRad) * scale2;
    const lsbTipY = usbTipY - lsbSign * lsbAmpV * Math.sin(-thetaRad) * scale2;
    if (lsbAmpV > 1e-4) {
      drawArrow(usbTipX, usbTipY, lsbTipX, lsbTipY, '#7C3AED', 2);
    }

    // Resultant vector (amber dashed)
    drawArrow(p2.cx, p2.cy, lsbTipX, lsbTipY, '#D97706', 2.2, true);

    const resI = carrierAmpV + (usbAmpV + lsbSign * lsbAmpV) * Math.cos(thetaRad);
    const resQ = (usbAmpV - lsbSign * lsbAmpV) * Math.sin(thetaRad);
    const resMag = Math.hypot(resI, resQ);
    ctx.fillStyle = '#475569';
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(
      isAngleScheme
        ? `1st-order NBFM sum: I=${resI.toFixed(2)}, Q=${resQ.toFixed(2)} (90 deg)`
        : `abs(R) = ${resMag.toFixed(2)} V (I=${resI.toFixed(2)}, Q=${resQ.toFixed(2)})`,
      p2.cx,
      p2.cy + p2.radius + 8,
    );
  }, [scheme, iEnv, qEnv, carrierAmpV, usbAmpV, lsbAmpV, phaseDeg]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Phasor &amp; Complex-Envelope I-Q View
          </h3>
          <p className="text-xs text-slate-500">
            Co-rotating carrier frame · Blue: Carrier · Teal: USB (+fm) · Purple: LSB (-fm) · Amber:
            Resultant
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="phasor-angle" className="text-slate-600 font-medium">
            Phase 2 pi fm t:
          </label>
          <input
            id="phasor-angle"
            type="range"
            min={0}
            max={360}
            step={5}
            value={phaseDeg}
            onChange={(e) => setPhaseDeg(Number(e.target.value))}
            className="w-28 accent-blue-600"
          />
          <span className="font-mono tabular-nums text-slate-900 w-12 text-right">
            {phaseDeg} deg
          </span>
        </div>
      </div>

      <div className="p-2 flex justify-center overflow-x-auto">
        <canvas
          ref={canvasRef}
          data-testid="plot-phasor-iq"
          style={{ width: '560px', height: '250px' }}
          className="block max-w-full"
        />
      </div>
    </div>
  );
}
