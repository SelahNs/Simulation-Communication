/**
 * Pure DSP Channel, Calibrated AWGN, LTI Channel Filters, Link Budget / FSPL,
 * and Pre-/Post-Detection SNR Measurement Engine for ECEG-3174 (Chunk 5).
 *
 * Conventions (Master Context Part 1 & Chapter 4):
 * - Frequency f in Hz (never omega).
 * - One-sided noise PSD N0 (W/Hz) over [0, +inf); two-sided PSD N0/2 over (-inf, +inf).
 * - Noise power in bandwidth B is N0 * B under either convention (WARN-N0-SIDED).
 * - Discrete white Gaussian noise sample variance at sampling rate fs is sigma^2 = N0 * (fs / 2).
 * - Normalized 1-ohm load resistance for time/frequency powers.
 */

import { SPEED_OF_LIGHT_MPS } from './constants';
import { applyEchoChannel, applyRcLowpassFft, idealBandpassFft, idealLowpassFft } from './filters';
import {
  computeSignalStats,
  dbToAmplitudeRatio,
  dbToPowerRatio,
  dbmToWatts,
  powerRatioToDb,
  wattsToDbm,
} from './math';
import type { ModScheme } from './modulators';

export type ChannelLtiType = 'none' | 'rc_lpf' | 'echo' | 'bpf';
export type AwgnCalibrationMode = 'snr_pre' | 'n0_dbm_hz';

export interface ChannelParams {
  attenuationDb: number; // 0 .. 60 dB
  ltiType: ChannelLtiType;
  rcCutoffHz: number; // f_3dB for 1st-order RC LPF
  echoGain: number; // a in h(t) = delta(t) + a*delta(t - T0)
  echoDelayUs: number; // T0 in microseconds
  bpfBandwidthHz: number; // channel BPF width around fc
  awgnEnabled: boolean;
  awgnMode: AwgnCalibrationMode;
  targetSnrPreDb: number; // pre-detection SNR in bandwidth B_T
  n0DbmPerHz: number; // direct one-sided N0 in dBm/Hz
  noiseSeed: number; // deterministic PRNG seed
  applyRxPreBpf: boolean; // ideal receiver pre-detection BPF of width B_T
}

export interface ChannelTxInfo {
  scheme: ModScheme;
  fcHz: number;
  wHz: number;
  ssbSideband?: 'usb' | 'lsb';
  vsbMainSideband?: 'usb' | 'lsb';
  vsbVestigeHz?: number;
  kaEffectivePerV: number;
  messagePowerWatt: number;
  muTheory: number;
  basebandOnly?: boolean;
}

export interface ChannelResult {
  /** Signal after attenuation + LTI filter (noiseless). */
  cleanChannelSamples: Float64Array;
  /** Signal after attenuation + LTI + raw full-band AWGN (before Rx pre-BPF). */
  rawReceivedSamples: Float64Array;
  /** Signal entering Rx demodulator (after ideal Rx pre-detection BPF if AWGN enabled). */
  rxInputSamples: Float64Array;
  /** Noiseless signal through the exact same Rx pre-detection BPF (for exact SNR_out projection). */
  rxCleanSignalSamples: Float64Array;
  /** Isolated noise-only waveform after Rx pre-detection BPF. */
  rxNoiseSamples: Float64Array;
  /** Channel & pre-detection noise metrics. */
  metrics: {
    txPowerWatt: number;
    rxPowerWatt: number; // P_R
    rxPowerDbm: number;
    attenuationGainLinear: number;
    preBpfLowHz: number;
    preBpfHighHz: number;
    preBpfBandwidthHz: number; // B_T
    n0OneSidedWPerHz: number; // N0
    n0TwoSidedWPerHz: number; // N0/2
    n0OneSidedDbmPerHz: number;
    sigmaSampleV: number;
    preNoisePowerMeasuredWatt: number;
    preNoisePowerTheoryWatt: number;
    snrPreMeasuredLinear: number;
    snrPreMeasuredDb: number;
    snrPreTheoryLinear: number;
    snrPreTheoryDb: number;
    gammaBasebandLinear: number; // P_R / (N0 * W)
    gammaBasebandDb: number;
    figureOfMeritTheoryLinear: number; // F = SNR_out / gamma
    figureOfMeritTheoryDb: number;
    snrOutTheoryLinear: number;
    snrOutTheoryDb: number;
    echoRippleDb: number | null;
    echoNotchSpacingHz: number | null;
    rcBnHz: number | null;
  };
}

export interface OutputSnrMeasurement {
  signalOutPowerWatt: number;
  noiseOutPowerWatt: number;
  projectionGainAlpha: number;
  snrOutMeasuredLinear: number;
  snrOutMeasuredDb: number;
  figureOfMeritMeasuredLinear: number;
  figureOfMeritMeasuredDb: number;
  thresholdPenaltyDb: number; // Theory high-SNR SNR_out minus measured SNR_out
}

export function createDefaultChannelParams(): ChannelParams {
  return {
    attenuationDb: 0,
    ltiType: 'none',
    rcCutoffHz: 50000,
    echoGain: 0.5,
    echoDelayUs: 25,
    bpfBandwidthHz: 6000,
    awgnEnabled: false,
    awgnMode: 'snr_pre',
    targetSnrPreDb: 20,
    n0DbmPerHz: -60,
    noiseSeed: 42,
    applyRxPreBpf: true,
  };
}

/** Fast deterministic Mulberry32 PRNG returning uniform floats in (0, 1). */
export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return u <= 1e-12 ? 1e-12 : u >= 1 - 1e-12 ? 1 - 1e-12 : u;
  };
}

/** Generate zero-mean Gaussian noise with standard deviation sigmaV via Box-Muller transform. */
export function generateAwgnSamples(n: number, sigmaV: number, seed: number): Float64Array {
  const out = new Float64Array(n);
  if (sigmaV <= 0 || n === 0) return out;
  const rand = createSeededRng(seed);
  let i = 0;
  while (i < n) {
    const u1 = rand();
    const u2 = rand();
    const r = Math.sqrt(-2 * Math.log(u1)) * sigmaV;
    const theta = 2 * Math.PI * u2;
    out[i++] = r * Math.cos(theta);
    if (i < n) {
      out[i++] = r * Math.sin(theta);
    }
  }
  return out;
}

/** Compute receiver pre-detection BPF band [fLow, fHigh] and nominal transmission bandwidth B_T. */
export function computePreDetectionBand(info: ChannelTxInfo): {
  fLowHz: number;
  fHighHz: number;
  btNominalHz: number;
} {
  const w = Math.max(1, info.wHz);
  if (info.basebandOnly) {
    return { fLowHz: 0, fHighHz: w, btNominalHz: w };
  }
  const fc = info.fcHz;
  if (info.scheme === 'ssb') {
    if (info.ssbSideband === 'lsb') {
      return { fLowHz: Math.max(0, fc - w), fHighHz: fc, btNominalHz: w };
    }
    return { fLowHz: fc, fHighHz: fc + w, btNominalHz: w };
  }
  if (info.scheme === 'vsb') {
    const fv = Math.max(1, info.vsbVestigeHz ?? 0.25 * w);
    if (info.vsbMainSideband === 'lsb') {
      return { fLowHz: Math.max(0, fc - w), fHighHz: fc + fv, btNominalHz: w + fv };
    }
    return { fLowHz: Math.max(0, fc - fv), fHighHz: fc + w, btNominalHz: w + fv };
  }
  // Conventional AM, Square-Law AM, Switching AM, DSB-SC -> B_T = 2*W
  return { fLowHz: Math.max(0, fc - w), fHighHz: fc + w, btNominalHz: 2 * w };
}

/** Theoretical Figure of Merit F = SNR_out / gamma for Step 1 AM-family schemes (Chapter 4). */
export function computeTheoreticalFigureOfMerit(info: ChannelTxInfo): number {
  if (
    info.scheme === 'am' ||
    info.scheme === 'square_law' ||
    info.scheme === 'switching'
  ) {
    const ka2Pm = info.kaEffectivePerV * info.kaEffectivePerV * info.messagePowerWatt;
    return ka2Pm > 0 ? ka2Pm / (1 + ka2Pm) : 0;
  }
  // DSB-SC, SSB-SC, coherent VSB all have F = 1 (0 dB)
  return 1.0;
}

/**
 * Pass transmitter waveform through Channel (Attenuation -> Optional LTI Filter -> Calibrated AWGN -> Rx Pre-BPF).
 */
export function applyChannel(
  txSamples: Float64Array,
  fsHz: number,
  params: ChannelParams,
  txInfo: ChannelTxInfo,
): ChannelResult {
  const n = txSamples.length;
  const txPowerWatt = computeSignalStats(txSamples).totalPowerWatt;
  const attenGain = dbToAmplitudeRatio(-Math.max(0, params.attenuationDb));

  // Step 1: Channel attenuation
  const attenuated = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    attenuated[i] = txSamples[i] * attenGain;
  }

  // Step 2: Optional LTI channel filter
  let cleanChannelSamples: Float64Array = attenuated;
  let echoRippleDb: number | null = null;
  let echoNotchSpacingHz: number | null = null;
  let rcBnHz: number | null = null;

  if (params.ltiType === 'rc_lpf') {
    const f3dB = Math.max(10, params.rcCutoffHz);
    const rcSec = 1 / (2 * Math.PI * f3dB);
    rcBnHz = (Math.PI / 2) * f3dB;
    cleanChannelSamples = applyRcLowpassFft(attenuated, fsHz, rcSec);
  } else if (params.ltiType === 'echo') {
    const a = Math.max(-0.95, Math.min(0.95, params.echoGain));
    const t0Sec = Math.max(0, params.echoDelayUs) * 1e-6;
    const absA = Math.abs(a);
    echoRippleDb = absA < 1 ? 20 * Math.log10((1 + absA) / Math.max(1e-9, 1 - absA)) : Infinity;
    echoNotchSpacingHz = t0Sec > 0 ? 1 / t0Sec : Infinity;
    cleanChannelSamples = applyEchoChannel(attenuated, fsHz, a, t0Sec);
  } else if (params.ltiType === 'bpf') {
    const halfBw = Math.max(100, params.bpfBandwidthHz * 0.5);
    const fLo = Math.max(0, txInfo.fcHz - halfBw);
    const fHi = Math.min(fsHz * 0.495, txInfo.fcHz + halfBw);
    cleanChannelSamples = idealBandpassFft(attenuated, fsHz, fLo, fHi);
  }

  const rxPowerWatt = computeSignalStats(cleanChannelSamples).totalPowerWatt;
  const rxPowerDbm = rxPowerWatt > 0 ? wattsToDbm(rxPowerWatt) : -150;

  const band = computePreDetectionBand(txInfo);
  const btHz = Math.max(1, band.btNominalHz);
  const wHz = Math.max(1, txInfo.wHz);
  const fomTheory = computeTheoreticalFigureOfMerit(txInfo);

  // If AWGN disabled, return noiseless pass-through
  if (!params.awgnEnabled) {
    const zeros = new Float64Array(n);
    return {
      cleanChannelSamples,
      rawReceivedSamples: cleanChannelSamples,
      rxInputSamples: cleanChannelSamples,
      rxCleanSignalSamples: cleanChannelSamples,
      rxNoiseSamples: zeros,
      metrics: {
        txPowerWatt,
        rxPowerWatt,
        rxPowerDbm,
        attenuationGainLinear: attenGain,
        preBpfLowHz: band.fLowHz,
        preBpfHighHz: band.fHighHz,
        preBpfBandwidthHz: btHz,
        n0OneSidedWPerHz: 0,
        n0TwoSidedWPerHz: 0,
        n0OneSidedDbmPerHz: -Infinity,
        sigmaSampleV: 0,
        preNoisePowerMeasuredWatt: 0,
        preNoisePowerTheoryWatt: 0,
        snrPreMeasuredLinear: Infinity,
        snrPreMeasuredDb: Infinity,
        snrPreTheoryLinear: Infinity,
        snrPreTheoryDb: Infinity,
        gammaBasebandLinear: Infinity,
        gammaBasebandDb: Infinity,
        figureOfMeritTheoryLinear: fomTheory,
        figureOfMeritTheoryDb: powerRatioToDb(fomTheory, -120),
        snrOutTheoryLinear: Infinity,
        snrOutTheoryDb: Infinity,
        echoRippleDb,
        echoNotchSpacingHz,
        rcBnHz,
      },
    };
  }

  // Step 3: Calibrated AWGN (sigma^2 = N0 * fs / 2 so power inside bandwidth B is N0 * B)
  let n0OneSidedWPerHz = 0;
  if (params.awgnMode === 'snr_pre') {
    const targetSnrLin = dbToPowerRatio(params.targetSnrPreDb);
    const pNoisePreTarget = targetSnrLin > 0 ? rxPowerWatt / targetSnrLin : 0;
    n0OneSidedWPerHz = pNoisePreTarget / btHz;
  } else {
    n0OneSidedWPerHz = dbmToWatts(params.n0DbmPerHz);
  }
  const n0TwoSidedWPerHz = 0.5 * n0OneSidedWPerHz;
  const n0OneSidedDbmPerHz = n0OneSidedWPerHz > 0 ? wattsToDbm(n0OneSidedWPerHz) : -240;
  const sigmaSampleV = Math.sqrt(Math.max(0, n0OneSidedWPerHz * (fsHz * 0.5)));

  const rawNoise = generateAwgnSamples(n, sigmaSampleV, params.noiseSeed);
  const rawReceivedSamples = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rawReceivedSamples[i] = cleanChannelSamples[i] + rawNoise[i];
  }

  // Step 4: Ideal receiver front-end pre-detection BPF of width B_T
  // Add a tiny half-bin epsilon so tones sitting right on fc +/- W are preserved without clipping
  const dfEps = Math.min(0.25 * (fsHz / Math.max(1, n)), 0.005 * wHz);
  const fLowFilt = Math.max(0, band.fLowHz - dfEps);
  const fHighFilt = Math.min(fsHz * 0.495, band.fHighHz + dfEps);

  let rxCleanSignalSamples: Float64Array;
  let rxNoiseSamples: Float64Array;
  let rxInputSamples: Float64Array;

  if (params.applyRxPreBpf) {
    if (txInfo.basebandOnly) {
      rxCleanSignalSamples = idealLowpassFft(cleanChannelSamples, fsHz, fHighFilt);
      rxNoiseSamples = idealLowpassFft(rawNoise, fsHz, fHighFilt);
    } else {
      rxCleanSignalSamples = idealBandpassFft(cleanChannelSamples, fsHz, fLowFilt, fHighFilt);
      rxNoiseSamples = idealBandpassFft(rawNoise, fsHz, fLowFilt, fHighFilt);
    }
    rxInputSamples = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      rxInputSamples[i] = rxCleanSignalSamples[i] + rxNoiseSamples[i];
    }
  } else {
    rxCleanSignalSamples = cleanChannelSamples;
    rxNoiseSamples = rawNoise;
    rxInputSamples = rawReceivedSamples;
  }

  const pSigPreMeas = computeSignalStats(rxCleanSignalSamples).totalPowerWatt;
  const preNoisePowerMeasuredWatt = computeSignalStats(rxNoiseSamples).totalPowerWatt;
  const preNoisePowerTheoryWatt = n0OneSidedWPerHz * btHz;

  const snrPreMeasuredLinear =
    preNoisePowerMeasuredWatt > 1e-30 ? pSigPreMeas / preNoisePowerMeasuredWatt : Infinity;
  const snrPreTheoryLinear =
    preNoisePowerTheoryWatt > 1e-30 ? rxPowerWatt / preNoisePowerTheoryWatt : Infinity;

  const gammaBasebandLinear =
    n0OneSidedWPerHz * wHz > 1e-30 ? rxPowerWatt / (n0OneSidedWPerHz * wHz) : Infinity;
  const snrOutTheoryLinear = fomTheory * gammaBasebandLinear;

  return {
    cleanChannelSamples,
    rawReceivedSamples,
    rxInputSamples,
    rxCleanSignalSamples,
    rxNoiseSamples,
    metrics: {
      txPowerWatt,
      rxPowerWatt,
      rxPowerDbm,
      attenuationGainLinear: attenGain,
      preBpfLowHz: band.fLowHz,
      preBpfHighHz: band.fHighHz,
      preBpfBandwidthHz: btHz,
      n0OneSidedWPerHz,
      n0TwoSidedWPerHz,
      n0OneSidedDbmPerHz,
      sigmaSampleV,
      preNoisePowerMeasuredWatt,
      preNoisePowerTheoryWatt,
      snrPreMeasuredLinear,
      snrPreMeasuredDb: powerRatioToDb(snrPreMeasuredLinear, -120),
      snrPreTheoryLinear,
      snrPreTheoryDb: powerRatioToDb(snrPreTheoryLinear, -120),
      gammaBasebandLinear,
      gammaBasebandDb: powerRatioToDb(gammaBasebandLinear, -120),
      figureOfMeritTheoryLinear: fomTheory,
      figureOfMeritTheoryDb: powerRatioToDb(fomTheory, -120),
      snrOutTheoryLinear,
      snrOutTheoryDb: powerRatioToDb(snrOutTheoryLinear, -120),
      echoRippleDb,
      echoNotchSpacingHz,
      rcBnHz,
    },
  };
}

/**
 * Measure post-detection output SNR by projecting noisy demodulator output onto
 * the noiseless demodulator reference (exact for both linear coherent detectors and
 * nonlinear envelope detectors experiencing signal suppression near threshold).
 */
export function measureOutputSnr(
  demodNoisy: Float64Array,
  demodClean: Float64Array,
  gammaBasebandLinear: number,
  snrOutTheoryDb: number,
  startFraction: number = 0.25,
): OutputSnrMeasurement {
  const n = Math.min(demodNoisy.length, demodClean.length);
  const startIdx = Math.min(Math.max(0, Math.floor(n * startFraction)), Math.max(0, n - 4));
  const count = Math.max(1, n - startIdx);

  let meanY = 0;
  let meanX = 0;
  for (let i = startIdx; i < n; i++) {
    meanY += demodNoisy[i];
    meanX += demodClean[i];
  }
  meanY /= count;
  meanX /= count;

  let dotXY = 0;
  let dotXX = 0;
  for (let i = startIdx; i < n; i++) {
    const x = demodClean[i] - meanX;
    const y = demodNoisy[i] - meanY;
    dotXY += x * y;
    dotXX += x * x;
  }

  const alpha = dotXX > 1e-30 ? dotXY / dotXX : 0;
  let noiseSq = 0;
  for (let i = startIdx; i < n; i++) {
    const x = demodClean[i] - meanX;
    const y = demodNoisy[i] - meanY;
    const err = y - alpha * x;
    noiseSq += err * err;
  }

  const signalOutPowerWatt = (alpha * alpha * dotXX) / count;
  const noiseOutPowerWatt = noiseSq / count;
  const snrOutMeasuredLinear =
    noiseOutPowerWatt > 1e-30 ? signalOutPowerWatt / noiseOutPowerWatt : Infinity;
  const snrOutMeasuredDb = powerRatioToDb(snrOutMeasuredLinear, -120);

  const figureOfMeritMeasuredLinear =
    Number.isFinite(gammaBasebandLinear) && gammaBasebandLinear > 0
      ? snrOutMeasuredLinear / gammaBasebandLinear
      : 0;
  const figureOfMeritMeasuredDb = powerRatioToDb(figureOfMeritMeasuredLinear, -120);
  const thresholdPenaltyDb =
    Number.isFinite(snrOutTheoryDb) && Number.isFinite(snrOutMeasuredDb)
      ? snrOutTheoryDb - snrOutMeasuredDb
      : 0;

  return {
    signalOutPowerWatt,
    noiseOutPowerWatt,
    projectionGainAlpha: alpha,
    snrOutMeasuredLinear,
    snrOutMeasuredDb,
    figureOfMeritMeasuredLinear,
    figureOfMeritMeasuredDb,
    thresholdPenaltyDb,
  };
}

// --- Link Budget, FSPL & LO Frequency Tolerance Formulas (Chapter 2 & 4) ---

/** Free-Space Path Loss FSPL_dB = 20 * log10(4 * pi * d * f / c). */
export function freeSpacePathLossDb(distanceM: number, freqHz: number): number {
  if (distanceM <= 0 || freqHz <= 0) return 0;
  const ratio = (4 * Math.PI * distanceM * freqHz) / SPEED_OF_LIGHT_MPS;
  return 20 * Math.log10(ratio);
}

export interface LinkBudgetInput {
  ptDbm: number;
  gtDbi: number;
  grDbi: number;
  freqHz: number;
  distanceM: number;
  cableLossDb?: number;
  sensitivityDbm?: number;
}

export interface LinkBudgetResult {
  wavelengthM: number;
  fsplDb: number;
  prDbm: number;
  marginDb: number | null;
}

/** Friis link budget in dBm: P_r = P_t + G_t + G_r - FSPL - L_cable, margin = P_r - S_min. */
export function computeLinkBudget(input: LinkBudgetInput): LinkBudgetResult {
  const wavelengthM = input.freqHz > 0 ? SPEED_OF_LIGHT_MPS / input.freqHz : Infinity;
  const fsplDb = freeSpacePathLossDb(input.distanceM, input.freqHz);
  const cableLoss = input.cableLossDb ?? 0;
  const prDbm = input.ptDbm + input.gtDbi + input.grDbi - fsplDb - cableLoss;
  const marginDb =
    input.sensitivityDbm !== undefined ? prDbm - input.sensitivityDbm : null;
  return { wavelengthM, fsplDb, prDbm, marginDb };
}

/**
 * Coherent detector phase-error attenuation and 1-dB tolerance helper (A9):
 * Gain = cos(phi), Loss_dB = 20 * log10(|cos(phi)|), max |phi| for maxLossDb = arccos(10^(-maxLossDb/20)).
 */
export function coherentPhaseLossStats(
  phiDeg: number,
  maxLossDb: number = 1.0,
): {
  gainLinear: number;
  lossDb: number;
  maxAllowedPhiDeg: number;
} {
  const rad = (phiDeg * Math.PI) / 180;
  const gainLinear = Math.abs(Math.cos(rad));
  const lossDb = gainLinear > 1e-12 ? 20 * Math.log10(gainLinear) : -Infinity;
  const minCos = Math.pow(10, -Math.abs(maxLossDb) / 20);
  const maxAllowedPhiDeg = (Math.acos(Math.min(1, Math.max(0, minCos))) * 180) / Math.PI;
  return { gainLinear, lossDb, maxAllowedPhiDeg };
}

/**
 * LO frequency-offset sign-flip rate and ppm oscillator tolerance helper (A10):
 * Envelope cos(2*pi*deltaF*t) flips sign 2*deltaF times/sec (period 1/(2*deltaF)).
 * ppm = (deltaF / fc) * 1e6.
 */
export function loFreqErrorStats(
  deltaFHz: number,
  fcHz: number,
): {
  signFlipsPerSec: number;
  flipIntervalMs: number;
  ppmAtFc: number;
} {
  const absDf = Math.abs(deltaFHz);
  const signFlipsPerSec = 2 * absDf;
  const flipIntervalMs = absDf > 0 ? 1000 / (2 * absDf) : Infinity;
  const ppmAtFc = fcHz > 0 ? (absDf / fcHz) * 1e6 : Infinity;
  return { signFlipsPerSec, flipIntervalMs, ppmAtFc };
}

/**
 * Receiver SNR & intelligibility budget helper (N7):
 * SNR_in = P_r - P_n (dB), SNR_out = SNR_in - NF (dB), intelligible iff SNR_out >= requiredSnrDb.
 */
export function evaluateReceiverSnrBudget(
  prDbw: number,
  noiseDbw: number,
  nfDb: number,
  requiredSnrDb: number,
): {
  snrInDb: number;
  snrOutDb: number;
  marginDb: number;
  intelligible: boolean;
} {
  const snrInDb = prDbw - noiseDbw;
  const snrOutDb = snrInDb - nfDb;
  const marginDb = snrOutDb - requiredSnrDb;
  return {
    snrInDb,
    snrOutDb,
    marginDb,
    intelligible: snrOutDb >= requiredSnrDb,
  };
}

/**
 * Channel received power, baseband reference SNR (gamma = P_R / (N0 * W)),
 * and pre-detection SNR (P_R / (N0 * B_T)) from P_t (W), channel loss (dB), and two-sided PSD N0/2 (W/Hz) (N9).
 */
export function computeChannelSnrBudget(
  ptWatt: number,
  channelLossDb: number,
  n0TwoSidedWPerHz: number,
  wHz: number,
  btHz: number = 2 * wHz,
): {
  prWatt: number;
  n0OneSidedWPerHz: number;
  snrRefLinear: number;
  snrRefDb: number;
  snrPreLinear: number;
  snrPreDb: number;
} {
  const lossLin = dbToPowerRatio(channelLossDb);
  const prWatt = lossLin > 0 ? ptWatt / lossLin : 0;
  const n0OneSidedWPerHz = 2 * n0TwoSidedWPerHz;
  const snrRefLinear = n0OneSidedWPerHz * wHz > 0 ? prWatt / (n0OneSidedWPerHz * wHz) : Infinity;
  const snrPreLinear = n0OneSidedWPerHz * btHz > 0 ? prWatt / (n0OneSidedWPerHz * btHz) : Infinity;
  return {
    prWatt,
    n0OneSidedWPerHz,
    snrRefLinear,
    snrRefDb: powerRatioToDb(snrRefLinear, -120),
    snrPreLinear,
    snrPreDb: powerRatioToDb(snrPreLinear, -120),
  };
}
