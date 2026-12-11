/**
 * Step 2 Chunk 1 — Angle Analysis Deck (S2-01 Duality + S2-02 Property Demos):
 * Mounted beneath primary displays when Tx scheme is FM or PM.
 * Tabs:
 *  1. FM/PM Duality (Integrator + PM === FM; Differentiator + FM === PM; kp <-> 2*pi*kf)
 *  2. Nonlinearity (Superposition failure on m1 + m2, intermod lines fc +/- f1 +/- f2)
 *  3. Constant Envelope & Power (beta sweep proving Ps = Ac^2/2 invariant vs AM)
 *  4. Zero-Crossing Timing (AM uniform half-period 1/(2*fc) vs FM/PM irregular spacing)
 *  5. Complex Envelope Table (AM vs Angle side-by-side)
 */

import { useMemo, useState } from 'react';
import {
  buildComplexEnvelopeComparison,
  compareZeroCrossingsAmVsAngle,
  evaluateAngleNonlinearity,
  evaluateConstantPowerSweep,
  verifyFmPmDuality,
  type AngleModulatedSignalResult,
} from '../dsp/angleModulators';
import { computeSpectrum } from '../dsp/fft';
import { AngleDemodLabView } from './AngleDemodPanel';
import {
  BandwidthExplorerView,
  BesselExplorerView,
  NarrowbandExplorerView,
} from './BesselBandwidthPanels';
import { FmGenerationPanel } from './FmGenerationPanel';
import { PlotCanvas, type PlotMarker } from './PlotCanvas';

type DeckTab =
  | 'duality'
  | 'nonlinearity'
  | 'power'
  | 'zerocrossing'
  | 'envelope_table'
  | 'bessel'
  | 'narrowband'
  | 'bandwidth'
  | 'generation'
  | 'demodulators';

interface AngleLabDeckProps {
  messageSamples: Float64Array;
  rxSignalSamples?: Float64Array;
  tSec: Float64Array;
  wEstHz: number;
  fFundamentalHz: number;
  angleResult: AngleModulatedSignalResult;
  displayLen: number;
  onSetToneBeta?: (beta: number) => void;
}

const DECK_TABS: Array<{ id: DeckTab; label: string }> = [
  { id: 'duality', label: 'FM/PM Duality' },
  { id: 'nonlinearity', label: 'Nonlinearity (Superposition)' },
  { id: 'power', label: 'Constant Power' },
  { id: 'zerocrossing', label: 'Zero-Crossing Timing' },
  { id: 'envelope_table', label: 'Complex Envelope (AM vs Angle)' },
  { id: 'bessel', label: 'Bessel Explorer' },
  { id: 'narrowband', label: 'Narrowband FM/PM' },
  { id: 'bandwidth', label: 'Bandwidth & Spectra' },
  { id: 'generation', label: 'Generation (S2-06)' },
  { id: 'demodulators', label: 'Demodulators (S2-07)' },
];

export function AngleLabDeck({
  messageSamples,
  rxSignalSamples,
  tSec,
  wEstHz,
  fFundamentalHz,
  angleResult,
  displayLen,
  onSetToneBeta,
}: AngleLabDeckProps) {
  const [activeTab, setActiveTab] = useState<DeckTab>('bessel');
  const [dualityPath, setDualityPath] = useState<'fm_from_pm' | 'pm_from_fm'>('fm_from_pm');
  const [nonlinF1Hz, setNonlinF1Hz] = useState<number>(1000);
  const [nonlinF2Hz, setNonlinF2Hz] = useState<number>(2500);

  const { fsHz, fcHz, scheme } = angleResult;
  const { acV, kfHzPerV, kpRadPerV } = angleResult.metrics;

  const tDispMs = useMemo(() => {
    const len = Math.min(displayLen, tSec.length);
    const arr = new Float64Array(len);
    for (let i = 0; i < len; i++) arr[i] = tSec[i] * 1000;
    return arr;
  }, [displayLen, tSec]);

  // 1. FM/PM Duality
  const dualityRes = useMemo(() => {
    if (activeTab !== 'duality') return null;
    return verifyFmPmDuality(
      messageSamples,
      fsHz,
      wEstHz,
      fFundamentalHz,
      acV,
      fcHz,
      kfHzPerV,
      kpRadPerV,
    );
  }, [activeTab, messageSamples, fsHz, wEstHz, fFundamentalHz, acV, fcHz, kfHzPerV, kpRadPerV]);

  // 2. Nonlinearity / Superposition failure
  const nonlinRes = useMemo(() => {
    if (activeTab !== 'nonlinearity') return null;
    const nSim = Math.min(16384, Math.max(4096, messageSamples.length));
    const res = evaluateAngleNonlinearity(
      fsHz,
      nSim,
      fcHz,
      acV,
      scheme,
      Math.max(1500, kfHzPerV),
      Math.max(1.5, kpRadPerV),
      nonlinF1Hz,
      0.8,
      nonlinF2Hz,
      0.8,
    );
    const specActual = computeSpectrum(res.sActualSum, fsHz, {
      windowType: 'hann',
      oneSided: true,
      minFftSize: 16384,
      scaling: 'amplitude',
    });
    const specLin = computeSpectrum(res.sSuperpositionHalf, fsHz, {
      windowType: 'hann',
      oneSided: true,
      minFftSize: 16384,
      scaling: 'amplitude',
    });

    const spanHz = Math.max(4 * (nonlinF1Hz + nonlinF2Hz), 12000);
    const fKhz: number[] = [];
    const magAct: number[] = [];
    const magLin: number[] = [];
    for (let i = 0; i < specActual.fHz.length; i++) {
      const f = specActual.fHz[i];
      if (f >= Math.max(0, fcHz - spanHz) && f <= Math.min(fsHz / 2, fcHz + spanHz)) {
        fKhz.push(f / 1000);
        magAct.push(specActual.magnitude[i]);
        magLin.push(specLin.magnitude[i]);
      }
    }

    const dispN = Math.min(nSim, Math.max(256, Math.floor(0.002 * fsHz)));
    const tMs = new Float64Array(dispN);
    for (let i = 0; i < dispN; i++) tMs[i] = res.tSec[i] * 1000;

    const markers: PlotMarker[] = [
      { axis: 'x', value: fcHz / 1000, label: 'fc', color: '#475569' },
      {
        axis: 'x',
        value: res.intermodSumFreqHz / 1000,
        label: 'fc+f1+f2 (IM)',
        color: '#DC2626',
      },
      {
        axis: 'x',
        value: res.intermodDiffFreqHz / 1000,
        label: 'fc+|f2-f1| (IM)',
        color: '#D97706',
      },
    ];

    return {
      res,
      tMs,
      actualDisp: res.sActualSum.subarray(0, dispN),
      linDisp: res.sSuperpositionHalf.subarray(0, dispN),
      fKhz: new Float64Array(fKhz),
      magAct: new Float64Array(magAct),
      magLin: new Float64Array(magLin),
      markers,
    };
  }, [activeTab, messageSamples.length, fsHz, fcHz, acV, scheme, kfHzPerV, kpRadPerV, nonlinF1Hz, nonlinF2Hz]);

  // 3. Constant Envelope & Power sweep
  const powerSweepRows = useMemo(() => {
    if (activeTab !== 'power') return null;
    const nSim = Math.min(16384, Math.max(4096, messageSamples.length));
    const fmSafe = Math.max(250, Math.min(2000, fFundamentalHz || 1000));
    return evaluateConstantPowerSweep(fsHz, nSim, fcHz, acV, fmSafe, scheme);
  }, [activeTab, messageSamples.length, fsHz, fcHz, acV, fFundamentalHz, scheme]);

  // 4. Zero-crossing timing comparison (AM vs Angle)
  const zeroCrossRes = useMemo(() => {
    if (activeTab !== 'zerocrossing') return null;
    return compareZeroCrossingsAmVsAngle(
      messageSamples,
      angleResult.samples,
      fsHz,
      fcHz,
      acV,
      wEstHz,
      140,
    );
  }, [activeTab, messageSamples, angleResult.samples, fsHz, fcHz, acV, wEstHz]);

  // 5. Complex-envelope table
  const compTableRows = useMemo(
    () => buildComplexEnvelopeComparison(angleResult, 0.6),
    [angleResult],
  );

  return (
    <section
      data-testid="angle-lab-deck"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Angle Modulation Explorers (S2-01..S2-07: Bessel, NB, Bandwidth, Generation &amp; Demodulators)
          </h3>
          <p className="text-xs text-slate-600">
            Verify Bessel line spectra, carrier nulls, N98, narrowband vs exact FM/PM, Carson
            bandwidth, Armstrong/VCO/PLL/PA generation, Limiter/Slope/PM/PLL demodulators, and properties.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 border border-slate-200 rounded-md p-0.5 bg-white text-xs">
          {DECK_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-2.5 py-1 rounded font-medium whitespace-nowrap transition-colors ${
                activeTab === t.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 space-y-3">
        {/* TAB 1: FM/PM Duality */}
        {activeTab === 'duality' && dualityRes && (
          <div data-testid="angle-duality-panel" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setDualityPath('fm_from_pm')}
                  className={`px-2.5 py-1 rounded font-medium ${
                    dualityPath === 'fm_from_pm'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Integrator + PM = FM (kp = 2 pi kf)
                </button>
                <button
                  type="button"
                  onClick={() => setDualityPath('pm_from_fm')}
                  className={`px-2.5 py-1 rounded font-medium ${
                    dualityPath === 'pm_from_fm'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Differentiator + FM = PM (kf = kp / 2 pi)
                </button>
              </div>
              <div className="font-mono tabular-nums text-slate-700">
                {dualityPath === 'fm_from_pm' ? (
                  <>
                    kf = {kfHzPerV.toFixed(1)} Hz/V -&gt; kp = 2 pi kf ={' '}
                    <strong>{dualityRes.kpEquivalentRadPerV.toFixed(1)} rad/V</strong> · RMS diff ={' '}
                    <strong className="text-emerald-700">
                      {dualityRes.fmEquivRmsDiffPct.toFixed(4)}%
                    </strong>
                  </>
                ) : (
                  <>
                    kp = {kpRadPerV.toFixed(2)} rad/V -&gt; kf = kp/(2 pi) ={' '}
                    <strong>{dualityRes.kfEquivalentHzPerV.toFixed(4)} Hz/V</strong> · RMS diff ={' '}
                    <strong className="text-emerald-700">
                      {dualityRes.pmEquivRmsDiffPct.toFixed(4)}%
                    </strong>
                  </>
                )}
              </div>
            </div>

            <PlotCanvas
              testId="plot-duality-overlay"
              title={
                dualityPath === 'fm_from_pm'
                  ? 'FM/PM Duality: Direct FM(kf) vs Integrator -> PM(kp = 2 pi kf)'
                  : 'FM/PM Duality: Direct PM(kp) vs Differentiator -> FM(kf = kp / 2 pi)'
              }
              subtitle={
                dualityPath === 'fm_from_pm'
                  ? `Waveforms overlap identically (interior RMS diff = ${dualityRes.fmEquivRmsDiffPct.toFixed(4)}%)`
                  : `Waveforms overlap identically for smooth m(t) (interior RMS diff = ${dualityRes.pmEquivRmsDiffPct.toFixed(4)}%)`
              }
              xLabel="Time (ms)"
              yLabel="Amplitude (V)"
              series={
                dualityPath === 'fm_from_pm'
                  ? [
                      {
                        label: 'Direct FM(kf)',
                        x: tDispMs,
                        y: dualityRes.fmDirectSamples.subarray(0, tDispMs.length),
                        color: '#1D4ED8',
                        lineWidth: 1.8,
                      },
                      {
                        label: 'PM(int m, 2 pi kf)',
                        x: tDispMs,
                        y: dualityRes.pmOfIntegratedSamples.subarray(0, tDispMs.length),
                        color: '#059669',
                        lineWidth: 1.5,
                        dashed: true,
                      },
                      {
                        label: 'Difference',
                        x: tDispMs,
                        y: dualityRes.fmEquivDiff.subarray(0, tDispMs.length),
                        color: '#DC2626',
                        lineWidth: 1.1,
                      },
                    ]
                  : [
                      {
                        label: 'Direct PM(kp)',
                        x: tDispMs,
                        y: dualityRes.pmDirectSamples.subarray(0, tDispMs.length),
                        color: '#1D4ED8',
                        lineWidth: 1.8,
                      },
                      {
                        label: 'FM(dm/dt, kp/2pi)',
                        x: tDispMs,
                        y: dualityRes.fmOfDifferentiatedSamples.subarray(0, tDispMs.length),
                        color: '#059669',
                        lineWidth: 1.5,
                        dashed: true,
                      },
                      {
                        label: 'Difference',
                        x: tDispMs,
                        y: dualityRes.pmEquivDiff.subarray(0, tDispMs.length),
                        color: '#DC2626',
                        lineWidth: 1.1,
                      },
                    ]
              }
              heightPx={210}
            />
          </div>
        )}

        {/* TAB 2: Nonlinearity / Superposition failure */}
        {activeTab === 'nonlinearity' && nonlinRes && (
          <div data-testid="angle-nonlinearity-panel" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-600">Tone 1 f1 (Hz):</span>
                  <input
                    type="number"
                    min={200}
                    max={5000}
                    step={100}
                    value={nonlinF1Hz}
                    onChange={(e) => setNonlinF1Hz(Math.max(100, Number(e.target.value) || 1000))}
                    className="w-20 px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-600">Tone 2 f2 (Hz):</span>
                  <input
                    type="number"
                    min={200}
                    max={6000}
                    step={100}
                    value={nonlinF2Hz}
                    onChange={(e) => setNonlinF2Hz(Math.max(100, Number(e.target.value) || 2500))}
                    className="w-20 px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
                  />
                </label>
              </div>
              <div className="font-mono tabular-nums text-red-700 font-medium">
                Superposition FAILS: RMS diff = {nonlinRes.res.superpositionRmsDiffPct.toFixed(1)}%
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              <PlotCanvas
                testId="plot-nonlin-time"
                title="Time: True Mod(m1 + m2) vs 0.5 [Mod(m1) + Mod(m2)]"
                subtitle={`True envelope ripple = ${nonlinRes.res.actualEnvelopeRipplePct.toFixed(2)}% vs linear sum ripple = ${nonlinRes.res.linearEnvelopeRipplePct.toFixed(1)}% (envelope breaks)`}
                xLabel="Time (ms)"
                yLabel="Amplitude (V)"
                series={[
                  {
                    label: 'True Mod(m1+m2)',
                    x: nonlinRes.tMs,
                    y: nonlinRes.actualDisp,
                    color: '#1D4ED8',
                    lineWidth: 1.5,
                  },
                  {
                    label: '0.5[Mod(m1)+Mod(m2)]',
                    x: nonlinRes.tMs,
                    y: nonlinRes.linDisp,
                    color: '#DC2626',
                    lineWidth: 1.3,
                    dashed: true,
                  },
                ]}
                heightPx={200}
              />
              <PlotCanvas
                testId="plot-nonlin-spec"
                title="Spectrum: Intermodulation Products fc +/- k f1 +/- l f2"
                subtitle={`At fc+f1+f2: True=${nonlinRes.res.actualIntermodSumAmpV.toFixed(3)} V vs Linear=${nonlinRes.res.linearIntermodSumAmpV.toExponential(1)} V`}
                xLabel="Frequency (kHz)"
                yLabel="1-sided Peak (V)"
                series={[
                  {
                    label: 'True Mod(m1+m2)',
                    x: nonlinRes.fKhz,
                    y: nonlinRes.magAct,
                    color: '#1D4ED8',
                    lineWidth: 1.6,
                  },
                  {
                    label: '0.5[Mod(m1)+Mod(m2)]',
                    x: nonlinRes.fKhz,
                    y: nonlinRes.magLin,
                    color: '#DC2626',
                    lineWidth: 1.2,
                    dashed: true,
                  },
                ]}
                markers={nonlinRes.markers}
                heightPx={200}
              />
            </div>
          </div>
        )}

        {/* TAB 3: Constant Envelope & Constant Power Sweep */}
        {activeTab === 'power' && powerSweepRows && (
          <div data-testid="angle-constant-power-panel" className="space-y-2.5">
            <p className="text-xs text-slate-600">
              Total transmitted power <span className="font-mono">Ps = Ac^2 / 2</span> and envelope
              magnitude <span className="font-mono">abs(env) = Ac</span> stay invariant across all
              modulation indices (including carrier null <span className="font-mono">beta = 2.405</span>
              ), whereas AM power grows with <span className="font-mono">mu</span>.
            </p>
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-semibold">Index beta</th>
                    <th className="py-2 px-3 font-semibold">Measured Ps (W)</th>
                    <th className="py-2 px-3 font-semibold">Theory Ac^2/2 (W)</th>
                    <th className="py-2 px-3 font-semibold">Power Err</th>
                    <th className="py-2 px-3 font-semibold">Measured abs(env)</th>
                    <th className="py-2 px-3 font-semibold">Env Ripple</th>
                    <th className="py-2 px-3 font-semibold">Compare: AM Ps (W)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {powerSweepRows.map((row) => (
                    <tr key={row.betaLabel}>
                      <td className="py-2 px-3 font-medium text-slate-900">{row.betaLabel}</td>
                      <td className="py-2 px-3 text-slate-900">{row.psMeasuredWatt.toFixed(4)}</td>
                      <td className="py-2 px-3 text-slate-700">{row.psTheoryWatt.toFixed(4)}</td>
                      <td className="py-2 px-3 text-emerald-700">{row.powerErrPct.toFixed(3)}%</td>
                      <td className="py-2 px-3 text-slate-900">{row.envelopeMeanV.toFixed(3)} V</td>
                      <td className="py-2 px-3 text-slate-700">{row.envelopeRipplePct.toFixed(3)}%</td>
                      <td className="py-2 px-3 text-slate-600">
                        {row.amEquivalentPowerWatt.toFixed(4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: Zero-Crossing Timing View */}
        {activeTab === 'zerocrossing' && zeroCrossRes && (
          <div data-testid="angle-zerocrossing-panel" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-700">
              <span>
                Ideal half-period 1/(2 fc) ={' '}
                <strong>{zeroCrossRes.idealHalfPeriodUs.toFixed(2)} us</strong>
              </span>
              <span>
                AM (mu=0.6) spread: <strong>{zeroCrossRes.amStats.peakToPeakSpreadPct.toFixed(2)}%</strong>{' '}
                (even) · {scheme.toUpperCase()} spread:{' '}
                <strong className="text-blue-700">
                  {zeroCrossRes.angleStats.peakToPeakSpreadPct.toFixed(2)}%
                </strong>{' '}
                (irregular)
              </span>
            </div>
            <PlotCanvas
              testId="plot-zerocrossing-timing"
              title={`Zero-Crossing Half-Period Intervals: AM (Even) vs ${scheme.toUpperCase()} (Irregular)`}
              subtitle={`AM: [${zeroCrossRes.amStats.minIntervalUs.toFixed(2)}, ${zeroCrossRes.amStats.maxIntervalUs.toFixed(2)}] us · ${scheme.toUpperCase()}: [${zeroCrossRes.angleStats.minIntervalUs.toFixed(2)}, ${zeroCrossRes.angleStats.maxIntervalUs.toFixed(2)}] us`}
              xLabel="Zero-Crossing Interval Index k"
              yLabel="Half-Period dt_k (us)"
              series={[
                {
                  label: 'AM (mu=0.6, uniform)',
                  x: zeroCrossRes.amStats.crossingIndices,
                  y: zeroCrossRes.amStats.intervalsUs,
                  color: '#0D9488',
                  lineWidth: 1.6,
                  dashed: true,
                },
                {
                  label: `${scheme.toUpperCase()} (modulated spacing)`,
                  x: zeroCrossRes.angleStats.crossingIndices,
                  y: zeroCrossRes.angleStats.intervalsUs,
                  color: '#1D4ED8',
                  lineWidth: 1.9,
                },
              ]}
              markers={[
                {
                  axis: 'y',
                  value: zeroCrossRes.idealHalfPeriodUs,
                  label: '1/(2 fc)',
                  color: '#D97706',
                },
              ]}
              heightPx={210}
            />
          </div>
        )}

        {/* TAB 5: Complex-Envelope Comparison Table */}
        {activeTab === 'envelope_table' && (
          <div
            data-testid="angle-complex-envelope-table"
            className="overflow-x-auto border border-slate-200 rounded-md"
          >
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-semibold">Property</th>
                  <th className="py-2 px-3 font-semibold">Conventional AM (Linear Envelope)</th>
                  <th className="py-2 px-3 font-semibold">
                    Angle Modulation ({scheme.toUpperCase()})
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {compTableRows.map((row) => (
                  <tr key={row.property}>
                    <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                      {row.property}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-700">
                      {row.amValue}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-900">
                      {row.angleValue}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 6: Bessel Explorer (S2-03) */}
        {activeTab === 'bessel' && (
          <BesselExplorerView
            messageSamples={messageSamples}
            tSec={tSec}
            wEstHz={wEstHz}
            fFundamentalHz={fFundamentalHz}
            angleResult={angleResult}
            displayLen={displayLen}
            onSetToneBeta={onSetToneBeta}
          />
        )}

        {/* TAB 7: Narrowband FM/PM (S2-04) */}
        {activeTab === 'narrowband' && (
          <NarrowbandExplorerView
            messageSamples={messageSamples}
            tSec={tSec}
            wEstHz={wEstHz}
            fFundamentalHz={fFundamentalHz}
            angleResult={angleResult}
            displayLen={displayLen}
            onSetToneBeta={onSetToneBeta}
          />
        )}

        {/* TAB 8: Bandwidth & Spectra (S2-05) */}
        {activeTab === 'bandwidth' && (
          <BandwidthExplorerView
            messageSamples={messageSamples}
            tSec={tSec}
            wEstHz={wEstHz}
            fFundamentalHz={fFundamentalHz}
            angleResult={angleResult}
            displayLen={displayLen}
            onSetToneBeta={onSetToneBeta}
          />
        )}

        {/* TAB 9: Generation (S2-06: Armstrong, Direct VCO, PLL-stabilised FM, Saturated PA) */}
        {activeTab === 'generation' && <FmGenerationPanel />}

        {/* TAB 10: Demodulators (S2-07: Limiter+BPF, Slope Discriminator, PM Chain, PLL FM Demod) */}
        {activeTab === 'demodulators' && (
          <AngleDemodLabView
            messageSamples={messageSamples}
            rxSignalSamples={rxSignalSamples ?? angleResult.samples}
            tSec={tSec}
            wEstHz={wEstHz}
            fFundamentalHz={fFundamentalHz}
            angleResult={angleResult}
            displayLen={displayLen}
          />
        )}
      </div>
    </section>
  );
}
