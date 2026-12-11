/**
 * Step 2 Chunk 3 (S2-06): FM/PM Generation DSP Engine
 * Pure TypeScript, zero DOM/React dependencies.
 *
 * Implements:
 *  1. Direct VCO FM with varactor nonlinearity (c2, c3) & carrier drift (2 kHz tolerance)
 *  2. PLL-stabilised direct FM (divide-by-N, crystal reference, message added AFTER loop filter,
 *     loop bandwidth vs message frequency transfer & discrete-time closed-loop simulation)
 *  3. Armstrong indirect FM designer (exact B8 96 MHz preset + legacy beta1=0.02@15kHz case +
 *     arbitrary parameter solver, arctan phase distortion sweep, scaled passband multiplier/mixer
 *     harmonic-selection simulation, phase noise +20 log10 N formula & simulation for B9)
 *  4. Saturated Class C/E/F PA AM-to-PM demo comparing constant-envelope FM vs varying-envelope AM
 */

import { computeSpectrum } from './fft';
import { idealBandpassFft } from './filters';
import { generateGaussianNoise } from './signals';
import { analyticSignal } from './transforms';

const TWO_PI = 2 * Math.PI;

// ============================================================================
// 1. DIRECT VCO WITH VARACTOR NONLINEARITY & DRIFT
// ============================================================================

export interface DirectVcoParams {
  fcHz: number;
  kfHzPerV: number;
  fmHz: number;
  amV: number;
  acV: number;
  /** Quadratic varactor nonlinearity coefficient (1/V). */
  varactorC2: number;
  /** Cubic varactor nonlinearity coefficient (1/V^2). */
  varactorC3: number;
  /** Open-loop thermal/supply carrier drift (Hz). */
  driftHz: number;
  fsHz: number;
  numSamples: number;
}

export interface DirectVcoResult {
  tMs: Float64Array;
  fiIdealOffsetHz: Float64Array;
  fiVcoOffsetHz: Float64Array;
  /** Tuning characteristic v in [-Am, +Am] -> delta_f (Hz). */
  vGrid: Float64Array;
  fIdealCurveHz: Float64Array;
  fVcoCurveHz: Float64Array;
  /** Measured metrics from simulated fi_vco(t). */
  meanCarrierShiftHz: number;
  thermalDriftHz: number;
  rectificationShiftHz: number;
  peakDevIdealHz: number;
  peakDevVcoHz: number;
  h1Hz: number;
  h2Hz: number;
  h3Hz: number;
  h2Dbc: number;
  h3Dbc: number;
  thdPct: number;
  exceedsBroadcastDrift2kHz: boolean;
  warningText: string | null;
}

export function simulateDirectVco(params: DirectVcoParams): DirectVcoResult {
  const {
    kfHzPerV,
    fmHz,
    amV,
    varactorC2,
    varactorC3,
    driftHz,
    fsHz,
    numSamples,
  } = params;

  const tMs = new Float64Array(numSamples);
  const fiIdealOffsetHz = new Float64Array(numSamples);
  const fiVcoOffsetHz = new Float64Array(numSamples);

  let sumVco = 0;
  let peakIdeal = 0;
  let peakVco = 0;

  for (let i = 0; i < numSamples; i++) {
    const t = i / fsHz;
    tMs[i] = t * 1000;
    const m = amV * Math.cos(TWO_PI * fmHz * t);
    const fiIdeal = kfHzPerV * m;
    const fiVco = driftHz + kfHzPerV * (m + varactorC2 * m * m + varactorC3 * m * m * m);
    fiIdealOffsetHz[i] = fiIdeal;
    fiVcoOffsetHz[i] = fiVco;
    sumVco += fiVco;
    if (Math.abs(fiIdeal) > peakIdeal) peakIdeal = Math.abs(fiIdeal);
    if (Math.abs(fiVco - driftHz) > peakVco) peakVco = Math.abs(fiVco - driftHz);
  }

  const meanCarrierShiftHz = sumVco / numSamples;
  const rectificationShiftHz = meanCarrierShiftHz - driftHz;

  // Coherent harmonic extraction over an integer number of message cycles
  const cycles = Math.max(1, Math.floor((numSamples / fsHz) * fmHz));
  const evalLen = Math.min(numSamples, Math.round((cycles * fsHz) / fmHz));

  const measureHarmonic = (k: number): number => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < evalLen; i++) {
      const t = i / fsHz;
      const val = fiVcoOffsetHz[i] - meanCarrierShiftHz;
      const angle = TWO_PI * k * fmHz * t;
      re += val * Math.cos(angle);
      im -= val * Math.sin(angle);
    }
    return (2 / evalLen) * Math.hypot(re, im);
  };

  const h1Hz = measureHarmonic(1);
  const h2Hz = measureHarmonic(2);
  const h3Hz = measureHarmonic(3);
  const h2Dbc = h1Hz > 1e-12 ? 20 * Math.log10(Math.max(h2Hz, 1e-12) / h1Hz) : -120;
  const h3Dbc = h1Hz > 1e-12 ? 20 * Math.log10(Math.max(h3Hz, 1e-12) / h1Hz) : -120;
  const thdPct = h1Hz > 1e-12 ? (Math.hypot(h2Hz, h3Hz) / h1Hz) * 100 : 0;

  // VCO tuning curve v in [-Am, +Am]
  const nGrid = 101;
  const vGrid = new Float64Array(nGrid);
  const fIdealCurveHz = new Float64Array(nGrid);
  const fVcoCurveHz = new Float64Array(nGrid);
  const vMax = Math.max(0.5, amV);
  for (let i = 0; i < nGrid; i++) {
    const v = -vMax + (2 * vMax * i) / (nGrid - 1);
    vGrid[i] = v;
    fIdealCurveHz[i] = kfHzPerV * v;
    fVcoCurveHz[i] = driftHz + kfHzPerV * (v + varactorC2 * v * v + varactorC3 * v * v * v);
  }

  const exceedsBroadcastDrift2kHz = Math.abs(meanCarrierShiftHz) > 2000;
  let warningText: string | null = null;
  if (exceedsBroadcastDrift2kHz) {
    warningText = `WARN-DIRECT-VCO-DRIFT: Carrier centre shifted by ${meanCarrierShiftHz.toFixed(0)} Hz (exceeds +/-2000 Hz FM broadcast stability tolerance). Stabilise with a PLL or use Armstrong crystal generation.`;
  } else if (thdPct > 3.0) {
    warningText = `WARN-VCO-NONLIN: Varactor nonlinearity produces ${thdPct.toFixed(2)}% frequency-deviation THD (2nd=${h2Dbc.toFixed(1)} dBc, 3rd=${h3Dbc.toFixed(1)} dBc).`;
  }

  return {
    tMs,
    fiIdealOffsetHz,
    fiVcoOffsetHz,
    vGrid,
    fIdealCurveHz,
    fVcoCurveHz,
    meanCarrierShiftHz,
    thermalDriftHz: driftHz,
    rectificationShiftHz,
    peakDevIdealHz: peakIdeal,
    peakDevVcoHz: peakVco,
    h1Hz,
    h2Hz,
    h3Hz,
    h2Dbc,
    h3Dbc,
    thdPct,
    exceedsBroadcastDrift2kHz,
    warningText,
  };
}

// ============================================================================
// 2. PLL-STABILISED DIRECT FM
// ============================================================================

export interface PllStabilisedFmParams {
  /** Nominal VCO centre frequency (Hz), e.g. 96 MHz. */
  fcHz: number;
  /** Divide-by-N counter ratio, e.g. 960 -> crystal f_ref = 100 kHz. */
  divideByN: number;
  /** Closed-loop natural frequency f_loop (Hz); must be << lowest fm (e.g. 5 Hz vs 50 Hz). */
  loopBandwidthHz: number;
  /** Message tone frequency (Hz). */
  fmHz: number;
  /** Desired peak frequency deviation Df = kf * Am (Hz). */
  targetDfHz: number;
  /** Open-loop VCO thermal drift step (Hz) that the PLL must cancel. */
  vcoDriftHz: number;
  /** Damping ratio zeta (default 0.707). */
  dampingZeta?: number;
}

export interface PllStabilisedFmResult {
  fcHz: number;
  divideByN: number;
  crystalRefHz: number;
  loopBandwidthHz: number;
  fmHz: number;
  targetDfHz: number;
  vcoDriftHz: number;
  /** Frequency response sweep (log-spaced 0.5 Hz .. 20 kHz). */
  sweepFreqHz: Float64Array;
  sweepMsgMagDb: Float64Array;
  sweepLoopLpfMagDb: Float64Array;
  /** Closed-loop theoretical response at fmHz. */
  msgPassRatioTheory: number;
  msgPassDbTheory: number;
  /** Time-domain discrete PLL simulation (second-order Type-2 loop). */
  tMs: Float64Array;
  fiOpenLoopOffsetHz: Float64Array;
  fiPllLockedOffsetHz: Float64Array;
  /** Measured from steady-state half of simulated waveform. */
  residualDriftHz: number;
  driftRejectionDb: number;
  measuredDfHz: number;
  msgPassRatioMeasured: number;
  loopCancelsMessage: boolean;
  warningText: string | null;
}

export function simulatePllStabilisedDirectFm(
  params: PllStabilisedFmParams,
): PllStabilisedFmResult {
  const {
    fcHz,
    divideByN,
    loopBandwidthHz,
    fmHz,
    targetDfHz,
    vcoDriftHz,
    dampingZeta = 0.7071,
  } = params;

  const crystalRefHz = fcHz / Math.max(1, divideByN);
  const wn = TWO_PI * Math.max(0.2, loopBandwidthHz);

  // 2nd-order Type-2 PLL transfer functions:
  // Error / high-pass transfer (seen by message added AFTER loop filter AND by VCO drift):
  //   H_e(s) = s^2 / (s^2 + 2*zeta*wn*s + wn^2)
  // Closed-loop low-pass transfer (seen by reference / loop tracking):
  //   H_cl(s) = (2*zeta*wn*s + wn^2) / (s^2 + 2*zeta*wn*s + wn^2)
  const evalTransfer = (fHz: number): { msgMag: number; lpfMag: number } => {
    const r = fHz / Math.max(0.2, loopBandwidthHz);
    const r2 = r * r;
    const denomRe = 1 - r2;
    const denomIm = 2 * dampingZeta * r;
    const denomMag = Math.hypot(denomRe, denomIm);
    const msgMag = r2 / Math.max(denomMag, 1e-12);
    const lpfMag = Math.hypot(1, 2 * dampingZeta * r) / Math.max(denomMag, 1e-12);
    return { msgMag, lpfMag };
  };

  const nSweep = 160;
  const fMin = 0.5;
  const fMax = 20000;
  const sweepFreqHz = new Float64Array(nSweep);
  const sweepMsgMagDb = new Float64Array(nSweep);
  const sweepLoopLpfMagDb = new Float64Array(nSweep);
  for (let i = 0; i < nSweep; i++) {
    const frac = i / (nSweep - 1);
    const f = fMin * Math.pow(fMax / fMin, frac);
    sweepFreqHz[i] = f;
    const { msgMag, lpfMag } = evalTransfer(f);
    sweepMsgMagDb[i] = 20 * Math.log10(Math.max(msgMag, 1e-4));
    sweepLoopLpfMagDb[i] = 20 * Math.log10(Math.max(lpfMag, 1e-4));
  }

  const atFm = evalTransfer(fmHz);
  const msgPassRatioTheory = atFm.msgMag;
  const msgPassDbTheory = 20 * Math.log10(Math.max(msgPassRatioTheory, 1e-5));

  // Time-domain state-space simulation of Type-2 PLL frequency-error loop:
  // Let delta_f_out(t) = vcoDriftHz + targetDfHz * cos(2 pi fm t) - f_corr(t)
  // Phase error phi_e(t) = 2 pi * integral(delta_f_out(t)) dt
  // PI loop filter correction: f_corr(t) = (2*zeta*wn / 2pi)*phi_e + (wn^2 / 2pi)*integral(phi_e)
  // Choosing simulation horizon so both the loop transient and multiple message cycles settle cleanly.
  const tauLoop = 1 / Math.max(0.5, loopBandwidthHz);
  const tMsgCycles = 8 / Math.max(10, fmHz);
  const durationSec = Math.min(2.5, Math.max(5.0 * tauLoop, tMsgCycles, 0.08));
  const fsSim = Math.max(4000, Math.min(40000, Math.ceil(Math.max(fmHz * 40, loopBandwidthHz * 80))));
  const totalSteps = Math.min(60000, Math.max(2000, Math.round(durationSec * fsSim)));
  const dt = 1 / fsSim;

  // States: x1 = integral(delta_f_out) [cycles], x2 = integral(x1) [cycles*sec]
  // Then f_corr = 2*zeta*wn*x1 + wn^2*x2
  let x1 = 0;
  let x2 = 0;
  const kpLoop = 2 * dampingZeta * wn;
  const kiLoop = wn * wn;

  const plotLen = 600;
  const stride = Math.max(1, Math.floor(totalSteps / plotLen));
  const actualPlotLen = Math.ceil(totalSteps / stride);
  const tMs = new Float64Array(actualPlotLen);
  const fiOpenLoopOffsetHz = new Float64Array(actualPlotLen);
  const fiPllLockedOffsetHz = new Float64Array(actualPlotLen);

  // Steady-state measurement over last 35% of simulation (aligned to integer cycles of fm)
  const steadyStart = Math.floor(totalSteps * 0.65);
  const samplesPerCycle = fsSim / fmHz;
  const steadyCycles = Math.max(1, Math.floor((totalSteps - steadyStart) / samplesPerCycle));
  const measStart = Math.max(steadyStart, totalSteps - Math.round(steadyCycles * samplesPerCycle));
  const measLen = Math.max(1, totalSteps - measStart);

  let steadySum = 0;
  let cosAcc = 0;
  let sinAcc = 0;
  let plotIdx = 0;

  // RK2 (Heun) integration for numerical stability even at high wn
  for (let i = 0; i < totalSteps; i++) {
    const t = i * dt;
    const msgDf = targetDfHz * Math.cos(TWO_PI * fmHz * t);
    const openLoopDf = vcoDriftHz + msgDf;
    const fCorr = kpLoop * x1 + kiLoop * x2;
    const lockedDf = openLoopDf - fCorr;

    if (i % stride === 0 && plotIdx < actualPlotLen) {
      tMs[plotIdx] = t * 1000;
      fiOpenLoopOffsetHz[plotIdx] = openLoopDf;
      fiPllLockedOffsetHz[plotIdx] = lockedDf;
      plotIdx++;
    }

    if (i >= measStart) {
      steadySum += lockedDf;
      const angle = TWO_PI * fmHz * t;
      cosAcc += lockedDf * Math.cos(angle);
      sinAcc += lockedDf * Math.sin(angle);
    }

    // Predictor
    const dx1_1 = lockedDf;
    const dx2_1 = x1;
    const x1Pred = x1 + dt * dx1_1;
    const x2Pred = x2 + dt * dx2_1;

    const tNext = (i + 1) * dt;
    const openNext = vcoDriftHz + targetDfHz * Math.cos(TWO_PI * fmHz * tNext);
    const lockedNext = openNext - (kpLoop * x1Pred + kiLoop * x2Pred);
    const dx1_2 = lockedNext;
    const dx2_2 = x1Pred;

    x1 += 0.5 * dt * (dx1_1 + dx1_2);
    x2 += 0.5 * dt * (dx2_1 + dx2_2);
  }

  const residualDriftHz = steadySum / measLen;
  const measuredDfHz = (2 / measLen) * Math.hypot(cosAcc, sinAcc);
  const msgPassRatioMeasured = targetDfHz > 0 ? measuredDfHz / targetDfHz : 1;
  const driftRejectionDb =
    Math.abs(vcoDriftHz) > 1e-6
      ? 20 * Math.log10(Math.abs(vcoDriftHz) / Math.max(Math.abs(residualDriftHz), 1e-3))
      : 60;

  const loopCancelsMessage = msgPassRatioTheory < 0.85 || loopBandwidthHz >= fmHz * 0.5;
  const warningText = loopCancelsMessage
    ? `WARN-PLL-LOOP-BW: Loop bandwidth (${loopBandwidthHz.toFixed(1)} Hz) is too close to or above fm (${fmHz.toFixed(0)} Hz). The PLL mistakes low-frequency modulation for VCO drift and attenuates Df to ${(msgPassRatioMeasured * 100).toFixed(1)}% (${msgPassDbTheory.toFixed(1)} dB). Keep f_loop << lowest fm.`
    : null;

  return {
    fcHz,
    divideByN,
    crystalRefHz,
    loopBandwidthHz,
    fmHz,
    targetDfHz,
    vcoDriftHz,
    sweepFreqHz,
    sweepMsgMagDb,
    sweepLoopLpfMagDb,
    msgPassRatioTheory,
    msgPassDbTheory,
    tMs: tMs.subarray(0, plotIdx),
    fiOpenLoopOffsetHz: fiOpenLoopOffsetHz.subarray(0, plotIdx),
    fiPllLockedOffsetHz: fiPllLockedOffsetHz.subarray(0, plotIdx),
    residualDriftHz,
    driftRejectionDb,
    measuredDfHz,
    msgPassRatioMeasured,
    loopCancelsMessage,
    warningText,
  };
}

// ============================================================================
// 3. ARMSTRONG INDIRECT FM DESIGNER (B8 & B9)
// ============================================================================

export interface ArmstrongDesignInput {
  /** Crystal oscillator carrier frequency f1 (Hz). Default B8: 200 kHz. */
  f1Hz: number;
  /** Narrowband modulation index beta1 specified at lowest fm. Default B8: 0.2. */
  beta1AtLowestFm: number;
  /** Lowest message frequency fm_low (Hz). Default B8: 50 Hz. */
  fmLowHz: number;
  /** Highest message frequency fm_high (Hz). Default B8: 15 kHz. */
  fmHighHz: number;
  /** Target transmit carrier fc (Hz). Default B8: 96 MHz. */
  targetFcHz: number;
  /** Target transmit peak frequency deviation Df (Hz). Default B8: 75 kHz. */
  targetDfHz: number;
  /** Optional explicit Stage 1 multiplier n1 (if omitted, chosen automatically; B8 = 75). */
  n1Override?: number;
  /** Optional explicit Stage 3 multiplier n2 (if omitted, N_total / n1; B8 = 100). */
  n2Override?: number;
  /** Mixer sideband selection ('difference' for B8: 15 MHz - 14.04 MHz = 0.96 MHz). */
  mixerSide?: 'difference' | 'sum';
}

export const ARMSTRONG_B8_PRESET: ArmstrongDesignInput = {
  f1Hz: 200_000,
  beta1AtLowestFm: 0.2,
  fmLowHz: 50,
  fmHighHz: 15_000,
  targetFcHz: 96_000_000,
  targetDfHz: 75_000,
  n1Override: 75,
  n2Override: 100,
  mixerSide: 'difference',
};

export interface ArmstrongStageRow {
  stage: string;
  operation: string;
  factorization: string;
  carrierHz: number;
  dfHz: number;
  betaAtFmLow: number;
  betaAtFmHigh: number;
  cumulativeN: number;
  phaseNoiseIncreaseDb: number;
}

export interface ArmstrongLegacyComparison {
  legacyBetaAtFmHigh: number;
  legacyDf1Hz: number;
  legacyBetaAtFmLow: number;
  isNarrowbandValid: boolean;
  arctanThdAtFmLowPct: number;
  warningText: string;
}

export interface ArmstrongDesignResult {
  input: ArmstrongDesignInput;
  df1Hz: number;
  nTotalRequired: number;
  n1: number;
  n2: number;
  nTotalActual: number;
  fLoHz: number;
  mixerMode: 'difference' | 'sum';
  finalFcHz: number;
  finalDfHz: number;
  finalBetaAtFmHigh: number;
  finalBetaAtFmLow: number;
  phaseNoiseStage1Db: number;
  phaseNoiseTotalDb: number;
  stages: ArmstrongStageRow[];
  isBeta1NarrowbandSafe: boolean;
  arctanDistortionAtBeta1: ArctanDistortionPoint;
  legacyComparison: ArmstrongLegacyComparison;
}

export interface ArctanDistortionPoint {
  beta1: number;
  peakPhaseIdealRad: number;
  peakPhaseActualRad: number;
  peakPhaseErrPct: number;
  h1Rad: number;
  h3Rad: number;
  h3ToH1Db: number;
  thdPct: number;
  amRipplePct: number;
}

export function factorSmallMultipliers(n: number): string {
  const k = Math.max(1, Math.round(n));
  if (k === 1) return '1';
  // Prefer practical x2, x3, x4, x5 RF multiplier stages (matching 75 = 3x5x5, 100 = 4x5x5)
  const parts: number[] = [];
  let rem = k;
  while (rem % 4 === 0) {
    parts.push(4);
    rem /= 4;
  }
  for (const p of [2, 3, 5, 7]) {
    while (rem % p === 0) {
      parts.push(p);
      rem /= p;
    }
  }
  if (rem > 1) parts.push(rem);
  parts.sort((a, b) => a - b);
  return parts.join(' x ');
}

export function phaseNoiseIncreaseDb(nMultiplier: number): number {
  return 20 * Math.log10(Math.max(1, nMultiplier));
}

/**
 * Exact harmonic analysis of indirect narrowband FM phase phi_actual(theta) = atan(beta1 * sin(theta))
 * and parasitic envelope R(theta) = sqrt(1 + beta1^2 * sin^2(theta)).
 */
export function evaluateArctanDistortionPoint(beta1: number): ArctanDistortionPoint {
  const b = Math.max(0, beta1);
  const nPts = 1024;
  const phi = new Float64Array(nPts);
  let rMin = Infinity;
  let rMax = 0;

  for (let i = 0; i < nPts; i++) {
    const theta = (TWO_PI * i) / nPts;
    const s = Math.sin(theta);
    phi[i] = Math.atan(b * s);
    const r = Math.sqrt(1 + b * b * s * s);
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
  }

  const measureOddSineHarmonic = (k: number): number => {
    let acc = 0;
    for (let i = 0; i < nPts; i++) {
      const theta = (TWO_PI * i) / nPts;
      acc += phi[i] * Math.sin(k * theta);
    }
    return Math.abs((2 / nPts) * acc);
  };

  const h1Rad = measureOddSineHarmonic(1);
  const h3Rad = measureOddSineHarmonic(3);
  const h5Rad = measureOddSineHarmonic(5);
  const h7Rad = measureOddSineHarmonic(7);
  const h9Rad = measureOddSineHarmonic(9);
  const harmRms = Math.hypot(h3Rad, h5Rad, h7Rad, h9Rad);
  const thdPct = h1Rad > 1e-12 ? (harmRms / h1Rad) * 100 : 0;
  const h3ToH1Db = h1Rad > 1e-12 ? 20 * Math.log10(Math.max(h3Rad, 1e-12) / h1Rad) : -120;

  const peakPhaseIdealRad = b;
  const peakPhaseActualRad = Math.atan(b);
  const peakPhaseErrPct = b > 1e-12 ? ((b - peakPhaseActualRad) / b) * 100 : 0;
  const amRipplePct = ((rMax - rMin) / Math.max(rMin, 1e-12)) * 100;

  return {
    beta1: b,
    peakPhaseIdealRad,
    peakPhaseActualRad,
    peakPhaseErrPct,
    h1Rad,
    h3Rad,
    h3ToH1Db,
    thdPct,
    amRipplePct,
  };
}

export function evaluateArctanDistortionSweep(): {
  betaGrid: Float64Array;
  thdPctGrid: Float64Array;
  peakPhaseErrPctGrid: Float64Array;
  amRipplePctGrid: Float64Array;
} {
  const n = 40;
  const betaGrid = new Float64Array(n);
  const thdPctGrid = new Float64Array(n);
  const peakPhaseErrPctGrid = new Float64Array(n);
  const amRipplePctGrid = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const b = 0.05 + (i / (n - 1)) * 1.95;
    const pt = evaluateArctanDistortionPoint(b);
    betaGrid[i] = b;
    thdPctGrid[i] = pt.thdPct;
    peakPhaseErrPctGrid[i] = pt.peakPhaseErrPct;
    amRipplePctGrid[i] = pt.amRipplePct;
  }

  return { betaGrid, thdPctGrid, peakPhaseErrPctGrid, amRipplePctGrid };
}

export function designArmstrongTransmitter(
  input: ArmstrongDesignInput = ARMSTRONG_B8_PRESET,
): ArmstrongDesignResult {
  const f1Hz = Math.max(1000, input.f1Hz);
  const beta1 = Math.max(0.01, input.beta1AtLowestFm);
  const fmLowHz = Math.max(1, input.fmLowHz);
  const fmHighHz = Math.max(fmLowHz, input.fmHighHz);
  const targetFcHz = Math.max(1e6, input.targetFcHz);
  const targetDfHz = Math.max(100, input.targetDfHz);

  const df1Hz = beta1 * fmLowHz;
  const nTotalRequired = Math.max(1, Math.round(targetDfHz / df1Hz));

  let n1: number;
  let n2: number;
  if (input.n1Override && input.n2Override) {
    n1 = Math.max(1, Math.round(input.n1Override));
    n2 = Math.max(1, Math.round(input.n2Override));
  } else {
    // Factor nTotalRequired into balanced practical stage multipliers n1, n2
    const targetSqrt = Math.sqrt(nTotalRequired);
    let bestN1 = 1;
    let bestDiff = Infinity;
    for (let d = 1; d * d <= nTotalRequired; d++) {
      if (nTotalRequired % d === 0) {
        const diff = Math.abs(d - targetSqrt);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestN1 = d;
        }
      }
    }
    n1 = bestN1;
    n2 = Math.max(1, Math.round(nTotalRequired / n1));
  }

  const nTotalActual = n1 * n2;
  const f2Hz = f1Hz * n1;
  const df2Hz = df1Hz * n1;
  const f3TargetHz = targetFcHz / n2;

  // Choose difference mixer by default (B8: 15 MHz - 14.04 MHz = 0.96 MHz)
  const requestedSide = input.mixerSide ?? 'difference';
  let mixerMode: 'difference' | 'sum' = requestedSide;
  let fLoHz: number;
  if (requestedSide === 'difference') {
    fLoHz = Math.abs(f2Hz - f3TargetHz);
  } else {
    if (f3TargetHz >= f2Hz) {
      fLoHz = f3TargetHz - f2Hz;
    } else {
      mixerMode = 'difference';
      fLoHz = f2Hz - f3TargetHz;
    }
  }

  const f3Hz = mixerMode === 'difference' ? Math.abs(f2Hz - fLoHz) : f2Hz + fLoHz;
  const df3Hz = df2Hz; // Mixer translates carrier without changing Df or beta!
  const finalFcHz = f3Hz * n2;
  const finalDfHz = df3Hz * n2;

  const finalBetaAtFmHigh = finalDfHz / fmHighHz;
  const finalBetaAtFmLow = finalDfHz / fmLowHz;
  const pnStage1 = phaseNoiseIncreaseDb(n1);
  const pnTotal = phaseNoiseIncreaseDb(nTotalActual);

  const stages: ArmstrongStageRow[] = [
    {
      stage: '1. Crystal NBFM',
      operation: `Indirect NBFM at f1 (beta1=${beta1.toFixed(2)} @ ${fmLowHz} Hz)`,
      factorization: '1',
      carrierHz: f1Hz,
      dfHz: df1Hz,
      betaAtFmLow: df1Hz / fmLowHz,
      betaAtFmHigh: df1Hz / fmHighHz,
      cumulativeN: 1,
      phaseNoiseIncreaseDb: 0,
    },
    {
      stage: `2. Multiplier x${n1}`,
      operation: `Nonlinear x${n1} + BPF (f, Df, beta all x${n1})`,
      factorization: factorSmallMultipliers(n1),
      carrierHz: f2Hz,
      dfHz: df2Hz,
      betaAtFmLow: df2Hz / fmLowHz,
      betaAtFmHigh: df2Hz / fmHighHz,
      cumulativeN: n1,
      phaseNoiseIncreaseDb: pnStage1,
    },
    {
      stage: '3. Crystal Mixer',
      operation: `Mix with LO = ${(fLoHz / 1e6).toFixed(3)} MHz (${mixerMode}) -> Df unchanged`,
      factorization: 'Mixer (x1)',
      carrierHz: f3Hz,
      dfHz: df3Hz,
      betaAtFmLow: df3Hz / fmLowHz,
      betaAtFmHigh: df3Hz / fmHighHz,
      cumulativeN: n1,
      phaseNoiseIncreaseDb: pnStage1,
    },
    {
      stage: `4. Multiplier x${n2}`,
      operation: `Nonlinear x${n2} + BPF (f, Df, beta all x${n2})`,
      factorization: factorSmallMultipliers(n2),
      carrierHz: finalFcHz,
      dfHz: finalDfHz,
      betaAtFmLow: finalBetaAtFmLow,
      betaAtFmHigh: finalBetaAtFmHigh,
      cumulativeN: nTotalActual,
      phaseNoiseIncreaseDb: pnTotal,
    },
  ];

  // Legacy comparison: defining beta1 = 0.02 at fm_high = 15 kHz -> Df1 = 300 Hz -> beta1(50 Hz) = 6.0!
  const legacyBetaAtFmHigh = 0.02;
  const legacyDf1Hz = legacyBetaAtFmHigh * fmHighHz;
  const legacyBetaAtFmLow = legacyDf1Hz / fmLowHz;
  const legacyArctan = evaluateArctanDistortionPoint(legacyBetaAtFmLow);
  const legacyComparison: ArmstrongLegacyComparison = {
    legacyBetaAtFmHigh,
    legacyDf1Hz,
    legacyBetaAtFmLow,
    isNarrowbandValid: legacyBetaAtFmLow <= 0.3,
    arctanThdAtFmLowPct: legacyArctan.thdPct,
    warningText: `WARN-ARMSTRONG-LEGACY: If beta1 = ${legacyBetaAtFmHigh} is specified at fm_high = ${(fmHighHz / 1000).toFixed(1)} kHz (Df1 = ${legacyDf1Hz.toFixed(0)} Hz), then at fm_low = ${fmLowHz} Hz the index jumps to beta1 = ${legacyBetaAtFmLow.toFixed(2)} rad (NOT narrowband! Arctan phase THD = ${legacyArctan.thdPct.toFixed(1)}%). Always design beta1 <= 0.2-0.3 at the LOWEST message frequency.`,
  };

  const arctanDistortionAtBeta1 = evaluateArctanDistortionPoint(beta1);

  return {
    input,
    df1Hz,
    nTotalRequired,
    n1,
    n2,
    nTotalActual,
    fLoHz,
    mixerMode,
    finalFcHz,
    finalDfHz,
    finalBetaAtFmHigh,
    finalBetaAtFmLow,
    phaseNoiseStage1Db: pnStage1,
    phaseNoiseTotalDb: pnTotal,
    stages,
    isBeta1NarrowbandSafe: beta1 <= 0.3,
    arctanDistortionAtBeta1,
    legacyComparison,
  };
}

// ============================================================================
// 3B. SCALED PASSBAND ARMSTRONG CHAIN & HARMONIC SELECTION SIMULATION
// ============================================================================

export interface ArmstrongSimResult {
  fsHz: number;
  fmHz: number;
  f1SimHz: number;
  df1SimHz: number;
  beta1Sim: number;
  n1Sim: number;
  fLoSimHz: number;
  n2Sim: number;
  nTotalSim: number;
  /** Frequency axis (kHz) and spectra (dBV) showing harmonic comb & selection. */
  freqKhz: Float64Array;
  specInputDbv: Float64Array;
  specAfterCubeDbv: Float64Array;
  specAfterBpf1Dbv: Float64Array;
  specAfterMixerDbv: Float64Array;
  specFinalOutDbv: Float64Array;
  /** Measured vs theoretical per stage. */
  measuredF1Hz: number;
  measuredDf1Hz: number;
  measuredF2Hz: number;
  measuredDf2Hz: number;
  measuredF3Hz: number;
  measuredDf3Hz: number;
  measuredFcOutHz: number;
  measuredDfOutHz: number;
  expectedFcOutHz: number;
  expectedDfOutHz: number;
  fundamentalRejectionDb: number;
}

/**
 * Helper: measure carrier frequency and peak frequency deviation of a simulated FM passband signal
 * using its Hilbert analytic signal instantaneous frequency over the interior window.
 */
function measureCarrierAndDf(
  sig: Float64Array,
  fsHz: number,
  fmHz: number,
): { meanFreqHz: number; peakDfHz: number } {
  const { re: real, im: imag } = analyticSignal(sig);
  const n = sig.length;
  const start = Math.floor(n * 0.15);
  const end = Math.floor(n * 0.85);
  const len = end - start;

  const fi = new Float64Array(len);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const idx = start + i;
    // Complex conjugate product z[idx] * conj(z[idx - 1]) gives phase increment without unwrapping drift
    const re = real[idx] * real[idx - 1] + imag[idx] * imag[idx - 1];
    const im = imag[idx] * real[idx - 1] - real[idx] * imag[idx - 1];
    const dphi = Math.atan2(im, re);
    const fInst = (dphi * fsHz) / TWO_PI;
    fi[i] = fInst;
    sum += fInst;
  }
  const meanFreqHz = sum / len;

  // Coherent tone amplitude of (fi - meanFreqHz) at fmHz
  const cycles = Math.max(1, Math.floor((len / fsHz) * fmHz));
  const evalLen = Math.min(len, Math.round((cycles * fsHz) / fmHz));
  let c = 0;
  let s = 0;
  for (let i = 0; i < evalLen; i++) {
    const t = (start + i) / fsHz;
    const v = fi[i] - meanFreqHz;
    const ang = TWO_PI * fmHz * t;
    c += v * Math.cos(ang);
    s += v * Math.sin(ang);
  }
  const peakDfHz = (2 / evalLen) * Math.hypot(c, s);
  return { meanFreqHz, peakDfHz };
}

/**
 * Scaled passband simulation of an Armstrong transmitter:
 *   f1 = 8 kHz, Df1 = 100 Hz (beta1 = 0.2 @ fm = 500 Hz)
 *   -> x3 nonlinear cube (s^3 produces f1 and 3*f1 = 24 kHz) + BPF around 24 kHz
 *   -> mixer with f_LO = 16 kHz (difference -> 8 kHz, Df unchanged at 300 Hz!)
 *   -> x5 nonlinear 5th-power (s^5 produces f, 3f, 5f = 40 kHz) + BPF around 40 kHz
 *   => Final fc = 40 kHz, Df = 1500 Hz (N = 15 = 3 x 5, beta = 3.00).
 */
export function simulateArmstrongMultiplierAndMixer(): ArmstrongSimResult {
  const fsHz = 262_144;
  const n = 16_384;
  const f1SimHz = 8_000;
  const fmHz = 512; // exact bin-aligned for 262144 / 16384 = 16 Hz/bin
  const beta1Sim = 0.2;
  const df1SimHz = beta1Sim * fmHz; // 102.4 Hz
  const n1Sim = 3;
  const fLoSimHz = 16_000;
  const n2Sim = 5;
  const nTotalSim = n1Sim * n2Sim; // 15

  // Stage 1: Indirect NBFM at f1SimHz, followed by hard-envelope normalization (limiter)
  const s1 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    const phiMod = beta1Sim * Math.sin(TWO_PI * fmHz * t);
    const nb = Math.cos(TWO_PI * f1SimHz * t) - phiMod * Math.sin(TWO_PI * f1SimHz * t);
    // Normalize instantaneous amplitude to 1 (equivalent to limiter after NBFM)
    const env = Math.sqrt(1 + phiMod * phiMod);
    s1[i] = nb / env;
  }

  // Stage 2: Nonlinear x3 (s^3 = (3/4)cos(psi) + (1/4)cos(3*psi)) + BPF around 3*f1 = 24 kHz
  const sCube = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    sCube[i] = 4 * s1[i] * s1[i] * s1[i];
  }
  const f2Expected = f1SimHz * n1Sim; // 24 kHz
  const s2 = idealBandpassFft(sCube, fsHz, f2Expected - 4000, f2Expected + 4000);

  // Stage 3: Mixer with LO = 16 kHz -> difference = 8 kHz, sum = 40 kHz; BPF selects 8 kHz
  const sMixRaw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    sMixRaw[i] = 2 * s2[i] * Math.cos(TWO_PI * fLoSimHz * t);
  }
  const f3Expected = Math.abs(f2Expected - fLoSimHz); // 8 kHz
  const s3 = idealBandpassFft(sMixRaw, fsHz, f3Expected - 4000, f3Expected + 4000);

  // Stage 4: Nonlinear x5 (16*s^5 has 5th harmonic cos(5*psi) with unit amplitude!) + BPF around 40 kHz
  const sPow5 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = s3[i];
    const x2 = x * x;
    sPow5[i] = 16 * x2 * x2 * x;
  }
  const fcOutExpected = f3Expected * n2Sim; // 40 kHz
  const dfOutExpected = df1SimHz * nTotalSim; // 1536 Hz
  const sOut = idealBandpassFft(sPow5, fsHz, fcOutExpected - 6500, fcOutExpected + 6500);

  const m1 = measureCarrierAndDf(s1, fsHz, fmHz);
  const m2 = measureCarrierAndDf(s2, fsHz, fmHz);
  const m3 = measureCarrierAndDf(s3, fsHz, fmHz);
  const mOut = measureCarrierAndDf(sOut, fsHz, fmHz);

  // Spectra up to 55 kHz
  const spIn = computeSpectrum(s1, fsHz, { windowType: 'hann', oneSided: true });
  const spCube = computeSpectrum(sCube, fsHz, { windowType: 'hann', oneSided: true });
  const spBpf1 = computeSpectrum(s2, fsHz, { windowType: 'hann', oneSided: true });
  const spMix = computeSpectrum(s3, fsHz, { windowType: 'hann', oneSided: true });
  const spOut = computeSpectrum(sOut, fsHz, { windowType: 'hann', oneSided: true });

  let maxIdx = 0;
  for (let i = 0; i < spIn.fHz.length; i++) {
    if (spIn.fHz[i] <= 55_000) maxIdx = i;
  }
  const outBins = maxIdx + 1;
  const freqKhz = new Float64Array(outBins);
  const specInputDbv = new Float64Array(outBins);
  const specAfterCubeDbv = new Float64Array(outBins);
  const specAfterBpf1Dbv = new Float64Array(outBins);
  const specAfterMixerDbv = new Float64Array(outBins);
  const specFinalOutDbv = new Float64Array(outBins);

  let peakAtF1AfterBpf = -140;
  let peakAt3F1AfterBpf = -140;

  for (let i = 0; i < outBins; i++) {
    const f = spIn.fHz[i];
    freqKhz[i] = f / 1000;
    specInputDbv[i] = Math.max(-100, spIn.magnitudeDb[i]);
    specAfterCubeDbv[i] = Math.max(-100, spCube.magnitudeDb[i]);
    specAfterBpf1Dbv[i] = Math.max(-100, spBpf1.magnitudeDb[i]);
    specAfterMixerDbv[i] = Math.max(-100, spMix.magnitudeDb[i]);
    specFinalOutDbv[i] = Math.max(-100, spOut.magnitudeDb[i]);
    if (Math.abs(f - f1SimHz) < 1000 && spBpf1.magnitudeDb[i] > peakAtF1AfterBpf) {
      peakAtF1AfterBpf = spBpf1.magnitudeDb[i];
    }
    if (Math.abs(f - f2Expected) < 1000 && spBpf1.magnitudeDb[i] > peakAt3F1AfterBpf) {
      peakAt3F1AfterBpf = spBpf1.magnitudeDb[i];
    }
  }

  return {
    fsHz,
    fmHz,
    f1SimHz,
    df1SimHz,
    beta1Sim,
    n1Sim,
    fLoSimHz,
    n2Sim,
    nTotalSim,
    freqKhz,
    specInputDbv,
    specAfterCubeDbv,
    specAfterBpf1Dbv,
    specAfterMixerDbv,
    specFinalOutDbv,
    measuredF1Hz: m1.meanFreqHz,
    measuredDf1Hz: m1.peakDfHz,
    measuredF2Hz: m2.meanFreqHz,
    measuredDf2Hz: m2.peakDfHz,
    measuredF3Hz: m3.meanFreqHz,
    measuredDf3Hz: m3.peakDfHz,
    measuredFcOutHz: mOut.meanFreqHz,
    measuredDfOutHz: mOut.peakDfHz,
    expectedFcOutHz: fcOutExpected,
    expectedDfOutHz: dfOutExpected,
    fundamentalRejectionDb: peakAt3F1AfterBpf - peakAtF1AfterBpf,
  };
}

/**
 * Simulate phase-noise multiplication through a x5 nonlinear frequency multiplier + BPF,
 * verifying that RMS phase noise grows by factor N (+20 log10 N dB = +13.98 dB for x5).
 */
export function simulatePhaseNoiseMultiplication(nMult: 3 | 5 = 5): {
  nMult: number;
  theoryIncreaseDb: number;
  measuredIncreaseDb: number;
  rmsPhaseInRad: number;
  rmsPhaseOutRad: number;
} {
  const fsHz = 262_144;
  const n = 16_384;
  const f1Hz = 12_000;

  // Band-limited random phase jitter phi_n(t) (bandpass white Gaussian noise, 100..1500 Hz)
  const rawNoise = generateGaussianNoise(n, 0, 1.0, 317409);
  const phiNoise = idealBandpassFft(rawNoise, fsHz, 100, 1500);

  // Scale RMS phase noise to 0.02 rad (small-angle phase noise regime)
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += phiNoise[i] * phiNoise[i];
  const scale = 0.02 / Math.sqrt(sumSq / n);
  const sIn = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    phiNoise[i] *= scale;
    const t = i / fsHz;
    sIn[i] = Math.cos(TWO_PI * f1Hz * t + phiNoise[i]);
  }

  // Pass through nonlinear x3 or x5 polynomial + BPF around nMult * f1Hz
  const sNonlin = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = sIn[i];
    sNonlin[i] = nMult === 3 ? 4 * x * x * x : 16 * x * x * x * x * x;
  }
  const fOutHz = f1Hz * nMult;
  const sOut = idealBandpassFft(sNonlin, fsHz, fOutHz - 4500, fOutHz + 4500);

  // Extract baseband phase error of input and output relative to clean references
  const extractPhaseRms = (sig: Float64Array, fc: number): number => {
    const { re: real, im: imag } = analyticSignal(sig);
    const start = Math.floor(n * 0.15);
    const end = Math.floor(n * 0.85);
    let acc = 0;
    let sumP = 0;
    const ph = new Float64Array(end - start);
    for (let i = start; i < end; i++) {
      const t = i / fsHz;
      const c = Math.cos(TWO_PI * fc * t);
      const s = Math.sin(TWO_PI * fc * t);
      // z * exp(-j 2 pi fc t)
      const bbRe = real[i] * c + imag[i] * s;
      const bbIm = imag[i] * c - real[i] * s;
      const p = Math.atan2(bbIm, bbRe);
      ph[i - start] = p;
      sumP += p;
    }
    const meanP = sumP / ph.length;
    for (let i = 0; i < ph.length; i++) {
      const d = ph[i] - meanP;
      acc += d * d;
    }
    return Math.sqrt(acc / ph.length);
  };

  const rmsPhaseInRad = extractPhaseRms(sIn, f1Hz);
  const rmsPhaseOutRad = extractPhaseRms(sOut, fOutHz);
  const theoryIncreaseDb = phaseNoiseIncreaseDb(nMult);
  const measuredIncreaseDb = 20 * Math.log10(rmsPhaseOutRad / Math.max(rmsPhaseInRad, 1e-12));

  return {
    nMult,
    theoryIncreaseDb,
    measuredIncreaseDb,
    rmsPhaseInRad,
    rmsPhaseOutRad,
  };
}

// ============================================================================
// 4. SATURATED CLASS C/E/F PA: AM-TO-PM CONVERSION DEMO
// ============================================================================

export interface SaturatedPaParams {
  /** Drive level relative to PA saturation amplitude A_sat (e.g. 1.2 = driven into saturation). */
  driveRatio: number;
  /** Maximum AM-to-PM phase shift at saturation (degrees, e.g. 30 deg). */
  amToPmMaxDeg: number;
  /** Rapp smoothness factor p (2 = classic solid-state PA, higher = harder limiter). */
  rappSmoothnessP?: number;
  /** AM modulation index mu for the comparison varying-envelope signal (default 0.8). */
  amMu?: number;
  /** FM modulation index beta for the comparison constant-envelope signal (default 3.0). */
  fmBeta?: number;
}

export interface SaturatedPaResult {
  driveRatio: number;
  amToPmMaxDeg: number;
  /** Static AM-AM and AM-PM curves for input envelope r / A_sat in [0, 2]. */
  rInNormGrid: Float64Array;
  rOutNormGrid: Float64Array;
  phaseShiftDegGrid: Float64Array;
  /** Time-domain AM-to-PM induced phase distortion (deg) over 2 ms. */
  tMs: Float64Array;
  fmPhaseDistortionDeg: Float64Array;
  amPhaseDistortionDeg: Float64Array;
  /** Spectra around fc = 20 kHz (12..28 kHz) in dBV. */
  freqKhz: Float64Array;
  amInSpecDbv: Float64Array;
  amOutSpecDbv: Float64Array;
  fmInSpecDbv: Float64Array;
  fmOutSpecDbv: Float64Array;
  /** Summary metrics. */
  fmEnvelopeVariationPct: number;
  amEnvelopeVariationInPct: number;
  amEnvelopeCompressionPct: number;
  fmAmToPmPeakToPeakDeg: number;
  amAmToPmPeakToPeakDeg: number;
  fmSpectralRegrowthDbc: number;
  amSpectralRegrowthDbc: number;
  classCEfficiencyPct: number;
}

export function simulateSaturatedPaAmToPm(params: SaturatedPaParams): SaturatedPaResult {
  const driveRatio = Math.max(0.2, Math.min(2.5, params.driveRatio));
  const amToPmMaxDeg = Math.max(0, Math.min(60, params.amToPmMaxDeg));
  const p = params.rappSmoothnessP ?? 2.0;
  const amMu = params.amMu ?? 0.8;
  const fmBeta = params.fmBeta ?? 3.0;

  const fsHz = 131_072;
  const n = 8_192;
  const fcHz = 20_000;
  const fmHz = 1_024; // bin-aligned (131072 / 8192 = 16 Hz/bin)
  const aSat = 1.0;

  const paAmAm = (r: number): number => {
    const u = r / aSat;
    return r / Math.pow(1 + Math.pow(u, 2 * p), 1 / (2 * p));
  };
  const paAmPmRad = (r: number): number => {
    const u = r / aSat;
    const u2 = u * u;
    const deg = amToPmMaxDeg * (u2 / (1 + 0.5 * u2));
    return (deg * Math.PI) / 180;
  };

  // Static transfer curves
  const nGrid = 81;
  const rInNormGrid = new Float64Array(nGrid);
  const rOutNormGrid = new Float64Array(nGrid);
  const phaseShiftDegGrid = new Float64Array(nGrid);
  for (let i = 0; i < nGrid; i++) {
    const r = (2.2 * i) / (nGrid - 1);
    rInNormGrid[i] = r;
    rOutNormGrid[i] = paAmAm(r);
    phaseShiftDegGrid[i] = (paAmPmRad(r) * 180) / Math.PI;
  }

  // Generate baseband envelopes & passband inputs/outputs
  const amIn = new Float64Array(n);
  const amOut = new Float64Array(n);
  const fmIn = new Float64Array(n);
  const fmOut = new Float64Array(n);

  const dispSamples = Math.min(n, Math.round(0.0025 * fsHz));
  const tMs = new Float64Array(dispSamples);
  const fmPhaseDistortionDeg = new Float64Array(dispSamples);
  const amPhaseDistortionDeg = new Float64Array(dispSamples);

  const fmConstPhaseDeg = (paAmPmRad(driveRatio) * 180) / Math.PI;
  let amPhiMin = Infinity;
  let amPhiMax = -Infinity;
  let amROutMin = Infinity;
  let amROutMax = 0;

  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    const carrierArg = TWO_PI * fcHz * t;
    const modCos = Math.cos(TWO_PI * fmHz * t);
    const modSin = Math.sin(TWO_PI * fmHz * t);

    // 1. Constant-envelope FM: r(t) = driveRatio (constant)
    const rFm = driveRatio;
    const phiFm = fmBeta * modSin;
    const rFmOut = paAmAm(rFm);
    const dPhiFm = paAmPmRad(rFm);
    fmIn[i] = rFm * Math.cos(carrierArg + phiFm);
    fmOut[i] = rFmOut * Math.cos(carrierArg + phiFm + dPhiFm);

    // 2. Varying-envelope AM: r(t) = driveRatio * (1 + mu cos(2 pi fm t))
    const rAm = Math.max(0, driveRatio * (1 + amMu * modCos));
    const rAmOut = paAmAm(rAm);
    const dPhiAm = paAmPmRad(rAm);
    amIn[i] = rAm * Math.cos(carrierArg);
    amOut[i] = rAmOut * Math.cos(carrierArg + dPhiAm);

    const dPhiAmDeg = (dPhiAm * 180) / Math.PI;
    if (dPhiAmDeg < amPhiMin) amPhiMin = dPhiAmDeg;
    if (dPhiAmDeg > amPhiMax) amPhiMax = dPhiAmDeg;
    if (rAmOut < amROutMin) amROutMin = rAmOut;
    if (rAmOut > amROutMax) amROutMax = rAmOut;

    if (i < dispSamples) {
      tMs[i] = t * 1000;
      // Deviation around static operating-point phase shift
      fmPhaseDistortionDeg[i] = (dPhiFm * 180) / Math.PI - fmConstPhaseDeg;
      amPhaseDistortionDeg[i] = dPhiAmDeg - fmConstPhaseDeg;
    }
  }

  // Spectra in 12..28 kHz around fc = 20 kHz
  const spAmIn = computeSpectrum(amIn, fsHz, { windowType: 'hann', oneSided: true });
  const spAmOut = computeSpectrum(amOut, fsHz, { windowType: 'hann', oneSided: true });
  const spFmIn = computeSpectrum(fmIn, fsHz, { windowType: 'hann', oneSided: true });
  const spFmOut = computeSpectrum(fmOut, fsHz, { windowType: 'hann', oneSided: true });

  const binStart = Math.max(0, Math.floor((12_000 / (fsHz / 2)) * (spAmIn.fHz.length - 1)));
  const binEnd = Math.min(
    spAmIn.fHz.length - 1,
    Math.ceil((28_000 / (fsHz / 2)) * (spAmIn.fHz.length - 1)),
  );
  const len = binEnd - binStart + 1;

  const freqKhz = new Float64Array(len);
  const amInSpecDbv = new Float64Array(len);
  const amOutSpecDbv = new Float64Array(len);
  const fmInSpecDbv = new Float64Array(len);
  const fmOutSpecDbv = new Float64Array(len);

  // Measure AM 2nd/3rd sideband splatter (fc + 2*fm, fc + 3*fm) relative to carrier
  const peakAround = (sp: ReturnType<typeof computeSpectrum>, targetHz: number): number => {
    let best = -120;
    for (let i = 0; i < sp.fHz.length; i++) {
      if (Math.abs(sp.fHz[i] - targetHz) <= 80) {
        if (sp.magnitudeDb[i] > best) best = sp.magnitudeDb[i];
      }
    }
    return best;
  };

  for (let i = 0; i < len; i++) {
    const idx = binStart + i;
    freqKhz[i] = spAmIn.fHz[idx] / 1000;
    amInSpecDbv[i] = Math.max(-90, spAmIn.magnitudeDb[idx]);
    amOutSpecDbv[i] = Math.max(-90, spAmOut.magnitudeDb[idx]);
    fmInSpecDbv[i] = Math.max(-90, spFmIn.magnitudeDb[idx]);
    fmOutSpecDbv[i] = Math.max(-90, spFmOut.magnitudeDb[idx]);
  }

  const amCarrierOutDbv = peakAround(spAmOut, fcHz);
  const amSplatter2Dbv = peakAround(spAmOut, fcHz + 2 * fmHz);
  const amSplatter3Dbv = peakAround(spAmOut, fcHz + 3 * fmHz);
  const amSpectralRegrowthDbc = Math.max(amSplatter2Dbv, amSplatter3Dbv) - amCarrierOutDbv;

  // For FM, input and output spectra differ only by a constant gain factor (0 dB regrowth!)
  const fmCarrierInDbv = peakAround(spFmIn, fcHz + fmHz);
  const fmCarrierOutDbv = peakAround(spFmOut, fcHz + fmHz);
  const fmGainDb = fmCarrierOutDbv - fmCarrierInDbv;
  let maxFmSpecDiff = 0;
  for (let i = 0; i < len; i++) {
    if (fmInSpecDbv[i] > -60) {
      const d = Math.abs(fmOutSpecDbv[i] - fmGainDb - fmInSpecDbv[i]);
      if (d > maxFmSpecDiff) maxFmSpecDiff = d;
    }
  }

  const amPeakRatioIn = (1 + amMu) / Math.max(1 - amMu, 1e-6);
  const amPeakRatioOut = amROutMax / Math.max(amROutMin, 1e-6);
  const amEnvelopeCompressionPct = Math.max(0, (1 - amPeakRatioOut / amPeakRatioIn) * 100);
  // Typical saturated Class C/E/F efficiency increases with drive up to ~78-85%
  const classCEfficiencyPct = Math.min(82, 45 + 32 * Math.tanh(driveRatio * 1.1));

  return {
    driveRatio,
    amToPmMaxDeg,
    rInNormGrid,
    rOutNormGrid,
    phaseShiftDegGrid,
    tMs,
    fmPhaseDistortionDeg,
    amPhaseDistortionDeg,
    freqKhz,
    amInSpecDbv,
    amOutSpecDbv,
    fmInSpecDbv,
    fmOutSpecDbv,
    fmEnvelopeVariationPct: 0,
    amEnvelopeVariationInPct: amMu * 100,
    amEnvelopeCompressionPct,
    fmAmToPmPeakToPeakDeg: 0,
    amAmToPmPeakToPeakDeg: amPhiMax - amPhiMin,
    fmSpectralRegrowthDbc: maxFmSpecDiff,
    amSpectralRegrowthDbc,
    classCEfficiencyPct,
  };
}
