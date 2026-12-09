/**
 * Chapter 1 Sub-Lab 2: Fourier Transform Pairs (rect, sinc, triangle, exponential, Gaussian),
 * Property Demos (Time Shift, Time Scaling, Modulation Theorem),
 * Rayleigh's Energy Theorem (F3), and All Course Bandwidth Definitions (F2).
 */

import { useMemo, useState } from 'react';
import { computeSpectrum } from '../../dsp/fft';
import { unwrapPhase } from '../../dsp/filters';
import { amplitudeRatioToDb, relativeErrorPct, sinc } from '../../dsp/math';
import {
  generateExponentialPulse,
  generateGaussianPulse,
  generateRectPulse,
  generateSincPulse,
  generateTrianglePulse,
} from '../../dsp/signals';
import { measureBasebandBandwidths, rectPulseAnalyticalBandwidths } from '../../dsp/spectral';
import { rayleighEnergyCheck } from '../../dsp/transforms';
import { PlotCanvas, type PlotMarker } from '../PlotCanvas';

type PulsePair = 'rect' | 'sinc' | 'triangle' | 'exponential' | 'gaussian';
type TheoremDemo = 'none' | 'time_shift' | 'time_scale' | 'modulation';

function formatFreqHz(fHz: number): string {
  const absF = Math.abs(fHz);
  if (absF >= 1e6) return `${(fHz / 1e6).toFixed(3)} MHz`;
  if (absF >= 1e3) return `${(fHz / 1e3).toFixed(1)} kHz`;
  return `${fHz.toFixed(1)} Hz`;
}

function formatEnergy(eV2s: number): string {
  if (eV2s >= 1e-4) return `${(eV2s * 1e3).toFixed(4)} ms (V^2 s)`;
  if (eV2s >= 1e-7) return `${(eV2s * 1e6).toFixed(4)} us (V^2 s)`;
  return `${eV2s.toExponential(3)} V^2 s`;
}

export function FourierTransformPanel() {
  const [pulseType, setPulseType] = useState<PulsePair>('rect');
  const [tauUs, setTauUs] = useState<number>(1.0); // used for rect, tri, gaussian (default 1 us -> F2)
  const [sincWKhz, setSincWKhz] = useState<number>(1.0); // used for sinc(2Wt) (default 1 kHz -> F3)
  const [expAPerMs, setExpAPerMs] = useState<number>(2.0); // used for exp(-a t) u(t)
  const [demo, setDemo] = useState<TheoremDemo>('none');
  const [shiftNorm, setShiftNorm] = useState<number>(0.5); // shift in multiples of tau or 1/(2W)
  const [scaleFactor, setScaleFactor] = useState<number>(2.0); // x(a*t)
  const [modFcMult, setModFcMult] = useState<number>(3.0); // fc = mult / tau (or mult * W)
  const [dbScale, setDbScale] = useState<boolean>(false);

  const analysis = useMemo(() => {
    const tauSec = tauUs * 1e-6;
    const wHz = sincWKhz * 1e3;
    const aPerSec = expAPerMs * 1e3;

    // Choose sampling rate and sample count tailored to each pulse so both Rayleigh energy and bandwidths are accurate
    let fsHz = 200e6;
    let nSamples = 32768;
    let charTimeSec = tauSec;
    let charFreqHz = 1 / tauSec;
    let timeUnitLabel = 'us';
    let timeUnitScale = 1e6;
    let freqUnitLabel = 'MHz';
    let freqUnitScale = 1e-6;
    let theoryEnergy = tauSec;
    let pairFormula = 'rect(t/tau) <-> tau * sinc(f * tau)';

    if (pulseType === 'rect') {
      fsHz = 200 / tauSec; // 200 MS/s at tau=1 us -> matches F2 accuracy
      nSamples = 32768;
      charTimeSec = tauSec;
      charFreqHz = 1 / tauSec;
      timeUnitLabel = 'us';
      timeUnitScale = 1e6;
      freqUnitLabel = 'MHz';
      freqUnitScale = 1e-6;
      theoryEnergy = tauSec;
      pairFormula = 'rect(t/tau) <-> tau * sinc(f * tau), nulls at k/tau';
    } else if (pulseType === 'sinc') {
      fsHz = 64 * wHz;
      nSamples = 16384; // matches F3 exact setup
      charTimeSec = 1 / (2 * wHz);
      charFreqHz = wHz;
      timeUnitLabel = 'ms';
      timeUnitScale = 1e3;
      freqUnitLabel = 'kHz';
      freqUnitScale = 1e-3;
      theoryEnergy = 1 / (2 * wHz);
      pairFormula = 'sinc(2Wt) <-> (1/(2W)) * rect(f / (2W)), E = 1/(2W)';
    } else if (pulseType === 'triangle') {
      fsHz = 100 / tauSec;
      nSamples = 16384;
      charTimeSec = tauSec;
      charFreqHz = 1 / tauSec;
      timeUnitLabel = 'us';
      timeUnitScale = 1e6;
      freqUnitLabel = 'MHz';
      freqUnitScale = 1e-6;
      theoryEnergy = (2 / 3) * tauSec;
      pairFormula = 'tri(t/tau) <-> tau * sinc^2(f * tau), E = (2/3)*tau';
    } else if (pulseType === 'exponential') {
      fsHz = 100 * aPerSec;
      nSamples = 16384;
      charTimeSec = 1 / aPerSec;
      charFreqHz = aPerSec / (2 * Math.PI);
      timeUnitLabel = 'ms';
      timeUnitScale = 1e3;
      freqUnitLabel = 'kHz';
      freqUnitScale = 1e-3;
      theoryEnergy = 1 / (2 * aPerSec);
      pairFormula = 'exp(-at)u(t) <-> 1 / (a + j 2 pi f), E = 1/(2a)';
    } else {
      fsHz = 80 / tauSec;
      nSamples = 16384;
      charTimeSec = tauSec;
      charFreqHz = 1 / tauSec;
      timeUnitLabel = 'us';
      timeUnitScale = 1e6;
      freqUnitLabel = 'MHz';
      freqUnitScale = 1e-6;
      theoryEnergy = tauSec / Math.SQRT2;
      pairFormula = 'exp(-pi (t/tau)^2) <-> tau * exp(-pi (f*tau)^2), E = tau/sqrt(2)';
    }

    const centerSec = pulseType === 'exponential' ? 0 : (nSamples / 2) / fsHz;

    const makePulse = (
      shiftSec: number,
      timeScale: number,
    ): { samples: Float64Array; tSec: Float64Array } => {
      if (pulseType === 'rect') {
        return generateRectPulse(nSamples, fsHz, tauSec / timeScale, 1, centerSec + shiftSec);
      }
      if (pulseType === 'sinc') {
        return generateSincPulse(nSamples, fsHz, wHz * timeScale, 1, centerSec + shiftSec);
      }
      if (pulseType === 'triangle') {
        return generateTrianglePulse(nSamples, fsHz, tauSec / timeScale, 1, centerSec + shiftSec);
      }
      if (pulseType === 'exponential') {
        if (shiftSec === 0 && timeScale === 1) {
          return generateExponentialPulse(nSamples, fsHz, aPerSec, 1);
        }
        const base = generateExponentialPulse(nSamples, fsHz, aPerSec * timeScale, 1);
        const shifted = new Float64Array(nSamples);
        for (let i = 0; i < nSamples; i++) {
          const tRel = base.tSec[i] - shiftSec;
          shifted[i] = tRel >= 0 ? Math.exp(-aPerSec * timeScale * tRel) : 0;
        }
        return { samples: shifted, tSec: base.tSec };
      }
      return generateGaussianPulse(nSamples, fsHz, tauSec / timeScale, 1, centerSec + shiftSec);
    };

    const baseSig = makePulse(0, 1);
    const shiftSec = demo === 'time_shift' ? shiftNorm * charTimeSec : 0;
    const effScale = demo === 'time_scale' ? scaleFactor : 1;
    const fcModHz = modFcMult * charFreqHz;

    let demoSamples: Float64Array;
    let demoLabel = 'Base x(t)';
    let demoExpectedEnergy = theoryEnergy;

    if (demo === 'time_shift') {
      demoSamples = makePulse(shiftSec, 1).samples;
      demoLabel = `Shifted x(t - t0), t0 = ${(shiftSec * timeUnitScale).toFixed(2)} ${timeUnitLabel}`;
      demoExpectedEnergy = theoryEnergy;
    } else if (demo === 'time_scale') {
      demoSamples = makePulse(0, effScale).samples;
      demoLabel = `Scaled x(${effScale.toFixed(1)} t)`;
      demoExpectedEnergy = theoryEnergy / effScale;
    } else if (demo === 'modulation') {
      demoSamples = new Float64Array(nSamples);
      for (let i = 0; i < nSamples; i++) {
        const tCentered = baseSig.tSec[i] - centerSec;
        demoSamples[i] = baseSig.samples[i] * Math.cos(2 * Math.PI * fcModHz * tCentered);
      }
      demoLabel = `Modulated x(t) cos(2 pi fc t), fc = ${formatFreqHz(fcModHz)}`;
      demoExpectedEnergy = 0.5 * theoryEnergy;
    } else {
      demoSamples = baseSig.samples;
    }

    // Rayleigh energy check on active signal
    const rayleigh = rayleighEnergyCheck(demoSamples, fsHz);
    const energyTheoryErrPct = relativeErrorPct(rayleigh.energyTimeV2s, demoExpectedEnergy);

    // Compute two-sided density spectra for plotting
    const baseSpec = computeSpectrum(baseSig.samples, fsHz, {
      windowType: 'rect',
      oneSided: false,
      scaling: 'density',
    });
    const demoSpec =
      demo === 'none'
        ? baseSpec
        : computeSpectrum(demoSamples, fsHz, {
            windowType: 'rect',
            oneSided: false,
            scaling: 'density',
          });

    // Compute one-sided density spectrum of base signal for course baseband bandwidth definitions
    const oneSidedSpec = computeSpectrum(baseSig.samples, fsHz, {
      windowType: 'rect',
      oneSided: true,
      scaling: 'density',
    });
    const densitySq = new Float64Array(oneSidedSpec.magnitude.length);
    for (let i = 0; i < densitySq.length; i++) {
      densitySq[i] = oneSidedSpec.magnitude[i] * oneSidedSpec.magnitude[i];
    }
    const bwMeasured = measureBasebandBandwidths(oneSidedSpec.fHz, densitySq, {
      knownTotalOneSidedEnergy: theoryEnergy / 2,
    });
    const rectIntegralBw = pulseType === 'rect' ? rectPulseAnalyticalBandwidths(tauSec) : null;

    // Extract cropped time window around pulse for clean display
    const tViewHalfSec =
      pulseType === 'sinc' ? 8 * charTimeSec : pulseType === 'exponential' ? 6 * charTimeSec : 3.5 * charTimeSec;
    const tPlotX: number[] = [];
    const basePlotY: number[] = [];
    const demoPlotY: number[] = [];
    for (let i = 0; i < nSamples; i++) {
      const tRel = baseSig.tSec[i] - centerSec;
      const inWin =
        pulseType === 'exponential'
          ? tRel >= -0.2 * charTimeSec && tRel <= tViewHalfSec
          : Math.abs(tRel) <= tViewHalfSec;
      if (inWin) {
        tPlotX.push(tRel * timeUnitScale);
        basePlotY.push(baseSig.samples[i]);
        demoPlotY.push(demoSamples[i]);
      }
    }

    // Extract cropped frequency window for spectrum display + exact analytical curve for base pair
    const fViewMaxHz =
      demo === 'modulation'
        ? Math.min(fsHz / 2, fcModHz + 4 * charFreqHz)
        : Math.min(fsHz / 2, Math.max(5 * charFreqHz, demo === 'time_scale' ? 4 * effScale * charFreqHz : 5 * charFreqHz));

    const fPlotX: number[] = [];
    const baseMagPlot: number[] = [];
    const demoMagPlot: number[] = [];
    const theoryMagPlot: number[] = [];

    const evalAnalyticalMag = (fHz: number): number => {
      if (pulseType === 'rect') return Math.abs(tauSec * sinc(fHz * tauSec));
      if (pulseType === 'sinc') return Math.abs(fHz) <= wHz ? 1 / (2 * wHz) : 0;
      if (pulseType === 'triangle') {
        const s = sinc(fHz * tauSec);
        return tauSec * s * s;
      }
      if (pulseType === 'exponential') {
        return 1 / Math.hypot(aPerSec, 2 * Math.PI * fHz);
      }
      const u = fHz * tauSec;
      return tauSec * Math.exp(-Math.PI * u * u);
    };

    // Peak for normalized dB view
    let maxSpecMag = 1e-18;
    for (let i = 0; i < baseSpec.magnitude.length; i++) {
      if (baseSpec.magnitude[i] > maxSpecMag) maxSpecMag = baseSpec.magnitude[i];
    }

    // Also compute phase shift difference when time_shift demo is active (over main lobe)
    const phaseFHz: number[] = [];
    const phaseDiffRaw: number[] = [];
    const phaseTheoryRad: number[] = [];
    const phaseLimitHz = Math.min(fViewMaxHz, 1.5 * charFreqHz);

    for (let i = 0; i < baseSpec.fHz.length; i++) {
      const f = baseSpec.fHz[i];
      if (Math.abs(f) <= fViewMaxHz) {
        const thMag = evalAnalyticalMag(f);
        fPlotX.push(f * freqUnitScale);
        if (dbScale) {
          baseMagPlot.push(amplitudeRatioToDb(baseSpec.magnitude[i] / maxSpecMag, -70));
          demoMagPlot.push(amplitudeRatioToDb(demoSpec.magnitude[i] / maxSpecMag, -70));
          theoryMagPlot.push(amplitudeRatioToDb(thMag / maxSpecMag, -70));
        } else {
          // Scale density by 1/charTimeSec or display in V/Hz * 1e6 (uV/Hz) / V/kHz
          const yScale = 1 / charTimeSec;
          baseMagPlot.push(baseSpec.magnitude[i] * yScale);
          demoMagPlot.push(demoSpec.magnitude[i] * yScale);
          theoryMagPlot.push(thMag * yScale);
        }

        if (demo === 'time_shift' && Math.abs(f) <= phaseLimitHz && baseSpec.magnitude[i] > 0.02 * maxSpecMag) {
          // Compute angle(X_demo / X_base) directly via complex conjugate ratio to avoid phase jump noise
          const ar = demoSpec.re[i];
          const ai = demoSpec.im[i];
          const br = baseSpec.re[i];
          const bi = baseSpec.im[i];
          const numRe = ar * br + ai * bi;
          const numIm = ai * br - ar * bi;
          phaseFHz.push(f * freqUnitScale);
          phaseDiffRaw.push(Math.atan2(numIm, numRe));
          phaseTheoryRad.push(-2 * Math.PI * f * shiftSec);
        }
      }
    }

    let phaseDiffUnwrapped: Float64Array<ArrayBufferLike> = new Float64Array(0);
    if (phaseDiffRaw.length > 0) {
      phaseDiffUnwrapped = unwrapPhase(new Float64Array(phaseDiffRaw));
      // Align DC (f nearest 0) offset to 0 rad
      let zeroIdx = 0;
      let minAbsF = Infinity;
      for (let i = 0; i < phaseFHz.length; i++) {
        if (Math.abs(phaseFHz[i]) < minAbsF) {
          minAbsF = Math.abs(phaseFHz[i]);
          zeroIdx = i;
        }
      }
      const offset = phaseDiffUnwrapped[zeroIdx];
      for (let i = 0; i < phaseDiffUnwrapped.length; i++) {
        phaseDiffUnwrapped[i] -= offset;
      }
    }

    return {
      fsHz,
      nSamples,
      pairFormula,
      timeUnitLabel,
      freqUnitLabel,
      freqUnitScale,
      demoLabel,
      fcModHz,
      shiftSec,
      rayleigh,
      demoExpectedEnergy,
      energyTheoryErrPct,
      bwMeasured,
      rectIntegralBw,
      tPlotX: new Float64Array(tPlotX),
      basePlotY: new Float64Array(basePlotY),
      demoPlotY: new Float64Array(demoPlotY),
      fPlotX: new Float64Array(fPlotX),
      baseMagPlot: new Float64Array(baseMagPlot),
      demoMagPlot: new Float64Array(demoMagPlot),
      theoryMagPlot: new Float64Array(theoryMagPlot),
      phaseFHz: new Float64Array(phaseFHz),
      phaseDiffUnwrapped,
      phaseTheoryRad: new Float64Array(phaseTheoryRad),
    };
  }, [pulseType, tauUs, sincWKhz, expAPerMs, demo, shiftNorm, scaleFactor, modFcMult, dbScale]);

  const specMarkers: PlotMarker[] = [];
  if (demo === 'none') {
    specMarkers.push({
      axis: 'x',
      value: analysis.bwMeasured.bw3dBHz * analysis.freqUnitScale,
      label: `3 dB: ${formatFreqHz(analysis.bwMeasured.bw3dBHz)}`,
      color: '#D97706',
    });
    if (pulseType === 'rect' || pulseType === 'triangle') {
      specMarkers.push({
        axis: 'x',
        value: analysis.bwMeasured.nullToNullHz * analysis.freqUnitScale,
        label: `1st null: ${formatFreqHz(analysis.bwMeasured.nullToNullHz)}`,
        color: '#DC2626',
      });
    }
  } else if (demo === 'modulation') {
    specMarkers.push(
      {
        axis: 'x',
        value: -analysis.fcModHz * analysis.freqUnitScale,
        label: `-fc`,
        color: '#D97706',
      },
      {
        axis: 'x',
        value: analysis.fcModHz * analysis.freqUnitScale,
        label: `+fc`,
        color: '#D97706',
      },
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Controls */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="border-b border-slate-100 pb-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Fourier Transforms, Properties &amp; Bandwidth
          </h2>
          <p className="text-xs text-slate-500">{analysis.pairFormula}</p>
        </div>

        {/* Pulse pair selector */}
        <div>
          <label htmlFor="ft-pair-select" className="block text-xs font-medium text-slate-700 mb-1">
            Fourier transform pair
          </label>
          <select
            id="ft-pair-select"
            value={pulseType}
            onChange={(e) => setPulseType(e.target.value as PulsePair)}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
          >
            <option value="rect">Rectangular pulse rect(t/tau) [F2]</option>
            <option value="sinc">Sinc pulse sinc(2Wt) [F3]</option>
            <option value="triangle">Triangle pulse tri(t/tau)</option>
            <option value="exponential">Causal exponential exp(-at)u(t)</option>
            <option value="gaussian">Gaussian pulse exp(-pi (t/tau)^2)</option>
          </select>
        </div>

        {/* Pair parameter */}
        {(pulseType === 'rect' || pulseType === 'triangle' || pulseType === 'gaussian') && (
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="ft-tau" className="font-medium text-slate-700">
                Pulse width tau
              </label>
              <span className="font-mono tabular-nums text-slate-900">{tauUs.toFixed(2)} us</span>
            </div>
            <input
              id="ft-tau"
              type="range"
              min={0.5}
              max={10}
              step={0.5}
              value={tauUs}
              onChange={(e) => setTauUs(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>
        )}

        {pulseType === 'sinc' && (
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="ft-sinc-w" className="font-medium text-slate-700">
                Bandwidth parameter W
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {sincWKhz.toFixed(2)} kHz
              </span>
            </div>
            <input
              id="ft-sinc-w"
              type="range"
              min={0.5}
              max={5}
              step={0.25}
              value={sincWKhz}
              onChange={(e) => setSincWKhz(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>
        )}

        {pulseType === 'exponential' && (
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="ft-exp-a" className="font-medium text-slate-700">
                Decay rate a
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {expAPerMs.toFixed(1)} / ms
              </span>
            </div>
            <input
              id="ft-exp-a"
              type="range"
              min={0.5}
              max={10}
              step={0.5}
              value={expAPerMs}
              onChange={(e) => setExpAPerMs(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>
        )}

        {/* Property / Theorem Demo */}
        <div className="pt-2 border-t border-slate-100 space-y-3">
          <div>
            <label htmlFor="ft-demo-select" className="block text-xs font-medium text-slate-700 mb-1">
              FT property demonstration
            </label>
            <select
              id="ft-demo-select"
              value={demo}
              onChange={(e) => setDemo(e.target.value as TheoremDemo)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
            >
              <option value="none">None (Compare simulated FFT vs closed-form)</option>
              <option value="time_shift">Time shift: x(t - t0) -&gt; X(f) exp(-j 2 pi f t0)</option>
              <option value="time_scale">Time scaling: x(a t) -&gt; (1/abs(a)) X(f/a)</option>
              <option value="modulation">
                Modulation: x(t) cos(2 pi fc t) -&gt; 0.5[X(f-fc)+X(f+fc)]
              </option>
            </select>
          </div>

          {demo === 'time_shift' && (
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="ft-shift" className="font-medium text-slate-700">
                  Delay t0 (normalized)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {shiftNorm.toFixed(2)} x char. time
                </span>
              </div>
              <input
                id="ft-shift"
                type="range"
                min={-1.5}
                max={1.5}
                step={0.1}
                value={shiftNorm}
                onChange={(e) => setShiftNorm(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
          )}

          {demo === 'time_scale' && (
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="ft-scale" className="font-medium text-slate-700">
                  Time scale factor a
                </label>
                <span className="font-mono tabular-nums text-slate-900">a = {scaleFactor.toFixed(2)}</span>
              </div>
              <input
                id="ft-scale"
                type="range"
                min={0.5}
                max={3.0}
                step={0.25}
                value={scaleFactor}
                onChange={(e) => setScaleFactor(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
          )}

          {demo === 'modulation' && (
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="ft-mod-fc" className="font-medium text-slate-700">
                  Carrier shift fc
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {formatFreqHz(analysis.fcModHz)}
                </span>
              </div>
              <input
                id="ft-mod-fc"
                type="range"
                min={1.5}
                max={6}
                step={0.5}
                value={modFcMult}
                onChange={(e) => setModFcMult(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
          )}

          {/* Spectrum Scale */}
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Spectrum magnitude scale</span>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setDbScale(false)}
                className={`px-2 py-0.5 rounded font-medium ${
                  !dbScale ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Linear
              </button>
              <button
                type="button"
                onClick={() => setDbScale(true)}
                className={`px-2 py-0.5 rounded font-medium ${
                  dbScale ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Norm dB
              </button>
            </div>
          </div>
        </div>

        {/* Rayleigh Energy Check Card */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-xs">
          <div className="font-semibold text-slate-900">Rayleigh Energy Theorem (1 ohm)</div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Time integral E_t:</span>
            <span className="text-slate-900">{formatEnergy(analysis.rayleigh.energyTimeV2s)}</span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Freq integral E_f:</span>
            <span className="text-slate-900">{formatEnergy(analysis.rayleigh.energyFreqV2s)}</span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Analytical E_theory:</span>
            <span className="text-slate-700">{formatEnergy(analysis.demoExpectedEnergy)}</span>
          </div>
          <div className="flex justify-between font-mono tabular-nums text-[11px] text-slate-600 pt-0.5">
            <span className="font-sans">Time vs Freq / vs Theory:</span>
            <span>
              {analysis.rayleigh.relativeDiffPct.toFixed(4)}% / {analysis.energyTheoryErrPct.toFixed(2)}%
            </span>
          </div>
        </div>
      </aside>

      {/* Plots & Bandwidth Table */}
      <div className="lg:col-span-8 space-y-4">
        <PlotCanvas
          testId="plot-ft-time"
          title="Time-Domain Pulse x(t)"
          subtitle={`fs = ${formatFreqHz(analysis.fsHz)} · N = ${analysis.nSamples.toLocaleString()} samples`}
          xLabel={`Time (${analysis.timeUnitLabel})`}
          yLabel="Amplitude (V)"
          series={
            demo === 'none'
              ? [
                  {
                    label: 'x(t)',
                    x: analysis.tPlotX,
                    y: analysis.basePlotY,
                    color: '#1D4ED8',
                    lineWidth: 1.8,
                  },
                ]
              : [
                  {
                    label: 'Original x(t)',
                    x: analysis.tPlotX,
                    y: analysis.basePlotY,
                    color: '#94A3B8',
                    dashed: true,
                    lineWidth: 1.4,
                  },
                  {
                    label: analysis.demoLabel,
                    x: analysis.tPlotX,
                    y: analysis.demoPlotY,
                    color: '#1D4ED8',
                    lineWidth: 1.8,
                  },
                ]
          }
          heightPx={220}
        />

        <PlotCanvas
          testId="plot-ft-spectrum"
          title={
            demo === 'none'
              ? 'Fourier Transform Magnitude abs(X(f)) — Simulated FFT vs. Closed-Form'
              : `Fourier Transform Magnitude abs(X(f)) — ${analysis.demoLabel}`
          }
          subtitle={
            dbScale
              ? 'Normalized to 0 dB peak · Two-sided spectrum'
              : 'Normalized by characteristic time scale · Two-sided spectrum'
          }
          xLabel={`Frequency (${analysis.freqUnitLabel})`}
          yLabel={dbScale ? 'Magnitude (dB rel. peak)' : 'Normalized abs(X(f))'}
          series={
            demo === 'none'
              ? [
                  {
                    label: 'Simulated FFT',
                    x: analysis.fPlotX,
                    y: analysis.baseMagPlot,
                    color: '#0D9488',
                    lineWidth: 1.8,
                  },
                  {
                    label: 'Analytical closed-form',
                    x: analysis.fPlotX,
                    y: analysis.theoryMagPlot,
                    color: '#D97706',
                    dashed: true,
                    lineWidth: 1.4,
                  },
                ]
              : [
                  {
                    label: 'Original abs(X(f))',
                    x: analysis.fPlotX,
                    y: analysis.baseMagPlot,
                    color: '#94A3B8',
                    dashed: true,
                    lineWidth: 1.4,
                  },
                  {
                    label: 'Transformed abs(X_demo(f))',
                    x: analysis.fPlotX,
                    y: analysis.demoMagPlot,
                    color: '#0D9488',
                    lineWidth: 1.8,
                  },
                ]
          }
          markers={specMarkers}
          yRange={dbScale ? [-70, 5] : undefined}
          heightPx={235}
        />

        {demo === 'time_shift' && analysis.phaseFHz.length > 0 && (
          <PlotCanvas
            testId="plot-ft-phase"
            title="Time-Shift Phase Slope: angle(X_shifted(f) / X(f))"
            subtitle="Magnitude abs(X(f)) is unchanged; time shift adds linear phase -2 pi f t0"
            xLabel={`Frequency (${analysis.freqUnitLabel})`}
            yLabel="Phase difference (rad)"
            series={[
              {
                label: 'Measured phase diff',
                x: analysis.phaseFHz,
                y: analysis.phaseDiffUnwrapped,
                color: '#1D4ED8',
                lineWidth: 1.8,
              },
              {
                label: 'Theory -2 pi f t0',
                x: analysis.phaseFHz,
                y: analysis.phaseTheoryRad,
                color: '#D97706',
                dashed: true,
                lineWidth: 1.5,
              },
            ]}
            heightPx={200}
          />
        )}

        {/* All Course Bandwidth Definitions Table */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900">
              One-Sided Baseband Bandwidth — All Course Definitions (Base Pulse)
            </h3>
            {pulseType === 'rect' && (
              <span className="text-[11px] font-mono text-slate-500">
                F2 check (tau = {tauUs.toFixed(2)} us)
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-semibold">Bandwidth Definition</th>
                  <th className="py-2 px-3 font-semibold">Simulated FFT</th>
                  {analysis.rectIntegralBw && (
                    <th className="py-2 px-3 font-semibold">Continuous Integral</th>
                  )}
                  <th className="py-2 px-3 font-semibold">Criterion / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                <tr>
                  <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                    3 dB (Half-Power)
                  </td>
                  <td className="py-1.5 px-3 text-slate-900">
                    {formatFreqHz(analysis.bwMeasured.bw3dBHz)}
                  </td>
                  {analysis.rectIntegralBw && (
                    <td className="py-1.5 px-3 text-slate-700">
                      {formatFreqHz(analysis.rectIntegralBw.bw3dBHz)}
                    </td>
                  )}
                  <td className="py-1.5 px-3 font-sans text-slate-600">
                    abs(X(f))^2 = 0.5 * peak (0.443 / tau for rect)
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                    90% Energy Bandwidth
                  </td>
                  <td className="py-1.5 px-3 text-slate-900">
                    {formatFreqHz(analysis.bwMeasured.bw90Hz)}
                  </td>
                  {analysis.rectIntegralBw && (
                    <td className="py-1.5 px-3 text-slate-700">
                      {formatFreqHz(analysis.rectIntegralBw.bw90Hz)}
                    </td>
                  )}
                  <td className="py-1.5 px-3 font-sans text-slate-600">
                    90% of total spectral energy (0.849 / tau for rect)
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                    First Null (Null-to-Null)
                  </td>
                  <td className="py-1.5 px-3 text-slate-900">
                    {formatFreqHz(analysis.bwMeasured.nullToNullHz)}
                  </td>
                  {analysis.rectIntegralBw && (
                    <td className="py-1.5 px-3 text-slate-700">
                      {formatFreqHz(analysis.rectIntegralBw.nullToNullHz)}
                    </td>
                  )}
                  <td className="py-1.5 px-3 font-sans text-slate-600">
                    First zero after main lobe (1 / tau for rect)
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                    95% Energy Bandwidth
                  </td>
                  <td className="py-1.5 px-3 text-slate-900">
                    {formatFreqHz(analysis.bwMeasured.bw95Hz)}
                  </td>
                  {analysis.rectIntegralBw && (
                    <td className="py-1.5 px-3 text-slate-700">
                      {formatFreqHz(analysis.rectIntegralBw.bw95Hz)}
                    </td>
                  )}
                  <td className="py-1.5 px-3 font-sans text-slate-600">
                    95% of total spectral energy (2.07 / tau for rect)
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                    99% Energy Bandwidth
                  </td>
                  <td className="py-1.5 px-3 text-slate-900">
                    {formatFreqHz(analysis.bwMeasured.bw99Hz)}
                  </td>
                  {analysis.rectIntegralBw && (
                    <td className="py-1.5 px-3 text-slate-700">
                      {formatFreqHz(analysis.rectIntegralBw.bw99Hz)}
                    </td>
                  )}
                  <td className="py-1.5 px-3 font-sans text-slate-600">
                    99% of total spectral energy (10.3 / tau for rect)
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                    Absolute (-60 dB threshold)
                  </td>
                  <td className="py-1.5 px-3 text-slate-900">
                    {formatFreqHz(analysis.bwMeasured.absoluteHz)}
                  </td>
                  {analysis.rectIntegralBw && (
                    <td className="py-1.5 px-3 text-slate-700">
                      {formatFreqHz(analysis.rectIntegralBw.absoluteHz)}
                    </td>
                  )}
                  <td className="py-1.5 px-3 font-sans text-slate-600">
                    Highest f with abs(X(f)) &gt;= 1e-3 * peak
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
