/**
 * Radix-2 Cooley-Tukey FFT/IFFT and calibrated spectrum utilities.
 * All frequency axes are strictly in Hz.
 */

import { DB_FLOOR } from './constants';
import { amplitudeRatioToDb, isPowerOf2, nextPowerOf2 } from './math';
import type { SpectralPeak, SpectrumResult, WindowType } from './types';
import { applyWindow, computeWindowMetrics, createWindow } from './windows';

/**
 * In-place iterative radix-2 Cooley-Tukey FFT.
 * Requires re.length === im.length and length to be a power of 2.
 */
export function fftInPlace(re: Float64Array, im: Float64Array, inverse: boolean = false): void {
  const n = re.length;
  if (n !== im.length) {
    throw new Error(`FFT input length mismatch: re=${n}, im=${im.length}`);
  }
  if (!isPowerOf2(n)) {
    throw new Error(`Radix-2 FFT requires a power-of-2 length, got ${n}`);
  }
  if (n <= 1) return;

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const ang = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < halfLen; k++) {
        const idx1 = i + k;
        const idx2 = idx1 + halfLen;
        const uRe = re[idx1];
        const uIm = im[idx1];
        const vRe = re[idx2] * wRe - im[idx2] * wIm;
        const vIm = re[idx2] * wIm + im[idx2] * wRe;

        re[idx1] = uRe + vRe;
        im[idx1] = uIm + vIm;
        re[idx2] = uRe - vRe;
        im[idx2] = uIm - vIm;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/** Non-mutating radix-2 FFT returning new arrays. */
export function fft(
  reIn: Float64Array,
  imIn?: Float64Array,
): { re: Float64Array; im: Float64Array } {
  const n = nextPowerOf2(reIn.length);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(reIn);
  if (imIn) im.set(imIn.subarray(0, Math.min(imIn.length, n)));
  fftInPlace(re, im, false);
  return { re, im };
}

/** Non-mutating radix-2 IFFT returning new arrays. */
export function ifft(
  reIn: Float64Array,
  imIn: Float64Array,
): { re: Float64Array; im: Float64Array } {
  const n = nextPowerOf2(reIn.length);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(reIn);
  im.set(imIn.subarray(0, Math.min(imIn.length, n)));
  fftInPlace(re, im, true);
  return { re, im };
}

/** Shift zero-frequency bin to center of array. */
export function fftShift(arr: Float64Array): Float64Array {
  const n = arr.length;
  const half = Math.floor(n / 2);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = arr[(i + half) % n];
  }
  return out;
}

/** Inverse of fftShift. */
export function ifftShift(arr: Float64Array): Float64Array {
  const n = arr.length;
  const half = Math.ceil(n / 2);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = arr[(i + half) % n];
  }
  return out;
}

/** Centered two-sided frequency axis in Hz: [-fs/2, ..., fs/2 - df]. */
export function freqAxisTwoSidedHz(nFft: number, fsHz: number): Float64Array {
  const fHz = new Float64Array(nFft);
  const df = fsHz / nFft;
  const half = nFft / 2;
  for (let i = 0; i < nFft; i++) {
    fHz[i] = (i - half) * df;
  }
  return fHz;
}

/** One-sided frequency axis in Hz: [0, df, ..., fs/2]. */
export function freqAxisOneSidedHz(nFft: number, fsHz: number): Float64Array {
  const bins = Math.floor(nFft / 2) + 1;
  const fHz = new Float64Array(bins);
  const df = fsHz / nFft;
  for (let k = 0; k < bins; k++) {
    fHz[k] = k * df;
  }
  return fHz;
}

export interface SpectrumOptions {
  windowType?: WindowType;
  oneSided?: boolean;
  minFftSize?: number;
  /** 'amplitude' normalizes by coherent window sum (tones show true amplitude); 'density' multiplies by dt (FT pairs). */
  scaling?: 'amplitude' | 'density';
}

/**
 * Compute calibrated spectrum of a real-valued sampled signal.
 * - For scaling === 'amplitude':
 *   - two-sided magnitude gives true two-sided spectral line weight (A/2 for A*cos(2*pi*f0*t)).
 *   - one-sided magnitude doubles non-DC/non-Nyquist bins to give peak cosine amplitude (A for A*cos(2*pi*f0*t)).
 * - For scaling === 'density':
 *   - approximates continuous Fourier transform X(f) = integral x(t) e^{-j 2 pi f t} dt by multiplying raw FFT by dt = 1/fs.
 */
export function computeSpectrum(
  samples: Float64Array,
  fsHz: number,
  options: SpectrumOptions = {},
): SpectrumResult {
  const {
    windowType = 'hann',
    oneSided = true,
    minFftSize = 0,
    scaling = 'amplitude',
  } = options;

  const nSig = samples.length;
  const nFft = nextPowerOf2(Math.max(nSig, minFftSize, 2));
  const w = createWindow(windowType, nSig);
  const wMetrics = computeWindowMetrics(w);
  const windowed = applyWindow(samples, w);

  const rePadded = new Float64Array(nFft);
  const imPadded = new Float64Array(nFft);
  rePadded.set(windowed);
  fftInPlace(rePadded, imPadded, false);

  const dfHz = fsHz / nFft;
  const coherentSum = wMetrics.coherentGain * nSig;
  const baseScale = scaling === 'density' ? 1 / fsHz : coherentSum > 0 ? 1 / coherentSum : 1 / nSig;

  if (oneSided) {
    const bins = Math.floor(nFft / 2) + 1;
    const fHz = freqAxisOneSidedHz(nFft, fsHz);
    const re = new Float64Array(bins);
    const im = new Float64Array(bins);
    const magnitude = new Float64Array(bins);
    const magnitudeDb = new Float64Array(bins);
    const phaseRad = new Float64Array(bins);
    const powerLinear = new Float64Array(bins);

    for (let k = 0; k < bins; k++) {
      const sideFactor = scaling === 'amplitude' && k > 0 && k < bins - 1 ? 2 : 1;
      const scale = baseScale * sideFactor;
      const rk = rePadded[k] * scale;
      const ik = imPadded[k] * scale;
      const mag = Math.hypot(rk, ik);
      re[k] = rk;
      im[k] = ik;
      magnitude[k] = mag;
      magnitudeDb[k] = amplitudeRatioToDb(mag, DB_FLOOR);
      phaseRad[k] = Math.atan2(ik, rk);
      // For one-sided cosine amplitude A, tone power = A^2 / 2 (DC = A^2)
      powerLinear[k] = k === 0 || k === bins - 1 ? mag * mag : 0.5 * mag * mag;
    }

    return {
      fHz,
      re,
      im,
      magnitude,
      magnitudeDb,
      phaseRad,
      powerLinear,
      oneSided: true,
      nFft,
      dfHz,
    };
  }

  // Two-sided centered spectrum [-fs/2, fs/2)
  const fHz = freqAxisTwoSidedHz(nFft, fsHz);
  const reShifted = fftShift(rePadded);
  const imShifted = fftShift(imPadded);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  const magnitude = new Float64Array(nFft);
  const magnitudeDb = new Float64Array(nFft);
  const phaseRad = new Float64Array(nFft);
  const powerLinear = new Float64Array(nFft);

  for (let i = 0; i < nFft; i++) {
    const rk = reShifted[i] * baseScale;
    const ik = imShifted[i] * baseScale;
    const mag = Math.hypot(rk, ik);
    re[i] = rk;
    im[i] = ik;
    magnitude[i] = mag;
    magnitudeDb[i] = amplitudeRatioToDb(mag, DB_FLOOR);
    phaseRad[i] = Math.atan2(ik, rk);
    powerLinear[i] = mag * mag;
  }

  return {
    fHz,
    re,
    im,
    magnitude,
    magnitudeDb,
    phaseRad,
    powerLinear,
    oneSided: false,
    nFft,
    dfHz,
  };
}

/** Find top spectral peaks separated by a minimum bin distance. */
export function findSpectralPeaks(
  spec: SpectrumResult,
  maxPeaks: number = 5,
  minRelativeAmplitude: number = 0.05,
  minBinSeparation: number = 3,
): SpectralPeak[] {
  const { fHz, magnitude } = spec;
  let globalMax = 0;
  for (let i = 0; i < magnitude.length; i++) {
    if (magnitude[i] > globalMax) globalMax = magnitude[i];
  }
  if (globalMax <= 0) return [];

  const threshold = globalMax * minRelativeAmplitude;
  const candidates: Array<{ idx: number; mag: number }> = [];

  for (let i = 0; i < magnitude.length; i++) {
    const m = magnitude[i];
    if (m < threshold) continue;
    const leftOk = i === 0 || m >= magnitude[i - 1];
    const rightOk = i === magnitude.length - 1 || m >= magnitude[i + 1];
    if (leftOk && rightOk) {
      candidates.push({ idx: i, mag: m });
    }
  }

  candidates.sort((a, b) => b.mag - a.mag);

  const picked: SpectralPeak[] = [];
  const pickedIndices: number[] = [];

  for (const c of candidates) {
    if (picked.length >= maxPeaks) break;
    const tooClose = pickedIndices.some((pi) => Math.abs(pi - c.idx) < minBinSeparation);
    if (tooClose) continue;
    pickedIndices.push(c.idx);
    let freq = fHz[c.idx];
    let amp = c.mag;
    // Quadratic interpolation around interior local peak for sub-bin accuracy
    if (c.idx > 0 && c.idx < magnitude.length - 1) {
      const y1 = magnitude[c.idx - 1];
      const y2 = magnitude[c.idx];
      const y3 = magnitude[c.idx + 1];
      const denom = y1 - 2 * y2 + y3;
      if (Math.abs(denom) > 1e-15) {
        const delta = 0.5 * (y1 - y3) / denom;
        if (Math.abs(delta) <= 0.5) {
          freq = fHz[c.idx] + delta * spec.dfHz;
          amp = Math.max(y2, y2 - 0.25 * (y1 - y3) * delta);
        }
      }
    }
    const freqLabel =
      Math.abs(freq) >= 1000 ? `${(freq / 1000).toFixed(2)} kHz` : `${freq.toFixed(1)} Hz`;
    picked.push({
      fHz: freq,
      amplitude: amp,
      magnitudeDb: amplitudeRatioToDb(amp, DB_FLOOR),
      label: freqLabel,
    });
  }

  return picked.sort((a, b) => a.fHz - b.fHz);
}
