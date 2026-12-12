/**
 * S3-02 FM Noise Behaviour Panel (ECEG-3174 Chapter 4).
 *
 * Covers:
 * - Zero-crossing jitter at 30 / 20 / 10 / 0 dB carrier SNR
 * - Measured output noise PSD: PM flat (N0 / Ac^2) vs FM parabolic (N0 f^2 / Ac^2) [N12]
 * - FM threshold sweep across D = 1, 2, 5 with knee near 10 dB
 * - Click noise waveform + click rate + Limiter-Below-Threshold warning
 * - N11 DSB-SC vs FM threshold-failure scenario inspector
 * - Deviation-doubling (+6 dB SNR gain) vs Carson bandwidth B_T growth
 */

import { useMemo, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  evaluateDeviationDoublingTradeoff,
  evaluateN11Scenario,
  measureAngleOutputNoisePsd,
  N11_DEFAULT_SCENARIO,
  runFmThresholdSweep,
  simulateFmClickDemo,
  simulateZeroCrossingJitter,
  type N11ScenarioInput,
} from '../dsp/fmNoise';
import { PlotCanvas, type PlotMarker, type PlotSeries } from './PlotCanvas';

export function FmNoisePanel() {
  const [selectedZcSnr, setSelectedZcSnr] = useState<number>(10);
  const [psdWKhz, setPsdWKhz] = useState<number>(15);
  const [psdAcV, setPsdAcV] = useState<number>(2.0);
  const [clickSnrPreDb, setClickSnrPreDb] = useState<number>(6);
  const [clickD, setClickD] = useState<number>(2);
  const [n11Input, setN11Input] = useState<N11ScenarioInput>(() => ({ ...N11_DEFAULT_SCENARIO }));

  const zcAnalysis = useMemo(() => simulateZeroCrossingJitter([30, 20, 10, 0]), []);
  const activeZc = useMemo(
    () => zcAnalysis.cases.find((c) => c.snrCarrierDb === selectedZcSnr) ?? zcAnalysis.cases[2],
    [zcAnalysis, selectedZcSnr],
  );

  const psdResult = useMemo(
    () =>
      measureAngleOutputNoisePsd({
        acV: psdAcV,
        n0OneSidedWPerHz: 1e-10,
        wHz: psdWKhz * 1000,
      }),
    [psdAcV, psdWKhz],
  );

  const thresholdSweep = useMemo(() => runFmThresholdSweep([1, 2, 5]), []);
  const clickDemo = useMemo(
    () => simulateFmClickDemo(clickSnrPreDb, clickD),
    [clickSnrPreDb, clickD],
  );
  const devDoubling = useMemo(() => evaluateDeviationDoublingTradeoff(), []);
  const n11Result = useMemo(() => evaluateN11Scenario(n11Input), [n11Input]);

  // --- Plot Series ---
  const zcWaveSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Clean carrier',
        x: activeZc.tMs,
        y: activeZc.cleanWaveform,
        color: '#94A3B8',
        dashed: true,
        lineWidth: 1.5,
      },
      {
        label: `Noisy carrier (${activeZc.snrCarrierDb} dB SNR)`,
        x: activeZc.tMs,
        y: activeZc.noisyWaveform,
        color: '#2563EB',
        lineWidth: 1.8,
      },
    ],
    [activeZc],
  );

  const zcJitterSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: `Zero-crossing jitter (${activeZc.snrCarrierDb} dB)`,
        x: activeZc.crossingIndex,
        y: activeZc.jitterUs,
        color: activeZc.snrCarrierDb <= 10 ? '#DC2626' : '#059669',
        mode: 'stem',
        lineWidth: 1.5,
      },
    ],
    [activeZc],
  );

  const fKhzAxis = useMemo(() => {
    const out = new Float64Array(psdResult.fHz.length);
    for (let i = 0; i < psdResult.fHz.length; i++) out[i] = psdResult.fHz[i] / 1000;
    return out;
  }, [psdResult.fHz]);

  const pmPsdSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'PM measured Welch PSD',
        x: fKhzAxis,
        y: psdResult.pmPsdMeasured,
        color: '#7C3AED',
        lineWidth: 1.8,
      },
      {
        label: 'Theory: N0 / Ac^2 (flat)',
        x: fKhzAxis,
        y: psdResult.pmPsdTheory,
        color: '#0F172A',
        dashed: true,
        lineWidth: 2.0,
      },
    ],
    [fKhzAxis, psdResult.pmPsdMeasured, psdResult.pmPsdTheory],
  );

  const fmPsdSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'FM measured Welch PSD',
        x: fKhzAxis,
        y: psdResult.fmPsdMeasured,
        color: '#2563EB',
        lineWidth: 1.8,
      },
      {
        label: 'Theory: N0 * f^2 / Ac^2 (parabolic)',
        x: fKhzAxis,
        y: psdResult.fmPsdTheory,
        color: '#DC2626',
        dashed: true,
        lineWidth: 2.0,
      },
    ],
    [fKhzAxis, psdResult.fmPsdMeasured, psdResult.fmPsdTheory],
  );

  const thresholdSeries: PlotSeries[] = useMemo(() => {
    const colors = ['#059669', '#2563EB', '#7C3AED'];
    const list: PlotSeries[] = [];
    thresholdSweep.curves.forEach((c, idx) => {
      list.push({
        label: `${c.label} meas`,
        x: thresholdSweep.snrPreDb,
        y: c.snrPostMeasuredDb,
        color: colors[idx % colors.length],
        lineWidth: 2.2,
      });
      list.push({
        label: `D=${c.dValue} high-SNR theory`,
        x: thresholdSweep.snrPreDb,
        y: c.snrPostTheoryDb,
        color: colors[idx % colors.length],
        dashed: true,
        lineWidth: 1.2,
      });
    });
    return list;
  }, [thresholdSweep]);

  const thresholdMarkers: PlotMarker[] = useMemo(
    () => [
      { axis: 'x', value: 10, label: 'FM threshold knee (~10 dB)', color: '#D97706' },
      { axis: 'x', value: clickSnrPreDb, label: `Click view (${clickSnrPreDb} dB)`, color: '#DC2626' },
    ],
    [clickSnrPreDb],
  );

  const clickSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Clean demodulated tone (Hz)',
        x: clickDemo.tMs,
        y: clickDemo.cleanDemodHz,
        color: '#0F172A',
        dashed: true,
        lineWidth: 1.6,
      },
      {
        label: `Noisy FM discriminator (${clickSnrPreDb} dB SNR_pre)`,
        x: clickDemo.tMs,
        y: clickDemo.noisyDemodHz,
        color: clickDemo.belowThreshold ? '#DC2626' : '#2563EB',
        lineWidth: 1.5,
      },
    ],
    [clickDemo, clickSnrPreDb],
  );

  const devFomSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'FM theory F = 1.5 D^2 (dB)',
        x: devDoubling.dValues,
        y: devDoubling.fomTheoryDb,
        color: '#93C5FD',
        dashed: true,
        lineWidth: 2.0,
      },
      {
        label: 'FM measured F (dB)',
        x: devDoubling.dValues,
        y: devDoubling.fomMeasuredDb,
        color: '#2563EB',
        lineWidth: 2.2,
      },
    ],
    [devDoubling],
  );

  const devBtSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Carson B_T / W = 2*(D + 1)',
        x: devDoubling.dValues,
        y: devDoubling.btRatioW,
        color: '#D97706',
        lineWidth: 2.2,
      },
    ],
    [devDoubling],
  );

  return (
    <div className="space-y-4" data-testid="fm-noise-panel">
      {/* Section A: Zero-Crossing Jitter at 30/20/10/0 dB */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              1. Carrier Zero-Crossing Jitter vs Carrier SNR (30 / 20 / 10 / 0 dB)
            </h2>
            <p className="text-xs text-slate-600">
              FM encodes information in zero-crossing timing; additive noise displaces crossings by
              rms phase jitter sigma_phi = 1 / sqrt(2 * SNR_c) at high SNR.
            </p>
          </div>
          <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50 text-xs">
            {[30, 20, 10, 0].map((snr) => (
              <button
                key={snr}
                type="button"
                data-testid={`zc-snr-${snr}`}
                onClick={() => setSelectedZcSnr(snr)}
                className={`px-2.5 py-1 rounded font-mono font-medium transition-colors ${
                  selectedZcSnr === snr
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {snr} dB
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
            <thead className="bg-slate-50 border-y border-slate-200 text-slate-600 font-sans">
              <tr>
                <th className="py-2 px-3 font-semibold">Carrier SNR</th>
                <th className="py-2 px-3 font-semibold">Measured RMS Time Jitter</th>
                <th className="py-2 px-3 font-semibold">Measured RMS Phase Jitter</th>
                <th className="py-2 px-3 font-semibold">High-SNR Theory (1/sqrt(2 SNR))</th>
                <th className="py-2 px-3 font-semibold text-right">Regime</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {zcAnalysis.cases.map((c) => (
                <tr
                  key={c.snrCarrierDb}
                  className={
                    c.snrCarrierDb === selectedZcSnr ? 'bg-blue-50/50' : 'hover:bg-slate-50/60'
                  }
                >
                  <td className="py-1.5 px-3 font-semibold text-slate-900">{c.snrCarrierDb} dB</td>
                  <td className="py-1.5 px-3 text-slate-800">{c.rmsTimeJitterUs.toFixed(2)} us</td>
                  <td className="py-1.5 px-3 text-slate-900">
                    {c.rmsPhaseJitterRad.toFixed(4)} rad ({((c.rmsPhaseJitterRad * 180) / Math.PI).toFixed(1)} deg)
                  </td>
                  <td className="py-1.5 px-3 text-slate-600">
                    {c.theoryPhaseJitterRad.toFixed(4)} rad
                  </td>
                  <td className="py-1.5 px-3 text-right font-sans">
                    <span
                      className={
                        c.snrCarrierDb >= 20
                          ? 'text-emerald-700 font-medium'
                          : c.snrCarrierDb === 10
                            ? 'text-amber-700 font-medium'
                            : 'text-red-700 font-semibold'
                      }
                    >
                      {c.snrCarrierDb >= 20
                        ? 'Linear small-angle'
                        : c.snrCarrierDb === 10
                          ? 'Threshold knee'
                          : 'Severe jitter / slips'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <PlotCanvas
            title={`Noisy Carrier Waveform at ${activeZc.snrCarrierDb} dB SNR (fc = ${zcAnalysis.fcHz} Hz)`}
            subtitle="Zoomed 5 carrier cycles showing horizontal zero-crossing displacement"
            xLabel="Time (ms)"
            yLabel="Amplitude (V)"
            series={zcWaveSeries}
            markers={[{ axis: 'y', value: 0, label: '0 V crossing', color: '#64748B' }]}
            heightPx={230}
            testId="zc-waveform-plot"
          />
          <PlotCanvas
            title={`Rising Zero-Crossing Jitter Sequence (${activeZc.snrCarrierDb} dB SNR)`}
            subtitle={`Measured RMS jitter = ${activeZc.rmsTimeJitterUs.toFixed(2)} us across ${activeZc.crossingCount} carrier cycles`}
            xLabel="Carrier Cycle Index"
            yLabel="Timing Error delta_t (us)"
            series={zcJitterSeries}
            markers={[{ axis: 'y', value: 0, label: 'Ideal', color: '#64748B' }]}
            heightPx={230}
            testId="zc-jitter-plot"
          />
        </div>
      </div>

      {/* Section B: Measured Output Noise PSD (PM Flat vs FM Parabolic — N12) */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3" data-testid="n12-psd-section">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              2. Measured Output Noise PSD: PM Flat vs FM Parabolic (Course Vector N12)
            </h2>
            <p className="text-xs text-slate-600">
              Two-sided Welch PSD from calibrated complex-baseband AWGN (N0 = 1.0e-10 W/Hz): PM is
              flat (N0 / Ac^2) while FM differentiation shapes noise parabolically (N0 * f^2 / Ac^2).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-slate-700 font-medium">W:</span>
              <input
                type="range"
                min={5}
                max={15}
                step={1}
                value={psdWKhz}
                onChange={(e) => setPsdWKhz(Number(e.target.value))}
                className="w-24 accent-blue-600"
              />
              <span className="font-mono font-semibold text-slate-900 w-12">{psdWKhz} kHz</span>
            </label>
            <label className="flex items-center gap-2">
              <span className="text-slate-700 font-medium">Ac:</span>
              <input
                type="range"
                min={1}
                max={4}
                step={0.5}
                value={psdAcV}
                onChange={(e) => setPsdAcV(Number(e.target.value))}
                className="w-24 accent-blue-600"
              />
              <span className="font-mono font-semibold text-slate-900 w-10">{psdAcV.toFixed(1)} V</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="font-sans text-[11px] text-slate-600">PM Output Noise Power (2W N0/Ac^2)</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              Meas: {psdResult.pmPowerMeasured.toExponential(3)} rad^2
            </div>
            <div className="text-[11px] text-slate-500">
              Th: {psdResult.pmPowerTheory.toExponential(3)} ({psdResult.pmPowerErrPct.toFixed(2)}% err)
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="font-sans text-[11px] text-slate-600">FM Output Noise Power (2W^3 N0 / 3Ac^2)</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              Meas: {psdResult.fmPowerMeasured.toExponential(3)} Hz^2
            </div>
            <div className="text-[11px] text-slate-500">
              Th: {psdResult.fmPowerTheory.toExponential(3)} ({psdResult.fmPowerErrPct.toFixed(2)}% err)
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="font-sans text-[11px] text-slate-600">FM Parabolic Check S(0.8W)/S(0.4W)</div>
            <div className="font-semibold text-blue-800 mt-0.5">
              Meas: {psdResult.fmParabolicRatioMeasured.toFixed(2)}x
            </div>
            <div className="text-[11px] text-slate-500">Theory: 4.00x (f^2 law)</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="font-sans text-[11px] text-slate-600">PM Flatness Check S(0.8W)/S(0.4W)</div>
            <div className="font-semibold text-violet-800 mt-0.5">
              Meas: {psdResult.pmFlatnessRatioMeasured.toFixed(2)}x
            </div>
            <div className="text-[11px] text-slate-500">Theory: 1.00x (flat PSD)</div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <PlotCanvas
            title="PM Output Noise PSD S_no,PM(f) — Flat Spectrum"
            subtitle="Two-sided PSD over [0, W]; total power integrated over [-W, +W] = 2 W N0 / Ac^2"
            xLabel="Baseband Frequency f (kHz)"
            yLabel="PSD (rad^2 / Hz)"
            series={pmPsdSeries}
            heightPx={250}
            testId="pm-noise-psd-plot"
          />
          <PlotCanvas
            title="FM Output Noise PSD S_no,FM(f) — Parabolic f^2 Spectrum"
            subtitle="Two-sided PSD over [0, W]; high audio frequencies suffer most -> motivates pre-/de-emphasis"
            xLabel="Baseband Frequency f (kHz)"
            yLabel="PSD (Hz^2 / Hz)"
            series={fmPsdSeries}
            heightPx={250}
            testId="fm-noise-psd-plot"
          />
        </div>
      </div>

      {/* Section C: FM Threshold Sweep, Click Noise, Limiter Warning & N11 */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              3. FM Threshold Sweep (D = 1, 2, 5), Click Noise & Limiter-Below-Threshold Warning
            </h2>
            <p className="text-xs text-slate-600">
              Below SNR_pre ~ 10 dB, noisy carrier phasors encircle the origin, creating +/- 2pi
              phase-slip clicks that collapse SNR_post sharply below the high-SNR line.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              <span className="font-medium text-slate-700">Click View SNR_pre:</span>
              <input
                type="range"
                min={2}
                max={20}
                step={1}
                value={clickSnrPreDb}
                onChange={(e) => setClickSnrPreDb(Number(e.target.value))}
                className="w-28 accent-blue-600"
              />
              <span className="font-mono font-semibold text-slate-900 w-10">{clickSnrPreDb} dB</span>
            </label>
            <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50">
              {[1, 2, 5].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setClickD(d)}
                  className={`px-2 py-0.5 rounded font-mono font-medium ${
                    clickD === d ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  D={d}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* WARN-LIMITER-BELOW-THRESHOLD Banner */}
        <div
          data-testid="limiter-threshold-warning"
          className={`border rounded-md px-3.5 py-2.5 flex items-start gap-2.5 text-xs ${
            clickDemo.belowThreshold
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          <AlertTriangle
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              clickDemo.belowThreshold ? 'text-amber-600' : 'text-slate-500'
            }`}
            aria-hidden="true"
          />
          <div>
            <span className="font-semibold">
              {clickDemo.belowThreshold
                ? 'WARN-LIMITER-BELOW-THRESHOLD (Active): '
                : 'Limiter-Below-Threshold Principle: '}
            </span>
            A hard limiter strips AM noise only above threshold. Below SNR_pre ~ 10 dB, noise
            exceeds the carrier envelope and causes 2pi phase encirclements (clicks) that pass
            straight through any limiter. Current view ({clickSnrPreDb} dB, D={clickD}):{' '}
            <span className="font-mono font-semibold">
              {clickDemo.clickCount} clicks ({clickDemo.clickRatePerSec.toFixed(0)} clicks/s)
            </span>
            , measured SNR_post ={' '}
            <span className="font-mono font-semibold">{clickDemo.snrPostMeasuredDb.toFixed(1)} dB</span>{' '}
            vs high-SNR theory{' '}
            <span className="font-mono">{clickDemo.snrPostTheoryDb.toFixed(1)} dB</span> (penalty{' '}
            <span className="font-mono font-semibold">
              {clickDemo.thresholdPenaltyDb.toFixed(1)} dB
            </span>
            ).
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <PlotCanvas
            title="FM Threshold Sweep Across D = 1, 2, 5 (Measured vs High-SNR Theory)"
            subtitle="All curves bend downward sharply near SNR_pre = 10 dB (higher D has larger gain above threshold)"
            xLabel="Pre-Detection SNR_pre (dB)"
            yLabel="Output SNR_post (dB)"
            series={thresholdSeries}
            markers={thresholdMarkers}
            heightPx={280}
            testId="fm-threshold-sweep-plot"
          />
          <PlotCanvas
            title={`FM Discriminator Output & Click Spikes (SNR_pre = ${clickSnrPreDb} dB, D = ${clickD})`}
            subtitle={`Detected ${clickDemo.clickCount} origin encirclement clicks (${clickDemo.clickRatePerSec.toFixed(0)} /s)`}
            xLabel="Time (ms)"
            yLabel="Recovered Frequency Dev (Hz)"
            series={clickSeries}
            heightPx={280}
            testId="fm-click-waveform-plot"
          />
        </div>

        {/* N11 Course Scenario Inspector */}
        <div
          data-testid="n11-scenario-card"
          className="border border-slate-200 rounded-md p-3.5 bg-slate-50/60 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-800">
                Course Scenario N11 — High-SNR FM Formula vs Real Pre-Detection Threshold Failure
              </h3>
              <p className="text-xs text-slate-600">
                {
                  'Shows why checking only high-SNR SNR_post is dangerous: FM predicts 21.8 dB (> 20 dB) while SNR_pre = -7.0 dB in 500 kHz is far below the 10 dB threshold.'
                }
              </p>
            </div>
            <button
              type="button"
              onClick={() => setN11Input({ ...N11_DEFAULT_SCENARIO })}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>N11 Defaults</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
            <label className="space-y-0.5">
              <span className="text-[11px] text-slate-600">Pt (W)</span>
              <input
                type="number"
                value={n11Input.ptWatt}
                onChange={(e) => setN11Input((p) => ({ ...p, ptWatt: Number(e.target.value) || 0 }))}
                className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-slate-600">Loss (dB)</span>
              <input
                type="number"
                value={n11Input.channelLossDb}
                onChange={(e) =>
                  setN11Input((p) => ({ ...p, channelLossDb: Number(e.target.value) || 0 }))
                }
                className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-slate-600">W (Hz)</span>
              <input
                type="number"
                value={n11Input.wHz}
                onChange={(e) => setN11Input((p) => ({ ...p, wHz: Number(e.target.value) || 1 }))}
                className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-slate-600">B_T (Hz)</span>
              <input
                type="number"
                value={n11Input.btHz}
                onChange={(e) => setN11Input((p) => ({ ...p, btHz: Number(e.target.value) || 1 }))}
                className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-slate-600">N0 (W/Hz)</span>
              <input
                type="number"
                step="1e-10"
                value={n11Input.n0OneSidedWPerHz}
                onChange={(e) =>
                  setN11Input((p) => ({ ...p, n0OneSidedWPerHz: Number(e.target.value) || 1e-12 }))
                }
                className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-slate-600">Pm (W)</span>
              <input
                type="number"
                step="0.5"
                value={n11Input.pmWatt}
                onChange={(e) => setN11Input((p) => ({ ...p, pmWatt: Number(e.target.value) || 0 }))}
                className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-slate-600">kf (rad/s/V)</span>
              <input
                type="number"
                step="10000"
                value={n11Input.kfRadPerSecPerV}
                onChange={(e) =>
                  setN11Input((p) => ({ ...p, kfRadPerSecPerV: Number(e.target.value) || 0 }))
                }
                className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums">
            <div className="bg-white border border-slate-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Received Power & Baseband Ref</div>
              <div className="font-semibold text-slate-900">
                P_R = {n11Result.prWatt.toExponential(2)} W
              </div>
              <div className="text-slate-700">
                SNR_ref = {n11Result.snrRefLinear.toFixed(2)} ({n11Result.snrRefDb.toFixed(2)} dB)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-slate-500">DSB-SC Post-Detection</div>
              <div className="font-semibold text-slate-900">{n11Result.dsbPostDb.toFixed(2)} dB</div>
              <div
                className={`font-sans text-[11px] font-semibold ${
                  n11Result.dsbMeetsReq ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {n11Result.dsbMeetsReq ? 'Meets' : 'FAILS'} {n11Input.reqSnrPostDb} dB target
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-slate-500">
                FM High-SNR Formula (kf={(n11Result.kfHzPerV / 1000).toFixed(2)} kHz/V)
              </div>
              <div className="font-semibold text-slate-900">
                F = {n11Result.fmFomLinear.toFixed(2)} {'->'} {n11Result.fmHighSnrPostDb.toFixed(2)} dB
              </div>
              <div className="font-sans text-[11px] text-slate-600">
                {n11Result.fmHighSnrMeetsReq ? 'Passes high-SNR formula ONLY' : 'Fails high-SNR formula'}
              </div>
            </div>
            <div
              className={`border rounded p-2.5 ${
                n11Result.fmBelowThresholdWarning
                  ? 'bg-red-50 border-red-300 text-red-950'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-950'
              }`}
            >
              <div className="font-sans text-[11px] font-semibold">
                FM Pre-Detection SNR in {(n11Input.btHz / 1000).toFixed(0)} kHz
              </div>
              <div className="font-bold text-sm">SNR_pre = {n11Result.fmSnrPreDb.toFixed(2)} dB</div>
              <div className="font-sans text-[11px] font-semibold">
                {n11Result.fmBelowThresholdWarning
                  ? `BELOW 10 dB THRESHOLD (${n11Result.thresholdMarginDb.toFixed(1)} dB margin) — formula invalid!`
                  : `Above threshold (+${n11Result.thresholdMarginDb.toFixed(1)} dB margin)`}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Section D: Deviation-Doubling (+6 dB) & Carson Bandwidth Growth */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            4. Deviation-Doubling (+6 dB SNR Gain) vs Carson Bandwidth B_T Growth
          </h2>
          <p className="text-xs text-slate-600">
            Doubling D quadruples Figure of Merit F = 1.5 * D^2 (+6.02 dB SNR gain) while expanding
            transmission bandwidth B_T = 2*(D + 1)*W linearly with D (exponential power-vs-bandwidth
            trade-off above threshold).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
            <thead className="bg-slate-50 border-y border-slate-200 text-slate-600 font-sans">
              <tr>
                <th className="py-2 px-3 font-semibold">Deviation Ratio D</th>
                <th className="py-2 px-3 font-semibold">Carson B_T / W</th>
                <th className="py-2 px-3 font-semibold">B_T (at W = 15 kHz)</th>
                <th className="py-2 px-3 font-semibold">Theory F = 1.5 D^2</th>
                <th className="py-2 px-3 font-semibold">Measured F (dB)</th>
                <th className="py-2 px-3 font-semibold text-right">Gain per Doubling</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {devDoubling.doublingRows.map((r) => (
                <tr key={r.dValue} className="hover:bg-slate-50/60">
                  <td className="py-1.5 px-3 font-semibold text-slate-900">D = {r.dValue.toFixed(1)}</td>
                  <td className="py-1.5 px-3 text-slate-700">{r.btRatioW.toFixed(1)} W</td>
                  <td className="py-1.5 px-3 text-slate-700">{r.btKhzAt15k.toFixed(0)} kHz</td>
                  <td className="py-1.5 px-3 text-slate-700">
                    {r.fomTheoryLinear.toFixed(2)} ({r.fomTheoryDb >= 0 ? '+' : ''}
                    {r.fomTheoryDb.toFixed(2)} dB)
                  </td>
                  <td className="py-1.5 px-3 font-semibold text-blue-800">
                    {r.fomMeasuredDb >= 0 ? '+' : ''}
                    {r.fomMeasuredDb.toFixed(2)} dB
                  </td>
                  <td className="py-1.5 px-3 text-right font-semibold text-emerald-700">
                    {r.gainVsPrevDoublingDb !== null
                      ? `+${r.gainVsPrevDoublingDb.toFixed(2)} dB (th +6.02)`
                      : 'baseline'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <PlotCanvas
            title="FM Figure of Merit Gain vs Deviation Ratio D (+6 dB per Doubling)"
            subtitle="Measured high-SNR F tracks 10 log10(1.5 D^2) across 4 octaves of D"
            xLabel="Deviation Ratio D = Df / W"
            yLabel="Figure of Merit F (dB)"
            series={devFomSeries}
            heightPx={240}
            testId="dev-doubling-fom-plot"
          />
          <PlotCanvas
            title="Carson Transmission Bandwidth Growth B_T / W = 2*(D + 1)"
            subtitle="Doubling D gives +6 dB SNR at the cost of nearly doubling occupied RF bandwidth"
            xLabel="Deviation Ratio D = Df / W"
            yLabel="Normalized Bandwidth B_T / W"
            series={devBtSeries}
            heightPx={240}
            testId="dev-doubling-bt-plot"
          />
        </div>
      </div>
    </div>
  );
}
