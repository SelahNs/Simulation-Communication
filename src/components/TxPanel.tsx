/**
 * Section 2: System — Transmitter (Tx) (Chunks 3a + 3b):
 * - Conventional AM (DSB-LC) with ka / mu toggle and over-modulation indicator
 * - Square-Law AM (v2 = a1*v1 + a2*v1^2 + BPF, fc > 3W check)
 * - Switching AM (v2 = v1*g_p(t) + BPF, fc > 2W check)
 * - DSB-SC with optional carrier suppression leakage
 * - SSB-SC (USB/LSB, Hilbert phase-shift vs Ideal FFT-filter, phase/gain imperfection controls + IRR)
 * - VSB (USB/LSB main sideband, raised-cosine vs linear-ramp vestige, symmetry check, optional carrier)
 */

import type {
  AngleModScheme,
  AngleModulatedMetrics,
  AngleModulatorParams,
  KfUnit,
} from '../dsp/angleModulators';
import { kfFromHzPerV, kfToHzPerV } from '../dsp/angleModulators';
import type {
  AmControlMode,
  ModScheme,
  ModulatedMetrics,
  ModulatorParams,
  SidebandMode,
  SsbMethod,
  VsbRollOffShape,
} from '../dsp/modulators';

export type UnifiedTxScheme = ModScheme | AngleModScheme;

interface TxPanelProps {
  activeScheme: UnifiedTxScheme;
  params: ModulatorParams;
  metrics: ModulatedMetrics | null;
  angleParams: AngleModulatorParams;
  angleMetrics: AngleModulatedMetrics | null;
  wEstHz: number;
  onSelectScheme: (scheme: UnifiedTxScheme) => void;
  onChange: (patch: Partial<ModulatorParams>) => void;
  onAngleChange: (patch: Partial<AngleModulatorParams>) => void;
  onLoadPresetA4: () => void;
  onLoadPresetA5: () => void;
  onLoadPresetSsbErr: () => void;
  onLoadPresetVsb: () => void;
  onLoadPresetFm: () => void;
  onLoadPresetPm: () => void;
}

const EQUATION_BY_SCHEME: Record<UnifiedTxScheme, string> = {
  am: 's(t) = Ac [1 + ka m(t)] cos(2 pi fc t)',
  square_law: 'v2 = a1 v1 + a2 v1^2 -> BPF around fc (ka = 2 a2 / a1)',
  switching: 'v2 = [m(t) + Ac cos(2 pi fc t)] g_p(t) -> BPF (ka = 4 / (pi Ac))',
  dsb_sc: 's(t) = Ac m(t) cos(2 pi fc t)',
  ssb: 's(t) = (Ac/2)[m(t) cos(2 pi fc t) -/+ m_hat(t) sin(2 pi fc t)]',
  vsb: 'S_VSB(f) = H_VSB(f) S_DSB(f) [+ Ac_c cos(2 pi fc t)]',
  fm: 's(t) = Ac cos(2 pi fc t + 2 pi kf integral m(tau) dtau)',
  pm: 's(t) = Ac cos(2 pi fc t + kp m(t))',
};

export function TxPanel({
  activeScheme,
  params,
  metrics,
  angleParams,
  angleMetrics,
  wEstHz,
  onSelectScheme,
  onChange,
  onAngleChange,
  onLoadPresetA4,
  onLoadPresetA5,
  onLoadPresetSsbErr,
  onLoadPresetVsb,
  onLoadPresetFm,
  onLoadPresetPm,
}: TxPanelProps) {
  const isAngle = activeScheme === 'fm' || activeScheme === 'pm';
  const maxKaNoOvermod =
    metrics && metrics.messagePeakAbsV > 1e-12 ? 1 / metrics.messagePeakAbsV : null;

  return (
    <section
      id="section-system"
      aria-labelledby="system-section-heading"
      className="bg-white border border-slate-200 rounded-lg p-4 space-y-4"
    >
      <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
        <div>
          <h2 id="system-section-heading" className="text-sm font-semibold text-slate-900">
            2. System — Transmitter (Tx)
          </h2>
          <p className="text-xs text-slate-500 font-mono">{EQUATION_BY_SCHEME[activeScheme]}</p>
        </div>
      </div>

      {/* Scheme Selector (Step 1 Amplitude + Step 2 Angle Modulation) */}
      <div>
        <label htmlFor="tx-scheme-select" className="block text-xs font-medium text-slate-700 mb-1">
          Modulation scheme
        </label>
        <select
          id="tx-scheme-select"
          value={activeScheme}
          onChange={(e) => onSelectScheme(e.target.value as UnifiedTxScheme)}
          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
        >
          <optgroup label="Step 1 — Amplitude Modulation">
            <option value="am">Conventional AM (DSB-LC)</option>
            <option value="square_law">Square-Law AM Modulator (Diode/FET + BPF)</option>
            <option value="switching">Switching AM Modulator (g_p(t) + BPF)</option>
            <option value="dsb_sc">DSB-SC (Suppressed Carrier)</option>
            <option value="ssb">SSB-SC (Single Sideband — Hilbert / Filter)</option>
            <option value="vsb">VSB (Vestigial Sideband — RC / Linear)</option>
          </optgroup>
          <optgroup label="Step 2 — Angle Modulation">
            <option value="fm">FM (Frequency Modulation)</option>
            <option value="pm">PM (Phase Modulation)</option>
          </optgroup>
        </select>
        <p className="text-[11px] text-slate-500 mt-1">
          {isAngle
            ? 'Step 2 Angle Modulation active (constant envelope, instantaneous f_i(t) & phi(t), duality & property demos).'
            : 'Full Step 1 Tx -> Channel (Atten / AWGN / LTI) -> Rx signal chain active.'}
        </p>
      </div>

      {/* Carrier Amplitude Ac (V) */}
      <div>
        <div className="flex items-center justify-between text-xs mb-1">
          <label htmlFor="tx-ac" className="font-medium text-slate-700">
            Carrier amplitude Ac
          </label>
          <span className="font-mono tabular-nums text-slate-900">{params.acV.toFixed(2)} V</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            id="tx-ac"
            type="range"
            min={0.5}
            max={20}
            step={0.5}
            value={params.acV}
            onChange={(e) => onChange({ acV: Number(e.target.value) })}
            className="flex-1 accent-blue-600"
          />
          <input
            aria-label="Carrier amplitude Ac in Volts"
            type="number"
            min={0.1}
            max={100}
            step={0.5}
            value={params.acV}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v > 0) onChange({ acV: v });
            }}
            className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
          />
        </div>
      </div>

      {/* 1. Conventional AM controls */}
      {!isAngle && params.scheme === 'am' && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Control parameter</span>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
              {(['mu', 'ka'] as AmControlMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChange({ amControlMode: m })}
                  className={`px-2.5 py-0.5 rounded font-medium ${
                    params.amControlMode === m
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m === 'mu' ? 'Index mu' : 'Sensitivity ka'}
                </button>
              ))}
            </div>
          </div>

          {params.amControlMode === 'mu' ? (
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="tx-mu" className="font-medium text-slate-700">
                  Modulation index mu = ka * max abs(m)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {params.targetMu.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="tx-mu"
                  type="range"
                  min={0}
                  max={2.5}
                  step={0.05}
                  value={params.targetMu}
                  onChange={(e) => onChange({ targetMu: Number(e.target.value) })}
                  className="flex-1 accent-blue-600"
                />
                <input
                  aria-label="Modulation index mu"
                  type="number"
                  min={0}
                  max={5}
                  step={0.05}
                  value={params.targetMu}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 0) onChange({ targetMu: v });
                  }}
                  className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
                />
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="tx-ka" className="font-medium text-slate-700">
                  Amplitude sensitivity ka (V^-1)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {params.kaPerV.toFixed(3)} V^-1
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="tx-ka"
                  type="range"
                  min={0}
                  max={3.5}
                  step={0.05}
                  value={params.kaPerV}
                  onChange={(e) => onChange({ kaPerV: Number(e.target.value) })}
                  className="flex-1 accent-blue-600"
                />
                <input
                  aria-label="Amplitude sensitivity ka in V^-1"
                  type="number"
                  min={0}
                  max={10}
                  step={0.05}
                  value={params.kaPerV}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 0) onChange({ kaPerV: v });
                  }}
                  className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
                />
              </div>
            </div>
          )}

          {metrics && (
            <div
              data-testid="am-overmod-indicator"
              className={`p-2.5 rounded-md border text-xs space-y-1 ${
                metrics.overModulated
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between font-medium">
                <span>
                  {metrics.overModulated
                    ? 'OVER-MODULATED (mu > 1)'
                    : 'Normal AM Envelope (mu <= 1)'}
                </span>
                <span className="font-mono tabular-nums">
                  mu = {metrics.muTheory.toFixed(2)} · ka = {metrics.kaEffectivePerV.toFixed(3)} V^-1
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums opacity-90">
                {metrics.overModulated
                  ? `min[Ac(1 + ka m)] = ${metrics.minSignedEnvelopeV.toFixed(2)} V < 0 -> phase reversals & envelope distortion.${maxKaNoOvermod !== null ? ` Max ka without over-mod = ${maxKaNoOvermod.toFixed(3)} V^-1.` : ''}`
                  : `Amax = ${metrics.aMaxMeasuredV.toFixed(2)} V, Amin = ${metrics.aMinMeasuredV.toFixed(2)} V${maxKaNoOvermod !== null ? ` · max ka = ${maxKaNoOvermod.toFixed(3)} V^-1` : ''}`}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Square-Law AM controls */}
      {!isAngle && params.scheme === 'square_law' && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="tx-sq-a1" className="font-medium text-slate-700">
                Linear coefficient a1
              </label>
              <span className="font-mono tabular-nums text-slate-900">{params.sqA1.toFixed(2)}</span>
            </div>
            <input
              id="tx-sq-a1"
              type="range"
              min={0.2}
              max={2.0}
              step={0.1}
              value={params.sqA1}
              onChange={(e) => onChange({ sqA1: Number(e.target.value) })}
              className="w-full accent-blue-600"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="tx-sq-a2" className="font-medium text-slate-700">
                Quadratic coefficient a2 (V^-1)
              </label>
              <span className="font-mono tabular-nums text-slate-900">{params.sqA2.toFixed(2)}</span>
            </div>
            <input
              id="tx-sq-a2"
              type="range"
              min={0.05}
              max={1.5}
              step={0.05}
              value={params.sqA2}
              onChange={(e) => onChange({ sqA2: Number(e.target.value) })}
              className="w-full accent-blue-600"
            />
          </div>

          {metrics && (
            <div
              data-testid="square-law-status"
              className={`p-2.5 rounded-md border text-xs space-y-1 ${
                metrics.nonlinearOverlapWarning || metrics.overModulated
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="font-mono tabular-nums font-medium">
                Eff Ac = {metrics.effectiveAcV.toFixed(2)} V · ka = 2 a2 / a1 ={' '}
                {metrics.kaEffectivePerV.toFixed(3)} V^-1 · mu = {metrics.muTheory.toFixed(2)}
              </div>
              <div className="text-[11px] opacity-90">
                {metrics.nonlinearOverlapWarning
                  ? `Separation violated: fc (${(params.fcHz / 1000).toFixed(1)} kHz) <= 3W (${((3 * wEstHz) / 1000).toFixed(1)} kHz); m^2(t) overlaps fc - W.`
                  : `BPF isolates AM cleanly (fc > 3W). Select "Pre-BPF v2(t)" in Spectrum to inspect DC, m(t), m^2(t) at 2W, and 2fc.`}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Switching AM status */}
      {!isAngle && params.scheme === 'switching' && metrics && (
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <div
            data-testid="switching-status"
            className={`p-2.5 rounded-md border text-xs space-y-1 ${
              metrics.nonlinearOverlapWarning || metrics.overModulated
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-800'
            }`}
          >
            <div className="font-mono tabular-nums font-medium">
              Eff Ac = Ac/2 = {metrics.effectiveAcV.toFixed(2)} V · ka = 4/(pi Ac) ={' '}
              {metrics.kaEffectivePerV.toFixed(3)} V^-1 · mu = {metrics.muTheory.toFixed(2)}
            </div>
            <div className="text-[11px] opacity-90">
              {metrics.nonlinearOverlapWarning
                ? `Separation violated: fc <= 2W. Increase fc above ${(2 * wEstHz / 1000).toFixed(1)} kHz.`
                : `Periodic switcher g_p(t) requires Ac >> max abs(m) and fc > 2W. Select "Pre-BPF v2(t)" in Spectrum to view baseband, 2fc, and 3fc harmonics.`}
            </div>
          </div>
        </div>
      )}

      {/* 4. DSB-SC carrier suppression */}
      {!isAngle && params.scheme === 'dsb_sc' && (
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="tx-dsb-leak" className="font-medium text-slate-700">
              Carrier suppression (balanced modulator)
            </label>
            <span className="font-mono tabular-nums text-slate-900">
              {Number.isFinite(params.dsbCarrierLeakageDb)
                ? `${params.dsbCarrierLeakageDb} dB`
                : 'Ideal (inf dB)'}
            </span>
          </div>
          <select
            id="tx-dsb-leak"
            value={
              Number.isFinite(params.dsbCarrierLeakageDb)
                ? String(params.dsbCarrierLeakageDb)
                : 'ideal'
            }
            onChange={(e) =>
              onChange({
                dsbCarrierLeakageDb:
                  e.target.value === 'ideal' ? Infinity : Number(e.target.value),
              })
            }
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded text-slate-900"
          >
            <option value="ideal">Ideal balanced modulator (infinite suppression)</option>
            <option value="50">50 dB suppression (residual carrier -50 dB)</option>
            <option value="40">40 dB suppression (residual carrier -40 dB)</option>
            <option value="30">30 dB suppression (residual carrier -30 dB)</option>
          </select>
          <p className="text-[11px] text-slate-500">
            Zero crossings of m(t) cause 180 deg carrier phase reversals; envelope detection fails
            and coherent demodulation is required.
          </p>
        </div>
      )}

      {/* 5. SSB controls (USB/LSB, Hilbert vs Ideal Filter, phase/gain imperfection) */}
      {!isAngle && params.scheme === 'ssb' && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Sideband</span>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
              {(['usb', 'lsb'] as SidebandMode[]).map((sb) => (
                <button
                  key={sb}
                  type="button"
                  onClick={() => onChange({ ssbSideband: sb })}
                  className={`px-2.5 py-0.5 rounded font-medium uppercase ${
                    params.ssbSideband === sb
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sb}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Generation method</span>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
              {(['hilbert', 'filter'] as SsbMethod[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChange({ ssbMethod: m })}
                  className={`px-2.5 py-0.5 rounded font-medium ${
                    params.ssbMethod === m
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m === 'hilbert' ? 'Hilbert (Phase-Shift)' : 'Ideal Filter (FFT)'}
                </button>
              ))}
            </div>
          </div>

          {params.ssbMethod === 'hilbert' && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="text-[11px] font-semibold text-slate-700">
                Phase-Shift Modulator Imperfections (A13)
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="tx-ssb-phase" className="font-medium text-slate-700">
                    Quadrature phase error delta_phi
                  </label>
                  <span className="font-mono tabular-nums text-slate-900">
                    {params.ssbPhaseErrDeg.toFixed(1)} deg
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="tx-ssb-phase"
                    type="range"
                    min={-20}
                    max={20}
                    step={0.5}
                    value={params.ssbPhaseErrDeg}
                    onChange={(e) => onChange({ ssbPhaseErrDeg: Number(e.target.value) })}
                    className="flex-1 accent-blue-600"
                  />
                  <input
                    aria-label="SSB quadrature phase error in degrees"
                    type="number"
                    min={-45}
                    max={45}
                    step={0.5}
                    value={params.ssbPhaseErrDeg}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) onChange({ ssbPhaseErrDeg: v });
                    }}
                    className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="tx-ssb-gain" className="font-medium text-slate-700">
                    Quadrature gain imbalance
                  </label>
                  <span className="font-mono tabular-nums text-slate-900">
                    {params.ssbGainErrDb.toFixed(2)} dB
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="tx-ssb-gain"
                    type="range"
                    min={-3}
                    max={3}
                    step={0.1}
                    value={params.ssbGainErrDb}
                    onChange={(e) => onChange({ ssbGainErrDb: Number(e.target.value) })}
                    className="flex-1 accent-blue-600"
                  />
                  <input
                    aria-label="SSB quadrature gain error in dB"
                    type="number"
                    min={-12}
                    max={12}
                    step={0.1}
                    value={params.ssbGainErrDb}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) onChange({ ssbGainErrDb: v });
                    }}
                    className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
                  />
                </div>
              </div>
            </div>
          )}

          {params.ssbMethod === 'filter' && (
            <div
              data-testid="ssb-filter-sharpness"
              className="p-2.5 rounded-md border bg-slate-50 border-slate-200 text-xs text-slate-800 space-y-1 font-mono tabular-nums"
            >
              <div className="font-sans font-medium text-slate-900">
                SSB Filter Sharpness (A12: 600 Hz voice guard band / fc)
              </div>
              <div className="text-[11px]">
                At 9 MHz RF: 600 / 9e6 = 6.7e-5 (impractical single-stage)
              </div>
              <div className="text-[11px]">
                At 455 kHz IF: 600 / 455e3 = 1.3e-3 (~19.8x easier)
              </div>
              <div className="text-[11px] text-slate-600">
                Current sim fc ({(params.fcHz / 1000).toFixed(1)} kHz): 600 / fc ={' '}
                {(600 / Math.max(1, params.fcHz)).toExponential(2)}
              </div>
            </div>
          )}

          {metrics && (
            <div
              data-testid="ssb-irr-box"
              className="p-2.5 rounded-md border bg-slate-50 border-slate-200 text-xs text-slate-800 space-y-1 font-mono tabular-nums"
            >
              <div>
                Sideband Suppression (IRR):{' '}
                {metrics.ssbIrrMeasuredDb !== null
                  ? metrics.ssbIrrMeasuredDb >= 100
                    ? '> 100 dB (ideal)'
                    : `${metrics.ssbIrrMeasuredDb.toFixed(2)} dB`
                  : '—'}
              </div>
              <div className="text-[11px] text-slate-600">
                Theory IRR:{' '}
                {metrics.ssbIrrTheoryDb !== null && Number.isFinite(metrics.ssbIrrTheoryDb)
                  ? `${metrics.ssbIrrTheoryDb.toFixed(2)} dB`
                  : 'Ideal (inf dB)'}{' '}
                · BT = W = {(metrics.btTheoryHz / 1000).toFixed(2)} kHz
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. VSB controls (raised-cosine vs linear ramp, fv, symmetry check, optional carrier) */}
      {!isAngle && params.scheme === 'vsb' && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Main sideband</span>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
              {(['usb', 'lsb'] as SidebandMode[]).map((sb) => (
                <button
                  key={sb}
                  type="button"
                  onClick={() => onChange({ vsbMainSideband: sb })}
                  className={`px-2.5 py-0.5 rounded font-medium uppercase ${
                    params.vsbMainSideband === sb
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sb}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Vestige transition</span>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
              {(['raised_cosine', 'linear'] as VsbRollOffShape[]).map((sh) => (
                <button
                  key={sh}
                  type="button"
                  onClick={() => onChange({ vsbRollOffShape: sh })}
                  className={`px-2 py-0.5 rounded font-medium ${
                    params.vsbRollOffShape === sh
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sh === 'raised_cosine' ? 'Raised-Cosine' : 'Linear Ramp'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="tx-vsb-fv" className="font-medium text-slate-700">
                Vestige width fv
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {(params.vsbVestigeHz / 1000).toFixed(2)} kHz
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="tx-vsb-fv"
                type="range"
                min={50}
                max={4000}
                step={50}
                value={Math.min(4000, params.vsbVestigeHz)}
                onChange={(e) => onChange({ vsbVestigeHz: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="VSB vestige width fv in Hz"
                type="number"
                min={50}
                max={20000}
                step={50}
                value={params.vsbVestigeHz}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 10) onChange({ vsbVestigeHz: v });
                }}
                className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
          </div>

          <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
            <span className="font-medium text-slate-700">Inject carrier (VSB+C, analog TV)</span>
            <input
              type="checkbox"
              checked={params.vsbWithCarrier}
              onChange={(e) => onChange({ vsbWithCarrier: e.target.checked })}
              className="w-4 h-4 accent-blue-600 rounded"
            />
          </label>

          {params.vsbWithCarrier && (
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="tx-vsb-carr" className="font-medium text-slate-700">
                  Injected carrier level (x Ac)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {params.vsbCarrierScale.toFixed(1)}x ({(params.vsbCarrierScale * params.acV).toFixed(1)} V)
                </span>
              </div>
              <input
                id="tx-vsb-carr"
                type="range"
                min={0.2}
                max={3.0}
                step={0.1}
                value={params.vsbCarrierScale}
                onChange={(e) => onChange({ vsbCarrierScale: Number(e.target.value) })}
                className="w-full accent-blue-600"
              />
            </div>
          )}

          {metrics?.vsbSymmetry && (
            <div
              data-testid="vsb-symmetry-box"
              className={`p-2.5 rounded-md border text-xs space-y-1 ${
                metrics.vsbSymmetry.isSymmetric
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              <div className="font-medium flex items-center justify-between">
                <span>Symmetry Check: H(f-fc) + H(f+fc) = 1</span>
                <span className="font-mono font-semibold">
                  {metrics.vsbSymmetry.isSymmetric ? 'PASS' : 'FAIL'}
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums opacity-90">
                max err = {metrics.vsbSymmetry.maxSymmetryError.toExponential(1)} across abs(f) &lt;{' '}
                {(wEstHz / 1000).toFixed(2)} kHz · BT ~ W + fv ={' '}
                {((wEstHz + params.vsbVestigeHz) / 1000).toFixed(2)} kHz
              </div>
            </div>
          )}
        </div>
      )}

      {/* 7. Step 2 FM controls (kf with Hz/V vs rad/s per V toggle per WARN-KF-UNITS) */}
      {activeScheme === 'fm' && (
        <div data-testid="tx-fm-controls" className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">kf unit (WARN-KF-UNITS)</span>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
              {(['hz_per_v', 'rad_s_per_v'] as KfUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => {
                    if (u === angleParams.kfUnit) return;
                    const hzPerV = kfToHzPerV(angleParams.kfValue, angleParams.kfUnit);
                    const converted = kfFromHzPerV(hzPerV, u);
                    onAngleChange({
                      kfUnit: u,
                      kfValue: Number(converted.toFixed(u === 'rad_s_per_v' ? 1 : 2)),
                    });
                  }}
                  className={`px-2 py-0.5 rounded font-medium whitespace-nowrap ${
                    angleParams.kfUnit === u
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {u === 'hz_per_v' ? 'Hz/V' : 'rad/s per V'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="tx-fm-kf" className="font-medium text-slate-700">
                Frequency sensitivity kf
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {angleParams.kfValue.toFixed(angleParams.kfUnit === 'rad_s_per_v' ? 0 : 1)}{' '}
                {angleParams.kfUnit === 'hz_per_v' ? 'Hz/V' : 'rad/s/V'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="tx-fm-kf"
                type="range"
                min={angleParams.kfUnit === 'hz_per_v' ? 100 : 628}
                max={angleParams.kfUnit === 'hz_per_v' ? 25000 : 157080}
                step={angleParams.kfUnit === 'hz_per_v' ? 100 : 500}
                value={Math.min(
                  angleParams.kfUnit === 'hz_per_v' ? 25000 : 157080,
                  angleParams.kfValue,
                )}
                onChange={(e) => onAngleChange({ kfValue: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="Frequency sensitivity kf"
                type="number"
                min={1}
                max={1000000}
                step={angleParams.kfUnit === 'hz_per_v' ? 100 : 500}
                value={angleParams.kfValue}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0) onAngleChange({ kfValue: v });
                }}
                className="w-24 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
              Equivalent:{' '}
              {kfToHzPerV(angleParams.kfValue, angleParams.kfUnit).toFixed(1)} Hz/V ={' '}
              {(kfToHzPerV(angleParams.kfValue, angleParams.kfUnit) * 2 * Math.PI).toFixed(0)}{' '}
              rad/s per V
            </div>
          </div>

          {angleMetrics && (
            <div
              data-testid="fm-summary-box"
              className={`p-2.5 rounded-md border text-xs font-mono tabular-nums space-y-1 ${
                angleMetrics.sidebandFoldoverWarning
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between font-medium">
                <span>Df = {(angleMetrics.deltaFTheoryHz / 1000).toFixed(2)} kHz</span>
                <span>
                  beta_f = {angleMetrics.betaF?.toFixed(2) ?? '—'} · D ={' '}
                  {angleMetrics.deviationRatioD.toFixed(2)}
                </span>
              </div>
              <div className="text-[11px] opacity-90">
                Peak phase = {angleMetrics.peakPhaseDevRad.toFixed(2)} rad (
                {angleMetrics.peakPhaseDevDeg.toFixed(1)} deg) · Carson BT ={' '}
                {(angleMetrics.carsonBwHz / 1000).toFixed(2)} kHz
              </div>
            </div>
          )}
        </div>
      )}

      {/* 8. Step 2 PM controls (kp rad/V) */}
      {activeScheme === 'pm' && (
        <div data-testid="tx-pm-controls" className="space-y-3 pt-2 border-t border-slate-100">
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="tx-pm-kp" className="font-medium text-slate-700">
                Phase sensitivity kp (rad/V)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {angleParams.kpRadPerV.toFixed(2)} rad/V
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="tx-pm-kp"
                type="range"
                min={0.1}
                max={10}
                step={0.1}
                value={Math.min(10, angleParams.kpRadPerV)}
                onChange={(e) => onAngleChange({ kpRadPerV: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="Phase sensitivity kp in rad/V"
                type="number"
                min={0.05}
                max={50}
                step={0.1}
                value={angleParams.kpRadPerV}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0) onAngleChange({ kpRadPerV: v });
                }}
                className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
          </div>

          {angleMetrics && (
            <div
              data-testid="pm-summary-box"
              className={`p-2.5 rounded-md border text-xs font-mono tabular-nums space-y-1 ${
                angleMetrics.sidebandFoldoverWarning
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between font-medium">
                <span>beta_p = {angleMetrics.betaP?.toFixed(2) ?? '—'} rad</span>
                <span>
                  Df = {(angleMetrics.deltaFTheoryHz / 1000).toFixed(2)} kHz · D ={' '}
                  {angleMetrics.deviationRatioD.toFixed(2)}
                </span>
              </div>
              <div className="text-[11px] opacity-90">
                Peak phase = {angleMetrics.peakPhaseDevRad.toFixed(2)} rad (
                {angleMetrics.peakPhaseDevDeg.toFixed(1)} deg) · Carson BT ={' '}
                {(angleMetrics.carsonBwHz / 1000).toFixed(2)} kHz
              </div>
            </div>
          )}
        </div>
      )}

      {/* Course test-vector presets */}
      <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
        <div className="text-slate-500">Course presets:</div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={onLoadPresetA4}
            className="px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors"
          >
            A4 Tone AM
          </button>
          <button
            type="button"
            onClick={onLoadPresetA5}
            className="px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors"
          >
            A5 Two-Tone
          </button>
          <button
            type="button"
            onClick={onLoadPresetSsbErr}
            className="px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors"
          >
            A13 SSB 5 deg
          </button>
          <button
            type="button"
            onClick={onLoadPresetVsb}
            className="px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors"
          >
            A14 VSB
          </button>
          <button
            type="button"
            onClick={onLoadPresetFm}
            className="px-2 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded transition-colors"
          >
            FM (beta=5)
          </button>
          <button
            type="button"
            onClick={onLoadPresetPm}
            className="px-2 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded transition-colors"
          >
            PM (kp=3)
          </button>
        </div>
      </div>
    </section>
  );
}
