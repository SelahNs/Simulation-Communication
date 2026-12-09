/**
 * Pure TypeScript AM-family demodulator models for ECEG-3174 (Chunk 4):
 * - Diode + RC Envelope Detector (half-wave peak charging + exponential RC discharge,
 *   10/fc ripple bound and Haykin/Lathi diagonal-clipping bound)
 * - Coherent (Synchronous) Product Detector (LO phase error phi, freq offset deltaF,
 *   quadrature null for AM/DSB-SC, phase distortion / pitch shift for SSB)
 * - Squaring Loop Carrier Recovery (s^2 -> narrowband 2fc BPF -> PLL -> /2 + 180 deg ambiguity)
 * - Costas Loop Carrier Recovery (I/Q arms -> product discriminator -> 2nd-order PI loop -> 180 deg ambiguity)
 *
 * Pure DSP: zero DOM / React / window dependencies.
 */

import { idealBandpassFft, idealLowpassFft } from './filters';
import { computeSignalStats } from './math';
import {
  measureToneAmplitudeAtFreq,
  type ModScheme,
} from './modulators';
import { analyticSignal } from './transforms';

export type DemodType = 'envelope' | 'coherent' | 'squaring_loop' | 'costas_loop';

export interface DemodulatorParams {
  type: DemodType;
  /** Envelope detector RC time constant in microseconds (us). */
  rcUs: number;
  /** Whether Envelope Detector RC is auto-selected inside [10/fc, RC_max_diag]. */
  envelopeAutoRc: boolean;
  /** Coherent detector LO phase error in degrees [-180, +180]. */
  loPhaseErrDeg: number;
  /** Coherent detector LO frequency offset in Hz [-500, +500]. */
  loFreqOffsetHz: number;
  /** Unknown incoming carrier phase offset theta_in (deg) for Squaring/Costas loop testing. */
  incomingCarrierPhaseDeg: number;
  /** Toggle +180 deg phase ambiguity in Squaring Loop /2 divider. */
  squaringInvert180: boolean;
  /** Costas/Squaring loop natural frequency fn (Hz). 0 = auto. */
  loopNaturalFreqHz: number;
}

export interface TxDemodMetadata {
  scheme: ModScheme;
  effectiveAcV: number;
  kaEffectivePerV: number;
  muTheory: number;
  overModulated: boolean;
  ssbSideband?: 'usb' | 'lsb';
  vsbWithCarrier?: boolean;
  vsbCarrierScale?: number;
  messagePowerWatt: number;
}

export interface EnvelopeRcBounds {
  rcInvFcUs: number;
  rcMinRippleUs: number; // 10 / fc
  rcMaxDiagUs: number | null; // sqrt(1 - mu^2) / (2*pi*W*mu) when 0 < mu < 1
  rcInvWUs: number; // 1 / W
  rcRecommendedUs: number;
}

export interface DemodulationMetrics {
  /** Normalized RMS error (percent of original message RMS) evaluated over steady-state window. */
  rmsErrorPct: number;
  /** Normalized RMS error after optimal +/- sign alignment (useful when 180 deg ambiguity inverts m(t)). */
  rmsErrorAlignedPct: number;
  /** Pearson correlation with original message m(t) over steady-state window (-1 to +1). */
  correlation: number;
  /** Recovered output power E[m_hat^2] in steady state (W, 1 ohm load). */
  recoveredPowerWatt: number;
  /** Original message power E[m^2] over same steady-state window (W). */
  originalPowerWatt: number;
  /** Gain ratio sqrt(P_rec / P_orig) in steady state. */
  amplitudeGainRatio: number;
  /** Theoretical amplitude gain ratio (e.g. |cos(phi)| for coherent AM/DSB-SC, 1 for SSB). */
  amplitudeGainTheory: number | null;
  /** Envelope RC bounds (populated for envelope detector). */
  envelopeBounds: EnvelopeRcBounds | null;
  /** Effective RC used (us) for envelope detector. */
  rcUsedUs: number | null;
  /** True when RC < 10 / fc (carrier ripple risk). */
  rcTooSmallWarning: boolean;
  /** True when RC > RC_max_diag (diagonal clipping). */
  diagonalClippingWarning: boolean;
  /** True when envelope detector is applied to over-modulated AM (mu > 1). */
  envelopeOverModWarning: boolean;
  /** True when envelope detector is applied to suppressed-carrier scheme (DSB-SC, SSB, VSB-SC). */
  suppressedCarrierEnvelopeWarning: boolean;
  /** True when coherent detector suffers near-quadrature null (|cos(phi)| < 0.05 on AM/DSB/VSB). */
  quadratureNullWarning: boolean;
  /** True when Squaring/Costas loop is applied to SSB (carrier recovery loops require symmetric sidebands). */
  loopSchemeWarning: boolean;
  /** Squarer 2*fc spectral line one-sided amplitude (V) measured vs theory. */
  squarer2fcMeasuredV: number | null;
  squarer2fcTheoryV: number | null;
  /** Loop steady-state recovered carrier phase (deg) & residual error (deg). */
  loopFinalPhaseDeg: number | null;
  loopFinalErrorDeg: number | null;
  /** True when Squaring or Costas loop locked within 5 deg of 0 or 180 deg. */
  loopLocked: boolean;
  /** True when recovered signal locked to the 180 deg inverted phase equilibrium (-m(t)). */
  loopInverted180: boolean;
  /** Approximate time (ms) until loop phase error settles within 5 deg of equilibrium. */
  loopLockTimeMs: number | null;
}

export interface DemodulatedSignalResult {
  type: DemodType;
  fsHz: number;
  fcHz: number;
  /** Demodulated baseband waveform m_hat(t), scaled to Volts to overlay directly on m(t). */
  recovered: Float64Array;
  /** Raw detector output before DC block & rescaling (e.g., capacitor voltage v_c(t) for envelope detector). */
  rawDetectorOutput: Float64Array;
  /** Instantaneous waveform error m_hat(t) - m(t) (V). */
  errorWaveform: Float64Array;
  /** Squarer output v_sq(t) = s^2(t) when Squaring Loop is active. */
  squarerSamples?: Float64Array;
  /** Loop VCO recovered phase trajectory phi_hat(t) in degrees (Squaring & Costas loops). */
  loopPhaseTrajectoryDeg?: Float64Array;
  /** Loop residual phase error theta_e(t) = theta_in - phi_hat(t) wrapped to [-180, 180] deg. */
  loopErrorTrajectoryDeg?: Float64Array;
  metrics: DemodulationMetrics;
}

/**
 * Shift carrier phase of any passband real signal s(t) by phaseDeg using its analytic signal:
 * s_shifted(t) = Re{ s_+(t) * exp(j * phaseRad) }.
 * Preserves baseband message envelope identically while shifting carrier phase.
 */
export function shiftPassbandCarrierPhase(
  samples: Float64Array,
  phaseDeg: number,
): Float64Array {
  if (Math.abs(phaseDeg) < 1e-9) return samples.slice();
  const { re, im } = analyticSignal(samples);
  const rad = (phaseDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const out = new Float64Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = re[i] * c - im[i] * s;
  }
  return out;
}

/** Wrap angle in radians to [-pi, +pi]. */
function wrapPi(rad: number): number {
  let x = (rad + Math.PI) % (2 * Math.PI);
  if (x < 0) x += 2 * Math.PI;
  return x - Math.PI;
}

/**
 * Compute textbook Envelope Detector RC time-constant bounds:
 * - Carrier ripple avoidance: RC >> 1/fc (practical bound RC >= 10/fc)
 * - Diagonal clipping avoidance (tone/bandlimited W, index mu < 1):
 *   RC <= sqrt(1 - mu^2) / (2 * pi * W * mu)
 * - General baseband tracking bound: RC << 1/W
 */
export function computeEnvelopeRcBounds(
  fcHz: number,
  wHz: number,
  mu: number,
): EnvelopeRcBounds {
  const safeFc = Math.max(1, fcHz);
  const safeW = Math.max(1, wHz);
  const rcInvFcUs = (1 / safeFc) * 1e6;
  const rcMinRippleUs = (10 / safeFc) * 1e6;
  const rcInvWUs = (1 / safeW) * 1e6;

  let rcMaxDiagUs: number | null = null;
  if (mu > 1e-6 && mu < 1 - 1e-6) {
    rcMaxDiagUs = (Math.sqrt(1 - mu * mu) / (2 * Math.PI * safeW * mu)) * 1e6;
  } else if (mu <= 1e-6) {
    rcMaxDiagUs = (1 / (2 * Math.PI * safeW)) * 1e6;
  }

  const upperUs =
    rcMaxDiagUs !== null
      ? Math.min(rcMaxDiagUs, 0.25 * rcInvWUs)
      : Math.min(0.15 * rcInvWUs, rcMinRippleUs * 2);
  // Geometric mean inside [rcMinRippleUs, upperUs], clamped sensibly if fc/W is tight
  const rcRecommendedUs =
    upperUs > rcMinRippleUs
      ? Math.sqrt(rcMinRippleUs * upperUs)
      : Math.max(rcInvFcUs * 3, Math.min(rcMinRippleUs, upperUs > 0 ? upperUs : rcMinRippleUs));

  return {
    rcInvFcUs,
    rcMinRippleUs,
    rcMaxDiagUs,
    rcInvWUs,
    rcRecommendedUs,
  };
}

/**
 * Compute steady-state recovery error and Pearson correlation between recovered m_hat(t)
 * and reference message m(t) over index range [startIdx, endIdx).
 */
function computeRecoveryStats(
  recovered: Float64Array,
  reference: Float64Array,
  startIdx: number,
  endIdx: number,
): {
  rmsErrorPct: number;
  rmsErrorAlignedPct: number;
  correlation: number;
  recoveredPowerWatt: number;
  originalPowerWatt: number;
  amplitudeGainRatio: number;
} {
  const s = Math.max(0, Math.min(startIdx, recovered.length - 1));
  const e = Math.max(s + 1, Math.min(endIdx, recovered.length));
  const count = e - s;

  let meanR = 0;
  let meanM = 0;
  let pRec = 0;
  let pRef = 0;
  let errPosSq = 0;
  let errNegSq = 0;

  for (let i = s; i < e; i++) {
    const r = recovered[i];
    const m = reference[i];
    meanR += r;
    meanM += m;
    pRec += r * r;
    pRef += m * m;
    const dp = r - m;
    const dn = r + m;
    errPosSq += dp * dp;
    errNegSq += dn * dn;
  }
  meanR /= count;
  meanM /= count;
  pRec /= count;
  pRef /= count;

  let cov = 0;
  let varR = 0;
  let varM = 0;
  for (let i = s; i < e; i++) {
    const dr = recovered[i] - meanR;
    const dm = reference[i] - meanM;
    cov += dr * dm;
    varR += dr * dr;
    varM += dm * dm;
  }

  const correlation =
    varR > 1e-18 && varM > 1e-18 ? cov / Math.sqrt(varR * varM) : 0;
  const denom = Math.sqrt(Math.max(1e-18, pRef * count));
  const rmsErrorPct = (Math.sqrt(errPosSq) / denom) * 100;
  const rmsErrorAlignedPct = (Math.sqrt(Math.min(errPosSq, errNegSq)) / denom) * 100;
  const amplitudeGainRatio = pRef > 1e-18 ? Math.sqrt(pRec / pRef) : 0;

  return {
    rmsErrorPct,
    rmsErrorAlignedPct,
    correlation,
    recoveredPowerWatt: pRec,
    originalPowerWatt: pRef,
    amplitudeGainRatio,
  };
}

/**
 * 1) Physical Diode + RC Envelope Detector:
 *    - Diode conducts when s(t) > v_c(t): v_c[n] = s[n]
 *    - Diode off otherwise: v_c[n] = v_c[n-1] * exp(-dt / RC)
 *    - Steady-state DC blocking & amplitude scaling back to message Volts.
 */
export function demodulateEnvelope(
  rxSamples: Float64Array,
  originalMessage: Float64Array,
  fsHz: number,
  fcHz: number,
  wHz: number,
  rcUs: number,
  txMeta: TxDemodMetadata,
  envelopeAutoRc = false,
): DemodulatedSignalResult {
  const n = rxSamples.length;
  const isAmWithCarrier =
    txMeta.scheme === 'am' ||
    txMeta.scheme === 'square_law' ||
    txMeta.scheme === 'switching';
  const isVsbWithCarrier = txMeta.scheme === 'vsb' && Boolean(txMeta.vsbWithCarrier);
  const suppressedCarrierIncompat = !isAmWithCarrier && !isVsbWithCarrier;

  const bounds = computeEnvelopeRcBounds(
    fcHz,
    wHz,
    isAmWithCarrier ? txMeta.muTheory : 0.5,
  );
  const effectiveRcUs = envelopeAutoRc ? bounds.rcRecommendedUs : Math.max(0.5, rcUs);
  const rcSec = effectiveRcUs * 1e-6;
  const dt = 1 / fsHz;
  const decay = Math.exp(-dt / Math.max(1e-12, rcSec));

  // Pre-charge capacitor to initial peak so startup transient is minimal
  const vc = new Float64Array(n);
  let state = Math.max(0, rxSamples[0] ?? 0);
  // Look ahead 1 carrier period to initialize steady-state capacitor voltage
  const oneCarrierSamples = Math.min(n, Math.max(4, Math.ceil(fsHz / Math.max(1, fcHz))));
  for (let i = 0; i < oneCarrierSamples; i++) {
    if (rxSamples[i] > state) state = rxSamples[i];
  }
  for (let i = 0; i < n; i++) {
    const decayed = state * decay;
    const inp = rxSamples[i];
    state = inp > decayed ? inp : decayed;
    vc[i] = state;
  }

  // Estimate steady-state DC over last 75% of record for clean AC coupling
  const ssStart = Math.floor(n * 0.25);
  let vcMean = 0;
  let origMean = 0;
  for (let i = ssStart; i < n; i++) {
    vcMean += vc[i];
    origMean += originalMessage[i];
  }
  vcMean /= Math.max(1, n - ssStart);
  origMean /= Math.max(1, n - ssStart);

  // Scale factor converting AC envelope variation back to original message Volts
  let scale = 1;
  if (isAmWithCarrier) {
    const prod = txMeta.effectiveAcV * txMeta.kaEffectivePerV;
    scale = prod > 1e-9 ? 1 / prod : 1;
  } else if (isVsbWithCarrier) {
    // VSB+C has envelope ~ Ac_c + 0.5*Ac*m(t)
    scale = txMeta.effectiveAcV > 1e-9 ? 2 / txMeta.effectiveAcV : 1;
  } else if (txMeta.scheme === 'dsb_sc') {
    scale = txMeta.effectiveAcV > 1e-9 ? 1 / txMeta.effectiveAcV : 1;
  } else {
    scale = txMeta.effectiveAcV > 1e-9 ? 2 / txMeta.effectiveAcV : 1;
  }

  const recovered = new Float64Array(n);
  const errorWaveform = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    recovered[i] = (vc[i] - vcMean) * scale + origMean;
    errorWaveform[i] = recovered[i] - originalMessage[i];
  }

  const stats = computeRecoveryStats(recovered, originalMessage, ssStart, n);
  const rcTooSmallWarning = effectiveRcUs < bounds.rcMinRippleUs * 0.98;
  const diagonalClippingWarning =
    bounds.rcMaxDiagUs !== null
      ? effectiveRcUs > bounds.rcMaxDiagUs * 1.02
      : effectiveRcUs > bounds.rcInvWUs * 0.25;
  const envelopeOverModWarning = isAmWithCarrier && txMeta.overModulated;

  return {
    type: 'envelope',
    fsHz,
    fcHz,
    recovered,
    rawDetectorOutput: vc,
    errorWaveform,
    metrics: {
      ...stats,
      amplitudeGainTheory: suppressedCarrierIncompat || envelopeOverModWarning ? null : 1.0,
      envelopeBounds: bounds,
      rcUsedUs: effectiveRcUs,
      rcTooSmallWarning,
      diagonalClippingWarning,
      envelopeOverModWarning,
      suppressedCarrierEnvelopeWarning: suppressedCarrierIncompat,
      quadratureNullWarning: false,
      loopSchemeWarning: false,
      squarer2fcMeasuredV: null,
      squarer2fcTheoryV: null,
      loopFinalPhaseDeg: null,
      loopFinalErrorDeg: null,
      loopLocked: false,
      loopInverted180: false,
      loopLockTimeMs: null,
    },
  };
}

/**
 * 2) Coherent (Synchronous) Product Detector:
 *    v(t) = s(t) * 2 * cos(2 * pi * (fc + deltaF) * t + phi) -> LPF -> (DC block if carrier) -> scale.
 */
export function demodulateCoherent(
  rxSamples: Float64Array,
  originalMessage: Float64Array,
  fsHz: number,
  fcHz: number,
  wHz: number,
  loPhaseErrDeg: number,
  loFreqOffsetHz: number,
  txMeta: TxDemodMetadata,
): DemodulatedSignalResult {
  const n = rxSamples.length;
  const phiRad = (loPhaseErrDeg * Math.PI) / 180;
  const fLo = fcHz + loFreqOffsetHz;
  const twoPiFLoOverFs = (2 * Math.PI * fLo) / fsHz;

  const mixed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mixed[i] = 2 * rxSamples[i] * Math.cos(twoPiFLoOverFs * i + phiRad);
  }

  // LPF cutoff above message bandwidth W + |deltaF|, strictly below 2*fc - W
  const neededBw = Math.max(wHz + Math.abs(loFreqOffsetHz) + 150, wHz * 1.25);
  const maxSafeCutoff = Math.max(wHz * 1.05, Math.min(fcHz * 0.85, 2 * fcHz - wHz - 200));
  const lpfCutoffHz = Math.min(neededBw, maxSafeCutoff, fsHz * 0.45);
  const rawLpf = idealLowpassFft(mixed, fsHz, lpfCutoffHz);

  const hasCarrier =
    txMeta.scheme === 'am' ||
    txMeta.scheme === 'square_law' ||
    txMeta.scheme === 'switching' ||
    (txMeta.scheme === 'vsb' && Boolean(txMeta.vsbWithCarrier));

  // Scale factors matching exact analytical passband demodulation:
  // - AM family: LPF{2 * Ac[1 + ka m] cos(wc t) cos(wc t + phi)} = Ac cos(phi) + Ac ka m(t) cos(phi)
  // - DSB-SC: LPF{2 * Ac m cos(wc t) cos(wc t + phi)} = Ac m(t) cos(phi)
  // - SSB: LPF{2 * (Ac/2)[m cos -/+ m^ sin] cos(wc t + phi)} = (Ac/2)[m cos(phi) +/- m^ sin(phi)]
  // - VSB: LPF{2 * s_vsb cos(wc t + phi)} = (Ac/2) m(t) cos(phi) + quad_term * sin(phi) (since H(f-fc)+H(f+fc)=1)
  let scale = 1;
  let carrierDcV = 0;
  if (
    txMeta.scheme === 'am' ||
    txMeta.scheme === 'square_law' ||
    txMeta.scheme === 'switching'
  ) {
    const prod = txMeta.effectiveAcV * txMeta.kaEffectivePerV;
    scale = prod > 1e-9 ? 1 / prod : 1;
    carrierDcV = txMeta.effectiveAcV * Math.cos(phiRad);
  } else if (txMeta.scheme === 'dsb_sc') {
    scale = txMeta.effectiveAcV > 1e-9 ? 1 / txMeta.effectiveAcV : 1;
  } else if (txMeta.scheme === 'ssb') {
    scale = txMeta.effectiveAcV > 1e-9 ? 2 / txMeta.effectiveAcV : 1;
  } else {
    // VSB
    scale = txMeta.effectiveAcV > 1e-9 ? 2 / txMeta.effectiveAcV : 1;
    if (txMeta.vsbWithCarrier) {
      carrierDcV = txMeta.effectiveAcV * (txMeta.vsbCarrierScale ?? 1) * Math.cos(phiRad);
    }
  }

  // If freq offset != 0 on carrier-bearing AM, subtract carrier beat DC only when deltaF ~ 0
  const useDcSubtract = hasCarrier && Math.abs(loFreqOffsetHz) < 1e-6;
  const recovered = new Float64Array(n);
  const errorWaveform = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const val = (useDcSubtract ? rawLpf[i] - carrierDcV : rawLpf[i]) * scale;
    recovered[i] = val;
    errorWaveform[i] = val - originalMessage[i];
  }

  const stats = computeRecoveryStats(recovered, originalMessage, 0, n);
  const cosPhi = Math.abs(Math.cos(phiRad));
  const amplitudeGainTheory =
    Math.abs(loFreqOffsetHz) < 1e-6
      ? txMeta.scheme === 'ssb'
        ? 1.0 // SSB phase error preserves power (Hilbert quadrature term)
        : cosPhi // AM / DSB-SC / VSB in-phase scaling
      : null;

  const quadratureNullWarning =
    txMeta.scheme !== 'ssb' && Math.abs(loFreqOffsetHz) < 1e-6 && cosPhi < 0.05;

  return {
    type: 'coherent',
    fsHz,
    fcHz,
    recovered,
    rawDetectorOutput: rawLpf,
    errorWaveform,
    metrics: {
      ...stats,
      amplitudeGainTheory,
      envelopeBounds: null,
      rcUsedUs: null,
      rcTooSmallWarning: false,
      diagonalClippingWarning: false,
      envelopeOverModWarning: false,
      suppressedCarrierEnvelopeWarning: false,
      quadratureNullWarning,
      loopSchemeWarning: false,
      squarer2fcMeasuredV: null,
      squarer2fcTheoryV: null,
      loopFinalPhaseDeg: loPhaseErrDeg,
      loopFinalErrorDeg: loPhaseErrDeg,
      loopLocked: Math.abs(loPhaseErrDeg) < 1 && Math.abs(loFreqOffsetHz) < 1e-6,
      loopInverted180: Math.abs(Math.abs(loPhaseErrDeg) - 180) < 5,
      loopLockTimeMs: null,
    },
  };
}

/**
 * 3) Squaring Loop Carrier Recovery + Coherent Demodulator:
 *    s(t) -> ()^2 -> narrowband BPF around 2*fc -> 2nd-order PLL -> /2 (+ optional 180 deg ambiguity)
 *    -> coherent mixer -> LPF -> recovered m_hat(t).
 */
export function demodulateSquaringLoop(
  txSamples: Float64Array,
  originalMessage: Float64Array,
  fsHz: number,
  fcHz: number,
  wHz: number,
  incomingCarrierPhaseDeg: number,
  squaringInvert180: boolean,
  loopNaturalFreqHz: number,
  txMeta: TxDemodMetadata,
): DemodulatedSignalResult {
  const n = txSamples.length;
  const rxSamples = shiftPassbandCarrierPhase(txSamples, incomingCarrierPhaseDeg);
  const thetaInRad = (incomingCarrierPhaseDeg * Math.PI) / 180;

  // Step 1: Squarer v_sq(t) = s(t)^2
  const vSq = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    vSq[i] = rxSamples[i] * rxSamples[i];
  }

  // Measure exact 2*fc spectral line amplitude vs theoretical (0.5 * Ac^2 * Pm for DSB-SC)
  const line2fcMeasuredV =
    2 * fcHz < fsHz / 2 ? measureToneAmplitudeAtFreq(vSq, fsHz, 2 * fcHz) : 0;
  let line2fcTheoryV: number | null = null;
  if (txMeta.scheme === 'dsb_sc') {
    line2fcTheoryV = 0.5 * txMeta.effectiveAcV * txMeta.effectiveAcV * txMeta.messagePowerWatt;
  } else if (
    txMeta.scheme === 'am' ||
    txMeta.scheme === 'square_law' ||
    txMeta.scheme === 'switching'
  ) {
    // E[Ac^2(1 + ka m)^2] * 0.5 = 0.5 * Ac^2 * (1 + ka^2 * Pm)
    line2fcTheoryV =
      0.5 *
      txMeta.effectiveAcV *
      txMeta.effectiveAcV *
      (1 + txMeta.kaEffectivePerV * txMeta.kaEffectivePerV * txMeta.messagePowerWatt);
  } else if (txMeta.scheme === 'ssb') {
    // Pure SSB tone has NO 2*fc line (only 2*(fc +/- fm))
    line2fcTheoryV = 0;
  }

  const loopSchemeWarning = txMeta.scheme === 'ssb' || (txMeta.scheme === 'vsb' && !txMeta.vsbWithCarrier);

  // Step 2: Narrowband BPF around 2*fc to isolate cos(4*pi*fc*t + 2*theta_in)
  const bpfHalfBwHz = Math.max(150, Math.min(0.45 * wHz, 0.04 * fcHz));
  const v2fc =
    2 * fcHz + bpfHalfBwHz < fsHz / 2
      ? idealBandpassFft(vSq, fsHz, Math.max(10, 2 * fcHz - bpfHalfBwHz), 2 * fcHz + bpfHalfBwHz)
      : new Float64Array(n);

  // Normalize 2*fc tone to unit peak amplitude for PLL gain calibration
  const v2fcRms = computeSignalStats(v2fc).rmsV;
  const v2fcPeak = v2fcRms * Math.SQRT2;
  const hasTone2fc = v2fcPeak > 1e-6;

  // Step 3: 2nd-order PLL tracking 2*fc signal: phase detector -2 * v_norm * sin(4*pi*fc*t + phi2) -> sin(2*theta_in - phi2)
  const fnHz =
    loopNaturalFreqHz > 0
      ? loopNaturalFreqHz
      : Math.min(Math.max(350, 0.35 * wHz), 0.05 * fcHz);
  const zeta = 0.70710678;
  const wn = 2 * Math.PI * fnHz;
  const dt = 1 / fsHz;
  const kp = 2 * zeta * wn * dt;
  const ki = wn * wn * dt * dt;

  // Smooth phase-detector double-frequency 4*fc term with 1-pole IIR LPF at fc/2
  const alphaPd = 1 - Math.exp((-2 * Math.PI * (0.4 * fcHz)) / fsHz);
  let pdFilt = 0;
  let phi2 = 0;
  let integrator = 0;

  const twoPi2FcOverFs = (4 * Math.PI * fcHz) / fsHz;
  const twoPiFcOverFs = (2 * Math.PI * fcHz) / fsHz;
  const phaseTrajDeg = new Float64Array(n);
  const errTrajDeg = new Float64Array(n);
  const mixed = new Float64Array(n);

  const invertOffsetRad = squaringInvert180 ? Math.PI : 0;

  for (let i = 0; i < n; i++) {
    if (hasTone2fc) {
      const vNorm = v2fc[i] / v2fcPeak;
      const rawErr = -2 * vNorm * Math.sin(twoPi2FcOverFs * i + phi2);
      pdFilt += alphaPd * (rawErr - pdFilt);
      integrator += ki * pdFilt;
      phi2 += kp * pdFilt + integrator;
    }

    // Divide by 2 (+ optional 180 deg divider ambiguity)
    const phiRec = 0.5 * phi2 + invertOffsetRad;
    const errUnwrappedRad = thetaInRad - phiRec;
    phaseTrajDeg[i] = (phiRec * 180) / Math.PI;
    errTrajDeg[i] = (errUnwrappedRad * 180) / Math.PI;

    mixed[i] = 2 * rxSamples[i] * Math.cos(twoPiFcOverFs * i + phiRec);
  }

  // Step 4: Post-mixer LPF + scale back to original message Volts
  const lpfCutoffHz = Math.min(Math.max(wHz * 1.25, wHz + 200), fcHz * 0.85, fsHz * 0.45);
  const rawLpf = idealLowpassFft(mixed, fsHz, lpfCutoffHz);

  const isAmFamily =
    txMeta.scheme === 'am' || txMeta.scheme === 'square_law' || txMeta.scheme === 'switching';
  const ssStart = Math.floor(n * 0.5);

  let scale = 1;
  if (isAmFamily) {
    const prod = txMeta.effectiveAcV * txMeta.kaEffectivePerV;
    scale = prod > 1e-9 ? 1 / prod : 1;
  } else if (txMeta.scheme === 'dsb_sc') {
    scale = txMeta.effectiveAcV > 1e-9 ? 1 / txMeta.effectiveAcV : 1;
  } else {
    scale = txMeta.effectiveAcV > 1e-9 ? 2 / txMeta.effectiveAcV : 1;
  }

  // Steady-state DC removal for carrier-bearing schemes (AM / VSB+C)
  let dcOffset = 0;
  let origMean = 0;
  if (isAmFamily || (txMeta.scheme === 'vsb' && txMeta.vsbWithCarrier)) {
    for (let i = ssStart; i < n; i++) {
      dcOffset += rawLpf[i];
      origMean += originalMessage[i];
    }
    dcOffset /= Math.max(1, n - ssStart);
    origMean /= Math.max(1, n - ssStart);
  }

  const recovered = new Float64Array(n);
  const errorWaveform = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    recovered[i] = (rawLpf[i] - dcOffset) * scale + origMean;
    errorWaveform[i] = recovered[i] - originalMessage[i];
  }

  // Evaluate steady-state lock & recovery quality on second half of record
  const stats = computeRecoveryStats(recovered, originalMessage, ssStart, n);
  const finalPhaseDeg = phaseTrajDeg[n - 1] ?? 0;
  const finalErrDeg = errTrajDeg[n - 1] ?? 0;
  const distTo0 = Math.abs(finalErrDeg);
  const distTo180 = Math.abs(180 - Math.abs(finalErrDeg));
  const loopInverted180 = distTo180 < distTo0;
  const minDistDeg = Math.min(distTo0, distTo180);
  const loopLocked = hasTone2fc && minDistDeg <= 5.0;

  // Measure lock time (last time error exceeded 5 deg from equilibrium)
  let lockTimeMs: number | null = null;
  if (loopLocked) {
    let lastOutIdx = 0;
    for (let i = 0; i < n; i++) {
      const e = Math.abs(errTrajDeg[i]);
      const d = Math.min(e, Math.abs(180 - e));
      if (d > 5.0) lastOutIdx = i;
    }
    lockTimeMs = (lastOutIdx / fsHz) * 1000;
  }

  return {
    type: 'squaring_loop',
    fsHz,
    fcHz,
    recovered,
    rawDetectorOutput: rawLpf,
    errorWaveform,
    squarerSamples: vSq,
    loopPhaseTrajectoryDeg: phaseTrajDeg,
    loopErrorTrajectoryDeg: errTrajDeg,
    metrics: {
      ...stats,
      amplitudeGainTheory: loopSchemeWarning ? null : 1.0,
      envelopeBounds: null,
      rcUsedUs: null,
      rcTooSmallWarning: false,
      diagonalClippingWarning: false,
      envelopeOverModWarning: false,
      suppressedCarrierEnvelopeWarning: false,
      quadratureNullWarning: false,
      loopSchemeWarning,
      squarer2fcMeasuredV: line2fcMeasuredV,
      squarer2fcTheoryV: line2fcTheoryV,
      loopFinalPhaseDeg: finalPhaseDeg,
      loopFinalErrorDeg: finalErrDeg,
      loopLocked,
      loopInverted180,
      loopLockTimeMs: lockTimeMs,
    },
  };
}

/**
 * 4) Costas Loop Carrier Recovery + Coherent Demodulator:
 *    - I-arm: LPF{ 2 * s(t) * cos(wc t + phi) } ~ m(t) cos(theta_e)
 *    - Q-arm: LPF{ -2 * s(t) * sin(wc t + phi) } ~ m(t) sin(theta_e)
 *    - Phase detector: e = y_I * y_Q ~ 0.5 * m^2(t) * sin(2 * theta_e)
 *    - 2nd-order PI loop filter updates VCO phase phi[n]
 *    - Naturally exhibits 180 deg phase ambiguity: locks to 0 deg if |theta_in| < 90 deg,
 *      and to 180 deg (-m(t)) if |theta_in| > 90 deg!
 */
export function demodulateCostasLoop(
  txSamples: Float64Array,
  originalMessage: Float64Array,
  fsHz: number,
  fcHz: number,
  wHz: number,
  incomingCarrierPhaseDeg: number,
  loopNaturalFreqHz: number,
  txMeta: TxDemodMetadata,
): DemodulatedSignalResult {
  const n = txSamples.length;
  const rxSamples = shiftPassbandCarrierPhase(txSamples, incomingCarrierPhaseDeg);
  const thetaInRad = (incomingCarrierPhaseDeg * Math.PI) / 180;

  const loopSchemeWarning = txMeta.scheme === 'ssb' || (txMeta.scheme === 'vsb' && !txMeta.vsbWithCarrier);

  // Normalize input RMS so loop bandwidth is independent of Ac and Pm
  const rxRms = Math.max(1e-6, computeSignalStats(rxSamples).rmsV);
  const invRms = 1 / rxRms;

  // Arm LPFs: 2nd-order cascaded 1-pole causal IIR LPFs passing message W while rejecting 2*fc
  const fArmHz = Math.min(Math.max(wHz * 2.2, 2500), 0.35 * fcHz, fsHz * 0.25);
  const alphaArm = 1 - Math.exp((-2 * Math.PI * fArmHz) / fsHz);

  // Critically damped 2nd-order PI loop filter (Kd = 2 for sin(2*theta_e) around 0 & pi)
  const fnHz =
    loopNaturalFreqHz > 0
      ? loopNaturalFreqHz
      : Math.min(Math.max(250, 0.28 * wHz), 0.045 * fcHz);
  const zeta = 0.70710678;
  const wn = 2 * Math.PI * fnHz;
  const dt = 1 / fsHz;
  const kd = 2.0;
  const kp = (2 * zeta * wn * dt) / kd;
  const ki = (wn * wn * dt * dt) / kd;

  let i1 = 0;
  let i2 = 0;
  let q1 = 0;
  let q2 = 0;
  let phi = 0;
  let integrator = 0;

  const twoPiFcOverFs = (2 * Math.PI * fcHz) / fsHz;
  const phaseTrajDeg = new Float64Array(n);
  const errTrajDeg = new Float64Array(n);
  const mixedI = new Float64Array(n);

  for (let idx = 0; idx < n; idx++) {
    const ang = twoPiFcOverFs * idx + phi;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const xNorm = rxSamples[idx] * invRms;

    // I and Q arm mixers + 2nd-order causal arm LPFs
    const rawI = 2 * xNorm * c;
    const rawQ = -2 * xNorm * s;
    i1 += alphaArm * (rawI - i1);
    i2 += alphaArm * (i1 - i2);
    q1 += alphaArm * (rawQ - q1);
    q2 += alphaArm * (q1 - q2);

    // Costas phase discriminator: e = yI * yQ ~ sin(2*(theta_in - phi))
    const errDisc = Math.max(-2.5, Math.min(2.5, i2 * q2));
    integrator += ki * errDisc;
    phi += kp * errDisc + integrator;

    const errUnwrappedRad = thetaInRad - phi;
    phaseTrajDeg[idx] = (phi * 180) / Math.PI;
    errTrajDeg[idx] = (errUnwrappedRad * 180) / Math.PI;

    // Unnormalized coherent product output using instantaneous VCO phase
    mixedI[idx] = 2 * rxSamples[idx] * c;
  }

  // Clean baseband LPF on I-arm mixer output
  const lpfCutoffHz = Math.min(Math.max(wHz * 1.25, wHz + 200), fcHz * 0.85, fsHz * 0.45);
  const rawLpf = idealLowpassFft(mixedI, fsHz, lpfCutoffHz);

  const isAmFamily =
    txMeta.scheme === 'am' || txMeta.scheme === 'square_law' || txMeta.scheme === 'switching';
  const ssStart = Math.floor(n * 0.5);

  let scale = 1;
  if (isAmFamily) {
    const prod = txMeta.effectiveAcV * txMeta.kaEffectivePerV;
    scale = prod > 1e-9 ? 1 / prod : 1;
  } else if (txMeta.scheme === 'dsb_sc') {
    scale = txMeta.effectiveAcV > 1e-9 ? 1 / txMeta.effectiveAcV : 1;
  } else {
    scale = txMeta.effectiveAcV > 1e-9 ? 2 / txMeta.effectiveAcV : 1;
  }

  let dcOffset = 0;
  let origMean = 0;
  if (isAmFamily || (txMeta.scheme === 'vsb' && txMeta.vsbWithCarrier)) {
    for (let i = ssStart; i < n; i++) {
      dcOffset += rawLpf[i];
      origMean += originalMessage[i];
    }
    dcOffset /= Math.max(1, n - ssStart);
    origMean /= Math.max(1, n - ssStart);
  }

  const recovered = new Float64Array(n);
  const errorWaveform = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    recovered[i] = (rawLpf[i] - dcOffset) * scale + origMean;
    errorWaveform[i] = recovered[i] - originalMessage[i];
  }

  const stats = computeRecoveryStats(recovered, originalMessage, ssStart, n);
  const finalPhaseDeg = phaseTrajDeg[n - 1] ?? 0;
  const finalErrDeg = errTrajDeg[n - 1] ?? 0;
  const distTo0 = Math.abs(finalErrDeg);
  const distTo180 = Math.abs(180 - Math.abs(finalErrDeg));
  const loopInverted180 = distTo180 < distTo0;
  const minDistDeg = Math.min(distTo0, distTo180);
  const loopLocked = !loopSchemeWarning && minDistDeg <= 5.0;

  let lockTimeMs: number | null = null;
  if (loopLocked) {
    let lastOutIdx = 0;
    for (let i = 0; i < n; i++) {
      const e = Math.abs(errTrajDeg[i]);
      const d = Math.min(e, Math.abs(180 - e));
      if (d > 5.0) lastOutIdx = i;
    }
    lockTimeMs = (lastOutIdx / fsHz) * 1000;
  }

  return {
    type: 'costas_loop',
    fsHz,
    fcHz,
    recovered,
    rawDetectorOutput: rawLpf,
    errorWaveform,
    loopPhaseTrajectoryDeg: phaseTrajDeg,
    loopErrorTrajectoryDeg: errTrajDeg,
    metrics: {
      ...stats,
      amplitudeGainTheory: loopSchemeWarning ? null : 1.0,
      envelopeBounds: null,
      rcUsedUs: null,
      rcTooSmallWarning: false,
      diagonalClippingWarning: false,
      envelopeOverModWarning: false,
      suppressedCarrierEnvelopeWarning: false,
      quadratureNullWarning: false,
      loopSchemeWarning,
      squarer2fcMeasuredV: null,
      squarer2fcTheoryV: null,
      loopFinalPhaseDeg: finalPhaseDeg,
      loopFinalErrorDeg: finalErrDeg,
      loopLocked,
      loopInverted180,
      loopLockTimeMs: lockTimeMs,
    },
  };
}

/**
 * Unified Chunk 4 demodulator dispatcher.
 */
export function demodulateSignal(
  rxSamples: Float64Array,
  originalMessage: Float64Array,
  fsHz: number,
  fcHz: number,
  wHz: number,
  params: DemodulatorParams,
  txMeta: TxDemodMetadata,
): DemodulatedSignalResult {
  switch (params.type) {
    case 'envelope':
      return demodulateEnvelope(
        rxSamples,
        originalMessage,
        fsHz,
        fcHz,
        wHz,
        params.rcUs,
        txMeta,
        params.envelopeAutoRc,
      );
    case 'coherent':
      return demodulateCoherent(
        rxSamples,
        originalMessage,
        fsHz,
        fcHz,
        wHz,
        params.loPhaseErrDeg,
        params.loFreqOffsetHz,
        txMeta,
      );
    case 'squaring_loop':
      return demodulateSquaringLoop(
        rxSamples,
        originalMessage,
        fsHz,
        fcHz,
        wHz,
        params.incomingCarrierPhaseDeg,
        params.squaringInvert180,
        params.loopNaturalFreqHz,
        txMeta,
      );
    case 'costas_loop':
      return demodulateCostasLoop(
        rxSamples,
        originalMessage,
        fsHz,
        fcHz,
        wHz,
        params.incomingCarrierPhaseDeg,
        params.loopNaturalFreqHz,
        txMeta,
      );
  }
}
