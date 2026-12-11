/**
 * Pure TypeScript Step 2 Chunk 2 DSP Engine (S2-03 Bessel, S2-04 Narrowband FM/PM, S2-05 Bandwidth):
 * - Exact Bessel functions J_n(beta) via Miller's backward recurrence (accurate to <1e-13)
 * - Small-beta approximation Jn(beta) ~ (beta/2)^n / n! (WARN-BESSEL-LABEL: slide mislabels as "large beta")
 * - Carrier-null root finder for J0(beta) = 0 (2.405, 5.520, 8.654)
 * - Exact N98 (98% Bessel power) vs floor(beta) + 1 comparison table
 * - Indirect Narrowband FM/PM generator (integrator -> x Ac sin -> subtract from Ac cos) vs exact
 * - Measured 98% occupied power bandwidth vs Carson's rule BT = 2(Df + W)
 * - FM vs PM bandwidth vs fm sweep (B7) with narrowband (2 fm) and wideband (2 Df / 2 beta_p fm) limits
 * - Multitone B6 analyzer, FM broadcast band efficiency (B10), square-wave (FSK-like) & two-tone intermod spectra
 *
 * Pure DSP: zero DOM / React / window dependencies.
 * All frequencies in Hz, times in seconds, voltages in Volts, power in Watts (1 ohm load).
 */

import {
  cumulativeTrapezoidalIntegral,
  modulateAngle,
  type AngleModScheme,
} from './angleModulators';
import { computeSpectrum } from './fft';
import { computeSignalStats } from './math';
import { createTimeAxisSec } from './signals';
import { complexEnvelope } from './transforms';

export const J0_CARRIER_NULLS_THEORY = [2.404825557695773, 5.520078110286311, 8.653727912911013] as const;

/**
 * Compute Bessel function of the first kind J_n(x) for integer order n and real x.
 * Uses power series for very small |x| and Miller's downward recurrence with Neumann normalization
 * (J0 + 2 * sum_{k>=1} J_{2k} = 1) for general x, guaranteeing ~1e-13 accuracy for all practical beta.
 */
export function besselJ(n: number, x: number): number {
  const order = Math.round(n);
  if (order < 0) {
    const absVal = besselJ(-order, x);
    return (-order) % 2 === 0 ? absVal : -absVal;
  }
  if (x < 0) {
    const posVal = besselJ(order, -x);
    return order % 2 === 0 ? posVal : -posVal;
  }
  if (x === 0) {
    return order === 0 ? 1 : 0;
  }

  // Direct alternating power series is super-accurate and fast when x <= 2
  if (x <= 2.0) {
    const halfX = 0.5 * x;
    let term = 1.0;
    for (let k = 1; k <= order; k++) {
      term *= halfX / k;
    }
    let sum = term;
    const negHalfX2 = -halfX * halfX;
    for (let k = 1; k <= 40; k++) {
      term *= negHalfX2 / (k * (order + k));
      sum += term;
      if (Math.abs(term) <= 1e-16 * Math.abs(sum)) break;
    }
    return sum;
  }

  // Miller's downward recurrence for x > 2
  const mStart = Math.max(order, Math.ceil(x)) + Math.ceil(24 + 2.5 * Math.sqrt(x + order));
  const mEven = mStart % 2 === 0 ? mStart : mStart + 1;

  let jNext = 0.0;
  let jCurr = 1.0;
  let targetUnnorm = 0.0;
  let normSum = 0.0;
  const twoOverX = 2.0 / x;

  for (let k = mEven; k >= 1; k--) {
    const jPrev = twoOverX * k * jCurr - jNext;
    // Periodically rescale to prevent floating-point overflow for large order
    if (Math.abs(jPrev) > 1e100) {
      const s = 1e-100;
      jCurr *= s;
      jNext *= s;
      targetUnnorm *= s;
      normSum *= s;
      const jPrevScaled = jPrev * s;
      if (k - 1 === order) targetUnnorm = jPrevScaled;
      if ((k - 1) > 0 && (k - 1) % 2 === 0) normSum += 2.0 * jPrevScaled;
      else if (k - 1 === 0) normSum += jPrevScaled;
      jNext = jCurr;
      jCurr = jPrevScaled;
      continue;
    }
    if (k - 1 === order) {
      targetUnnorm = jPrev;
    }
    if (k - 1 > 0 && (k - 1) % 2 === 0) {
      normSum += 2.0 * jPrev;
    } else if (k - 1 === 0) {
      normSum += jPrev;
    }
    jNext = jCurr;
    jCurr = jPrev;
  }

  if (order === 0) targetUnnorm = jCurr;
  return normSum !== 0 ? targetUnnorm / normSum : 0;
}

/**
 * Small-beta leading-term Bessel approximation:
 * J_n(beta) ~ (beta/2)^n / n! for n >= 0, and (-1)^|n| * J_|n|(beta) for n < 0.
 * WARN-BESSEL-LABEL: Course slide mislabels this formula as "large beta"; it is valid ONLY for small beta (beta << 1).
 */
export function besselJSmallBetaApprox(n: number, beta: number): number {
  const order = Math.round(n);
  const absN = Math.abs(order);
  let val = 1.0;
  const halfBeta = 0.5 * beta;
  for (let k = 1; k <= absN; k++) {
    val *= halfBeta / k;
  }
  if (order < 0 && absN % 2 !== 0) {
    val = -val;
  }
  return val;
}

/**
 * Numerically locate the first `count` positive zeros of J0(beta) = 0 using bracketed bisection.
 */
export function findJ0Zeros(count: number = 3): number[] {
  const roots: number[] = [];
  let prevB = 0.0;
  let prevVal = besselJ(0, prevB);
  const step = 0.1;

  for (let b = step; b < 50 && roots.length < count; b += step) {
    const val = besselJ(0, b);
    if (prevVal * val <= 0) {
      let lo = prevB;
      let hi = b;
      let fLo = prevVal;
      for (let iter = 0; iter < 60; iter++) {
        const mid = 0.5 * (lo + hi);
        const fMid = besselJ(0, mid);
        if (fLo * fMid <= 0) {
          hi = mid;
        } else {
          lo = mid;
          fLo = fMid;
        }
      }
      roots.push(0.5 * (lo + hi));
    }
    prevB = b;
    prevVal = val;
  }
  return roots;
}

export interface BesselSpectralLine {
  n: number;
  freqHz: number;
  jnExact: number;
  jnSmallBeta: number;
  ampOneSidedV: number;
  ampTwoSidedV: number;
  smallBetaAmpOneSidedV: number;
  powerWatt: number;
  powerPct: number;
}

export interface BesselExplorerSummary {
  beta: number;
  acV: number;
  fcHz: number;
  fmHz: number;
  psTheoryWatt: number;
  sumJnSquared: number;
  carrierAmpV: number;
  carrierPowerPct: number;
  n98Exact: number;
  nFloorPlus1: number;
  btN98Hz: number;
  btCarsonHz: number;
  powerInsideN98Pct: number;
  powerInsideCarsonPct: number;
  lines: BesselSpectralLine[];
}

/**
 * Compute exact Bessel tone spectrum, cumulative power, sum(Jn^2), N98, and small-beta comparison.
 */
export function computeBesselSpectrum(
  beta: number,
  acV: number,
  fcHz: number,
  fmHz: number,
  maxOrderOverride?: number,
): BesselExplorerSummary {
  const b = Math.max(0, beta);
  const psTheory = 0.5 * acV * acV;
  const maxN = maxOrderOverride ?? Math.max(8, Math.ceil(b + 8));

  let sumJnSq = 0;
  let cumPowerFrac = 0;
  let n98Exact = 0;
  let foundN98 = false;

  const j0 = besselJ(0, b);
  sumJnSq += j0 * j0;
  cumPowerFrac = j0 * j0;
  if (cumPowerFrac >= 0.98) {
    n98Exact = 0;
    foundN98 = true;
  }

  const jArr = new Float64Array(maxN + 1);
  jArr[0] = j0;
  for (let n = 1; n <= maxN; n++) {
    const jn = besselJ(n, b);
    jArr[n] = jn;
    sumJnSq += 2 * jn * jn;
    cumPowerFrac += 2 * jn * jn;
    if (!foundN98 && cumPowerFrac >= 0.98) {
      n98Exact = n;
      foundN98 = true;
    }
  }
  if (!foundN98) n98Exact = maxN;

  const nFloorPlus1 = Math.floor(b) + 1;
  let powerInsideN98 = jArr[0] * jArr[0];
  for (let n = 1; n <= Math.min(n98Exact, maxN); n++) {
    powerInsideN98 += 2 * jArr[n] * jArr[n];
  }
  let powerInsideCarson = jArr[0] * jArr[0];
  for (let n = 1; n <= Math.min(nFloorPlus1, maxN); n++) {
    powerInsideCarson += 2 * jArr[n] * jArr[n];
  }

  const lines: BesselSpectralLine[] = [];
  for (let n = -maxN; n <= maxN; n++) {
    const absN = Math.abs(n);
    const sign = n < 0 && absN % 2 !== 0 ? -1 : 1;
    const jn = sign * jArr[absN];
    const jnSmall = besselJSmallBetaApprox(n, b);
    const amp1 = acV * Math.abs(jn);
    const pLine = 0.5 * amp1 * amp1;
    lines.push({
      n,
      freqHz: fcHz + n * fmHz,
      jnExact: jn,
      jnSmallBeta: jnSmall,
      ampOneSidedV: amp1,
      ampTwoSidedV: 0.5 * amp1,
      smallBetaAmpOneSidedV: acV * Math.abs(jnSmall),
      powerWatt: pLine,
      powerPct: psTheory > 1e-18 ? (pLine / psTheory) * 100 : 0,
    });
  }

  return {
    beta: b,
    acV,
    fcHz,
    fmHz,
    psTheoryWatt: psTheory,
    sumJnSquared: sumJnSq,
    carrierAmpV: acV * Math.abs(j0),
    carrierPowerPct: j0 * j0 * 100,
    n98Exact,
    nFloorPlus1,
    btN98Hz: 2 * n98Exact * fmHz,
    btCarsonHz: 2 * (b + 1) * fmHz,
    powerInsideN98Pct: powerInsideN98 * 100,
    powerInsideCarsonPct: powerInsideCarson * 100,
    lines,
  };
}

export interface N98TableRow {
  beta: number;
  n98Exact: number;
  nFloorPlus1: number;
  btN98OverFm: number;
  btCarsonOverFm: number;
  powerInN98Pct: number;
  sumJnSq: number;
}

/**
 * Exact N98 (smallest N holding >= 98% power) vs floor(beta) + 1 table (B5).
 */
export function computeN98Table(betas: number[] = [0.5, 1, 2, 5, 10]): N98TableRow[] {
  return betas.map((beta) => {
    const maxN = Math.max(25, Math.ceil(beta + 16));
    const j0 = besselJ(0, beta);
    let cum = j0 * j0;
    let n98 = 0;
    let found = cum >= 0.98;
    let powerAtN98 = cum;
    for (let n = 1; n <= maxN; n++) {
      const jn = besselJ(n, beta);
      cum += 2 * jn * jn;
      if (!found && cum >= 0.98) {
        n98 = n;
        powerAtN98 = cum;
        found = true;
      }
    }
    return {
      beta,
      n98Exact: n98,
      nFloorPlus1: Math.floor(beta) + 1,
      btN98OverFm: 2 * n98,
      btCarsonOverFm: 2 * (beta + 1),
      powerInN98Pct: powerAtN98 * 100,
      sumJnSq: cum,
    };
  });
}

// --- S2-04: Narrowband FM/PM Indirect Generator & Error vs Beta ---

export interface NarrowbandSweepPoint {
  beta: number;
  rmsErrorPct: number;
  envelopeRipplePct: number;
  maxEnvelopeV: number;
}

export interface NarrowbandComparisonResult {
  scheme: AngleModScheme;
  nbSamples: Float64Array;
  exactSamples: Float64Array;
  diffSamples: Float64Array;
  nbEnvelopeMag: Float64Array;
  exactEnvelopeMag: Float64Array;
  rmsErrorPct: number;
  nbEnvelopeRipplePct: number;
  nbPeakEnvelopeTheoryV: number;
  peakPhaseRad: number;
  isNarrowbandValid: boolean;
  errorSweep: NarrowbandSweepPoint[];
}

/**
 * S2-04 Indirect Narrowband FM/PM Generator vs Exact Angle Modulation:
 * Indirect NB block diagram:
 *   phi(t) = 2*pi*kf * integral(m) [FM]  or  kp * m(t) [PM]
 *   quadrature branch = phi(t) * Ac * sin(2*pi*fc*t)   (carrier via -90 deg phase shifter)
 *   s_NB(t) = Ac * cos(2*pi*fc*t) - Ac * phi(t) * sin(2*pi*fc*t)
 */
export function evaluateNarrowbandVsExact(
  m: Float64Array,
  fsHz: number,
  wHz: number,
  fFundamentalHz: number,
  acV: number,
  fcHz: number,
  scheme: AngleModScheme,
  kfHzPerV: number,
  kpRadPerV: number,
): NarrowbandComparisonResult {
  const n = m.length;
  const exactRes = modulateAngle(m, fsHz, wHz, fFundamentalHz, {
    scheme,
    acV,
    fcHz,
    kfValue: kfHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV,
  });

  // Indirect NB generator block diagram
  const phi =
    scheme === 'fm'
      ? (() => {
          const intM = cumulativeTrapezoidalIntegral(m, fsHz, true);
          const out = new Float64Array(n);
          const scale = 2 * Math.PI * kfHzPerV;
          for (let i = 0; i < n; i++) out[i] = scale * intM[i];
          return out;
        })()
      : (() => {
          const out = new Float64Array(n);
          for (let i = 0; i < n; i++) out[i] = kpRadPerV * m[i];
          return out;
        })();

  const nbSamples = new Float64Array(n);
  const diffSamples = new Float64Array(n);
  const nbEnvelopeMag = new Float64Array(n);
  const twoPiFcOverFs = (2 * Math.PI * fcHz) / fsHz;

  let errSq = 0;
  let refSq = 0;
  let peakPhi = 0;
  for (let i = 0; i < n; i++) {
    const wt = twoPiFcOverFs * i;
    const carrierI = acV * Math.cos(wt);
    const carrierQ = acV * Math.sin(wt); // -90 deg phase-shifted carrier
    const sNb = carrierI - phi[i] * carrierQ;
    nbSamples[i] = sNb;
    const d = sNb - exactRes.samples[i];
    diffSamples[i] = d;
    nbEnvelopeMag[i] = acV * Math.hypot(1, phi[i]);
    errSq += d * d;
    refSq += exactRes.samples[i] * exactRes.samples[i];
    const ap = Math.abs(phi[i]);
    if (ap > peakPhi) peakPhi = ap;
  }

  const rmsErrorPct = refSq > 1e-18 ? Math.sqrt(errSq / refSq) * 100 : 0;

  // Envelope ripple of NB approximation over interior 90%
  const i0 = Math.floor(n * 0.05);
  const i1 = Math.max(i0 + 1, Math.floor(n * 0.95));
  let meanEnv = 0;
  for (let i = i0; i < i1; i++) meanEnv += nbEnvelopeMag[i];
  meanEnv /= Math.max(1, i1 - i0);
  let varEnv = 0;
  for (let i = i0; i < i1; i++) {
    const d = nbEnvelopeMag[i] - meanEnv;
    varEnv += d * d;
  }
  const nbEnvelopeRipplePct = (Math.sqrt(varEnv / Math.max(1, i1 - i0)) / acV) * 100;

  // Error vs beta sweep on a clean tone to show approximation breakdown as beta grows beyond 0.3
  const sweepBetas = [0.05, 0.1, 0.2, 0.3, 0.5, 0.8, 1.0, 1.5, 2.0];
  const sweepN = 4096;
  const sweepFs = Math.max(160000, fcHz * 8);
  const sweepFm = Math.max(500, Math.min(2000, fFundamentalHz));
  const errorSweep: NarrowbandSweepPoint[] = sweepBetas.map((b) => {
    let eSq = 0;
    let rSq = 0;
    let eSum = 0;
    const envTmp = new Float64Array(sweepN);
    const wCarrier = (2 * Math.PI * fcHz) / sweepFs;
    const wMsg = (2 * Math.PI * sweepFm) / sweepFs;
    for (let i = 0; i < sweepN; i++) {
      const p = b * Math.sin(wMsg * i);
      const sEx = acV * Math.cos(wCarrier * i + p);
      const sNb = acV * Math.cos(wCarrier * i) - acV * p * Math.sin(wCarrier * i);
      const d = sNb - sEx;
      eSq += d * d;
      rSq += sEx * sEx;
      const em = acV * Math.hypot(1, p);
      envTmp[i] = em;
      eSum += em;
    }
    const eMean = eSum / sweepN;
    let eVar = 0;
    for (let i = 0; i < sweepN; i++) {
      const d = envTmp[i] - eMean;
      eVar += d * d;
    }
    return {
      beta: b,
      rmsErrorPct: rSq > 1e-18 ? Math.sqrt(eSq / rSq) * 100 : 0,
      envelopeRipplePct: (Math.sqrt(eVar / sweepN) / acV) * 100,
      maxEnvelopeV: acV * Math.hypot(1, b),
    };
  });

  return {
    scheme,
    nbSamples,
    exactSamples: exactRes.samples,
    diffSamples,
    nbEnvelopeMag,
    exactEnvelopeMag: exactRes.measuredEnvelopeMag,
    rmsErrorPct,
    nbEnvelopeRipplePct,
    nbPeakEnvelopeTheoryV: acV * Math.hypot(1, peakPhi),
    peakPhaseRad: peakPhi,
    isNarrowbandValid: peakPhi < 0.3,
    errorSweep,
  };
}

// --- S2-05: Carson, Measured 98% Power Bandwidth, B7 Sweep, B6 Multitone, B10 Efficiency ---

export interface CarsonResult {
  deltaFHz: number;
  wHz: number;
  deviationRatioD: number;
  carsonBwHz: number;
  narrowbandLimitHz: number;
  widebandFmLimitHz: number;
}

export function computeCarsonBandwidth(deltaFHz: number, wHz: number): CarsonResult {
  const df = Math.abs(deltaFHz);
  const w = Math.max(1e-9, Math.abs(wHz));
  return {
    deltaFHz: df,
    wHz: w,
    deviationRatioD: df / w,
    carsonBwHz: 2 * (df + w),
    narrowbandLimitHz: 2 * w,
    widebandFmLimitHz: 2 * df,
  };
}

export interface OccupiedBandwidthMeasurement {
  bw98Hz: number;
  bw99Hz: number;
  halfBw98Hz: number;
  powerInCarsonPct: number;
  totalPassbandPowerWatt: number;
}

/**
 * Measure the symmetric occupied 98% and 99% power bandwidth around fc directly from the FFT spectrum,
 * plus the exact fraction of passband power contained inside Carson's band [fc - BT/2, fc + BT/2].
 */
export function measureOccupiedBandwidth98(
  samples: Float64Array,
  fsHz: number,
  fcHz: number,
  carsonBwHz: number,
): OccupiedBandwidthMeasurement {
  const spec = computeSpectrum(samples, fsHz, {
    windowType: 'hann',
    oneSided: true,
    minFftSize: 32768,
    scaling: 'amplitude',
  });

  const nBins = spec.fHz.length;
  const binPower = new Float64Array(nBins);
  let totalPower = 0;
  for (let i = 0; i < nBins; i++) {
    // 1-sided peak amplitude A -> tone power A^2/2 (DC bin A^2)
    const p = i === 0 ? spec.magnitude[i] * spec.magnitude[i] : 0.5 * spec.magnitude[i] * spec.magnitude[i];
    binPower[i] = p;
    totalPower += p;
  }

  if (totalPower <= 1e-24) {
    return {
      bw98Hz: 0,
      bw99Hz: 0,
      halfBw98Hz: 0,
      powerInCarsonPct: 0,
      totalPassbandPowerWatt: 0,
    };
  }

  // Sort bins by distance |f - fc| ascending to accumulate symmetric band power around fc
  const indices = new Int32Array(nBins);
  for (let i = 0; i < nBins; i++) indices[i] = i;
  const sorted = Array.from(indices).sort(
    (a, b) => Math.abs(spec.fHz[a] - fcHz) - Math.abs(spec.fHz[b] - fcHz),
  );

  let cum = 0;
  let halfBw98 = 0;
  let halfBw99 = 0;
  let found98 = false;
  let found99 = false;
  let powerInCarson = 0;
  const halfCarson = 0.5 * carsonBwHz + spec.dfHz * 1.5;

  for (let k = 0; k < sorted.length; k++) {
    const idx = sorted[k];
    const dist = Math.abs(spec.fHz[idx] - fcHz);
    const p = binPower[idx];
    cum += p;
    if (dist <= halfCarson) powerInCarson += p;
    const frac = cum / totalPower;
    if (!found98 && frac >= 0.98) {
      halfBw98 = dist;
      found98 = true;
    }
    if (!found99 && frac >= 0.99) {
      halfBw99 = dist;
      found99 = true;
    }
  }

  return {
    bw98Hz: 2 * halfBw98,
    bw99Hz: 2 * halfBw99,
    halfBw98Hz: halfBw98,
    powerInCarsonPct: (powerInCarson / totalPower) * 100,
    totalPassbandPowerWatt: totalPower,
  };
}

export interface FmVsPmBandwidthSweepResult {
  fmKhz: Float64Array;
  fmCarsonKhz: Float64Array;
  pmCarsonKhz: Float64Array;
  nbLimitKhz: Float64Array;
  wbFmLimitKhz: Float64Array;
  wbPmLimitKhz: Float64Array;
  fmAtMinKhz: number;
  fmAtMaxKhz: number;
  pmAtMinKhz: number;
  pmAtMaxKhz: number;
}

/**
 * B7: FM vs PM Carson bandwidth vs modulating frequency fm (default: Df = 75 kHz fixed vs beta_p = 5 fixed, fm = 0.5..15 kHz).
 */
export function computeFmVsPmBandwidthSweep(
  fixedDfHz: number = 75000,
  fixedBetaP: number = 5.0,
  fmMinHz: number = 500,
  fmMaxHz: number = 15000,
  numPoints: number = 60,
): FmVsPmBandwidthSweepResult {
  const fmKhz = new Float64Array(numPoints);
  const fmCarsonKhz = new Float64Array(numPoints);
  const pmCarsonKhz = new Float64Array(numPoints);
  const nbLimitKhz = new Float64Array(numPoints);
  const wbFmLimitKhz = new Float64Array(numPoints);
  const wbPmLimitKhz = new Float64Array(numPoints);

  for (let i = 0; i < numPoints; i++) {
    const fm = fmMinHz + ((fmMaxHz - fmMinHz) * i) / Math.max(1, numPoints - 1);
    fmKhz[i] = fm / 1000;
    fmCarsonKhz[i] = (2 * (fixedDfHz + fm)) / 1000;
    pmCarsonKhz[i] = (2 * (fixedBetaP + 1) * fm) / 1000;
    nbLimitKhz[i] = (2 * fm) / 1000;
    wbFmLimitKhz[i] = (2 * fixedDfHz) / 1000;
    wbPmLimitKhz[i] = (2 * fixedBetaP * fm) / 1000;
  }

  return {
    fmKhz,
    fmCarsonKhz,
    pmCarsonKhz,
    nbLimitKhz,
    wbFmLimitKhz,
    wbPmLimitKhz,
    fmAtMinKhz: fmCarsonKhz[0],
    fmAtMaxKhz: fmCarsonKhz[numPoints - 1],
    pmAtMinKhz: pmCarsonKhz[0],
    pmAtMaxKhz: pmCarsonKhz[numPoints - 1],
  };
}

export interface FmBroadcastEfficiencyResult {
  numChannels: number;
  audioBandwidthHz: number;
  totalBandHz: number;
  efficiencyPct: number;
}

/**
 * B10: FM broadcast band spectral efficiency: numChannels * W / (fHigh - fLow).
 * Default: 103 channels * 15 kHz / (108.5 - 87.5 MHz) = 1.545 MHz / 21 MHz = 7.357% (~7.4%).
 */
export function computeFmBroadcastEfficiency(
  numChannels: number = 103,
  audioBandwidthHz: number = 15000,
  fLowHz: number = 87.5e6,
  fHighHz: number = 108.5e6,
): FmBroadcastEfficiencyResult {
  const totalBandHz = Math.max(1, fHighHz - fLowHz);
  const efficiencyPct = ((numChannels * audioBandwidthHz) / totalBandHz) * 100;
  return {
    numChannels,
    audioBandwidthHz,
    totalBandHz,
    efficiencyPct,
  };
}

export interface MultitoneB6Result {
  psMeasuredWatt: number;
  psTheoryWatt: number;
  maxPhaseMeasuredRad: number;
  maxPhaseTheoryRad: number;
  cosUAtPeak: number;
  deltaFMeasuredHz: number;
  deltaFTheoryHz: number;
  wHz: number;
  carsonBtHz: number;
  carsonBtX4FmHz: number;
  carsonBtX4PmHz: number;
  identityRmsDiff: number;
  envelopeRipplePct: number;
}

/**
 * B6: Multitone angle-modulated signal:
 * s(t) = 10 cos(2*pi*fc*t + 4 sin(1000*pi*t) * 2 sin(2000*pi*t))
 *      = 10 cos(2*pi*fc*t + 4 [cos(1000*pi*t) - cos(3000*pi*t)])
 * Simulated at scaled carrier fcSimHz (default 100 kHz, representing 1 MHz) with exact message frequencies 500 Hz & 1500 Hz.
 */
export function analyzeMultitoneB6(
  fsHz: number = 819200,
  n: number = 16384,
  fcSimHz: number = 100000,
): MultitoneB6Result {
  const acV = 10.0;
  const t = createTimeAxisSec(n, fsHz);
  const sProd = new Float64Array(n);
  const sSumDiff = new Float64Array(n);
  const phiArr = new Float64Array(n);
  const instFreqDevArr = new Float64Array(n);

  let maxPhiMeas = 0;
  let maxDfMeas = 0;
  let idErrSq = 0;

  for (let i = 0; i < n; i++) {
    const ti = t[i];
    const phiProd = 4 * Math.sin(1000 * Math.PI * ti) * (2 * Math.sin(2000 * Math.PI * ti));
    const phiSum = 4 * (Math.cos(1000 * Math.PI * ti) - Math.cos(3000 * Math.PI * ti));
    phiArr[i] = phiSum;
    // (1 / 2 pi) dphi/dt = -2000 sin(1000 pi t) + 6000 sin(3000 pi t)
    const dfInst = -2000 * Math.sin(1000 * Math.PI * ti) + 6000 * Math.sin(3000 * Math.PI * ti);
    instFreqDevArr[i] = dfInst;

    const wt = 2 * Math.PI * fcSimHz * ti;
    sProd[i] = acV * Math.cos(wt + phiProd);
    sSumDiff[i] = acV * Math.cos(wt + phiSum);

    const diff = sProd[i] - sSumDiff[i];
    idErrSq += diff * diff;
    if (Math.abs(phiSum) > maxPhiMeas) maxPhiMeas = Math.abs(phiSum);
    if (Math.abs(dfInst) > maxDfMeas) maxDfMeas = Math.abs(dfInst);
  }

  const stats = computeSignalStats(sProd);
  const ce = complexEnvelope(sProd, fsHz, fcSimHz);
  const i0 = Math.floor(n * 0.05);
  const i1 = Math.floor(n * 0.95);
  let eMean = 0;
  for (let i = i0; i < i1; i++) eMean += Math.hypot(ce.i[i], ce.q[i]);
  eMean /= Math.max(1, i1 - i0);
  let eVar = 0;
  for (let i = i0; i < i1; i++) {
    const d = Math.hypot(ce.i[i], ce.q[i]) - eMean;
    eVar += d * d;
  }

  const wHz = 1500;
  const deltaFTheoryHz = 8000;
  const carsonBtHz = 2 * (deltaFTheoryHz + wHz); // 19 kHz
  const wX4 = 4 * wHz; // 6 kHz
  const carsonBtX4FmHz = 2 * (deltaFTheoryHz + wX4); // 28 kHz (FM keeps Df = 8 kHz)
  const carsonBtX4PmHz = 2 * (4 * deltaFTheoryHz + wX4); // 76 kHz (PM quadruples Df to 32 kHz)

  return {
    psMeasuredWatt: stats.totalPowerWatt,
    psTheoryWatt: 0.5 * acV * acV,
    maxPhaseMeasuredRad: maxPhiMeas,
    maxPhaseTheoryRad: 32 / (3 * Math.sqrt(3)), // 6.15840287 rad at cos(1000 pi t) = 1/sqrt(3)
    cosUAtPeak: 1 / Math.sqrt(3),
    deltaFMeasuredHz: maxDfMeas,
    deltaFTheoryHz,
    wHz,
    carsonBtHz,
    carsonBtX4FmHz,
    carsonBtX4PmHz,
    identityRmsDiff: Math.sqrt(idErrSq / n),
    envelopeRipplePct: (Math.sqrt(eVar / Math.max(1, i1 - i0)) / acV) * 100,
  };
}

export interface SpecialMessageSpectraResult {
  square: {
    fKhz: Float64Array;
    magV: Float64Array;
    fcKhz: number;
    fMarkKhz: number;
    fSpaceKhz: number;
    carsonBwKhz: number;
    bw98Khz: number;
  };
  twoTone: {
    fKhz: Float64Array;
    magV: Float64Array;
    fcKhz: number;
    f1Hz: number;
    f2Hz: number;
    carsonBwKhz: number;
    bw98Khz: number;
    intermodMarkersKhz: Array<{ freqKhz: number; label: string }>;
  };
}

/**
 * S2-05 Special Message Spectra:
 * 1) Square-wave FM (FSK-like): carrier hops between fc - Df and fc + Df so power clusters around +/-Df.
 * 2) Two-tone FM: generates intermodulation lines at fc + n*f1 + k*f2.
 */
export function evaluateSpecialMessageSpectra(
  fcHz: number = 60000,
  acV: number = 2.0,
  deltaFHz: number = 6000,
): SpecialMessageSpectraResult {
  const fsHz = 819200;
  const n = 16384; // 20 ms, df = 50 Hz
  const t = createTimeAxisSec(n, fsHz);

  // 1) Square wave +/- 1 V at fm = 1 kHz -> FSK-like tones at fc +/- Df
  const fmSq = 1000;
  const mSq = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mSq[i] = Math.sin(2 * Math.PI * fmSq * t[i]) >= 0 ? 1 : -1;
  }
  const fmSqRes = modulateAngle(mSq, fsHz, fmSq, fmSq, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: deltaFHz,
    kfUnit: 'hz_per_v',
    kpRadPerV: 2.0,
  });
  const sqSpec = computeSpectrum(fmSqRes.samples, fsHz, {
    windowType: 'hann',
    oneSided: true,
    minFftSize: 32768,
    scaling: 'amplitude',
  });
  const sqOcc = measureOccupiedBandwidth98(fmSqRes.samples, fsHz, fcHz, fmSqRes.metrics.carsonBwHz);

  // 2) Two-tone message m = 0.5 cos(2 pi 1000 t) + 0.5 cos(2 pi 2500 t)
  const f1 = 1000;
  const f2 = 2500;
  const mTwo = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mTwo[i] = 0.5 * Math.cos(2 * Math.PI * f1 * t[i]) + 0.5 * Math.cos(2 * Math.PI * f2 * t[i]);
  }
  const fmTwoRes = modulateAngle(mTwo, fsHz, f2, f1, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: deltaFHz,
    kfUnit: 'hz_per_v',
    kpRadPerV: 2.0,
  });
  const twoSpec = computeSpectrum(fmTwoRes.samples, fsHz, {
    windowType: 'hann',
    oneSided: true,
    minFftSize: 32768,
    scaling: 'amplitude',
  });
  const twoOcc = measureOccupiedBandwidth98(fmTwoRes.samples, fsHz, fcHz, fmTwoRes.metrics.carsonBwHz);

  const halfSpanHz = Math.max(deltaFHz * 2.4, 15000);
  const cropSpec = (spec: ReturnType<typeof computeSpectrum>) => {
    const fArr: number[] = [];
    const mArr: number[] = [];
    for (let i = 0; i < spec.fHz.length; i++) {
      const f = spec.fHz[i];
      if (f >= Math.max(0, fcHz - halfSpanHz) && f <= fcHz + halfSpanHz) {
        fArr.push(f / 1000);
        mArr.push(spec.magnitude[i]);
      }
    }
    return { fKhz: new Float64Array(fArr), magV: new Float64Array(mArr) };
  };

  const sqCropped = cropSpec(sqSpec);
  const twoCropped = cropSpec(twoSpec);

  return {
    square: {
      fKhz: sqCropped.fKhz,
      magV: sqCropped.magV,
      fcKhz: fcHz / 1000,
      fMarkKhz: (fcHz + deltaFHz) / 1000,
      fSpaceKhz: (fcHz - deltaFHz) / 1000,
      carsonBwKhz: fmSqRes.metrics.carsonBwHz / 1000,
      bw98Khz: sqOcc.bw98Hz / 1000,
    },
    twoTone: {
      fKhz: twoCropped.fKhz,
      magV: twoCropped.magV,
      fcKhz: fcHz / 1000,
      f1Hz: f1,
      f2Hz: f2,
      carsonBwKhz: fmTwoRes.metrics.carsonBwHz / 1000,
      bw98Khz: twoOcc.bw98Hz / 1000,
      intermodMarkersKhz: [
        { freqKhz: (fcHz - f1 - f2) / 1000, label: 'fc-f1-f2' },
        { freqKhz: (fcHz - (f2 - f1)) / 1000, label: 'fc-(f2-f1)' },
        { freqKhz: fcHz / 1000, label: 'fc' },
        { freqKhz: (fcHz + (f2 - f1)) / 1000, label: 'fc+f2-f1' },
        { freqKhz: (fcHz + f1 + f2) / 1000, label: 'fc+f1+f2' },
      ],
    },
  };
}
