/**
 * Pure mathematical and course-formula utilities for ECEG-3174.
 * Strictly uses frequency f in Hz (never angular frequency omega).
 */

import {
  BOLTZMANN_J_PER_K,
  DB_FLOOR,
  SPEED_OF_LIGHT_MPS,
  T0_KELVIN,
} from './constants';
import type { Complex, SignalStats } from './types';

// --- Complex arithmetic ---

export function cAdd(a: Complex, b: Complex): Complex {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: Complex, b: Complex): Complex {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: Complex, b: Complex): Complex {
  return {
    re: a.re * b.re - a.im * b.im,
    im: a.re * b.im + a.im * b.re,
  };
}

export function cDiv(a: Complex, b: Complex): Complex {
  const denom = b.re * b.re + b.im * b.im;
  if (denom === 0) return { re: NaN, im: NaN };
  return {
    re: (a.re * b.re + a.im * b.im) / denom,
    im: (a.im * b.re - a.re * b.im) / denom,
  };
}

export function cConj(a: Complex): Complex {
  return { re: a.re, im: -a.im };
}

export function cAbs(a: Complex): number {
  return Math.hypot(a.re, a.im);
}

export function cAbs2(a: Complex): number {
  return a.re * a.re + a.im * a.im;
}

export function cArg(a: Complex): number {
  return Math.atan2(a.im, a.re);
}

export function cExpJ(thetaRad: number): Complex {
  return { re: Math.cos(thetaRad), im: Math.sin(thetaRad) };
}

// --- Special functions ---

/** Normalized sinc(x) = sin(pi * x) / (pi * x), with sinc(0) = 1. */
export function sinc(x: number): number {
  if (Math.abs(x) < 1e-12) return 1;
  const px = Math.PI * x;
  return Math.sin(px) / px;
}

/**
 * Complementary error function erfc(x) using Abramowitz & Stegun 7.1.26
 * rational approximation (max error < 1.5e-7) with exact symmetry.
 */
export function erfc(x: number): number {
  if (x === 0) return 1;
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  // Numerical Recipes Chebyshev fitting (max error < 1.2e-7)
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t *
                                  (1.48851587 +
                                    t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? ans : 2 - ans;
}

/** Gaussian Q-function: Q(x) = 0.5 * erfc(x / sqrt(2)). */
export function qFunc(x: number): number {
  return 0.5 * erfc(x / Math.SQRT2);
}

// --- Power-of-two helpers ---

export function isPowerOf2(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

export function nextPowerOf2(n: number): number {
  if (n <= 1) return 1;
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

// --- Decibel & power unit conversions (Chapter 1 & 4) ---

export function powerRatioToDb(ratio: number, floorDb: number = DB_FLOOR): number {
  if (ratio <= 0 || !Number.isFinite(ratio)) return floorDb;
  return Math.max(floorDb, 10 * Math.log10(ratio));
}

export function dbToPowerRatio(db: number): number {
  return Math.pow(10, db / 10);
}

export function amplitudeRatioToDb(ratio: number, floorDb: number = DB_FLOOR): number {
  if (ratio <= 0 || !Number.isFinite(ratio)) return floorDb;
  return Math.max(floorDb, 20 * Math.log10(ratio));
}

export function dbToAmplitudeRatio(db: number): number {
  return Math.pow(10, db / 20);
}

export function wattsToDbw(pWatt: number): number {
  return 10 * Math.log10(pWatt);
}

export function dbwToWatts(pDbw: number): number {
  return Math.pow(10, pDbw / 10);
}

export function wattsToDbm(pWatt: number): number {
  return 10 * Math.log10(pWatt * 1000);
}

export function dbmToWatts(pDbm: number): number {
  return Math.pow(10, (pDbm - 30) / 10);
}

export function dbmToDbw(pDbm: number): number {
  return pDbm - 30;
}

export function dbwToDbm(pDbw: number): number {
  return pDbw + 30;
}

// --- Course formulas (Chapters 1, 2, 4) ---

/** Shannon-Hartley AWGN capacity: C = B * log2(1 + SNR_linear) in bit/s. */
export function shannonCapacityBps(bHz: number, snrLinear: number): number {
  if (bHz <= 0 || snrLinear < 0) return 0;
  return bHz * Math.log2(1 + snrLinear);
}

/** Nyquist signalling limit: 2 * B pulses/s through bandwidth B. */
export function nyquistSignallingPulsesPerSec(bHz: number): number {
  return 2 * bHz;
}

export interface FriisStageLinear {
  gainLinear: number;
  noiseFactorLinear: number;
}

export interface FriisStageDb {
  gainDb: number;
  nfDb: number;
}

/**
 * Friis cascade noise factor (STRICTLY LINEAR values inside the formula):
 * F = F1 + (F2 - 1)/G1 + (F3 - 1)/(G1 * G2) + ...
 */
export function friisCascadeLinear(stages: FriisStageLinear[]): {
  fTotalLinear: number;
  nfTotalDb: number;
} {
  if (stages.length === 0) return { fTotalLinear: 1, nfTotalDb: 0 };
  let fTotalLinear = stages[0].noiseFactorLinear;
  let cumulativeGainLinear = stages[0].gainLinear;
  for (let i = 1; i < stages.length; i++) {
    fTotalLinear += (stages[i].noiseFactorLinear - 1) / cumulativeGainLinear;
    cumulativeGainLinear *= stages[i].gainLinear;
  }
  return {
    fTotalLinear,
    nfTotalDb: 10 * Math.log10(fTotalLinear),
  };
}

/** Convenience wrapper converting dB stages to linear before applying Friis formula. */
export function friisCascadeFromDb(stagesDb: FriisStageDb[]): {
  fTotalLinear: number;
  nfTotalDb: number;
} {
  return friisCascadeLinear(
    stagesDb.map((s) => ({
      gainLinear: dbToPowerRatio(s.gainDb),
      noiseFactorLinear: dbToPowerRatio(s.nfDb),
    })),
  );
}

/** Thermal noise power P_N = k * T * B in Watts. */
export function thermalNoisePowerWatt(bHz: number, tempKelvin: number = T0_KELVIN): number {
  return BOLTZMANN_J_PER_K * tempKelvin * bHz;
}

/** Quarter-wave antenna length: L = c / (4 * f) in meters. */
export function quarterWaveAntennaM(fHz: number): number {
  if (fHz <= 0) return Infinity;
  return SPEED_OF_LIGHT_MPS / (4 * fHz);
}

/** Cable loss L = alpha (dB/m) * length (m). */
export function cableLossDb(alphaDbPerM: number, lengthM: number): number {
  return alphaDbPerM * lengthM;
}

/** Single-stage amplifier output power and SNR (Chapter 4 N5). */
export function amplifierStage(
  pInDbw: number,
  snrInDb: number,
  gainDb: number,
  nfDb: number,
): { pOutDbw: number; snrOutDb: number } {
  return {
    pOutDbw: pInDbw + gainDb,
    snrOutDb: snrInDb - nfDb,
  };
}

/** Complex baseband sampling rate saving vs passband sampling (F11). */
export function basebandSavingAnalysis(fcHz: number, bandwidthHz: number): {
  fUpperHz: number;
  passbandMinFsHz: number;
  complexBasebandFsHz: number;
  realValuesBasebandPerSec: number;
  savingFactor: number;
} {
  const fUpperHz = fcHz + bandwidthHz / 2;
  const passbandMinFsHz = 2 * fUpperHz;
  const complexBasebandFsHz = bandwidthHz;
  const realValuesBasebandPerSec = 2 * bandwidthHz;
  const savingFactor = passbandMinFsHz / realValuesBasebandPerSec;
  return {
    fUpperHz,
    passbandMinFsHz,
    complexBasebandFsHz,
    realValuesBasebandPerSec,
    savingFactor,
  };
}

/** Superheterodyne frequencies (high-side injection, A15): f_LO = f_c + f_IF, f_im = f_c + 2*f_IF. */
export function superhetFrequencies(
  fcHz: number,
  fIfHz: number,
): { fLoHz: number; fImageHz: number } {
  return {
    fLoHz: fcHz + fIfHz,
    fImageHz: fcHz + 2 * fIfHz,
  };
}

/** Compute time-domain signal statistics (mean, DC/AC/total power at 1 ohm, RMS, peak). */
export function computeSignalStats(samples: Float64Array): SignalStats {
  const n = samples.length;
  if (n === 0) {
    return {
      meanV: 0,
      dcPowerWatt: 0,
      acVarianceV2: 0,
      totalPowerWatt: 0,
      rmsV: 0,
      peakAbsV: 0,
      minV: 0,
      maxV: 0,
    };
  }
  let sum = 0;
  let sumSq = 0;
  let minV = samples[0];
  let maxV = samples[0];
  let peakAbsV = Math.abs(samples[0]);

  for (let i = 0; i < n; i++) {
    const v = samples[i];
    sum += v;
    sumSq += v * v;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    const av = Math.abs(v);
    if (av > peakAbsV) peakAbsV = av;
  }

  const meanV = sum / n;
  const totalPowerWatt = sumSq / n;
  const dcPowerWatt = meanV * meanV;
  const acVarianceV2 = Math.max(0, totalPowerWatt - dcPowerWatt);
  const rmsV = Math.sqrt(totalPowerWatt);

  return {
    meanV,
    dcPowerWatt,
    acVarianceV2,
    totalPowerWatt,
    rmsV,
    peakAbsV,
    minV,
    maxV,
  };
}

/** Relative percent difference: 100 * |actual - expected| / |expected|. */
export function relativeErrorPct(actual: number, expected: number): number {
  if (expected === 0) return Math.abs(actual) * 100;
  return (Math.abs(actual - expected) / Math.abs(expected)) * 100;
}
