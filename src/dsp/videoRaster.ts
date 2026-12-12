/**
 * Pure DSP Video Frame Raster-Scan Modulation, Channel & Reconstruction Engine
 * for ECEG-3174 Step 3 Chunk 5 (S3-06 & Z6).
 *
 * Pipeline per frame (96 x 72 grayscale = 6912 pixels):
 *   1. Downscaled grayscale luminance Y[y, x] in [0, 255] -> 1-D raster scanline m[n] in [-1, +1]
 *   2. Modulate m[n] into complex baseband using the active Modulation Lab scheme:
 *      AM (conventional), DSB-SC, SSB (USB/LSB), VSB, FM, or PM
 *   3. Apply active Channel:
 *      - Attenuation (dB)
 *      - Optional LTI filter (RC LPF horizontal blur, Echo TV ghosting, Ideal BPF)
 *      - Calibrated AWGN (SNR_pre or N0 mode) with per-frame deterministic seed so snow moves!
 *   4. Demodulate using the selected detector (Envelope / Coherent for linear; Discriminator /
 *      PLL / PM chain for angle)
 *   5. Reconstruct 96 x 72 grayscale pixels [0, 255] and measure frame PSNR (dB), MSE, and
 *      Pearson correlation r against the original grayscale frame.
 */

import { kfToHzPerV, type AngleModulatorParams } from './angleModulators';
import { generateAwgnSamples, type ChannelParams } from './channel';
import type { DemodulatorParams } from './demodulators';
import { fftInPlace } from './fft';
import { dbmToWatts, dbToAmplitudeRatio, dbToPowerRatio, nextPowerOf2 } from './math';
import type { ModulatorParams } from './modulators';

export const VIDEO_RASTER_WIDTH = 96;
export const VIDEO_RASTER_HEIGHT = 72;
export const VIDEO_RASTER_PIXELS = VIDEO_RASTER_WIDTH * VIDEO_RASTER_HEIGHT; // 6912
export const VIDEO_MAX_FPS = 10;
export const VIDEO_MAX_FRAMES = 120;

export type VideoScheme = 'am' | 'dsb_sc' | 'ssb' | 'vsb' | 'fm' | 'pm';

export interface VideoRasterConfig {
  scheme: VideoScheme;
  txParams: ModulatorParams;
  angleParams: AngleModulatorParams;
  channelParams: ChannelParams;
  rxParams: DemodulatorParams;
  angleUseLimiter?: boolean;
  /** Optional explicit FM deviation ratio D override (otherwise derived from angleParams). */
  fmDeviationRatioOverride?: number;
  /** Optional explicit PM phase deviation beta_p override (otherwise derived from angleParams). */
  pmBetaOverride?: number;
  /** Frame index used to vary AWGN seed per frame so snow animates naturally. */
  frameIndex: number;
}

export interface VideoFrameMetrics {
  psnrDb: number;
  mse: number;
  correlation: number;
  snrPreMeasuredDb: number | null;
  snrPreTheoryDb: number | null;
}

export interface VideoFrameResult {
  width: number;
  height: number;
  originalGray: Uint8ClampedArray;
  recoveredGray: Uint8ClampedArray;
  metrics: VideoFrameMetrics;
}

/**
 * Generate a deterministic 96x72 grayscale moving test pattern frame (SMPTE-inspired bars,
 * horizontal luminance ramp, moving circle, and fine vertical resolution lines) for instant
 * S3-06 demos and unit tests (Z6).
 */
export function generateTestPatternFrame(
  frameIndex: number,
  totalFrames: number,
  width = VIDEO_RASTER_WIDTH,
  height = VIDEO_RASTER_HEIGHT,
): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(width * height);
  const phase = totalFrames > 0 ? frameIndex / totalFrames : 0;
  const cx = width * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(2 * Math.PI * phase)));
  const cy = height * (0.55 + 0.18 * Math.cos(2 * Math.PI * phase));
  const radius = Math.min(width, height) * 0.18;

  // 7 vertical luminance bars in top 48% of frame
  const barValues = [235, 200, 165, 130, 95, 60, 25];
  const barEndY = Math.floor(height * 0.48);
  const rampEndY = Math.floor(height * 0.72);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let val: number;
      if (y < barEndY) {
        const barIdx = Math.min(barValues.length - 1, Math.floor((x / width) * barValues.length));
        val = barValues[barIdx];
      } else if (y < rampEndY) {
        // Smooth horizontal gradient ramp (great for seeing noise floor & clipping)
        val = Math.round(20 + (215 * x) / Math.max(1, width - 1));
      } else {
        // Bottom checker / resolution multiburst (reveals RC blur & echo ghosting!)
        const stripePeriod = x < width / 3 ? 6 : x < (2 * width) / 3 ? 4 : 2;
        val = Math.floor(x / stripePeriod) % 2 === 0 ? 220 : 35;
      }

      // Overlay moving bright circle with dark border
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist <= radius) {
        val = dist > radius - 2.2 ? 20 : 245;
      }

      gray[y * width + x] = val;
    }
  }
  return gray;
}

/**
 * Generate a short synthetic audio companion track (two alternating tones matching the test clip).
 */
export function generateTestClipAudio(durationSec: number, fsHz = 16000): Float64Array {
  const n = Math.max(1, Math.round(durationSec * fsHz));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    const env = 0.55 + 0.35 * Math.sin(2 * Math.PI * 1.0 * t);
    out[i] =
      env *
      (0.6 * Math.sin(2 * Math.PI * 440 * t) + 0.3 * Math.sin(2 * Math.PI * 880 * t));
  }
  return out;
}

/** Convert RGBA ImageData buffer to 96x72 grayscale Uint8ClampedArray (BT.601 luma). */
export function rgbaToGrayscale(rgba: Uint8ClampedArray, pixelCount: number): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    gray[i] = Math.round(0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]);
  }
  return gray;
}

/** Compute PSNR (dB), MSE, and Pearson correlation between two grayscale frames. */
export function computeFrameQuality(
  orig: Uint8ClampedArray,
  rec: Uint8ClampedArray,
): { psnrDb: number; mse: number; correlation: number } {
  const n = Math.min(orig.length, rec.length);
  if (n === 0) return { psnrDb: 0, mse: 0, correlation: 0 };

  let sumO = 0;
  let sumR = 0;
  let mseAcc = 0;
  for (let i = 0; i < n; i++) {
    const o = orig[i];
    const r = rec[i];
    sumO += o;
    sumR += r;
    const d = o - r;
    mseAcc += d * d;
  }
  const mse = mseAcc / n;
  const psnrDb = mse > 1e-9 ? 10 * Math.log10((255 * 255) / mse) : 60.0;

  const meanO = sumO / n;
  const meanR = sumR / n;
  let num = 0;
  let denO = 0;
  let denR = 0;
  for (let i = 0; i < n; i++) {
    const dO = orig[i] - meanO;
    const dR = rec[i] - meanR;
    num += dO * dR;
    denO += dO * dO;
    denR += dR * dR;
  }
  const correlation =
    denO > 1e-12 && denR > 1e-12 ? num / Math.sqrt(denO * denR) : 1.0;

  return { psnrDb, mse, correlation };
}

/** Apply complex-baseband LTI channel filter (RC LPF blur, Echo ghosting, or Ideal BPF). */
function applyBasebandLti(
  re: Float64Array,
  im: Float64Array,
  nFft: number,
  fsHz: number,
  wHz: number,
  channel: ChannelParams,
): void {
  if (channel.ltiType === 'none') return;

  if (channel.ltiType === 'echo') {
    // Map echoDelayUs into pixel-domain horizontal ghost shift (1..14 pixels)
    const delaySamples = Math.max(
      1,
      Math.min(Math.floor(nFft * 0.08), Math.round((channel.echoDelayUs * 1e-6) * fsHz * 8)),
    );
    const a = channel.echoGain;
    const reCopy = new Float64Array(re);
    const imCopy = new Float64Array(im);
    for (let i = delaySamples; i < nFft; i++) {
      re[i] = reCopy[i] + a * reCopy[i - delaySamples];
      im[i] = imCopy[i] + a * imCopy[i - delaySamples];
    }
    return;
  }

  fftInPlace(re, im, false);
  const df = fsHz / nFft;
  const half = nFft / 2;

  if (channel.ltiType === 'rc_lpf') {
    // Scale channel RC cutoff relative to video baseband W so horizontal blurring is realistic
    const f3dB = Math.max(wHz * 0.12, Math.min(wHz * 2.5, (channel.rcCutoffHz / 5000) * wHz));
    for (let k = 0; k < nFft; k++) {
      const f = k <= half ? k * df : (k - nFft) * df;
      const u = f / f3dB;
      const inv = 1 / (1 + u * u);
      const rk = re[k];
      const ik = im[k];
      re[k] = (rk + ik * u) * inv;
      im[k] = (ik - rk * u) * inv;
    }
  } else if (channel.ltiType === 'bpf') {
    const fCut = Math.max(wHz * 0.25, Math.min(fsHz * 0.48, channel.bpfBandwidthHz * 0.5));
    for (let k = 0; k < nFft; k++) {
      const f = k <= half ? k * df : (k - nFft) * df;
      if (Math.abs(f) > fCut) {
        re[k] = 0;
        im[k] = 0;
      }
    }
  }
  fftInPlace(re, im, true);
}

/**
 * Filter complex noise (nI, nQ) in frequency domain to exact channel passband [fLow, fHigh]
 * so bandlimited noise power matches analytical N0 * B_T.
 */
function bandlimitComplexNoise(
  nI: Float64Array,
  nQ: Float64Array,
  fsHz: number,
  fLowHz: number,
  fHighHz: number,
): void {
  const nFft = nI.length;
  fftInPlace(nI, nQ, false);
  const df = fsHz / nFft;
  const half = nFft / 2;
  for (let k = 0; k < nFft; k++) {
    const f = k <= half ? k * df : (k - nFft) * df;
    if (f < fLowHz || f > fHighHz) {
      nI[k] = 0;
      nQ[k] = 0;
    }
  }
  fftInPlace(nI, nQ, true);
}

/**
 * Process one 96x72 grayscale frame through 1-D raster scan -> active Modulation ->
 * Channel (attenuation, LTI, AWGN) -> Demodulation -> reconstructed 96x72 frame.
 */
export function processVideoFrameRaster(
  originalGray: Uint8ClampedArray,
  config: VideoRasterConfig,
  width = VIDEO_RASTER_WIDTH,
  height = VIDEO_RASTER_HEIGHT,
): VideoFrameResult {
  const pixelCount = width * height;
  const { scheme, txParams, angleParams, channelParams, rxParams, frameIndex } = config;
  const isAngle = scheme === 'fm' || scheme === 'pm';

  // Normalized 1-D raster scanline m[p] in [-1, +1]
  const mPix = new Float64Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    mPix[i] = (originalGray[i] / 255) * 2 - 1;
  }

  // Oversample factor: 4x for FM/PM (gives ample headroom for wideband Carson BW B_T = 2*(D+1)*W),
  // 2x for linear schemes (AM/DSB-SC/SSB/VSB) so Hilbert/VSB/LTI stay alias-free and fast.
  const os = isAngle ? 4 : 2;
  const activeLen = pixelCount * os;
  const nFft = nextPowerOf2(activeLen); // 16384 (linear) or 32768 (angle)

  // Normalized baseband video bandwidth W_pix = 0.5 cycles/pixel -> in oversampled rate fs:
  // Use nominal fsHz = 10000 * os (so pixel rate = 10000 px/s, video W = 5000 Hz)
  const pixelRateHz = 10000;
  const fsHz = pixelRateHz * os;
  const wHz = pixelRateHz * 0.5; // 5000 Hz video baseband

  // Upsample pixel scanline linearly into nFft buffer (mirror-pad tail for smooth FFT boundary)
  const mUp = new Float64Array(nFft);
  for (let p = 0; p < pixelCount; p++) {
    const v0 = mPix[p];
    const v1 = p + 1 < pixelCount ? mPix[p + 1] : v0;
    const base = p * os;
    for (let s = 0; s < os; s++) {
      const frac = s / os;
      mUp[base + s] = v0 + (v1 - v0) * frac;
    }
  }
  for (let i = activeLen; i < nFft; i++) {
    const mirrorIdx = Math.max(0, activeLen - 1 - (i - activeLen));
    mUp[i] = mUp[mirrorIdx];
  }

  // Resolve scheme modulation parameters
  const amMu = Math.max(
    0.1,
    Math.min(1.0, txParams.amControlMode === 'mu' ? txParams.targetMu : txParams.kaPerV),
  );
  const kfHzPerV = Math.abs(kfToHzPerV(angleParams.kfValue, angleParams.kfUnit));
  // Map user kf (default 5 kHz/V -> D = 2.5 on video raster) into safe wideband FM D in [0.5, 3.0]
  const fmD =
    config.fmDeviationRatioOverride !== undefined
      ? Math.max(0.5, Math.min(3.5, config.fmDeviationRatioOverride))
      : Math.max(0.5, Math.min(3.0, kfHzPerV / 2000));
  const pmBeta =
    config.pmBetaOverride !== undefined
      ? Math.max(0.5, Math.min(3.5, config.pmBetaOverride))
      : Math.max(0.5, Math.min(3.0, Math.abs(angleParams.kpRadPerV)));

  // Build complex baseband modulated signal s_tilde = sI + j*sQ
  const sI = new Float64Array(nFft);
  const sQ = new Float64Array(nFft);
  let fLowNoise = -wHz;
  let fHighNoise = wHz;
  let btHz = 2 * wHz;
  let normGain = 1.0;

  if (scheme === 'am') {
    for (let i = 0; i < nFft; i++) {
      sI[i] = 1 + amMu * mUp[i];
    }
    fLowNoise = -wHz;
    fHighNoise = wHz;
    btHz = 2 * wHz;
  } else if (scheme === 'dsb_sc') {
    for (let i = 0; i < nFft; i++) {
      sI[i] = mUp[i];
    }
    fLowNoise = -wHz;
    fHighNoise = wHz;
    btHz = 2 * wHz;
  } else if (scheme === 'ssb') {
    // Analytic USB (0..+W) or LSB (-W..0)
    const re = new Float64Array(mUp);
    const im = new Float64Array(nFft);
    fftInPlace(re, im, false);
    const df = fsHz / nFft;
    const half = nFft / 2;
    const isUsb = txParams.ssbSideband === 'usb';
    for (let k = 0; k < nFft; k++) {
      const f = k <= half ? k * df : (k - nFft) * df;
      if (isUsb) {
        if (f < 0 || f > wHz) {
          re[k] = 0;
          im[k] = 0;
        } else if (f > 0) {
          re[k] *= 2;
          im[k] *= 2;
        }
      } else {
        if (f > 0 || f < -wHz) {
          re[k] = 0;
          im[k] = 0;
        } else if (f < 0) {
          re[k] *= 2;
          im[k] *= 2;
        }
      }
    }
    fftInPlace(re, im, true);
    sI.set(re);
    sQ.set(im);
    fLowNoise = isUsb ? 0 : -wHz;
    fHighNoise = isUsb ? wHz : 0;
    btHz = wHz;
  } else if (scheme === 'vsb') {
    // Vestigial sideband with raised-cosine vestige fv = 0.25*W (odd symmetry around f=0)
    const fv = Math.max(0.1 * wHz, Math.min(0.4 * wHz, (txParams.vsbVestigeHz / 5000) * wHz));
    const re = new Float64Array(mUp);
    const im = new Float64Array(nFft);
    fftInPlace(re, im, false);
    const df = fsHz / nFft;
    const half = nFft / 2;
    const isUsb = txParams.vsbMainSideband === 'usb';
    for (let k = 0; k < nFft; k++) {
      const f = k <= half ? k * df : (k - nFft) * df;
      const fSign = isUsb ? f : -f;
      let h = 0;
      if (fSign > wHz || fSign < -fv) {
        h = 0;
      } else if (fSign >= fv) {
        h = 1.0;
      } else {
        // Raised-cosine rolloff: 0.5 at f=0, 1 at +fv, 0 at -fv -> H(f)+H(-f)=1
        h = 0.5 * (1 + Math.sin((Math.PI * fSign) / (2 * fv)));
      }
      re[k] *= 2 * h;
      im[k] *= 2 * h;
    }
    fftInPlace(re, im, true);
    sI.set(re);
    sQ.set(im);
    fLowNoise = isUsb ? -fv : -wHz;
    fHighNoise = isUsb ? wHz : fv;
    btHz = wHz + fv;
  } else if (scheme === 'fm') {
    const dfVideoHz = fmD * wHz;
    const twoPiDfOverFs = (2 * Math.PI * dfVideoHz) / fsHz;
    let phi = 0;
    for (let i = 0; i < nFft; i++) {
      phi += twoPiDfOverFs * mUp[i];
      sI[i] = Math.cos(phi);
      sQ[i] = Math.sin(phi);
    }
    btHz = Math.min(fsHz * 0.92, 2 * (fmD + 1) * wHz);
    fLowNoise = -btHz / 2;
    fHighNoise = btHz / 2;
  } else {
    // PM
    for (let i = 0; i < nFft; i++) {
      const phi = pmBeta * mUp[i];
      sI[i] = Math.cos(phi);
      sQ[i] = Math.sin(phi);
    }
    btHz = Math.min(fsHz * 0.92, 2 * (pmBeta + 1) * wHz);
    fLowNoise = -btHz / 2;
    fHighNoise = btHz / 2;
  }

  // Normalize transmitted complex envelope to unit passband power P_T = 0.5 * E[|s|^2] = 1.0 W
  let pEnvSum = 0;
  for (let i = 0; i < activeLen; i++) {
    pEnvSum += sI[i] * sI[i] + sQ[i] * sQ[i];
  }
  const pPassbandRaw = 0.5 * (pEnvSum / activeLen);
  normGain = pPassbandRaw > 1e-12 ? 1 / Math.sqrt(pPassbandRaw) : 1.0;
  const attenLin = dbToAmplitudeRatio(-Math.max(0, channelParams.attenuationDb));
  const totalTxScale = normGain * attenLin;
  for (let i = 0; i < nFft; i++) {
    sI[i] *= totalTxScale;
    sQ[i] *= totalTxScale;
  }

  // Apply channel LTI distortion (horizontal blur / TV echo ghosting / BPF)
  applyBasebandLti(sI, sQ, nFft, fsHz, wHz, channelParams);

  // Compute received signal power P_R after attenuation & LTI
  let pRxEnvSum = 0;
  for (let i = 0; i < activeLen; i++) {
    pRxEnvSum += sI[i] * sI[i] + sQ[i] * sQ[i];
  }
  const pRxWatt = 0.5 * (pRxEnvSum / activeLen);

  // Add calibrated AWGN if enabled
  const rI = new Float64Array(sI);
  const rQ = new Float64Array(sQ);
  let snrPreMeasuredDb: number | null = null;
  let snrPreTheoryDb: number | null = null;

  if (channelParams.awgnEnabled) {
    let n0OneSided: number;
    if (channelParams.awgnMode === 'snr_pre') {
      snrPreTheoryDb = channelParams.targetSnrPreDb;
      const snrPreLin = dbToPowerRatio(channelParams.targetSnrPreDb);
      const pNoiseTarget = pRxWatt / Math.max(1e-9, snrPreLin);
      n0OneSided = pNoiseTarget / btHz;
    } else {
      n0OneSided = dbmToWatts(channelParams.n0DbmPerHz);
      snrPreTheoryDb = 10 * Math.log10(Math.max(1e-12, pRxWatt / (n0OneSided * btHz)));
    }

    // Complex white Gaussian with E[nI^2] = E[nQ^2] = N0 * fs -> passband power after [fLow, fHigh] BPF = N0 * B_T
    const sigma = Math.sqrt(Math.max(0, n0OneSided * fsHz));
    const seedI = (channelParams.noiseSeed + frameIndex * 1013 + 17) | 0;
    const seedQ = (channelParams.noiseSeed + frameIndex * 2029 + 53) | 0;
    const nI = generateAwgnSamples(nFft, sigma, seedI);
    const nQ = generateAwgnSamples(nFft, sigma, seedQ);

    bandlimitComplexNoise(nI, nQ, fsHz, fLowNoise, fHighNoise);

    // Measure actual bandlimited noise power in passband
    let pNoiseEnvSum = 0;
    for (let i = 0; i < activeLen; i++) {
      pNoiseEnvSum += nI[i] * nI[i] + nQ[i] * nQ[i];
      rI[i] += nI[i];
      rQ[i] += nQ[i];
    }
    const pNoiseMeas = 0.5 * (pNoiseEnvSum / activeLen);
    if (pNoiseMeas > 1e-18) {
      snrPreMeasuredDb = 10 * Math.log10(Math.max(1e-12, pRxWatt / pNoiseMeas));
    }
  }

  // Demodulate complex baseband r_tilde -> recovered 1-D scanline mHatUp
  const mHatUp = new Float64Array(nFft);
  const invScale = totalTxScale > 1e-12 ? 1 / totalTxScale : 1.0;

  if (scheme === 'am') {
    if (rxParams.type === 'envelope') {
      for (let i = 0; i < nFft; i++) {
        const env = Math.hypot(rI[i], rQ[i]) * invScale;
        mHatUp[i] = (env - 1) / amMu;
      }
    } else {
      const phiRad = (rxParams.loPhaseErrDeg * Math.PI) / 180;
      const cosP = Math.cos(phiRad);
      const sinP = Math.sin(phiRad);
      for (let i = 0; i < nFft; i++) {
        const coh = (rI[i] * cosP + rQ[i] * sinP) * invScale;
        mHatUp[i] = (coh - 1) / amMu;
      }
    }
  } else if (scheme === 'dsb_sc' || scheme === 'ssb' || scheme === 'vsb') {
    const phiRad = (rxParams.loPhaseErrDeg * Math.PI) / 180;
    const cosP = Math.cos(phiRad);
    const sinP = Math.sin(phiRad);
    for (let i = 0; i < nFft; i++) {
      mHatUp[i] = (rI[i] * cosP + rQ[i] * sinP) * invScale;
    }
  } else if (scheme === 'fm') {
    // Limiter + discrete complex FM discriminator: (fs / (2*pi*Df)) * atan2(Im(r[n]*conj(r[n-1])), Re(...))
    const dfVideoHz = fmD * wHz;
    const scaleFm = fsHz / (2 * Math.PI * dfVideoHz);
    for (let i = 1; i < nFft; i++) {
      const iPrev = rI[i - 1];
      const qPrev = rQ[i - 1];
      const iCurr = rI[i];
      const qCurr = rQ[i];
      const cross = iPrev * qCurr - qPrev * iCurr;
      const dot = iPrev * iCurr + qPrev * qCurr;
      mHatUp[i] = scaleFm * Math.atan2(cross, dot);
    }
    mHatUp[0] = mHatUp[1];
  } else {
    // PM: unwrapped instantaneous phase divided by pmBeta
    let prevAngle = Math.atan2(rQ[0], rI[0]);
    let unwrapped = prevAngle;
    mHatUp[0] = unwrapped / pmBeta;
    for (let i = 1; i < nFft; i++) {
      const ang = Math.atan2(rQ[i], rI[i]);
      let d = ang - prevAngle;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      unwrapped += d;
      prevAngle = ang;
      mHatUp[i] = unwrapped / pmBeta;
    }
  }

  // Post-detection baseband video lowpass filter at W_video (removes out-of-band FM/envelope noise!)
  {
    const re = new Float64Array(mHatUp);
    const im = new Float64Array(nFft);
    fftInPlace(re, im, false);
    const df = fsHz / nFft;
    const half = nFft / 2;
    for (let k = 0; k < nFft; k++) {
      const f = k <= half ? k * df : (k - nFft) * df;
      if (Math.abs(f) > wHz) {
        re[k] = 0;
        im[k] = 0;
      }
    }
    fftInPlace(re, im, true);
    mHatUp.set(re);
  }

  // Downsample back to 96x72 grayscale pixels [0, 255]
  const recoveredGray = new Uint8ClampedArray(pixelCount);
  for (let p = 0; p < pixelCount; p++) {
    const v = mHatUp[p * os];
    const clamped = Math.max(-1, Math.min(1, v));
    recoveredGray[p] = Math.round(((clamped + 1) * 0.5) * 255);
  }

  const qual = computeFrameQuality(originalGray, recoveredGray);

  return {
    width,
    height,
    originalGray,
    recoveredGray,
    metrics: {
      psnrDb: qual.psnrDb,
      mse: qual.mse,
      correlation: qual.correlation,
      snrPreMeasuredDb,
      snrPreTheoryDb,
    },
  };
}
