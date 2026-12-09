/**
 * Pure spectral analysis, resampling, STFT, autocorrelation, Welch PSD,
 * noise-equivalent bandwidth B_N, all bandwidth definitions, and aliasing check.
 */

import { DB_FLOOR } from './constants';
import { fftInPlace, freqAxisOneSidedHz } from './fft';
import { amplitudeRatioToDb, nextPowerOf2, powerRatioToDb, sinc } from './math';
import type { WindowType } from './types';
import { computeWindowMetrics, createWindow } from './windows';
import { idealLowpassFft } from './filters';

// --- Welch Power Spectral Density (PSD) ---

export interface WelchPsdResult {
  fHz: Float64Array;
  psdLinear: Float64Array; // W/Hz (one-sided if oneSided=true, else two-sided)
  psdDbPerHz: Float64Array;
  totalPowerWatt: number; // integral PSD df
  dfHz: number;
  numSegments: number;
}

/**
 * Welch's averaged modified periodogram (Hann window, 50% overlap by default).
 * Normalized so integral(psdLinear df) equals the time-domain signal power (1 ohm).
 */
export function welchPsd(
  x: Float64Array,
  fsHz: number,
  options: {
    segmentLength?: number;
    overlapFraction?: number;
    windowType?: WindowType;
    oneSided?: boolean;
  } = {},
): WelchPsdResult {
  const n = x.length;
  const rawSeg = options.segmentLength ?? Math.min(n, 2048);
  const segLen = nextPowerOf2(Math.max(16, Math.min(rawSeg, n)));
  const overlapFrac = Math.min(0.875, Math.max(0, options.overlapFraction ?? 0.5));
  const hop = Math.max(1, Math.floor(segLen * (1 - overlapFrac)));
  const windowType = options.windowType ?? 'hann';
  const oneSided = options.oneSided ?? true;

  const w = createWindow(windowType, segLen);
  let wEnergy = 0;
  for (let i = 0; i < segLen; i++) wEnergy += w[i] * w[i];

  const half = segLen >> 1;
  const outBins = oneSided ? half + 1 : segLen;
  const accum = new Float64Array(outBins);

  let numSegments = 0;
  const re = new Float64Array(segLen);
  const im = new Float64Array(segLen);

  for (let start = 0; start + segLen <= n; start += hop) {
    for (let i = 0; i < segLen; i++) {
      re[i] = x[start + i] * w[i];
      im[i] = 0;
    }
    fftInPlace(re, im, false);

    if (oneSided) {
      for (let k = 0; k <= half; k++) {
        const mag2 = re[k] * re[k] + im[k] * im[k];
        const factor = k === 0 || k === half ? 1 : 2;
        accum[k] += (factor * mag2) / (fsHz * wEnergy);
      }
    } else {
      for (let k = 0; k < segLen; k++) {
        const shiftedIdx = (k + half) % segLen;
        const mag2 = re[k] * re[k] + im[k] * im[k];
        accum[shiftedIdx] += mag2 / (fsHz * wEnergy);
      }
    }
    numSegments++;
  }

  // Fallback if signal was shorter than segLen
  if (numSegments === 0) {
    const paddedN = nextPowerOf2(Math.max(16, n));
    const reP = new Float64Array(paddedN);
    const imP = new Float64Array(paddedN);
    const wP = createWindow(windowType, n);
    let wEP = 0;
    for (let i = 0; i < n; i++) {
      reP[i] = x[i] * wP[i];
      wEP += wP[i] * wP[i];
    }
    fftInPlace(reP, imP, false);
    const pHalf = paddedN >> 1;
    const pBins = oneSided ? pHalf + 1 : paddedN;
    const psdLinear = new Float64Array(pBins);
    const psdDbPerHz = new Float64Array(pBins);
    const dfHz = fsHz / paddedN;
    const fHz = oneSided
      ? freqAxisOneSidedHz(paddedN, fsHz)
      : (() => {
          const arr = new Float64Array(paddedN);
          for (let i = 0; i < paddedN; i++) arr[i] = (i - pHalf) * dfHz;
          return arr;
        })();

    let totalPowerWatt = 0;
    for (let k = 0; k < pBins; k++) {
      const idx = oneSided ? k : (k + pHalf) % paddedN;
      const mag2 = reP[idx] * reP[idx] + imP[idx] * imP[idx];
      const factor = oneSided && k > 0 && k < pHalf ? 2 : 1;
      const val = wEP > 0 ? (factor * mag2) / (fsHz * wEP) : 0;
      psdLinear[k] = val;
      psdDbPerHz[k] = powerRatioToDb(val, -200);
      totalPowerWatt += val * dfHz;
    }
    return { fHz, psdLinear, psdDbPerHz, totalPowerWatt, dfHz, numSegments: 1 };
  }

  const dfHz = fsHz / segLen;
  const fHz = oneSided
    ? freqAxisOneSidedHz(segLen, fsHz)
    : (() => {
        const arr = new Float64Array(segLen);
        for (let i = 0; i < segLen; i++) arr[i] = (i - half) * dfHz;
        return arr;
      })();

  const psdLinear = new Float64Array(outBins);
  const psdDbPerHz = new Float64Array(outBins);
  let totalPowerWatt = 0;

  for (let k = 0; k < outBins; k++) {
    const val = accum[k] / numSegments;
    psdLinear[k] = val;
    psdDbPerHz[k] = powerRatioToDb(val, -200);
    totalPowerWatt += val * dfHz;
  }

  return { fHz, psdLinear, psdDbPerHz, totalPowerWatt, dfHz, numSegments };
}

// --- Autocorrelation & Wiener-Khinchin Verification ---

export interface AutocorrelationResult {
  lagsSamples: Int32Array;
  lagsSec: Float64Array;
  rxx: Float64Array;
  rxxAtZero: number;
}

/**
 * Compute sample autocorrelation R_x(tau) for lags in [-maxLag, +maxLag] via FFT.
 * Uses biased estimator (1/N) by default (positive semi-definite, satisfies Wiener-Khinchin directly)
 * or unbiased estimator (1/(N - |lag|)) when unbiased = true.
 */
export function autocorrelation(
  x: Float64Array,
  fsHz: number,
  maxLagSamples?: number,
  unbiased: boolean = false,
): AutocorrelationResult {
  const n = x.length;
  const maxLag = Math.min(n - 1, Math.max(1, maxLagSamples ?? Math.min(n - 1, 512)));
  const nFft = nextPowerOf2(2 * n);

  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(x);
  fftInPlace(re, im, false);

  for (let k = 0; k < nFft; k++) {
    const mag2 = re[k] * re[k] + im[k] * im[k];
    re[k] = mag2;
    im[k] = 0;
  }
  fftInPlace(re, im, true);

  const count = 2 * maxLag + 1;
  const lagsSamples = new Int32Array(count);
  const lagsSec = new Float64Array(count);
  const rxx = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const lag = i - maxLag;
    const rawIdx = lag >= 0 ? lag : nFft + lag;
    const denom = unbiased ? n - Math.abs(lag) : n;
    lagsSamples[i] = lag;
    lagsSec[i] = lag / fsHz;
    rxx[i] = re[rawIdx] / denom;
  }

  return {
    lagsSamples,
    lagsSec,
    rxx,
    rxxAtZero: rxx[maxLag],
  };
}

/**
 * Wiener-Khinchin verification: checks R_x(0) === integral S_x(f) df === time-domain power,
 * and compares FT{R_x(tau)} against Welch PSD.
 */
export function wienerKhinchinCheck(
  x: Float64Array,
  fsHz: number,
  maxLagSamples: number = 256,
): {
  rxxZero: number;
  integratedPsdPower: number;
  timeDomainPower: number;
  powerDiffPct: number;
  psd: WelchPsdResult;
  ac: AutocorrelationResult;
} {
  let sumSq = 0;
  for (let i = 0; i < x.length; i++) sumSq += x[i] * x[i];
  const timeDomainPower = x.length > 0 ? sumSq / x.length : 0;

  const ac = autocorrelation(x, fsHz, maxLagSamples, false);
  const psd = welchPsd(x, fsHz, {
    segmentLength: Math.min(2048, nextPowerOf2(Math.floor(x.length / 4) || 64)),
    oneSided: true,
  });

  const powerDiffPct =
    timeDomainPower > 0
      ? (Math.abs(psd.totalPowerWatt - ac.rxxAtZero) / timeDomainPower) * 100
      : 0;

  return {
    rxxZero: ac.rxxAtZero,
    integratedPsdPower: psd.totalPowerWatt,
    timeDomainPower,
    powerDiffPct,
    psd,
    ac,
  };
}

// --- Short-Time Fourier Transform (STFT) with Hann window ---

export interface StftResult {
  timesSec: Float64Array;
  fHz: Float64Array;
  magDbFrames: Float64Array[]; // [frameIndex][freqBin]
  numFrames: number;
  numBins: number;
  frameSize: number;
  hopSize: number;
}

/** Compute STFT (Hann window) for spectrographic/waterfall analysis (S1-03). */
export function stft(
  x: Float64Array,
  fsHz: number,
  options: { frameSize?: number; hopSize?: number; windowType?: WindowType } = {},
): StftResult {
  const frameSize = nextPowerOf2(Math.max(32, options.frameSize ?? 512));
  const hopSize = Math.max(1, options.hopSize ?? Math.floor(frameSize / 4));
  const windowType = options.windowType ?? 'hann';
  const w = createWindow(windowType, frameSize);
  const wMetrics = computeWindowMetrics(w);
  const norm = wMetrics.coherentGain * frameSize || frameSize;

  const numBins = (frameSize >> 1) + 1;
  const fHz = freqAxisOneSidedHz(frameSize, fsHz);

  const numFrames =
    x.length >= frameSize ? Math.floor((x.length - frameSize) / hopSize) + 1 : 1;
  const timesSec = new Float64Array(numFrames);
  const magDbFrames: Float64Array[] = [];

  const re = new Float64Array(frameSize);
  const im = new Float64Array(frameSize);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize;
    timesSec[f] = (start + frameSize / 2) / fsHz;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < frameSize && start + i < x.length; i++) {
      re[i] = x[start + i] * w[i];
    }
    fftInPlace(re, im, false);

    const frameDb = new Float64Array(numBins);
    for (let k = 0; k < numBins; k++) {
      const sideFactor = k > 0 && k < numBins - 1 ? 2 : 1;
      const mag = (Math.hypot(re[k], im[k]) * sideFactor) / norm;
      frameDb[k] = amplitudeRatioToDb(mag, DB_FLOOR);
    }
    magDbFrames.push(frameDb);
  }

  return {
    timesSec,
    fHz,
    magDbFrames,
    numFrames,
    numBins,
    frameSize,
    hopSize,
  };
}

// --- Resamplers ---

/** Linear interpolation resampler from fsInHz to fsOutHz. */
export function resampleLinear(
  x: Float64Array,
  fsInHz: number,
  fsOutHz: number,
): Float64Array {
  if (x.length === 0 || fsInHz <= 0 || fsOutHz <= 0) return new Float64Array(0);
  if (Math.abs(fsInHz - fsOutHz) < 1e-9) return x.slice();

  const outLen = Math.max(1, Math.round((x.length * fsOutHz) / fsInHz));
  const out = new Float64Array(outLen);
  const ratio = fsInHz / fsOutHz;

  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const frac = srcPos - idx0;
    if (idx0 >= x.length - 1) {
      out[i] = x[x.length - 1];
    } else {
      out[i] = x[idx0] * (1 - frac) + x[idx0 + 1] * frac;
    }
  }
  return out;
}

/**
 * Anti-aliased band-limited resampler (prefilters before decimation, post-filters after upsampling).
 */
export function resampleBandlimited(
  x: Float64Array,
  fsInHz: number,
  fsOutHz: number,
): Float64Array {
  if (x.length === 0 || fsInHz <= 0 || fsOutHz <= 0) return new Float64Array(0);
  if (Math.abs(fsInHz - fsOutHz) < 1e-9) return x.slice();

  if (fsOutHz < fsInHz) {
    const filtered = idealLowpassFft(x, fsInHz, 0.48 * fsOutHz);
    return resampleLinear(filtered, fsInHz, fsOutHz);
  }
  const upsampled = resampleLinear(x, fsInHz, fsOutHz);
  return idealLowpassFft(upsampled, fsOutHz, 0.48 * fsInHz);
}

// --- Noise-Equivalent Bandwidth B_N ---

/**
 * Compute noise-equivalent bandwidth:
 * B_N = (1 / |H(0)|^2) * integral_0^inf |H(f)|^2 df
 * from one-sided frequency samples fHz >= 0 and squared magnitude magSq = |H(f)|^2.
 */
export function noiseEquivalentBandwidthHz(
  fHz: Float64Array,
  magSq: Float64Array,
  h0MagSq?: number,
): number {
  const n = Math.min(fHz.length, magSq.length);
  if (n < 2) return 0;
  const refH0Sq = h0MagSq ?? magSq[0];
  if (refH0Sq <= 0) return 0;

  let integral = 0;
  for (let i = 1; i < n; i++) {
    if (fHz[i] < 0) continue;
    const df = fHz[i] - fHz[i - 1];
    integral += 0.5 * (magSq[i - 1] + magSq[i]) * df;
  }
  return integral / refH0Sq;
}

// --- Bandwidth Measurement by ALL Course Definitions ---

export interface BandwidthMeasurements {
  absoluteHz: number;
  bw3dBHz: number;
  nullToNullHz: number;
  bw90Hz: number;
  bw95Hz: number;
  bw99Hz: number;
  peakFreqHz: number;
  totalEnergy: number;
}

/**
 * Measure one-sided baseband bandwidth by ALL course definitions from a one-sided
 * spectrum (fHz >= 0, densitySq = |X(f)|^2 or PSD S(f)):
 * - absolute: highest f where |X(f)| >= absRelThreshold * max|X| (default 1e-3, -60 dB)
 * - 3 dB (half-power): first f above peak where |X(f)|^2 drops to 0.5 * peak
 * - null-to-null (first null for baseband): first spectral null after main lobe
 * - 90% / 95% / 99% occupied energy/power bandwidth
 */
export function measureBasebandBandwidths(
  fHz: Float64Array,
  densitySq: Float64Array,
  options: {
    absRelAmpThreshold?: number;
    /** Optional known total one-sided energy (e.g. Parseval time energy / 2) for exact tail calibration. */
    knownTotalOneSidedEnergy?: number;
  } = {},
): BandwidthMeasurements {
  const n = Math.min(fHz.length, densitySq.length);
  if (n < 2) {
    return {
      absoluteHz: 0,
      bw3dBHz: 0,
      nullToNullHz: 0,
      bw90Hz: 0,
      bw95Hz: 0,
      bw99Hz: 0,
      peakFreqHz: 0,
      totalEnergy: 0,
    };
  }

  const absPowerThreshRatio = Math.pow(options.absRelAmpThreshold ?? 1e-3, 2);

  let peakVal = -1;
  let peakIdx = 0;
  for (let i = 0; i < n; i++) {
    if (densitySq[i] > peakVal) {
      peakVal = densitySq[i];
      peakIdx = i;
    }
  }
  if (peakVal <= 0) {
    return {
      absoluteHz: 0,
      bw3dBHz: 0,
      nullToNullHz: 0,
      bw90Hz: 0,
      bw95Hz: 0,
      bw99Hz: 0,
      peakFreqHz: 0,
      totalEnergy: 0,
    };
  }

  // 1. Absolute bandwidth (highest bin above relative amplitude threshold)
  const absFloor = peakVal * absPowerThreshRatio;
  let absoluteHz = fHz[peakIdx];
  for (let i = n - 1; i >= peakIdx; i--) {
    if (densitySq[i] >= absFloor) {
      absoluteHz = fHz[i];
      break;
    }
  }

  // 2. 3 dB (half-power) bandwidth with linear interpolation
  const halfPower = 0.5 * peakVal;
  let bw3dBHz = fHz[n - 1];
  for (let i = peakIdx + 1; i < n; i++) {
    if (densitySq[i] <= halfPower) {
      const y0 = densitySq[i - 1];
      const y1 = densitySq[i];
      const frac = y0 !== y1 ? (y0 - halfPower) / (y0 - y1) : 0;
      bw3dBHz = fHz[i - 1] + frac * (fHz[i] - fHz[i - 1]);
      break;
    }
  }

  // 3. First spectral null after main lobe (local minimum below 1% of peak power)
  let nullToNullHz = absoluteHz;
  const nullPowerThresh = 0.01 * peakVal;
  for (let i = peakIdx + 2; i < n - 1; i++) {
    if (
      densitySq[i] <= nullPowerThresh &&
      densitySq[i] <= densitySq[i - 1] &&
      densitySq[i] <= densitySq[i + 1]
    ) {
      // Quadratic refinement around null using amplitude sqrt(densitySq)
      const a0 = Math.sqrt(Math.max(0, densitySq[i - 1]));
      const a1 = Math.sqrt(Math.max(0, densitySq[i]));
      const a2 = Math.sqrt(Math.max(0, densitySq[i + 1]));
      const denom = a0 - 2 * a1 + a2;
      let delta = 0;
      if (Math.abs(denom) > 1e-15) {
        delta = Math.max(-0.5, Math.min(0.5, (0.5 * (a0 - a2)) / denom));
      }
      nullToNullHz = fHz[i] + delta * (fHz[i] - fHz[i - 1]);
      break;
    }
  }

  // 4. Cumulative trapezoidal energy for 90%, 95%, 99% occupied bandwidth
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const df = fHz[i] - fHz[i - 1];
    cum[i] = cum[i - 1] + 0.5 * (densitySq[i - 1] + densitySq[i]) * df;
  }

  const integratedEnergy = cum[n - 1];
  const refTotal =
    options.knownTotalOneSidedEnergy && options.knownTotalOneSidedEnergy > integratedEnergy
      ? options.knownTotalOneSidedEnergy
      : integratedEnergy;

  const findOccupied = (fraction: number): number => {
    const target = fraction * refTotal;
    if (target >= integratedEnergy) return fHz[n - 1];
    for (let i = 1; i < n; i++) {
      if (cum[i] >= target) {
        const c0 = cum[i - 1];
        const c1 = cum[i];
        const frac = c1 > c0 ? (target - c0) / (c1 - c0) : 0;
        return fHz[i - 1] + frac * (fHz[i] - fHz[i - 1]);
      }
    }
    return fHz[n - 1];
  };

  return {
    absoluteHz,
    bw3dBHz,
    nullToNullHz,
    bw90Hz: findOccupied(0.9),
    bw95Hz: findOccupied(0.95),
    bw99Hz: findOccupied(0.99),
    peakFreqHz: fHz[peakIdx],
    totalEnergy: integratedEnergy,
  };
}

/**
 * Numerical integration of continuous |X(f)|^2 = |tau * sinc(f * tau)|^2 for rect(t/tau)
 * up to fMax = 200 / tau (used alongside simulated FFT in F2 Amendment D).
 */
export function rectPulseAnalyticalBandwidths(tauSec: number): BandwidthMeasurements {
  // Analytical total one-sided energy of rect(t/tau) = integral_0^inf tau^2 sinc^2(f tau) df = tau / 2
  const knownTotalOneSidedEnergy = tauSec / 2;
  const fMaxHz = 200 / tauSec;
  const nPoints = 40001; // df = 0.005 / tau => ultra-fine resolution (5 kHz at tau = 1 us)
  const fHz = new Float64Array(nPoints);
  const densitySq = new Float64Array(nPoints);
  const df = fMaxHz / (nPoints - 1);

  for (let i = 0; i < nPoints; i++) {
    const f = i * df;
    fHz[i] = f;
    const x = tauSec * sinc(f * tauSec);
    densitySq[i] = x * x;
  }

  return measureBasebandBandwidths(fHz, densitySq, { knownTotalOneSidedEnergy });
}

// --- Aliasing Check ---

export interface AliasingCheckResult {
  isAliased: boolean;
  nyquistHz: number;
  minRequiredFsHz: number;
  passbandRecommendedFsHz: number | null;
  meetsPassbandRecommendation: boolean;
  message: string;
}

export function checkAliasing(
  fMaxHz: number,
  fsHz: number,
  fcHz?: number,
): AliasingCheckResult {
  const nyquistHz = fsHz / 2;
  const minRequiredFsHz = 2 * fMaxHz;
  const isAliased = fMaxHz >= nyquistHz;
  const passbandRecommendedFsHz = fcHz !== undefined ? 8 * fcHz : null;
  const meetsPassbandRecommendation =
    passbandRecommendedFsHz === null ? true : fsHz >= passbandRecommendedFsHz;

  let message = 'OK: sampling rate satisfies Nyquist criterion.';
  if (isAliased) {
    message = `ALIASING: f_max (${fMaxHz.toFixed(1)} Hz) >= f_s/2 (${nyquistHz.toFixed(1)} Hz). Need f_s > ${minRequiredFsHz.toFixed(1)} Hz.`;
  } else if (!meetsPassbandRecommendation && passbandRecommendedFsHz !== null) {
    message = `WARN: passband f_s (${fsHz.toFixed(0)} Hz) < 8*f_c (${passbandRecommendedFsHz.toFixed(0)} Hz).`;
  }

  return {
    isAliased,
    nyquistHz,
    minRequiredFsHz,
    passbandRecommendedFsHz,
    meetsPassbandRecommendation,
    message,
  };
}
