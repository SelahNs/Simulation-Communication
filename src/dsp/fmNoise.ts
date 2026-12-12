/**
 * Pure DSP FM Noise Behaviour Engine for ECEG-3174 (Step 3 Chunk 2: S3-02, N11, N12, Z1).
 *
 * Implements:
 * 1. Zero-crossing jitter simulation at 30 / 20 / 10 / 0 dB carrier SNR.
 * 2. Output noise PSD measurement from calibrated complex-baseband AWGN (N12):
 *    - PM flat two-sided PSD: S_no,PM(f) = N0 / Ac^2, total power = 2 * W * N0 / Ac^2
 *    - FM parabolic two-sided PSD: S_no,FM(f) = N0 * f^2 / Ac^2, total power = 2 * W^3 * N0 / (3 * Ac^2)
 * 3. FM threshold sweep for multiple deviation ratios D (e.g. D = 1, 2, 5) showing knee near 10 dB.
 * 4. Click-noise waveform & phase-encirclement click counter (below vs above threshold) + limiter warning.
 * 5. Deviation-doubling (+6.02 dB SNR gain) vs Carson B_T growth demonstration.
 * 6. N11 FM vs DSB-SC threshold-failure design scenario evaluator.
 */

import { generateAwgnSamples, measureOutputSnr } from './channel';
import { fftInPlace } from './fft';
import { dbToPowerRatio, powerRatioToDb } from './math';
import { welchPsd } from './spectral';

// ---------------------------------------------------------------------------
// 1. Zero-Crossing Jitter at 30 / 20 / 10 / 0 dB Carrier SNR
// ---------------------------------------------------------------------------

export interface ZeroCrossingCase {
  snrCarrierDb: number;
  tMs: Float64Array;
  cleanWaveform: Float64Array;
  noisyWaveform: Float64Array;
  crossingIndex: Float64Array;
  jitterUs: Float64Array;
  rmsTimeJitterUs: number;
  rmsPhaseJitterRad: number;
  theoryPhaseJitterRad: number;
  crossingCount: number;
}

export interface ZeroCrossingJitterAnalysis {
  fcHz: number;
  fsHz: number;
  cases: ZeroCrossingCase[];
}

/**
 * Simulate an unmodulated carrier Ac*cos(2*pi*fc*t) + narrowband AWGN at 30, 20, 10, 0 dB
 * carrier SNR and measure rising zero-crossing timing and phase jitter.
 * High-SNR theory: sigma_phi = 1 / sqrt(2 * SNR_c) rad, sigma_t = sigma_phi / (2*pi*fc).
 */
export function simulateZeroCrossingJitter(
  snrLevelsDb: number[] = [30, 20, 10, 0],
  seed: number = 4201,
): ZeroCrossingJitterAnalysis {
  const fsHz = 262144; // 64 samples per carrier cycle at 4096 Hz -> crisp zero crossings
  const fcHz = 4096;
  const n = 8192; // 31.25 ms -> 128 carrier cycles
  const acV = 1.0;
  const pCarrier = 0.5 * acV * acV; // 0.5 W
  const btHz = 2048; // +/- 1024 Hz BPF around fc

  const cleanFull = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    cleanFull[i] = acV * Math.cos((2 * Math.PI * fcHz * i) / fsHz);
  }

  const displayN = 320; // 5 carrier cycles (1.22 ms) for crisp time waveform plot
  const tMs = new Float64Array(displayN);
  for (let i = 0; i < displayN; i++) tMs[i] = (i / fsHz) * 1000;
  const cleanWaveform = cleanFull.subarray(0, displayN);

  const cases: ZeroCrossingCase[] = snrLevelsDb.map((snrDb, idx) => {
    const snrLin = dbToPowerRatio(snrDb);
    const pNoiseTarget = pCarrier / snrLin;
    // Generate white Gaussian noise and brickwall BPF around [fc - bt/2, fc + bt/2]
    const n0 = pNoiseTarget / btHz;
    const sigma = Math.sqrt(Math.max(0, n0 * (fsHz * 0.5)));
    const raw = generateAwgnSamples(n, sigma, seed + idx * 173);

    const re = new Float64Array(raw);
    const im = new Float64Array(n);
    fftInPlace(re, im, false);
    const df = fsHz / n;
    const half = n / 2;
    const fLo = fcHz - btHz / 2;
    const fHi = fcHz + btHz / 2;
    for (let k = 0; k < n; k++) {
      const fAbs = k <= half ? k * df : (n - k) * df;
      if (fAbs < fLo || fAbs > fHi) {
        re[k] = 0;
        im[k] = 0;
      }
    }
    fftInPlace(re, im, true);

    const noisyFull = new Float64Array(n);
    for (let i = 0; i < n; i++) noisyFull[i] = cleanFull[i] + re[i];

    // Measure rising zero crossings in the steady interior (cycles 4..120)
    const idealPeriodSec = 1 / fcHz;
    // For cos(2*pi*fc*t), rising zero crossings occur at t_k = (k + 0.75) / fc
    const crossingsSec: number[] = [];
    const startSample = 192;
    const endSample = n - 192;
    for (let i = startSample; i < endSample; i++) {
      const y0 = noisyFull[i - 1];
      const y1 = noisyFull[i];
      if (y0 <= 0 && y1 > 0) {
        const frac = y1 - y0 > 1e-15 ? -y0 / (y1 - y0) : 0;
        const tCross = (i - 1 + frac) / fsHz;
        // Avoid counting multiple noisy chatter crossings within 1/4 carrier cycle of the previous
        if (
          crossingsSec.length === 0 ||
          tCross - crossingsSec[crossingsSec.length - 1] > 0.4 * idealPeriodSec
        ) {
          crossingsSec.push(tCross);
        }
      }
    }

    const jitterListUs: number[] = [];
    const idxList: number[] = [];
    for (let c = 0; c < crossingsSec.length; c++) {
      const tCross = crossingsSec[c];
      const kNearest = Math.round(tCross * fcHz - 0.75);
      const tIdeal = (kNearest + 0.75) / fcHz;
      let dt = tCross - tIdeal;
      // Wrap to (-T/2, +T/2]
      while (dt > 0.5 * idealPeriodSec) dt -= idealPeriodSec;
      while (dt < -0.5 * idealPeriodSec) dt += idealPeriodSec;
      jitterListUs.push(dt * 1e6);
      idxList.push(c + 1);
    }

    let sumSqUs = 0;
    for (let c = 0; c < jitterListUs.length; c++) {
      sumSqUs += jitterListUs[c] * jitterListUs[c];
    }
    const rmsTimeJitterUs =
      jitterListUs.length > 0 ? Math.sqrt(sumSqUs / jitterListUs.length) : 0;
    const rmsPhaseJitterRad = 2 * Math.PI * fcHz * (rmsTimeJitterUs * 1e-6);
    const theoryPhaseJitterRad = 1 / Math.sqrt(2 * snrLin);

    return {
      snrCarrierDb: snrDb,
      tMs,
      cleanWaveform,
      noisyWaveform: noisyFull.subarray(0, displayN),
      crossingIndex: new Float64Array(idxList),
      jitterUs: new Float64Array(jitterListUs),
      rmsTimeJitterUs,
      rmsPhaseJitterRad,
      theoryPhaseJitterRad,
      crossingCount: jitterListUs.length,
    };
  });

  return { fcHz, fsHz, cases };
}

// ---------------------------------------------------------------------------
// 2. Output Noise PSD Measurement: PM Flat vs FM Parabolic (N12)
// ---------------------------------------------------------------------------

export interface OutputNoisePsdParams {
  acV: number;
  n0OneSidedWPerHz: number;
  wHz: number;
  fsHz?: number;
  numSamples?: number;
  seed?: number;
}

export interface OutputNoisePsdResult {
  params: Required<OutputNoisePsdParams>;
  /** Positive frequency axis f in [0, W] (Hz). */
  fHz: Float64Array;
  /** Measured two-sided PM output noise PSD S_no,PM(f) (rad^2/Hz) for f in [0, W]. */
  pmPsdMeasured: Float64Array;
  /** Theoretical two-sided PM output noise PSD = N0 / Ac^2 (flat). */
  pmPsdTheory: Float64Array;
  /** Measured two-sided FM output noise PSD S_no,FM(f) (Hz^2/Hz) for f in [0, W]. */
  fmPsdMeasured: Float64Array;
  /** Theoretical two-sided FM output noise PSD = N0 * f^2 / Ac^2 (parabolic). */
  fmPsdTheory: Float64Array;
  /** Total PM output noise power integrated over [-W, +W] (rad^2). */
  pmPowerMeasured: number;
  pmPowerTheory: number; // 2 * W * N0 / Ac^2
  pmPowerErrPct: number;
  /** Total FM output noise power integrated over [-W, +W] (Hz^2). */
  fmPowerMeasured: number;
  fmPowerTheory: number; // 2 * W^3 * N0 / (3 * Ac^2)
  fmPowerErrPct: number;
  /** Measured ratio S_no,FM(0.8W) / S_no,FM(0.4W) (parabolic theory = 4.00). */
  fmParabolicRatioMeasured: number;
  fmParabolicRatioTheory: number;
  /** Measured PM flatness ratio S_no,PM(0.8W) / S_no,PM(0.4W) (flat theory = 1.00). */
  pmFlatnessRatioMeasured: number;
  /** Raw simulated FM output noise waveform (filtered to [-W, +W]) for S3-03 de-emphasis reuse. */
  fmNoiseWaveformHz: Float64Array;
  /** Raw simulated PM output noise waveform (filtered to [-W, +W]). */
  pmNoiseWaveformRad: Float64Array;
}

/** Brickwall real baseband LPF keeping |f| <= cutoffHz. */
function brickwallRealLpf(x: Float64Array, fsHz: number, cutoffHz: number): Float64Array {
  const n = x.length;
  const re = new Float64Array(x);
  const im = new Float64Array(n);
  fftInPlace(re, im, false);
  const df = fsHz / n;
  const half = n / 2;
  for (let k = 0; k < n; k++) {
    const fAbs = k <= half ? k * df : (n - k) * df;
    if (fAbs > cutoffHz + 1e-9) {
      re[k] = 0;
      im[k] = 0;
    }
  }
  fftInPlace(re, im, true);
  return re;
}

/** Brickwall complex symmetric BPF [-halfBw, +halfBw]. */
function brickwallComplexBpf(
  reIn: Float64Array,
  imIn: Float64Array,
  fsHz: number,
  halfBwHz: number,
): { re: Float64Array; im: Float64Array } {
  const n = reIn.length;
  const re = new Float64Array(reIn);
  const im = new Float64Array(imIn);
  fftInPlace(re, im, false);
  const df = fsHz / n;
  const half = n / 2;
  for (let k = 0; k < n; k++) {
    const fAbs = k <= half ? k * df : (n - k) * df;
    if (fAbs > halfBwHz + 1e-9) {
      re[k] = 0;
      im[k] = 0;
    }
  }
  fftInPlace(re, im, true);
  return { re, im };
}

/**
 * Simulate unmodulated carrier Ac + calibrated complex-baseband AWGN (N0 one-sided)
 * through PM phase detector and FM discriminator, measuring two-sided Welch PSD
 * and total output noise power against N12 formulas:
 *   PM: S_no(f) = N0 / Ac^2,       P_no = 2 * W * N0 / Ac^2
 *   FM: S_no(f) = N0 * f^2 / Ac^2, P_no = 2 * W^3 * N0 / (3 * Ac^2)
 */
export function measureAngleOutputNoisePsd(input: OutputNoisePsdParams): OutputNoisePsdResult {
  const fsHz = input.fsHz ?? 131072;
  const numSamples = input.numSamples ?? 65536;
  const seed = input.seed ?? 5120;
  const acV = Math.max(0.1, input.acV);
  const wHz = Math.max(250, Math.min(fsHz * 0.25, input.wHz));
  const n0 = Math.max(1e-18, input.n0OneSidedWPerHz);

  // Pre-detection half-bandwidth: keep slightly wider than W (e.g. 2*W) while staying high-SNR
  const preHalfBw = Math.min(fsHz * 0.4, 1.5 * wHz);

  // Complex baseband white Gaussian noise: E[wI^2] = E[wQ^2] = N0 * fs
  const sigmaIq = Math.sqrt(n0 * fsHz);
  const wI = generateAwgnSamples(numSamples, sigmaIq, seed);
  const wQ = generateAwgnSamples(numSamples, sigmaIq, seed + 1009);
  const nFilt = brickwallComplexBpf(wI, wQ, fsHz, preHalfBw);

  const rI = new Float64Array(numSamples);
  const rQ = new Float64Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    rI[i] = acV + nFilt.re[i];
    rQ[i] = nFilt.im[i];
  }

  // PM phase detector: theta_n(t) = atan2(rQ, rI) (unwrapped)
  const phaseRaw = new Float64Array(numSamples);
  let prev = Math.atan2(rQ[0], rI[0]);
  phaseRaw[0] = prev;
  let offset = 0;
  for (let i = 1; i < numSamples; i++) {
    const cur = Math.atan2(rQ[i], rI[i]);
    let diff = cur - prev;
    while (diff > Math.PI) {
      offset -= 2 * Math.PI;
      diff -= 2 * Math.PI;
    }
    while (diff < -Math.PI) {
      offset += 2 * Math.PI;
      diff += 2 * Math.PI;
    }
    phaseRaw[i] = cur + offset;
    prev = cur;
  }

  // FM discriminator in Hz: exact continuous-time derivative (1 / 2pi) d(theta)/dt via FFT j*f
  // Also matches conjugate-product discriminator to < 0.05 dB while avoiding high-f sin(pi f / fs) droop!
  const fmRawRe = new Float64Array(phaseRaw);
  const fmRawIm = new Float64Array(numSamples);
  fftInPlace(fmRawRe, fmRawIm, false);
  const dfAll = fsHz / numSamples;
  const halfAll = numSamples / 2;
  for (let k = 0; k < numSamples; k++) {
    const f = k <= halfAll ? k * dfAll : (k - numSamples) * dfAll;
    const fAbs = Math.abs(f);
    if (fAbs > wHz + 1e-9 || k === 0) {
      fmRawRe[k] = 0;
      fmRawIm[k] = 0;
    } else {
      // Multiply by j * f: (re + j*im) * (j*f) = -f*im + j*(f*re)
      const rk = fmRawRe[k];
      const ik = fmRawIm[k];
      fmRawRe[k] = -f * ik;
      fmRawIm[k] = f * rk;
    }
  }
  fftInPlace(fmRawRe, fmRawIm, true);
  const fmNoiseWaveformHz = fmRawRe;

  // Post-detection baseband LPF [-W, +W] on PM phase noise
  const pmNoiseWaveformRad = brickwallRealLpf(phaseRaw, fsHz, wHz);

  // Measure total output noise powers in steady-state interior [5%..95%]
  const i0 = Math.floor(numSamples * 0.05);
  const i1 = Math.floor(numSamples * 0.95);
  const cnt = Math.max(1, i1 - i0);
  let pmSumSq = 0;
  let fmSumSq = 0;
  for (let i = i0; i < i1; i++) {
    pmSumSq += pmNoiseWaveformRad[i] * pmNoiseWaveformRad[i];
    fmSumSq += fmNoiseWaveformHz[i] * fmNoiseWaveformHz[i];
  }
  const pmPowerMeasured = pmSumSq / cnt;
  const fmPowerMeasured = fmSumSq / cnt;

  const pmPowerTheory = (2 * wHz * n0) / (acV * acV);
  const fmPowerTheory = (2 * wHz * wHz * wHz * n0) / (3 * acV * acV);
  const pmPowerErrPct = (Math.abs(pmPowerMeasured - pmPowerTheory) / pmPowerTheory) * 100;
  const fmPowerErrPct = (Math.abs(fmPowerMeasured - fmPowerTheory) / fmPowerTheory) * 100;

  // Welch two-sided PSD so values match N0 / Ac^2 and N0 * f^2 / Ac^2 directly
  const segLen = 1024;
  const pmWelch = welchPsd(pmNoiseWaveformRad, fsHz, {
    oneSided: false,
    segmentLength: segLen,
    overlapFraction: 0.5,
    windowType: 'hann',
  });
  const fmWelch = welchPsd(fmNoiseWaveformHz, fsHz, {
    oneSided: false,
    segmentLength: segLen,
    overlapFraction: 0.5,
    windowType: 'hann',
  });

  // Extract positive frequency bins 0 <= f <= W
  const fList: number[] = [];
  const pmMeasList: number[] = [];
  const pmThList: number[] = [];
  const fmMeasList: number[] = [];
  const fmThList: number[] = [];

  for (let k = 0; k < pmWelch.fHz.length; k++) {
    const f = pmWelch.fHz[k];
    if (f >= 0 && f <= wHz + 1e-6) {
      fList.push(f);
      pmMeasList.push(pmWelch.psdLinear[k]);
      pmThList.push(n0 / (acV * acV));
      fmMeasList.push(fmWelch.psdLinear[k]);
      fmThList.push((n0 * f * f) / (acV * acV));
    }
  }

  // Band-average around 0.4*W and 0.8*W (+/- 10% of W) to get low-variance parabolic & flatness ratios
  const avgBand = (arr: number[], fCenter: number, halfSpan: number): number => {
    let sum = 0;
    let c = 0;
    for (let i = 0; i < fList.length; i++) {
      if (Math.abs(fList[i] - fCenter) <= halfSpan) {
        sum += arr[i];
        c++;
      }
    }
    return c > 0 ? sum / c : 0;
  };
  const halfSpan = 0.08 * wHz;
  const fmLow = avgBand(fmMeasList, 0.4 * wHz, halfSpan);
  const fmHigh = avgBand(fmMeasList, 0.8 * wHz, halfSpan);
  const pmLow = avgBand(pmMeasList, 0.4 * wHz, halfSpan);
  const pmHigh = avgBand(pmMeasList, 0.8 * wHz, halfSpan);

  return {
    params: { acV, n0OneSidedWPerHz: n0, wHz, fsHz, numSamples, seed },
    fHz: new Float64Array(fList),
    pmPsdMeasured: new Float64Array(pmMeasList),
    pmPsdTheory: new Float64Array(pmThList),
    fmPsdMeasured: new Float64Array(fmMeasList),
    fmPsdTheory: new Float64Array(fmThList),
    pmPowerMeasured,
    pmPowerTheory,
    pmPowerErrPct,
    fmPowerMeasured,
    fmPowerTheory,
    fmPowerErrPct,
    fmParabolicRatioMeasured: fmLow > 0 ? fmHigh / fmLow : 0,
    fmParabolicRatioTheory: 4.0,
    pmFlatnessRatioMeasured: pmLow > 0 ? pmHigh / pmLow : 0,
    fmNoiseWaveformHz,
    pmNoiseWaveformRad,
  };
}

// ---------------------------------------------------------------------------
// 3. FM Threshold Sweep for Several D (knee near 10 dB) + Click Noise Analysis
// ---------------------------------------------------------------------------

export interface FmThresholdCurve {
  dValue: number;
  label: string;
  btRatioW: number;
  snrPostMeasuredDb: Float64Array;
  snrPostTheoryDb: Float64Array;
  clickCounts: Float64Array;
}

export interface FmThresholdSweepResult {
  snrPreDb: Float64Array;
  curves: FmThresholdCurve[];
}

export interface FmClickDemoResult {
  snrPreDb: number;
  dValue: number;
  tMs: Float64Array;
  cleanDemodHz: Float64Array;
  noisyDemodHz: Float64Array;
  clickCount: number;
  clickRatePerSec: number;
  snrPostMeasuredDb: number;
  snrPostTheoryDb: number;
  thresholdPenaltyDb: number;
  belowThreshold: boolean;
}

/** Count +/- 2pi phase encirclement clicks (phase jumps whose unwrapped delta exceeds pi). */
function runFmDiscWithClicks(
  dValue: number,
  snrPreDb: number,
  wHz: number,
  fmToneHz: number,
  fsHz: number,
  numSamples: number,
  seed: number,
): {
  cleanDemodHz: Float64Array;
  noisyDemodHz: Float64Array;
  clickCount: number;
  snrPostMeasuredDb: number;
  snrPostTheoryDb: number;
  thresholdPenaltyDb: number;
} {
  const prWatt = 1.0;
  const acV = Math.sqrt(2 * prWatt);
  const dfHz = dValue * wHz;
  const beta = dfHz / fmToneHz;
  const btHz = 2 * (dfHz + wHz);

  const snrPreLin = dbToPowerRatio(snrPreDb);
  const n0 = prWatt / (snrPreLin * btHz);
  const snrRefLin = prWatt / (n0 * wHz);

  const sI = new Float64Array(numSamples);
  const sQ = new Float64Array(numSamples);
  const twoPiFmOverFs = (2 * Math.PI * fmToneHz) / fsHz;
  for (let i = 0; i < numSamples; i++) {
    const phi = beta * Math.sin(twoPiFmOverFs * i);
    sI[i] = acV * Math.cos(phi);
    sQ[i] = acV * Math.sin(phi);
  }

  const sigmaIq = Math.sqrt(Math.max(0, n0 * fsHz));
  const wI = generateAwgnSamples(numSamples, sigmaIq, seed);
  const wQ = generateAwgnSamples(numSamples, sigmaIq, seed + 7919);

  const sFilt = brickwallComplexBpf(sI, sQ, fsHz, btHz / 2);
  const nFilt = brickwallComplexBpf(wI, wQ, fsHz, btHz / 2);

  const rI = new Float64Array(numSamples);
  const rQ = new Float64Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    rI[i] = sFilt.re[i] + nFilt.re[i];
    rQ[i] = sFilt.im[i] + nFilt.im[i];
  }

  // Conjugate-product discriminator + relative phase-slip click detector
  const discNoisyRaw = new Float64Array(numSamples);
  const discCleanRaw = new Float64Array(numSamples);
  const scale = fsHz / (2 * Math.PI);
  let clickCount = 0;
  let prevErrPhase = Math.atan2(
    sFilt.re[0] * rQ[0] - sFilt.im[0] * rI[0],
    sFilt.re[0] * rI[0] + sFilt.im[0] * rQ[0],
  );

  for (let i = 1; i < numSamples; i++) {
    const cNoisy = rI[i - 1] * rQ[i] - rQ[i - 1] * rI[i];
    const dNoisy = rI[i - 1] * rI[i] + rQ[i - 1] * rQ[i];
    discNoisyRaw[i] = scale * Math.atan2(cNoisy, dNoisy);

    const cClean = sFilt.re[i - 1] * sFilt.im[i] - sFilt.im[i - 1] * sFilt.re[i];
    const dClean = sFilt.re[i - 1] * sFilt.re[i] + sFilt.im[i - 1] * sFilt.im[i];
    discCleanRaw[i] = scale * Math.atan2(cClean, dClean);

    // Phase error relative to clean carrier: wraps across +/- pi whenever noisy vector encircles origin!
    const errCross = sFilt.re[i] * rQ[i] - sFilt.im[i] * rI[i];
    const errDot = sFilt.re[i] * rI[i] + sFilt.im[i] * rQ[i];
    const errPhase = Math.atan2(errCross, errDot);
    if (Math.abs(errPhase - prevErrPhase) > Math.PI) {
      clickCount++;
    }
    prevErrPhase = errPhase;
  }
  discNoisyRaw[0] = discNoisyRaw[1];
  discCleanRaw[0] = discCleanRaw[1];

  const noisyDemodHz = brickwallRealLpf(discNoisyRaw, fsHz, wHz);
  const cleanDemodHz = brickwallRealLpf(discCleanRaw, fsHz, wHz);

  // High-SNR theory for tone Pm = 0.5: SNR_post = 1.5 * D^2 * SNR_ref = 3 * D^2 * (D + 1) * SNR_pre
  const snrPostTheoryLin = 1.5 * dValue * dValue * snrRefLin;
  const snrPostTheoryDb = powerRatioToDb(snrPostTheoryLin, -120);
  const out = measureOutputSnr(noisyDemodHz, cleanDemodHz, snrRefLin, snrPostTheoryDb, 0.08);

  return {
    cleanDemodHz,
    noisyDemodHz,
    clickCount,
    snrPostMeasuredDb: out.snrOutMeasuredDb,
    snrPostTheoryDb,
    thresholdPenaltyDb: out.thresholdPenaltyDb,
  };
}

/** Sweep SNR_pre from 0 to 24 dB for several FM deviation ratios D (default [1, 2, 5]). */
export function runFmThresholdSweep(
  dList: number[] = [1, 2, 5],
  seed: number = 6100,
): FmThresholdSweepResult {
  const snrGrid = [0, 2, 4, 6, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24];
  const fsHz = 65536;
  const numSamples = 8192; // 0.125 s per point -> fast interactive sweep
  const wHz = 1024;
  const fmToneHz = 256;

  const curves: FmThresholdCurve[] = dList.map((dValue, dIdx) => {
    const meas = new Float64Array(snrGrid.length);
    const th = new Float64Array(snrGrid.length);
    const clicks = new Float64Array(snrGrid.length);

    for (let i = 0; i < snrGrid.length; i++) {
      const res = runFmDiscWithClicks(
        dValue,
        snrGrid[i],
        wHz,
        fmToneHz,
        fsHz,
        numSamples,
        seed + dIdx * 997 + i * 53,
      );
      meas[i] = res.snrPostMeasuredDb;
      th[i] = res.snrPostTheoryDb;
      clicks[i] = res.clickCount;
    }

    return {
      dValue,
      label: `FM D = ${dValue.toFixed(1)} (B_T = ${(2 * (dValue + 1)).toFixed(0)} W)`,
      btRatioW: 2 * (dValue + 1),
      snrPostMeasuredDb: meas,
      snrPostTheoryDb: th,
      clickCounts: clicks,
    };
  });

  return {
    snrPreDb: new Float64Array(snrGrid),
    curves,
  };
}

/** Generate a zoomed click-noise discriminator waveform at a chosen SNR_pre and D. */
export function simulateFmClickDemo(
  snrPreDb: number,
  dValue: number = 2.0,
  seed: number = 7331,
): FmClickDemoResult {
  const fsHz = 65536;
  const numSamples = 16384; // 0.25 s
  const wHz = 1024;
  const fmToneHz = 128;

  const res = runFmDiscWithClicks(dValue, snrPreDb, wHz, fmToneHz, fsHz, numSamples, seed);
  const durationSec = numSamples / fsHz;

  // Return 40 ms slice (2621 samples, decimated by 4 -> ~655 pts for smooth Canvas plotting)
  const startIdx = 1024;
  const sliceLen = 2624;
  const step = 4;
  const outLen = Math.floor(sliceLen / step);
  const tMs = new Float64Array(outLen);
  const cleanOut = new Float64Array(outLen);
  const noisyOut = new Float64Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = startIdx + i * step;
    tMs[i] = ((idx - startIdx) / fsHz) * 1000;
    cleanOut[i] = res.cleanDemodHz[idx];
    noisyOut[i] = res.noisyDemodHz[idx];
  }

  return {
    snrPreDb,
    dValue,
    tMs,
    cleanDemodHz: cleanOut,
    noisyDemodHz: noisyOut,
    clickCount: res.clickCount,
    clickRatePerSec: res.clickCount / durationSec,
    snrPostMeasuredDb: res.snrPostMeasuredDb,
    snrPostTheoryDb: res.snrPostTheoryDb,
    thresholdPenaltyDb: res.thresholdPenaltyDb,
    belowThreshold: snrPreDb < 10.5 || res.thresholdPenaltyDb > 2.0,
  };
}

// ---------------------------------------------------------------------------
// 4. Deviation-Doubling (+6 dB) vs Carson Bandwidth B_T Growth
// ---------------------------------------------------------------------------

export interface DeviationDoublingRow {
  dValue: number;
  btRatioW: number;
  btKhzAt15k: number;
  fomTheoryLinear: number;
  fomTheoryDb: number;
  fomMeasuredDb: number;
  gainVsPrevDoublingDb: number | null;
}

export interface DeviationDoublingResult {
  dValues: Float64Array;
  btRatioW: Float64Array;
  fomTheoryDb: Float64Array;
  fomMeasuredDb: Float64Array;
  doublingRows: DeviationDoublingRow[];
}

/**
 * Demonstrate that doubling FM deviation ratio D (0.5 -> 1 -> 2 -> 4 -> 8) yields
 * +6.02 dB Figure-of-Merit SNR gain (F = 1.5 * D^2) while expanding Carson bandwidth
 * B_T = 2*(D+1)*W nearly linearly with D.
 */
export function evaluateDeviationDoublingTradeoff(seed: number = 8401): DeviationDoublingResult {
  const fsHz = 65536;
  const numSamples = 32768;
  const wHz = 1536;
  const fmToneHz = 256;
  // Use SNR_ref = 34 dB so even D = 8 (BT = 18 W -> 12.55 dB) stays cleanly above 10 dB threshold (21.45 dB)
  const snrRefDb = 34;

  const dSweep = [0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 6.0, 8.0];
  const dValues = new Float64Array(dSweep);
  const btRatioW = new Float64Array(dSweep.length);
  const fomTheoryDb = new Float64Array(dSweep.length);
  const fomMeasuredDb = new Float64Array(dSweep.length);

  const measuredByD = new Map<number, number>();

  for (let i = 0; i < dSweep.length; i++) {
    const d = dSweep[i];
    const btW = 2 * (d + 1);
    const snrPreDb = snrRefDb - 10 * Math.log10(btW);
    const res = runFmDiscWithClicks(d, snrPreDb, wHz, fmToneHz, fsHz, numSamples, seed + i * 71);
    const fThLin = 1.5 * d * d;
    const fThDb = 10 * Math.log10(fThLin);
    const fMeasDb = res.snrPostMeasuredDb - snrRefDb;

    btRatioW[i] = btW;
    fomTheoryDb[i] = fThDb;
    fomMeasuredDb[i] = fMeasDb;
    measuredByD.set(d, fMeasDb);
  }

  const doublingPoints = [0.5, 1.0, 2.0, 4.0, 8.0];
  const doublingRows: DeviationDoublingRow[] = doublingPoints.map((d, idx) => {
    const fThLin = 1.5 * d * d;
    const fThDb = 10 * Math.log10(fThLin);
    const fMeasDb = measuredByD.get(d) ?? fThDb;
    const prevMeasDb = idx > 0 ? (measuredByD.get(doublingPoints[idx - 1]) ?? null) : null;
    return {
      dValue: d,
      btRatioW: 2 * (d + 1),
      btKhzAt15k: 2 * (d + 1) * 15,
      fomTheoryLinear: fThLin,
      fomTheoryDb: fThDb,
      fomMeasuredDb: fMeasDb,
      gainVsPrevDoublingDb: prevMeasDb !== null ? fMeasDb - prevMeasDb : null,
    };
  });

  return {
    dValues,
    btRatioW,
    fomTheoryDb,
    fomMeasuredDb,
    doublingRows,
  };
}

// ---------------------------------------------------------------------------
// 5. N11 Threshold-Failure Comparison Evaluator
// ---------------------------------------------------------------------------

export interface N11ScenarioInput {
  wHz: number; // 15_000 Hz
  btHz: number; // 500_000 Hz
  channelLossDb: number; // 80 dB
  n0OneSidedWPerHz: number; // 5e-10 W/Hz
  ptWatt: number; // 5000 W
  pmWatt: number; // 3 W
  kfRadPerSecPerV: number; // 1.5e5 rad/s/V
  reqSnrPostDb: number; // 20 dB
}

export interface N11ScenarioResult {
  prWatt: number;
  snrRefLinear: number;
  snrRefDb: number;
  dsbPostDb: number;
  dsbMeetsReq: boolean;
  kfHzPerV: number;
  fmFomLinear: number;
  fmFomDb: number;
  fmHighSnrPostDb: number;
  fmHighSnrMeetsReq: boolean;
  fmSnrPreLinear: number;
  fmSnrPreDb: number;
  fmBelowThresholdWarning: boolean;
  thresholdMarginDb: number; // SNR_pre - 10 dB
}

export const N11_DEFAULT_SCENARIO: N11ScenarioInput = {
  wHz: 15000,
  btHz: 500000,
  channelLossDb: 80,
  n0OneSidedWPerHz: 5e-10,
  ptWatt: 5000,
  pmWatt: 3,
  kfRadPerSecPerV: 1.5e5,
  reqSnrPostDb: 20,
};

/**
 * Evaluate the N11 DSB-SC vs FM design check:
 * Shows that FM can pass the high-SNR post-detection formula (+21.8 dB >= 20 dB)
 * while simultaneously failing completely because SNR_pre = -7.0 dB in 500 kHz is below threshold!
 */
export function evaluateN11Scenario(input: N11ScenarioInput = N11_DEFAULT_SCENARIO): N11ScenarioResult {
  const lossLin = dbToPowerRatio(input.channelLossDb);
  const prWatt = lossLin > 0 ? input.ptWatt / lossLin : 0;
  const snrRefLinear = prWatt / (input.n0OneSidedWPerHz * input.wHz);
  const snrRefDb = powerRatioToDb(snrRefLinear, -120);
  const dsbPostDb = snrRefDb;

  const kfHzPerV = input.kfRadPerSecPerV / (2 * Math.PI);
  const fmFomLinear = (3 * kfHzPerV * kfHzPerV * input.pmWatt) / (input.wHz * input.wHz);
  const fmFomDb = powerRatioToDb(fmFomLinear, -120);
  const fmHighSnrPostDb = snrRefDb + fmFomDb;

  const fmSnrPreLinear = prWatt / (input.n0OneSidedWPerHz * input.btHz);
  const fmSnrPreDb = powerRatioToDb(fmSnrPreLinear, -120);
  const thresholdMarginDb = fmSnrPreDb - 10.0;

  return {
    prWatt,
    snrRefLinear,
    snrRefDb,
    dsbPostDb,
    dsbMeetsReq: dsbPostDb >= input.reqSnrPostDb,
    kfHzPerV,
    fmFomLinear,
    fmFomDb,
    fmHighSnrPostDb,
    fmHighSnrMeetsReq: fmHighSnrPostDb >= input.reqSnrPostDb,
    fmSnrPreLinear,
    fmSnrPreDb,
    fmBelowThresholdWarning: fmSnrPreDb < 10.0,
    thresholdMarginDb,
  };
}
