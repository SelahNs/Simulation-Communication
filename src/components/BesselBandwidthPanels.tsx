/**
 * Step 2 Chunk 2 Interactive Explorer Views (S2-03 Bessel, S2-04 Narrowband FM/PM, S2-05 Bandwidth):
 * Rendered inside AngleLabDeck when Tx scheme is FM or PM.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { AngleModulatedSignalResult } from '../dsp/angleModulators';
import {
  besselJ,
  computeBesselSpectrum,
  computeFmBroadcastEfficiency,
  computeFmVsPmBandwidthSweep,
  computeN98Table,
  evaluateNarrowbandVsExact,
  evaluateSpecialMessageSpectra,
  J0_CARRIER_NULLS_THEORY,
  measureOccupiedBandwidth98,
} from '../dsp/besselBandwidth';
import { computeSpectrum } from '../dsp/fft';
import { PlotCanvas, type PlotMarker } from './PlotCanvas';

interface SharedAngleExplorerProps {
  messageSamples: Float64Array;
  tSec: Float64Array;
  wEstHz: number;
  fFundamentalHz: number;
  angleResult: AngleModulatedSignalResult;
  displayLen: number;
  onSetToneBeta?: (beta: number) => void;
}

/** Side-by-side canvas comparing AM (in-phase sidebands) vs NBFM (quadrature 90 deg sidebands). */
function NbfmVsAmPhasorCanvas({ beta }: { beta: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phaseDeg, setPhaseDeg] = useState<number>(60);
  const clampedBeta = Math.min(1.5, Math.max(0.05, beta));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = 560;
    const height = 240;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(280.5, 10);
    ctx.lineTo(280.5, height - 10);
    ctx.stroke();

    const drawArrow = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      color: string,
      lw = 2,
      dashed = false,
    ) => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (len < 1.5) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = lw;
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      const head = Math.min(7, len * 0.4);
      const ang = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - head * Math.cos(ang - 0.45), y1 - head * Math.sin(ang - 0.45));
      ctx.lineTo(x1 - head * Math.cos(ang + 0.45), y1 - head * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawFrame = (cx: number, cy: number, r: number, title: string) => {
      ctx.save();
      ctx.fillStyle = '#0F172A';
      ctx.font = '600 11px "IBM Plex Sans", ui-sans-serif, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(title, cx, 8);

      ctx.strokeStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.6, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(cx - r, cy);
      ctx.lineTo(cx + r, cy);
      ctx.moveTo(cx, cy - r * 0.82);
      ctx.lineTo(cx, cy + r * 0.82);
      ctx.stroke();
      ctx.restore();
    };

    const theta = (phaseDeg * Math.PI) / 180;
    const scale = 52; // 1.0 V carrier = 52 px
    const sb = 0.5 * clampedBeta; // mu = beta for fair comparison

    // Left: AM (USB +theta, LSB -theta => sum is purely along +I, in-phase with carrier)
    const lx = 110;
    const ly = 126;
    drawFrame(lx + 20, ly, 92, `Conventional AM (mu = ${clampedBeta.toFixed(2)})`);
    const amCarrX = lx + 1.0 * scale;
    const amCarrY = ly;
    drawArrow(lx, ly, amCarrX, amCarrY, '#1D4ED8', 2.4);
    const amUsbX = amCarrX + sb * Math.cos(theta) * scale;
    const amUsbY = amCarrY - sb * Math.sin(theta) * scale;
    drawArrow(amCarrX, amCarrY, amUsbX, amUsbY, '#0D9488', 1.8);
    const amLsbX = amUsbX + sb * Math.cos(-theta) * scale;
    const amLsbY = amUsbY - sb * Math.sin(-theta) * scale;
    drawArrow(amUsbX, amUsbY, amLsbX, amLsbY, '#7C3AED', 1.8);
    drawArrow(lx, ly, amLsbX, amLsbY, '#D97706', 2.1, true);
    ctx.fillStyle = '#475569';
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      `In-phase sum: |R|=${(1 + clampedBeta * Math.cos(theta)).toFixed(2)}, phi=0.0 deg`,
      140,
      216,
    );

    // Right: NBFM (USB +theta, LSB inverted sign -theta => sum is along Q, 90 deg to carrier)
    const rx = 390;
    const ry = 126;
    drawFrame(rx + 20, ry, 92, `Narrowband FM (beta = ${clampedBeta.toFixed(2)})`);
    const fmCarrX = rx + 1.0 * scale;
    const fmCarrY = ry;
    drawArrow(rx, ry, fmCarrX, fmCarrY, '#1D4ED8', 2.4);
    const fmUsbX = fmCarrX + sb * Math.cos(theta) * scale;
    const fmUsbY = fmCarrY - sb * Math.sin(theta) * scale;
    drawArrow(fmCarrX, fmCarrY, fmUsbX, fmUsbY, '#0D9488', 1.8);
    const fmLsbX = fmUsbX - sb * Math.cos(-theta) * scale;
    const fmLsbY = fmUsbY + sb * Math.sin(-theta) * scale;
    drawArrow(fmUsbX, fmUsbY, fmLsbX, fmLsbY, '#7C3AED', 1.8);
    drawArrow(rx, ry, fmLsbX, fmLsbY, '#D97706', 2.1, true);
    const fmQ = clampedBeta * Math.sin(theta);
    const fmMag = Math.hypot(1, fmQ);
    const fmAngDeg = (Math.atan2(fmQ, 1) * 180) / Math.PI;
    ctx.fillStyle = '#475569';
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      `Quadrature (90 deg): |R|=${fmMag.toFixed(2)}, phi=${fmAngDeg.toFixed(1)} deg`,
      420,
      216,
    );
  }, [clampedBeta, phaseDeg]);

  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
      <div className="px-3 py-2 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div>
          <span className="font-semibold text-slate-900">Phasor Comparison: AM vs NBFM</span>
          <span className="text-slate-500 ml-2">
            Blue: Carrier · Teal: USB · Purple: LSB (inverted in NBFM) · Amber: Resultant
          </span>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="nbfm-phasor-angle" className="text-slate-600">
            2 pi fm t:
          </label>
          <input
            id="nbfm-phasor-angle"
            type="range"
            min={0}
            max={360}
            step={5}
            value={phaseDeg}
            onChange={(e) => setPhaseDeg(Number(e.target.value))}
            className="w-24 accent-blue-600"
          />
          <span className="font-mono tabular-nums w-12 text-right">{phaseDeg} deg</span>
        </div>
      </div>
      <div className="p-2 flex justify-center overflow-x-auto">
        <canvas
          ref={canvasRef}
          data-testid="plot-nbfm-vs-am-phasor"
          style={{ width: '560px', height: '240px' }}
          className="block max-w-full"
        />
      </div>
    </div>
  );
}

/** S2-03: Bessel Explorer View */
export function BesselExplorerView({
  fFundamentalHz,
  angleResult,
  onSetToneBeta,
}: SharedAngleExplorerProps) {
  const { fsHz, fcHz, samples, metrics } = angleResult;
  const activeBeta =
    metrics.scheme === 'fm'
      ? (metrics.betaF ?? metrics.peakPhaseDevRad)
      : (metrics.betaP ?? metrics.peakPhaseDevRad);
  const fmRef = Math.max(10, fFundamentalHz);

  const besselSummary = useMemo(
    () => computeBesselSpectrum(activeBeta, metrics.acV, fcHz, fmRef),
    [activeBeta, metrics.acV, fcHz, fmRef],
  );

  // Overlay simulated spectrum with theoretical Bessel impulse stems Ac |Jn(beta)|
  const overlayData = useMemo(() => {
    const spec = computeSpectrum(samples, fsHz, {
      windowType: 'hann',
      oneSided: true,
      minFftSize: 32768,
      scaling: 'amplitude',
    });
    const maxOrder = Math.max(6, Math.ceil(activeBeta + 5));
    const halfSpan = Math.min(fcHz * 0.9, (maxOrder + 1.5) * fmRef);

    const fSim: number[] = [];
    const mSim: number[] = [];
    for (let i = 0; i < spec.fHz.length; i++) {
      const f = spec.fHz[i];
      if (f >= Math.max(0, fcHz - halfSpan) && f <= fcHz + halfSpan) {
        fSim.push(f / 1000);
        mSim.push(spec.magnitude[i]);
      }
    }

    // Build stem-like polyline [f, 0] -> [f, Ac|Jn|] -> [f, 0] for each Bessel line
    const fStem: number[] = [];
    const mStem: number[] = [];
    for (const line of besselSummary.lines) {
      if (line.freqHz >= Math.max(0, fcHz - halfSpan) && line.freqHz <= fcHz + halfSpan) {
        const fk = line.freqHz / 1000;
        fStem.push(fk, fk, fk);
        mStem.push(0, line.ampOneSidedV, 0);
      }
    }

    const markers: PlotMarker[] = [
      {
        axis: 'x',
        value: fcHz / 1000,
        label: `fc: Ac|J0|=${besselSummary.carrierAmpV.toFixed(2)} V`,
        color: '#1D4ED8',
      },
      {
        axis: 'x',
        value: (fcHz - besselSummary.n98Exact * fmRef) / 1000,
        label: `-N98 (-${besselSummary.n98Exact} fm)`,
        color: '#059669',
      },
      {
        axis: 'x',
        value: (fcHz + besselSummary.n98Exact * fmRef) / 1000,
        label: `+N98 (+${besselSummary.n98Exact} fm)`,
        color: '#059669',
      },
    ];

    return {
      fSim: new Float64Array(fSim),
      mSim: new Float64Array(mSim),
      fStem: new Float64Array(fStem),
      mStem: new Float64Array(mStem),
      markers,
    };
  }, [samples, fsHz, fcHz, fmRef, activeBeta, besselSummary]);

  // J0(beta), J1(beta), J2(beta) vs beta curve with carrier-null markers
  const besselCurveData = useMemo(() => {
    const pts = 201;
    const maxB = 10;
    const x = new Float64Array(pts);
    const j0 = new Float64Array(pts);
    const j1 = new Float64Array(pts);
    const j2 = new Float64Array(pts);
    for (let i = 0; i < pts; i++) {
      const b = (maxB * i) / (pts - 1);
      x[i] = b;
      j0[i] = besselJ(0, b);
      j1[i] = besselJ(1, b);
      j2[i] = besselJ(2, b);
    }
    const markers: PlotMarker[] = [
      { axis: 'x', value: J0_CARRIER_NULLS_THEORY[0], label: 'Null 2.405', color: '#DC2626' },
      { axis: 'x', value: J0_CARRIER_NULLS_THEORY[1], label: 'Null 5.520', color: '#DC2626' },
      { axis: 'x', value: J0_CARRIER_NULLS_THEORY[2], label: 'Null 8.654', color: '#DC2626' },
      ...(activeBeta <= maxB
        ? [{ axis: 'x' as const, value: activeBeta, label: `beta=${activeBeta.toFixed(2)}`, color: '#1D4ED8' }]
        : []),
    ];
    return { x, j0, j1, j2, markers };
  }, [activeBeta]);

  const n98Rows = useMemo(() => computeN98Table([0.5, 1, 2, 5, 10]), []);
  const positiveLines = useMemo(
    () => besselSummary.lines.filter((l) => l.n >= 0 && l.n <= Math.min(8, Math.max(4, besselSummary.n98Exact + 1))),
    [besselSummary],
  );

  return (
    <div className="space-y-3" data-testid="bessel-explorer-view">
      {/* Carrier-null jump controls & live power summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-slate-600 font-medium">Jump to J0 carrier null:</span>
          {[2.405, 5.52, 8.654].map((nullBeta) => (
            <button
              key={nullBeta}
              type="button"
              onClick={() => onSetToneBeta?.(nullBeta)}
              disabled={!onSetToneBeta}
              className="px-2 py-1 rounded border border-red-200 bg-red-50/70 text-red-800 font-mono text-[11px] hover:bg-red-100 disabled:opacity-50"
            >
              beta = {nullBeta.toFixed(3)}
            </button>
          ))}
          <button
            type="button"
            onClick={() => onSetToneBeta?.(0.2)}
            disabled={!onSetToneBeta}
            className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 font-mono text-[11px] hover:bg-slate-50"
          >
            NB (0.2)
          </button>
        </div>
        <div className="font-mono tabular-nums text-slate-700">
          sum Jn^2 = <strong>{besselSummary.sumJnSquared.toFixed(6)}</strong> · Carrier:{' '}
          <strong>{besselSummary.carrierPowerPct.toFixed(2)}%</strong> · N98 ={' '}
          <strong>{besselSummary.n98Exact}</strong> (floor+1 = {besselSummary.nFloorPlus1})
        </div>
      </div>

      {/* Simulated Spectrum + Theoretical Ac|Jn(beta)| Overlay */}
      <PlotCanvas
        testId="plot-bessel-overlay"
        title={`Simulated Spectrum vs Theoretical Bessel Lines Ac |Jn(beta = ${activeBeta.toFixed(2)})|`}
        subtitle={`Amber stems = Ac |Jn(beta)| · Blue = simulated FFT · N98 holds ${besselSummary.powerInsideN98Pct.toFixed(2)}% of total power Ps = ${besselSummary.psTheoryWatt.toFixed(2)} W`}
        xLabel="Frequency (kHz)"
        yLabel="One-sided Peak (V)"
        series={[
          {
            label: 'Simulated |S(f)|',
            x: overlayData.fSim,
            y: overlayData.mSim,
            color: '#1D4ED8',
            lineWidth: 1.5,
          },
          {
            label: 'Theory Ac |Jn(beta)|',
            x: overlayData.fStem,
            y: overlayData.mStem,
            color: '#D97706',
            lineWidth: 2.0,
            dashed: true,
          },
        ]}
        markers={overlayData.markers}
        heightPx={225}
      />

      {/* J0, J1, J2 vs beta with carrier-null markers */}
      <PlotCanvas
        testId="plot-bessel-curves"
        title="Bessel Functions J0(beta), J1(beta), J2(beta) & Carrier Nulls"
        subtitle="Carrier component Ac J0(beta) vanishes at beta = 2.405, 5.520, 8.654 (total power Ps = Ac^2/2 stays constant in sidebands)"
        xLabel="Modulation Index beta"
        yLabel="Jn(beta)"
        series={[
          { label: 'J0(beta) [carrier]', x: besselCurveData.x, y: besselCurveData.j0, color: '#1D4ED8', lineWidth: 1.9 },
          { label: 'J1(beta)', x: besselCurveData.x, y: besselCurveData.j1, color: '#0D9488', lineWidth: 1.5 },
          { label: 'J2(beta)', x: besselCurveData.x, y: besselCurveData.j2, color: '#7C3AED', lineWidth: 1.4, dashed: true },
        ]}
        markers={[...besselCurveData.markers, { axis: 'y', value: 0, label: '0', color: '#94A3B8' }]}
        yRange={[-0.5, 1.05]}
        heightPx={195}
      />

      {/* Side-by-side tables: N98 Table (B5) + Line Power & Small-Beta Approx */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <div className="border border-slate-200 rounded-md overflow-hidden">
          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-900">
            N98 Exact vs floor(beta) + 1 Table (B5)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-1.5 px-2.5 font-semibold">beta</th>
                  <th className="py-1.5 px-2.5 font-semibold">N98 exact</th>
                  <th className="py-1.5 px-2.5 font-semibold">floor+1</th>
                  <th className="py-1.5 px-2.5 font-semibold">BT = 2N fm</th>
                  <th className="py-1.5 px-2.5 font-semibold">Power in N98</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {n98Rows.map((row) => (
                  <tr key={row.beta}>
                    <td className="py-1.5 px-2.5 text-slate-900 font-semibold">{row.beta}</td>
                    <td className="py-1.5 px-2.5 text-blue-700 font-semibold">{row.n98Exact}</td>
                    <td className="py-1.5 px-2.5 text-slate-700">{row.nFloorPlus1}</td>
                    <td className="py-1.5 px-2.5 text-slate-900">{row.btN98OverFm} fm</td>
                    <td className="py-1.5 px-2.5 text-emerald-700">{row.powerInN98Pct.toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="border border-slate-200 rounded-md overflow-hidden">
          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-900">
            Line Power &amp; Small-Beta Approx (beta = {activeBeta.toFixed(2)})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-1.5 px-2.5 font-semibold">n</th>
                  <th className="py-1.5 px-2.5 font-semibold">Jn exact</th>
                  <th className="py-1.5 px-2.5 font-semibold">(beta/2)^n/n!</th>
                  <th className="py-1.5 px-2.5 font-semibold">Ac|Jn| (V)</th>
                  <th className="py-1.5 px-2.5 font-semibold">Pair % Ps</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {positiveLines.map((line) => (
                  <tr key={line.n}>
                    <td className="py-1.5 px-2.5 text-slate-900">{line.n === 0 ? '0 (fc)' : `+/-${line.n}`}</td>
                    <td className="py-1.5 px-2.5 text-slate-900">{line.jnExact.toFixed(4)}</td>
                    <td className="py-1.5 px-2.5 text-slate-600">{line.jnSmallBeta.toFixed(4)}</td>
                    <td className="py-1.5 px-2.5 text-slate-900">{line.ampOneSidedV.toFixed(3)}</td>
                    <td className="py-1.5 px-2.5 text-slate-700">
                      {(line.n === 0 ? line.powerPct : 2 * line.powerPct).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Explicit WARN-BESSEL-LABEL note */}
      <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-950">
        <strong>WARN-BESSEL-LABEL:</strong> The asymptotic formula Jn(beta) ~ (beta/2)^n / n! (with
        (-1)^n sign for negative n) is the <strong>small-beta</strong> (beta &lt;&lt; 1) leading
        term. Course slides mislabel it as &quot;large beta&quot;—compare columns above at beta = 0.2
        vs beta = 5.0 to verify it only holds for small beta.
      </div>
    </div>
  );
}

/** S2-04: Narrowband FM/PM View */
export function NarrowbandExplorerView({
  messageSamples,
  tSec,
  wEstHz,
  fFundamentalHz,
  angleResult,
  displayLen,
  onSetToneBeta,
}: SharedAngleExplorerProps) {
  const { fsHz, fcHz, scheme, metrics } = angleResult;
  const nbResult = useMemo(
    () =>
      evaluateNarrowbandVsExact(
        messageSamples,
        fsHz,
        wEstHz,
        fFundamentalHz,
        metrics.acV,
        fcHz,
        scheme,
        metrics.kfHzPerV,
        metrics.kpRadPerV,
      ),
    [messageSamples, fsHz, wEstHz, fFundamentalHz, metrics.acV, fcHz, scheme, metrics.kfHzPerV, metrics.kpRadPerV],
  );

  const dispCount = Math.min(displayLen, tSec.length, nbResult.nbSamples.length);
  const tDispMs = useMemo(() => {
    const out = new Float64Array(dispCount);
    for (let i = 0; i < dispCount; i++) out[i] = tSec[i] * 1000;
    return out;
  }, [dispCount, tSec]);

  const sweepX = useMemo(() => new Float64Array(nbResult.errorSweep.map((p) => p.beta)), [nbResult]);
  const sweepErr = useMemo(() => new Float64Array(nbResult.errorSweep.map((p) => p.rmsErrorPct)), [nbResult]);
  const sweepEnv = useMemo(
    () => new Float64Array(nbResult.errorSweep.map((p) => p.envelopeRipplePct)),
    [nbResult],
  );

  const activeBeta =
    scheme === 'fm'
      ? (metrics.betaF ?? metrics.peakPhaseDevRad)
      : (metrics.betaP ?? metrics.peakPhaseDevRad);

  return (
    <div className="space-y-3" data-testid="narrowband-explorer-view">
      {/* Indirect NB Generator architecture + status */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs">
        <div className="text-slate-700">
          <span className="font-semibold text-slate-900">Indirect NB Generator:</span>{' '}
          <span className="font-mono">
            {`m(t) ${scheme === 'fm' ? '-> [Integrator] ' : ''}-> [x Ac sin(2 pi fc t)] -> [Subtract from Ac cos(2 pi fc t)]`}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onSetToneBeta?.(0.2)}
          disabled={!onSetToneBeta}
          className="px-2 py-1 rounded border border-blue-200 bg-white text-blue-700 font-medium text-[11px] hover:bg-blue-50"
        >
          Set beta = 0.2 (NBFM)
        </button>
      </div>

      {/* Live readout bar */}
      <div
        className={`rounded-md border px-3 py-2 text-xs font-mono tabular-nums flex flex-wrap items-center justify-between gap-2 ${
          nbResult.isNarrowbandValid
            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
            : 'bg-amber-50 border-amber-200 text-amber-950'
        }`}
      >
        <span>
          <strong>
            {nbResult.isNarrowbandValid
              ? 'Narrowband valid (max|phi| < 0.3 rad)'
              : 'NB approximation breaks down (max|phi| >= 0.3 rad)'}
          </strong>
        </span>
        <span>
          max|phi| = {nbResult.peakPhaseRad.toFixed(3)} rad · RMS err ={' '}
          <strong>{nbResult.rmsErrorPct.toFixed(2)}%</strong> · NB env ripple ={' '}
          <strong>{nbResult.nbEnvelopeRipplePct.toFixed(2)}%</strong> (peak{' '}
          {nbResult.nbPeakEnvelopeTheoryV.toFixed(2)} V vs Ac={metrics.acV.toFixed(2)} V)
        </span>
      </div>

      {/* Waveform comparison & Error vs Beta sweep */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <PlotCanvas
          testId="plot-nb-vs-exact"
          title="Indirect NB Approximation vs Exact Angle Waveform"
          subtitle={`NB introduces residual AM envelope Ac*sqrt(1 + phi^2(t)); RMS error = ${nbResult.rmsErrorPct.toFixed(2)}%`}
          xLabel="Time (ms)"
          yLabel="Amplitude (V)"
          series={[
            {
              label: 'Exact s(t)',
              x: tDispMs,
              y: nbResult.exactSamples.subarray(0, dispCount),
              color: '#1D4ED8',
              lineWidth: 1.5,
            },
            {
              label: 'Indirect NB s_NB(t)',
              x: tDispMs,
              y: nbResult.nbSamples.subarray(0, dispCount),
              color: '#D97706',
              lineWidth: 1.4,
              dashed: true,
            },
            {
              label: 'Error (NB - Exact)',
              x: tDispMs,
              y: nbResult.diffSamples.subarray(0, dispCount),
              color: '#DC2626',
              lineWidth: 1.2,
            },
          ]}
          heightPx={205}
        />

        <PlotCanvas
          testId="plot-nb-error-sweep"
          title="Narrowband Approximation Error vs Modulation Index beta"
          subtitle="Both waveform RMS error and unwanted AM envelope ripple grow rapidly for beta > 0.3"
          xLabel="Modulation Index beta (rad)"
          yLabel="Error / Ripple (%)"
          series={[
            { label: 'Waveform RMS err (%)', x: sweepX, y: sweepErr, color: '#DC2626', lineWidth: 1.9 },
            { label: 'NB envelope ripple (%)', x: sweepX, y: sweepEnv, color: '#D97706', lineWidth: 1.6, dashed: true },
          ]}
          markers={[{ axis: 'x', value: 0.3, label: 'beta=0.3 limit', color: '#059669' }]}
          heightPx={205}
        />
      </div>

      {/* Side-by-side AM vs NBFM Phasor comparison */}
      <NbfmVsAmPhasorCanvas beta={activeBeta} />
    </div>
  );
}

/** S2-05: Carson, Measured 98% Bandwidth, B7 FM-vs-PM Plot, and Square/Two-Tone Spectra */
export function BandwidthExplorerView({
  wEstHz,
  fFundamentalHz,
  angleResult,
}: SharedAngleExplorerProps) {
  const [specialMode, setSpecialMode] = useState<'square' | 'two_tone'>('square');
  const { samples, fsHz, fcHz, metrics } = angleResult;

  const occBw = useMemo(
    () => measureOccupiedBandwidth98(samples, fsHz, fcHz, metrics.carsonBwHz),
    [samples, fsHz, fcHz, metrics.carsonBwHz],
  );

  const b7Sweep = useMemo(() => computeFmVsPmBandwidthSweep(75000, 5.0, 500, 15000, 60), []);
  const b10Eff = useMemo(() => computeFmBroadcastEfficiency(103, 15000, 87.5e6, 108.5e6), []);
  const specialSpectra = useMemo(
    () => evaluateSpecialMessageSpectra(fcHz, metrics.acV, Math.max(3000, Math.min(12000, metrics.deltaFTheoryHz || 6000))),
    [fcHz, metrics.acV, metrics.deltaFTheoryHz],
  );

  const activeBeta =
    metrics.scheme === 'fm'
      ? (metrics.betaF ?? metrics.peakPhaseDevRad)
      : (metrics.betaP ?? metrics.peakPhaseDevRad);
  const besselRef = useMemo(
    () => computeBesselSpectrum(activeBeta, metrics.acV, fcHz, Math.max(10, fFundamentalHz)),
    [activeBeta, metrics.acV, fcHz, fFundamentalHz],
  );

  return (
    <div className="space-y-3" data-testid="bandwidth-explorer-view">
      {/* Live measured 98% BW vs Carson vs Bessel N98 */}
      <div className="border border-slate-200 rounded-md overflow-hidden">
        <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-900">
          Active Signal Bandwidth: Measured 98% Power vs Carson Rule vs Narrowband/Wideband Limits
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-1.5 px-3 font-semibold">Metric</th>
                <th className="py-1.5 px-3 font-semibold">Value</th>
                <th className="py-1.5 px-3 font-semibold">Formula / Meaning</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              <tr>
                <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                  Measured 98% Power Bandwidth
                </td>
                <td className="py-1.5 px-3 text-blue-700 font-semibold">
                  {(occBw.bw98Hz / 1000).toFixed(3)} kHz
                </td>
                <td className="py-1.5 px-3 font-sans text-slate-600">
                  Direct FFT integration around fc (99% BW = {(occBw.bw99Hz / 1000).toFixed(3)} kHz)
                </td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                  Carson Rule BT = 2 (Df + W)
                </td>
                <td className="py-1.5 px-3 text-slate-900 font-semibold">
                  {(metrics.carsonBwHz / 1000).toFixed(3)} kHz
                </td>
                <td className="py-1.5 px-3 font-sans text-slate-600">
                  Contains <strong>{occBw.powerInCarsonPct.toFixed(2)}%</strong> of simulated power ·
                  D = Df/W = {metrics.deviationRatioD.toFixed(2)}
                </td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                  Exact Tone Bessel 2 N98 fm
                </td>
                <td className="py-1.5 px-3 text-slate-900">
                  {(besselRef.btN98Hz / 1000).toFixed(3)} kHz
                </td>
                <td className="py-1.5 px-3 font-sans text-slate-600">
                  N98 = {besselRef.n98Exact} vs floor(beta)+1 = {besselRef.nFloorPlus1} (exact for single tone)
                </td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                  NB Limit / WB Limit
                </td>
                <td className="py-1.5 px-3 text-slate-700">
                  NB = {((2 * wEstHz) / 1000).toFixed(2)} kHz · WB ={' '}
                  {((2 * metrics.deltaFTheoryHz) / 1000).toFixed(2)} kHz
                </td>
                <td className="py-1.5 px-3 font-sans text-slate-600">
                  NB (D &lt;&lt; 1): 2 W · WB FM (D &gt;&gt; 1): 2 Df (independent of fm)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* B7: FM vs PM Bandwidth vs fm Plot */}
      <PlotCanvas
        testId="plot-fm-vs-pm-bw"
        title="FM vs PM Bandwidth vs Modulating Frequency fm (B7)"
        subtitle="Fixed Df = 75 kHz (FM: 151-180 kHz) vs Fixed beta_p = 5 (PM: 6-180 kHz) — both meet at 180 kHz at fm = 15 kHz"
        xLabel="Modulating Frequency fm (kHz)"
        yLabel="Carson Bandwidth BT (kHz)"
        series={[
          { label: 'FM: 2(75 + fm)', x: b7Sweep.fmKhz, y: b7Sweep.fmCarsonKhz, color: '#1D4ED8', lineWidth: 2.0 },
          { label: 'PM: 2(5 + 1) fm', x: b7Sweep.fmKhz, y: b7Sweep.pmCarsonKhz, color: '#7C3AED', lineWidth: 2.0 },
          { label: 'WB FM limit (2 Df = 150)', x: b7Sweep.fmKhz, y: b7Sweep.wbFmLimitKhz, color: '#94A3B8', lineWidth: 1.2, dashed: true },
          { label: 'NB limit (2 fm)', x: b7Sweep.fmKhz, y: b7Sweep.nbLimitKhz, color: '#0D9488', lineWidth: 1.2, dashed: true },
        ]}
        markers={[{ axis: 'x', value: 15, label: '15 kHz (both 180 kHz)', color: '#D97706' }]}
        heightPx={215}
      />

      {/* Special Message Spectra: Square-Wave (FSK-like) vs Two-Tone Intermodulation */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50">
            <button
              type="button"
              onClick={() => setSpecialMode('square')}
              className={`px-2.5 py-1 rounded font-medium ${
                specialMode === 'square'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Square-Wave FM (FSK-like)
            </button>
            <button
              type="button"
              onClick={() => setSpecialMode('two_tone')}
              className={`px-2.5 py-1 rounded font-medium ${
                specialMode === 'two_tone'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Two-Tone FM (Intermod Lines)
            </button>
          </div>
          <span className="font-mono tabular-nums text-slate-600">
            {specialMode === 'square'
              ? `Clusters near fc +/- Df (${specialSpectra.square.fSpaceKhz.toFixed(1)} & ${specialSpectra.square.fMarkKhz.toFixed(1)} kHz) · 98% BW = ${specialSpectra.square.bw98Khz.toFixed(2)} kHz`
              : `Intermod lines fc + n f1 + k f2 (f1=1 kHz, f2=2.5 kHz) · 98% BW = ${specialSpectra.twoTone.bw98Khz.toFixed(2)} kHz`}
          </span>
        </div>

        {specialMode === 'square' ? (
          <PlotCanvas
            testId="plot-square-fsk-spectrum"
            title="Square-Wave FM Spectrum (FSK-Like Power Clustering at fc +/- Df)"
            subtitle={`1 kHz +/-1 V square wave · Power concentrates around mark (fc + Df) and space (fc - Df) frequencies`}
            xLabel="Frequency (kHz)"
            yLabel="One-sided Peak (V)"
            series={[
              {
                label: 'Square-wave FM |S(f)|',
                x: specialSpectra.square.fKhz,
                y: specialSpectra.square.magV,
                color: '#1D4ED8',
                lineWidth: 1.6,
              },
            ]}
            markers={[
              { axis: 'x', value: specialSpectra.square.fSpaceKhz, label: 'fc - Df', color: '#DC2626' },
              { axis: 'x', value: specialSpectra.square.fcKhz, label: 'fc', color: '#64748B' },
              { axis: 'x', value: specialSpectra.square.fMarkKhz, label: 'fc + Df', color: '#059669' },
            ]}
            heightPx={205}
          />
        ) : (
          <PlotCanvas
            testId="plot-twotone-intermod-spectrum"
            title="Two-Tone FM Spectrum (Nonlinear Intermodulation Lines fc + n f1 + k f2)"
            subtitle="Unlike AM, two-tone FM creates cross-product lines at fc +/- (f2 - f1) and fc +/- (f1 + f2)"
            xLabel="Frequency (kHz)"
            yLabel="One-sided Peak (V)"
            series={[
              {
                label: 'Two-tone FM |S(f)|',
                x: specialSpectra.twoTone.fKhz,
                y: specialSpectra.twoTone.magV,
                color: '#7C3AED',
                lineWidth: 1.6,
              },
            ]}
            markers={specialSpectra.twoTone.intermodMarkersKhz.map((m) => ({
              axis: 'x',
              value: m.freqKhz,
              label: m.label,
              color: m.label === 'fc' ? '#1D4ED8' : '#D97706',
            }))}
            heightPx={205}
          />
        )}
      </div>

      {/* B3 & B10 Course Standards Reference Table */}
      <div className="border border-slate-200 rounded-md overflow-hidden">
        <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-900">
          Course Standards Reference (B3 Broadcast / Two-Way Radio &amp; B10 Band Efficiency)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-1.5 px-3 font-semibold">System</th>
                <th className="py-1.5 px-3 font-semibold">Df / W</th>
                <th className="py-1.5 px-3 font-semibold">D = Df/W</th>
                <th className="py-1.5 px-3 font-semibold">Carson BT</th>
                <th className="py-1.5 px-3 font-semibold">Channel / Guard / Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              <tr>
                <td className="py-1.5 px-3 font-sans font-medium text-slate-900">FM Broadcast (B3)</td>
                <td className="py-1.5 px-3">75 kHz / 15 kHz</td>
                <td className="py-1.5 px-3">5.00</td>
                <td className="py-1.5 px-3 font-semibold text-slate-900">180 kHz</td>
                <td className="py-1.5 px-3 font-sans text-slate-600">200 kHz channel (~10 kHz guard each side)</td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans font-medium text-slate-900">Two-Way Narrow (B3)</td>
                <td className="py-1.5 px-3">2.5 kHz / 3 kHz</td>
                <td className="py-1.5 px-3">0.83</td>
                <td className="py-1.5 px-3 font-semibold text-slate-900">11 kHz</td>
                <td className="py-1.5 px-3 font-sans text-slate-600">Voice NBFM mobile radio</td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans font-medium text-slate-900">Two-Way Wide (B3)</td>
                <td className="py-1.5 px-3">5.0 kHz / 3 kHz</td>
                <td className="py-1.5 px-3">1.67</td>
                <td className="py-1.5 px-3 font-semibold text-slate-900">16 kHz</td>
                <td className="py-1.5 px-3 font-sans text-slate-600">Standard 25 kHz VHF/UHF channel</td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans font-medium text-slate-900">FM Band Efficiency (B10)</td>
                <td className="py-1.5 px-3">103 x 15 kHz / 21 MHz</td>
                <td className="py-1.5 px-3">—</td>
                <td className="py-1.5 px-3 font-semibold text-blue-700">
                  {b10Eff.efficiencyPct.toFixed(1)}%
                </td>
                <td className="py-1.5 px-3 font-sans text-slate-600">
                  87.5-108.5 MHz (bandwidth traded for SNR gain)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
