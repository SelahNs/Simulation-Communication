/**
 * Chapter 1 Sub-Lab 4: Hilbert Transform, Analytic Signal x+(t),
 * Complex Envelope x_tilde(t) = I(t) + j Q(t), and Bedrosian Theorem Check (F5).
 */

import { useMemo, useState } from 'react';
import { computeSpectrum, fft, fftShift, freqAxisTwoSidedHz } from '../../dsp/fft';
import { createTimeAxisSec } from '../../dsp/signals';
import {
  analyticSignal,
  checkBedrosianTheorem,
  checkHilbertOrthogonalityAndEnergy,
  complexEnvelope,
  hilbertTransform,
} from '../../dsp/transforms';
import { PlotCanvas } from '../PlotCanvas';

type HilbertPreset = 'am_narrowband' | 'two_tone_mod' | 'cosine' | 'sine';

export function HilbertEnvelopePanel() {
  const [preset, setPreset] = useState<HilbertPreset>('am_narrowband');
  const [fmHz, setFmHz] = useState<number>(500);
  const [fcHz, setFcHz] = useState<number>(5000);
  const [modDepth, setModDepth] = useState<number>(0.6);

  const analysis = useMemo(() => {
    const fsHz = 64000;
    const nSamples = 2048; // exact bin alignment: df = 31.25 Hz
    const tSec = createTimeAxisSec(nSamples, fsHz);
    const tMs = new Float64Array(nSamples);
    const x = new Float64Array(nSamples);
    const m = new Float64Array(nSamples);

    // Snap fm and fc to nearest bin multiples for periodic FFT clarity when demonstrating identities
    const dfBin = fsHz / nSamples;
    const fmEff = Math.max(dfBin, Math.round(fmHz / dfBin) * dfBin);
    const fcEff = Math.max(dfBin, Math.round(fcHz / dfBin) * dfBin);

    for (let i = 0; i < nSamples; i++) {
      const t = tSec[i];
      tMs[i] = t * 1000;
      if (preset === 'am_narrowband') {
        const env = 1 + modDepth * Math.cos(2 * Math.PI * fmEff * t);
        m[i] = env;
        x[i] = env * Math.cos(2 * Math.PI * fcEff * t);
      } else if (preset === 'two_tone_mod') {
        const env =
          0.6 * Math.cos(2 * Math.PI * fmEff * t) + 0.4 * Math.cos(2 * Math.PI * 2 * fmEff * t);
        m[i] = env;
        x[i] = env * Math.cos(2 * Math.PI * fcEff * t);
      } else if (preset === 'cosine') {
        m[i] = 1;
        x[i] = Math.cos(2 * Math.PI * fmEff * t);
      } else {
        m[i] = 1;
        x[i] = Math.sin(2 * Math.PI * fmEff * t);
      }
    }

    const xHat = hilbertTransform(x);
    const analytic = analyticSignal(x);
    const ortho = checkHilbertOrthogonalityAndEnergy(x);
    const isModulated = preset === 'am_narrowband' || preset === 'two_tone_mod';
    const demodFc = isModulated ? fcEff : fmEff;
    const ce = complexEnvelope(x, fsHz, demodFc);
    const bedrosian = checkBedrosianTheorem(m, fsHz, fcEff);

    // Two-sided spectra of real x(t) vs analytic x+(t)
    const specReal = computeSpectrum(x, fsHz, {
      windowType: 'rect',
      oneSided: false,
      scaling: 'amplitude',
    });
    const fftAna = fft(analytic.re, analytic.im);
    const anaReShifted = fftShift(fftAna.re);
    const anaImShifted = fftShift(fftAna.im);
    const fTwoSided = freqAxisTwoSidedHz(fftAna.re.length, fsHz);
    const anaMag = new Float64Array(fftAna.re.length);
    for (let i = 0; i < anaMag.length; i++) {
      anaMag[i] = Math.hypot(anaReShifted[i], anaImShifted[i]) / nSamples;
    }

    // Crop display windows
    const maxTimeMs = Math.min(tMs[nSamples - 1], 4000 / Math.max(200, fmEff));
    const tViewX: number[] = [];
    const xView: number[] = [];
    const xHatView: number[] = [];
    const envView: number[] = [];
    const iView: number[] = [];
    const qView: number[] = [];
    const ceEnvView: number[] = [];
    for (let i = 0; i < nSamples; i++) {
      if (tMs[i] <= maxTimeMs) {
        tViewX.push(tMs[i]);
        xView.push(x[i]);
        xHatView.push(xHat[i]);
        envView.push(analytic.envelope[i]);
        iView.push(ce.i[i]);
        qView.push(ce.q[i]);
        ceEnvView.push(ce.envelope[i]);
      }
    }

    const fMaxDispHz = Math.min(fsHz / 2, Math.max(fcEff + 3 * fmEff, 3 * fmEff) + 1500);
    const fViewKhz: number[] = [];
    const realSpecView: number[] = [];
    const anaSpecView: number[] = [];
    for (let i = 0; i < fTwoSided.length; i++) {
      if (Math.abs(fTwoSided[i]) <= fMaxDispHz) {
        fViewKhz.push(fTwoSided[i] / 1000);
        realSpecView.push(specReal.magnitude[i]);
        anaSpecView.push(anaMag[i]);
      }
    }

    const maxMsgFreqHz = preset === 'two_tone_mod' ? 2 * fmEff : fmEff;
    const bedrosianConditionHolds = !isModulated || maxMsgFreqHz < fcEff;

    return {
      fsHz,
      fmEff,
      fcEff,
      isModulated,
      ortho,
      analytic,
      ce,
      bedrosian,
      bedrosianConditionHolds,
      maxMsgFreqHz,
      tViewX: new Float64Array(tViewX),
      xView: new Float64Array(xView),
      xHatView: new Float64Array(xHatView),
      envView: new Float64Array(envView),
      iView: new Float64Array(iView),
      qView: new Float64Array(qView),
      ceEnvView: new Float64Array(ceEnvView),
      fViewKhz: new Float64Array(fViewKhz),
      realSpecView: new Float64Array(realSpecView),
      anaSpecView: new Float64Array(anaSpecView),
    };
  }, [preset, fmHz, fcHz, modDepth]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Controls */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="border-b border-slate-100 pb-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Hilbert Transform, Analytic Signal &amp; Complex Envelope
          </h2>
          <p className="text-xs text-slate-500">
            x+(t) = x(t) + j x_hat(t), x_tilde(t) = x+(t) exp(-j 2 pi fc t)
          </p>
        </div>

        <div>
          <label htmlFor="hilbert-preset" className="block text-xs font-medium text-slate-700 mb-1">
            Test signal preset
          </label>
          <select
            id="hilbert-preset"
            value={preset}
            onChange={(e) => setPreset(e.target.value as HilbertPreset)}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
          >
            <option value="am_narrowband">AM-like (1 + mu cos(2 pi fm t)) cos(2 pi fc t)</option>
            <option value="two_tone_mod">Two-tone envelope * cos(2 pi fc t)</option>
            <option value="cosine">Pure cosine: H&#123;cos&#125; = sin</option>
            <option value="sine">Pure sine: H&#123;sin&#125; = -cos</option>
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <label htmlFor="hilbert-fm" className="font-medium text-slate-700">
              {analysis.isModulated ? 'Message frequency fm' : 'Tone frequency f0'}
            </label>
            <span className="font-mono tabular-nums text-slate-900">
              {analysis.fmEff.toFixed(0)} Hz
            </span>
          </div>
          <input
            id="hilbert-fm"
            type="range"
            min={250}
            max={7000}
            step={125}
            value={fmHz}
            onChange={(e) => setFmHz(Number(e.target.value))}
            className="w-full accent-blue-600"
          />
        </div>

        {analysis.isModulated && (
          <>
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="hilbert-fc" className="font-medium text-slate-700">
                  Carrier frequency fc
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {analysis.fcEff.toFixed(0)} Hz
                </span>
              </div>
              <input
                id="hilbert-fc"
                type="range"
                min={1000}
                max={12000}
                step={250}
                value={fcHz}
                onChange={(e) => setFcHz(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Raise fm above fc to test Bedrosian breakdown when message and carrier bands overlap.
              </p>
            </div>

            {preset === 'am_narrowband' && (
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="hilbert-mu" className="font-medium text-slate-700">
                    Envelope modulation index mu
                  </label>
                  <span className="font-mono tabular-nums text-slate-900">
                    {modDepth.toFixed(2)}
                  </span>
                </div>
                <input
                  id="hilbert-mu"
                  type="range"
                  min={0.1}
                  max={0.9}
                  step={0.05}
                  value={modDepth}
                  onChange={(e) => setModDepth(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>
            )}
          </>
        )}

        {/* Measured Hilbert & Bedrosian Identity Checks (F5) */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-xs">
          <div className="font-semibold text-slate-900">Hilbert &amp; Analytic Identities (F5)</div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Energy ratio E(x_hat)/E(x):</span>
            <span className="text-slate-900">{analysis.ortho.energyRatio.toFixed(6)}</span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Orthogonality inner(x, x_hat):</span>
            <span className="text-slate-900">
              {Math.abs(analysis.ortho.normalizedInnerProduct).toExponential(2)}
            </span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Double Hilbert H&#123;H&#123;x&#125;&#125; + x err:</span>
            <span className="text-slate-900">
              {analysis.ortho.doubleHilbertRmsError.toExponential(2)}
            </span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Analytic neg-freq energy frac:</span>
            <span className="text-slate-900">
              {analysis.analytic.negFreqEnergyRatio.toExponential(2)}
            </span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">E_x vs 0.5*E(x_tilde):</span>
            <span className="text-slate-900">
              {analysis.ce.passbandEnergy.toFixed(5)} /{' '}
              {analysis.ce.halfComplexEnvelopeEnergy.toFixed(5)}
            </span>
          </div>
          {analysis.isModulated && (
            <div className="pt-1.5 mt-1 border-t border-slate-200 space-y-1">
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">Bedrosian RMS err:</span>
                <span
                  className={
                    analysis.bedrosian.relativeRmsError < 0.01
                      ? 'text-emerald-700 font-semibold'
                      : 'text-amber-700 font-semibold'
                  }
                >
                  {analysis.bedrosian.relativeRmsError < 1e-4
                    ? analysis.bedrosian.relativeRmsError.toExponential(2)
                    : `${(analysis.bedrosian.relativeRmsError * 100).toFixed(2)}%`}
                </span>
              </div>
              <div className="text-[11px] text-slate-600">
                {analysis.bedrosianConditionHolds
                  ? `Band-limited: W_m (${analysis.maxMsgFreqHz.toFixed(0)} Hz) < fc (${analysis.fcEff.toFixed(0)} Hz) — Bedrosian holds.`
                  : `Band overlap: W_m (${analysis.maxMsgFreqHz.toFixed(0)} Hz) >= fc (${analysis.fcEff.toFixed(0)} Hz) — Bedrosian violated.`}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Plots */}
      <div className="lg:col-span-8 space-y-4">
        <PlotCanvas
          testId="plot-hilbert-time"
          title="Time Domain: x(t), Hilbert Transform x_hat(t) &amp; Envelope abs(x+(t))"
          subtitle="Hilbert shifts every frequency component by -90 deg (+90 deg for negative frequencies)"
          xLabel="Time (ms)"
          yLabel="Amplitude (V)"
          series={[
            {
              label: 'x(t)',
              x: analysis.tViewX,
              y: analysis.xView,
              color: '#1D4ED8',
              lineWidth: 1.6,
            },
            {
              label: 'x_hat(t) = H{x(t)}',
              x: analysis.tViewX,
              y: analysis.xHatView,
              color: '#0D9488',
              dashed: true,
              lineWidth: 1.4,
            },
            {
              label: 'Envelope abs(x+(t))',
              x: analysis.tViewX,
              y: analysis.envView,
              color: '#D97706',
              lineWidth: 2.0,
            },
          ]}
          heightPx={230}
        />

        <PlotCanvas
          testId="plot-hilbert-spectrum"
          title="Two-Sided Spectrum: Real abs(X(f)) vs. Analytic abs(X+(f))"
          subtitle="Analytic signal X+(f) = 2 X(f) u(f) eliminates all negative frequencies and doubles positive frequencies"
          xLabel="Frequency (kHz)"
          yLabel="Amplitude weight (V)"
          series={[
            {
              label: 'Real abs(X(f))',
              x: analysis.fViewKhz,
              y: analysis.realSpecView,
              color: '#94A3B8',
              dashed: true,
              lineWidth: 1.5,
            },
            {
              label: 'Analytic abs(X+(f))',
              x: analysis.fViewKhz,
              y: analysis.anaSpecView,
              color: '#0D9488',
              lineWidth: 1.9,
            },
          ]}
          heightPx={220}
        />

        <PlotCanvas
          testId="plot-hilbert-iq"
          title="Complex Envelope x_tilde(t) = I(t) + j Q(t)"
          subtitle={`Down-converted by fc = ${(analysis.isModulated ? analysis.fcEff : analysis.fmEff).toFixed(0)} Hz · Baseband in-phase I(t), quadrature Q(t), and magnitude abs(x_tilde(t))`}
          xLabel="Time (ms)"
          yLabel="Amplitude (V)"
          series={[
            {
              label: 'I(t) = Re(x_tilde)',
              x: analysis.tViewX,
              y: analysis.iView,
              color: '#1D4ED8',
              lineWidth: 1.8,
            },
            {
              label: 'Q(t) = Im(x_tilde)',
              x: analysis.tViewX,
              y: analysis.qView,
              color: '#DC2626',
              dashed: true,
              lineWidth: 1.4,
            },
            {
              label: 'abs(x_tilde(t))',
              x: analysis.tViewX,
              y: analysis.ceEnvView,
              color: '#D97706',
              lineWidth: 1.7,
            },
          ]}
          heightPx={205}
        />
      </div>
    </div>
  );
}
