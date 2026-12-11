/**
 * Step 2 Chunk 4 (S2-07): Angle Demodulators UI
 * Exports:
 *  1. AngleRxSidebarCard — Live Receiver (Rx) control panel in the left sidebar when Tx is FM or PM
 *  2. AngleDemodLabView — Deep-dive 4-tab explorer in AngleLabDeck:
 *     - Limiter + BPF (AM amplitude-noise removal, odd harmonics 3fc/5fc, input threshold)
 *     - Slope Detector / Discriminator (differentiator, linear-slope BPF, RLC skirt, 2kf|m|max/BT < 1)
 *     - PM Demodulator Chain (Differentiate -> Envelope -> DC Block -> Integrate)
 *     - PLL FM Demodulator (multiplier, loop filter, VCO, lock/capture, e(t) vs sin(phi1-phi2), v=(kf/kv)m)
 */

import { useMemo, useState } from 'react';
import {
  applyLimiterAndBpf,
  demodulatePllFm,
  demodulatePmChain,
  demodulateSlopeDiscriminator,
  type SlopeDetectorModel,
} from '../dsp/angleDemodulators';
import { modulateAngle, type AngleModulatedSignalResult } from '../dsp/angleModulators';
import { PlotCanvas, type PlotMarker } from './PlotCanvas';

export type LiveAngleDemodMode = 'slope_diff' | 'slope_bpf' | 'pm_chain' | 'pll_fm';

export interface LiveAngleRxParams {
  mode: LiveAngleDemodMode;
  useLimiter: boolean;
  slopeBtKhz: number;
  pllLoopBwHz: number;
  pllKvHzPerV: number;
  pllInitOffsetHz: number;
}

export function createDefaultLiveAngleRxParams(): LiveAngleRxParams {
  return {
    mode: 'pll_fm',
    useLimiter: true,
    slopeBtKhz: 18,
    pllLoopBwHz: 10000,
    pllKvHzPerV: 5000,
    pllInitOffsetHz: 0,
  };
}

export interface LiveAngleDemodSummary {
  modeLabel: string;
  recovered: Float64Array;
  rmsErrorPct: number;
  correlation: number;
  statusBadge: string;
  statusOk: boolean;
  extraNote: string;
  warningText: string | null;
}

interface AngleRxSidebarCardProps {
  txScheme: 'fm' | 'pm';
  params: LiveAngleRxParams;
  summary: LiveAngleDemodSummary | null;
  kfHzPerV: number;
  onChange: (patch: Partial<LiveAngleRxParams>) => void;
}

export function AngleRxSidebarCard({
  txScheme,
  params,
  summary,
  kfHzPerV,
  onChange,
}: AngleRxSidebarCardProps) {
  return (
    <section
      id="section-rx"
      aria-labelledby="angle-rx-heading"
      data-testid="angle-rx-sidebar"
      className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 id="angle-rx-heading" className="text-sm font-semibold text-slate-900">
            2b. System — Receiver (Angle Demodulator)
          </h2>
          <p className="text-xs text-slate-500 font-mono mt-0.5">
            {params.mode === 'pll_fm'
              ? 'Limiter -> Multiplier -> Loop Filter -> VCO (v = (kf/kv) m)'
              : params.mode === 'pm_chain'
                ? 'Limiter -> Diff -> Envelope -> DC Block -> Integrator'
                : params.mode === 'slope_bpf'
                  ? 'Limiter -> Linear-Slope BPF (2 kf |m|max / BT < 1) -> Env'
                  : 'Limiter -> Differentiator (|H|=2 pi f) -> Envelope -> DC Block'}
          </p>
        </div>
        {summary && (
          <span
            className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold whitespace-nowrap ${
              summary.statusOk
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-red-50 text-red-800 border border-red-200'
            }`}
          >
            {summary.statusBadge}
          </span>
        )}
      </div>

      <div>
        <label htmlFor="angle-rx-mode" className="block text-xs font-medium text-slate-700 mb-1">
          Angle Demodulator Architecture
        </label>
        <select
          id="angle-rx-mode"
          aria-label="Angle Demodulator Architecture"
          value={params.mode}
          onChange={(e) => onChange({ mode: e.target.value as LiveAngleDemodMode })}
          className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          <option value="pll_fm">PLL FM Demodulator (Multiplier + Loop Filter + VCO)</option>
          <option value="slope_diff">Ideal Differentiator + Envelope Discriminator</option>
          <option value="slope_bpf">Linear-Slope BPF Discriminator</option>
          <option value="pm_chain">PM Demodulator Chain (Diff + Env + DC Block + Int)</option>
        </select>
      </div>

      <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
        <input
          type="checkbox"
          checked={params.useLimiter}
          onChange={(e) => onChange({ useLimiter: e.target.checked })}
          className="accent-blue-600"
        />
        <span className="font-medium">Pre-stage Hard Limiter + BPF (strip AM noise)</span>
      </label>

      {params.mode === 'slope_bpf' && (
        <label className="block space-y-1 text-xs">
          <div className="flex justify-between">
            <span className="text-slate-600">Linear-Slope BPF Width BT</span>
            <span className="font-mono font-semibold text-slate-900">
              {params.slopeBtKhz.toFixed(1)} kHz
            </span>
          </div>
          <input
            type="range"
            min={4}
            max={40}
            step={1}
            value={params.slopeBtKhz}
            onChange={(e) => onChange({ slopeBtKhz: Number(e.target.value) })}
            className="w-full accent-blue-600"
          />
        </label>
      )}

      {params.mode === 'pll_fm' && (
        <div className="space-y-2 pt-1 border-t border-slate-100 text-xs">
          <label className="block space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-600">PLL Loop Bandwidth f_loop</span>
              <span className="font-mono font-semibold text-slate-900">
                {(params.pllLoopBwHz / 1000).toFixed(1)} kHz
              </span>
            </div>
            <input
              type="range"
              min={300}
              max={20000}
              step={200}
              value={params.pllLoopBwHz}
              onChange={(e) => onChange({ pllLoopBwHz: Number(e.target.value) })}
              className="w-full accent-blue-600"
            />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-600">VCO Sensitivity kv (kf/kv = {(kfHzPerV / params.pllKvHzPerV).toFixed(2)})</span>
              <span className="font-mono font-semibold text-slate-900">
                {(params.pllKvHzPerV / 1000).toFixed(2)} kHz/V
              </span>
            </div>
            <input
              type="range"
              min={1000}
              max={20000}
              step={500}
              value={params.pllKvHzPerV}
              onChange={(e) => onChange({ pllKvHzPerV: Number(e.target.value) })}
              className="w-full accent-blue-600"
            />
          </label>
        </div>
      )}

      {txScheme === 'pm' && params.mode !== 'pm_chain' && (
        <div className="text-[11px] bg-blue-50 border border-blue-200 rounded px-2.5 py-1.5 text-blue-900">
          Tx is PM: an FM discriminator recovers proportional dm/dt. Switch to{' '}
          <button
            type="button"
            onClick={() => onChange({ mode: 'pm_chain' })}
            className="underline font-semibold"
          >
            PM Demodulator Chain
          </button>{' '}
          to integrate back to m(t).
        </div>
      )}

      {summary && (
        <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-2 text-xs font-mono tabular-nums space-y-1">
          <div className="flex justify-between">
            <span className="text-slate-600 font-sans">Recovery quality:</span>
            <span className="text-slate-900 font-semibold">
              r = {summary.correlation.toFixed(4)} · RMS err = {summary.rmsErrorPct.toFixed(2)}%
            </span>
          </div>
          <div className="text-[11px] text-slate-600">{summary.extraNote}</div>
        </div>
      )}

      {summary?.warningText && (
        <div className="bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 text-[11px] text-amber-950 font-medium">
          {summary.warningText}
        </div>
      )}
    </section>
  );
}

// ============================================================================
// DEEP-DIVE DEMODULATORS LAB VIEW (S2-07 TAB IN ANGLELABDECK)
// ============================================================================

type DemodSubTab = 'limiter' | 'slope' | 'pm_chain' | 'pll';

interface AngleDemodLabViewProps {
  messageSamples: Float64Array;
  rxSignalSamples: Float64Array;
  tSec: Float64Array;
  wEstHz: number;
  fFundamentalHz: number;
  angleResult: AngleModulatedSignalResult;
  displayLen: number;
}

export function AngleDemodLabView({
  messageSamples,
  rxSignalSamples,
  tSec,
  wEstHz,
  fFundamentalHz,
  angleResult,
  displayLen,
}: AngleDemodLabViewProps) {
  const [subTab, setSubTab] = useState<DemodSubTab>('pll');

  // --- Limiter + BPF state ---
  const [limAmDepthPct, setLimAmDepthPct] = useState<number>(40);
  const [limThresholdV, setLimThresholdV] = useState<number>(0.25);
  const [limInputGain, setLimInputGain] = useState<number>(1.0);

  // --- Slope Detector state ---
  const [slopeModel, setSlopeModel] = useState<SlopeDetectorModel>('linear_slope_bpf');
  const [slopeBtKhz, setSlopeBtKhz] = useState<number>(16);
  const [slopeDetuneHz, setSlopeDetuneHz] = useState<number>(0);
  const [slopeUseLimiter, setSlopeUseLimiter] = useState<boolean>(true);

  // --- PM Chain state ---
  const [pmUseLimiter, setPmUseLimiter] = useState<boolean>(true);

  // --- PLL FM Demod state ---
  const [pllLoopBwHz, setPllLoopBwHz] = useState<number>(10000);
  const [pllKvHzPerV, setPllKvHzPerV] = useState<number>(2500);
  const [pllInitOffsetHz, setPllInitOffsetHz] = useState<number>(0);

  const { fsHz, fcHz, scheme } = angleResult;
  const { kfHzPerV, kpRadPerV, acV, carsonBwHz, deltaFMeasuredHz: deltaFHz } = angleResult.metrics;

  const tDispMs = useMemo(() => {
    const len = Math.min(displayLen, tSec.length);
    const out = new Float64Array(len);
    for (let i = 0; i < len; i++) out[i] = tSec[i] * 1000;
    return out;
  }, [displayLen, tSec]);

  // 1. Limiter + BPF (live envelope stripping + dedicated 20 kHz harmonic comb if 3*fc >= Nyquist)
  const limiterLiveRes = useMemo(() => {
    if (subTab !== 'limiter') return null;
    return applyLimiterAndBpf(rxSignalSamples, fsHz, fcHz, {
      thresholdV: limThresholdV,
      clipLevelV: 1.0,
      injectAmRippleDepth: limAmDepthPct / 100,
      injectAmRippleFreqHz: 500,
      injectAmNoiseDepth: limAmDepthPct > 0 ? 0.08 : 0,
      inputGain: limInputGain,
      bpfBandwidthHz: Math.max(carsonBwHz * 1.25, 10000),
    });
  }, [subTab, rxSignalSamples, fsHz, fcHz, limThresholdV, limAmDepthPct, limInputGain, carsonBwHz]);

  // Dedicated 20 kHz harmonic comb check so 3fc=60 kHz & 5fc=100 kHz are always clearly visible
  const limiterHarmonicRes = useMemo(() => {
    if (subTab !== 'limiter') return null;
    if (limiterLiveRes?.hasThirdHarmonicInNyquist) return limiterLiveRes;
    const fsComb = 262_144;
    const nComb = 8_192;
    const fcComb = 20_000;
    const sigComb = new Float64Array(nComb);
    for (let i = 0; i < nComb; i++) {
      const t = i / fsComb;
      sigComb[i] = acV * Math.cos(2 * Math.PI * fcComb * t + 2.5 * Math.sin(2 * Math.PI * 1024 * t));
    }
    return applyLimiterAndBpf(sigComb, fsComb, fcComb, {
      thresholdV: limThresholdV,
      clipLevelV: 1.0,
      injectAmRippleDepth: limAmDepthPct / 100,
      injectAmRippleFreqHz: 512,
      inputGain: limInputGain,
      bpfBandwidthHz: 14_000,
    });
  }, [subTab, limiterLiveRes, acV, limThresholdV, limAmDepthPct, limInputGain]);

  // 2. Slope Detector / Discriminator (uses live FM signal; if Tx is PM, synthesizes companion FM so student sees clean FM slope recovery)
  const fmSignalForDemod = useMemo(() => {
    if (scheme === 'fm') return rxSignalSamples;
    return modulateAngle(messageSamples, fsHz, wEstHz, fFundamentalHz, {
      scheme: 'fm',
      acV,
      fcHz,
      kfValue: kfHzPerV,
      kfUnit: 'hz_per_v',
      kpRadPerV,
    }).samples;
  }, [scheme, rxSignalSamples, messageSamples, fsHz, wEstHz, fFundamentalHz, acV, fcHz, kfHzPerV, kpRadPerV]);

  const slopeRes = useMemo(() => {
    if (subTab !== 'slope') return null;
    return demodulateSlopeDiscriminator(
      fmSignalForDemod,
      messageSamples,
      fsHz,
      fcHz,
      kfHzPerV,
      Math.max(wEstHz, fFundamentalHz),
      {
        model: slopeModel,
        btHz: slopeBtKhz * 1000,
        detuneDriftHz: slopeDetuneHz,
        useLimiter: slopeUseLimiter,
      },
    );
  }, [
    subTab,
    fmSignalForDemod,
    messageSamples,
    fsHz,
    fcHz,
    kfHzPerV,
    wEstHz,
    fFundamentalHz,
    slopeModel,
    slopeBtKhz,
    slopeDetuneHz,
    slopeUseLimiter,
  ]);

  // 3. PM Demodulator Chain (uses live PM signal, or companion PM of current message if Tx is FM)
  const pmSignalForDemod = useMemo(() => {
    if (scheme === 'pm') return rxSignalSamples;
    return modulateAngle(messageSamples, fsHz, wEstHz, fFundamentalHz, {
      scheme: 'pm',
      acV,
      fcHz,
      kfValue: kfHzPerV,
      kfUnit: 'hz_per_v',
      kpRadPerV,
    }).samples;
  }, [scheme, rxSignalSamples, messageSamples, fsHz, wEstHz, fFundamentalHz, acV, fcHz, kfHzPerV, kpRadPerV]);

  const pmChainRes = useMemo(() => {
    if (subTab !== 'pm_chain') return null;
    return demodulatePmChain(
      pmSignalForDemod,
      messageSamples,
      fsHz,
      fcHz,
      kpRadPerV,
      Math.max(wEstHz, fFundamentalHz),
      pmUseLimiter,
    );
  }, [subTab, pmSignalForDemod, messageSamples, fsHz, fcHz, kpRadPerV, wEstHz, fFundamentalHz, pmUseLimiter]);

  // 4. PLL FM Demodulator
  const pllRes = useMemo(() => {
    if (subTab !== 'pll') return null;
    return demodulatePllFm(
      fmSignalForDemod,
      messageSamples,
      fsHz,
      fcHz,
      kfHzPerV,
      Math.max(wEstHz, fFundamentalHz),
      {
        kvHzPerV: pllKvHzPerV,
        loopBandwidthHz: pllLoopBwHz,
        vcoInitOffsetHz: pllInitOffsetHz,
        useLimiter: true,
      },
    );
  }, [
    subTab,
    fmSignalForDemod,
    messageSamples,
    fsHz,
    fcHz,
    kfHzPerV,
    wEstHz,
    fFundamentalHz,
    pllKvHzPerV,
    pllLoopBwHz,
    pllInitOffsetHz,
  ]);

  const dispLen = tDispMs.length;
  // For PLL display, show the settled second half of the record so steady-state tracking is super clear
  const pllDispStart = Math.max(0, Math.min(tSec.length - dispLen, Math.floor(tSec.length * 0.45)));
  const tPllDispMs = useMemo(() => {
    const out = new Float64Array(dispLen);
    for (let i = 0; i < dispLen; i++) {
      out[i] = tSec[Math.min(tSec.length - 1, pllDispStart + i)] * 1000;
    }
    return out;
  }, [dispLen, pllDispStart, tSec]);

  return (
    <div className="space-y-3" data-testid="angle-demod-lab-view">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs">
        <div>
          <span className="font-semibold text-slate-900">Angle Demodulators (S2-07):</span>{' '}
          <span className="text-slate-600">
            Limiter + BPF, Slope Discriminator, PM Chain, and PLL FM Demodulator
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1 bg-white border border-slate-200 rounded p-0.5">
          {(
            [
              { id: 'pll', label: 'PLL FM Demodulator' },
              { id: 'slope', label: 'Slope Detector / Discriminator' },
              { id: 'limiter', label: 'Limiter + BPF' },
              { id: 'pm_chain', label: 'PM Demod Chain' },
            ] as Array<{ id: DemodSubTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-2.5 py-1 rounded font-medium whitespace-nowrap transition-colors ${
                subTab === t.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* SUB-TAB 1: PLL FM DEMODULATOR                                        */}
      {/* ==================================================================== */}
      {subTab === 'pll' && pllRes && (
        <div className="space-y-3" data-testid="pll-demod-view">
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold text-slate-900">
                  {`s(t)*r(t) -> [2fc LPF] -> e(t) ~ sin(phi1 - phi2) -> [Loop Filter] -> v(t) = (kf/kv) m(t)`}
                </span>
                <span
                  data-testid="pll-lock-badge"
                  className={`px-2 py-0.5 rounded font-mono font-semibold text-[11px] ${
                    pllRes.isLocked
                      ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                      : 'bg-red-100 text-red-900 border border-red-300'
                  }`}
                >
                  {pllRes.isLocked ? 'LOCKED' : 'UNLOCKED / CYCLE SLIP'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPllLoopBwHz(10000);
                    setPllKvHzPerV(Math.max(1000, Math.round(kfHzPerV / 2)));
                    setPllInitOffsetHz(0);
                  }}
                  className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-900 font-medium hover:bg-emerald-100"
                >
                  Locked (kv=kf/2, v=2m)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPllLoopBwHz(10000);
                    setPllKvHzPerV(Math.round(kfHzPerV * 2));
                    setPllInitOffsetHz(0);
                  }}
                  className="px-2 py-0.5 rounded border border-blue-200 bg-blue-50 text-blue-900 font-medium hover:bg-blue-100"
                >
                  Locked (kv=2kf, v=0.5m)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPllLoopBwHz(300);
                    setPllInitOffsetHz(4000);
                  }}
                  className="px-2 py-0.5 rounded border border-red-200 bg-red-50 text-red-900 font-medium hover:bg-red-100"
                >
                  Lose Lock (Narrow BW + Offset)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Loop Bandwidth f_loop</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {(pllLoopBwHz / 1000).toFixed(2)} kHz
                  </span>
                </div>
                <input
                  type="range"
                  min={200}
                  max={20000}
                  step={100}
                  value={pllLoopBwHz}
                  onChange={(e) => setPllLoopBwHz(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">VCO Gain kv (Hz/V)</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {(pllKvHzPerV / 1000).toFixed(2)} kHz/V
                  </span>
                </div>
                <input
                  type="range"
                  min={1000}
                  max={20000}
                  step={500}
                  value={pllKvHzPerV}
                  onChange={(e) => setPllKvHzPerV(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Initial VCO Freq Offset</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {pllInitOffsetHz >= 0 ? '+' : ''}
                    {pllInitOffsetHz} Hz
                  </span>
                </div>
                <input
                  type="range"
                  min={-6000}
                  max={6000}
                  step={200}
                  value={pllInitOffsetHz}
                  onChange={(e) => setPllInitOffsetHz(Number(e.target.value))}
                  className="w-full accent-amber-600"
                />
              </label>
            </div>
          </div>

          {pllRes.warningText && (
            <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-950 font-medium">
              {pllRes.warningText}
            </div>
          )}

          {/* Readouts */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Gain Ratio v / m</div>
              <div className="text-sm font-semibold text-blue-700">
                {pllRes.measuredGainRatio.toFixed(3)} V/V
              </div>
              <div className="text-[11px] text-slate-500">
                Theory kf/kv = {pllRes.expectedGainRatio.toFixed(3)} V/V
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Tracking Error vs (kf/kv)m</div>
              <div className="text-sm font-semibold text-slate-900">
                {pllRes.rmsErrorVsTheoryPct.toFixed(2)}%
              </div>
              <div className="text-[11px] text-slate-500">
                Correlation r = {pllRes.correlation.toFixed(4)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Steady Phase Error</div>
              <div className="text-sm font-semibold text-slate-900">
                {pllRes.rmsSteadyPhaseErrorDeg.toFixed(1)} deg RMS
              </div>
              <div className="text-[11px] text-slate-500">
                Peak {pllRes.maxSteadyPhaseErrorDeg.toFixed(1)} deg · Slips: {pllRes.cycleSlipCount}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Est. Capture Range</div>
              <div className="text-sm font-semibold text-slate-900">
                +/-{(pllRes.captureRangeEstHz / 1000).toFixed(2)} kHz
              </div>
              <div className="text-[11px] text-slate-500">
                Input Df = {(deltaFHz / 1000).toFixed(2)} kHz
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <PlotCanvas
              testId="plot-pll-recovered-v"
              title="Recovered VCO Control Voltage v(t) vs Theory (kf/kv) m(t)"
              subtitle={`kf = ${(kfHzPerV / 1000).toFixed(2)} kHz/V, kv = ${(pllKvHzPerV / 1000).toFixed(2)} kHz/V -> gain ${pllRes.measuredGainRatio.toFixed(3)} vs ${pllRes.expectedGainRatio.toFixed(3)}`}
              xLabel="Time (ms, steady-state window)"
              yLabel="Voltage (V)"
              series={[
                {
                  label: 'Theory (kf/kv) m(t)',
                  x: tPllDispMs,
                  y: pllRes.vTheoryV.subarray(pllDispStart, pllDispStart + dispLen),
                  color: '#64748b',
                  dashed: true,
                },
                {
                  label: 'PLL control voltage v(t)',
                  x: tPllDispMs,
                  y: pllRes.vControlV.subarray(pllDispStart, pllDispStart + dispLen),
                  color: '#2563eb',
                },
              ]}
              heightPx={215}
            />
            <PlotCanvas
              testId="plot-pll-phase-error"
              title="Phase Detector Error e(t) vs Exact sin(phi1(t) - phi2(t))"
              subtitle="When locked with small error, e(t) tracks sin(phi1 - phi2) ~ phi1 - phi2; cycle slips oscillate +/-1"
              xLabel="Time (ms, steady-state window)"
              yLabel="Normalized Phase Error"
              yRange={[-1.15, 1.15]}
              series={[
                {
                  label: 'Exact sin(phi1 - phi2)',
                  x: tPllDispMs,
                  y: pllRes.sinDeltaPhi.subarray(pllDispStart, pllDispStart + dispLen),
                  color: '#d97706',
                  dashed: true,
                },
                {
                  label: 'Filtered detector e(t)',
                  x: tPllDispMs,
                  y: pllRes.phaseErrorE.subarray(pllDispStart, pllDispStart + dispLen),
                  color: '#059669',
                },
              ]}
              heightPx={215}
            />
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 2: SLOPE DETECTOR / DISCRIMINATOR                            */}
      {/* ==================================================================== */}
      {subTab === 'slope' && slopeRes && (
        <div className="space-y-3" data-testid="slope-detector-view">
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-slate-900">Slope Model:</span>
                {(
                  [
                    { id: 'linear_slope_bpf', label: 'Linear-Slope BPF' },
                    { id: 'differentiator', label: 'Ideal Differentiator + Env' },
                    { id: 'rlc_detuned_skirt', label: 'Practical RLC Skirt (Nonlin)' },
                  ] as Array<{ id: SlopeDetectorModel; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSlopeModel(m.id)}
                    className={`px-2 py-0.5 rounded border font-medium ${
                      slopeModel === m.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSlopeModel('linear_slope_bpf');
                    setSlopeBtKhz(Math.max(6, Math.round((slopeRes.dfPeakHz * 3.2) / 1000)));
                    setSlopeDetuneHz(0);
                  }}
                  className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-900 font-medium hover:bg-emerald-100"
                >
                  Satisfy 2 Df/BT {'<'} 1
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSlopeModel('linear_slope_bpf');
                    setSlopeBtKhz(Math.max(4, Math.round((slopeRes.dfPeakHz * 1.5) / 1000)));
                    setSlopeDetuneHz(0);
                  }}
                  className="px-2 py-0.5 rounded border border-red-200 bg-red-50 text-red-900 font-medium hover:bg-red-100"
                >
                  Violate 2 Df/BT {'>'} 1 (Clip)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Linear Slope Width BT (kHz)</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {slopeBtKhz.toFixed(1)} kHz
                  </span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={40}
                  step={0.5}
                  value={slopeBtKhz}
                  onChange={(e) => setSlopeBtKhz(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Tank / Carrier Detune Drift (Hz)</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {slopeDetuneHz >= 0 ? '+' : ''}
                    {slopeDetuneHz} Hz
                  </span>
                </div>
                <input
                  type="range"
                  min={-5000}
                  max={5000}
                  step={200}
                  value={slopeDetuneHz}
                  onChange={(e) => setSlopeDetuneHz(Number(e.target.value))}
                  className="w-full accent-amber-600"
                />
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-2">
                <input
                  type="checkbox"
                  checked={slopeUseLimiter}
                  onChange={(e) => setSlopeUseLimiter(e.target.checked)}
                  className="accent-blue-600"
                />
                <span>Hard Limiter + BPF before slope detector</span>
              </label>
            </div>
          </div>

          {slopeRes.warningText && (
            <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-950 font-medium">
              {slopeRes.warningText}
            </div>
          )}

          {/* Condition readout strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">
                Condition (2 kf |m|max) / BT
              </div>
              <div
                className={`text-sm font-semibold ${
                  slopeRes.conditionSatisfied ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {slopeRes.slopeConditionRatio.toFixed(3)}{' '}
                {slopeRes.conditionSatisfied ? '< 1 (OK)' : '>= 1 (CLIP)'}
              </div>
              <div className="text-[11px] text-slate-500">
                2 Df = {(2 * slopeRes.dfPeakHz / 1000).toFixed(2)} kHz vs BT ={' '}
                {(slopeRes.btHz / 1000).toFixed(1)} kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Recovered RMS Error</div>
              <div className="text-sm font-semibold text-slate-900">
                {slopeRes.rmsErrorPct.toFixed(2)}%
              </div>
              <div className="text-[11px] text-slate-500">
                Pearson r = {slopeRes.correlation.toFixed(4)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Detuning DC Offset Error</div>
              <div className="text-sm font-semibold text-amber-700">
                {slopeRes.dcDriftErrorV >= 0 ? '+' : ''}
                {slopeRes.dcDriftErrorV.toFixed(3)} V
              </div>
              <div className="text-[11px] text-slate-500">
                Before DC block (drift {slopeRes.detuneDriftHz} Hz)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Linearity Limitation</div>
              <div className="text-sm font-semibold text-slate-800">
                {slopeModel === 'differentiator'
                  ? 'Ideal'
                  : slopeModel === 'linear_slope_bpf'
                    ? 'Piecewise'
                    : 'RLC Curved'}
              </div>
              <div className="text-[11px] text-slate-500">Narrowband / drift sensitive</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <PlotCanvas
              testId="plot-slope-skirt-response"
              title="Discriminator Magnitude Response |H(f)| vs Instantaneous Swing [fc - Df, fc + Df]"
              subtitle="FM frequency swing (red markers) must remain strictly inside the linear rising slope"
              xLabel="Frequency (kHz)"
              yLabel="|H(f)|"
              series={[
                {
                  label: '|H_slope(f)|',
                  x: slopeRes.skirtFreqKhz,
                  y: slopeRes.skirtMag,
                  color: '#2563eb',
                },
              ]}
              markers={
                [
                  { axis: 'x', value: (fcHz - slopeRes.dfPeakHz) / 1000, label: 'fc - Df', color: '#dc2626' },
                  { axis: 'x', value: fcHz / 1000, label: 'fc', color: '#64748b' },
                  { axis: 'x', value: (fcHz + slopeRes.dfPeakHz) / 1000, label: 'fc + Df', color: '#dc2626' },
                ] as PlotMarker[]
              }
              heightPx={215}
            />
            <PlotCanvas
              testId="plot-slope-recovered"
              title="Recovered Message m_hat(t) vs Original m(t)"
              subtitle={`RMS error = ${slopeRes.rmsErrorPct.toFixed(2)}% · r = ${slopeRes.correlation.toFixed(4)}`}
              xLabel="Time (ms)"
              yLabel="Amplitude (V)"
              series={[
                {
                  label: 'Original m(t)',
                  x: tDispMs,
                  y: messageSamples.subarray(0, dispLen),
                  color: '#64748b',
                  dashed: true,
                },
                {
                  label: 'Slope Detector m_hat(t)',
                  x: tDispMs,
                  y: slopeRes.recovered.subarray(0, dispLen),
                  color: '#2563eb',
                },
              ]}
              heightPx={215}
            />
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 3: LIMITER + BPF                                             */}
      {/* ==================================================================== */}
      {subTab === 'limiter' && limiterLiveRes && limiterHarmonicRes && (
        <div className="space-y-3" data-testid="limiter-bpf-view">
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Hard Limiter + BPF: Strips AM Noise &amp; Removes Odd Harmonics (3fc, 5fc)
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setLimAmDepthPct(40);
                    setLimThresholdV(0.25);
                    setLimInputGain(1.0);
                  }}
                  className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-900 font-medium hover:bg-emerald-100"
                >
                  Above Threshold (Strip 40% AM)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLimAmDepthPct(40);
                    setLimThresholdV(0.5);
                    setLimInputGain(0.15);
                  }}
                  className="px-2 py-0.5 rounded border border-red-200 bg-red-50 text-red-900 font-medium hover:bg-red-100"
                >
                  Below Threshold (Fails to Limit)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Injected AM Ripple / Noise (%)</span>
                  <span className="font-mono font-semibold text-slate-900">{limAmDepthPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={limAmDepthPct}
                  onChange={(e) => setLimAmDepthPct(Number(e.target.value))}
                  className="w-full accent-amber-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Input Level Scale</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {limInputGain.toFixed(2)}x (peak {limiterLiveRes.inputPeakV.toFixed(2)} V)
                  </span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1.5}
                  step={0.05}
                  value={limInputGain}
                  onChange={(e) => setLimInputGain(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Limiter Threshold V_th</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {limThresholdV.toFixed(2)} V
                  </span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1.0}
                  step={0.05}
                  value={limThresholdV}
                  onChange={(e) => setLimThresholdV(Number(e.target.value))}
                  className="w-full accent-slate-600"
                />
              </label>
            </div>
          </div>

          {limiterLiveRes.warningText && (
            <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-950 font-medium">
              {limiterLiveRes.warningText}
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Input AM Ripple</div>
              <div className="text-sm font-semibold text-amber-700">
                {limiterLiveRes.inputRipplePct.toFixed(2)}%
              </div>
              <div className="text-[11px] text-slate-500">
                Peak {limiterLiveRes.inputPeakV.toFixed(2)} V vs V_th {limThresholdV.toFixed(2)} V
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Post-Limiter+BPF Ripple</div>
              <div
                className={`text-sm font-semibold ${
                  limiterLiveRes.outputRipplePct < 3 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {limiterLiveRes.outputRipplePct.toFixed(2)}%
              </div>
              <div className="text-[11px] text-slate-500">
                AM Suppression: {limiterLiveRes.amSuppressionDb.toFixed(1)} dB
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Pre-BPF Odd Harmonics</div>
              <div className="text-sm font-semibold text-slate-900">
                3fc: {limiterHarmonicRes.h3PreBpfDbc.toFixed(1)} dBc
              </div>
              <div className="text-[11px] text-slate-500">
                5fc: {limiterHarmonicRes.h5PreBpfDbc.toFixed(1)} dBc (ideal -9.5 / -14 dBc)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Post-BPF 3fc Rejection</div>
              <div className="text-sm font-semibold text-emerald-700">
                {limiterHarmonicRes.h3PostBpfDbc.toFixed(1)} dBc
              </div>
              <div className="text-[11px] text-slate-500">BPF restores pure fundamental</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <PlotCanvas
              testId="plot-limiter-envelope"
              title="Envelope Before vs After Hard Limiter + BPF"
              subtitle={`AM ripple reduced from ${limiterLiveRes.inputRipplePct.toFixed(1)}% to ${limiterLiveRes.outputRipplePct.toFixed(2)}% (${limiterLiveRes.amSuppressionDb.toFixed(1)} dB suppression)`}
              xLabel="Time (ms)"
              yLabel="Envelope Amplitude (V)"
              series={[
                {
                  label: 'Input envelope (with AM noise)',
                  x: tDispMs,
                  y: limiterLiveRes.inputEnvelope.subarray(0, dispLen),
                  color: '#d97706',
                  dashed: true,
                },
                {
                  label: 'After Limiter + BPF (constant envelope)',
                  x: tDispMs,
                  y: limiterLiveRes.outputEnvelope.subarray(0, dispLen),
                  color: '#059669',
                },
              ]}
              heightPx={215}
            />
            <PlotCanvas
              testId="plot-limiter-harmonics"
              title={
                limiterLiveRes.hasThirdHarmonicInNyquist
                  ? 'Clipped Spectrum (fc, 3fc, 5fc Odd Harmonics) vs Post-BPF Output'
                  : 'Odd Harmonics Spectrum (Scaled fc=20 kHz View: fc, 3fc=60k, 5fc=100k) vs Post-BPF'
              }
              subtitle="Hard clipping creates odd harmonics (1/3 = -9.5 dBc, 1/5 = -14 dBc); BPF centered at fc strips them"
              xLabel="Frequency (kHz)"
              yLabel="Magnitude (dBV)"
              yRange={[-95, 10]}
              series={[
                {
                  label: 'Hard-clipped output (odd harmonics)',
                  x: limiterHarmonicRes.specFreqKhz,
                  y: limiterHarmonicRes.specClippedDbv,
                  color: '#dc2626',
                  dashed: true,
                },
                {
                  label: 'After BPF at fc (harmonics removed)',
                  x: limiterHarmonicRes.specFreqKhz,
                  y: limiterHarmonicRes.specAfterBpfDbv,
                  color: '#2563eb',
                },
              ]}
              markers={
                limiterLiveRes.hasThirdHarmonicInNyquist
                  ? [
                      { axis: 'x', value: fcHz / 1000, label: 'fc', color: '#059669' },
                      { axis: 'x', value: (3 * fcHz) / 1000, label: '3fc', color: '#dc2626' },
                    ]
                  : [
                      { axis: 'x', value: 20, label: 'fc=20k', color: '#059669' },
                      { axis: 'x', value: 60, label: '3fc=60k', color: '#dc2626' },
                      { axis: 'x', value: 100, label: '5fc=100k', color: '#dc2626' },
                    ]
              }
              heightPx={215}
            />
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 4: PM DEMODULATOR CHAIN                                      */}
      {/* ==================================================================== */}
      {subTab === 'pm_chain' && pmChainRes && (
        <div className="space-y-3" data-testid="pm-demod-chain-view">
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <div className="font-mono font-semibold text-slate-900">
                {`[Limiter+BPF] -> [Differentiator] -> [Envelope Detector] -> [DC Block] -> [Integrator (2 pi / kp)] -> m_hat(t)`}
              </div>
              <div className="text-slate-600">
                {scheme === 'pm'
                  ? `Running on live PM received signal (kp = ${kpRadPerV.toFixed(2)} rad/V).`
                  : `Tx is currently FM; running PM chain on a companion PM signal of the same m(t) (kp = ${kpRadPerV.toFixed(2)} rad/V).`}
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={pmUseLimiter}
                onChange={(e) => setPmUseLimiter(e.target.checked)}
                className="accent-blue-600"
              />
              <span>Pre-stage Limiter + BPF</span>
            </label>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <PlotCanvas
              testId="plot-pm-chain-intermediate"
              title="Intermediate Stage (After Differentiator + Envelope + DC Block)"
              subtitle="FM discriminator on PM recovers fi(t) - fc = (kp / 2 pi) dm/dt (90 deg shifted for cosine)"
              xLabel="Time (ms)"
              yLabel="fi(t) - fc (Hz)"
              series={[
                {
                  label: 'Discriminator output (kp/2pi) dm/dt',
                  x: tDispMs,
                  y: pmChainRes.afterDiscriminatorHz.subarray(0, dispLen),
                  color: '#d97706',
                },
              ]}
              heightPx={215}
            />
            <PlotCanvas
              testId="plot-pm-chain-recovered"
              title="Final Output (After Integrator): Recovered m_hat(t) vs Original m(t)"
              subtitle={`RMS error = ${pmChainRes.rmsErrorPct.toFixed(2)}% · Pearson r = ${pmChainRes.correlation.toFixed(4)}`}
              xLabel="Time (ms)"
              yLabel="Amplitude (V)"
              series={[
                {
                  label: 'Original m(t)',
                  x: tDispMs,
                  y: messageSamples.subarray(0, dispLen),
                  color: '#64748b',
                  dashed: true,
                },
                {
                  label: 'PM Chain m_hat(t)',
                  x: tDispMs,
                  y: pmChainRes.recovered.subarray(0, dispLen),
                  color: '#059669',
                },
              ]}
              heightPx={215}
            />
          </div>
        </div>
      )}
    </div>
  );
}
