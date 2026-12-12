/**
 * Pure DSP SNR & Figure-of-Merit Explorer Engine for ECEG-3174 (Step 3, S3-01 & N8).
 *
 * Uses calibrated complex-baseband simulation (justified by F11) so all five analog
 * modulation schemes (AM envelope, DSB-SC coherent, SSB coherent, FM discriminator,
 * PM phase detector) and the Baseband Reference System share identical:
 *   - Received passband power P_R = 1.0 W (1 ohm)
 *   - One-sided channel AWGN PSD N0 (two-sided N0/2 -> band noise power N0 * B)
 *   - Message bandwidth W and message tone m(t) = Am * cos(2 * pi * fm * t)
 *
 * First-principles complex-baseband noise calibration:
 *   - Independent white Gaussian nI, nQ with sample variance E[nI^2] = E[nQ^2] = N0 * fs
 *   - Symmetric BPF [-B_T/2, +B_T/2]: E[nI^2] = E[nQ^2] = N0 * B_T, passband P_N = N0 * B_T
 *   - Single-sided USB BPF (0, +W]: E[|n_tilde|^2] = 2 * N0 * W, E[nI^2] = E[nQ^2] = N0 * W,
 *     passband P_N = 0.5 * E[|n_tilde|^2] = N0 * W.
 *   This directly reproduces:
 *   - SSB has +3.01 dB higher pre-detection SNR than DSB-SC at equal P_R, N0, W
 *   - SSB and DSB-SC have EQUAL post-detection SNR = SNR_ref = P_R / (N0 * W) (F = 1)
 *   - AM (mu=1 tone): F = 1/3 (-4.77 dB) above threshold, envelope threshold knee near 10 dB
 *   - FM (tone deviation ratio D = Df/W): F = 1.5 * D^2 above threshold, click threshold knee ~10 dB
 *   - PM (sensitivity kp rad/V): F = kp^2 * Pm above threshold, phase-slip threshold knee ~10 dB
 */

import { generateAwgnSamples, measureOutputSnr } from './channel';
import { fftInPlace } from './fft';
import { dbToPowerRatio, powerRatioToDb } from './math';

export type SnrSchemeId = 'baseband' | 'am' | 'dsb_sc' | 'ssb' | 'fm' | 'pm';

export type SnrSweepAxis = 'snr_pre' | 'snr_ref';

export interface SnrExplorerParams {
  /** Baseband reference SNR_ref = P_R / (N0 * W) in dB (used for single-point comparison). */
  snrRefDb: number;
  /** AM modulation index mu in [0.1, 1.0] (default 1.0 for N8). */
  amMu: number;
  /** FM deviation ratio D = Df / W (default 2.0 for N8 -> F = 1.5 * D^2 = 6). */
  fmDeviationRatioD: number;
  /** PM phase sensitivity kp in rad/V (default 2.0 rad/V -> F = kp^2 * Pm = 2). */
  pmKpRadPerV: number;
  /** Message tone frequency fm in Hz (default 512 Hz, coherent with fs=65536). */
  fmToneHz?: number;
  /** Message bandwidth W in Hz (default 1024 Hz). */
  wHz?: number;
  /** Sample count (power of 2; default 16384 for single-point, 8192 for sweep). */
  numSamples?: number;
  /** Complex-baseband sampling rate in Hz (default 65536 Hz). */
  fsHz?: number;
  /** Deterministic PRNG seed. */
  seed?: number;
}

export interface SchemeSnrMetrics {
  id: SnrSchemeId;
  label: string;
  detectorLabel: string;
  btHz: number;
  btRatioW: number;
  prWatt: number;
  n0OneSidedWPerHz: number;
  snrRefTheoryLinear: number;
  snrRefTheoryDb: number;
  snrPreMeasuredLinear: number;
  snrPreMeasuredDb: number;
  snrPreTheoryLinear: number;
  snrPreTheoryDb: number;
  snrPostMeasuredLinear: number;
  snrPostMeasuredDb: number;
  snrPostTheoryLinear: number;
  snrPostTheoryDb: number;
  fomMeasuredLinear: number;
  fomMeasuredDb: number;
  fomTheoryLinear: number;
  fomTheoryDb: number;
  fomDiffDb: number;
  thresholdPenaltyDb: number;
  belowThresholdWarning: boolean;
}

export interface SnrExplorerSnapshot {
  params: Required<SnrExplorerParams>;
  messagePowerWatt: number;
  schemes: SchemeSnrMetrics[];
  byId: Record<SnrSchemeId, SchemeSnrMetrics>;
  /** Direct SSB vs DSB-SC pre-detection SNR difference (measured ~ +3.01 dB). */
  ssbVsDsbPreGainMeasuredDb: number;
  ssbVsDsbPreGainTheoryDb: number;
  /** Direct SSB vs DSB-SC post-detection SNR difference (measured ~ 0.00 dB). */
  ssbVsDsbPostDiffMeasuredDb: number;
  ssbVsDsbPostDiffTheoryDb: number;
  /** FM Figure of Merit vs D curve for comparison chart (D from 0.5 to 4.0). */
  fmFomVsDCurve: {
    dValues: Float64Array;
    fmTheoryDb: Float64Array;
    fmMeasuredDb: Float64Array;
    pmTheoryDb: Float64Array;
    dsbSsbTheoryDb: Float64Array;
    amTheoryDb: Float64Array;
  };
}

export interface SnrSweepResult {
  axis: SnrSweepAxis;
  xDb: Float64Array;
  basebandRefDb: Float64Array;
  amMeasuredDb: Float64Array;
  amTheoryDb: Float64Array;
  dsbMeasuredDb: Float64Array;
  dsbTheoryDb: Float64Array;
  ssbMeasuredDb: Float64Array;
  ssbTheoryDb: Float64Array;
  fmMeasuredDb: Float64Array;
  fmTheoryDb: Float64Array;
  pmMeasuredDb: Float64Array;
  pmTheoryDb: Float64Array;
}

export function createDefaultSnrExplorerParams(): SnrExplorerParams {
  return {
    snrRefDb: 22,
    amMu: 1.0,
    fmDeviationRatioD: 2.0,
    pmKpRadPerV: 2.0,
    fmToneHz: 256,
    wHz: 2048,
    numSamples: 32768,
    fsHz: 65536,
    seed: 3174,
  };
}

/**
 * Brickwall complex-baseband FFT filter keeping bins in [fLowHz, fHighHz]
 * (where negative frequencies are in [-fs/2, 0) and positive in [0, fs/2]).
 * If strictLower is true, bin f === fLowHz is excluded (used for SSB (0, +W]).
 */
function brickwallComplexFilter(
  reIn: Float64Array,
  imIn: Float64Array,
  fsHz: number,
  fLowHz: number,
  fHighHz: number,
  strictLower: boolean = false,
): { re: Float64Array; im: Float64Array } {
  const n = reIn.length;
  const re = new Float64Array(reIn);
  const im = new Float64Array(imIn);
  fftInPlace(re, im, false);

  const df = fsHz / n;
  const half = n / 2;
  const eps = 1e-9;

  for (let k = 0; k < n; k++) {
    const f = k <= half ? k * df : (k - n) * df;
    const passLow = strictLower ? f > fLowHz + eps : f >= fLowHz - eps;
    const passHigh = f <= fHighHz + eps;
    if (!(passLow && passHigh)) {
      re[k] = 0;
      im[k] = 0;
    }
  }

  fftInPlace(re, im, true);
  return { re, im };
}

/** Brickwall real baseband LPF keeping |f| <= cutoffHz and optionally removing DC. */
function brickwallRealLowpass(
  x: Float64Array,
  fsHz: number,
  cutoffHz: number,
  removeDc: boolean = true,
): Float64Array {
  const n = x.length;
  const re = new Float64Array(x);
  const im = new Float64Array(n);
  fftInPlace(re, im, false);

  const df = fsHz / n;
  const half = n / 2;
  const eps = 1e-9;

  for (let k = 0; k < n; k++) {
    const fAbs = k <= half ? k * df : (n - k) * df;
    if (fAbs > cutoffHz + eps || (removeDc && k === 0)) {
      re[k] = 0;
      im[k] = 0;
    }
  }

  fftInPlace(re, im, true);
  return re;
}

/** Unwrap phase sequence in radians so consecutive jumps stay within (-pi, +pi]. */
function unwrapPhase(wrapped: Float64Array): Float64Array {
  const n = wrapped.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  out[0] = wrapped[0];
  let offset = 0;
  for (let i = 1; i < n; i++) {
    let diff = wrapped[i] - wrapped[i - 1];
    while (diff > Math.PI) {
      offset -= 2 * Math.PI;
      diff -= 2 * Math.PI;
    }
    while (diff < -Math.PI) {
      offset += 2 * Math.PI;
      diff += 2 * Math.PI;
    }
    out[i] = wrapped[i] + offset;
  }
  return out;
}

/** Compute mean passband power 0.5 * E[re^2 + im^2] of a complex envelope. */
function complexEnvelopePassbandPower(re: Float64Array, im: Float64Array): number {
  const n = re.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += re[i] * re[i] + im[i] * im[i];
  }
  return (0.5 * sum) / Math.max(1, n);
}

/** Compute mean real power E[x^2]. */
function realMeanPower(x: Float64Array): number {
  const n = x.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += x[i] * x[i];
  }
  return sum / Math.max(1, n);
}

/** Conjugate-product complex-baseband FM discriminator returning instantaneous frequency in Hz. */
function fmDiscriminatorHz(rI: Float64Array, rQ: Float64Array, fsHz: number): Float64Array {
  const n = rI.length;
  const out = new Float64Array(n);
  const scale = fsHz / (2 * Math.PI);
  for (let i = 1; i < n; i++) {
    const iPrev = rI[i - 1];
    const qPrev = rQ[i - 1];
    const iCurr = rI[i];
    const qCurr = rQ[i];
    const cross = iPrev * qCurr - qPrev * iCurr;
    const dot = iPrev * iCurr + qPrev * qCurr;
    out[i] = scale * Math.atan2(cross, dot);
  }
  if (n > 1) out[0] = out[1];
  return out;
}

/**
 * Evaluate a single modulation scheme at a specified one-sided N0 and received power P_R = 1.0 W.
 */
export function evaluateSingleSchemeSnr(
  scheme: SnrSchemeId,
  n0OneSidedWPerHz: number,
  cfg: Required<SnrExplorerParams>,
): SchemeSnrMetrics {
  const { amMu, fmDeviationRatioD, pmKpRadPerV, fmToneHz, wHz, numSamples, fsHz, seed } = cfg;
  const prWatt = 1.0;
  const amV = 1.0;
  const pmWatt = 0.5 * amV * amV; // 0.5 W for unit cosine tone

  // Generate coherent message tone m(t) = cos(2*pi*fm*t) and its Hilbert transform m_hat(t) = sin(2*pi*fm*t)
  const m = new Float64Array(numSamples);
  const mHat = new Float64Array(numSamples);
  const twoPiFmOverFs = (2 * Math.PI * fmToneHz) / fsHz;
  for (let i = 0; i < numSamples; i++) {
    const ph = twoPiFmOverFs * i;
    m[i] = amV * Math.cos(ph);
    mHat[i] = amV * Math.sin(ph);
  }

  const snrRefTheoryLinear = prWatt / (n0OneSidedWPerHz * wHz);
  const snrRefTheoryDb = powerRatioToDb(snrRefTheoryLinear, -120);

  // Scheme-specific seed offset so schemes share identical statistics without artificial lock-step bias
  const schemeSeedOffset: Record<SnrSchemeId, number> = {
    baseband: 11,
    am: 23,
    dsb_sc: 37,
    ssb: 53,
    fm: 71,
    pm: 97,
  };
  const baseSeed = seed + schemeSeedOffset[scheme];

  // --- Baseband Reference System ---
  if (scheme === 'baseband') {
    const btHz = wHz;
    const scale = Math.sqrt(prWatt / pmWatt); // sqrt(2) -> E[s^2] = 1 W
    const sClean = new Float64Array(numSamples);
    for (let i = 0; i < numSamples; i++) sClean[i] = scale * m[i];

    // Real white noise with one-sided PSD N0 -> sample variance N0 * fs / 2
    const sigmaReal = Math.sqrt(Math.max(0, n0OneSidedWPerHz * (fsHz * 0.5)));
    const rawNoise = generateAwgnSamples(numSamples, sigmaReal, baseSeed);
    const filtNoise = brickwallRealLowpass(rawNoise, fsHz, wHz, false);

    const rNoisy = new Float64Array(numSamples);
    for (let i = 0; i < numSamples; i++) rNoisy[i] = sClean[i] + filtNoise[i];

    const pSig = realMeanPower(sClean);
    const pNoise = realMeanPower(filtNoise);
    const snrPreMeasuredLinear = pNoise > 1e-30 ? pSig / pNoise : Infinity;
    const snrPreTheoryLinear = prWatt / (n0OneSidedWPerHz * btHz);
    const fomTheoryLinear = 1.0;
    const snrPostTheoryLinear = fomTheoryLinear * snrRefTheoryLinear;
    const snrPostTheoryDb = powerRatioToDb(snrPostTheoryLinear, -120);

    const outSnr = measureOutputSnr(rNoisy, sClean, snrRefTheoryLinear, snrPostTheoryDb, 0.1);
    const fomTheoryDb = 0;
    return {
      id: 'baseband',
      label: 'Baseband Ref',
      detectorLabel: 'Ideal LPF [0, W]',
      btHz,
      btRatioW: 1,
      prWatt,
      n0OneSidedWPerHz,
      snrRefTheoryLinear,
      snrRefTheoryDb,
      snrPreMeasuredLinear,
      snrPreMeasuredDb: powerRatioToDb(snrPreMeasuredLinear, -120),
      snrPreTheoryLinear,
      snrPreTheoryDb: powerRatioToDb(snrPreTheoryLinear, -120),
      snrPostMeasuredLinear: outSnr.snrOutMeasuredLinear,
      snrPostMeasuredDb: outSnr.snrOutMeasuredDb,
      snrPostTheoryLinear,
      snrPostTheoryDb,
      fomMeasuredLinear: outSnr.figureOfMeritMeasuredLinear,
      fomMeasuredDb: outSnr.figureOfMeritMeasuredDb,
      fomTheoryLinear,
      fomTheoryDb,
      fomDiffDb: outSnr.figureOfMeritMeasuredDb - fomTheoryDb,
      thresholdPenaltyDb: outSnr.thresholdPenaltyDb,
      belowThresholdWarning: false,
    };
  }

  // --- Complex-baseband carrier + noise for passband schemes ---
  const sI = new Float64Array(numSamples);
  const sQ = new Float64Array(numSamples);

  let label = '';
  let detectorLabel = '';
  let btHz = 2 * wHz;
  let fLowBpf = -wHz;
  let fHighBpf = wHz;
  let strictLowerBpf = false;
  let fomTheoryLinear = 1.0;

  if (scheme === 'am') {
    label = `AM (mu=${amMu.toFixed(2)})`;
    detectorLabel = 'Envelope detector';
    btHz = 2 * wHz;
    fLowBpf = -wHz;
    fHighBpf = wHz;
    const mu2Pm = amMu * amMu * pmWatt;
    const acV = Math.sqrt((2 * prWatt) / (1 + mu2Pm));
    for (let i = 0; i < numSamples; i++) {
      sI[i] = acV * (1 + amMu * m[i]);
      sQ[i] = 0;
    }
    fomTheoryLinear = mu2Pm / (1 + mu2Pm);
  } else if (scheme === 'dsb_sc') {
    label = 'DSB-SC';
    detectorLabel = 'Coherent product';
    btHz = 2 * wHz;
    fLowBpf = -wHz;
    fHighBpf = wHz;
    const acV = Math.sqrt((2 * prWatt) / pmWatt);
    for (let i = 0; i < numSamples; i++) {
      sI[i] = acV * m[i];
      sQ[i] = 0;
    }
    fomTheoryLinear = 1.0;
  } else if (scheme === 'ssb') {
    label = 'SSB (USB)';
    detectorLabel = 'Coherent product';
    btHz = wHz;
    fLowBpf = 0;
    fHighBpf = wHz;
    strictLowerBpf = true;
    const acV = Math.sqrt(prWatt / pmWatt);
    for (let i = 0; i < numSamples; i++) {
      sI[i] = acV * m[i];
      sQ[i] = acV * mHat[i];
    }
    fomTheoryLinear = 1.0;
  } else if (scheme === 'fm') {
    label = `FM (D=${fmDeviationRatioD.toFixed(2)})`;
    detectorLabel = 'Frequency discriminator';
    const dfHz = fmDeviationRatioD * wHz;
    const beta = dfHz / fmToneHz;
    btHz = 2 * (dfHz + wHz);
    fLowBpf = -btHz / 2;
    fHighBpf = btHz / 2;
    const acV = Math.sqrt(2 * prWatt);
    for (let i = 0; i < numSamples; i++) {
      const phi = beta * mHat[i]; // integral of cos(2pi fm t) * 2pi Df = (Df/fm) sin(2pi fm t)
      sI[i] = acV * Math.cos(phi);
      sQ[i] = acV * Math.sin(phi);
    }
    // F_FM = 3 * kf^2 * Pm / W^2 = 1.5 * D^2 for tone (Am = 1, Pm = 0.5)
    fomTheoryLinear = 3 * fmDeviationRatioD * fmDeviationRatioD * pmWatt;
  } else {
    // PM
    label = `PM (kp=${pmKpRadPerV.toFixed(2)})`;
    detectorLabel = 'Unwrapped phase detector';
    const dfMaxPmHz = pmKpRadPerV * amV * wHz;
    btHz = 2 * (dfMaxPmHz + wHz);
    fLowBpf = -btHz / 2;
    fHighBpf = btHz / 2;
    const acV = Math.sqrt(2 * prWatt);
    for (let i = 0; i < numSamples; i++) {
      const phi = pmKpRadPerV * m[i];
      sI[i] = acV * Math.cos(phi);
      sQ[i] = acV * Math.sin(phi);
    }
    // F_PM = kp^2 * Pm
    fomTheoryLinear = pmKpRadPerV * pmKpRadPerV * pmWatt;
  }

  // Generate complex-baseband white Gaussian noise: E[wI^2] = E[wQ^2] = N0 * fs
  const sigmaIq = Math.sqrt(Math.max(0, n0OneSidedWPerHz * fsHz));
  const wI = generateAwgnSamples(numSamples, sigmaIq, baseSeed);
  const wQ = generateAwgnSamples(numSamples, sigmaIq, baseSeed + 10007);

  // Ideal receiver pre-detection BPF
  const sFilt = brickwallComplexFilter(sI, sQ, fsHz, fLowBpf, fHighBpf, strictLowerBpf);
  const nFilt = brickwallComplexFilter(wI, wQ, fsHz, fLowBpf, fHighBpf, strictLowerBpf);

  const rI = new Float64Array(numSamples);
  const rQ = new Float64Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    rI[i] = sFilt.re[i] + nFilt.re[i];
    rQ[i] = sFilt.im[i] + nFilt.im[i];
  }

  const pSigPre = complexEnvelopePassbandPower(sFilt.re, sFilt.im);
  const pNoisePre = complexEnvelopePassbandPower(nFilt.re, nFilt.im);
  const snrPreMeasuredLinear = pNoisePre > 1e-30 ? pSigPre / pNoisePre : Infinity;
  const snrPreTheoryLinear = prWatt / (n0OneSidedWPerHz * btHz);
  const snrPreMeasuredDb = powerRatioToDb(snrPreMeasuredLinear, -120);
  const snrPreTheoryDb = powerRatioToDb(snrPreTheoryLinear, -120);

  // Run identical demodulator + post-detection baseband LPF [-W, +W] on noisy & clean signals
  let yNoisyRaw: Float64Array;
  let yCleanRaw: Float64Array;

  if (scheme === 'am') {
    yNoisyRaw = new Float64Array(numSamples);
    yCleanRaw = new Float64Array(numSamples);
    for (let i = 0; i < numSamples; i++) {
      yNoisyRaw[i] = Math.hypot(rI[i], rQ[i]);
      yCleanRaw[i] = Math.hypot(sFilt.re[i], sFilt.im[i]);
    }
  } else if (scheme === 'dsb_sc' || scheme === 'ssb') {
    yNoisyRaw = rI;
    yCleanRaw = sFilt.re;
  } else if (scheme === 'fm') {
    yNoisyRaw = fmDiscriminatorHz(rI, rQ, fsHz);
    yCleanRaw = fmDiscriminatorHz(sFilt.re, sFilt.im, fsHz);
  } else {
    // PM unwrapped phase
    const phNoisy = new Float64Array(numSamples);
    const phClean = new Float64Array(numSamples);
    for (let i = 0; i < numSamples; i++) {
      phNoisy[i] = Math.atan2(rQ[i], rI[i]);
      phClean[i] = Math.atan2(sFilt.im[i], sFilt.re[i]);
    }
    yNoisyRaw = unwrapPhase(phNoisy);
    yCleanRaw = unwrapPhase(phClean);
  }

  const yNoisy = brickwallRealLowpass(yNoisyRaw, fsHz, wHz, true);
  const yClean = brickwallRealLowpass(yCleanRaw, fsHz, wHz, true);

  const snrPostTheoryLinear = fomTheoryLinear * snrRefTheoryLinear;
  const snrPostTheoryDb = powerRatioToDb(snrPostTheoryLinear, -120);
  const fomTheoryDb = powerRatioToDb(fomTheoryLinear, -120);

  const outSnr = measureOutputSnr(yNoisy, yClean, snrRefTheoryLinear, snrPostTheoryDb, 0.1);
  const isNonlinear = scheme === 'am' || scheme === 'fm' || scheme === 'pm';
  const belowThresholdWarning = isNonlinear && (snrPreTheoryDb < 10.5 || outSnr.thresholdPenaltyDb > 2.0);

  return {
    id: scheme,
    label,
    detectorLabel,
    btHz,
    btRatioW: btHz / wHz,
    prWatt,
    n0OneSidedWPerHz,
    snrRefTheoryLinear,
    snrRefTheoryDb,
    snrPreMeasuredLinear,
    snrPreMeasuredDb,
    snrPreTheoryLinear,
    snrPreTheoryDb,
    snrPostMeasuredLinear: outSnr.snrOutMeasuredLinear,
    snrPostMeasuredDb: outSnr.snrOutMeasuredDb,
    snrPostTheoryLinear,
    snrPostTheoryDb,
    fomMeasuredLinear: outSnr.figureOfMeritMeasuredLinear,
    fomMeasuredDb: outSnr.figureOfMeritMeasuredDb,
    fomTheoryLinear,
    fomTheoryDb,
    fomDiffDb: outSnr.figureOfMeritMeasuredDb - fomTheoryDb,
    thresholdPenaltyDb: outSnr.thresholdPenaltyDb,
    belowThresholdWarning,
  };
}

/**
 * Evaluate all 5 analog modulation schemes + Baseband Reference at equal P_R, N0, and W.
 * Also computes the FM Figure-of-Merit vs deviation ratio D curve.
 */
export function evaluateAllSchemesSnr(inputParams: SnrExplorerParams): SnrExplorerSnapshot {
  const cfg: Required<SnrExplorerParams> = {
    snrRefDb: inputParams.snrRefDb,
    amMu: Math.max(0.1, Math.min(1.0, inputParams.amMu)),
    fmDeviationRatioD: Math.max(0.25, Math.min(6.0, inputParams.fmDeviationRatioD)),
    pmKpRadPerV: Math.max(0.25, Math.min(5.0, inputParams.pmKpRadPerV)),
    fmToneHz: inputParams.fmToneHz ?? 256,
    wHz: inputParams.wHz ?? 2048,
    numSamples: inputParams.numSamples ?? 32768,
    fsHz: inputParams.fsHz ?? 65536,
    seed: inputParams.seed ?? 3174,
  };

  const prWatt = 1.0;
  const snrRefLinear = dbToPowerRatio(cfg.snrRefDb);
  const n0OneSidedWPerHz = prWatt / (snrRefLinear * cfg.wHz);

  const order: SnrSchemeId[] = ['baseband', 'am', 'dsb_sc', 'ssb', 'fm', 'pm'];
  const schemes = order.map((id) => evaluateSingleSchemeSnr(id, n0OneSidedWPerHz, cfg));
  const byId = Object.fromEntries(schemes.map((s) => [s.id, s])) as Record<
    SnrSchemeId,
    SchemeSnrMetrics
  >;

  const ssbVsDsbPreGainMeasuredDb = byId.ssb.snrPreMeasuredDb - byId.dsb_sc.snrPreMeasuredDb;
  const ssbVsDsbPreGainTheoryDb = byId.ssb.snrPreTheoryDb - byId.dsb_sc.snrPreTheoryDb;
  const ssbVsDsbPostDiffMeasuredDb = byId.ssb.snrPostMeasuredDb - byId.dsb_sc.snrPostMeasuredDb;
  const ssbVsDsbPostDiffTheoryDb = byId.ssb.snrPostTheoryDb - byId.dsb_sc.snrPostTheoryDb;

  // Build FM Figure-of-Merit vs D comparison curve (measured high-SNR at SNR_ref = 30 dB)
  const dGrid = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0];
  const dValues = new Float64Array(dGrid);
  const fmTheoryDb = new Float64Array(dGrid.length);
  const fmMeasuredDb = new Float64Array(dGrid.length);
  const pmTheoryDb = new Float64Array(dGrid.length);
  const dsbSsbTheoryDb = new Float64Array(dGrid.length);
  const amTheoryDb = new Float64Array(dGrid.length);

  const curveSnrRefLin = dbToPowerRatio(30); // well above threshold for all D <= 4
  const curveN0 = prWatt / (curveSnrRefLin * cfg.wHz);
  const curveCfg: Required<SnrExplorerParams> = {
    ...cfg,
    numSamples: Math.min(cfg.numSamples, 8192),
    snrRefDb: 30,
  };

  for (let i = 0; i < dGrid.length; i++) {
    const d = dGrid[i];
    const res = evaluateSingleSchemeSnr('fm', curveN0, { ...curveCfg, fmDeviationRatioD: d });
    fmTheoryDb[i] = res.fomTheoryDb;
    fmMeasuredDb[i] = res.fomMeasuredDb;
    pmTheoryDb[i] = byId.pm.fomTheoryDb;
    dsbSsbTheoryDb[i] = 0;
    amTheoryDb[i] = byId.am.fomTheoryDb;
  }

  return {
    params: cfg,
    messagePowerWatt: 0.5,
    schemes,
    byId,
    ssbVsDsbPreGainMeasuredDb,
    ssbVsDsbPreGainTheoryDb,
    ssbVsDsbPostDiffMeasuredDb,
    ssbVsDsbPostDiffTheoryDb,
    fmFomVsDCurve: {
      dValues,
      fmTheoryDb,
      fmMeasuredDb,
      pmTheoryDb,
      dsbSsbTheoryDb,
      amTheoryDb,
    },
  };
}

/**
 * Sweep either pre-detection SNR_pre (dB) or baseband reference SNR_ref (dB)
 * across all 5 analog modulation schemes, returning measured and high-SNR theory SNR_post curves.
 */
export function runSnrSweep(
  inputParams: SnrExplorerParams,
  axis: SnrSweepAxis = 'snr_pre',
): SnrSweepResult {
  const cfg: Required<SnrExplorerParams> = {
    snrRefDb: inputParams.snrRefDb,
    amMu: Math.max(0.1, Math.min(1.0, inputParams.amMu)),
    fmDeviationRatioD: Math.max(0.25, Math.min(6.0, inputParams.fmDeviationRatioD)),
    pmKpRadPerV: Math.max(0.25, Math.min(5.0, inputParams.pmKpRadPerV)),
    fmToneHz: inputParams.fmToneHz ?? 256,
    wHz: inputParams.wHz ?? 2048,
    numSamples: 8192, // fast interactive sweep (< 45 ms total)
    fsHz: inputParams.fsHz ?? 65536,
    seed: inputParams.seed ?? 3174,
  };

  const xGrid =
    axis === 'snr_pre'
      ? [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28]
      : [4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34];

  const m = xGrid.length;
  const xDb = new Float64Array(xGrid);
  const basebandRefDb = new Float64Array(m);
  const amMeasuredDb = new Float64Array(m);
  const amTheoryDb = new Float64Array(m);
  const dsbMeasuredDb = new Float64Array(m);
  const dsbTheoryDb = new Float64Array(m);
  const ssbMeasuredDb = new Float64Array(m);
  const ssbTheoryDb = new Float64Array(m);
  const fmMeasuredDb = new Float64Array(m);
  const fmTheoryDb = new Float64Array(m);
  const pmMeasuredDb = new Float64Array(m);
  const pmTheoryDb = new Float64Array(m);

  const prWatt = 1.0;
  const wHz = cfg.wHz;

  // Scheme B_T values (for converting target SNR_pre -> N0 = P_R / (SNR_pre * B_T))
  const btMap: Record<Exclude<SnrSchemeId, 'baseband'>, number> = {
    am: 2 * wHz,
    dsb_sc: 2 * wHz,
    ssb: wHz,
    fm: 2 * (cfg.fmDeviationRatioD + 1) * wHz,
    pm: 2 * (cfg.pmKpRadPerV + 1) * wHz,
  };

  for (let i = 0; i < m; i++) {
    const xValDb = xGrid[i];
    const xLin = dbToPowerRatio(xValDb);
    basebandRefDb[i] = xValDb;

    const getN0 = (scheme: Exclude<SnrSchemeId, 'baseband'>) =>
      axis === 'snr_pre' ? prWatt / (xLin * btMap[scheme]) : prWatt / (xLin * wHz);

    const pointCfg = { ...cfg, seed: cfg.seed + i * 131 };

    const amRes = evaluateSingleSchemeSnr('am', getN0('am'), pointCfg);
    const dsbRes = evaluateSingleSchemeSnr('dsb_sc', getN0('dsb_sc'), pointCfg);
    const ssbRes = evaluateSingleSchemeSnr('ssb', getN0('ssb'), pointCfg);
    const fmRes = evaluateSingleSchemeSnr('fm', getN0('fm'), pointCfg);
    const pmRes = evaluateSingleSchemeSnr('pm', getN0('pm'), pointCfg);

    amMeasuredDb[i] = amRes.snrPostMeasuredDb;
    amTheoryDb[i] = amRes.snrPostTheoryDb;
    dsbMeasuredDb[i] = dsbRes.snrPostMeasuredDb;
    dsbTheoryDb[i] = dsbRes.snrPostTheoryDb;
    ssbMeasuredDb[i] = ssbRes.snrPostMeasuredDb;
    ssbTheoryDb[i] = ssbRes.snrPostTheoryDb;
    fmMeasuredDb[i] = fmRes.snrPostMeasuredDb;
    fmTheoryDb[i] = fmRes.snrPostTheoryDb;
    pmMeasuredDb[i] = pmRes.snrPostMeasuredDb;
    pmTheoryDb[i] = pmRes.snrPostTheoryDb;
  }

  return {
    axis,
    xDb,
    basebandRefDb,
    amMeasuredDb,
    amTheoryDb,
    dsbMeasuredDb,
    dsbTheoryDb,
    ssbMeasuredDb,
    ssbTheoryDb,
    fmMeasuredDb,
    fmTheoryDb,
    pmMeasuredDb,
    pmTheoryDb,
  };
}
