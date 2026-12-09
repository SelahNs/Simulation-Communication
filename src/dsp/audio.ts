/**
 * Browser-safe audio playback & 16-bit PCM WAV export utilities for ECEG-3174 (Chunk 5).
 * Resamples high-rate passband simulation buffers safely to 44.1 kHz (<= 48 kHz)
 * for Web Audio API playback and downloadable WAV files.
 */

import {
  computeTheoreticalFigureOfMerit,
  generateAwgnSamples,
  measureOutputSnr,
  type ChannelParams,
  type ChannelTxInfo,
} from './channel';
import type { DemodulatorParams } from './demodulators';
import { dbmToWatts, dbToAmplitudeRatio, dbToPowerRatio, powerRatioToDb } from './math';
import type { ModulatorParams } from './modulators';
import { hilbertTransform } from './transforms';

const TARGET_AUDIO_FS_HZ = 44100;

/** Simple linear resampling to target audio sample rate with peak normalization. */
export function prepareAudioBufferSamples(
  samples: Float64Array,
  srcFsHz: number,
  options: { targetFsHz?: number; repeatToMinSec?: number; maxSec?: number } = {},
): { pcm: Float32Array; fsHz: number; durationSec: number } {
  const targetFsHz = options.targetFsHz ?? TARGET_AUDIO_FS_HZ;
  const maxSec = options.maxSec ?? 15;
  const repeatToMinSec = options.repeatToMinSec ?? 1.2;

  if (samples.length === 0 || srcFsHz <= 0) {
    return { pcm: new Float32Array(0), fsHz: targetFsHz, durationSec: 0 };
  }

  // Remove DC offset and find peak for safe speaker normalization (0.75 peak)
  let mean = 0;
  for (let i = 0; i < samples.length; i++) mean += samples[i];
  mean /= samples.length;

  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i] - mean);
    if (a > peak) peak = a;
  }
  const scale = peak > 1e-9 ? 0.72 / peak : 0;

  const srcDurSec = samples.length / srcFsHz;
  const outDurSec = Math.min(maxSec, Math.max(srcDurSec, repeatToMinSec));
  const outLen = Math.max(1, Math.floor(outDurSec * targetFsHz));
  const pcm = new Float32Array(outLen);

  // Use simple boxcar anti-aliasing average when downsampling significantly
  const ratio = srcFsHz / targetFsHz;
  const srcLen = samples.length;

  for (let i = 0; i < outLen; i++) {
    const srcPos = (i * ratio) % srcLen;
    if (ratio >= 2) {
      const halfWin = Math.min(Math.floor(ratio * 0.5), 32);
      const center = Math.floor(srcPos);
      let acc = 0;
      let cnt = 0;
      for (let k = -halfWin; k <= halfWin; k++) {
        const idx = (center + k + srcLen) % srcLen;
        acc += samples[idx] - mean;
        cnt++;
      }
      pcm[i] = (acc / Math.max(1, cnt)) * scale;
    } else {
      const idx0 = Math.floor(srcPos) % srcLen;
      const idx1 = (idx0 + 1) % srcLen;
      const frac = srcPos - Math.floor(srcPos);
      const val = (samples[idx0] - mean) * (1 - frac) + (samples[idx1] - mean) * frac;
      pcm[i] = val * scale;
    }
  }

  // Apply short 10 ms fade-in / fade-out to avoid speaker clicks
  const fadeSamples = Math.min(Math.floor(0.01 * targetFsHz), Math.floor(outLen * 0.1));
  for (let i = 0; i < fadeSamples; i++) {
    const w = i / Math.max(1, fadeSamples);
    pcm[i] *= w;
    pcm[outLen - 1 - i] *= w;
  }

  return { pcm, fsHz: targetFsHz, durationSec: outLen / targetFsHz };
}

/** Encode Float32 PCM [-1, 1] into a standard mono 16-bit PCM RIFF/WAV ArrayBuffer. */
export function encodeWavMono16(pcm: Float32Array, fsHz: number): ArrayBuffer {
  const numSamples = pcm.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, Math.round(fsHz), true);
  view.setUint32(28, Math.round(fsHz) * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, pcm[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return buffer;
}

// --- Full-Clip Complex-Envelope Baseband Audio Pipeline (Chunk 6, justified by F11) ---

export interface BasebandAudioChainResult {
  workFsHz: number;
  durationSec: number;
  wHz: number;
  btHz: number;
  originalFull: Float64Array;
  recoveredFull: Float64Array;
  cleanRecoveredFull: Float64Array;
  previewOriginal: Float64Array;
  previewRecovered: Float64Array;
  previewError: Float64Array;
  previewTSec: Float64Array;
  muTheory: number;
  kaEffectivePerV: number;
  overModulated: boolean;
  rxPowerWatt: number;
  rmsErrorPct: number;
  correlation: number;
  snrPreTheoryDb: number;
  snrPreMeasuredDb: number;
  gammaBasebandDb: number;
  snrOutTheoryDb: number;
  snrOutMeasuredDb: number | null;
  figureOfMeritTheoryLinear: number;
  figureOfMeritMeasuredLinear: number | null;
  thresholdPenaltyDb: number;
}

/** Overlap-save fast Hilbert transform for long audio clips (up to 30 s). */
function hilbertLongSignal(x: Float64Array): Float64Array {
  const n = x.length;
  if (n <= 65536) {
    return hilbertTransform(x);
  }
  const blockLen = 16384;
  const pad = 2048;
  const step = blockLen - 2 * pad;
  const out = new Float64Array(n);
  const buf = new Float64Array(blockLen);

  for (let start = 0; start < n; start += step) {
    buf.fill(0);
    for (let i = 0; i < blockLen; i++) {
      const srcIdx = start - pad + i;
      if (srcIdx >= 0 && srcIdx < n) buf[i] = x[srcIdx];
    }
    const h = hilbertTransform(buf);
    const validEnd = Math.min(step, n - start);
    for (let i = 0; i < validEnd; i++) {
      out[start + i] = h[pad + i];
    }
  }
  return out;
}

/** Simple O(N) one-pole lowpass filter on a real array for audio-length complex envelopes. */
function onePoleLowpass(x: Float64Array, fsHz: number, cutoffHz: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n);
  if (n === 0 || cutoffHz >= fsHz * 0.49) {
    out.set(x);
    return out;
  }
  const rc = 1 / (2 * Math.PI * Math.max(10, cutoffHz));
  const dt = 1 / fsHz;
  const alpha = dt / (rc + dt);
  let y = x[0];
  out[0] = y;
  for (let i = 1; i < n; i++) {
    y = y + alpha * (x[i] - y);
    out[i] = y;
  }
  return out;
}

/**
 * Full-clip complex-envelope baseband simulation for uploaded Audio files (up to 30 s).
 * Runs AM/DSB-SC/SSB/VSB modulation, Channel attenuation/LTI/calibrated AWGN, and
 * Envelope/Coherent/Carrier-Recovery demodulation at baseband rate (justified by F11).
 */
export function processAudioBasebandChain(
  rawSamples: Float64Array,
  srcFsHz: number,
  txParams: ModulatorParams,
  channelParams: ChannelParams,
  rxParams: DemodulatorParams,
): BasebandAudioChainResult {
  // Decimate very long high-rate clips to <= 22.05 kHz so full 30 s clips process smoothly in < 80 ms
  let m: Float64Array = rawSamples;
  let fsHz = srcFsHz;
  if (rawSamples.length > 220500 && srcFsHz > 24000) {
    const dec = Math.max(2, Math.floor(srcFsHz / 22050));
    const outLen = Math.floor(rawSamples.length / dec);
    const decBuf = new Float64Array(outLen);
    for (let i = 0; i < outLen; i++) {
      let acc = 0;
      const base = i * dec;
      for (let k = 0; k < dec; k++) acc += rawSamples[base + k];
      decBuf[i] = acc / dec;
    }
    m = decBuf;
    fsHz = srcFsHz / dec;
  }

  const n = m.length;
  let meanM = 0;
  let peakAbs = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    meanM += m[i];
    const a = Math.abs(m[i]);
    if (a > peakAbs) peakAbs = a;
    sumSq += m[i] * m[i];
  }
  meanM /= Math.max(1, n);
  const msgPower = sumSq / Math.max(1, n);
  const wHz = Math.min(fsHz * 0.42, 8000);
  const ac = Math.max(0.05, txParams.acV);

  const isAmCarrier =
    txParams.scheme === 'am' ||
    txParams.scheme === 'square_law' ||
    txParams.scheme === 'switching';
  const kaEff = isAmCarrier
    ? txParams.amControlMode === 'mu'
      ? peakAbs > 1e-9
        ? txParams.targetMu / peakAbs
        : 0
      : txParams.kaPerV
    : 0;
  const muTheory = isAmCarrier ? kaEff * peakAbs : 0;
  const overModulated = isAmCarrier && muTheory > 1.0;

  // 1) Complex-envelope Tx: s_tilde(t) = sI(t) + j*sQ(t) where s(t) = Re{s_tilde(t) * exp(j*2pi*fc*t)}
  const sI = new Float64Array(n);
  const sQ = new Float64Array(n);
  if (isAmCarrier) {
    for (let i = 0; i < n; i++) {
      sI[i] = ac * (1 + kaEff * m[i]);
    }
  } else if (txParams.scheme === 'dsb_sc') {
    const leakAmp = Number.isFinite(txParams.dsbCarrierLeakageDb)
      ? ac * dbToAmplitudeRatio(-txParams.dsbCarrierLeakageDb)
      : 0;
    for (let i = 0; i < n; i++) {
      sI[i] = ac * m[i] + leakAmp;
    }
  } else if (txParams.scheme === 'ssb') {
    const mHat = hilbertLongSignal(m);
    const sign = txParams.ssbSideband === 'usb' ? 1 : -1;
    const gainQ = dbToAmplitudeRatio(txParams.ssbGainErrDb);
    const phiErrRad = (txParams.ssbPhaseErrDeg * Math.PI) / 180;
    const cErr = Math.cos(phiErrRad);
    const sErr = Math.sin(phiErrRad);
    for (let i = 0; i < n; i++) {
      const iIdeal = 0.5 * ac * m[i];
      const qIdeal = 0.5 * ac * sign * mHat[i];
      sI[i] = iIdeal - qIdeal * gainQ * sErr;
      sQ[i] = qIdeal * gainQ * cErr;
    }
  } else {
    // VSB baseband equivalent (H(f-fc)+H(f+fc)=1)
    const carr = txParams.vsbWithCarrier ? ac * txParams.vsbCarrierScale : 0;
    for (let i = 0; i < n; i++) {
      sI[i] = 0.5 * ac * m[i] + carr;
    }
  }

  // 2) Complex-envelope Channel: attenuation + optional LTI filter
  const attenGain = dbToAmplitudeRatio(-Math.max(0, channelParams.attenuationDb));
  let cI: Float64Array = new Float64Array(n);
  let cQ: Float64Array = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    cI[i] = sI[i] * attenGain;
    cQ[i] = sQ[i] * attenGain;
  }

  if (channelParams.ltiType === 'rc_lpf') {
    const f3 = Math.max(50, channelParams.rcCutoffHz);
    cI = onePoleLowpass(cI, fsHz, f3);
    cQ = onePoleLowpass(cQ, fsHz, f3);
  } else if (channelParams.ltiType === 'echo') {
    const a = Math.max(-0.95, Math.min(0.95, channelParams.echoGain));
    const delaySamp = Math.max(1, Math.round(channelParams.echoDelayUs * 1e-6 * fsHz));
    const eI = new Float64Array(n);
    const eQ = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      eI[i] = cI[i] + (i >= delaySamp ? a * cI[i - delaySamp] : 0);
      eQ[i] = cQ[i] + (i >= delaySamp ? a * cQ[i - delaySamp] : 0);
    }
    cI = eI;
    cQ = eQ;
  }

  // Passband equivalent received power P_R = 0.5 * E[|c_tilde|^2]
  let envPowerSum = 0;
  for (let i = 0; i < n; i++) envPowerSum += cI[i] * cI[i] + cQ[i] * cQ[i];
  const rxPowerWatt = 0.5 * (envPowerSum / Math.max(1, n));

  const btHz =
    txParams.scheme === 'ssb'
      ? wHz
      : txParams.scheme === 'vsb'
        ? wHz + Math.min(wHz * 0.5, txParams.vsbVestigeHz)
        : 2 * wHz;
  const txInfo: ChannelTxInfo = {
    scheme: txParams.scheme,
    fcHz: txParams.fcHz,
    wHz,
    ssbSideband: txParams.ssbSideband,
    vsbMainSideband: txParams.vsbMainSideband,
    vsbVestigeHz: txParams.vsbVestigeHz,
    kaEffectivePerV: kaEff,
    messagePowerWatt: msgPower,
    muTheory,
  };
  const fomTheory = computeTheoreticalFigureOfMerit(txInfo);

  // 3) Calibrated complex-envelope AWGN (nI + j*nQ)
  const rI = new Float64Array(n);
  const rQ = new Float64Array(n);
  let snrPreTheoryDb = Infinity;
  let snrPreMeasuredDb = Infinity;
  let gammaBasebandLinear = Infinity;
  let gammaBasebandDb = Infinity;
  let snrOutTheoryDb = Infinity;

  if (channelParams.awgnEnabled && rxPowerWatt > 1e-24) {
    let n0WPerHz = 0;
    if (channelParams.awgnMode === 'snr_pre') {
      const targetLin = dbToPowerRatio(channelParams.targetSnrPreDb);
      n0WPerHz = targetLin > 0 ? rxPowerWatt / (targetLin * btHz) : 0;
    } else {
      n0WPerHz = dbmToWatts(channelParams.n0DbmPerHz);
    }
    // Passband equivalent noise power inside B_T is N0*B_T -> E[nI^2] = E[nQ^2] = N0*B_T
    // Generate independent white Gaussian I and Q scaled to exact in-band noise power N0*B_T
    const sigmaBand = Math.sqrt(Math.max(0, n0WPerHz * btHz));
    const nI = generateAwgnSamples(n, sigmaBand, channelParams.noiseSeed);
    const nQ = generateAwgnSamples(n, sigmaBand, channelParams.noiseSeed + 9973);

    let noiseP = 0;
    for (let i = 0; i < n; i++) {
      rI[i] = cI[i] + nI[i];
      rQ[i] = cQ[i] + nQ[i];
      noiseP += 0.5 * (nI[i] * nI[i] + nQ[i] * nQ[i]);
    }
    noiseP /= Math.max(1, n);

    const snrPreThLin = n0WPerHz * btHz > 1e-30 ? rxPowerWatt / (n0WPerHz * btHz) : Infinity;
    const snrPreMeasLin = noiseP > 1e-30 ? rxPowerWatt / noiseP : Infinity;
    gammaBasebandLinear = n0WPerHz * wHz > 1e-30 ? rxPowerWatt / (n0WPerHz * wHz) : Infinity;
    snrPreTheoryDb = powerRatioToDb(snrPreThLin, -120);
    snrPreMeasuredDb = powerRatioToDb(snrPreMeasLin, -120);
    gammaBasebandDb = powerRatioToDb(gammaBasebandLinear, -120);
    snrOutTheoryDb = powerRatioToDb(fomTheory * gammaBasebandLinear, -120);
  } else {
    rI.set(cI);
    rQ.set(cQ);
  }

  // 4) Complex-envelope Receiver Demodulator (run on both noisy and clean paths for SNR_out)
  const acEff = ac * attenGain;
  const demodComplex = (inI: Float64Array, inQ: Float64Array): Float64Array => {
    const out = new Float64Array(n);
    if (rxParams.type === 'envelope') {
      const env = new Float64Array(n);
      let meanEnv = 0;
      for (let i = 0; i < n; i++) {
        const e = Math.hypot(inI[i], inQ[i]);
        env[i] = e;
        meanEnv += e;
      }
      meanEnv /= Math.max(1, n);
      const scale =
        isAmCarrier && acEff * kaEff > 1e-9
          ? 1 / (acEff * kaEff)
          : acEff > 1e-9
            ? txParams.scheme === 'dsb_sc'
              ? 1 / acEff
              : 2 / acEff
            : 1;
      for (let i = 0; i < n; i++) {
        out[i] = (env[i] - meanEnv) * scale + meanM;
      }
      return out;
    }

    // Coherent / Squaring / Costas demodulator in complex baseband
    const phiDeg =
      rxParams.type === 'coherent'
        ? rxParams.loPhaseErrDeg
        : rxParams.type === 'squaring_loop' && rxParams.squaringInvert180
          ? 180
          : 0;
    const phiRad = (phiDeg * Math.PI) / 180;
    const dF = rxParams.type === 'coherent' ? rxParams.loFreqOffsetHz : 0;
    const twoPiDfOverFs = (2 * Math.PI * dF) / fsHz;

    const hasCarrier =
      isAmCarrier || (txParams.scheme === 'vsb' && Boolean(txParams.vsbWithCarrier));
    const carrDc =
      isAmCarrier
        ? acEff * Math.cos(phiRad)
        : txParams.scheme === 'vsb' && txParams.vsbWithCarrier
          ? acEff * txParams.vsbCarrierScale * Math.cos(phiRad)
          : 0;
    const scale = isAmCarrier
      ? acEff * kaEff > 1e-9
        ? 1 / (acEff * kaEff)
        : 1
      : txParams.scheme === 'dsb_sc'
        ? acEff > 1e-9
          ? 1 / acEff
          : 1
        : acEff > 1e-9
          ? 2 / acEff
          : 1;
    const subDc = hasCarrier && Math.abs(dF) < 1e-6;

    for (let i = 0; i < n; i++) {
      const ang = twoPiDfOverFs * i + phiRad;
      const proj = inI[i] * Math.cos(ang) + inQ[i] * Math.sin(ang);
      out[i] = (subDc ? proj - carrDc : proj) * scale;
    }
    return out;
  };

  const recoveredFull = demodComplex(rI, rQ);
  const cleanRecoveredFull = channelParams.awgnEnabled ? demodComplex(cI, cQ) : recoveredFull;

  // Waveform error & correlation against original m(t)
  let errSq = 0;
  let meanR = 0;
  for (let i = 0; i < n; i++) meanR += recoveredFull[i];
  meanR /= Math.max(1, n);
  let cov = 0;
  let varR = 0;
  let varM = 0;
  for (let i = 0; i < n; i++) {
    const d = recoveredFull[i] - m[i];
    errSq += d * d;
    const dr = recoveredFull[i] - meanR;
    const dm = m[i] - meanM;
    cov += dr * dm;
    varR += dr * dr;
    varM += dm * dm;
  }
  const rmsErrorPct =
    msgPower > 1e-18 ? (Math.sqrt(errSq / Math.max(1, n)) / Math.sqrt(msgPower)) * 100 : 0;
  const correlation = varR > 1e-18 && varM > 1e-18 ? cov / Math.sqrt(varR * varM) : 0;

  let snrOutMeasuredDb: number | null = null;
  let figureOfMeritMeasuredLinear: number | null = null;
  let thresholdPenaltyDb = 0;
  if (channelParams.awgnEnabled && Number.isFinite(gammaBasebandLinear)) {
    const snrRes = measureOutputSnr(
      recoveredFull,
      cleanRecoveredFull,
      gammaBasebandLinear,
      snrOutTheoryDb,
      0.05,
    );
    snrOutMeasuredDb = snrRes.snrOutMeasuredDb;
    figureOfMeritMeasuredLinear = snrRes.figureOfMeritMeasuredLinear;
    thresholdPenaltyDb = snrRes.thresholdPenaltyDb;
  }

  // First 100 ms preview slices for crisp plotting
  const previewLen = Math.min(n, Math.max(256, Math.floor(fsHz * 0.1)));
  const previewOriginal = m.subarray(0, previewLen);
  const previewRecovered = recoveredFull.subarray(0, previewLen);
  const previewError = new Float64Array(previewLen);
  const previewTSec = new Float64Array(previewLen);
  for (let i = 0; i < previewLen; i++) {
    previewError[i] = previewRecovered[i] - previewOriginal[i];
    previewTSec[i] = i / fsHz;
  }

  return {
    workFsHz: fsHz,
    durationSec: n / fsHz,
    wHz,
    btHz,
    originalFull: m,
    recoveredFull,
    cleanRecoveredFull,
    previewOriginal,
    previewRecovered,
    previewError,
    previewTSec,
    muTheory,
    kaEffectivePerV: kaEff,
    overModulated,
    rxPowerWatt,
    rmsErrorPct,
    correlation,
    snrPreTheoryDb,
    snrPreMeasuredDb,
    gammaBasebandDb,
    snrOutTheoryDb,
    snrOutMeasuredDb,
    figureOfMeritTheoryLinear: fomTheory,
    figureOfMeritMeasuredLinear,
    thresholdPenaltyDb,
  };
}
