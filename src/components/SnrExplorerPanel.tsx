/**
 * S3-01 SNR & Figure-of-Merit Explorer Panel (ECEG-3174 Chapter 4).
 *
 * Compares AM (envelope), DSB-SC (coherent), SSB (coherent), FM (discriminator),
 * PM (unwrapped phase), and the Baseband Reference System at equal received power P_R,
 * equal channel noise PSD N0, and equal message bandwidth W.
 * Displays measured-from-simulation vs closed-form theory values side by side,
 * proves SSB's +3 dB pre-detection SNR advantage vs equal post-detection SNR against DSB-SC,
 * and sweeps SNR_pre (or SNR_ref) to reveal linear vs nonlinear threshold behaviour.
 */

import { useMemo, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  createDefaultSnrExplorerParams,
  evaluateAllSchemesSnr,
  runSnrSweep,
  type SnrExplorerParams,
  type SnrSweepAxis,
} from '../dsp/snrExplorer';
import { PlotCanvas, type PlotMarker, type PlotSeries } from './PlotCanvas';

function formatDb(val: number): string {
  if (!Number.isFinite(val)) return 'inf';
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)} dB`;
}

function formatLin(val: number): string {
  if (!Number.isFinite(val)) return 'inf';
  if (val >= 1000 || (val > 0 && val < 0.01)) return val.toExponential(2);
  return val.toFixed(2);
}

export function SnrExplorerPanel() {
  const [params, setParams] = useState<SnrExplorerParams>(() => createDefaultSnrExplorerParams());
  const [sweepAxis, setSweepAxis] = useState<SnrSweepAxis>('snr_pre');

  const snapshot = useMemo(() => evaluateAllSchemesSnr(params), [params]);
  const sweep = useMemo(() => runSnrSweep(params, sweepAxis), [params, sweepAxis]);

  const anyBelowThreshold = snapshot.schemes.some((s) => s.belowThresholdWarning);

  const sweepSeries: PlotSeries[] = useMemo(() => {
    const refLabel =
      sweep.axis === 'snr_pre'
        ? 'Baseband Ref (SNR_post = SNR_pre)'
        : 'Baseband Ref (F = 1, 0 dB)';
    return [
      {
        label: refLabel,
        x: sweep.xDb,
        y: sweep.basebandRefDb,
        color: '#64748B',
        dashed: true,
        lineWidth: 1.5,
      },
      {
        label: `FM (D=${params.fmDeviationRatioD.toFixed(2)}) meas`,
        x: sweep.xDb,
        y: sweep.fmMeasuredDb,
        color: '#2563EB',
        lineWidth: 2.2,
      },
      {
        label: `PM (kp=${params.pmKpRadPerV.toFixed(2)}) meas`,
        x: sweep.xDb,
        y: sweep.pmMeasuredDb,
        color: '#7C3AED',
        lineWidth: 2.0,
      },
      {
        label: 'DSB-SC (coherent) meas',
        x: sweep.xDb,
        y: sweep.dsbMeasuredDb,
        color: '#059669',
        lineWidth: 2.0,
      },
      {
        label: 'SSB (USB coherent) meas',
        x: sweep.xDb,
        y: sweep.ssbMeasuredDb,
        color: '#0891B2',
        dashed: true,
        lineWidth: 2.0,
      },
      {
        label: `AM (mu=${params.amMu.toFixed(2)} env) meas`,
        x: sweep.xDb,
        y: sweep.amMeasuredDb,
        color: '#DC2626',
        lineWidth: 2.0,
      },
    ];
  }, [sweep, params.fmDeviationRatioD, params.pmKpRadPerV, params.amMu]);

  const sweepMarkers: PlotMarker[] = useMemo(() => {
    if (sweep.axis === 'snr_pre') {
      return [
        {
          axis: 'x',
          value: 10,
          label: 'Threshold knee (~10 dB)',
          color: '#D97706',
        },
      ];
    }
    return [
      {
        axis: 'x',
        value: params.snrRefDb,
        label: `Operating SNR_ref (${params.snrRefDb.toFixed(0)} dB)`,
        color: '#1D4ED8',
      },
    ];
  }, [sweep.axis, params.snrRefDb]);

  const fomCurveSeries: PlotSeries[] = useMemo(() => {
    const c = snapshot.fmFomVsDCurve;
    return [
      {
        label: 'FM theory (1.5 D^2)',
        x: c.dValues,
        y: c.fmTheoryDb,
        color: '#93C5FD',
        dashed: true,
        lineWidth: 2.0,
      },
      {
        label: 'FM measured (sim)',
        x: c.dValues,
        y: c.fmMeasuredDb,
        color: '#2563EB',
        lineWidth: 2.2,
      },
      {
        label: `PM theory (kp=${params.pmKpRadPerV.toFixed(2)})`,
        x: c.dValues,
        y: c.pmTheoryDb,
        color: '#7C3AED',
        lineWidth: 1.8,
      },
      {
        label: 'DSB-SC / SSB / Baseband (0 dB)',
        x: c.dValues,
        y: c.dsbSsbTheoryDb,
        color: '#059669',
        dashed: true,
        lineWidth: 1.6,
      },
      {
        label: `AM envelope (mu=${params.amMu.toFixed(2)})`,
        x: c.dValues,
        y: c.amTheoryDb,
        color: '#DC2626',
        dashed: true,
        lineWidth: 1.6,
      },
    ];
  }, [snapshot.fmFomVsDCurve, params.pmKpRadPerV, params.amMu]);

  const fomMarkers: PlotMarker[] = useMemo(
    () => [
      {
        axis: 'x',
        value: Math.sqrt(2 / 3),
        label: 'FM = DSB (D=0.82)',
        color: '#059669',
      },
      {
        axis: 'x',
        value: params.fmDeviationRatioD,
        label: `Current D=${params.fmDeviationRatioD.toFixed(2)}`,
        color: '#1D4ED8',
      },
    ],
    [params.fmDeviationRatioD],
  );

  const resetN8Defaults = () => {
    setParams(createDefaultSnrExplorerParams());
    setSweepAxis('snr_pre');
  };

  const loadThresholdDemo = () => {
    setParams({
      ...createDefaultSnrExplorerParams(),
      snrRefDb: 16,
      fmDeviationRatioD: 2.0,
    });
    setSweepAxis('snr_pre');
  };

  return (
    <div className="space-y-4" data-testid="snr-explorer-panel">
      {/* Parameter Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              S3-01 SNR & Figure-of-Merit Explorer (Equal P_R = 1 W, Equal N0, Equal W ={' '}
              {snapshot.params.wHz} Hz)
            </h2>
            <p className="text-xs text-slate-600">
              {
                'Every scheme is simulated in calibrated complex baseband (tone m(t) = cos(2 pi fm t), Pm = 0.5 W) and compared directly against closed-form Chapter 4 formulas.'
              }
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadThresholdDemo}
              className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 transition-colors"
            >
              Near-Threshold Demo
            </button>
            <button
              type="button"
              onClick={resetN8Defaults}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>N8 Defaults</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 pt-2 border-t border-slate-100">
          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Baseband SNR_ref</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {params.snrRefDb.toFixed(0)} dB
              </span>
            </div>
            <input
              type="range"
              min={8}
              max={34}
              step={1}
              value={params.snrRefDb}
              onChange={(e) => setParams((p) => ({ ...p, snrRefDb: Number(e.target.value) }))}
              className="w-full accent-blue-600"
            />
            <div className="text-[11px] text-slate-500">P_R / (N0 * W) operating point</div>
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">AM Index mu</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {params.amMu.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={1.0}
              step={0.05}
              value={params.amMu}
              onChange={(e) => setParams((p) => ({ ...p, amMu: Number(e.target.value) }))}
              className="w-full accent-blue-600"
            />
            <div className="text-[11px] text-slate-500">F = mu^2 Pm / (1 + mu^2 Pm)</div>
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">FM Deviation Ratio D</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {params.fmDeviationRatioD.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={4.0}
              step={0.25}
              value={params.fmDeviationRatioD}
              onChange={(e) =>
                setParams((p) => ({ ...p, fmDeviationRatioD: Number(e.target.value) }))
              }
              className="w-full accent-blue-600"
            />
            <div className="text-[11px] text-slate-500">
              Df/W; B_T = {(2 * (params.fmDeviationRatioD + 1)).toFixed(1)} W
            </div>
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">PM Sensitivity kp</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {params.pmKpRadPerV.toFixed(2)} rad/V
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={4.0}
              step={0.25}
              value={params.pmKpRadPerV}
              onChange={(e) => setParams((p) => ({ ...p, pmKpRadPerV: Number(e.target.value) }))}
              className="w-full accent-blue-600"
            />
            <div className="text-[11px] text-slate-500">F = kp^2 * Pm (tone Pm = 0.5 W)</div>
          </label>

          <div className="space-y-1">
            <div className="text-xs font-medium text-slate-700">Sweep Horizontal Axis</div>
            <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50 text-xs">
              <button
                type="button"
                data-testid="sweep-axis-snr-pre"
                onClick={() => setSweepAxis('snr_pre')}
                className={`flex-1 px-2 py-1 rounded font-medium transition-colors ${
                  sweepAxis === 'snr_pre'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                SNR_pre (dB)
              </button>
              <button
                type="button"
                data-testid="sweep-axis-snr-ref"
                onClick={() => setSweepAxis('snr_ref')}
                className={`flex-1 px-2 py-1 rounded font-medium transition-colors ${
                  sweepAxis === 'snr_ref'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                SNR_ref (dB)
              </button>
            </div>
            <div className="text-[11px] text-slate-500">
              {sweepAxis === 'snr_pre'
                ? 'Equal pre-BPF SNR (reveals 10 dB knee)'
                : 'Equal P_R / (N0 W) (direct F offset)'}
            </div>
          </div>
        </div>
      </div>

      {/* Three Analytical Proof & Convention Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Card 1: Baseband Reference System */}
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-1.5">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Baseband Reference System
          </div>
          <div className="text-sm font-mono tabular-nums font-semibold text-slate-900">
            SNR_ref = P_R / (N0 * W) = {snapshot.byId.baseband.snrRefTheoryDb.toFixed(2)} dB (
            {formatLin(snapshot.byId.baseband.snrRefTheoryLinear)} lin)
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums">
            Measured Baseband SNR_post = {snapshot.byId.baseband.snrPostMeasuredDb.toFixed(2)} dB · F
            = {snapshot.byId.baseband.fomMeasuredLinear.toFixed(3)} (theory 1.000)
          </div>
          <p className="text-[11px] text-slate-500">
            All schemes below receive the exact same P_R = 1.0 W and N0 ={' '}
            {snapshot.byId.baseband.n0OneSidedWPerHz.toExponential(2)} W/Hz over message bandwidth W
            = {snapshot.params.wHz} Hz.
          </p>
        </div>

        {/* Card 2: SSB vs DSB-SC Proof */}
        <div
          data-testid="ssb-vs-dsb-proof"
          className="bg-white border border-emerald-200 rounded-lg p-3.5 space-y-1.5"
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
            SSB vs DSB-SC Parity Proof (Equal P_R & N0)
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-emerald-50/70 border border-emerald-100 rounded px-2.5 py-1.5">
              <div className="text-[10px] font-sans text-emerald-700">Pre-Detection Diff</div>
              <div className="font-semibold text-emerald-950">
                {formatDb(snapshot.ssbVsDsbPreGainMeasuredDb)}
              </div>
              <div className="text-[10px] text-emerald-700">
                theory {formatDb(snapshot.ssbVsDsbPreGainTheoryDb)}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              <div className="text-[10px] font-sans text-slate-600">Post-Detection Diff</div>
              <div className="font-semibold text-slate-900">
                {formatDb(snapshot.ssbVsDsbPostDiffMeasuredDb)}
              </div>
              <div className="text-[10px] text-slate-600">
                theory {formatDb(snapshot.ssbVsDsbPostDiffTheoryDb)}
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-600">
            SSB uses half the RF bandwidth (W vs 2W) for +3.01 dB higher SNR_pre, while DSB-SC
            coherent detection rejects quadrature noise nQ (+3 dB gain), yielding equal SNR_post =
            SNR_ref (F = 1).
          </p>
        </div>

        {/* Card 3: WARN-N0-SIDED & Threshold Status */}
        <div
          className={`border rounded-lg p-3.5 space-y-1.5 ${
            anyBelowThreshold
              ? 'bg-amber-50/60 border-amber-300'
              : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
            {anyBelowThreshold && (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
            )}
            <span>
              {anyBelowThreshold
                ? 'Threshold Regime Active (Nonlinear Demod)'
                : 'WARN-N0-SIDED Convention Check'}
            </span>
          </div>
          <p className="text-xs text-slate-700">
            {
              'Two-sided PSD N0/2 over (-inf, +inf) integrates to the same band noise power N0 * B as one-sided N0 over [0, +inf). Here N0/2 = '
            }
            <span className="font-mono tabular-nums">
              {(0.5 * snapshot.byId.baseband.n0OneSidedWPerHz).toExponential(2)}
            </span>{' '}
            W/Hz.
          </p>
          <p className="text-[11px] text-slate-600">
            {anyBelowThreshold
              ? 'At least one nonlinear detector (AM envelope, FM discriminator, or PM phase) has SNR_pre near or below 10 dB, so measured SNR_post drops below the high-SNR linear formula.'
              : 'All schemes are currently above threshold (SNR_pre > 10 dB), so measured Figure of Merit F closely tracks high-SNR closed-form theory.'}
          </p>
        </div>
      </div>

      {/* Measured vs Theory Table across all 5 Schemes + Baseband Reference */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Measured vs Theory SNR & Figure of Merit Table (Operating SNR_ref ={' '}
            {params.snrRefDb.toFixed(0)} dB)
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-600">
            F = SNR_post / SNR_ref · N = {snapshot.params.numSamples} samples @ fs ={' '}
            {(snapshot.params.fsHz / 1000).toFixed(1)} kHz
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Scheme & Detector</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">B_T / W</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">
                  SNR_pre (Meas / Theory)
                </th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">SNR_ref</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">
                  SNR_post (Meas / Theory)
                </th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">
                  Figure of Merit F (Meas / Theory)
                </th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                  F Diff / Regime
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {snapshot.schemes.map((row) => (
                <tr
                  key={row.id}
                  data-testid={`snr-row-${row.id}`}
                  className={
                    row.belowThresholdWarning
                      ? 'bg-amber-50/50 hover:bg-amber-50'
                      : 'hover:bg-slate-50/60'
                  }
                >
                  <td className="py-2.5 px-3 font-sans">
                    <div className="font-semibold text-slate-900">{row.label}</div>
                    <div className="text-[11px] text-slate-500">{row.detectorLabel}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                    {row.btRatioW.toFixed(1)} W
                  </td>
                  <td className="py-2.5 px-3 text-slate-900 whitespace-nowrap">
                    <div>{row.snrPreMeasuredDb.toFixed(2)} dB</div>
                    <div className="text-[11px] text-slate-500">
                      th: {row.snrPreTheoryDb.toFixed(2)} dB
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                    {row.snrRefTheoryDb.toFixed(2)} dB
                  </td>
                  <td className="py-2.5 px-3 text-slate-900 whitespace-nowrap">
                    <div className="font-semibold">{row.snrPostMeasuredDb.toFixed(2)} dB</div>
                    <div className="text-[11px] text-slate-500">
                      th: {row.snrPostTheoryDb.toFixed(2)} dB
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-900 whitespace-nowrap">
                    <div>
                      {formatLin(row.fomMeasuredLinear)} ({formatDb(row.fomMeasuredDb)})
                    </div>
                    <div className="text-[11px] text-slate-500">
                      th: {formatLin(row.fomTheoryLinear)} ({formatDb(row.fomTheoryDb)})
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <div
                      className={
                        row.belowThresholdWarning
                          ? 'font-semibold text-amber-700'
                          : Math.abs(row.fomDiffDb) <= 0.7
                            ? 'text-emerald-700 font-semibold'
                            : 'text-slate-700'
                      }
                    >
                      {formatDb(row.fomDiffDb)}
                    </div>
                    <div className="text-[10px] font-sans text-slate-500">
                      {row.belowThresholdWarning
                        ? `Below threshold (-${row.thresholdPenaltyDb.toFixed(1)} dB)`
                        : 'High-SNR match'}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Two Interactive Plots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <PlotCanvas
          title={
            sweep.axis === 'snr_pre'
              ? 'Measured Post-Detection SNR_post vs Pre-Detection SNR_pre'
              : 'Measured Post-Detection SNR_post vs Baseband Reference SNR_ref'
          }
          subtitle={
            sweep.axis === 'snr_pre'
              ? 'Equal pre-detection SNR per scheme; FM/PM show wideband gain above 10 dB and collapse below threshold'
              : 'Equal received power P_R and N0; vertical offset from Baseband Ref equals Figure of Merit F (dB)'
          }
          xLabel={
            sweep.axis === 'snr_pre' ? 'Pre-Detection SNR_pre (dB)' : 'Baseband Reference SNR_ref (dB)'
          }
          yLabel="Measured Output SNR_post (dB)"
          series={sweepSeries}
          markers={sweepMarkers}
          heightPx={310}
          testId="snr-sweep-plot"
        />

        <PlotCanvas
          title="Figure of Merit F (dB) vs FM Deviation Ratio D (High-SNR Regime)"
          subtitle="Tone modulation (Pm = 0.5 W): FM follows F = 1.5 D^2, surpassing DSB-SC/SSB above D = 0.82"
          xLabel="FM Deviation Ratio D = Df / W"
          yLabel="Figure of Merit F (dB)"
          series={fomCurveSeries}
          markers={fomMarkers}
          heightPx={310}
          testId="fom-vs-d-plot"
        />
      </div>
    </div>
  );
}
