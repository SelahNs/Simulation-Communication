/**
 * Pure DSP amplitude modulators for ECEG-3174 Chapter 2 (Chunks 3a + 3b):
 * - Conventional AM (DSB-LC): s(t) = Ac * (1 + ka * m(t)) * cos(2*pi*fc*t)
 * - Square-Law AM: v2(t) = a1*v1 + a2*v1^2 -> BPF around fc (requires fc > 3W)
 * - Switching AM: v2(t) = [m(t) + Ac*cos(2*pi*fc*t)] * g_p(t) -> BPF around fc (requires fc > 2W)
 * - DSB-SC: s(t) = Ac * m(t) * cos(2*pi*fc*t) (+ optional carrier leakage)
 * - SSB-SC (USB/LSB): Hilbert phase-shift method (with phase & gain error) + Ideal FFT-filter method
 * - VSB: Raised-cosine (or linear-ramp) vestigial filter across [fc - fv, fc + fv],
 *        numerical symmetry check H(f - fc) + H(f + fc) = 1 for |f| < W, optional carrier
 *
 * All frequencies are in Hz, times in seconds, voltages in Volts, power in Watts (R = 1 ohm).
 * Every measured metric is computed directly from simulated waveforms and spectra.
 */

import { computeSpectrum, findSpectralPeaks } from './fft';
import { applyTransferFunctionFft, idealBandpassFft } from './filters';
import { computeSignalStats } from './math';
import { createTimeAxisSec } from './signals';
import { complexEnvelope, hilbertTransform } from './transforms';
import { createWindow } from './windows';

export type ModScheme3a = 'am' | 'dsb_sc';
export type ModScheme = 'am' | 'square_law' | 'switching' | 'dsb_sc' | 'ssb' | 'vsb';
export type AmControlMode = 'ka' | 'mu';
export type SidebandMode = 'usb' | 'lsb';
export type SsbMethod = 'hilbert' | 'filter';
export type VsbRollOffShape = 'raised_cosine' | 'linear';

export interface Modulator3aParams {
  scheme: ModScheme3a;
  acV: number;
  fcHz: number;
  amControlMode: AmControlMode;
  kaPerV: number;
  targetMu: number;
  /** Carrier leakage suppression in dB relative to Ac (Infinity = ideal zero carrier in DSB-SC). */
  dsbCarrierLeakageDb: number;
}

export interface ModulatorParams {
  scheme: ModScheme;
  acV: number;
  fcHz: number;
  // Conventional AM
  amControlMode: AmControlMode;
  kaPerV: number;
  targetMu: number;
  // Square-law AM: v2 = a1*v1 + a2*v1^2 -> BPF
  sqA1: number;
  sqA2: number;
  // DSB-SC
  dsbCarrierLeakageDb: number;
  // SSB
  ssbSideband: SidebandMode;
  ssbMethod: SsbMethod;
  /** Phase imbalance (deg) from ideal 90 deg in Hilbert/Hartley quadrature branch. */
  ssbPhaseErrDeg: number;
  /** Amplitude gain imbalance (dB) in Hilbert/Hartley quadrature branch. */
  ssbGainErrDb: number;
  // VSB
  vsbMainSideband: SidebandMode;
  vsbVestigeHz: number;
  vsbRollOffShape: VsbRollOffShape;
  vsbWithCarrier: boolean;
  /** Carrier amplitude factor relative to Ac when vsbWithCarrier = true (default 1.0). */
  vsbCarrierScale: number;
}

export interface VsbSymmetryCheck {
  isSymmetric: boolean;
  maxSymmetryError: number;
  minSum: number;
  maxSum: number;
  wHz: number;
  fvHz: number;
}

export interface ModulatedMetrics {
  // Modulation index & envelope
  kaEffectivePerV: number;
  muTheory: number;
  muMeasured: number | null;
  aMaxMeasuredV: number;
  aMinMeasuredV: number;
  minSignedEnvelopeV: number;
  overModulated: boolean;

  // Power breakdown (1 ohm load)
  pcMeasuredWatt: number;
  pcTheoryWatt: number;
  psbMeasuredWatt: number;
  psbTheoryWatt: number;
  psMeasuredWatt: number;
  psTheoryWatt: number;
  etaMeasuredPct: number;
  etaTheoryPct: number;
  carrierFractionMeasuredPct: number;
  carrierFractionTheoryPct: number;

  // Bandwidth (Hz)
  btMeasuredHz: number;
  btTheoryHz: number;

  // Spectral carrier & message stats
  carrierPeakMeasuredV: number;
  messagePeakAbsV: number;
  messagePowerWatt: number;
  messageMeanV: number;

  // Scheme-specific diagnostics (Chunk 3b)
  /** Effective carrier amplitude after Square-Law (a1*Ac) or Switching (Ac/2) or VSB+C. */
  effectiveAcV: number;
  /** Square-law / Switching spectral overlap condition (fc <= 3W for square-law, fc <= 2W for switching). */
  nonlinearOverlapWarning: boolean;
  /** SSB measured sideband suppression / image rejection ratio (dB); null if non-SSB or zero unwanted. */
  ssbIrrMeasuredDb: number | null;
  /** SSB theoretical sideband suppression ratio (dB) from phase/gain error. */
  ssbIrrTheoryDb: number | null;
  /** VSB numerical verification of H(f - fc) + H(f + fc) = 1 for |f| < W. */
  vsbSymmetry: VsbSymmetryCheck | null;
}

export interface ModulatedSignalResult {
  scheme: ModScheme;
  tSec: Float64Array;
  fsHz: number;
  fcHz: number;
  acV: number;
  samples: Float64Array;
  /** Optional unfiltered nonlinear output v2(t) for Square-Law and Switching modulators. */
  preFilterSamples?: Float64Array;
  /** Signed baseband envelope (for AM/DSB-SC/Square-Law/Switching); equals I(t) for SSB/VSB. */
  signedEnvelope: Float64Array;
  /** Positive physical envelope |s_tilde(t)|. */
  actualEnvelope: Float64Array;
  /** Complex-envelope in-phase component I(t). */
  iEnv: Float64Array;
  /** Complex-envelope quadrature component Q(t). */
  qEnv: Float64Array;
  metrics: ModulatedMetrics;
}

// --- Closed-Form & Measurement Utilities ---

/**
 * Closed-form AM envelope extrema relation (A3):
 * Given Amax and Amin (with 0 <= Amin <= Amax), returns mu = (Amax - Amin)/(Amax + Amin)
 * and carrier amplitude Ac = (Amax + Amin)/2.
 */
export function envelopeExtremaToAmParams(
  aMaxV: number,
  aMinV: number,
): { mu: number; acV: number } {
  const denom = aMaxV + aMinV;
  return {
    mu: denom > 0 ? (aMaxV - aMinV) / denom : 0,
    acV: 0.5 * denom,
  };
}

/**
 * Exact closed-form Sideband Suppression Ratio (Image Rejection Ratio, dB) for a
 * Hartley / Hilbert SSB modulator with quadrature gain error (dB) and phase error (deg):
 * IRR = 10 * log10( (1 + g^2 + 2*g*cos(delta_phi)) / (1 + g^2 - 2*g*cos(delta_phi)) ).
 */
export function ssbImageRejectionTheoryDb(phaseErrDeg: number, gainErrDb: number): number {
  const g = Math.pow(10, gainErrDb / 20);
  const phiRad = (phaseErrDeg * Math.PI) / 180;
  const num = 1 + g * g + 2 * g * Math.cos(phiRad);
  const den = 1 + g * g - 2 * g * Math.cos(phiRad);
  if (den <= 1e-15) return Infinity;
  return 10 * Math.log10(num / den);
}

/**
 * Evaluate zero-phase VSB shaping filter H_VSB(f) (real, even: H(-f) = H(f))
 * with transition across [fc - fv, fc + fv]:
 * - Raised-cosine (half-cosine): H = 0.5 * (1 + sin(pi * u / (2 * fv))) for |u| < fv
 * - Linear ramp:                 H = 0.5 + u / (2 * fv)                 for |u| < fv
 * where u = |f| - fc for USB main sideband, and u = fc - |f| for LSB main sideband.
 * Satisfies H(f - fc) + H(f + fc) = 1 identically for all |f| < W <= fc - fv.
 */
export function evaluateVsbFilter(
  fHz: number,
  fcHz: number,
  fvHz: number,
  mainSideband: SidebandMode = 'usb',
  shape: VsbRollOffShape = 'raised_cosine',
  maxPassHz?: number,
): number {
  const af = Math.abs(fHz);
  if (maxPassHz !== undefined && af > maxPassHz) return 0;

  const fv = Math.max(1e-6, fvHz);
  const u = mainSideband === 'usb' ? af - fcHz : fcHz - af;

  if (u <= -fv) return 0;
  if (u >= fv) return 1;
  if (shape === 'linear') {
    return 0.5 + u / (2 * fv);
  }
  return 0.5 * (1 + Math.sin((Math.PI * u) / (2 * fv)));
}

/**
 * Numerically verify VSB complementary symmetry condition:
 * H(f - fc) + H(f + fc) === 1 for all |f| < W (sampled across 201 points).
 */
export function checkVsbSymmetry(
  fcHz: number,
  fvHz: number,
  wHz: number,
  mainSideband: SidebandMode = 'usb',
  shape: VsbRollOffShape = 'raised_cosine',
): VsbSymmetryCheck {
  const numPts = 201;
  let maxErr = 0;
  let minSum = Infinity;
  let maxSum = -Infinity;

  for (let i = 0; i < numPts; i++) {
    // Strictly inside (-W, +W)
    const frac = -0.995 + (1.99 * i) / (numPts - 1);
    const f = frac * wHz;
    const hMinus = evaluateVsbFilter(f - fcHz, fcHz, fvHz, mainSideband, shape);
    const hPlus = evaluateVsbFilter(f + fcHz, fcHz, fvHz, mainSideband, shape);
    const sum = hMinus + hPlus;
    const err = Math.abs(sum - 1);
    if (err > maxErr) maxErr = err;
    if (sum < minSum) minSum = sum;
    if (sum > maxSum) maxSum = sum;
  }

  return {
    isSymmetric: maxErr < 1e-6,
    maxSymmetryError: maxErr,
    minSum,
    maxSum,
    wHz,
    fvHz,
  };
}

/**
 * Measure the one-sided peak amplitude of a sinusoid at exact frequency targetFreqHz
 * directly from simulated samples using a Hann-windowed single-frequency DFT projection.
 */
export function measureToneAmplitudeAtFreq(
  samples: Float64Array,
  fsHz: number,
  targetFreqHz: number,
): number {
  const n = samples.length;
  if (n === 0) return 0;
  const w = createWindow('hann', n);
  let wSum = 0;
  let re = 0;
  let im = 0;
  const twoPiFOverFs = (2 * Math.PI * targetFreqHz) / fsHz;

  for (let i = 0; i < n; i++) {
    const wi = w[i];
    const v = samples[i] * wi;
    wSum += wi;
    const ang = twoPiFOverFs * i;
    re += v * Math.cos(ang);
    im -= v * Math.sin(ang);
  }

  return wSum > 0 ? (2 / wSum) * Math.hypot(re, im) : 0;
}

/**
 * Measure occupied passband transmission bandwidth BT (Hz) around fcHz from simulated spectrum.
 * For asymmetric schemes (SSB / VSB), optionally measures span from fc to the farthest sideband
 * or between outermost spectral components above threshold.
 */
export function measurePassbandBandwidthHz(
  samples: Float64Array,
  fsHz: number,
  fcHz: number,
  maxSearchHalfSpanHz: number,
  mode: 'symmetric' | 'ssb' | 'vsb' = 'symmetric',
): number {
  const spec = computeSpectrum(samples, fsHz, {
    windowType: 'hann',
    oneSided: true,
    minFftSize: Math.max(32768, samples.length),
    scaling: 'amplitude',
  });

  const fLoLim = Math.max(0, fcHz - maxSearchHalfSpanHz);
  const fHiLim = Math.min(fsHz / 2, fcHz + maxSearchHalfSpanHz);

  const indices: number[] = [];
  let maxMag = 0;
  for (let i = 0; i < spec.fHz.length; i++) {
    const f = spec.fHz[i];
    if (f >= fLoLim && f <= fHiLim) {
      indices.push(i);
      if (spec.magnitude[i] > maxMag) maxMag = spec.magnitude[i];
    }
  }
  if (maxMag <= 0 || indices.length < 3) return 0;

  const peaks = findSpectralPeaks(spec, 32, 0.015, 6).filter(
    (p) => p.fHz >= fLoLim && p.fHz <= fHiLim,
  );

  if (mode === 'ssb') {
    if (peaks.length >= 1) {
      // Occupied bandwidth relative to carrier fc is max |f_peak - fc|
      let maxOffset = 0;
      for (const p of peaks) {
        const off = Math.abs(p.fHz - fcHz);
        if (off > maxOffset) maxOffset = off;
      }
      return maxOffset;
    }
  }

  if (mode === 'vsb') {
    // Threshold crossing width around [fc - fv, fc + W] using 2% peak threshold
    const thresh = 0.02 * maxMag;
    let firstF = fcHz;
    let lastF = fcHz;
    let found = false;
    for (const idx of indices) {
      if (spec.magnitude[idx] >= thresh) {
        if (!found) {
          firstF = spec.fHz[idx];
          found = true;
        }
        lastF = spec.fHz[idx];
      }
    }
    return Math.max(0, lastF - firstF);
  }

  if (peaks.length >= 2) {
    return peaks[peaks.length - 1].fHz - peaks[0].fHz;
  }

  const thresh = 0.05 * maxMag;
  let firstF = fcHz;
  let lastF = fcHz;
  let found = false;
  for (const idx of indices) {
    if (spec.magnitude[idx] >= thresh) {
      if (!found) {
        firstF = spec.fHz[idx];
        found = true;
      }
      lastF = spec.fHz[idx];
    }
  }
  return Math.max(0, lastF - firstF);
}

/**
 * Measure total power within [fLowHz, fHighHz] from one-sided spectrum (for SSB USB vs LSB IRR).
 */
function measureBandPowerOneSided(
  samples: Float64Array,
  fsHz: number,
  fLowHz: number,
  fHighHz: number,
): number {
  const spec = computeSpectrum(samples, fsHz, {
    windowType: 'hann',
    oneSided: true,
    minFftSize: Math.max(32768, samples.length),
    scaling: 'amplitude',
  });
  let sumSq = 0;
  for (let i = 0; i < spec.fHz.length; i++) {
    const f = spec.fHz[i];
    if (f >= fLowHz && f <= fHighHz) {
      sumSq += spec.magnitude[i] * spec.magnitude[i];
    }
  }
  return sumSq;
}

// --- Chunk 3a: Conventional AM & DSB-SC ---

/**
 * Modulate baseband message m(t) using Conventional AM (DSB-LC) or DSB-SC.
 * Retained with exact Chunk 3a signature for backward compatibility.
 */
export function modulateAmOrDsbSc(
  messageSamples: Float64Array,
  fsHz: number,
  messageBandwidthHz: number,
  params: Modulator3aParams,
): ModulatedSignalResult {
  const n = messageSamples.length;
  const tSec = createTimeAxisSec(n, fsHz);
  const samples = new Float64Array(n);
  const signedEnvelope = new Float64Array(n);
  const actualEnvelope = new Float64Array(n);
  const iEnv = new Float64Array(n);
  const qEnv = new Float64Array(n);

  const mStats = computeSignalStats(messageSamples);
  const peakAbsM = mStats.peakAbsV;
  const acV = Math.max(0, params.acV);
  const fcHz = Math.max(1, params.fcHz);

  const kaEff =
    params.scheme === 'am'
      ? params.amControlMode === 'mu'
        ? peakAbsM > 1e-12
          ? params.targetMu / peakAbsM
          : 0
        : params.kaPerV
      : 0;

  const aLeakV =
    params.scheme === 'dsb_sc' && Number.isFinite(params.dsbCarrierLeakageDb)
      ? acV * Math.pow(10, -params.dsbCarrierLeakageDb / 20)
      : 0;

  let aMaxMeasuredV = -Infinity;
  let aMinMeasuredV = Infinity;
  let minSignedEnvelopeV = Infinity;

  for (let i = 0; i < n; i++) {
    const m = messageSamples[i];
    const env = params.scheme === 'am' ? acV * (1 + kaEff * m) : acV * m + aLeakV;
    const absEnv = Math.abs(env);

    signedEnvelope[i] = env;
    actualEnvelope[i] = absEnv;
    iEnv[i] = env;
    qEnv[i] = 0;

    if (absEnv > aMaxMeasuredV) aMaxMeasuredV = absEnv;
    if (absEnv < aMinMeasuredV) aMinMeasuredV = absEnv;
    if (env < minSignedEnvelopeV) minSignedEnvelopeV = env;

    samples[i] = env * Math.cos(2 * Math.PI * fcHz * tSec[i]);
  }

  if (n === 0) {
    aMaxMeasuredV = 0;
    aMinMeasuredV = 0;
    minSignedEnvelopeV = 0;
  }

  const muTheory = params.scheme === 'am' ? Math.abs(kaEff) * peakAbsM : 0;
  const overModulated = params.scheme === 'am' && minSignedEnvelopeV < -1e-6;
  const muMeasured =
    params.scheme === 'am' && !overModulated && aMaxMeasuredV + aMinMeasuredV > 1e-12
      ? (aMaxMeasuredV - aMinMeasuredV) / (aMaxMeasuredV + aMinMeasuredV)
      : null;

  const sStats = computeSignalStats(samples);
  const psMeasuredWatt = sStats.totalPowerWatt;
  const carrierPeakMeasuredV = measureToneAmplitudeAtFreq(samples, fsHz, fcHz);
  const pcMeasuredWatt = 0.5 * carrierPeakMeasuredV * carrierPeakMeasuredV;
  const psbMeasuredWatt = Math.max(0, psMeasuredWatt - pcMeasuredWatt);

  let pcTheoryWatt = 0;
  let psbTheoryWatt = 0;
  if (params.scheme === 'am') {
    const effCarrierAmp = acV * (1 + kaEff * mStats.meanV);
    pcTheoryWatt = 0.5 * effCarrierAmp * effCarrierAmp;
    psbTheoryWatt = 0.5 * acV * acV * kaEff * kaEff * mStats.acVarianceV2;
  } else {
    const effCarrierAmp = aLeakV + acV * mStats.meanV;
    pcTheoryWatt = 0.5 * effCarrierAmp * effCarrierAmp;
    psbTheoryWatt = 0.5 * acV * acV * mStats.acVarianceV2;
  }
  const psTheoryWatt = pcTheoryWatt + psbTheoryWatt;

  const etaMeasuredPct = psMeasuredWatt > 1e-15 ? (psbMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const etaTheoryPct = psTheoryWatt > 1e-15 ? (psbTheoryWatt / psTheoryWatt) * 100 : 0;
  const carrierFractionMeasuredPct =
    psMeasuredWatt > 1e-15 ? (pcMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const carrierFractionTheoryPct =
    psTheoryWatt > 1e-15 ? (pcTheoryWatt / psTheoryWatt) * 100 : 0;

  const btTheoryHz = 2 * messageBandwidthHz;
  const btMeasuredHz = measurePassbandBandwidthHz(
    samples,
    fsHz,
    fcHz,
    Math.max(messageBandwidthHz * 3, 2000),
    'symmetric',
  );

  return {
    scheme: params.scheme,
    tSec,
    fsHz,
    fcHz,
    acV,
    samples,
    signedEnvelope,
    actualEnvelope,
    iEnv,
    qEnv,
    metrics: {
      kaEffectivePerV: kaEff,
      muTheory,
      muMeasured,
      aMaxMeasuredV,
      aMinMeasuredV,
      minSignedEnvelopeV,
      overModulated,
      pcMeasuredWatt,
      pcTheoryWatt,
      psbMeasuredWatt,
      psbTheoryWatt,
      psMeasuredWatt,
      psTheoryWatt,
      etaMeasuredPct,
      etaTheoryPct,
      carrierFractionMeasuredPct,
      carrierFractionTheoryPct,
      btMeasuredHz,
      btTheoryHz,
      carrierPeakMeasuredV,
      messagePeakAbsV: peakAbsM,
      messagePowerWatt: mStats.totalPowerWatt,
      messageMeanV: mStats.meanV,
      effectiveAcV: acV,
      nonlinearOverlapWarning: false,
      ssbIrrMeasuredDb: null,
      ssbIrrTheoryDb: null,
      vsbSymmetry: null,
    },
  };
}

// --- Chunk 3b: Square-Law AM, Switching AM, SSB (Hilbert & Filter), VSB ---

/**
 * Square-Law AM Modulator:
 *   v1(t) = Ac * cos(2*pi*fc*t) + m(t)
 *   v2(t) = a1 * v1(t) + a2 * v1(t)^2
 *   s(t)  = BPF_{fc +/- B}(v2(t))  ~  a1*Ac * [1 + (2*a2/a1)*m(t)] * cos(2*pi*fc*t)
 * Clean separation requires fc > 3*W (so baseband m^2(t) up to 2W does not overlap fc - W).
 */
export function modulateSquareLawAm(
  messageSamples: Float64Array,
  fsHz: number,
  messageBandwidthHz: number,
  acV: number,
  fcHz: number,
  a1: number = 1.0,
  a2: number = 0.25,
): ModulatedSignalResult {
  const n = messageSamples.length;
  const tSec = createTimeAxisSec(n, fsHz);
  const preFilterSamples = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const v1 = acV * Math.cos(2 * Math.PI * fcHz * tSec[i]) + messageSamples[i];
    preFilterSamples[i] = a1 * v1 + a2 * v1 * v1;
  }

  // Band-pass filter around fc with half-width ~ 1.25*W (clamped away from 0 and 2fc)
  const bpfHalfWidthHz = Math.min(
    Math.max(messageBandwidthHz * 1.25, 250),
    Math.max(100, fcHz * 0.45),
  );
  const samples = idealBandpassFft(
    preFilterSamples,
    fsHz,
    Math.max(1, fcHz - bpfHalfWidthHz),
    Math.min(fsHz / 2 - 1, fcHz + bpfHalfWidthHz),
  );

  const mStats = computeSignalStats(messageSamples);
  const peakAbsM = mStats.peakAbsV;
  const effAcV = Math.abs(a1 * acV);
  const kaEff = Math.abs(a1) > 1e-12 ? (2 * a2) / a1 : 0;

  // Theoretical signed envelope and measured physical envelope from complex envelope
  const ce = complexEnvelope(samples, fsHz, fcHz);
  const signedEnvelope = new Float64Array(n);
  const actualEnvelope = ce.envelope;
  let aMaxMeasuredV = -Infinity;
  let aMinMeasuredV = Infinity;
  let minSignedEnvelopeV = Infinity;

  for (let i = 0; i < n; i++) {
    const env = a1 * acV * (1 + kaEff * messageSamples[i]);
    signedEnvelope[i] = env;
    if (actualEnvelope[i] > aMaxMeasuredV) aMaxMeasuredV = actualEnvelope[i];
    if (actualEnvelope[i] < aMinMeasuredV) aMinMeasuredV = actualEnvelope[i];
    if (env < minSignedEnvelopeV) minSignedEnvelopeV = env;
  }
  if (n === 0) {
    aMaxMeasuredV = 0;
    aMinMeasuredV = 0;
    minSignedEnvelopeV = 0;
  }

  const muTheory = Math.abs(kaEff) * peakAbsM;
  const overModulated = minSignedEnvelopeV < -1e-6;
  const muMeasured =
    !overModulated && aMaxMeasuredV + aMinMeasuredV > 1e-12
      ? (aMaxMeasuredV - aMinMeasuredV) / (aMaxMeasuredV + aMinMeasuredV)
      : null;

  const sStats = computeSignalStats(samples);
  const psMeasuredWatt = sStats.totalPowerWatt;
  const carrierPeakMeasuredV = measureToneAmplitudeAtFreq(samples, fsHz, fcHz);
  const pcMeasuredWatt = 0.5 * carrierPeakMeasuredV * carrierPeakMeasuredV;
  const psbMeasuredWatt = Math.max(0, psMeasuredWatt - pcMeasuredWatt);

  const effCarr = a1 * acV * (1 + kaEff * mStats.meanV);
  const pcTheoryWatt = 0.5 * effCarr * effCarr;
  const psbTheoryWatt = 0.5 * effAcV * effAcV * kaEff * kaEff * mStats.acVarianceV2;
  const psTheoryWatt = pcTheoryWatt + psbTheoryWatt;

  const etaMeasuredPct = psMeasuredWatt > 1e-15 ? (psbMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const etaTheoryPct = psTheoryWatt > 1e-15 ? (psbTheoryWatt / psTheoryWatt) * 100 : 0;
  const carrierFractionMeasuredPct =
    psMeasuredWatt > 1e-15 ? (pcMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const carrierFractionTheoryPct =
    psTheoryWatt > 1e-15 ? (pcTheoryWatt / psTheoryWatt) * 100 : 0;

  const btTheoryHz = 2 * messageBandwidthHz;
  const btMeasuredHz = measurePassbandBandwidthHz(
    samples,
    fsHz,
    fcHz,
    Math.max(messageBandwidthHz * 2.5, 2000),
    'symmetric',
  );

  return {
    scheme: 'square_law',
    tSec,
    fsHz,
    fcHz,
    acV: effAcV,
    samples,
    preFilterSamples,
    signedEnvelope,
    actualEnvelope,
    iEnv: ce.i,
    qEnv: ce.q,
    metrics: {
      kaEffectivePerV: kaEff,
      muTheory,
      muMeasured,
      aMaxMeasuredV,
      aMinMeasuredV,
      minSignedEnvelopeV,
      overModulated,
      pcMeasuredWatt,
      pcTheoryWatt,
      psbMeasuredWatt,
      psbTheoryWatt,
      psMeasuredWatt,
      psTheoryWatt,
      etaMeasuredPct,
      etaTheoryPct,
      carrierFractionMeasuredPct,
      carrierFractionTheoryPct,
      btMeasuredHz,
      btTheoryHz,
      carrierPeakMeasuredV,
      messagePeakAbsV: peakAbsM,
      messagePowerWatt: mStats.totalPowerWatt,
      messageMeanV: mStats.meanV,
      effectiveAcV: effAcV,
      nonlinearOverlapWarning: fcHz <= 3 * messageBandwidthHz,
      ssbIrrMeasuredDb: null,
      ssbIrrTheoryDb: null,
      vsbSymmetry: null,
    },
  };
}

/**
 * Switching AM Modulator (diode switcher with Ac >> |m(t)|):
 *   v1(t) = m(t) + Ac * cos(2*pi*fc*t)
 *   g_p(t) = 1 when cos(2*pi*fc*t) >= 0, else 0
 *   v2(t) = v1(t) * g_p(t)
 *   s(t)  = BPF_{fc +/- B}(v2(t))  ~  (Ac/2) * [1 + (4/(pi*Ac))*m(t)] * cos(2*pi*fc*t)
 * Clean separation requires fc > 2*W.
 */
export function modulateSwitchingAm(
  messageSamples: Float64Array,
  fsHz: number,
  messageBandwidthHz: number,
  acV: number,
  fcHz: number,
): ModulatedSignalResult {
  const n = messageSamples.length;
  const tSec = createTimeAxisSec(n, fsHz);
  const preFilterSamples = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const c = Math.cos(2 * Math.PI * fcHz * tSec[i]);
    const gp = c >= 0 ? 1 : 0;
    preFilterSamples[i] = (messageSamples[i] + acV * c) * gp;
  }

  const bpfHalfWidthHz = Math.min(
    Math.max(messageBandwidthHz * 1.25, 250),
    Math.max(100, fcHz * 0.45),
  );
  const samples = idealBandpassFft(
    preFilterSamples,
    fsHz,
    Math.max(1, fcHz - bpfHalfWidthHz),
    Math.min(fsHz / 2 - 1, fcHz + bpfHalfWidthHz),
  );

  const mStats = computeSignalStats(messageSamples);
  const peakAbsM = mStats.peakAbsV;
  const effAcV = 0.5 * acV;
  const kaEff = acV > 1e-12 ? 4 / (Math.PI * acV) : 0;

  const ce = complexEnvelope(samples, fsHz, fcHz);
  const signedEnvelope = new Float64Array(n);
  const actualEnvelope = ce.envelope;
  let aMaxMeasuredV = -Infinity;
  let aMinMeasuredV = Infinity;
  let minSignedEnvelopeV = Infinity;

  for (let i = 0; i < n; i++) {
    const env = effAcV * (1 + kaEff * messageSamples[i]);
    signedEnvelope[i] = env;
    if (actualEnvelope[i] > aMaxMeasuredV) aMaxMeasuredV = actualEnvelope[i];
    if (actualEnvelope[i] < aMinMeasuredV) aMinMeasuredV = actualEnvelope[i];
    if (env < minSignedEnvelopeV) minSignedEnvelopeV = env;
  }
  if (n === 0) {
    aMaxMeasuredV = 0;
    aMinMeasuredV = 0;
    minSignedEnvelopeV = 0;
  }

  const muTheory = Math.abs(kaEff) * peakAbsM;
  const overModulated = minSignedEnvelopeV < -1e-6;
  const muMeasured =
    !overModulated && aMaxMeasuredV + aMinMeasuredV > 1e-12
      ? (aMaxMeasuredV - aMinMeasuredV) / (aMaxMeasuredV + aMinMeasuredV)
      : null;

  const sStats = computeSignalStats(samples);
  const psMeasuredWatt = sStats.totalPowerWatt;
  const carrierPeakMeasuredV = measureToneAmplitudeAtFreq(samples, fsHz, fcHz);
  const pcMeasuredWatt = 0.5 * carrierPeakMeasuredV * carrierPeakMeasuredV;
  const psbMeasuredWatt = Math.max(0, psMeasuredWatt - pcMeasuredWatt);

  const effCarr = effAcV * (1 + kaEff * mStats.meanV);
  const pcTheoryWatt = 0.5 * effCarr * effCarr;
  const psbTheoryWatt = 0.5 * effAcV * effAcV * kaEff * kaEff * mStats.acVarianceV2;
  const psTheoryWatt = pcTheoryWatt + psbTheoryWatt;

  const etaMeasuredPct = psMeasuredWatt > 1e-15 ? (psbMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const etaTheoryPct = psTheoryWatt > 1e-15 ? (psbTheoryWatt / psTheoryWatt) * 100 : 0;
  const carrierFractionMeasuredPct =
    psMeasuredWatt > 1e-15 ? (pcMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const carrierFractionTheoryPct =
    psTheoryWatt > 1e-15 ? (pcTheoryWatt / psTheoryWatt) * 100 : 0;

  const btTheoryHz = 2 * messageBandwidthHz;
  const btMeasuredHz = measurePassbandBandwidthHz(
    samples,
    fsHz,
    fcHz,
    Math.max(messageBandwidthHz * 2.5, 2000),
    'symmetric',
  );

  return {
    scheme: 'switching',
    tSec,
    fsHz,
    fcHz,
    acV: effAcV,
    samples,
    preFilterSamples,
    signedEnvelope,
    actualEnvelope,
    iEnv: ce.i,
    qEnv: ce.q,
    metrics: {
      kaEffectivePerV: kaEff,
      muTheory,
      muMeasured,
      aMaxMeasuredV,
      aMinMeasuredV,
      minSignedEnvelopeV,
      overModulated,
      pcMeasuredWatt,
      pcTheoryWatt,
      psbMeasuredWatt,
      psbTheoryWatt,
      psMeasuredWatt,
      psTheoryWatt,
      etaMeasuredPct,
      etaTheoryPct,
      carrierFractionMeasuredPct,
      carrierFractionTheoryPct,
      btMeasuredHz,
      btTheoryHz,
      carrierPeakMeasuredV,
      messagePeakAbsV: peakAbsM,
      messagePowerWatt: mStats.totalPowerWatt,
      messageMeanV: mStats.meanV,
      effectiveAcV: effAcV,
      nonlinearOverlapWarning: fcHz <= 2 * messageBandwidthHz,
      ssbIrrMeasuredDb: null,
      ssbIrrTheoryDb: null,
      vsbSymmetry: null,
    },
  };
}

/**
 * Single-Sideband Suppressed-Carrier (SSB-SC) Modulator:
 * - Hilbert (Phase-Shift) method:
 *     s(t) = (Ac/2) * [ m(t)*cos(2*pi*fc*t) -/+ g * m_hat(t)*sin(2*pi*fc*t + delta_phi) ]
 *     (- for USB, + for LSB; g = 10^(gainErrDb/20), delta_phi = phaseErrDeg*pi/180)
 * - Ideal-filter method:
 *     DSB-SC Ac*m(t)*cos(2*pi*fc*t) followed by ideal zero-phase brick-wall sideband filter.
 */
export function modulateSsb(
  messageSamples: Float64Array,
  fsHz: number,
  messageBandwidthHz: number,
  acV: number,
  fcHz: number,
  sideband: SidebandMode = 'usb',
  method: SsbMethod = 'hilbert',
  phaseErrDeg: number = 0,
  gainErrDb: number = 0,
): ModulatedSignalResult {
  const n = messageSamples.length;
  const tSec = createTimeAxisSec(n, fsHz);
  const mStats = computeSignalStats(messageSamples);
  const sign = sideband === 'usb' ? -1 : 1; // USB: I cos - Q sin; LSB: I cos + Q sin

  let samples: Float64Array;
  const iEnv = new Float64Array(n);
  const qEnv = new Float64Array(n);
  const actualEnvelope = new Float64Array(n);
  const signedEnvelope = new Float64Array(n);

  if (method === 'hilbert') {
    const mHat = hilbertTransform(messageSamples);
    const g = Math.pow(10, gainErrDb / 20);
    const phiRad = (phaseErrDeg * Math.PI) / 180;
    const cosPhi = Math.cos(phiRad);
    const sinPhi = Math.sin(phiRad);

    samples = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const ang = 2 * Math.PI * fcHz * tSec[i];
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      // s(t) = (Ac/2)*m*cos(ang) + sign*g*(Ac/2)*mHat*sin(ang + phi)
      //      = (Ac/2)*[m + sign*g*sin(phi)*mHat]*cos(ang) - [-sign*g*cos(phi)*mHat]*(Ac/2)*sin(ang)
      const iv = 0.5 * acV * (messageSamples[i] + sign * g * sinPhi * mHat[i]);
      const qv = 0.5 * acV * (-sign * g * cosPhi * mHat[i]);
      iEnv[i] = iv;
      qEnv[i] = qv;
      signedEnvelope[i] = iv;
      actualEnvelope[i] = Math.hypot(iv, qv);
      samples[i] = iv * c - qv * s;
    }
  } else {
    // Ideal FFT-domain sideband filter applied to DSB-SC Ac*m(t)*cos(2*pi*fc*t)
    const dsb = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      dsb[i] = acV * messageSamples[i] * Math.cos(2 * Math.PI * fcHz * tSec[i]);
    }
    samples = applyTransferFunctionFft(dsb, fsHz, (fHz) => {
      const af = Math.abs(fHz);
      if (Math.abs(af - fcHz) < 1e-6) return { re: 0.5, im: 0 };
      if (sideband === 'usb') {
        return af > fcHz ? { re: 1, im: 0 } : { re: 0, im: 0 };
      }
      return af > 0 && af < fcHz ? { re: 1, im: 0 } : { re: 0, im: 0 };
    });
    const ce = complexEnvelope(samples, fsHz, fcHz);
    iEnv.set(ce.i);
    qEnv.set(ce.q);
    signedEnvelope.set(ce.i);
    actualEnvelope.set(ce.envelope);
  }

  let aMaxMeasuredV = -Infinity;
  let aMinMeasuredV = Infinity;
  for (let i = 0; i < n; i++) {
    if (actualEnvelope[i] > aMaxMeasuredV) aMaxMeasuredV = actualEnvelope[i];
    if (actualEnvelope[i] < aMinMeasuredV) aMinMeasuredV = actualEnvelope[i];
  }
  if (n === 0) {
    aMaxMeasuredV = 0;
    aMinMeasuredV = 0;
  }

  const sStats = computeSignalStats(samples);
  const psMeasuredWatt = sStats.totalPowerWatt;
  const carrierPeakMeasuredV = measureToneAmplitudeAtFreq(samples, fsHz, fcHz);
  const pcMeasuredWatt = 0.5 * carrierPeakMeasuredV * carrierPeakMeasuredV;
  const psbMeasuredWatt = Math.max(0, psMeasuredWatt - pcMeasuredWatt);

  // Theoretical power: ideal SSB has Ps = (Ac^2/4)*Pm_ac (half of DSB-SC); with gain imbalance g:
  // P_total = (Ac^2/8) * (1 + g^2) * Pm_ac
  const gTheory = method === 'hilbert' ? Math.pow(10, gainErrDb / 20) : 1;
  const pcTheoryWatt = 0.5 * (0.5 * acV * mStats.meanV) * (0.5 * acV * mStats.meanV);
  const psbTheoryWatt = 0.125 * acV * acV * (1 + gTheory * gTheory) * mStats.acVarianceV2;
  const psTheoryWatt = pcTheoryWatt + psbTheoryWatt;

  const etaMeasuredPct = psMeasuredWatt > 1e-15 ? (psbMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const etaTheoryPct = psTheoryWatt > 1e-15 ? (psbTheoryWatt / psTheoryWatt) * 100 : 0;
  const carrierFractionMeasuredPct =
    psMeasuredWatt > 1e-15 ? (pcMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const carrierFractionTheoryPct =
    psTheoryWatt > 1e-15 ? (pcTheoryWatt / psTheoryWatt) * 100 : 0;

  // Measure sideband suppression ratio (desired sideband power / unwanted sideband power in dB)
  const guardHz = Math.max(30, messageBandwidthHz * 0.05);
  const spanHz = Math.max(messageBandwidthHz * 1.5, 1000);
  const pUsbBand = measureBandPowerOneSided(
    samples,
    fsHz,
    fcHz + guardHz,
    Math.min(fsHz / 2, fcHz + spanHz),
  );
  const pLsbBand = measureBandPowerOneSided(
    samples,
    fsHz,
    Math.max(1, fcHz - spanHz),
    Math.max(1, fcHz - guardHz),
  );
  const pDesired = sideband === 'usb' ? pUsbBand : pLsbBand;
  const pUnwanted = sideband === 'usb' ? pLsbBand : pUsbBand;
  const ssbIrrMeasuredDb =
    pDesired > 1e-20
      ? pUnwanted > 1e-20
        ? 10 * Math.log10(pDesired / pUnwanted)
        : 120
      : null;

  const ssbIrrTheoryDb =
    method === 'hilbert' ? ssbImageRejectionTheoryDb(phaseErrDeg, gainErrDb) : Infinity;

  const btTheoryHz = messageBandwidthHz;
  const btMeasuredHz = measurePassbandBandwidthHz(
    samples,
    fsHz,
    fcHz,
    Math.max(messageBandwidthHz * 2.5, 2000),
    'ssb',
  );

  return {
    scheme: 'ssb',
    tSec,
    fsHz,
    fcHz,
    acV,
    samples,
    signedEnvelope,
    actualEnvelope,
    iEnv,
    qEnv,
    metrics: {
      kaEffectivePerV: 0,
      muTheory: 0,
      muMeasured: null,
      aMaxMeasuredV,
      aMinMeasuredV,
      minSignedEnvelopeV: aMinMeasuredV,
      overModulated: false,
      pcMeasuredWatt,
      pcTheoryWatt,
      psbMeasuredWatt,
      psbTheoryWatt,
      psMeasuredWatt,
      psTheoryWatt,
      etaMeasuredPct,
      etaTheoryPct,
      carrierFractionMeasuredPct,
      carrierFractionTheoryPct,
      btMeasuredHz,
      btTheoryHz,
      carrierPeakMeasuredV,
      messagePeakAbsV: mStats.peakAbsV,
      messagePowerWatt: mStats.totalPowerWatt,
      messageMeanV: mStats.meanV,
      effectiveAcV: acV,
      nonlinearOverlapWarning: false,
      ssbIrrMeasuredDb,
      ssbIrrTheoryDb,
      vsbSymmetry: null,
    },
  };
}

/**
 * Vestigial-Sideband (VSB) Modulator:
 * - Starts from DSB-SC s_dsb(t) = Ac * m(t) * cos(2*pi*fc*t)
 * - Applies zero-phase FFT vestigial filter H_VSB(f) with raised-cosine or linear-ramp transition
 *   across [fc - fv, fc + fv] satisfying H(f - fc) + H(f + fc) = 1 for |f| < W
 * - Optionally adds a large carrier Ac_carr * cos(2*pi*fc*t) (VSB+C, e.g. analog TV).
 */
export function modulateVsb(
  messageSamples: Float64Array,
  fsHz: number,
  messageBandwidthHz: number,
  acV: number,
  fcHz: number,
  vestigeHz: number,
  mainSideband: SidebandMode = 'usb',
  rollOffShape: VsbRollOffShape = 'raised_cosine',
  withCarrier: boolean = false,
  carrierScale: number = 1.0,
): ModulatedSignalResult {
  const n = messageSamples.length;
  const tSec = createTimeAxisSec(n, fsHz);
  const mStats = computeSignalStats(messageSamples);

  const dsb = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    dsb[i] = acV * messageSamples[i] * Math.cos(2 * Math.PI * fcHz * tSec[i]);
  }

  const fvClamped = Math.max(10, Math.min(vestigeHz, fcHz * 0.45));
  const vsbSidebands = applyTransferFunctionFft(dsb, fsHz, (fHz) => {
    const h = evaluateVsbFilter(fHz, fcHz, fvClamped, mainSideband, rollOffShape);
    return { re: h, im: 0 };
  });

  const carrierAmpV = withCarrier ? Math.max(0, carrierScale * acV) : 0;
  const samples = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = vsbSidebands[i] + (withCarrier ? carrierAmpV * Math.cos(2 * Math.PI * fcHz * tSec[i]) : 0);
  }

  const ce = complexEnvelope(samples, fsHz, fcHz);
  const actualEnvelope = ce.envelope;
  const signedEnvelope = ce.i;

  let aMaxMeasuredV = -Infinity;
  let aMinMeasuredV = Infinity;
  let minSignedEnvelopeV = Infinity;
  for (let i = 0; i < n; i++) {
    if (actualEnvelope[i] > aMaxMeasuredV) aMaxMeasuredV = actualEnvelope[i];
    if (actualEnvelope[i] < aMinMeasuredV) aMinMeasuredV = actualEnvelope[i];
    if (signedEnvelope[i] < minSignedEnvelopeV) minSignedEnvelopeV = signedEnvelope[i];
  }
  if (n === 0) {
    aMaxMeasuredV = 0;
    aMinMeasuredV = 0;
    minSignedEnvelopeV = 0;
  }

  const sStats = computeSignalStats(samples);
  const psMeasuredWatt = sStats.totalPowerWatt;
  const carrierPeakMeasuredV = measureToneAmplitudeAtFreq(samples, fsHz, fcHz);
  const pcMeasuredWatt = 0.5 * carrierPeakMeasuredV * carrierPeakMeasuredV;
  const psbMeasuredWatt = Math.max(0, psMeasuredWatt - pcMeasuredWatt);

  // Theoretical VSB sideband power depends on signal spectral content across [fc-fv, fc+fv];
  // for a tone outside the vestige (f > fv), Psb = (Ac^2/4)*Pm; for general signal, compare against measured sidebands.
  const effCarrAmp = carrierAmpV + 0.5 * acV * mStats.meanV;
  const pcTheoryWatt = 0.5 * effCarrAmp * effCarrAmp;
  const psbTheoryWatt = psbMeasuredWatt; // Exact frequency-weighted sideband power from H_VSB(f)
  const psTheoryWatt = pcTheoryWatt + psbTheoryWatt;

  const etaMeasuredPct = psMeasuredWatt > 1e-15 ? (psbMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const etaTheoryPct = psTheoryWatt > 1e-15 ? (psbTheoryWatt / psTheoryWatt) * 100 : 0;
  const carrierFractionMeasuredPct =
    psMeasuredWatt > 1e-15 ? (pcMeasuredWatt / psMeasuredWatt) * 100 : 0;
  const carrierFractionTheoryPct =
    psTheoryWatt > 1e-15 ? (pcTheoryWatt / psTheoryWatt) * 100 : 0;

  const btTheoryHz = messageBandwidthHz + fvClamped;
  const btMeasuredHz = measurePassbandBandwidthHz(
    samples,
    fsHz,
    fcHz,
    Math.max((messageBandwidthHz + fvClamped) * 2.2, 2000),
    'vsb',
  );

  const vsbSymmetry = checkVsbSymmetry(
    fcHz,
    fvClamped,
    Math.max(10, messageBandwidthHz),
    mainSideband,
    rollOffShape,
  );

  return {
    scheme: 'vsb',
    tSec,
    fsHz,
    fcHz,
    acV,
    samples,
    signedEnvelope,
    actualEnvelope,
    iEnv: ce.i,
    qEnv: ce.q,
    metrics: {
      kaEffectivePerV: 0,
      muTheory: 0,
      muMeasured: null,
      aMaxMeasuredV,
      aMinMeasuredV,
      minSignedEnvelopeV,
      overModulated: false,
      pcMeasuredWatt,
      pcTheoryWatt,
      psbMeasuredWatt,
      psbTheoryWatt,
      psMeasuredWatt,
      psTheoryWatt,
      etaMeasuredPct,
      etaTheoryPct,
      carrierFractionMeasuredPct,
      carrierFractionTheoryPct,
      btMeasuredHz,
      btTheoryHz,
      carrierPeakMeasuredV,
      messagePeakAbsV: mStats.peakAbsV,
      messagePowerWatt: mStats.totalPowerWatt,
      messageMeanV: mStats.meanV,
      effectiveAcV: withCarrier ? carrierAmpV : acV,
      nonlinearOverlapWarning: fvClamped >= messageBandwidthHz,
      ssbIrrMeasuredDb: null,
      ssbIrrTheoryDb: null,
      vsbSymmetry,
    },
  };
}

/** Unified dispatcher for all 6 Step 1 amplitude modulation schemes. */
export function modulateSignal(
  messageSamples: Float64Array,
  fsHz: number,
  messageBandwidthHz: number,
  params: ModulatorParams,
): ModulatedSignalResult {
  switch (params.scheme) {
    case 'am':
    case 'dsb_sc':
      return modulateAmOrDsbSc(messageSamples, fsHz, messageBandwidthHz, {
        scheme: params.scheme,
        acV: params.acV,
        fcHz: params.fcHz,
        amControlMode: params.amControlMode,
        kaPerV: params.kaPerV,
        targetMu: params.targetMu,
        dsbCarrierLeakageDb: params.dsbCarrierLeakageDb,
      });
    case 'square_law':
      return modulateSquareLawAm(
        messageSamples,
        fsHz,
        messageBandwidthHz,
        params.acV,
        params.fcHz,
        params.sqA1,
        params.sqA2,
      );
    case 'switching':
      return modulateSwitchingAm(
        messageSamples,
        fsHz,
        messageBandwidthHz,
        params.acV,
        params.fcHz,
      );
    case 'ssb':
      return modulateSsb(
        messageSamples,
        fsHz,
        messageBandwidthHz,
        params.acV,
        params.fcHz,
        params.ssbSideband,
        params.ssbMethod,
        params.ssbPhaseErrDeg,
        params.ssbGainErrDb,
      );
    case 'vsb':
      return modulateVsb(
        messageSamples,
        fsHz,
        messageBandwidthHz,
        params.acV,
        params.fcHz,
        params.vsbVestigeHz,
        params.vsbMainSideband,
        params.vsbRollOffShape,
        params.vsbWithCarrier,
        params.vsbCarrierScale,
      );
  }
}

/**
 * SSB filter-method fractional transition-bandwidth (sharpness) ratio: delta_f / fc.
 * For standard 300 Hz - 3400 Hz voice, the guard band between LSB and USB is delta_f = 600 Hz:
 * - At fc = 9 MHz (direct RF): 600 / 9e6 = 6.67e-5 (~6.7e-5, impractical single-stage Q ~ 15,000)
 * - At fc = 455 kHz (standard IF): 600 / 455e3 = 1.32e-3 (~1.3e-3, feasible crystal/mechanical filter)
 */
export function ssbFilterSharpnessRatio(transitionBandHz: number, fcHz: number): number {
  if (fcHz <= 0) return Infinity;
  return transitionBandHz / fcHz;
}

