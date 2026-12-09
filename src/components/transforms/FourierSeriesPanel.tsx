/**
 * Chapter 1 Sub-Lab 1: Fourier Series Synthesis, Square-Wave Coefficients,
 * Parseval Power-Fraction Table, and Gibbs Phenomenon (F1).
 */

import { useMemo, useState } from 'react';
import {
  numericalFourierSeriesCoeffs,
  squareWaveFourierCoeff,
  squareWaveFourierStudy,
} from '../../dsp/transforms';
import { PlotCanvas, type PlotMarker } from '../PlotCanvas';

const PRESET_HARMONICS = [1, 3, 5, 7, 15, 51];

export function FourierSeriesPanel() {
  const [maxHarmonic, setMaxHarmonic] = useState<number>(7);
  const [f0Hz, setF0Hz] = useState<number>(1000);
  const [ampV, setAmpV] = useState<number>(1.0);
  const [specMode, setSpecMode] = useState<'cn' | 'psd'>('cn');

  const analysis = useMemo(() => {
    const fsHz = Math.max(200000, f0Hz * 200);
    const study = squareWaveFourierStudy(maxHarmonic, f0Hz, fsHz, 2, ampV);

    // One exact period of ideal +/-ampV 50% even square wave for numerical DFT c_n check
    const nOnePeriod = 2048;
    const onePeriod = new Float64Array(nOnePeriod);
    for (let k = 0; k < nOnePeriod; k++) {
      const phase = k / nOnePeriod;
      const centered = phase > 0.5 ? phase - 1 : phase;
      onePeriod[k] = Math.abs(centered) <= 0.25 ? ampV : -ampV;
    }
    const numericalCoeffs = numericalFourierSeriesCoeffs(onePeriod, Math.max(7, Math.min(maxHarmonic, 15)));
    const numMap = new Map<number, number>();
    for (const c of numericalCoeffs) numMap.set(c.n, c.re);

    const tMs = new Float64Array(study.tSec.length);
    for (let i = 0; i < tMs.length; i++) tMs[i] = study.tSec[i] * 1000;

    // Limit displayed stem range to [-25, 25] so stems remain crisp
    const dispLimit = Math.min(maxHarmonic, 25);
    const stemN: number[] = [];
    const stemY: number[] = [];
    for (const c of study.coeffs) {
      if (Math.abs(c.n) <= dispLimit) {
        stemN.push(c.n);
        stemY.push(specMode === 'cn' ? c.re : c.power);
      }
    }

    const inspectIndices = [0, 1, 2, 3, 4, 5, 7];
    const coeffRows = inspectIndices.map((n) => {
      const exact = squareWaveFourierCoeff(n, ampV);
      const num = numMap.get(n) ?? 0;
      return {
        n,
        freqHz: n * f0Hz,
        exactCn: exact,
        numericalCn: num,
        psdLineW: exact * exact,
        diff: Math.abs(num - exact),
      };
    });

    const gibbsTargetV = ampV + 2 * ampV * 0.08948987;

    return {
      study,
      tMs,
      stemN: new Float64Array(stemN),
      stemY: new Float64Array(stemY),
      coeffRows,
      gibbsTargetV,
    };
  }, [maxHarmonic, f0Hz, ampV, specMode]);

  const timeMarkers: PlotMarker[] = [
    { axis: 'y', value: ampV, label: `+A = ${ampV.toFixed(2)} V`, color: '#64748B' },
    {
      axis: 'y',
      value: analysis.gibbsTargetV,
      label: `Gibbs limit (~8.95%): ${analysis.gibbsTargetV.toFixed(3)} V`,
      color: '#D97706',
    },
  ];

  const gibbsDiffPct = Math.abs(analysis.study.gibbsOvershootPct - 8.95);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Controls */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="border-b border-slate-100 pb-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Fourier Series Synthesis (Square Wave, 50% Duty)
          </h2>
          <p className="text-xs text-slate-500">
            x(t) = (4A/pi)[cos(2 pi f0 t) - (1/3)cos(6 pi f0 t) + ...]
          </p>
        </div>

        {/* Max Harmonic N */}
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <label htmlFor="fs-max-n" className="font-medium text-slate-700">
              Max harmonic N
            </label>
            <span className="font-mono tabular-nums text-slate-900">N = {maxHarmonic}</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              id="fs-max-n"
              type="range"
              min={1}
              max={99}
              step={1}
              value={maxHarmonic}
              onChange={(e) => setMaxHarmonic(Number(e.target.value))}
              className="flex-1 accent-blue-600"
            />
            <input
              aria-label="Max harmonic N"
              type="number"
              min={1}
              max={199}
              step={1}
              value={maxHarmonic}
              onChange={(e) => {
                const v = Math.floor(Number(e.target.value));
                if (Number.isFinite(v) && v >= 1 && v <= 199) setMaxHarmonic(v);
              }}
              className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
            />
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {PRESET_HARMONICS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setMaxHarmonic(n)}
                className={`px-2 py-1 text-xs font-mono rounded border transition-colors ${
                  maxHarmonic === n
                    ? 'bg-blue-50 border-blue-600 text-blue-700 font-medium'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                N={n}
              </button>
            ))}
          </div>
        </div>

        {/* Fundamental f0 */}
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <label htmlFor="fs-f0" className="font-medium text-slate-700">
              Fundamental f0
            </label>
            <span className="font-mono tabular-nums text-slate-900">{f0Hz} Hz</span>
          </div>
          <input
            id="fs-f0"
            type="range"
            min={100}
            max={5000}
            step={100}
            value={f0Hz}
            onChange={(e) => setF0Hz(Number(e.target.value))}
            className="w-full accent-blue-600"
          />
        </div>

        {/* Amplitude A */}
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <label htmlFor="fs-amp" className="font-medium text-slate-700">
              Square-wave amplitude A (+/-A)
            </label>
            <span className="font-mono tabular-nums text-slate-900">{ampV.toFixed(2)} V</span>
          </div>
          <input
            id="fs-amp"
            type="range"
            min={0.5}
            max={5}
            step={0.25}
            value={ampV}
            onChange={(e) => setAmpV(Number(e.target.value))}
            className="w-full accent-blue-600"
          />
        </div>

        {/* Stem display mode */}
        <div>
          <span className="block text-xs font-medium text-slate-700 mb-1">Line spectrum display</span>
          <div className="grid grid-cols-2 border border-slate-200 rounded-md p-0.5 bg-slate-50 text-xs">
            <button
              type="button"
              onClick={() => setSpecMode('cn')}
              className={`py-1 rounded font-medium ${
                specMode === 'cn' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Coefficients c_n (V)
            </button>
            <button
              type="button"
              onClick={() => setSpecMode('psd')}
              className={`py-1 rounded font-medium ${
                specMode === 'psd' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              PSD lines abs(c_n)^2 (W)
            </button>
          </div>
        </div>

        {/* Gibbs & Parseval summary card */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-xs">
          <div className="font-semibold text-slate-900">Current N = {maxHarmonic} Summary</div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Captured power fraction:</span>
            <span className="text-slate-900 font-medium">
              {analysis.study.capturedPowerFractionPct.toFixed(2)} %
            </span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Truncation error power:</span>
            <span className="text-slate-900">
              {analysis.study.truncationErrorPower.toFixed(4)} W
            </span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Measured peak:</span>
            <span className="text-slate-900">{analysis.study.peakValueV.toFixed(4)} V</span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Gibbs overshoot (% of 2A jump):</span>
            <span className="text-amber-700 font-medium">
              {analysis.study.gibbsOvershootPct.toFixed(2)} %
            </span>
          </div>
          <p className="text-[11px] text-slate-600 pt-1">
            Asymptotic Gibbs limit is ~8.95% of the 2A jump (diff {gibbsDiffPct.toFixed(2)} pct pts
            at N = {maxHarmonic}). Raising N narrows the ripple but does not reduce its height.
          </p>
        </div>
      </aside>

      {/* Plots & Tables */}
      <div className="lg:col-span-8 space-y-4">
        <PlotCanvas
          testId="plot-fourier-time"
          title={`Square Wave vs. N = ${maxHarmonic} Fourier Series Synthesis`}
          subtitle={`f0 = ${f0Hz} Hz · T = ${(1000 / f0Hz).toFixed(2)} ms · Parseval power Px = ${(ampV * ampV).toFixed(2)} W`}
          xLabel="Time (ms)"
          yLabel="Amplitude (V)"
          series={[
            {
              label: 'Ideal square wave (+/-A)',
              x: analysis.tMs,
              y: analysis.study.ideal,
              color: '#94A3B8',
              dashed: true,
              lineWidth: 1.4,
            },
            {
              label: `Synthesized (N = ${maxHarmonic})`,
              x: analysis.tMs,
              y: analysis.study.synthesized,
              color: '#1D4ED8',
              lineWidth: 1.8,
            },
          ]}
          markers={timeMarkers}
          yRange={[-ampV * 1.35, ampV * 1.35]}
          heightPx={245}
        />

        <PlotCanvas
          testId="plot-fourier-spectrum"
          title={
            specMode === 'cn'
              ? 'Two-Sided Complex Fourier Coefficients c_n'
              : 'Discrete Power Spectral Density Lines abs(c_n)^2'
          }
          subtitle="c_n = 2A sin(n pi / 2) / (n pi) · Even harmonics and DC (c_0) are zero"
          xLabel="Harmonic index n (frequency = n * f0)"
          yLabel={specMode === 'cn' ? 'c_n (V)' : 'abs(c_n)^2 (W)'}
          series={[
            {
              label: specMode === 'cn' ? 'c_n (V)' : 'abs(c_n)^2 (W)',
              x: analysis.stemN,
              y: analysis.stemY,
              color: '#0D9488',
              mode: 'stem',
              lineWidth: 1.8,
            },
          ]}
          heightPx={215}
        />

        {/* Power-fraction table (F1) + Coefficient table */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100">
              <h3 className="text-xs font-semibold text-slate-900">
                Parseval Power-Fraction Table (F1)
              </h3>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-semibold">Up to N</th>
                  <th className="py-2 px-3 font-semibold">Computed</th>
                  <th className="py-2 px-3 font-semibold">Course Ref</th>
                  <th className="py-2 px-3 font-semibold">Omitted P (W)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {analysis.study.powerFractionByHarmonic.map((row) => {
                  const refMap: Record<number, string> = {
                    1: '81.1%',
                    3: '90.1%',
                    5: '93.3%',
                    7: '95.0%',
                  };
                  return (
                    <tr key={row.harmonic}>
                      <td className="py-1.5 px-3 font-medium text-slate-900">N = {row.harmonic}</td>
                      <td className="py-1.5 px-3 text-slate-900">{row.fractionPct.toFixed(1)}%</td>
                      <td className="py-1.5 px-3 text-slate-600">{refMap[row.harmonic]}</td>
                      <td className="py-1.5 px-3 text-slate-600">{row.omittedPower.toFixed(4)}</td>
                    </tr>
                  );
                })}
                <tr className="bg-blue-50/50">
                  <td className="py-1.5 px-3 font-medium text-blue-900">Current ({maxHarmonic})</td>
                  <td className="py-1.5 px-3 text-blue-900 font-semibold">
                    {analysis.study.capturedPowerFractionPct.toFixed(2)}%
                  </td>
                  <td className="py-1.5 px-3 text-slate-600">100% as N-&gt;inf</td>
                  <td className="py-1.5 px-3 text-slate-700">
                    {analysis.study.truncationErrorPower.toFixed(4)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100">
              <h3 className="text-xs font-semibold text-slate-900">
                Coefficients c_n: Analytical vs. Numerical DFT
              </h3>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-semibold">n</th>
                  <th className="py-2 px-3 font-semibold">Analytical</th>
                  <th className="py-2 px-3 font-semibold">DFT Measured</th>
                  <th className="py-2 px-3 font-semibold">abs(c_n)^2</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {analysis.coeffRows.map((r) => (
                  <tr key={r.n}>
                    <td className="py-1.5 px-3 font-medium text-slate-900">{r.n}</td>
                    <td className="py-1.5 px-3 text-slate-900">{r.exactCn.toFixed(4)}</td>
                    <td className="py-1.5 px-3 text-slate-700">{r.numericalCn.toFixed(4)}</td>
                    <td className="py-1.5 px-3 text-slate-600">{r.psdLineW.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
