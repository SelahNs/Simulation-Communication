/**
 * Step 2 Chunk 4 (S2-07): Angle Demodulators DSP Engine
 * Pure TypeScript, zero DOM/React dependencies.
 *
 * Implements:
 *  1. Limiter + BPF (hard clipping above threshold, odd harmonics 3fc/5fc, BPF removal,
 *     AM amplitude-noise rejection, and low-level threshold failure)
 *  2. Slope Detector / Discriminator (ideal differentiator + envelope AND practical
 *     linear-slope / RLC-skirt BPF with course condition (2*kf*|m|max)/BT < 1, drift & nonlinearity)
 *  3. PM Demodulator Chain (Differentiator -> Envelope -> DC Block -> Integrator)
 *  4. PLL FM Demodulator (passband multiplier s(t)*r(t), 2fc filter, Type-2 PI loop filter,
 *     VCO phi2 = 2*pi*kv*int(v), lock/capture detector, e(t) vs sin(phi1-phi2), v(t)=(kf/kv)*m(t))
 */

import { computeSpectrum, fftInPlace } from './fft';
import { idealBandpassFft, idealLowpassFft } from './filters';
import { generateGaussianNoise } from './signals';
import { analyticSignal } from './transforms';

const TWO_PI = 2 * Math.PI;

function pearsonCorrelation(a: Float64Array, b: Float64Array): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-12 ? num / den : 0;
}

// ============================================================================
// SHARED HELPERS
// ============================================================================

function computeInteriorMetrics(
  recovered: Float64Array,
  reference: Float64Array,
  trimFraction = 0.15,
): { rmsErrorPct: number; correlation: number; recRms: number; refRms: number } {
  const n = Math.min(recovered.length, reference.length);
  const start = Math.floor(n * trimFraction);
  const end = Math.max(start + 8, Math.floor(n * (1 - trimFraction)));
  const recSlice = recovered.subarray(start, end);
  const refSlice = reference.subarray(start, end);

  let errSq = 0;
  let refSq = 0;
  let recSq = 0;
  for (let i = 0; i < recSlice.length; i++) {
    const d = recSlice[i] - refSlice[i];
    errSq += d * d;
    refSq += refSlice[i] * refSlice[i];
    recSq += recSlice[i] * recSlice[i];
  }
  const refRms = Math.sqrt(refSq / recSlice.length);
  const recRms = Math.sqrt(recSq / recSlice.length);
  const rmsErrorPct = refRms > 1e-12 ? (Math.sqrt(errSq / recSlice.length) / refRms) * 100 : 0;
  const correlation = pearsonCorrelation(recSlice, refSlice);

  return { rmsErrorPct, correlation, recRms, refRms };
}

function measureEnvelopeRipplePct(sig: Float64Array): {
  meanEnv: number;
  ripplePct: number;
  envelope: Float64Array;
} {
  const { envelope } = analyticSignal(sig);
  const n = envelope.length;
  const start = Math.floor(n * 0.15);
  const end = Math.max(start + 8, Math.floor(n * 0.85));
  let sum = 0;
  let minV = Infinity;
  let maxV = 0;
  for (let i = start; i < end; i++) {
    const v = envelope[i];
    sum += v;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const meanEnv = sum / (end - start);
  const ripplePct = meanEnv > 1e-12 ? ((maxV - minV) / (2 * meanEnv)) * 100 : 0;
  return { meanEnv, ripplePct, envelope };
}

function measurePeakAroundFreqDb(
  fHz: Float64Array,
  magDb: Float64Array,
  targetHz: number,
  halfWindowHz: number,
): number {
  let best = -140;
  for (let i = 0; i < fHz.length; i++) {
    if (Math.abs(fHz[i] - targetHz) <= halfWindowHz && magDb[i] > best) {
      best = magDb[i];
    }
  }
  return best;
}

// ============================================================================
// 1. LIMITER + BPF (AMPLITUDE NOISE REMOVAL & ODD HARMONICS)
// ============================================================================

export interface LimiterBpfParams {
  /** Limiter saturation threshold voltage V_thresh (V). Input peak below this stays linear! */
  thresholdV: number;
  /** Output clipping rail voltage V_lim (V). */
  clipLevelV: number;
  /** Optional synthetic AM interference depth (0..0.7) for demo testing. */
  injectAmRippleDepth?: number;
  /** Frequency of synthetic AM interference (Hz). */
  injectAmRippleFreqHz?: number;
  /** Optional band-limited random AM noise std relative to carrier (0..0.3). */
  injectAmNoiseDepth?: number;
  /** Input gain scale (e.g., set < thresholdV/Ac to test threshold failure). */
  inputGain?: number;
  /** BPF passband width around fc (Hz). */
  bpfBandwidthHz: number;
}

export interface LimiterBpfResult {
  inputWithAm: Float64Array;
  clipped: Float64Array;
  outputBpf: Float64Array;
  inputEnvelope: Float64Array;
  outputEnvelope: Float64Array;
  inputPeakV: number;
  thresholdV: number;
  isAboveThreshold: boolean;
  inputRipplePct: number;
  outputRipplePct: number;
  amSuppressionDb: number;
  /** Spectral lines at fc, 3*fc, 5*fc (dBc relative to fc). */
  specFreqKhz: Float64Array;
  specClippedDbv: Float64Array;
  specAfterBpfDbv: Float64Array;
  hasThirdHarmonicInNyquist: boolean;
  h3PreBpfDbc: number;
  h5PreBpfDbc: number;
  h3PostBpfDbc: number;
  warningText: string | null;
}

export function applyLimiterAndBpf(
  signal: Float64Array,
  fsHz: number,
  fcHz: number,
  params: LimiterBpfParams,
): LimiterBpfResult {
  const n = signal.length;
  const thresholdV = Math.max(0.01, params.thresholdV);
  const clipLevelV = Math.max(0.1, params.clipLevelV);
  const inputGain = params.inputGain ?? 1.0;
  const amDepth = Math.max(0, Math.min(0.8, params.injectAmRippleDepth ?? 0));
  const amFreqHz = params.injectAmRippleFreqHz ?? 600;
  const amNoiseDepth = Math.max(0, Math.min(0.4, params.injectAmNoiseDepth ?? 0));

  let amNoise: Float64Array | null = null;
  if (amNoiseDepth > 0) {
    const raw = generateGaussianNoise(n, 0, 1.0, 7741);
    amNoise = idealLowpassFft(raw, fsHz, Math.min(2500, fcHz * 0.25));
    let sq = 0;
    for (let i = 0; i < n; i++) sq += amNoise[i] * amNoise[i];
    const rms = Math.sqrt(sq / n);
    if (rms > 1e-12) {
      const scale = amNoiseDepth / rms;
      for (let i = 0; i < n; i++) amNoise[i] *= scale;
    }
  }

  const inputWithAm = new Float64Array(n);
  let inputPeakV = 0;

  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    const modFactor =
      1 +
      (amDepth > 0 ? amDepth * Math.cos(TWO_PI * amFreqHz * t) : 0) +
      (amNoise ? amNoise[i] : 0);
    const x = signal[i] * inputGain * Math.max(0.05, modFactor);
    inputWithAm[i] = x;
    if (Math.abs(x) > inputPeakV) inputPeakV = Math.abs(x);
  }

  const isAboveThreshold = inputPeakV >= 1.5 * thresholdV;
  const clipped = new Float64Array(n);

  const halfBw = Math.min(fcHz * 0.65, Math.max(params.bpfBandwidthHz * 0.65, 2500));
  const fLow = Math.max(50, fcHz - halfBw);
  const fHigh = Math.min(fsHz * 0.48, fcHz + halfBw);

  let outputBpf: Float64Array;
  let specFreqKhz: Float64Array;
  let specClippedDbv: Float64Array;
  let specAfterBpfDbv: Float64Array;
  let h3PreBpfDbc = -120;
  let h5PreBpfDbc = -120;
  let h3PostBpfDbc = -120;
  const hasThirdHarmonicInNyquist = 3 * fcHz < fsHz * 0.48;

  if (!isAboveThreshold) {
    // Below threshold: limiter operates in its linear region and fails to remove AM ripple
    const linGain = clipLevelV / thresholdV;
    for (let i = 0; i < n; i++) {
      clipped[i] = Math.max(-clipLevelV, Math.min(clipLevelV, linGain * inputWithAm[i]));
    }
    outputBpf = idealBandpassFft(clipped, fsHz, fLow, fHigh);
  } else {
    // Above threshold: 4x FFT-oversampled hard limiting prevents high odd harmonics (7fc, 9fc, ...)
    // from aliasing back into the fundamental passband around fc.
    const osFactor = 4;
    let nFft = 1;
    while (nFft < n) nFft <<= 1;
    const nUp = nFft * osFactor;
    const fsUp = fsHz * osFactor;

    const re = new Float64Array(nFft);
    const im = new Float64Array(nFft);
    re.set(inputWithAm);
    fftInPlace(re, im, false);

    // Zero-pad spectrum to 4x length for bandlimited upsampling
    const reUp = new Float64Array(nUp);
    const imUp = new Float64Array(nUp);
    const half = nFft >> 1;
    for (let k = 0; k < half; k++) {
      reUp[k] = re[k] * osFactor;
      imUp[k] = im[k] * osFactor;
    }
    reUp[half] = re[half] * osFactor * 0.5;
    imUp[half] = im[half] * osFactor * 0.5;
    reUp[nUp - half] = re[half] * osFactor * 0.5;
    imUp[nUp - half] = im[half] * osFactor * 0.5;
    for (let k = 1; k < half; k++) {
      reUp[nUp - k] = re[nFft - k] * osFactor;
      imUp[nUp - k] = im[nFft - k] * osFactor;
    }
    fftInPlace(reUp, imUp, true);

    // High-gain overdrive tanh hard limiter on 4x oversampled waveform
    const overdrive = Math.min(80, Math.max(25, (25 * inputPeakV) / thresholdV));
    const gainOver = overdrive / Math.max(inputPeakV, 1e-6);
    const clippedUp = new Float64Array(nUp);
    for (let i = 0; i < nUp; i++) {
      clippedUp[i] = clipLevelV * Math.tanh(gainOver * reUp[i]);
    }

    // FFT of oversampled clipped signal -> extract both clean base-rate clipped preview and BPF output
    const reClipUp = clippedUp.slice();
    const imClipUp = new Float64Array(nUp);
    fftInPlace(reClipUp, imClipUp, false);

    // 1. Base-rate clipped signal (bandlimited to fs/2 to avoid alias folding in preview)
    const reClipBase = new Float64Array(nFft);
    const imClipBase = new Float64Array(nFft);
    for (let k = 0; k < half; k++) {
      reClipBase[k] = reClipUp[k] / osFactor;
      imClipBase[k] = imClipUp[k] / osFactor;
    }
    for (let k = 1; k < half; k++) {
      reClipBase[nFft - k] = reClipUp[nUp - k] / osFactor;
      imClipBase[nFft - k] = imClipUp[nUp - k] / osFactor;
    }
    fftInPlace(reClipBase, imClipBase, true);
    for (let i = 0; i < n; i++) clipped[i] = reClipBase[i];

    // 2. Bandpass filter around fc directly in the 4x-oversampled frequency domain, then decimate
    const dfUp = fsUp / nUp;
    const reBpfBase = new Float64Array(nFft);
    const imBpfBase = new Float64Array(nFft);
    for (let k = 0; k < half; k++) {
      const f = k * dfUp;
      if (f >= fLow && f <= fHigh) {
        reBpfBase[k] = reClipUp[k] / osFactor;
        imBpfBase[k] = imClipUp[k] / osFactor;
        if (k > 0) {
          reBpfBase[nFft - k] = reClipUp[nUp - k] / osFactor;
          imBpfBase[nFft - k] = imClipUp[nUp - k] / osFactor;
        }
      }
    }
    fftInPlace(reBpfBase, imBpfBase, true);
    outputBpf = reBpfBase.subarray(0, n).slice();
  }

  const inEnvStats = measureEnvelopeRipplePct(inputWithAm);
  const outEnvStats = measureEnvelopeRipplePct(outputBpf);
  const amSuppressionDb =
    inEnvStats.ripplePct > 0.05
      ? 20 * Math.log10(inEnvStats.ripplePct / Math.max(outEnvStats.ripplePct, 1e-4))
      : 0;

  // Spectra for harmonic inspection
  const spClip = computeSpectrum(clipped, fsHz, { windowType: 'hann', oneSided: true });
  const spBpf = computeSpectrum(outputBpf, fsHz, { windowType: 'hann', oneSided: true });

  const maxPlotFreqHz = Math.min(fsHz * 0.49, Math.max(fcHz * 5.6, fcHz + params.bpfBandwidthHz * 2));
  let maxBin = spClip.fHz.length - 1;
  for (let i = 0; i < spClip.fHz.length; i++) {
    if (spClip.fHz[i] <= maxPlotFreqHz) maxBin = i;
  }
  const bins = maxBin + 1;
  specFreqKhz = new Float64Array(bins);
  specClippedDbv = new Float64Array(bins);
  specAfterBpfDbv = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    specFreqKhz[i] = spClip.fHz[i] / 1000;
    specClippedDbv[i] = Math.max(-100, spClip.magnitudeDb[i]);
    specAfterBpfDbv[i] = Math.max(-100, spBpf.magnitudeDb[i]);
  }

  const searchHalf = Math.max(params.bpfBandwidthHz * 0.6, 2000);
  const p1Pre = measurePeakAroundFreqDb(spClip.fHz, spClip.magnitudeDb, fcHz, searchHalf);
  const p1Post = measurePeakAroundFreqDb(spBpf.fHz, spBpf.magnitudeDb, fcHz, searchHalf);
  const p3Pre = hasThirdHarmonicInNyquist
    ? measurePeakAroundFreqDb(spClip.fHz, spClip.magnitudeDb, 3 * fcHz, searchHalf)
    : -120;
  const p5Pre =
    5 * fcHz < fsHz * 0.48
      ? measurePeakAroundFreqDb(spClip.fHz, spClip.magnitudeDb, 5 * fcHz, searchHalf)
      : -120;
  const p3Post = hasThirdHarmonicInNyquist
    ? measurePeakAroundFreqDb(spBpf.fHz, spBpf.magnitudeDb, 3 * fcHz, searchHalf)
    : -120;
  h3PreBpfDbc = p3Pre - p1Pre;
  h5PreBpfDbc = p5Pre - p1Pre;
  h3PostBpfDbc = p3Post - p1Post;

  const warningText = !isAboveThreshold
    ? `WARN-LIMITER-THRESHOLD: Input peak (${inputPeakV.toFixed(3)} V) is below limiter saturation threshold (${thresholdV.toFixed(2)} V). Limiter operates linearly and fails to strip AM ripple (${outEnvStats.ripplePct.toFixed(1)}% remaining).`
    : null;

  return {
    inputWithAm,
    clipped,
    outputBpf,
    inputEnvelope: inEnvStats.envelope,
    outputEnvelope: outEnvStats.envelope,
    inputPeakV,
    thresholdV,
    isAboveThreshold,
    inputRipplePct: inEnvStats.ripplePct,
    outputRipplePct: outEnvStats.ripplePct,
    amSuppressionDb,
    specFreqKhz,
    specClippedDbv,
    specAfterBpfDbv,
    hasThirdHarmonicInNyquist,
    h3PreBpfDbc: p3Pre - p1Pre,
    h5PreBpfDbc: p5Pre - p1Pre,
    h3PostBpfDbc: p3Post - p1Post,
    warningText,
  };
}

// ============================================================================
// 2. SLOPE DETECTOR / FM DISCRIMINATOR (DIFFERENTIATOR & LINEAR-SLOPE BPF)
// ============================================================================

export type SlopeDetectorModel = 'differentiator' | 'linear_slope_bpf' | 'rlc_detuned_skirt';

export interface SlopeDiscriminatorParams {
  model: SlopeDetectorModel;
  /** Linear-slope BPF bandwidth BT (Hz). Course condition: (2 * kf * |m|max) / BT < 1. */
  btHz: number;
  /** Carrier/tank detuning drift offset (Hz) demonstrating drift sensitivity. */
  detuneDriftHz?: number;
  /** Apply hard limiter + BPF before discriminator. */
  useLimiter?: boolean;
  /** Limiter threshold if useLimiter is enabled. */
  limiterThresholdV?: number;
}

export interface SlopeDiscriminatorResult {
  model: SlopeDetectorModel;
  recovered: Float64Array;
  recoveredFreqOffsetHz: Float64Array;
  rawEnvelope: Float64Array;
  /** Frequency-response skirt curve for plotting H(f) around fc. */
  skirtFreqKhz: Float64Array;
  skirtMag: Float64Array;
  /** Condition metrics: ratio = (2 * kf * |m|max) / BT < 1. */
  mMaxAbsV: number;
  dfPeakHz: number;
  btHz: number;
  slopeConditionRatio: number;
  conditionSatisfied: boolean;
  detuneDriftHz: number;
  dcDriftErrorV: number;
  rmsErrorPct: number;
  correlation: number;
  warningText: string | null;
}

/**
 * Apply an arbitrary real frequency-domain magnitude response H(f) to a signal via FFT.
 */
function applyCustomFreqResponseFft(
  x: Float64Array,
  fsHz: number,
  evalMag: (freqHz: number) => number,
): Float64Array {
  const nOrig = x.length;
  let nFft = 1;
  while (nFft < nOrig) nFft <<= 1;

  return applyFreqGainViaFft(x, fsHz, nFft, evalMag);
}

function applyFreqGainViaFft(
  x: Float64Array,
  fsHz: number,
  nFft: number,
  evalMag: (freqHz: number) => number,
): Float64Array {
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(x);
  fftInPlace(re, im, false);

  const half = nFft >> 1;
  const df = fsHz / nFft;
  for (let k = 0; k <= half; k++) {
    const f = k * df;
    const g = evalMag(f);
    re[k] *= g;
    im[k] *= g;
    if (k > 0 && k < half) {
      re[nFft - k] *= g;
      im[nFft - k] *= g;
    }
  }
  fftInPlace(re, im, true);
  return re.subarray(0, x.length).slice();
}

export function demodulateSlopeDiscriminator(
  signal: Float64Array,
  mRef: Float64Array,
  fsHz: number,
  fcHz: number,
  kfHzPerV: number,
  wHz: number,
  params: SlopeDiscriminatorParams,
): SlopeDiscriminatorResult {
  const n = signal.length;
  const btHz = Math.max(500, params.btHz);
  const detuneDriftHz = params.detuneDriftHz ?? 0;
  const useLimiter = params.useLimiter ?? true;

  let mMaxAbsV = 0;
  for (let i = 0; i < mRef.length; i++) {
    const a = Math.abs(mRef[i]);
    if (a > mMaxAbsV) mMaxAbsV = a;
  }
  const dfPeakHz = Math.abs(kfHzPerV) * mMaxAbsV;
  const slopeConditionRatio = (2 * dfPeakHz) / btHz;
  const conditionSatisfied = slopeConditionRatio < 1.0;

  // Optional hard limiter + BPF stage
  let sigIn = signal;
  if (useLimiter) {
    const lim = applyLimiterAndBpf(signal, fsHz, fcHz, {
      thresholdV: params.limiterThresholdV ?? 0.15,
      clipLevelV: 1.0,
      bpfBandwidthHz: Math.max(btHz * 1.4, 2 * dfPeakHz + 2 * wHz + 2000),
    });
    sigIn = lim.outputBpf;
  }

  // Carrier effective amplitude Ac_eff (measured from interior analytic envelope)
  const { meanEnv: acEff } = measureEnvelopeRipplePct(sigIn);
  const safeAc = Math.max(acEff, 1e-6);

  // Define skirt magnitude response H(f) around fc
  const fLowLinear = fcHz + detuneDriftHz - btHz / 2;
  const fHighLinear = fcHz + detuneDriftHz + btHz / 2;
  const fCenterDetuned = fcHz + detuneDriftHz;

  // RLC detuned resonant tank parameters: place fc on the rising skirt at 0.707 of peak
  const fTankPeak = fCenterDetuned + btHz * 0.55;
  const qTank = Math.max(1.5, fTankPeak / Math.max(btHz * 0.9, 500));
  const evalRlc = (f: number): number => {
    if (f <= 0) return 0;
    const x = qTank * (f / fTankPeak - fTankPeak / f);
    return 1 / Math.sqrt(1 + x * x);
  };
  // Local linear slope of RLC at fc (for calibration)
  const rlcSlope = (evalRlc(fcHz + 50) - evalRlc(fcHz - 50)) / 100;
  const rlcAtFc = evalRlc(fcHz);

  const evalSkirtMag = (f: number): number => {
    if (params.model === 'differentiator') {
      // Ideal differentiator |H(f)| = f / fc inside passband around fc
      const passHalf = Math.min(fcHz * 0.85, Math.max(btHz * 0.9, 2 * dfPeakHz + 4 * wHz));
      if (Math.abs(f - fcHz) > passHalf) return 0;
      return f / Math.max(fcHz, 1);
    }
    if (params.model === 'linear_slope_bpf') {
      // Practical linear-slope BPF: linear ramp 0 -> 1 over [fLowLinear, fHighLinear],
      // then falls back down past the resonant peak (causing foldback distortion if 2*Df/BT >= 1!)
      if (f <= fLowLinear) return 0;
      if (f <= fHighLinear) return (f - fLowLinear) / btHz;
      const fallWidth = btHz * 0.35;
      if (f < fHighLinear + fallWidth) return Math.max(0, 1 - (f - fHighLinear) / fallWidth);
      return 0;
    }
    // RLC detuned resonant skirt
    const passHalf = Math.min(fcHz * 0.85, Math.max(btHz * 1.8, 2 * dfPeakHz + 4 * wHz));
    if (Math.abs(f - fCenterDetuned) > passHalf) return 0;
    return evalRlc(f);
  };

  // Apply frequency-domain slope filter -> extract envelope -> DC block -> scale to Hz & Volts
  const slopedSig = applyCustomFreqResponseFft(sigIn, fsHz, evalSkirtMag);
  const { envelope: rawEnvelope } = analyticSignal(slopedSig);

  // Calibrated nominal slope (Volts envelope per Hz frequency deviation) and nominal DC pedestal at fc
  let nominalSlopeVPerHz: number;
  let nominalDcAtFc: number;
  if (params.model === 'differentiator') {
    nominalSlopeVPerHz = safeAc / Math.max(fcHz, 1);
    nominalDcAtFc = safeAc;
  } else if (params.model === 'linear_slope_bpf') {
    nominalSlopeVPerHz = safeAc / btHz;
    nominalDcAtFc = safeAc * 0.5; // Value at nominal fc when detune=0
  } else {
    nominalSlopeVPerHz = safeAc * Math.max(rlcSlope, 1e-9);
    nominalDcAtFc = safeAc * rlcAtFc;
  }

  // Raw frequency offset estimate (includes detuning DC drift before DC blocking!)
  const rawFreqOffset = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rawFreqOffset[i] = (rawEnvelope[i] - nominalDcAtFc) / Math.max(nominalSlopeVPerHz, 1e-12);
  }

  // Post-detector LPF to strip high-frequency artifacts while preserving harmonics up to 3*W for distortion visibility
  const lpfCutoff = Math.min(fcHz * 0.35, Math.max(wHz * 3.2, 2500));
  const filteredFreqOffset = idealLowpassFft(rawFreqOffset, fsHz, lpfCutoff);

  // Measure DC drift error (from detuning) over interior
  const start = Math.floor(n * 0.15);
  const end = Math.floor(n * 0.85);
  let meanFreqOff = 0;
  for (let i = start; i < end; i++) meanFreqOff += filteredFreqOffset[i];
  meanFreqOff /= Math.max(1, end - start);
  const dcDriftErrorV = meanFreqOff / Math.max(Math.abs(kfHzPerV), 1e-9);

  // DC-blocked recovered message m_hat(t)
  const recovered = new Float64Array(n);
  const recoveredFreqOffsetHz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const fOff = filteredFreqOffset[i] - meanFreqOff;
    recoveredFreqOffsetHz[i] = fOff;
    recovered[i] = fOff / (Math.abs(kfHzPerV) > 1e-9 ? kfHzPerV : 1);
  }

  const metrics = computeInteriorMetrics(recovered, mRef);

  // Build skirt plot curve across [fc - 1.2*BT, fc + 1.2*BT]
  const nPlot = 161;
  const skirtFreqKhz = new Float64Array(nPlot);
  const skirtMag = new Float64Array(nPlot);
  const spanHz = Math.max(btHz * 1.15, dfPeakHz * 1.4, 4000);
  const fPlotMin = Math.max(0, fcHz - spanHz);
  const fPlotMax = fcHz + spanHz;
  for (let i = 0; i < nPlot; i++) {
    const f = fPlotMin + ((fPlotMax - fPlotMin) * i) / (nPlot - 1);
    skirtFreqKhz[i] = f / 1000;
    skirtMag[i] = evalSkirtMag(f);
  }

  let warningText: string | null = null;
  if (params.model !== 'differentiator' && !conditionSatisfied) {
    warningText = `WARN-SLOPE-CONDITION: (2 kf |m|max) / BT = ${slopeConditionRatio.toFixed(2)} >= 1. Instantaneous frequency (fc +/- ${(dfPeakHz / 1000).toFixed(2)} kHz) exceeds linear BPF slope width BT = ${(btHz / 1000).toFixed(2)} kHz, causing envelope clipping/foldback distortion (RMS err ${metrics.rmsErrorPct.toFixed(1)}%).`;
  } else if (Math.abs(detuneDriftHz) > 0.1 * btHz) {
    warningText = `WARN-SLOPE-DRIFT: Tank/LO detuning (${detuneDriftHz >= 0 ? '+' : ''}${detuneDriftHz.toFixed(0)} Hz) shifts the operating point off the centre of the linear skirt, introducing ${dcDriftErrorV.toFixed(2)} V DC error and asymmetric clipping risk.`;
  } else if (params.model === 'rlc_detuned_skirt' && metrics.rmsErrorPct > 5.0) {
    warningText = `WARN-SLOPE-NONLIN: Practical single-tuned RLC resonant skirt is only locally linear (narrowband only); wider deviation produces ${metrics.rmsErrorPct.toFixed(1)}% distortion.`;
  }

  return {
    model: params.model,
    recovered,
    recoveredFreqOffsetHz,
    rawEnvelope,
    skirtFreqKhz,
    skirtMag,
    mMaxAbsV,
    dfPeakHz,
    btHz,
    slopeConditionRatio,
    conditionSatisfied,
    detuneDriftHz,
    dcDriftErrorV,
    rmsErrorPct: metrics.rmsErrorPct,
    correlation: metrics.correlation,
    warningText,
  };
}

// ============================================================================
// 3. PM DEMODULATOR CHAIN: DIFFERENTIATE -> ENVELOPE -> DC BLOCK -> INTEGRATE
// ============================================================================

export interface PmDemodChainResult {
  /** Intermediate FM discriminator output: fi(t) - fc = (kp / 2pi) * dm/dt (Hz). */
  afterDiscriminatorHz: Float64Array;
  /** Final recovered message m_hat(t) after integrator & DC block (V). */
  recovered: Float64Array;
  rmsErrorPct: number;
  correlation: number;
}

export function demodulatePmChain(
  signal: Float64Array,
  mRef: Float64Array,
  fsHz: number,
  fcHz: number,
  kpRadPerV: number,
  wHz: number,
  useLimiter = true,
): PmDemodChainResult {
  const n = signal.length;
  const dt = 1 / fsHz;

  // Estimate PM peak frequency deviation Df ~ kp * |m|max * W for BPF sizing
  let mMax = 0;
  for (let i = 0; i < mRef.length; i++) {
    if (Math.abs(mRef[i]) > mMax) mMax = Math.abs(mRef[i]);
  }
  const estDfHz = Math.max(2000, Math.abs(kpRadPerV) * mMax * Math.max(wHz, 500));

  // Stage 1+2+3: Differentiator -> Envelope -> DC block (with kf=1 so output is exact fi(t)-fc in Hz)
  const fmDisc = demodulateSlopeDiscriminator(signal, mRef, fsHz, fcHz, 1.0, wHz, {
    model: 'differentiator',
    btHz: Math.max(4 * estDfHz + 4 * wHz, 12000),
    useLimiter,
  });

  const afterDiscriminatorHz = fmDisc.recoveredFreqOffsetHz;

  // Stage 4: Trapezoidal integrator phi_hat(t) = 2*pi * integral(fi(t) - fc) dt -> m_hat = phi_hat / kp
  const integrated = new Float64Array(n);
  let acc = 0;
  for (let i = 1; i < n; i++) {
    acc += 0.5 * (afterDiscriminatorHz[i - 1] + afterDiscriminatorHz[i]) * dt;
    integrated[i] = (TWO_PI * acc) / (Math.abs(kpRadPerV) > 1e-9 ? kpRadPerV : 1);
  }

  // Remove linear integration drift (constant DC residual in discriminator integrates to ramp)
  // over interior window, then center to reference mean (0 for AC message)
  const start = Math.floor(n * 0.15);
  const end = Math.floor(n * 0.85);
  const len = Math.max(1, end - start);
  let sumT = 0;
  let sumY = 0;
  let sumTT = 0;
  let sumTY = 0;
  for (let i = start; i < end; i++) {
    const ti = i - start;
    const yi = integrated[i];
    sumT += ti;
    sumY += yi;
    sumTT += ti * ti;
    sumTY += ti * yi;
  }
  const denom = len * sumTT - sumT * sumT;
  const slope = Math.abs(denom) > 1e-12 ? (len * sumTY - sumT * sumY) / denom : 0;
  const intercept = (sumY - slope * sumT) / len;

  const detrended = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    detrended[i] = integrated[i] - (intercept + slope * (i - start));
  }

  const recovered = idealLowpassFft(
    detrended,
    fsHz,
    Math.min(fcHz * 0.35, Math.max(wHz * 2.0, 2000)),
  );
  const metrics = computeInteriorMetrics(recovered, mRef);

  return {
    afterDiscriminatorHz,
    recovered,
    rmsErrorPct: metrics.rmsErrorPct,
    correlation: metrics.correlation,
  };
}

// ============================================================================
// 4. PLL FM DEMODULATOR (MULTIPLIER, LOOP FILTER, VCO, v = (kf/kv) m)
// ============================================================================

export interface PllDemodParams {
  /** VCO sensitivity kv (Hz/V). Locked output satisfies v(t) = (kf / kv) * m(t). */
  kvHzPerV: number;
  /** Loop natural frequency f_loop (Hz). Must exceed message bandwidth W & track Df. */
  loopBandwidthHz: number;
  /** Damping ratio zeta (default 0.7071). */
  dampingZeta?: number;
  /** Optional initial VCO centre frequency offset (Hz) to demonstrate capture/lock range. */
  vcoInitOffsetHz?: number;
  /** Apply limiter+BPF before PLL multiplier. */
  useLimiter?: boolean;
}

export interface PllDemodResult {
  /** VCO control voltage v(t) (V); locked theory: v(t) = (kf / kv) * m(t). */
  vControlV: Float64Array;
  /** Theory control voltage (kf / kv) * m(t) (V). */
  vTheoryV: Float64Array;
  /** Recovered message scaled by (kv / kf) for direct comparison with m(t) (V). */
  recoveredMessageV: Float64Array;
  /** Filtered phase detector error e(t) after 2*fc LPF. */
  phaseErrorE: Float64Array;
  /** Exact sin(phi1(t) - phi2(t)) for textbook overlay with e(t). */
  sinDeltaPhi: Float64Array;
  /** Instantaneous wrapped phase error (phi1 - phi2) in degrees. */
  phaseErrorDeg: Float64Array;
  /** Summary readouts. */
  expectedGainRatio: number; // kf / kv
  measuredGainRatio: number; // rms(v) / rms(m)
  rmsErrorVsTheoryPct: number;
  correlation: number;
  isLocked: boolean;
  maxSteadyPhaseErrorDeg: number;
  rmsSteadyPhaseErrorDeg: number;
  cycleSlipCount: number;
  captureRangeEstHz: number;
  warningText: string | null;
}

export function demodulatePllFm(
  signal: Float64Array,
  mRef: Float64Array,
  fsHz: number,
  fcHz: number,
  kfHzPerV: number,
  wHz: number,
  params: PllDemodParams,
): PllDemodResult {
  const n = signal.length;
  const dt = 1 / fsHz;
  const kvHzPerV = Math.max(100, params.kvHzPerV);
  const loopBwHz = Math.max(50, params.loopBandwidthHz);
  const zeta = params.dampingZeta ?? 0.7071;
  const vcoInitOffsetHz = params.vcoInitOffsetHz ?? 0;
  const useLimiter = params.useLimiter ?? true;

  // Estimate input amplitude & optionally apply limiter
  let sigIn = signal;
  if (useLimiter) {
    let mMax = 0;
    for (let i = 0; i < mRef.length; i++) if (Math.abs(mRef[i]) > mMax) mMax = Math.abs(mRef[i]);
    const estBt = Math.max(12000, 2 * (Math.abs(kfHzPerV) * mMax + wHz) + 4000);
    sigIn = applyLimiterAndBpf(signal, fsHz, fcHz, {
      thresholdV: 0.15,
      clipLevelV: 1.0,
      bpfBandwidthHz: estBt,
    }).outputBpf;
  }

  // Normalize amplitude to Ac_norm = 2 so multiplier 2*cos(wc*t+phi1)*sin(wc*t+phi2)
  // produces -sin(phi1 - phi2) + sin(2*wc*t + phi1 + phi2) -> negate to get +sin(phi1 - phi2)!
  // Note: cos(A)*sin(B) = 0.5*[sin(A+B) - sin(A-B)]. So -2*cos(A)*sin(B) = sin(A-B) - sin(A+B).
  const { meanEnv: acEff, phaseRad: analyticPhi1 } = (() => {
    const an = analyticSignal(sigIn);
    const start = Math.floor(n * 0.15);
    const end = Math.max(start + 8, Math.floor(n * 0.85));
    let sum = 0;
    for (let i = start; i < end; i++) sum += an.envelope[i];
    return { meanEnv: Math.max(sum / (end - start), 1e-6), phaseRad: an.phaseRad };
  })();

  const normScale = 2.0 / acEff;

  // Design 2nd-order Butterworth biquad LPF to strip 2*fc from multiplier output while staying well above loopBwHz
  const fLpf2fc = Math.min(fcHz * 0.45, Math.max(loopBwHz * 3.0, wHz * 3.5, 4000));
  const omegaC = (TWO_PI * fLpf2fc) / fsHz;
  const sn = Math.sin(omegaC);
  const cs = Math.cos(omegaC);
  const alpha = sn / (2 * 0.70710678);
  const b0 = (1 - cs) / 2 / (1 + alpha);
  const b1 = (1 - cs) / (1 + alpha);
  const b2 = (1 - cs) / 2 / (1 + alpha);
  const a1 = (-2 * cs) / (1 + alpha);
  const a2 = (1 - alpha) / (1 + alpha);

  // Type-2 PI loop filter parameters:
  // Closed-loop dynamics: d(phi2)/dt = 2*pi*kv*v(t), v = Kp*e + Ki*int(e)
  // => wn^2 = 2*pi*kv*Ki, 2*zeta*wn = 2*pi*kv*Kp
  const wn = TWO_PI * loopBwHz;
  const kVcoRadPerV = TWO_PI * kvHzPerV;
  const kpLoop = (2 * zeta * wn) / kVcoRadPerV;
  const kiLoop = (wn * wn) / kVcoRadPerV;

  const vControlRaw = new Float64Array(n);
  const phaseErrorE = new Float64Array(n);
  const sinDeltaPhi = new Float64Array(n);
  const phaseErrorDeg = new Float64Array(n);

  // Biquad delay states
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  // PLL states
  let phi2 = 0;
  let intErr = 0;
  let vCtrl = 0;

  // Reference phi1 initial offset so sin(phi1 - phi2) starts aligned to analytic phase modulo 2pi
  const phi1Base0 = analyticPhi1[0];

  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    const carrierArg = TWO_PI * fcHz * t;

    // VCO quadrature carrier: r(t) = -sin(2 pi fc t + phi2) so s*r has +sin(phi1 - phi2)
    const multOut = -(sigIn[i] * normScale) * Math.sin(carrierArg + phi2);

    // 2*fc rejection LPF -> e(t) ~ sin(phi1 - phi2)
    const eFilt = b0 * multOut + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = multOut;
    y2 = y1;
    y1 = eFilt;

    // PI loop filter -> VCO control voltage v(t)
    intErr += eFilt * dt;
    vCtrl = kpLoop * eFilt + kiLoop * intErr;

    vControlRaw[i] = vCtrl;
    phaseErrorE[i] = eFilt;

    // Exact phase difference (phi1 - phi2) wrapped to (-pi, pi]
    const phi1Est = analyticPhi1[i] - phi1Base0 - carrierArg;
    let dPhi = phi1Est - phi2;
    dPhi = ((dPhi + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
    sinDeltaPhi[i] = Math.sin(dPhi);
    phaseErrorDeg[i] = (dPhi * 180) / Math.PI;

    // Advance VCO phase: d(phi2)/dt = 2*pi*(kv*v(t) + vcoInitOffsetHz)
    phi2 += TWO_PI * (kvHzPerV * vCtrl + vcoInitOffsetHz) * dt;
  }

  // Light post-LPF on v(t) to remove tiny 2*fc ripple while preserving message bandwidth W
  const postLpfHz = Math.min(fcHz * 0.3, Math.max(wHz * 2.2, 2000));
  const vControlV = idealLowpassFft(vControlRaw, fsHz, postLpfHz);

  // Remove steady-state DC offset caused by vcoInitOffsetHz (which shifts DC by -vcoInitOffsetHz / kv)
  const expectedGainRatio = kfHzPerV / kvHzPerV;
  const vTheoryV = new Float64Array(n);
  const recoveredMessageV = new Float64Array(n);

  const steadyStart = Math.floor(n * 0.4);
  const steadyEnd = Math.floor(n * 0.9);
  let meanV = 0;
  for (let i = steadyStart; i < steadyEnd; i++) meanV += vControlV[i];
  meanV /= Math.max(1, steadyEnd - steadyStart);

  const vAcV = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    vTheoryV[i] = expectedGainRatio * mRef[i];
    // Keep DC offset visible in vControlV if vcoInitOffsetHz != 0, use AC-centered for tracking metrics
    const vNoOffset = vControlV[i] - (Math.abs(vcoInitOffsetHz) > 1 ? meanV : 0);
    vAcV[i] = vNoOffset;
    recoveredMessageV[i] = vNoOffset * (kvHzPerV / (Math.abs(kfHzPerV) > 1e-9 ? kfHzPerV : 1));
  }

  // Measure lock, phase error, and cycle slips in steady-state window [40%..90%]
  let maxSteadyPhaseErrorDeg = 0;
  let phaseSqSum = 0;
  let cycleSlipCount = 0;
  let prevDeg = phaseErrorDeg[steadyStart];
  for (let i = steadyStart; i < steadyEnd; i++) {
    const deg = phaseErrorDeg[i];
    const absDeg = Math.abs(deg);
    if (absDeg > maxSteadyPhaseErrorDeg) maxSteadyPhaseErrorDeg = absDeg;
    phaseSqSum += deg * deg;
    if (Math.abs(deg - prevDeg) > 180) cycleSlipCount++;
    prevDeg = deg;
  }
  const rmsSteadyPhaseErrorDeg = Math.sqrt(phaseSqSum / Math.max(1, steadyEnd - steadyStart));

  const trackMetrics = computeInteriorMetrics(vAcV, vTheoryV, 0.35);
  const measuredGainRatio =
    trackMetrics.refRms > 1e-12
      ? (trackMetrics.recRms / trackMetrics.refRms) * expectedGainRatio
      : expectedGainRatio;

  // Approximate Type-2 PLL capture range ~ 2 * zeta * loopBwHz (and trackable Df ~ pi * loopBwHz)
  const captureRangeEstHz = 2.0 * zeta * loopBwHz;
  const isLocked =
    cycleSlipCount === 0 &&
    maxSteadyPhaseErrorDeg < 75 &&
    trackMetrics.correlation > 0.92 &&
    trackMetrics.rmsErrorPct < 20;

  let warningText: string | null = null;
  if (!isLocked) {
    warningText = `WARN-PLL-UNLOCK: PLL lost lock or failed to capture (cycle slips=${cycleSlipCount}, max phase err=${maxSteadyPhaseErrorDeg.toFixed(0)} deg, r=${trackMetrics.correlation.toFixed(2)}). Increase loop bandwidth f_loop above W & Df or reduce initial VCO offset.`;
  } else if (maxSteadyPhaseErrorDeg > 30) {
    warningText = `WARN-PLL-PHASE-MARGIN: Phase error peaks at ${maxSteadyPhaseErrorDeg.toFixed(1)} deg (sin(phi1-phi2) nonlinearity growing). Widen loop bandwidth for tighter tracking.`;
  }

  return {
    vControlV,
    vTheoryV,
    recoveredMessageV,
    phaseErrorE,
    sinDeltaPhi,
    phaseErrorDeg,
    expectedGainRatio,
    measuredGainRatio,
    rmsErrorVsTheoryPct: trackMetrics.rmsErrorPct,
    correlation: trackMetrics.correlation,
    isLocked,
    maxSteadyPhaseErrorDeg,
    rmsSteadyPhaseErrorDeg,
    cycleSlipCount,
    captureRangeEstHz,
    warningText,
  };
}
