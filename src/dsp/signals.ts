/**
 * Pure deterministic signal and noise generators for ECEG-3174.
 * All frequencies are in Hz, times in seconds, amplitudes in Volts.
 */

import { sinc } from './math';
import type { InputParams, SampledSignal } from './types';

/** Mulberry32 deterministic PRNG returning uniform [0, 1). */
export function createPrng(seed: number): () => number {
  let a = seed >>> 0;
  return function nextRandom(): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generate Gaussian white noise N(meanV, sigmaV^2) via Box-Muller with deterministic seed. */
export function generateGaussianNoise(
  nSamples: number,
  meanV: number = 0,
  sigmaV: number = 1,
  seed: number = 1337,
): Float64Array {
  const rand = createPrng(seed);
  const out = new Float64Array(nSamples);
  let i = 0;
  while (i < nSamples) {
    let u1 = rand();
    while (u1 <= 1e-12) u1 = rand();
    const u2 = rand();
    const mag = Math.sqrt(-2.0 * Math.log(u1));
    const z0 = mag * Math.cos(2 * Math.PI * u2);
    const z1 = mag * Math.sin(2 * Math.PI * u2);
    out[i++] = meanV + sigmaV * z0;
    if (i < nSamples) {
      out[i++] = meanV + sigmaV * z1;
    }
  }
  return out;
}

/** Build a time vector tSec = [0, 1/fs, 2/fs, ..., (N-1)/fs]. */
export function createTimeAxisSec(nSamples: number, fsHz: number): Float64Array {
  const tSec = new Float64Array(nSamples);
  const dtSec = 1 / fsHz;
  for (let i = 0; i < nSamples; i++) {
    tSec[i] = i * dtSec;
  }
  return tSec;
}

/**
 * Generate an analytical input waveform according to InputParams.
 * - 'sine': A * cos(2*pi*f1*t) + dcOffsetV (matches course tone convention)
 * - 'triangle': symmetric triangle wave in [-A, +A] + dcOffsetV
 * - 'square': even-symmetric square wave (+/-A) with configurable duty cycle (50% => exact course even square wave) + dcOffsetV
 * - 'pulse_train': unipolar rectangular pulse train (0 to +A) with configurable duty cycle + dcOffsetV
 * - 'two_tone': A1*cos(2*pi*f1*t) + A2*sin(2*pi*f2*t) + dcOffsetV (reproduces test vector A5 directly)
 */
export function generateInputSignal(params: InputParams): SampledSignal {
  const nSamples = Math.max(16, Math.round(params.durationSec * params.fsHz));
  const tSec = createTimeAxisSec(nSamples, params.fsHz);
  const samples = new Float64Array(nSamples);
  const { signalType, f1Hz, ampV, dcOffsetV, dutyCycle, f2Hz, amp2V } = params;
  const clampedDuty = Math.min(0.95, Math.max(0.05, dutyCycle));

  for (let i = 0; i < nSamples; i++) {
    const t = tSec[i];
    let val = 0;

    switch (signalType) {
      case 'sine': {
        val = ampV * Math.cos(2 * Math.PI * f1Hz * t);
        break;
      }
      case 'triangle': {
        // Cosine-aligned triangle wave: peak +A at t=0, -A at T/2, zero mean
        const phase = ((f1Hz * t) % 1 + 1) % 1;
        val = ampV * (1 - 4 * Math.abs(phase - 0.5));
        // Shift by 0.5 so peak is at phase=0:
        const shifted = ((phase + 0.5) % 1);
        val = ampV * (1 - 4 * Math.abs(shifted - 0.5));
        break;
      }
      case 'square': {
        // Even-symmetric square wave centered at t=0:
        // high (+A) for |phase_centered| < duty/2, low (-A) otherwise.
        // At duty = 0.5, matches course x(t) = (4/pi)[cos(2pi f0 t) - (1/3)cos(6pi f0 t) + ...]
        const phase = ((f1Hz * t) % 1 + 1) % 1;
        const centered = phase > 0.5 ? phase - 1 : phase;
        val = Math.abs(centered) <= clampedDuty / 2 ? ampV : -ampV;
        break;
      }
      case 'pulse_train': {
        // Unipolar periodic rectangular pulse train in [0, +A]
        const phase = ((f1Hz * t) % 1 + 1) % 1;
        const centered = phase > 0.5 ? phase - 1 : phase;
        val = Math.abs(centered) <= clampedDuty / 2 ? ampV : 0;
        break;
      }
      case 'two_tone': {
        val =
          ampV * Math.cos(2 * Math.PI * f1Hz * t) +
          amp2V * Math.sin(2 * Math.PI * f2Hz * t);
        break;
      }
      default: {
        val = 0;
        break;
      }
    }

    samples[i] = val + dcOffsetV;
  }

  return {
    samples,
    tSec,
    fsHz: params.fsHz,
    name: `m(t) [${signalType}]`,
    unit: 'V',
  };
}

/** Rectangular pulse A * rect((t - centerTSec) / tauSec). */
export function generateRectPulse(
  nSamples: number,
  fsHz: number,
  tauSec: number,
  ampV: number = 1,
  centerTSec?: number,
): SampledSignal {
  const tSec = createTimeAxisSec(nSamples, fsHz);
  const center = centerTSec ?? (nSamples / 2) / fsHz;
  const samples = new Float64Array(nSamples);
  const halfTau = tauSec / 2;
  for (let i = 0; i < nSamples; i++) {
    const dt = Math.abs(tSec[i] - center);
    if (dt < halfTau) samples[i] = ampV;
    else if (Math.abs(dt - halfTau) < 1e-15) samples[i] = 0.5 * ampV;
  }
  return { samples, tSec, fsHz, name: 'rect(t/tau)', unit: 'V' };
}

/** Sinc pulse A * sinc(2 * wHz * (t - centerTSec)) (matches F3 when ampV = 1). */
export function generateSincPulse(
  nSamples: number,
  fsHz: number,
  wHz: number,
  ampV: number = 1,
  centerTSec?: number,
): SampledSignal {
  const tSec = createTimeAxisSec(nSamples, fsHz);
  const center = centerTSec ?? (nSamples / 2) / fsHz;
  const samples = new Float64Array(nSamples);
  for (let i = 0; i < nSamples; i++) {
    samples[i] = ampV * sinc(2 * wHz * (tSec[i] - center));
  }
  return { samples, tSec, fsHz, name: 'sinc(2Wt)', unit: 'V' };
}

/** Triangle pulse A * tri((t - centerTSec) / tauSec), support |t - c| <= tauSec. */
export function generateTrianglePulse(
  nSamples: number,
  fsHz: number,
  tauSec: number,
  ampV: number = 1,
  centerTSec?: number,
): SampledSignal {
  const tSec = createTimeAxisSec(nSamples, fsHz);
  const center = centerTSec ?? (nSamples / 2) / fsHz;
  const samples = new Float64Array(nSamples);
  for (let i = 0; i < nSamples; i++) {
    const u = Math.abs(tSec[i] - center) / tauSec;
    samples[i] = u < 1 ? ampV * (1 - u) : 0;
  }
  return { samples, tSec, fsHz, name: 'tri(t/tau)', unit: 'V' };
}

/** Causal decaying exponential A * exp(-a * t) * u(t). */
export function generateExponentialPulse(
  nSamples: number,
  fsHz: number,
  aPerSec: number,
  ampV: number = 1,
): SampledSignal {
  const tSec = createTimeAxisSec(nSamples, fsHz);
  const samples = new Float64Array(nSamples);
  for (let i = 0; i < nSamples; i++) {
    samples[i] = ampV * Math.exp(-aPerSec * tSec[i]);
  }
  return { samples, tSec, fsHz, name: 'exp(-at)u(t)', unit: 'V' };
}

/** Gaussian pulse A * exp(-pi * ((t - centerTSec) / scaleSec)^2). */
export function generateGaussianPulse(
  nSamples: number,
  fsHz: number,
  scaleSec: number,
  ampV: number = 1,
  centerTSec?: number,
): SampledSignal {
  const tSec = createTimeAxisSec(nSamples, fsHz);
  const center = centerTSec ?? (nSamples / 2) / fsHz;
  const samples = new Float64Array(nSamples);
  for (let i = 0; i < nSamples; i++) {
    const u = (tSec[i] - center) / scaleSec;
    samples[i] = ampV * Math.exp(-Math.PI * u * u);
  }
  return { samples, tSec, fsHz, name: 'exp(-pi t^2)', unit: 'V' };
}

/** Random-phase sinusoid A * cos(2*pi*f0*t + thetaRad) for WSS autocorrelation test (F6). */
export function generateRandomPhaseSinusoid(
  nSamples: number,
  fsHz: number,
  f0Hz: number,
  ampV: number,
  thetaRad: number,
): SampledSignal {
  const tSec = createTimeAxisSec(nSamples, fsHz);
  const samples = new Float64Array(nSamples);
  for (let i = 0; i < nSamples; i++) {
    samples[i] = ampV * Math.cos(2 * Math.PI * f0Hz * tSec[i] + thetaRad);
  }
  return { samples, tSec, fsHz, name: 'A cos(2pi f0 t + theta)', unit: 'V' };
}

/**
 * Estimate highest significant frequency W_est (Hz) of the configured analytical input
 * for early assumption checks (aliasing and fc >> W).
 */
export function estimateInputBandwidthHz(params: InputParams): number {
  switch (params.signalType) {
    case 'sine':
      return params.f1Hz;
    case 'two_tone':
      return Math.max(params.f1Hz, params.f2Hz);
    case 'triangle':
      // Dominant harmonics up to 5th harmonic (99%+ power)
      return 5 * params.f1Hz;
    case 'square':
    case 'pulse_train':
      // Significant harmonics up to 7th harmonic (95% power for 50% square wave)
      return 7 * params.f1Hz;
    case 'audio':
      return Math.min(4000, params.fsHz / 4);
    case 'video':
      return Math.min(4000, params.fsHz / 4);
  }
}
