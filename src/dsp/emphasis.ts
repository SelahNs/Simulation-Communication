/**
 * Pure DSP Pre-Emphasis / De-Emphasis & N10 FM Design Calculator (Step 3 Chunk 2: S3-03, N10, Z2).
 *
 * Formulas (ECEG-3174 Chapter 4):
 * - Time constant tau = RC (75 us US -> f_3dB = 2.122 kHz; 50 us EU -> f_3dB = 3.183 kHz)
 * - f_3dB = 1 / (2 * pi * tau)
 * - Pre-emphasis:  H_pe(f) = 1 + j * (f / f_3dB)
 * - De-emphasis:   H_de(f) = 1 / (1 + j * (f / f_3dB))
 * - Cascade:       H_pe(f) * H_de(f) = 1 (flat message response!)
 * - Theoretical FM output noise reduction (SNR improvement factor G_de):
 *     With x = W / f_3dB:
 *     G_de = x^3 / (3 * (x - atan(x)))
 * - N10 FM Design Equation (Carson bandwidth B_T = 2*(D+1)*W):
 *     SNR_post = 6 * D^2 * (D + 1) * Pm * SNR_pre
 */

import { fftInPlace } from './fft';
import { dbToPowerRatio, powerRatioToDb } from './math';
import { measureAngleOutputNoisePsd } from './fmNoise';
import { welchPsd } from './spectral';

export type EmphasisPresetId = 'us_75us' | 'eu_50us' | 'custom';

export const EMPHASIS_PRESETS: Record<
  Exclude<EmphasisPresetId, 'custom'>,
  { label: string; tauUs: number; f3dBHz: number }
> = {
  us_75us: {
    label: '75 us (North America / Korea)',
    tauUs: 75,
    f3dBHz: 1 / (2 * Math.PI * 75e-6), // 2122.066 Hz
  },
  eu_50us: {
    label: '50 us (Europe / ITU)',
    tauUs: 50,
    f3dBHz: 1 / (2 * Math.PI * 50e-6), // 3183.099 Hz
  },
};

export function tauUsFromF3dBHz(f3dBHz: number): number {
  if (f3dBHz <= 0) return Infinity;
  return 1e6 / (2 * Math.PI * f3dBHz);
}

export function f3dBHzFromTauUs(tauUs: number): number {
  if (tauUs <= 0) return Infinity;
  return 1 / (2 * Math.PI * tauUs * 1e-6);
}

/**
 * Exact theoretical FM de-emphasis noise reduction factor G_de (linear and dB):
 *   x = W / f_3dB, G_de = x^3 / (3 * (x - atan(x))).
 */
export function theoreticalDeEmphasisGain(
  wHz: number,
  f3dBHz: number,
): { gainLinear: number; gainDb: number } {
  if (wHz <= 0 || f3dBHz <= 0 || !Number.isFinite(f3dBHz)) {
    return { gainLinear: 1, gainDb: 0 };
  }
  const x = wHz / f3dBHz;
  if (x < 1e-4) {
    return { gainLinear: 1, gainDb: 0 };
  }
  const denom = 3 * (x - Math.atan(x));
  const gainLinear = denom > 0 ? (x * x * x) / denom : 1;
  return { gainLinear, gainDb: powerRatioToDb(gainLinear, 0) };
}

/** Apply exact 1st-order frequency-domain pre-emphasis H_pe(f) = 1 + j*(f / f_3dB) or de-emphasis 1/H_pe(f). */
export function applyEmphasisFilterFft(
  samples: Float64Array,
  fsHz: number,
  f3dBHz: number,
  mode: 'pre' | 'de',
): Float64Array {
  const n = samples.length;
  const re = new Float64Array(samples);
  const im = new Float64Array(n);
  fftInPlace(re, im, false);

  const df = fsHz / n;
  const half = n / 2;
  const invF3 = f3dBHz > 0 ? 1 / f3dBHz : 0;

  for (let k = 0; k < n; k++) {
    const f = k <= half ? k * df : (k - n) * df;
    const u = f * invF3; // f / f_3dB
    const rk = re[k];
    const ik = im[k];
    if (mode === 'pre') {
      // (rk + j*ik) * (1 + j*u)
      re[k] = rk - ik * u;
      im[k] = ik + rk * u;
    } else {
      // (rk + j*ik) / (1 + j*u) = (rk + j*ik)*(1 - j*u)/(1 + u^2)
      const invDen = 1 / (1 + u * u);
      re[k] = (rk + ik * u) * invDen;
      im[k] = (ik - rk * u) * invDen;
    }
  }

  fftInPlace(re, im, true);
  return re;
}

export interface EmphasisSimulationParams {
  f3dBHz: number;
  wHz: number; // default 15_000 Hz (FM broadcast audio)
  bypass: boolean;
  acV?: number;
  n0OneSidedWPerHz?: number;
  seed?: number;
}

export interface EmphasisSimulationResult {
  f3dBHz: number;
  tauUs: number;
  wHz: number;
  bypass: boolean;
  fHz: Float64Array;
  /** Transfer curves in dB over [0, W]. */
  hPreDb: Float64Array;
  hDeDb: Float64Array;
  hCascadeDb: Float64Array;
  /** Max cascade ripple |H_pe * H_de - 1| in dB (should be ~0.000 dB). */
  maxCascadeRippleDb: number;
  /** Before/after two-sided FM output noise PSD (Hz^2/Hz) over [0, W]. */
  noisePsdBeforeMeasured: Float64Array;
  noisePsdAfterMeasured: Float64Array;
  noisePsdBeforeTheory: Float64Array;
  noisePsdAfterTheory: Float64Array;
  /** Output noise power before vs after de-emphasis (Hz^2). */
  noisePowerBeforeMeasured: number;
  noisePowerAfterMeasured: number;
  noisePowerBeforeTheory: number;
  noisePowerAfterTheory: number;
  /** Measured vs theoretical SNR improvement (dB). */
  snrImprovementMeasuredDb: number;
  snrImprovementTheoryDb: number;
  improvementDiffDb: number;
}

/**
 * Simulate FM discriminator output noise before and after de-emphasis filter H_de(f),
 * plus verify flat message cascade H_pe(f) * H_de(f) = 1.
 */
export function simulatePreDeEmphasis(params: EmphasisSimulationParams): EmphasisSimulationResult {
  const wHz = Math.max(1000, params.wHz);
  const f3dBHz = Math.max(200, params.f3dBHz);
  const tauUs = tauUsFromF3dBHz(f3dBHz);
  const acV = params.acV ?? 2.0;
  const n0 = params.n0OneSidedWPerHz ?? 1e-10;
  const fsHz = 131072; // Nyquist 65.5 kHz >> W = 15 kHz
  const numSamples = 65536;
  const seed = params.seed ?? 9123;

  // Generate true simulated FM parabolic output noise via measureAngleOutputNoisePsd
  const baseNoise = measureAngleOutputNoisePsd({
    acV,
    n0OneSidedWPerHz: n0,
    wHz,
    fsHz,
    numSamples,
    seed,
  });

  const beforeWave = baseNoise.fmNoiseWaveformHz;
  const afterWave = params.bypass
    ? beforeWave
    : applyEmphasisFilterFft(beforeWave, fsHz, f3dBHz, 'de');

  // Verify flat cascade H_pe(f) * H_de(f) on a multi-tone test message
  const testMsg = new Float64Array(numSamples);
  const tones = [500, 2000, 5000, 10000, 14000].filter((f) => f < wHz);
  for (let i = 0; i < numSamples; i++) {
    const t = i / fsHz;
    let s = 0;
    for (const f of tones) s += Math.cos(2 * Math.PI * f * t);
    testMsg[i] = s;
  }
  const cascadeMsg = params.bypass
    ? testMsg
    : applyEmphasisFilterFft(
        applyEmphasisFilterFft(testMsg, fsHz, f3dBHz, 'pre'),
        fsHz,
        f3dBHz,
        'de',
      );
  let maxErr = 0;
  let maxRef = 0;
  for (let i = 0; i < numSamples; i++) {
    maxErr = Math.max(maxErr, Math.abs(cascadeMsg[i] - testMsg[i]));
    maxRef = Math.max(maxRef, Math.abs(testMsg[i]));
  }
  const maxCascadeRippleDb =
    maxRef > 0 ? 20 * Math.log10(1 + maxErr / maxRef) : 0;

  // Measure interior noise powers before & after
  const i0 = Math.floor(numSamples * 0.05);
  const i1 = Math.floor(numSamples * 0.95);
  const cnt = Math.max(1, i1 - i0);
  let pBefore = 0;
  let pAfter = 0;
  for (let i = i0; i < i1; i++) {
    pBefore += beforeWave[i] * beforeWave[i];
    pAfter += afterWave[i] * afterWave[i];
  }
  const noisePowerBeforeMeasured = pBefore / cnt;
  const noisePowerAfterMeasured = pAfter / cnt;

  const theoryGain = params.bypass
    ? { gainLinear: 1, gainDb: 0 }
    : theoreticalDeEmphasisGain(wHz, f3dBHz);
  const noisePowerBeforeTheory = baseNoise.fmPowerTheory;
  const noisePowerAfterTheory = noisePowerBeforeTheory / theoryGain.gainLinear;

  const snrImprovementMeasuredDb =
    noisePowerAfterMeasured > 0
      ? powerRatioToDb(noisePowerBeforeMeasured / noisePowerAfterMeasured, 0)
      : 0;
  const snrImprovementTheoryDb = theoryGain.gainDb;

  // Compute Welch two-sided PSD after de-emphasis on identical frequency axis
  const afterWelch = welchPsd(afterWave, fsHz, {
    oneSided: false,
    segmentLength: 1024,
    overlapFraction: 0.5,
    windowType: 'hann',
  });

  const fList: number[] = [];
  const afterMeasList: number[] = [];
  const afterThList: number[] = [];
  const hPreDbList: number[] = [];
  const hDeDbList: number[] = [];
  const hCascadeDbList: number[] = [];

  for (let k = 0; k < afterWelch.fHz.length; k++) {
    const f = afterWelch.fHz[k];
    if (f >= 0 && f <= wHz + 1e-6) {
      fList.push(f);
      afterMeasList.push(afterWelch.psdLinear[k]);
      const u = f / f3dBHz;
      const hDeMagSq = params.bypass ? 1 : 1 / (1 + u * u);
      const hPreMagSq = params.bypass ? 1 : 1 + u * u;
      afterThList.push(((n0 * f * f) / (acV * acV)) * hDeMagSq);
      hPreDbList.push(10 * Math.log10(hPreMagSq));
      hDeDbList.push(10 * Math.log10(hDeMagSq));
      hCascadeDbList.push(10 * Math.log10(hPreMagSq * hDeMagSq));
    }
  }

  return {
    f3dBHz,
    tauUs,
    wHz,
    bypass: params.bypass,
    fHz: new Float64Array(fList),
    hPreDb: new Float64Array(hPreDbList),
    hDeDb: new Float64Array(hDeDbList),
    hCascadeDb: new Float64Array(hCascadeDbList),
    maxCascadeRippleDb,
    noisePsdBeforeMeasured: baseNoise.fmPsdMeasured,
    noisePsdAfterMeasured: new Float64Array(afterMeasList),
    noisePsdBeforeTheory: baseNoise.fmPsdTheory,
    noisePsdAfterTheory: new Float64Array(afterThList),
    noisePowerBeforeMeasured,
    noisePowerAfterMeasured,
    noisePowerBeforeTheory,
    noisePowerAfterTheory,
    snrImprovementMeasuredDb,
    snrImprovementTheoryDb,
    improvementDiffDb: snrImprovementMeasuredDb - snrImprovementTheoryDb,
  };
}

// ---------------------------------------------------------------------------
// N10 FM Design Calculator: SNR_post = 6 * D^2 * (D + 1) * Pm * SNR_pre
// ---------------------------------------------------------------------------

export interface N10DesignInput {
  pmWatt: number; // default 1 W
  wHz: number; // default 50_000 Hz
  snrPreDb: number; // default 14 dB
  reqSnrPostDb: number; // default 30 dB
  processingGainDb: number; // default 7 dB (e.g. pre-/de-emphasis)
}

export interface N10DesignCase {
  effectiveReqSnrPostDb: number;
  effectiveReqSnrPostLinear: number;
  dSolution: number;
  dfHz: number;
  carsonBtHz: number;
  snrRefDb: number;
  carsonSmallDWarning: boolean;
}

export interface N10DesignResult {
  input: N10DesignInput;
  snrPreLinear: number;
  withoutGain: N10DesignCase;
  withGain: N10DesignCase;
  bandwidthSavedHz: number;
  bandwidthSavedPct: number;
}

export const N10_DEFAULT_INPUT: N10DesignInput = {
  pmWatt: 1.0,
  wHz: 50000,
  snrPreDb: 14.0,
  reqSnrPostDb: 30.0,
  processingGainDb: 7.0,
};

/** Solve D^2 * (D + 1) = rhs for D > 0 using exact bisection (monotone increasing for D >= 0). */
export function solveFmDeviationRatioCubic(rhs: number): number {
  if (rhs <= 0 || !Number.isFinite(rhs)) return 0;
  let lo = 0;
  let hi = Math.max(1, Math.cbrt(rhs) + 1);
  while (hi * hi * (hi + 1) < rhs) hi *= 2;
  for (let iter = 0; iter < 80; iter++) {
    const mid = 0.5 * (lo + hi);
    if (mid * mid * (mid + 1) < rhs) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Evaluate the N10 FM system design problem with and without processing/emphasis gain:
 *   SNR_post = 6 * D^2 * (D + 1) * Pm * SNR_pre,  B_T = 2 * (D + 1) * W.
 */
export function computeN10Design(input: N10DesignInput = N10_DEFAULT_INPUT): N10DesignResult {
  const snrPreLinear = dbToPowerRatio(input.snrPreDb);

  const solveCase = (effReqDb: number): N10DesignCase => {
    const effReqLin = dbToPowerRatio(effReqDb);
    const rhs = effReqLin / (6 * Math.max(1e-12, input.pmWatt) * Math.max(1e-12, snrPreLinear));
    const dSolution = solveFmDeviationRatioCubic(rhs);
    const dfHz = dSolution * input.wHz;
    const carsonBtHz = 2 * (dSolution + 1) * input.wHz;
    const snrRefDb = input.snrPreDb + 10 * Math.log10(2 * (dSolution + 1));
    return {
      effectiveReqSnrPostDb: effReqDb,
      effectiveReqSnrPostLinear: effReqLin,
      dSolution,
      dfHz,
      carsonBtHz,
      snrRefDb,
      carsonSmallDWarning: dSolution < 1.0,
    };
  };

  const withoutGain = solveCase(input.reqSnrPostDb);
  const withGain = solveCase(input.reqSnrPostDb - input.processingGainDb);
  const bandwidthSavedHz = withoutGain.carsonBtHz - withGain.carsonBtHz;
  const bandwidthSavedPct =
    withoutGain.carsonBtHz > 0 ? (bandwidthSavedHz / withoutGain.carsonBtHz) * 100 : 0;

  return {
    input,
    snrPreLinear,
    withoutGain,
    withGain,
    bandwidthSavedHz,
    bandwidthSavedPct,
  };
}
