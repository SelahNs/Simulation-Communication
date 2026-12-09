/**
 * Section 2b: Receiver (Rx) / Demodulator controls for ECEG-3174 (Chunk 4).
 * Supports:
 * - Diode + RC Envelope Detector (Auto/Manual RC, 10/fc ripple & diagonal-clipping bounds)
 * - Coherent (Synchronous) Product Detector (LO phase error phi, freq offset deltaF)
 * - Squaring Loop Carrier Recovery (s^2 -> 2fc BPF -> PLL -> /2 + 180 deg ambiguity)
 * - Costas Loop Carrier Recovery (I/Q arms -> phase discriminator -> PI loop -> 0/180 deg lock)
 */

import type { DemodulationMetrics, DemodulatorParams, DemodType } from '../dsp/demodulators';
import type { ModScheme } from '../dsp/modulators';

interface RxPanelProps {
  params: DemodulatorParams;
  metrics: DemodulationMetrics | null;
  txScheme: ModScheme;
  fcHz: number;
  wEstHz: number;
  onChange: (patch: Partial<DemodulatorParams>) => void;
  onLoadPresetA7: () => void;
  onLoadPresetA9Null: () => void;
  onLoadPresetA10Squaring: () => void;
  onLoadPresetA10Costas: () => void;
}

const DEMOD_EQUATIONS: Record<DemodType, string> = {
  envelope: 'Half-wave diode + RC discharge (1/fc << RC << 1/W) -> DC block',
  coherent: 'LPF{ 2 * s(t) * cos(2 pi (fc + deltaF) t + phi) }',
  squaring_loop: 's(t)^2 -> 2*fc BPF -> PLL -> /2 (+180 deg ambiguity) -> Coherent LPF',
  costas_loop: 'I/Q mixers -> arm LPFs -> e = y_I * y_Q ~ sin(2 theta_e) -> VCO',
};

export function RxPanel({
  params,
  metrics,
  txScheme,
  fcHz,
  onChange,
  onLoadPresetA7,
  onLoadPresetA9Null,
  onLoadPresetA10Squaring,
  onLoadPresetA10Costas,
}: RxPanelProps) {
  const bounds = metrics?.envelopeBounds ?? null;
  const rcDisplayUs = metrics?.rcUsedUs ?? params.rcUs;

  return (
    <section
      id="section-rx"
      aria-labelledby="rx-section-heading"
      className="bg-white border border-slate-200 rounded-lg p-4 space-y-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 id="rx-section-heading" className="text-sm font-semibold text-slate-900">
            2b. System — Receiver (Rx) / Demodulator
          </h2>
          <p className="text-xs text-slate-500 font-mono mt-0.5">{DEMOD_EQUATIONS[params.type]}</p>
        </div>
      </div>

      {/* Demodulator type selector */}
      <div>
        <label htmlFor="rx-demod-type" className="block text-xs font-medium text-slate-700 mb-1">
          Demodulator architecture
        </label>
        <select
          id="rx-demod-type"
          aria-label="Demodulator architecture"
          value={params.type}
          onChange={(e) => onChange({ type: e.target.value as DemodType })}
          className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          <option value="envelope">Diode + RC Envelope Detector</option>
          <option value="coherent">Coherent (Synchronous) Product Detector</option>
          <option value="squaring_loop">Squaring Loop Carrier Recovery (DSB-SC)</option>
          <option value="costas_loop">Costas Loop Carrier Recovery (DSB-SC)</option>
        </select>
      </div>

      {/* 1. Envelope Detector controls */}
      {params.type === 'envelope' && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={params.envelopeAutoRc}
              onChange={(e) => {
                const nextAuto = e.target.checked;
                onChange({
                  envelopeAutoRc: nextAuto,
                  rcUs: nextAuto ? params.rcUs : Number(rcDisplayUs.toFixed(1)),
                });
              }}
              className="accent-blue-600"
            />
            <span className="font-medium">Auto RC (optimal window between 10/fc and RC_max)</span>
          </label>

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="rx-rc-us" className="font-medium text-slate-700">
                RC time constant
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {rcDisplayUs.toFixed(1)} us
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="rx-rc-us"
                type="range"
                min={5}
                max={2500}
                step={5}
                value={Math.min(2500, Math.max(5, rcDisplayUs))}
                onChange={(e) =>
                  onChange({ envelopeAutoRc: false, rcUs: Number(e.target.value) })
                }
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="RC time constant in microseconds"
                type="number"
                min={1}
                max={20000}
                step={5}
                value={Number(rcDisplayUs.toFixed(1))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 1) {
                    onChange({ envelopeAutoRc: false, rcUs: v });
                  }
                }}
                className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
          </div>

          {bounds && (
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() =>
                  onChange({
                    envelopeAutoRc: false,
                    rcUs: Number(bounds.rcRecommendedUs.toFixed(1)),
                  })
                }
                className="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-medium whitespace-nowrap"
              >
                Optimal RC
              </button>
              <button
                type="button"
                onClick={() =>
                  onChange({
                    envelopeAutoRc: false,
                    rcUs: Number(Math.max(2, bounds.rcInvFcUs * 0.8).toFixed(1)),
                  })
                }
                className="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-medium whitespace-nowrap"
              >
                Too small (Ripple)
              </button>
              <button
                type="button"
                onClick={() =>
                  onChange({
                    envelopeAutoRc: false,
                    rcUs: Number(
                      Math.max(
                        1500,
                        (bounds.rcMaxDiagUs ?? bounds.rcInvWUs * 0.5) * 6,
                      ).toFixed(0),
                    ),
                  })
                }
                className="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-medium whitespace-nowrap"
              >
                Too large (Diag Clip)
              </button>
            </div>
          )}

          {bounds && metrics && (
            <div
              data-testid="envelope-rc-bounds"
              className={`p-2.5 rounded-md border text-xs space-y-1 ${
                metrics.rcTooSmallWarning ||
                metrics.diagonalClippingWarning ||
                metrics.envelopeOverModWarning ||
                metrics.suppressedCarrierEnvelopeWarning
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between font-medium">
                <span>
                  {metrics.suppressedCarrierEnvelopeWarning
                    ? 'WARNING: Suppressed-carrier scheme'
                    : metrics.envelopeOverModWarning
                      ? 'WARNING: Over-modulated AM (mu > 1)'
                      : metrics.rcTooSmallWarning
                        ? 'WARNING: Carrier ripple (RC < 10/fc)'
                        : metrics.diagonalClippingWarning
                          ? 'WARNING: Diagonal clipping (RC > RC_max)'
                          : 'OK: RC inside design window'}
                </span>
                <span className="font-mono tabular-nums">
                  err = {metrics.rmsErrorPct.toFixed(2)}%
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums opacity-90">
                10/fc = {bounds.rcMinRippleUs.toFixed(1)} us · RC_max_diag ={' '}
                {bounds.rcMaxDiagUs !== null ? `${bounds.rcMaxDiagUs.toFixed(1)} us` : 'N/A (mu >= 1)'}
              </div>
              <div className="text-[11px] font-mono tabular-nums opacity-80">
                1/fc = {bounds.rcInvFcUs.toFixed(1)} us · 1/W = {bounds.rcInvWUs.toFixed(0)} us
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Coherent Detector controls */}
      {params.type === 'coherent' && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="rx-lo-phase" className="font-medium text-slate-700">
                LO phase error phi
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {params.loPhaseErrDeg.toFixed(1)} deg
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="rx-lo-phase"
                type="range"
                min={-180}
                max={180}
                step={5}
                value={params.loPhaseErrDeg}
                onChange={(e) => onChange({ loPhaseErrDeg: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="LO phase error in degrees"
                type="number"
                min={-180}
                max={180}
                step={5}
                value={params.loPhaseErrDeg}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) onChange({ loPhaseErrDeg: v });
                }}
                className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
            <div className="flex flex-wrap gap-1.5 mt-1.5 text-[11px]">
              {[0, 60, 90, 180].map((ang) => (
                <button
                  key={ang}
                  type="button"
                  onClick={() => onChange({ loPhaseErrDeg: ang, loFreqOffsetHz: 0 })}
                  className="px-2 py-0.5 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-mono tabular-nums"
                >
                  {ang} deg{ang === 90 ? ' (Null)' : ''}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="rx-lo-df" className="font-medium text-slate-700">
                LO frequency offset deltaF
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {params.loFreqOffsetHz.toFixed(0)} Hz
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="rx-lo-df"
                type="range"
                min={-200}
                max={200}
                step={5}
                value={params.loFreqOffsetHz}
                onChange={(e) => onChange({ loFreqOffsetHz: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="LO frequency offset in Hz"
                type="number"
                min={-1000}
                max={1000}
                step={5}
                value={params.loFreqOffsetHz}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) onChange({ loFreqOffsetHz: v });
                }}
                className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
          </div>

          {metrics && (
            <div
              data-testid="coherent-status"
              className={`p-2.5 rounded-md border text-xs space-y-1 ${
                metrics.quadratureNullWarning
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between font-medium font-mono tabular-nums">
                <span>
                  {metrics.quadratureNullWarning
                    ? 'QUADRATURE NULL (cos 90 deg = 0)'
                    : txScheme === 'ssb'
                      ? 'SSB Phase / Pitch Shift (No Null)'
                      : `Gain cos(phi) = ${Math.cos((params.loPhaseErrDeg * Math.PI) / 180).toFixed(3)}`}
                </span>
                <span>meas = {metrics.amplitudeGainRatio.toFixed(3)}</span>
              </div>
              <div className="text-[11px] opacity-90">
                {txScheme === 'ssb'
                  ? 'For SSB, phase error rotates components via Hilbert transform (power preserved); freq offset shifts pitch by +/- deltaF.'
                  : Math.abs(params.loFreqOffsetHz) > 0
                    ? `Carrier frequency offset deltaF = ${params.loFreqOffsetHz.toFixed(0)} Hz produces slow cos(2 pi deltaF t) fading/beating.`
                    : `Measured steady-state RMS error: ${metrics.rmsErrorPct.toFixed(2)}% · corr = ${metrics.correlation.toFixed(4)}.`}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Squaring Loop controls */}
      {params.type === 'squaring_loop' && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="rx-sq-phase" className="font-medium text-slate-700">
                Incoming carrier phase theta_in
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {params.incomingCarrierPhaseDeg.toFixed(0)} deg
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="rx-sq-phase"
                type="range"
                min={-180}
                max={180}
                step={5}
                value={params.incomingCarrierPhaseDeg}
                onChange={(e) => onChange({ incomingCarrierPhaseDeg: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="Incoming carrier phase in degrees"
                type="number"
                min={-180}
                max={180}
                step={5}
                value={params.incomingCarrierPhaseDeg}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) onChange({ incomingCarrierPhaseDeg: v });
                }}
                className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={params.squaringInvert180}
              onChange={(e) => onChange({ squaringInvert180: e.target.checked })}
              className="accent-blue-600"
            />
            <span className="font-medium">
              Invert /2 divider phase (+180 deg phase ambiguity)
            </span>
          </label>

          {metrics && (
            <div
              data-testid="squaring-loop-status"
              className={`p-2.5 rounded-md border text-xs space-y-1 font-mono tabular-nums ${
                metrics.loopSchemeWarning || !metrics.loopLocked
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between font-medium">
                <span>
                  {metrics.loopSchemeWarning
                    ? 'WARN: No 2*fc line (SSB/VSB-SC)'
                    : metrics.loopLocked
                      ? metrics.loopInverted180
                        ? 'LOCKED (180 deg inverted, -m)'
                        : 'LOCKED (0 deg, +m)'
                      : 'TRACKING / UNLOCKED'}
                </span>
                <span>
                  err = {metrics.loopFinalErrorDeg?.toFixed(2) ?? '—'} deg
                </span>
              </div>
              <div className="text-[11px] opacity-90">
                2*fc ({((2 * fcHz) / 1000).toFixed(1)} kHz) line:{' '}
                {metrics.squarer2fcMeasuredV?.toFixed(3) ?? '—'} V (theory{' '}
                {metrics.squarer2fcTheoryV !== null
                  ? `${metrics.squarer2fcTheoryV.toFixed(3)} V`
                  : 'N/A'}
                )
              </div>
              <div className="text-[11px] opacity-80">
                Lock time: {metrics.loopLockTimeMs !== null ? `${metrics.loopLockTimeMs.toFixed(2)} ms` : '—'} ·
                corr = {metrics.correlation.toFixed(4)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Costas Loop controls */}
      {params.type === 'costas_loop' && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="rx-costas-phase" className="font-medium text-slate-700">
                Incoming carrier phase theta_in
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {params.incomingCarrierPhaseDeg.toFixed(0)} deg
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="rx-costas-phase"
                type="range"
                min={-180}
                max={180}
                step={5}
                value={params.incomingCarrierPhaseDeg}
                onChange={(e) => onChange({ incomingCarrierPhaseDeg: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="Incoming carrier phase for Costas loop in degrees"
                type="number"
                min={-180}
                max={180}
                step={5}
                value={params.incomingCarrierPhaseDeg}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) onChange({ incomingCarrierPhaseDeg: v });
                }}
                className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
            <div className="flex flex-wrap gap-1.5 mt-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => onChange({ incomingCarrierPhaseDeg: 35 })}
                className="px-2 py-0.5 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-mono tabular-nums"
              >
                35 deg (0 deg lock)
              </button>
              <button
                type="button"
                onClick={() => onChange({ incomingCarrierPhaseDeg: 145 })}
                className="px-2 py-0.5 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-mono tabular-nums"
              >
                145 deg (180 deg ambiguity)
              </button>
            </div>
          </div>

          {metrics && (
            <div
              data-testid="costas-loop-status"
              className={`p-2.5 rounded-md border text-xs space-y-1 font-mono tabular-nums ${
                metrics.loopSchemeWarning || !metrics.loopLocked
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between font-medium">
                <span>
                  {metrics.loopSchemeWarning
                    ? 'WARN: Requires symmetric sidebands'
                    : metrics.loopLocked
                      ? metrics.loopInverted180
                        ? 'LOCKED (180 deg ambiguity, -m)'
                        : 'LOCKED (0 deg, +m)'
                      : 'TRACKING'}
                </span>
                <span>err = {metrics.loopFinalErrorDeg?.toFixed(2) ?? '—'} deg</span>
              </div>
              <div className="text-[11px] opacity-90">
                VCO phase: {metrics.loopFinalPhaseDeg?.toFixed(1) ?? '—'} deg · Lock time:{' '}
                {metrics.loopLockTimeMs !== null ? `${metrics.loopLockTimeMs.toFixed(2)} ms` : '—'}
              </div>
              <div className="text-[11px] font-sans opacity-80">
                Equilibria at 0 deg (abs(theta_in) &lt; 90 deg) and 180 deg (abs(theta_in) &gt; 90 deg)
                due to sin(2 theta_e) discriminator.
              </div>
            </div>
          )}
        </div>
      )}

      {/* Demodulator course presets */}
      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-slate-500 font-medium">Rx presets:</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onLoadPresetA7}
            className="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-medium whitespace-nowrap"
          >
            A7 Envelope
          </button>
          <button
            type="button"
            onClick={onLoadPresetA9Null}
            className="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-medium whitespace-nowrap"
          >
            A9 Quad Null
          </button>
          <button
            type="button"
            onClick={onLoadPresetA10Squaring}
            className="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-medium whitespace-nowrap"
          >
            A10 Squaring
          </button>
          <button
            type="button"
            onClick={onLoadPresetA10Costas}
            className="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-medium whitespace-nowrap"
          >
            A10 Costas 145 deg
          </button>
        </div>
      </div>
    </section>
  );
}
