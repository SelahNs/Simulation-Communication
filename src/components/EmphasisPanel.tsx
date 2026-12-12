/**
 * S3-03 Pre-/De-Emphasis & N10 FM Design Calculator Panel (ECEG-3174 Chapter 4).
 *
 * Covers:
 * - f_3dB slider with 75 us (2.12 kHz US) and 50 us (3.18 kHz EU) presets
 * - Bypass toggle
 * - Filter magnitude transfer curves (H_pe, H_de, flat cascade H_pe * H_de)
 * - Before/after simulated FM output noise PSD & measured vs theory SNR improvement
 * - Interactive N10 FM design calculator (with and without processing gain, Carson D < 1 warning)
 */

import { useMemo, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  computeN10Design,
  EMPHASIS_PRESETS,
  N10_DEFAULT_INPUT,
  simulatePreDeEmphasis,
  type N10DesignInput,
} from '../dsp/emphasis';
import { PlotCanvas, type PlotMarker, type PlotSeries } from './PlotCanvas';

export function EmphasisPanel() {
  const [f3dBHz, setF3dBHz] = useState<number>(Math.round(EMPHASIS_PRESETS.us_75us.f3dBHz));
  const [wHz, setWHz] = useState<number>(15000);
  const [bypass, setBypass] = useState<boolean>(false);
  const [n10Input, setN10Input] = useState<N10DesignInput>(() => ({ ...N10_DEFAULT_INPUT }));

  const emphResult = useMemo(
    () =>
      simulatePreDeEmphasis({
        f3dBHz,
        wHz,
        bypass,
      }),
    [f3dBHz, wHz, bypass],
  );

  const n10Result = useMemo(() => computeN10Design(n10Input), [n10Input]);

  const fKhzAxis = useMemo(() => {
    const out = new Float64Array(emphResult.fHz.length);
    for (let i = 0; i < emphResult.fHz.length; i++) out[i] = emphResult.fHz[i] / 1000;
    return out;
  }, [emphResult.fHz]);

  const transferSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Pre-emphasis |H_pe(f)| (Tx)',
        x: fKhzAxis,
        y: emphResult.hPreDb,
        color: '#2563EB',
        lineWidth: 2.0,
      },
      {
        label: 'De-emphasis |H_de(f)| (Rx)',
        x: fKhzAxis,
        y: emphResult.hDeDb,
        color: '#DC2626',
        lineWidth: 2.0,
      },
      {
        label: 'Net message cascade |H_pe * H_de|',
        x: fKhzAxis,
        y: emphResult.hCascadeDb,
        color: '#059669',
        dashed: true,
        lineWidth: 2.0,
      },
    ],
    [fKhzAxis, emphResult.hPreDb, emphResult.hDeDb, emphResult.hCascadeDb],
  );

  const transferMarkers: PlotMarker[] = useMemo(
    () =>
      bypass
        ? []
        : [
            {
              axis: 'x',
              value: f3dBHz / 1000,
              label: `f_3dB = ${(f3dBHz / 1000).toFixed(2)} kHz`,
              color: '#D97706',
            },
          ],
    [bypass, f3dBHz],
  );

  const noisePsdSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Before de-emphasis (measured parabolic)',
        x: fKhzAxis,
        y: emphResult.noisePsdBeforeMeasured,
        color: '#DC2626',
        lineWidth: 1.6,
      },
      {
        label: 'Before theory (N0 f^2 / Ac^2)',
        x: fKhzAxis,
        y: emphResult.noisePsdBeforeTheory,
        color: '#FCA5A5',
        dashed: true,
        lineWidth: 1.4,
      },
      {
        label: bypass ? 'Bypassed (unchanged)' : 'After de-emphasis (measured)',
        x: fKhzAxis,
        y: emphResult.noisePsdAfterMeasured,
        color: '#059669',
        lineWidth: 2.0,
      },
      {
        label: 'After theory (flattened above f_3dB)',
        x: fKhzAxis,
        y: emphResult.noisePsdAfterTheory,
        color: '#0F172A',
        dashed: true,
        lineWidth: 1.5,
      },
    ],
    [
      fKhzAxis,
      emphResult.noisePsdBeforeMeasured,
      emphResult.noisePsdBeforeTheory,
      emphResult.noisePsdAfterMeasured,
      emphResult.noisePsdAfterTheory,
      bypass,
    ],
  );

  const isUsPreset = Math.abs(f3dBHz - EMPHASIS_PRESETS.us_75us.f3dBHz) < 15;
  const isEuPreset = Math.abs(f3dBHz - EMPHASIS_PRESETS.eu_50us.f3dBHz) < 15;

  return (
    <div className="space-y-4" data-testid="emphasis-panel">
      {/* Section A: Pre-/De-Emphasis Interactive Workbench */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              1. FM Pre-Emphasis & De-Emphasis Workbench (S3-03)
            </h2>
            <p className="text-xs text-slate-600">
              Tx pre-emphasis boosts high audio frequencies (1 + j f/f_3dB) and Rx de-emphasis
              attenuates them by 1/(1 + j f/f_3dB), leaving the audio flat while crushing FM
              parabolic noise above f_3dB.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              data-testid="preset-75us"
              onClick={() => {
                setF3dBHz(Math.round(EMPHASIS_PRESETS.us_75us.f3dBHz));
                setWHz(15000);
                setBypass(false);
              }}
              className={`px-2.5 py-1.5 rounded-md border font-medium transition-colors ${
                !bypass && isUsPreset
                  ? 'bg-blue-50 border-blue-300 text-blue-900'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              75 us (2.12 kHz US)
            </button>
            <button
              type="button"
              data-testid="preset-50us"
              onClick={() => {
                setF3dBHz(Math.round(EMPHASIS_PRESETS.eu_50us.f3dBHz));
                setWHz(15000);
                setBypass(false);
              }}
              className={`px-2.5 py-1.5 rounded-md border font-medium transition-colors ${
                !bypass && isEuPreset
                  ? 'bg-blue-50 border-blue-300 text-blue-900'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              50 us (3.18 kHz EU)
            </button>
            <button
              type="button"
              data-testid="emphasis-bypass-toggle"
              onClick={() => setBypass((b) => !b)}
              className={`px-2.5 py-1.5 rounded-md border font-medium transition-colors ${
                bypass
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-900'
              }`}
            >
              {bypass ? 'Emphasis: BYPASSED' : 'Emphasis: ACTIVE'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Break Frequency f_3dB</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {(f3dBHz / 1000).toFixed(2)} kHz (tau = {emphResult.tauUs.toFixed(1)} us)
              </span>
            </div>
            <input
              type="range"
              min={500}
              max={15000}
              step={50}
              value={f3dBHz}
              disabled={bypass}
              onChange={(e) => setF3dBHz(Number(e.target.value))}
              className="w-full accent-blue-600 disabled:opacity-50"
            />
            <div className="text-[11px] text-slate-500">
              tau = 1 / (2 pi f_3dB); lower f_3dB suppresses more parabolic noise
            </div>
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Audio Bandwidth W</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {(wHz / 1000).toFixed(1)} kHz
              </span>
            </div>
            <input
              type="range"
              min={5000}
              max={20000}
              step={1000}
              value={wHz}
              onChange={(e) => setWHz(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
            <div className="text-[11px] text-slate-500">
              FM broadcast standard W = 15.0 kHz (x = W / f_3dB = {(wHz / f3dBHz).toFixed(2)})
            </div>
          </label>
        </div>

        {/* Measured vs Theory Readout Strip */}
        <div
          data-testid="emphasis-readouts"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums"
        >
          <div className="bg-emerald-50/70 border border-emerald-200 rounded p-2.5">
            <div className="font-sans text-[11px] text-emerald-800 font-medium">
              FM SNR Improvement (Measured / Theory)
            </div>
            <div className="text-sm font-bold text-emerald-950 mt-0.5">
              +{emphResult.snrImprovementMeasuredDb.toFixed(2)} dB
            </div>
            <div className="text-[11px] text-emerald-800">
              Theory: +{emphResult.snrImprovementTheoryDb.toFixed(2)} dB (diff{' '}
              {emphResult.improvementDiffDb >= 0 ? '+' : ''}
              {emphResult.improvementDiffDb.toFixed(2)} dB)
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="font-sans text-[11px] text-slate-600">Noise Power Before De-Emphasis</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {emphResult.noisePowerBeforeMeasured.toExponential(3)} Hz^2
            </div>
            <div className="text-[11px] text-slate-500">
              Theory: {emphResult.noisePowerBeforeTheory.toExponential(3)} Hz^2
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="font-sans text-[11px] text-slate-600">Noise Power After De-Emphasis</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {emphResult.noisePowerAfterMeasured.toExponential(3)} Hz^2
            </div>
            <div className="text-[11px] text-slate-500">
              Theory: {emphResult.noisePowerAfterTheory.toExponential(3)} Hz^2
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
            <div className="font-sans text-[11px] text-slate-600">Net Message Cascade Flatness</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {emphResult.maxCascadeRippleDb.toFixed(4)} dB
            </div>
            <div className="text-[11px] text-slate-500">H_pe(f) * H_de(f) = 1.000 (exact)</div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <PlotCanvas
            title="Pre-Emphasis & De-Emphasis Filter Magnitude Responses"
            subtitle={
              bypass
                ? 'Bypassed: 0 dB across all frequencies'
                : `1st-order RC networks at f_3dB = ${(f3dBHz / 1000).toFixed(2)} kHz (tau = ${emphResult.tauUs.toFixed(1)} us)`
            }
            xLabel="Audio Frequency f (kHz)"
            yLabel="Magnitude (dB)"
            series={transferSeries}
            markers={transferMarkers}
            heightPx={260}
            testId="emphasis-transfer-plot"
          />
          <PlotCanvas
            title="FM Output Noise PSD Before vs After De-Emphasis"
            subtitle="De-emphasis flattens the parabolic N0*f^2/Ac^2 noise above f_3dB, cutting total noise area sharply"
            xLabel="Audio Frequency f (kHz)"
            yLabel="Two-Sided PSD (Hz^2 / Hz)"
            series={noisePsdSeries}
            markers={transferMarkers}
            heightPx={260}
            testId="emphasis-noise-psd-plot"
          />
        </div>
      </div>

      {/* Section B: Interactive N10 FM Design Calculator */}
      <div
        data-testid="n10-design-calculator"
        className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              2. Course Vector N10 — FM Deviation & Bandwidth Design Calculator
            </h2>
            <p className="text-xs text-slate-600">
              Solves SNR_post = 6 * D^2 * (D + 1) * Pm * SNR_pre and Carson bandwidth B_T = 2*(D +
              1)*W without and with pre-/de-emphasis processing gain.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setN10Input({ ...N10_DEFAULT_INPUT })}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>N10 Defaults</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Message Power Pm (W)</span>
            <input
              type="number"
              step="0.1"
              value={n10Input.pmWatt}
              onChange={(e) => setN10Input((p) => ({ ...p, pmWatt: Number(e.target.value) || 0.01 }))}
              className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Message Bandwidth W (Hz)</span>
            <input
              type="number"
              step="1000"
              value={n10Input.wHz}
              onChange={(e) => setN10Input((p) => ({ ...p, wHz: Number(e.target.value) || 1000 }))}
              className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Pre-Detection SNR_pre (dB)</span>
            <input
              type="number"
              step="1"
              value={n10Input.snrPreDb}
              onChange={(e) => setN10Input((p) => ({ ...p, snrPreDb: Number(e.target.value) }))}
              className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Required SNR_post (dB)</span>
            <input
              type="number"
              step="1"
              value={n10Input.reqSnrPostDb}
              onChange={(e) => setN10Input((p) => ({ ...p, reqSnrPostDb: Number(e.target.value) }))}
              className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Emphasis Gain (dB)</span>
            <input
              type="number"
              step="0.5"
              value={n10Input.processingGainDb}
              onChange={(e) =>
                setN10Input((p) => ({ ...p, processingGainDb: Number(e.target.value) || 0 }))
              }
              className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Case 1: Without Processing Gain */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-1.5">
            <div className="font-semibold text-slate-900">
              Without Processing Gain (Target SNR_post = {n10Result.withoutGain.effectiveReqSnrPostDb.toFixed(1)} dB)
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono tabular-nums pt-1">
              <div className="bg-white border border-slate-200 rounded p-2">
                <div className="font-sans text-[10px] text-slate-500">Required D</div>
                <div className="text-sm font-bold text-slate-900">
                  {n10Result.withoutGain.dSolution.toFixed(2)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded p-2">
                <div className="font-sans text-[10px] text-slate-500">Peak Dev Df</div>
                <div className="text-sm font-bold text-slate-900">
                  {(n10Result.withoutGain.dfHz / 1000).toFixed(1)} kHz
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded p-2">
                <div className="font-sans text-[10px] text-slate-500">Carson B_T</div>
                <div className="text-sm font-bold text-blue-800">
                  {(n10Result.withoutGain.carsonBtHz / 1000).toFixed(1)} kHz
                </div>
              </div>
            </div>
            {n10Result.withoutGain.carsonSmallDWarning && (
              <div className="flex items-center gap-1.5 text-[11px] text-amber-800 pt-1">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                <span>WARN-CARSON-SMALL-D: D &lt; 1, so Carson B_T is an approximation.</span>
              </div>
            )}
          </div>

          {/* Case 2: With Processing / Emphasis Gain */}
          <div className="bg-emerald-50/50 border border-emerald-200 rounded-md p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-emerald-950">
                With +{n10Input.processingGainDb.toFixed(1)} dB Emphasis Gain (Eff. Target ={' '}
                {n10Result.withGain.effectiveReqSnrPostDb.toFixed(1)} dB)
              </span>
              <span className="font-mono text-[11px] font-semibold text-emerald-800">
                Saves {(n10Result.bandwidthSavedHz / 1000).toFixed(1)} kHz (
                {n10Result.bandwidthSavedPct.toFixed(1)}%)
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono tabular-nums pt-1">
              <div className="bg-white border border-emerald-200 rounded p-2">
                <div className="font-sans text-[10px] text-slate-500">Required D</div>
                <div className="text-sm font-bold text-emerald-900">
                  {n10Result.withGain.dSolution.toFixed(2)}
                </div>
              </div>
              <div className="bg-white border border-emerald-200 rounded p-2">
                <div className="font-sans text-[10px] text-slate-500">Peak Dev Df</div>
                <div className="text-sm font-bold text-emerald-900">
                  {(n10Result.withGain.dfHz / 1000).toFixed(1)} kHz
                </div>
              </div>
              <div className="bg-white border border-emerald-200 rounded p-2">
                <div className="font-sans text-[10px] text-slate-500">Carson B_T</div>
                <div className="text-sm font-bold text-emerald-800">
                  {(n10Result.withGain.carsonBtHz / 1000).toFixed(1)} kHz
                </div>
              </div>
            </div>
            {n10Result.withGain.carsonSmallDWarning && (
              <div className="flex items-center gap-1.5 text-[11px] text-amber-900 pt-1">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                <span>
                  {
                    'WARN-CARSON-SMALL-D: D < 1 (transition between NBFM and WBFM), so Carson B_T = 2(D+1)W is an approximation.'
                  }
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
