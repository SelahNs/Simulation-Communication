/**
 * Pure DSP filters and LTI channel analysis for ECEG-3174:
 * - Windowed-sinc FIR LPF/BPF + convolution
 * - Ideal zero-phase FFT LPF/BPF
 * - RC low-pass filter (exact frequency response, FFT filter, causal IIR filter)
 * - Two-path echo channel h(t) = delta(t) + a*delta(t - T0)
 * - Phase unwrapping, group delay tau_g, phase delay tau_p, distortionless check
 */

import { DB_FLOOR } from './constants';
import { fftInPlace } from './fft';
import { amplitudeRatioToDb, nextPowerOf2, sinc } from './math';
import type { WindowType } from './types';
import { createWindow } from './windows';

// --- Windowed-Sinc FIR Filters ---

/** Design linear-phase windowed-sinc FIR low-pass filter normalized to unity DC gain. */
export function designFirLowpass(
  numTaps: number,
  cutoffHz: number,
  fsHz: number,
  windowType: WindowType = 'hamming',
): Float64Array {
  const taps = numTaps % 2 === 0 ? numTaps + 1 : numTaps;
  const h = new Float64Array(taps);
  const m = (taps - 1) / 2;
  const fcNorm = Math.min(0.499, Math.max(1e-6, cutoffHz / fsHz));
  const w = createWindow(windowType, taps);

  let sum = 0;
  for (let n = 0; n < taps; n++) {
    const k = n - m;
    const val = 2 * fcNorm * sinc(2 * fcNorm * k) * w[n];
    h[n] = val;
    sum += val;
  }

  if (Math.abs(sum) > 1e-12) {
    for (let n = 0; n < taps; n++) h[n] /= sum;
  }
  return h;
}

/** Design linear-phase windowed-sinc FIR band-pass filter normalized to unity gain at center frequency. */
export function designFirBandpass(
  numTaps: number,
  fLowHz: number,
  fHighHz: number,
  fsHz: number,
  windowType: WindowType = 'hamming',
): Float64Array {
  const taps = numTaps % 2 === 0 ? numTaps + 1 : numTaps;
  const hLow = designFirLowpass(taps, fLowHz, fsHz, windowType);
  const hHigh = designFirLowpass(taps, fHighHz, fsHz, windowType);
  const h = new Float64Array(taps);
  for (let n = 0; n < taps; n++) {
    h[n] = hHigh[n] - hLow[n];
  }

  // Normalize gain at center frequency fCenter = (fLow + fHigh)/2
  const fCenterHz = 0.5 * (fLowHz + fHighHz);
  let re = 0;
  let im = 0;
  for (let n = 0; n < taps; n++) {
    const ang = (-2 * Math.PI * fCenterHz * n) / fsHz;
    re += h[n] * Math.cos(ang);
    im += h[n] * Math.sin(ang);
  }
  const centerMag = Math.hypot(re, im);
  if (centerMag > 1e-12) {
    for (let n = 0; n < taps; n++) h[n] /= centerMag;
  }
  return h;
}

/**
 * Apply FIR filter h to x.
 * When zeroPhaseAligned = true (default), shifts output by (h.length - 1)/2 so linear-phase
 * group delay is removed and output aligns sample-for-sample with input.
 */
export function convolveFir(
  x: Float64Array,
  h: Float64Array,
  zeroPhaseAligned: boolean = true,
): Float64Array {
  const n = x.length;
  const m = h.length;
  const out = new Float64Array(n);
  const offset = zeroPhaseAligned ? Math.floor((m - 1) / 2) : 0;

  for (let i = 0; i < n; i++) {
    let acc = 0;
    const base = i + offset;
    for (let k = 0; k < m; k++) {
      const idx = base - k;
      if (idx >= 0 && idx < n) {
        acc += x[idx] * h[k];
      }
    }
    out[i] = acc;
  }
  return out;
}

// --- Ideal FFT-Domain Filters (Zero-Phase) ---

/** Apply an arbitrary frequency-domain transfer function H(f) to real signal x via zero-padded FFT. */
export function applyTransferFunctionFft(
  x: Float64Array,
  fsHz: number,
  evalH: (fHz: number) => { re: number; im: number },
  zeroPadFactor: number = 1,
): Float64Array {
  const nOrig = x.length;
  const nFft = nextPowerOf2(Math.max(nOrig * zeroPadFactor, nOrig));
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(x);

  fftInPlace(re, im, false);

  const half = nFft >> 1;
  const df = fsHz / nFft;
  for (let k = 0; k < nFft; k++) {
    const fHz = k <= half ? k * df : (k - nFft) * df;
    const hk = evalH(fHz);
    const xr = re[k];
    const xi = im[k];
    re[k] = xr * hk.re - xi * hk.im;
    im[k] = xr * hk.im + xi * hk.re;
  }

  fftInPlace(re, im, true);
  return re.slice(0, nOrig);
}

/** Ideal brick-wall zero-phase low-pass filter: H(f) = 1 for |f| <= cutoffHz, else 0. */
export function idealLowpassFft(
  x: Float64Array,
  fsHz: number,
  cutoffHz: number,
): Float64Array {
  return applyTransferFunctionFft(x, fsHz, (fHz) =>
    Math.abs(fHz) <= cutoffHz ? { re: 1, im: 0 } : { re: 0, im: 0 },
  );
}

/** Ideal brick-wall zero-phase band-pass filter: H(f) = 1 for fLowHz <= |f| <= fHighHz. */
export function idealBandpassFft(
  x: Float64Array,
  fsHz: number,
  fLowHz: number,
  fHighHz: number,
): Float64Array {
  return applyTransferFunctionFft(x, fsHz, (fHz) => {
    const af = Math.abs(fHz);
    return af >= fLowHz && af <= fHighHz ? { re: 1, im: 0 } : { re: 0, im: 0 };
  });
}

// --- Phase Unwrapping, Group Delay, Phase Delay, Distortionless Check ---

export function unwrapPhase(phaseRad: Float64Array): Float64Array {
  const n = phaseRad.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  out[0] = phaseRad[0];
  let offset = 0;
  for (let i = 1; i < n; i++) {
    let diff = phaseRad[i] - phaseRad[i - 1];
    while (diff > Math.PI) {
      offset -= 2 * Math.PI;
      diff -= 2 * Math.PI;
    }
    while (diff < -Math.PI) {
      offset += 2 * Math.PI;
      diff += 2 * Math.PI;
    }
    out[i] = phaseRad[i] + offset;
  }
  return out;
}

/**
 * Compute group delay tau_g = -(1 / (2*pi)) * d(theta)/df
 * and phase delay tau_p = -theta / (2*pi*f) from unwrapped phase over fHz.
 */
export function computeGroupAndPhaseDelay(
  fHz: Float64Array,
  phaseRad: Float64Array,
): {
  unwrappedPhaseRad: Float64Array;
  groupDelaySec: Float64Array;
  phaseDelaySec: Float64Array;
} {
  const n = fHz.length;
  const unwrapped = unwrapPhase(phaseRad);
  const groupDelaySec = new Float64Array(n);
  const phaseDelaySec = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let dThetaDf = 0;
    if (i === 0 && n > 1) {
      dThetaDf = (unwrapped[1] - unwrapped[0]) / (fHz[1] - fHz[0] || 1);
    } else if (i === n - 1 && n > 1) {
      dThetaDf = (unwrapped[n - 1] - unwrapped[n - 2]) / (fHz[n - 1] - fHz[n - 2] || 1);
    } else if (n > 2) {
      dThetaDf = (unwrapped[i + 1] - unwrapped[i - 1]) / (fHz[i + 1] - fHz[i - 1] || 1);
    }
    groupDelaySec[i] = -dThetaDf / (2 * Math.PI);

    if (Math.abs(fHz[i]) > 1e-9) {
      phaseDelaySec[i] = -unwrapped[i] / (2 * Math.PI * fHz[i]);
    } else {
      phaseDelaySec[i] = groupDelaySec[i];
    }
  }

  return { unwrappedPhaseRad: unwrapped, groupDelaySec, phaseDelaySec };
}

export interface DistortionlessCheckResult {
  isDistortionless: boolean;
  magRippleDb: number;
  groupDelaySpreadSec: number;
  meanGain: number;
  meanGroupDelaySec: number;
}

/**
 * Evaluate whether an LTI channel satisfies the distortionless condition
 * H(f) = K * exp(-j*2*pi*f*td) over [bandMinHz, bandMaxHz].
 */
export function checkDistortionless(
  fHz: Float64Array,
  mag: Float64Array,
  groupDelaySec: Float64Array,
  bandMinHz: number,
  bandMaxHz: number,
  maxRippleDb: number = 0.5,
  maxDelayRelSpread: number = 0.05,
): DistortionlessCheckResult {
  let minMag = Infinity;
  let maxMag = -Infinity;
  let sumMag = 0;
  let minTau = Infinity;
  let maxTau = -Infinity;
  let sumTau = 0;
  let count = 0;

  for (let i = 0; i < fHz.length; i++) {
    if (fHz[i] >= bandMinHz && fHz[i] <= bandMaxHz) {
      const m = mag[i];
      const t = groupDelaySec[i];
      if (m < minMag) minMag = m;
      if (m > maxMag) maxMag = m;
      sumMag += m;
      if (t < minTau) minTau = t;
      if (t > maxTau) maxTau = t;
      sumTau += t;
      count++;
    }
  }

  if (count === 0) {
    return {
      isDistortionless: false,
      magRippleDb: 0,
      groupDelaySpreadSec: 0,
      meanGain: 0,
      meanGroupDelaySec: 0,
    };
  }

  const meanGain = sumMag / count;
  const meanGroupDelaySec = sumTau / count;
  const magRippleDb =
    minMag > 1e-12 ? 20 * Math.log10(maxMag / minMag) : Infinity;
  const groupDelaySpreadSec = maxTau - minTau;
  const delayTol = Math.max(1e-9, Math.abs(meanGroupDelaySec) * maxDelayRelSpread);

  return {
    isDistortionless: magRippleDb <= maxRippleDb && groupDelaySpreadSec <= delayTol,
    magRippleDb,
    groupDelaySpreadSec,
    meanGain,
    meanGroupDelaySec,
  };
}

// --- RC Low-Pass Filter ---

export interface RcLowpassResponse {
  fHz: Float64Array;
  re: Float64Array;
  im: Float64Array;
  mag: Float64Array;
  magDb: Float64Array;
  phaseRad: Float64Array;
  groupDelaySec: Float64Array;
  phaseDelaySec: Float64Array;
  f3dBHz: number;
  bnHz: number;
}

/**
 * Exact frequency response of first-order RC low-pass filter:
 * H(f) = 1 / (1 + j * 2*pi*f*RC), f_3dB = 1/(2*pi*RC), B_N = 1/(4*RC) = (pi/2)*f_3dB.
 */
export function rcLowpassFreqResponse(fHz: Float64Array, rcSec: number): RcLowpassResponse {
  const n = fHz.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const mag = new Float64Array(n);
  const magDb = new Float64Array(n);
  const phaseRad = new Float64Array(n);
  const groupDelaySec = new Float64Array(n);
  const phaseDelaySec = new Float64Array(n);

  const f3dBHz = 1 / (2 * Math.PI * rcSec);
  const bnHz = 1 / (4 * rcSec);

  for (let i = 0; i < n; i++) {
    const x = 2 * Math.PI * fHz[i] * rcSec;
    const denom = 1 + x * x;
    re[i] = 1 / denom;
    im[i] = -x / denom;
    const m = 1 / Math.sqrt(denom);
    mag[i] = m;
    magDb[i] = amplitudeRatioToDb(m, DB_FLOOR);
    const theta = -Math.atan(x);
    phaseRad[i] = theta;
    // Closed-form group delay: tau_g(f) = RC / (1 + (2*pi*f*RC)^2)
    groupDelaySec[i] = rcSec / denom;
    phaseDelaySec[i] = Math.abs(fHz[i]) > 1e-9 ? -theta / (2 * Math.PI * fHz[i]) : rcSec;
  }

  return { fHz, re, im, mag, magDb, phaseRad, groupDelaySec, phaseDelaySec, f3dBHz, bnHz };
}

/** Filter signal x through exact H(f) = 1 / (1 + j*2*pi*f*RC) in FFT domain. */
export function applyRcLowpassFft(
  x: Float64Array,
  fsHz: number,
  rcSec: number,
): Float64Array {
  return applyTransferFunctionFft(x, fsHz, (fHz) => {
    const u = 2 * Math.PI * fHz * rcSec;
    const denom = 1 + u * u;
    return { re: 1 / denom, im: -u / denom };
  });
}

/** Causal 1st-order bilinear IIR RC low-pass filter (for step/impulse time-domain response). */
export function applyRcLowpassIir(
  x: Float64Array,
  fsHz: number,
  rcSec: number,
): Float64Array {
  const n = x.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const dt = 1 / fsHz;
  // Exact zero-order-hold / exponential smoothing coefficient alpha = 1 - exp(-dt/RC)
  const alpha = 1 - Math.exp(-dt / Math.max(1e-12, rcSec));
  out[0] = alpha * x[0];
  for (let i = 1; i < n; i++) {
    out[i] = out[i - 1] + alpha * (x[i] - out[i - 1]);
  }
  return out;
}

// --- Two-Path Echo Channel ---

export interface EchoChannelResponse {
  fHz: Float64Array;
  re: Float64Array;
  im: Float64Array;
  mag: Float64Array;
  magDb: Float64Array;
  phaseRad: Float64Array;
  groupDelaySec: Float64Array;
  phaseDelaySec: Float64Array;
  maxMag: number;
  minMag: number;
  rippleDb: number;
  notchSpacingHz: number;
}

/**
 * Exact two-path echo channel h(t) = delta(t) + a * delta(t - T0):
 * H(f) = 1 + a * exp(-j*2*pi*f*T0)
 * |H(f)|^2 = 1 + a^2 + 2*a*cos(2*pi*f*T0)
 * ripple = 20*log10((1 + |a|)/(1 - |a|)), notch spacing = 1 / T0.
 */
export function echoChannelFreqResponse(
  fHz: Float64Array,
  a: number,
  t0Sec: number,
): EchoChannelResponse {
  const n = fHz.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const mag = new Float64Array(n);
  const magDb = new Float64Array(n);
  const phaseRad = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const ang = -2 * Math.PI * fHz[i] * t0Sec;
    const hr = 1 + a * Math.cos(ang);
    const hi = a * Math.sin(ang);
    const m = Math.hypot(hr, hi);
    re[i] = hr;
    im[i] = hi;
    mag[i] = m;
    magDb[i] = amplitudeRatioToDb(m, DB_FLOOR);
    phaseRad[i] = Math.atan2(hi, hr);
  }

  const { unwrappedPhaseRad, groupDelaySec, phaseDelaySec } = computeGroupAndPhaseDelay(
    fHz,
    phaseRad,
  );
  const absA = Math.abs(a);
  const maxMag = 1 + absA;
  const minMag = Math.abs(1 - absA);
  const rippleDb = minMag > 1e-12 ? 20 * Math.log10(maxMag / minMag) : Infinity;
  const notchSpacingHz = t0Sec > 0 ? 1 / t0Sec : Infinity;

  return {
    fHz,
    re,
    im,
    mag,
    magDb,
    phaseRad: unwrappedPhaseRad,
    groupDelaySec,
    phaseDelaySec,
    maxMag,
    minMag,
    rippleDb,
    notchSpacingHz,
  };
}

/** Apply two-path echo channel y(t) = x(t) + a * x(t - T0) using FFT fractional delay. */
export function applyEchoChannel(
  x: Float64Array,
  fsHz: number,
  a: number,
  t0Sec: number,
): Float64Array {
  const delaySamples = t0Sec * fsHz;
  const nearestInt = Math.round(delaySamples);
  if (Math.abs(delaySamples - nearestInt) < 1e-6 && nearestInt >= 0) {
    const out = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) {
      out[i] = x[i] + (i >= nearestInt ? a * x[i - nearestInt] : 0);
    }
    return out;
  }
  return applyTransferFunctionFft(x, fsHz, (fHz) => {
    const ang = -2 * Math.PI * fHz * t0Sec;
    return { re: 1 + a * Math.cos(ang), im: a * Math.sin(ang) };
  });
}
