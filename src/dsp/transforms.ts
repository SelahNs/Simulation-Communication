/**
 * Pure DSP transforms for ECEG-3174 Chapter 1:
 * - Fourier series synthesis/analysis (square wave c_n, power fractions, Gibbs overshoot)
 * - Hilbert transform via FFT (-j * sgn(f))
 * - Analytic signal x+(t) = x(t) + j*x_hat(t)
 * - Complex envelope x_tilde(t) = x+(t) * exp(-j*2*pi*fc*t)
 * - Bedrosian theorem & Rayleigh energy verification
 */

import { fft, fftInPlace, ifft } from './fft';
import { nextPowerOf2 } from './math';
import { createTimeAxisSec } from './signals';

export interface FourierCoeff {
  n: number;
  re: number;
  im: number;
  mag: number;
  power: number;
}

export interface SquareWaveFourierResult {
  maxHarmonic: number;
  f0Hz: number;
  tSec: Float64Array;
  ideal: Float64Array;
  synthesized: Float64Array;
  coeffs: FourierCoeff[];
  powerFractionByHarmonic: Array<{ harmonic: number; fractionPct: number; omittedPower: number }>;
  capturedPowerFractionPct: number;
  truncationErrorPower: number;
  gibbsOvershootPct: number;
  peakValueV: number;
}

/**
 * Exact complex Fourier series coefficient c_n for an even 50%-duty +/-1 V square wave:
 * c_0 = 0, c_n = 2 * sin(n * pi / 2) / (n * pi).
 */
export function squareWaveFourierCoeff(n: number, ampV: number = 1): number {
  if (n === 0) return 0;
  if (n % 2 === 0) return 0;
  return (ampV * 2 * Math.sin((n * Math.PI) / 2)) / (n * Math.PI);
}

/**
 * Compute numerical complex Fourier series coefficients c_n for n = -maxHarmonic..+maxHarmonic
 * from one exact period of a sampled real signal.
 */
export function numericalFourierSeriesCoeffs(
  onePeriodSamples: Float64Array,
  maxHarmonic: number,
): FourierCoeff[] {
  const N = onePeriodSamples.length;
  const coeffs: FourierCoeff[] = [];
  for (let n = -maxHarmonic; n <= maxHarmonic; n++) {
    let reSum = 0;
    let imSum = 0;
    for (let k = 0; k < N; k++) {
      const ang = (-2 * Math.PI * n * k) / N;
      const xk = onePeriodSamples[k];
      reSum += xk * Math.cos(ang);
      imSum += xk * Math.sin(ang);
    }
    const re = reSum / N;
    const im = imSum / N;
    const mag = Math.hypot(re, im);
    coeffs.push({ n, re, im, mag, power: mag * mag });
  }
  return coeffs;
}

/**
 * Synthesize real waveform from complex Fourier series coefficients c_n:
 * x(t) = sum_n c_n * exp(j * 2 * pi * n * f0 * t).
 */
export function synthesizeFourierSeries(
  coeffs: FourierCoeff[],
  f0Hz: number,
  tSec: Float64Array,
): Float64Array {
  const out = new Float64Array(tSec.length);
  for (let i = 0; i < tSec.length; i++) {
    const t = tSec[i];
    let val = 0;
    for (let k = 0; k < coeffs.length; k++) {
      const c = coeffs[k];
      const ang = 2 * Math.PI * c.n * f0Hz * t;
      val += c.re * Math.cos(ang) - c.im * Math.sin(ang);
    }
    out[i] = val;
  }
  return out;
}

/**
 * Full Chapter 1 square wave (+/-ampV, 50% duty, even) Fourier series study:
 * returns coefficients, synthesized waveform, power fractions at N = 1, 3, 5, 7,
 * truncation error power, and Gibbs overshoot (% of the 2*ampV jump).
 */
export function squareWaveFourierStudy(
  maxHarmonic: number,
  f0Hz: number = 1000,
  fsHz: number = 200000,
  numPeriods: number = 2,
  ampV: number = 1,
): SquareWaveFourierResult {
  const nMax = Math.max(1, Math.floor(maxHarmonic));
  const durationSec = numPeriods / f0Hz;
  const nSamples = Math.max(256, Math.round(durationSec * fsHz));
  const tSec = createTimeAxisSec(nSamples, fsHz);
  const ideal = new Float64Array(nSamples);
  const synthesized = new Float64Array(nSamples);

  const coeffs: FourierCoeff[] = [];
  for (let n = -nMax; n <= nMax; n++) {
    const cn = squareWaveFourierCoeff(n, ampV);
    coeffs.push({ n, re: cn, im: 0, mag: Math.abs(cn), power: cn * cn });
  }

  // Fast cosine synthesis for even real series: x(t) = sum_{odd k=1..nMax} 2*c_k * cos(2*pi*k*f0*t)
  const oddHarmonics: Array<{ k: number; twoCk: number }> = [];
  for (let k = 1; k <= nMax; k += 2) {
    oddHarmonics.push({ k, twoCk: 2 * squareWaveFourierCoeff(k, ampV) });
  }

  let peakValueV = -Infinity;
  for (let i = 0; i < nSamples; i++) {
    const t = tSec[i];
    const phase = ((f0Hz * t) % 1 + 1) % 1;
    const centered = phase > 0.5 ? phase - 1 : phase;
    ideal[i] = Math.abs(centered) <= 0.25 ? ampV : -ampV;

    let v = 0;
    for (let h = 0; h < oddHarmonics.length; h++) {
      const { k, twoCk } = oddHarmonics[h];
      v += twoCk * Math.cos(2 * Math.PI * k * f0Hz * t);
    }
    synthesized[i] = v;
    if (v > peakValueV) peakValueV = v;
  }

  // Also check exact Gibbs peak near the jump at t = T/4 - delta on a fine local grid
  // so Gibbs overshoot is measured accurately even for large N (e.g. N=199)
  const fineSteps = Math.max(200, nMax * 8);
  const jumpT = 0.25 / f0Hz;
  const searchSpan = Math.min(0.24 / f0Hz, 3 / (nMax * f0Hz));
  for (let s = 0; s <= fineSteps; s++) {
    const t = jumpT - (s / fineSteps) * searchSpan;
    let v = 0;
    for (let h = 0; h < oddHarmonics.length; h++) {
      const { k, twoCk } = oddHarmonics[h];
      v += twoCk * Math.cos(2 * Math.PI * k * f0Hz * t);
    }
    if (v > peakValueV) peakValueV = v;
  }

  const totalPower = ampV * ampV; // Parseval power of +/-ampV square wave
  const jumpHeight = 2 * ampV;
  const gibbsOvershootPct = Math.max(0, ((peakValueV - ampV) / jumpHeight) * 100);

  const checkHarmonics = [1, 3, 5, 7];
  const powerFractionByHarmonic = checkHarmonics.map((hMax) => {
    let p = 0;
    for (let k = 1; k <= hMax; k += 2) {
      const ck = squareWaveFourierCoeff(k, ampV);
      p += 2 * ck * ck; // +k and -k
    }
    return {
      harmonic: hMax,
      fractionPct: (p / totalPower) * 100,
      omittedPower: Math.max(0, totalPower - p),
    };
  });

  let capturedPower = 0;
  for (let k = 1; k <= nMax; k += 2) {
    const ck = squareWaveFourierCoeff(k, ampV);
    capturedPower += 2 * ck * ck;
  }

  return {
    maxHarmonic: nMax,
    f0Hz,
    tSec,
    ideal,
    synthesized,
    coeffs,
    powerFractionByHarmonic,
    capturedPowerFractionPct: (capturedPower / totalPower) * 100,
    truncationErrorPower: Math.max(0, totalPower - capturedPower),
    gibbsOvershootPct,
    peakValueV,
  };
}

// --- Hilbert Transform, Analytic Signal, Complex Envelope ---

/**
 * Discrete Hilbert transform via FFT: H(f) = -j * sgn(f).
 * Exact for periodic power-of-2 sequences; zero-pads non-power-of-2 inputs and truncates back.
 * Satisfies H{cos} = sin, H{sin} = -cos, H{H{x}} = -x, <x, x_hat> = 0, E(x_hat) = E(x) (zero-mean).
 */
export function hilbertTransform(x: Float64Array): Float64Array {
  const nOrig = x.length;
  const nFft = nextPowerOf2(nOrig);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(x);

  fftInPlace(re, im, false);

  const half = nFft >> 1;
  // DC (0) and Nyquist (half): sgn(0) = 0
  re[0] = 0;
  im[0] = 0;
  re[half] = 0;
  im[half] = 0;

  // Positive frequencies (1..half-1): multiply by -j => (a + jb)*(-j) = b - j*a
  for (let k = 1; k < half; k++) {
    const r = re[k];
    const m = im[k];
    re[k] = m;
    im[k] = -r;
  }

  // Negative frequencies (half+1..nFft-1): multiply by +j => (a + jb)*(+j) = -b + j*a
  for (let k = half + 1; k < nFft; k++) {
    const r = re[k];
    const m = im[k];
    re[k] = -m;
    im[k] = r;
  }

  fftInPlace(re, im, true);
  return re.slice(0, nOrig);
}

export interface AnalyticSignalResult {
  re: Float64Array; // x(t)
  im: Float64Array; // x_hat(t)
  envelope: Float64Array; // |x+(t)|
  phaseRad: Float64Array; // unwrapped angle(x+(t))
  negFreqEnergyRatio: number; // fraction of FFT energy at negative frequencies (should be ~0)
}

/**
 * Compute analytic signal x+(t) = x(t) + j * x_hat(t) using exact one-sided FFT scaling:
 * X+(f) = 2 * X(f) * u(f).
 */
export function analyticSignal(x: Float64Array): AnalyticSignalResult {
  const nOrig = x.length;
  const nFft = nextPowerOf2(nOrig);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(x);

  fftInPlace(re, im, false);

  const half = nFft >> 1;
  // Keep DC (0) and Nyquist (half) unchanged; double positive bins; zero negative bins
  for (let k = 1; k < half; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  for (let k = half + 1; k < nFft; k++) {
    re[k] = 0;
    im[k] = 0;
  }

  fftInPlace(re, im, true);

  const outRe = re.slice(0, nOrig);
  const outIm = im.slice(0, nOrig);
  const envelope = new Float64Array(nOrig);
  const phaseRad = new Float64Array(nOrig);

  for (let i = 0; i < nOrig; i++) {
    envelope[i] = Math.hypot(outRe[i], outIm[i]);
    phaseRad[i] = Math.atan2(outIm[i], outRe[i]);
  }

  // Verify one-sidedness on the returned analytic signal via FFT
  const checkFft = fft(outRe, outIm);
  const checkHalf = checkFft.re.length >> 1;
  let posE = 0;
  let negE = 0;
  for (let k = 1; k < checkHalf; k++) {
    posE += checkFft.re[k] * checkFft.re[k] + checkFft.im[k] * checkFft.im[k];
  }
  for (let k = checkHalf + 1; k < checkFft.re.length; k++) {
    negE += checkFft.re[k] * checkFft.re[k] + checkFft.im[k] * checkFft.im[k];
  }
  const negFreqEnergyRatio = posE + negE > 0 ? negE / (posE + negE) : 0;

  return {
    re: outRe,
    im: outIm,
    envelope,
    phaseRad,
    negFreqEnergyRatio,
  };
}

export interface ComplexEnvelopeResult {
  i: Float64Array;
  q: Float64Array;
  envelope: Float64Array;
  phaseRad: Float64Array;
  tSec: Float64Array;
  passbandEnergy: number;
  halfComplexEnvelopeEnergy: number;
}

/**
 * Extract complex envelope x_tilde(t) = x+(t) * exp(-j * 2*pi*fc*t) = x_I(t) + j*x_Q(t).
 */
export function complexEnvelope(
  x: Float64Array,
  fsHz: number,
  fcHz: number,
): ComplexEnvelopeResult {
  const analytic = analyticSignal(x);
  const n = x.length;
  const tSec = createTimeAxisSec(n, fsHz);
  const iArr = new Float64Array(n);
  const qArr = new Float64Array(n);
  const envelope = new Float64Array(n);
  const phaseRad = new Float64Array(n);

  let passbandEnergy = 0;
  let envEnergy = 0;
  const dt = 1 / fsHz;

  for (let k = 0; k < n; k++) {
    const ang = -2 * Math.PI * fcHz * tSec[k];
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const xr = analytic.re[k];
    const xi = analytic.im[k];
    const iv = xr * c - xi * s;
    const qv = xr * s + xi * c;
    iArr[k] = iv;
    qArr[k] = qv;
    envelope[k] = Math.hypot(iv, qv);
    phaseRad[k] = Math.atan2(qv, iv);
    passbandEnergy += x[k] * x[k] * dt;
    envEnergy += (iv * iv + qv * qv) * dt;
  }

  return {
    i: iArr,
    q: qArr,
    envelope,
    phaseRad,
    tSec,
    passbandEnergy,
    halfComplexEnvelopeEnergy: 0.5 * envEnergy,
  };
}

/** Reconstruct real passband signal x(t) = x_I(t)*cos(2*pi*fc*t) - x_Q(t)*sin(2*pi*fc*t). */
export function reconstructPassbandFromComplexEnvelope(
  iArr: Float64Array,
  qArr: Float64Array,
  fsHz: number,
  fcHz: number,
): Float64Array {
  const n = Math.min(iArr.length, qArr.length);
  const out = new Float64Array(n);
  const dt = 1 / fsHz;
  for (let k = 0; k < n; k++) {
    const ang = 2 * Math.PI * fcHz * k * dt;
    out[k] = iArr[k] * Math.cos(ang) - qArr[k] * Math.sin(ang);
  }
  return out;
}

/** Check Hilbert orthogonality <x, x_hat> = 0 and energy preservation E(x_hat) = E(x). */
export function checkHilbertOrthogonalityAndEnergy(x: Float64Array): {
  energyX: number;
  energyXHat: number;
  energyRatio: number;
  normalizedInnerProduct: number;
  doubleHilbertRmsError: number;
} {
  const xHat = hilbertTransform(x);
  const xHatHat = hilbertTransform(xHat);

  let eX = 0;
  let eH = 0;
  let dot = 0;
  let errSq = 0;

  for (let i = 0; i < x.length; i++) {
    eX += x[i] * x[i];
    eH += xHat[i] * xHat[i];
    dot += x[i] * xHat[i];
    const d = xHatHat[i] + x[i]; // H{H{x}} should equal -x
    errSq += d * d;
  }

  const normalizedInnerProduct = eX > 0 && eH > 0 ? dot / Math.sqrt(eX * eH) : 0;
  const doubleHilbertRmsError = eX > 0 ? Math.sqrt(errSq / eX) : 0;

  return {
    energyX: eX,
    energyXHat: eH,
    energyRatio: eX > 0 ? eH / eX : 1,
    normalizedInnerProduct,
    doubleHilbertRmsError,
  };
}

/**
 * Bedrosian theorem check:
 * H{m(t) * cos(2*pi*fc*t)} === m(t) * sin(2*pi*fc*t) when band of m(t) < fc.
 * Evaluates normalized RMS error over the central 80% window to avoid boundary ringing.
 */
export function checkBedrosianTheorem(
  m: Float64Array,
  fsHz: number,
  fcHz: number,
): {
  relativeRmsError: number;
  hilbertModulated: Float64Array;
  expectedModulated: Float64Array;
} {
  const n = m.length;
  const dt = 1 / fsHz;
  const modulated = new Float64Array(n);
  const expected = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const ang = 2 * Math.PI * fcHz * i * dt;
    modulated[i] = m[i] * Math.cos(ang);
    expected[i] = m[i] * Math.sin(ang);
  }

  const hMod = hilbertTransform(modulated);
  const start = Math.floor(n * 0.1);
  const end = Math.ceil(n * 0.9);
  let errSq = 0;
  let refSq = 0;
  for (let i = start; i < end; i++) {
    const diff = hMod[i] - expected[i];
    errSq += diff * diff;
    refSq += expected[i] * expected[i];
  }

  return {
    relativeRmsError: refSq > 0 ? Math.sqrt(errSq / refSq) : 0,
    hilbertModulated: hMod,
    expectedModulated: expected,
  };
}

/**
 * Rayleigh's energy theorem check:
 * E_time = integral |x(t)|^2 dt  vs  E_freq = integral |X(f)|^2 df.
 */
export function rayleighEnergyCheck(
  x: Float64Array,
  fsHz: number,
): {
  energyTimeV2s: number;
  energyFreqV2s: number;
  relativeDiffPct: number;
} {
  const dt = 1 / fsHz;
  let energyTimeV2s = 0;
  for (let i = 0; i < x.length; i++) {
    energyTimeV2s += x[i] * x[i] * dt;
  }

  const nFft = nextPowerOf2(x.length);
  const { re, im } = fft(x);
  const df = fsHz / nFft;
  let energyFreqV2s = 0;
  for (let k = 0; k < nFft; k++) {
    const xr = re[k] * dt;
    const xi = im[k] * dt;
    energyFreqV2s += (xr * xr + xi * xi) * df;
  }

  const relativeDiffPct =
    energyTimeV2s > 0
      ? (Math.abs(energyFreqV2s - energyTimeV2s) / energyTimeV2s) * 100
      : 0;

  return { energyTimeV2s, energyFreqV2s, relativeDiffPct };
}

/** Verify inverse FFT preserves time-domain signal (re-exported helper for transforms). */
export function roundTripFftError(x: Float64Array): number {
  const { re, im } = fft(x);
  const inv = ifft(re, im);
  let maxErr = 0;
  for (let i = 0; i < x.length; i++) {
    maxErr = Math.max(maxErr, Math.abs(inv.re[i] - x[i]));
  }
  return maxErr;
}
