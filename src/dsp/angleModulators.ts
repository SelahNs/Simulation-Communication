/**
 * Pure TypeScript Step 2 Angle Modulation DSP Engine (Chunk 1: S2-01, S2-02):
 * - FM: s(t) = Ac * cos(2*pi*fc*t + 2*pi*kf * integral_0^t m(tau) dtau)
 * - PM: s(t) = Ac * cos(2*pi*fc*t + kp * m(t))
 * - kf unit toggle: Hz/V vs rad/s per V (WARN-KF-UNITS: kf_Hz/V = kf_rad/s/V / (2*pi))
 * - Instantaneous frequency f_i(t) (Hz) and instantaneous phase deviation phi(t) (rad)
 * - FM/PM Duality verifier: Integrator + PM === FM, Differentiator + FM === PM (kp = 2*pi*kf)
 * - Property demos:
 *   1. Nonlinearity / superposition failure on two messages (with intermod lines fc +/- f1 +/- f2)
 *   2. Constant envelope & constant power sweep (Ps = Ac^2 / 2 invariant across beta)
 *   3. Zero-crossing timing analysis (AM uniform vs FM/PM irregular half-period spacing)
 *   4. Complex-envelope comparison table (AM vs Angle)
 *
 * Pure DSP: zero DOM / React / window dependencies.
 * All frequencies in Hz, times in seconds, voltages in Volts, power in Watts (1 ohm load).
 */

import { computeSignalStats } from './math';
import { measureToneAmplitudeAtFreq, modulateAmOrDsbSc } from './modulators';
import { createTimeAxisSec } from './signals';
import { complexEnvelope } from './transforms';

export type AngleModScheme = 'fm' | 'pm';
export type KfUnit = 'hz_per_v' | 'rad_s_per_v';

export interface AngleModulatorParams {
  scheme: AngleModScheme;
  acV: number;
  fcHz: number;
  /** Frequency sensitivity value in the currently selected kfUnit. */
  kfValue: number;
  kfUnit: KfUnit;
  /** Phase sensitivity kp in rad/V. */
  kpRadPerV: number;
}

export interface AngleModulatedMetrics {
  scheme: AngleModScheme;
  acV: number;
  fcHz: number;
  kfHzPerV: number;
  kfRadPerSecPerV: number;
  kpRadPerV: number;
  /** Peak frequency deviation Delta f (Hz), theoretical from message stats. */
  deltaFTheoryHz: number;
  /** Peak frequency deviation Delta f (Hz), measured from f_i(t) - fc. */
  deltaFMeasuredHz: number;
  /** Tone FM modulation index beta_f = Delta f / f_m (null for PM). */
  betaF: number | null;
  /** Tone/peak PM modulation index beta_p = kp * max|m(t)| (null for FM). */
  betaP: number | null;
  /** General deviation ratio D = Delta f / W. */
  deviationRatioD: number;
  /** Peak instantaneous phase deviation max|phi(t)| in radians. */
  peakPhaseDevRad: number;
  /** Peak instantaneous phase deviation in degrees. */
  peakPhaseDevDeg: number;
  /** Measured mean Hilbert envelope magnitude |s_tilde(t)| over interior samples (V). */
  envelopeMeanV: number;
  /** Measured envelope ripple std(|env|) / Ac * 100 (%). */
  envelopeRipplePct: number;
  /** Measured total transmitted power E[s^2] (W, 1 ohm load). */
  psMeasuredWatt: number;
  /** Theoretical constant transmitted power Ac^2 / 2 (W, 1 ohm load). */
  psTheoryWatt: number;
  /** Carson's rule bandwidth BT = 2 * (Delta f + W) (Hz). */
  carsonBwHz: number;
  messagePeakAbsV: number;
  messagePowerWatt: number;
  messageDerivativePeakVPerSec: number;
  /** True if fc <= BT_Carson / 2 (significant sidebands fold across 0 Hz). */
  sidebandFoldoverWarning: boolean;
}

export interface AngleModulatedSignalResult {
  scheme: AngleModScheme;
  fsHz: number;
  fcHz: number;
  samples: Float64Array;
  phaseDevRad: Float64Array;
  instFreqHz: Float64Array;
  instFreqDevHz: Float64Array;
  iEnv: Float64Array;
  qEnv: Float64Array;
  envelopePos: Float64Array;
  envelopeNeg: Float64Array;
  measuredEnvelopeMag: Float64Array;
  metrics: AngleModulatedMetrics;
}

/** Convert kf to Hz/V from either Hz/V or rad/s per V (WARN-KF-UNITS). */
export function kfToHzPerV(kfValue: number, unit: KfUnit): number {
  return unit === 'rad_s_per_v' ? kfValue / (2 * Math.PI) : kfValue;
}

/** Convert kf from Hz/V to the requested display unit. */
export function kfFromHzPerV(kfHzPerV: number, unit: KfUnit): number {
  return unit === 'rad_s_per_v' ? kfHzPerV * 2 * Math.PI : kfHzPerV;
}

/**
 * Cumulative trapezoidal integral of m(t) dt.
 * When m(t) is effectively zero-mean (|mean| < 1e-6 * peak), removes the constant
 * integration offset so phi(t) is symmetric around 0 rad (e.g. sine integral -> -cos).
 */
export function cumulativeTrapezoidalIntegral(
  m: Float64Array,
  fsHz: number,
  zeroCenterIfAc: boolean = true,
): Float64Array {
  const n = m.length;
  const out = new Float64Array(n);
  if (n === 0 || fsHz <= 0) return out;
  const dt = 1 / fsHz;
  let meanM = 0;
  let peakM = 0;
  for (let i = 0; i < n; i++) {
    meanM += m[i];
    const a = Math.abs(m[i]);
    if (a > peakM) peakM = a;
  }
  meanM /= n;

  for (let i = 1; i < n; i++) {
    out[i] = out[i - 1] + 0.5 * (m[i - 1] + m[i]) * dt;
  }

  if (zeroCenterIfAc && peakM > 1e-12 && Math.abs(meanM) < 1e-5 * peakM) {
    let meanOut = 0;
    for (let i = 0; i < n; i++) meanOut += out[i];
    meanOut /= n;
    for (let i = 0; i < n; i++) out[i] -= meanOut;
  }
  return out;
}

/**
 * Second-order central difference derivative dm/dt (V/s).
 * Uses one-sided 2nd-order differences at the boundaries.
 */
export function centralDerivative(x: Float64Array, fsHz: number): Float64Array {
  const n = x.length;
  const dx = new Float64Array(n);
  if (n < 2 || fsHz <= 0) return dx;
  if (n === 2) {
    const slope = (x[1] - x[0]) * fsHz;
    dx[0] = slope;
    dx[1] = slope;
    return dx;
  }
  const halfFs = 0.5 * fsHz;
  dx[0] = (-3 * x[0] + 4 * x[1] - x[2]) * halfFs;
  for (let i = 1; i < n - 1; i++) {
    dx[i] = (x[i + 1] - x[i - 1]) * halfFs;
  }
  dx[n - 1] = (3 * x[n - 1] - 4 * x[n - 2] + x[n - 3]) * halfFs;
  return dx;
}

/**
 * Modulate a baseband message m(t) using FM or PM.
 */
export function modulateAngle(
  m: Float64Array,
  fsHz: number,
  wHz: number,
  fFundamentalHz: number,
  params: AngleModulatorParams,
): AngleModulatedSignalResult {
  const n = m.length;
  const ac = Math.max(1e-6, params.acV);
  const fc = Math.max(1, params.fcHz);
  const kfHzPerV = kfToHzPerV(params.kfValue, params.kfUnit);
  const kfRadPerSecPerV = kfHzPerV * 2 * Math.PI;
  const kp = params.kpRadPerV;

  const msgStats = computeSignalStats(m);
  const dmDt = centralDerivative(m, fsHz);

  // Measure derivative peak over interior 96% to avoid boundary spikes
  const trimStart = Math.min(Math.floor(n * 0.02), Math.max(0, n - 1));
  const trimEnd = Math.max(trimStart + 1, n - trimStart);
  let dmDtPeak = 0;
  for (let i = trimStart; i < trimEnd; i++) {
    const a = Math.abs(dmDt[i]);
    if (a > dmDtPeak) dmDtPeak = a;
  }

  const phaseDevRad = new Float64Array(n);
  const instFreqDevHz = new Float64Array(n);
  const instFreqHz = new Float64Array(n);

  if (params.scheme === 'fm') {
    const intM = cumulativeTrapezoidalIntegral(m, fsHz, true);
    for (let i = 0; i < n; i++) {
      phaseDevRad[i] = 2 * Math.PI * kfHzPerV * intM[i];
      instFreqDevHz[i] = kfHzPerV * m[i];
      instFreqHz[i] = fc + instFreqDevHz[i];
    }
  } else {
    for (let i = 0; i < n; i++) {
      phaseDevRad[i] = kp * m[i];
      instFreqDevHz[i] = (kp / (2 * Math.PI)) * dmDt[i];
      instFreqHz[i] = fc + instFreqDevHz[i];
    }
  }

  const samples = new Float64Array(n);
  const iEnv = new Float64Array(n);
  const qEnv = new Float64Array(n);
  const envelopePos = new Float64Array(n);
  const envelopeNeg = new Float64Array(n);

  const twoPiFcOverFs = (2 * Math.PI * fc) / fsHz;
  for (let i = 0; i < n; i++) {
    const phi = phaseDevRad[i];
    const totalPhase = twoPiFcOverFs * i + phi;
    samples[i] = ac * Math.cos(totalPhase);
    iEnv[i] = ac * Math.cos(phi);
    qEnv[i] = ac * Math.sin(phi);
    envelopePos[i] = ac;
    envelopeNeg[i] = -ac;
  }

  // Measure Hilbert envelope over interior 90% to verify constant envelope directly from s(t)
  const ce = complexEnvelope(samples, fsHz, fc);
  const measuredEnvelopeMag = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    measuredEnvelopeMag[i] = Math.hypot(ce.i[i], ce.q[i]);
  }
  const envStart = Math.floor(n * 0.05);
  const envEnd = Math.max(envStart + 1, Math.floor(n * 0.95));
  let envSum = 0;
  for (let i = envStart; i < envEnd; i++) envSum += measuredEnvelopeMag[i];
  const envCount = envEnd - envStart;
  const envelopeMeanV = envSum / Math.max(1, envCount);
  let envVarSum = 0;
  for (let i = envStart; i < envEnd; i++) {
    const d = measuredEnvelopeMag[i] - envelopeMeanV;
    envVarSum += d * d;
  }
  const envelopeRipplePct = (Math.sqrt(envVarSum / Math.max(1, envCount)) / ac) * 100;

  let peakPhaseDevRad = 0;
  let deltaFMeasuredHz = 0;
  for (let i = trimStart; i < trimEnd; i++) {
    const ap = Math.abs(phaseDevRad[i]);
    if (ap > peakPhaseDevRad) peakPhaseDevRad = ap;
    const af = Math.abs(instFreqDevHz[i]);
    if (af > deltaFMeasuredHz) deltaFMeasuredHz = af;
  }

  const fmRef = Math.max(1e-6, fFundamentalHz > 0 ? fFundamentalHz : wHz);
  const wRef = Math.max(1e-6, wHz);

  const deltaFTheoryHz =
    params.scheme === 'fm'
      ? Math.abs(kfHzPerV) * msgStats.peakAbsV
      : (Math.abs(kp) * dmDtPeak) / (2 * Math.PI);

  const betaF = params.scheme === 'fm' ? deltaFTheoryHz / fmRef : null;
  const betaP = params.scheme === 'pm' ? Math.abs(kp) * msgStats.peakAbsV : null;
  const deviationRatioD = deltaFTheoryHz / wRef;
  const carsonBwHz = 2 * (deltaFTheoryHz + wRef);

  const sStats = computeSignalStats(samples);
  const psTheoryWatt = 0.5 * ac * ac;

  return {
    scheme: params.scheme,
    fsHz,
    fcHz: fc,
    samples,
    phaseDevRad,
    instFreqHz,
    instFreqDevHz,
    iEnv,
    qEnv,
    envelopePos,
    envelopeNeg,
    measuredEnvelopeMag,
    metrics: {
      scheme: params.scheme,
      acV: ac,
      fcHz: fc,
      kfHzPerV,
      kfRadPerSecPerV,
      kpRadPerV: kp,
      deltaFTheoryHz,
      deltaFMeasuredHz,
      betaF,
      betaP,
      deviationRatioD,
      peakPhaseDevRad,
      peakPhaseDevDeg: (peakPhaseDevRad * 180) / Math.PI,
      envelopeMeanV,
      envelopeRipplePct,
      psMeasuredWatt: sStats.totalPowerWatt,
      psTheoryWatt,
      carsonBwHz,
      messagePeakAbsV: msgStats.peakAbsV,
      messagePowerWatt: msgStats.totalPowerWatt,
      messageDerivativePeakVPerSec: dmDtPeak,
      sidebandFoldoverWarning: fc <= 0.5 * carsonBwHz,
    },
  };
}

// --- S2-01: FM/PM Duality Verification ---

export interface FmPmDualityResult {
  kpEquivalentRadPerV: number; // 2 * pi * kf_Hz/V
  kfEquivalentHzPerV: number; // kp / (2 * pi)
  /** Path A: Direct FM(kf) vs Integrator(m) -> PM(kp = 2*pi*kf) */
  fmDirectSamples: Float64Array;
  pmOfIntegratedSamples: Float64Array;
  fmEquivDiff: Float64Array;
  fmEquivRmsDiffPct: number;
  /** Path B: Direct PM(kp) vs Differentiator(m) -> FM(kf = kp / (2*pi)) */
  pmDirectSamples: Float64Array;
  fmOfDifferentiatedSamples: Float64Array;
  pmEquivDiff: Float64Array;
  pmEquivRmsDiffPct: number;
}

/**
 * Verifies exact FM/PM duality on the supplied message waveform:
 * - Path A: Integrator + PM(kp = 2*pi*kf) === FM(kf)
 * - Path B: Differentiator + FM(kf = kp / (2*pi)) === PM(kp)
 */
export function verifyFmPmDuality(
  m: Float64Array,
  fsHz: number,
  wHz: number,
  fFundamentalHz: number,
  acV: number,
  fcHz: number,
  kfHzPerV: number,
  kpRadPerV: number,
): FmPmDualityResult {
  const n = m.length;
  const kpEquiv = 2 * Math.PI * kfHzPerV;
  const kfEquiv = kpRadPerV / (2 * Math.PI);

  // Path A: Direct FM(kf) vs PM(kp = 2*pi*kf) applied to integral(m)
  const fmDirect = modulateAngle(m, fsHz, wHz, fFundamentalHz, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: kfHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV: kpEquiv,
  });
  const mInt = cumulativeTrapezoidalIntegral(m, fsHz, true);
  const pmOfInt = modulateAngle(mInt, fsHz, wHz, fFundamentalHz, {
    scheme: 'pm',
    acV,
    fcHz,
    kfValue: kfHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV: kpEquiv,
  });

  // Path B: Direct PM(kp) vs FM(kf = kp/(2*pi)) applied to dm/dt
  // Remove DC of m before direct PM if zero-centered integral is used so phase reference aligns
  let meanM = 0;
  for (let i = 0; i < n; i++) meanM += m[i];
  meanM /= Math.max(1, n);
  const mAc = new Float64Array(n);
  for (let i = 0; i < n; i++) mAc[i] = m[i] - meanM;

  const pmDirect = modulateAngle(mAc, fsHz, wHz, fFundamentalHz, {
    scheme: 'pm',
    acV,
    fcHz,
    kfValue: kfEquiv,
    kfUnit: 'hz_per_v',
    kpRadPerV,
  });
  const dmDt = centralDerivative(mAc, fsHz);
  const fmOfDiff = modulateAngle(dmDt, fsHz, wHz, fFundamentalHz, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: kfEquiv,
    kfUnit: 'hz_per_v',
    kpRadPerV,
  });

  const fmEquivDiff = new Float64Array(n);
  const pmEquivDiff = new Float64Array(n);
  const i0 = Math.floor(n * 0.05);
  const i1 = Math.max(i0 + 1, Math.floor(n * 0.95));

  let errASq = 0;
  let refASq = 0;
  let errBSq = 0;
  let refBSq = 0;
  for (let i = 0; i < n; i++) {
    const da = pmOfInt.samples[i] - fmDirect.samples[i];
    const db = fmOfDiff.samples[i] - pmDirect.samples[i];
    fmEquivDiff[i] = da;
    pmEquivDiff[i] = db;
    if (i >= i0 && i < i1) {
      errASq += da * da;
      refASq += fmDirect.samples[i] * fmDirect.samples[i];
      errBSq += db * db;
      refBSq += pmDirect.samples[i] * pmDirect.samples[i];
    }
  }

  return {
    kpEquivalentRadPerV: kpEquiv,
    kfEquivalentHzPerV: kfEquiv,
    fmDirectSamples: fmDirect.samples,
    pmOfIntegratedSamples: pmOfInt.samples,
    fmEquivDiff,
    fmEquivRmsDiffPct: refASq > 1e-18 ? Math.sqrt(errASq / refASq) * 100 : 0,
    pmDirectSamples: pmDirect.samples,
    fmOfDifferentiatedSamples: fmOfDiff.samples,
    pmEquivDiff,
    pmEquivRmsDiffPct: refBSq > 1e-18 ? Math.sqrt(errBSq / refBSq) * 100 : 0,
  };
}

// --- S2-02: Property Demos ---

export interface AngleNonlinearityResult {
  tSec: Float64Array;
  fsHz: number;
  fcHz: number;
  f1Hz: number;
  f2Hz: number;
  /** Actual angle modulation of (m1 + m2): constant envelope, contains fc +/- k*f1 +/- l*f2 intermod lines. */
  sActualSum: Float64Array;
  /** Scaled linear superposition 0.5 * [mod(m1) + mod(m2)]: fails superposition, envelope fluctuates, zero intermod lines. */
  sSuperpositionHalf: Float64Array;
  /** Unscaled sum mod(m1) + mod(m2). */
  sSuperpositionRaw: Float64Array;
  /** Waveform difference sActualSum - sSuperpositionHalf. */
  waveformDiff: Float64Array;
  /** Normalized RMS difference between mod(m1+m2) and 0.5*[mod(m1)+mod(m2)] (%). */
  superpositionRmsDiffPct: number;
  /** Intermodulation line amplitudes at fc + f1 + f2 and fc + f1 - f2 (1-sided peak V). */
  intermodSumFreqHz: number;
  intermodDiffFreqHz: number;
  actualIntermodSumAmpV: number;
  actualIntermodDiffAmpV: number;
  linearIntermodSumAmpV: number;
  linearIntermodDiffAmpV: number;
  /** Envelope ripple of actual mod(m1+m2) vs broken envelope ripple of 0.5*(mod(m1)+mod(m2)). */
  actualEnvelopeRipplePct: number;
  linearEnvelopeRipplePct: number;
}

/**
 * S2-02 Nonlinearity / Superposition Failure Demo:
 * Demonstrates that AngleMod(m1 + m2) != AngleMod(m1) + AngleMod(m2) in both time and spectrum
 * (intermodulation products at fc +/- f1 +/- f2 appear only in the true angle-modulated signal).
 */
export function evaluateAngleNonlinearity(
  fsHz: number,
  n: number,
  fcHz: number,
  acV: number,
  scheme: AngleModScheme,
  kfHzPerV: number,
  kpRadPerV: number,
  f1Hz: number = 1000,
  a1V: number = 0.8,
  f2Hz: number = 2500,
  a2V: number = 0.8,
): AngleNonlinearityResult {
  const tSec = createTimeAxisSec(n, fsHz);
  const m1 = new Float64Array(n);
  const m2 = new Float64Array(n);
  const mSum = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m1[i] = a1V * Math.cos(2 * Math.PI * f1Hz * tSec[i]);
    m2[i] = a2V * Math.cos(2 * Math.PI * f2Hz * tSec[i]);
    mSum[i] = m1[i] + m2[i];
  }

  const wMax = Math.max(f1Hz, f2Hz);
  const baseParams: AngleModulatorParams = {
    scheme,
    acV,
    fcHz,
    kfValue: kfHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV,
  };

  const res1 = modulateAngle(m1, fsHz, f1Hz, f1Hz, baseParams);
  const res2 = modulateAngle(m2, fsHz, f2Hz, f2Hz, baseParams);
  const resSum = modulateAngle(mSum, fsHz, wMax, Math.min(f1Hz, f2Hz), baseParams);

  const sSuperpositionHalf = new Float64Array(n);
  const sSuperpositionRaw = new Float64Array(n);
  const waveformDiff = new Float64Array(n);
  let errSq = 0;
  let refSq = 0;
  for (let i = 0; i < n; i++) {
    sSuperpositionRaw[i] = res1.samples[i] + res2.samples[i];
    sSuperpositionHalf[i] = 0.5 * sSuperpositionRaw[i];
    const d = resSum.samples[i] - sSuperpositionHalf[i];
    waveformDiff[i] = d;
    errSq += d * d;
    refSq += resSum.samples[i] * resSum.samples[i];
  }

  // Measure intermodulation lines fc + f1 + f2 and fc + |f2 - f1| (or fc + f1 - f2)
  const intermodSumFreqHz = fcHz + f1Hz + f2Hz;
  const intermodDiffFreqHz = fcHz + Math.abs(f2Hz - f1Hz);
  const actualIntermodSumAmpV = measureToneAmplitudeAtFreq(resSum.samples, fsHz, intermodSumFreqHz);
  const actualIntermodDiffAmpV = measureToneAmplitudeAtFreq(
    resSum.samples,
    fsHz,
    intermodDiffFreqHz,
  );
  const linearIntermodSumAmpV = measureToneAmplitudeAtFreq(
    sSuperpositionHalf,
    fsHz,
    intermodSumFreqHz,
  );
  const linearIntermodDiffAmpV = measureToneAmplitudeAtFreq(
    sSuperpositionHalf,
    fsHz,
    intermodDiffFreqHz,
  );

  // Measure envelope ripple of broken linear superposition
  const ceLin = complexEnvelope(sSuperpositionHalf, fsHz, fcHz);
  const i0 = Math.floor(n * 0.05);
  const i1 = Math.max(i0 + 1, Math.floor(n * 0.95));
  let envSum = 0;
  for (let i = i0; i < i1; i++) envSum += Math.hypot(ceLin.i[i], ceLin.q[i]);
  const envMean = envSum / Math.max(1, i1 - i0);
  let envVar = 0;
  for (let i = i0; i < i1; i++) {
    const d = Math.hypot(ceLin.i[i], ceLin.q[i]) - envMean;
    envVar += d * d;
  }
  const linearEnvelopeRipplePct = (Math.sqrt(envVar / Math.max(1, i1 - i0)) / acV) * 100;

  return {
    tSec,
    fsHz,
    fcHz,
    f1Hz,
    f2Hz,
    sActualSum: resSum.samples,
    sSuperpositionHalf,
    sSuperpositionRaw,
    waveformDiff,
    superpositionRmsDiffPct: refSq > 1e-18 ? Math.sqrt(errSq / refSq) * 100 : 0,
    intermodSumFreqHz,
    intermodDiffFreqHz,
    actualIntermodSumAmpV,
    actualIntermodDiffAmpV,
    linearIntermodSumAmpV,
    linearIntermodDiffAmpV,
    actualEnvelopeRipplePct: resSum.metrics.envelopeRipplePct,
    linearEnvelopeRipplePct,
  };
}

export interface ConstantPowerSweepRow {
  betaLabel: string;
  betaValue: number;
  psMeasuredWatt: number;
  psTheoryWatt: number;
  powerErrPct: number;
  envelopeMeanV: number;
  envelopeRipplePct: number;
  amEquivalentPowerWatt: number;
}

/**
 * S2-02 Constant Envelope & Constant Power Sweep:
 * Sweeps modulation index beta across [0.2, 0.5, 1.0, 2.405, 5.0] and proves Ps = Ac^2/2
 * and |env| = Ac remain constant (while AM power grows as (Ac^2/2)(1 + mu^2/2)).
 */
export function evaluateConstantPowerSweep(
  fsHz: number,
  n: number,
  fcHz: number,
  acV: number,
  fmHz: number,
  scheme: AngleModScheme,
): ConstantPowerSweepRow[] {
  const tSec = createTimeAxisSec(n, fsHz);
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = Math.cos(2 * Math.PI * fmHz * tSec[i]);
  }
  const betas = [0.2, 0.5, 1.0, 2.405, 5.0];
  const psTheory = 0.5 * acV * acV;

  return betas.map((beta) => {
    const res = modulateAngle(m, fsHz, fmHz, fmHz, {
      scheme,
      acV,
      fcHz,
      kfValue: beta * fmHz,
      kfUnit: 'hz_per_v',
      kpRadPerV: beta,
    });
    const amMu = Math.min(beta, 1.0);
    return {
      betaLabel: beta === 2.405 ? '2.405 (J0 null)' : beta.toFixed(1),
      betaValue: beta,
      psMeasuredWatt: res.metrics.psMeasuredWatt,
      psTheoryWatt: psTheory,
      powerErrPct: (Math.abs(res.metrics.psMeasuredWatt - psTheory) / psTheory) * 100,
      envelopeMeanV: res.metrics.envelopeMeanV,
      envelopeRipplePct: res.metrics.envelopeRipplePct,
      amEquivalentPowerWatt: psTheory * (1 + 0.5 * amMu * amMu),
    };
  });
}

export interface ZeroCrossingStats {
  crossingIndices: Float64Array;
  intervalsUs: Float64Array;
  instFreqFromCrossingsKHz: Float64Array;
  meanIntervalUs: number;
  idealHalfPeriodUs: number;
  minIntervalUs: number;
  maxIntervalUs: number;
  stdIntervalUs: number;
  peakToPeakSpreadPct: number;
}

export interface ZeroCrossingComparisonResult {
  amStats: ZeroCrossingStats;
  angleStats: ZeroCrossingStats;
  idealHalfPeriodUs: number;
}

function extractZeroCrossingStats(
  samples: Float64Array,
  fsHz: number,
  fcHz: number,
  maxIntervals: number,
): ZeroCrossingStats {
  const crossingsSec: number[] = [];
  for (let i = 1; i < samples.length && crossingsSec.length <= maxIntervals + 1; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];
    if ((prev <= 0 && curr > 0) || (prev >= 0 && curr < 0)) {
      const denom = Math.abs(prev) + Math.abs(curr);
      const frac = denom > 1e-18 ? Math.abs(prev) / denom : 0;
      crossingsSec.push((i - 1 + frac) / fsHz);
    }
  }

  const count = Math.max(0, crossingsSec.length - 1);
  const crossingIndices = new Float64Array(count);
  const intervalsUs = new Float64Array(count);
  const instFreqFromCrossingsKHz = new Float64Array(count);

  const idealHalfPeriodUs = 1e6 / (2 * Math.max(1, fcHz));
  if (count === 0) {
    return {
      crossingIndices,
      intervalsUs,
      instFreqFromCrossingsKHz,
      meanIntervalUs: idealHalfPeriodUs,
      idealHalfPeriodUs,
      minIntervalUs: idealHalfPeriodUs,
      maxIntervalUs: idealHalfPeriodUs,
      stdIntervalUs: 0,
      peakToPeakSpreadPct: 0,
    };
  }

  let sum = 0;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let k = 0; k < count; k++) {
    const dtUs = (crossingsSec[k + 1] - crossingsSec[k]) * 1e6;
    crossingIndices[k] = k + 1;
    intervalsUs[k] = dtUs;
    instFreqFromCrossingsKHz[k] = dtUs > 1e-9 ? 1000 / (2 * dtUs) : fcHz / 1000;
    sum += dtUs;
    if (dtUs < minV) minV = dtUs;
    if (dtUs > maxV) maxV = dtUs;
  }
  const meanV = sum / count;
  let varSum = 0;
  for (let k = 0; k < count; k++) {
    const d = intervalsUs[k] - meanV;
    varSum += d * d;
  }
  const stdV = Math.sqrt(varSum / count);
  const peakToPeakSpreadPct = meanV > 1e-9 ? ((maxV - minV) / meanV) * 100 : 0;

  return {
    crossingIndices,
    intervalsUs,
    instFreqFromCrossingsKHz,
    meanIntervalUs: meanV,
    idealHalfPeriodUs,
    minIntervalUs: minV,
    maxIntervalUs: maxV,
    stdIntervalUs: stdV,
    peakToPeakSpreadPct,
  };
}

/**
 * S2-02 Zero-Crossing Timing View:
 * Compares half-period zero-crossing intervals of Conventional AM (mu = 0.6, uniform spacing 1/(2*fc))
 * against the active FM/PM signal (irregular spacing tracking f_i(t)).
 */
export function compareZeroCrossingsAmVsAngle(
  m: Float64Array,
  angleSamples: Float64Array,
  fsHz: number,
  fcHz: number,
  acV: number,
  wHz: number,
  maxIntervals: number = 140,
): ZeroCrossingComparisonResult {
  const amRef = modulateAmOrDsbSc(m, fsHz, wHz, {
    scheme: 'am',
    acV,
    fcHz,
    amControlMode: 'mu',
    kaPerV: 0.6,
    targetMu: 0.6,
    dsbCarrierLeakageDb: Infinity,
  });

  const amStats = extractZeroCrossingStats(amRef.samples, fsHz, fcHz, maxIntervals);
  const angleStats = extractZeroCrossingStats(angleSamples, fsHz, fcHz, maxIntervals);
  return {
    amStats,
    angleStats,
    idealHalfPeriodUs: 1e6 / (2 * Math.max(1, fcHz)),
  };
}

export interface ComplexEnvelopeComparisonRow {
  property: string;
  amValue: string;
  angleValue: string;
}

/**
 * S2-02 Complex-Envelope Comparison Table: Conventional AM vs Angle (FM / PM).
 */
export function buildComplexEnvelopeComparison(
  angleResult: AngleModulatedSignalResult,
  amRefMu: number = 0.6,
): ComplexEnvelopeComparisonRow[] {
  const { acV, psMeasuredWatt, psTheoryWatt, envelopeMeanV, envelopeRipplePct, peakPhaseDevRad, carsonBwHz, scheme } =
    angleResult.metrics;
  const amMin = acV * (1 - amRefMu);
  const amMax = acV * (1 + amRefMu);
  const amPower = 0.5 * acV * acV * (1 + 0.5 * amRefMu * amRefMu);

  return [
    {
      property: 'Complex envelope s_tilde(t)',
      amValue: 'Ac [1 + ka m(t)] (purely real)',
      angleValue:
        scheme === 'fm'
          ? 'Ac exp(j 2 pi kf int m(tau) dtau)'
          : 'Ac exp(j kp m(t))',
    },
    {
      property: 'Envelope magnitude abs(s_tilde(t))',
      amValue: `Varies [${amMin.toFixed(2)}, ${amMax.toFixed(2)}] V (mu=${amRefMu.toFixed(2)})`,
      angleValue: `Constant ${envelopeMeanV.toFixed(3)} V (theory ${acV.toFixed(2)} V, ripple ${envelopeRipplePct.toFixed(2)}%)`,
    },
    {
      property: 'Instantaneous phase phi(t)',
      amValue: 'Constant 0 rad (for mu <= 1)',
      angleValue: `Varies +/- ${peakPhaseDevRad.toFixed(3)} rad (+/- ${((peakPhaseDevRad * 180) / Math.PI).toFixed(1)} deg)`,
    },
    {
      property: 'I-Q locus (co-rotating frame)',
      amValue: 'Horizontal segment along +I axis',
      angleValue: `Arc / circle of constant radius Ac = ${acV.toFixed(2)} V`,
    },
    {
      property: 'Total power Ps (1 ohm)',
      amValue: `Depends on m(t): ${amPower.toFixed(3)} W at mu=${amRefMu.toFixed(2)}`,
      angleValue: `Constant Ac^2/2 = ${psTheoryWatt.toFixed(3)} W (meas ${psMeasuredWatt.toFixed(3)} W)`,
    },
    {
      property: 'Linearity (Superposition)',
      amValue: 'Linear in sidebands (no intermod lines)',
      angleValue: 'Nonlinear (Bessel sidebands & intermod lines fc +/- k f1 +/- l f2)',
    },
    {
      property: 'Zero-crossing spacing',
      amValue: 'Uniform half-period 1/(2 fc)',
      angleValue: 'Irregular spacing inversely proportional to f_i(t)',
    },
    {
      property: 'Bandwidth BT',
      amValue: '2 W (independent of amplitude)',
      angleValue: `Carson 2(Df + W) = ${(carsonBwHz / 1000).toFixed(2)} kHz (grows with Df)`,
    },
  ];
}
