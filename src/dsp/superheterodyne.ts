/**
 * Step 2 Chunk 5 (S2-08): Superheterodyne & Zero-IF / SDR Receiver DSP Engine
 * Pure TypeScript, zero DOM/React dependencies.
 *
 * Implements:
 *  1. AM Broadcast Superheterodyne (multi-station FDM band: 700, 1000, 1400 kHz;
 *     fixed IF = 455 kHz real scaled 1/20x in passband simulation; A15 table;
 *     image interferer at f_im = fc + 2*f_IF; RF image-rejection slider showing -10 dB case)
 *  2. FM Broadcast Superheterodyne (90.1, 96.0, 102.5 MHz; fixed IF = 10.7 MHz real
 *     scaled 1/1000x in passband simulation; limiter + FM discriminator)
 *  3. Zero-IF / Direct-Conversion I/Q SDR receiver (eliminates external image frequency;
 *     demonstrates DC offset, 1/f flicker noise, and I/Q gain/phase imbalance IRR)
 */

import { demodulateSlopeDiscriminator } from './angleDemodulators';
import { computeSpectrum, fftInPlace } from './fft';
import { idealBandpassFft, idealLowpassFft } from './filters';
import { generateGaussianNoise } from './signals';
import { analyticSignal } from './transforms';

const TWO_PI = 2 * Math.PI;

// ============================================================================
// 1. AM BROADCAST SUPERHETERODYNE (IF = 455 kHz REAL, SCALED 1/20x IN SIM)
// ============================================================================

export const AM_SUPERHET_SCALE = 20; // 1 kHz sim = 20 kHz real (455 kHz real -> 22.75 kHz sim)

export interface AmFdmStation {
  id: string;
  label: string;
  fcRealKhz: number;
  fcSimHz: number;
  toneHz: number;
  mu: number;
  ampV: number;
}

export const AM_FDM_STATIONS: AmFdmStation[] = [
  {
    id: 'st_700',
    label: 'Station A — 700 kHz (400 Hz tone)',
    fcRealKhz: 700,
    fcSimHz: (700 * 1000) / AM_SUPERHET_SCALE, // 35.0 kHz
    toneHz: 400,
    mu: 0.7,
    ampV: 1.0,
  },
  {
    id: 'st_1000',
    label: 'Station B — 1000 kHz (800 Hz tone)',
    fcRealKhz: 1000,
    fcSimHz: (1000 * 1000) / AM_SUPERHET_SCALE, // 50.0 kHz
    toneHz: 800,
    mu: 0.7,
    ampV: 1.0,
  },
  {
    id: 'st_1400',
    label: 'Station C — 1400 kHz (1200 Hz tone)',
    fcRealKhz: 1400,
    fcSimHz: (1400 * 1000) / AM_SUPERHET_SCALE, // 70.0 kHz
    toneHz: 1200,
    mu: 0.7,
    ampV: 1.0,
  },
];

export interface AmSuperhetParams {
  /** Tuned real-world carrier fc in kHz (e.g. 700, 1000, 1400 kHz). */
  tunedFcRealKhz: number;
  /** Fixed IF in real-world kHz (default 455 kHz). */
  fIfRealKhz: number;
  /** Enable strong image-frequency interferer at f_im = fc + 2*f_IF. */
  imageEnabled: boolean;
  /** Image interferer power relative to desired station at antenna (dB; A15 default +30 dB). */
  imageAntennaRelDb: number;
  /** RF preselector attenuation at image frequency f_im (dB; A15 default 40 dB -> net -10 dB). */
  rfImageRejectionDb: number;
}

export interface A15TableRow {
  fcRealKhz: number;
  fLoRealKhz: number;
  fImageRealKhz: number;
  fcSimKhz: number;
  fLoSimKhz: number;
  fImageSimKhz: number;
  stationToneHz: number;
}

export interface AmSuperhetResult {
  scaleFactor: number;
  fsSimHz: number;
  tunedFcRealKhz: number;
  tunedFcSimHz: number;
  fIfRealKhz: number;
  fIfSimHz: number;
  fLoRealKhz: number;
  fLoSimHz: number;
  fImageRealKhz: number;
  fImageSimHz: number;
  matchedStation: AmFdmStation | null;
  imageToneHz: number;
  /** Theoretical vs measured image-to-desired level in IF & detector output (dB). */
  netImageRelTheoryDb: number;
  netImageRelMeasuredDb: number;
  desiredAudioToneDbv: number;
  imageAudioToneDbv: number;
  isImageAudible: boolean;
  warningText: string | null;
  /** A15 table for current IF. */
  a15Rows: A15TableRow[];
  /** RF Antenna vs After RF Preselector spectrum (both real kHz & sim kHz axes). */
  rfFreqRealKhz: Float64Array;
  rfFreqSimKhz: Float64Array;
  specAntennaDbv: Float64Array;
  specAfterRfFilterDbv: Float64Array;
  /** Post-Mixer vs After Fixed IF Filter spectrum around f_IF (sim kHz axis). */
  ifFreqSimKhz: Float64Array;
  ifFreqRealKhz: Float64Array;
  specPostMixerDbv: Float64Array;
  specAfterIfBpfDbv: Float64Array;
  /** Detector recovered waveform (ms) & baseband audio spectrum (Hz). */
  tDispMs: Float64Array;
  recoveredAudio: Float64Array;
  audioFreqHz: Float64Array;
  audioSpecDbv: Float64Array;
}

function applyRfPreselectorFft(
  x: Float64Array,
  fsHz: number,
  fcPassHz: number,
  passHalfBwHz: number,
  fImageHz: number,
  rfImageRejectionDb: number,
): Float64Array {
  const nOrig = x.length;
  let nFft = 1;
  while (nFft < nOrig) nFft <<= 1;

  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(x);
  fftInPlace(re, im, false);

  const imgGain = Math.pow(10, -Math.max(0, rfImageRejectionDb) / 20);
  const half = nFft >> 1;
  const df = fsHz / nFft;

  // Smooth practical RF preselector response:
  //  - Unity (0 dB) across [fc - passHalfBw, fc + passHalfBw]
  //  - Exact calibrated attenuation imgGain (-rfImageRejectionDb) across the image band [fImage +/- passHalfBw]
  //  - Smoothly interpolated skirt between desired and image so adjacent FDM stations see realistic preselector selectivity
  const distToImage = Math.max(passHalfBwHz * 2, Math.abs(fImageHz - fcPassHz));
  const evalGain = (f: number): number => {
    const d = Math.abs(f - fcPassHz);
    if (d <= passHalfBwHz) return 1.0;
    // If inside the image channel window, hold exact calibrated RF image rejection
    if (Math.abs(f - fImageHz) <= passHalfBwHz) return imgGain;
    // Smooth logarithmic-dB transition from 0 dB at passHalfBwHz to -rfImageRejectionDb at distToImage
    const frac = Math.min(1.3, (d - passHalfBwHz) / Math.max(distToImage - passHalfBwHz, 1));
    const attenDb = Math.max(0, rfImageRejectionDb) * Math.min(1.25, frac);
    return Math.pow(10, -attenDb / 20);
  };

  for (let k = 0; k <= half; k++) {
    const g = evalGain(k * df);
    re[k] *= g;
    im[k] *= g;
    if (k > 0 && k < half) {
      re[nFft - k] *= g;
      im[nFft - k] *= g;
    }
  }

  fftInPlace(re, im, true);
  return re.subarray(0, nOrig).slice();
}

function peakAtFreqDb(fHz: Float64Array, magDb: Float64Array, targetHz: number, tolHz: number): number {
  let best = -140;
  for (let i = 0; i < fHz.length; i++) {
    if (Math.abs(fHz[i] - targetHz) <= tolHz && magDb[i] > best) {
      best = magDb[i];
    }
  }
  return best;
}

export function simulateAmSuperhet(params: AmSuperhetParams): AmSuperhetResult {
  const scaleFactor = AM_SUPERHET_SCALE;
  const fsSimHz = 819_200;
  const n = 32_768; // df = 25 Hz exact -> all A15 stations, LOs, IF (22750 Hz), images, and tones land on exact integer bins!

  const tunedFcRealKhz = Math.max(500, Math.min(1700, params.tunedFcRealKhz));
  const fIfRealKhz = Math.max(200, Math.min(900, params.fIfRealKhz));
  const fLoRealKhz = tunedFcRealKhz + fIfRealKhz;
  const fImageRealKhz = tunedFcRealKhz + 2 * fIfRealKhz;

  const tunedFcSimHz = (tunedFcRealKhz * 1000) / scaleFactor;
  const fIfSimHz = (fIfRealKhz * 1000) / scaleFactor;
  const fLoSimHz = (fLoRealKhz * 1000) / scaleFactor;
  const fImageSimHz = (fImageRealKhz * 1000) / scaleFactor;

  const imageToneHz = 2000; // Exact multiple of df = 25 Hz, distinct from 400/800/1200 Hz station tones
  const imageAmpV = params.imageEnabled ? Math.pow(10, params.imageAntennaRelDb / 20) : 0;

  // 1. Build multi-station FDM antenna signal + optional image interferer at f_im
  const sAntenna = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsSimHz;
    let sum = 0;
    for (let s = 0; s < AM_FDM_STATIONS.length; s++) {
      const st = AM_FDM_STATIONS[s];
      sum += st.ampV * (1 + st.mu * Math.cos(TWO_PI * st.toneHz * t)) * Math.cos(TWO_PI * st.fcSimHz * t);
    }
    if (params.imageEnabled && fImageSimHz < fsSimHz * 0.46) {
      // Slight phase offset (0.37 rad) so desired and image envelopes beat realistically without canceling
      sum +=
        imageAmpV *
        (1 + 0.7 * Math.cos(TWO_PI * imageToneHz * t)) *
        Math.cos(TWO_PI * fImageSimHz * t + 0.37);
    }
    sAntenna[i] = sum;
  }

  // 2. RF Preselector Filter (tuned to tunedFcSimHz, calibrated rfImageRejectionDb at fImageSimHz)
  const sRfFiltered = applyRfPreselectorFft(
    sAntenna,
    fsSimHz,
    tunedFcSimHz,
    3_200,
    fImageSimHz,
    params.rfImageRejectionDb,
  );

  // 3. Mixer with tunable high-side LO: f_LO = f_c + f_IF
  // Both |fc - fLO| = fIF and |fim - fLO| = fIF land right on f_IF!
  const sMixer = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsSimHz;
    sMixer[i] = 2.0 * sRfFiltered[i] * Math.cos(TWO_PI * fLoSimHz * t);
  }

  // 4. Fixed IF Bandpass Filter centered strictly at fIfSimHz (+/- 2.8 kHz sim)
  // Cleanly strips other FDM stations & sum products, but CANNOT remove the image!
  const ifHalfBw = 2_800;
  const sIfOut = idealBandpassFft(
    sMixer,
    fsSimHz,
    Math.max(500, fIfSimHz - ifHalfBw),
    Math.min(fsSimHz * 0.48, fIfSimHz + ifHalfBw),
  );

  // 5. Envelope Detector + LPF + DC block
  const { envelope: envIf } = analyticSignal(sIfOut);
  const envLpf = idealLowpassFft(envIf, fsSimHz, 3_000);
  const start = Math.floor(n * 0.15);
  const end = Math.floor(n * 0.85);
  let dcMean = 0;
  for (let i = start; i < end; i++) dcMean += envLpf[i];
  dcMean /= Math.max(1, end - start);
  const recoveredAudio = new Float64Array(n);
  for (let i = 0; i < n; i++) recoveredAudio[i] = envLpf[i] - dcMean;

  // Spectra for RF (0..145 kHz sim = 0..2900 kHz real)
  const spAnt = computeSpectrum(sAntenna, fsSimHz, { windowType: 'hann', oneSided: true });
  const spRf = computeSpectrum(sRfFiltered, fsSimHz, { windowType: 'hann', oneSided: true });
  const maxRfSimHz = 145_000; // 2900 kHz real
  let maxRfBin = spAnt.fHz.length - 1;
  for (let i = 0; i < spAnt.fHz.length; i++) {
    if (spAnt.fHz[i] <= maxRfSimHz) maxRfBin = i;
  }
  const rfBins = maxRfBin + 1;
  const rfFreqSimKhz = new Float64Array(rfBins);
  const rfFreqRealKhz = new Float64Array(rfBins);
  const specAntennaDbv = new Float64Array(rfBins);
  const specAfterRfFilterDbv = new Float64Array(rfBins);
  for (let i = 0; i < rfBins; i++) {
    const fSim = spAnt.fHz[i];
    rfFreqSimKhz[i] = fSim / 1000;
    rfFreqRealKhz[i] = (fSim * scaleFactor) / 1000;
    specAntennaDbv[i] = Math.max(-95, spAnt.magnitudeDb[i]);
    specAfterRfFilterDbv[i] = Math.max(-95, spRf.magnitudeDb[i]);
  }

  // Spectra for Mixer & IF (0..75 kHz sim = 0..1500 kHz real)
  const spMix = computeSpectrum(sMixer, fsSimHz, { windowType: 'hann', oneSided: true });
  const spIf = computeSpectrum(sIfOut, fsSimHz, { windowType: 'hann', oneSided: true });
  const maxIfSimHz = 75_000;
  let maxIfBin = spMix.fHz.length - 1;
  for (let i = 0; i < spMix.fHz.length; i++) {
    if (spMix.fHz[i] <= maxIfSimHz) maxIfBin = i;
  }
  const ifBins = maxIfBin + 1;
  const ifFreqSimKhz = new Float64Array(ifBins);
  const ifFreqRealKhz = new Float64Array(ifBins);
  const specPostMixerDbv = new Float64Array(ifBins);
  const specAfterIfBpfDbv = new Float64Array(ifBins);
  for (let i = 0; i < ifBins; i++) {
    const fSim = spMix.fHz[i];
    ifFreqSimKhz[i] = fSim / 1000;
    ifFreqRealKhz[i] = (fSim * scaleFactor) / 1000;
    specPostMixerDbv[i] = Math.max(-95, spMix.magnitudeDb[i]);
    specAfterIfBpfDbv[i] = Math.max(-95, spIf.magnitudeDb[i]);
  }

  // Baseband audio spectrum (0..3000 Hz)
  const spAud = computeSpectrum(recoveredAudio, fsSimHz, { windowType: 'hann', oneSided: true });
  let maxAudBin = spAud.fHz.length - 1;
  for (let i = 0; i < spAud.fHz.length; i++) {
    if (spAud.fHz[i] <= 3_000) maxAudBin = i;
  }
  const audBins = maxAudBin + 1;
  const audioFreqHz = new Float64Array(audBins);
  const audioSpecDbv = new Float64Array(audBins);
  for (let i = 0; i < audBins; i++) {
    audioFreqHz[i] = spAud.fHz[i];
    audioSpecDbv[i] = Math.max(-95, spAud.magnitudeDb[i]);
  }

  const matchedStation =
    AM_FDM_STATIONS.find((st) => Math.abs(st.fcRealKhz - tunedFcRealKhz) <= 20) ?? null;
  const desiredToneHz = matchedStation ? matchedStation.toneHz : 1200;
  const desiredAudioToneDbv = peakAtFreqDb(spAud.fHz, spAud.magnitudeDb, desiredToneHz, 64);
  const imageAudioToneDbv = peakAtFreqDb(spAud.fHz, spAud.magnitudeDb, imageToneHz, 64);

  // Also measure exact RF image-to-desired carrier ratio AFTER RF preselector (direct IF entry ratio!)
  const desiredPostRfDbv = peakAtFreqDb(spRf.fHz, spRf.magnitudeDb, tunedFcSimHz, 120);
  const imagePostRfDbv = peakAtFreqDb(spRf.fHz, spRf.magnitudeDb, fImageSimHz, 120);
  const netImageRelTheoryDb = params.imageEnabled
    ? params.imageAntennaRelDb - params.rfImageRejectionDb
    : -120;
  const netImageRelMeasuredDb = params.imageEnabled ? imagePostRfDbv - desiredPostRfDbv : -120;

  const isImageAudible = params.imageEnabled && netImageRelTheoryDb > -25;
  const warningText = isImageAudible
    ? `WARN-IMAGE-AUDIBLE: Image at ${fImageRealKhz.toFixed(0)} kHz enters the mixer at ${netImageRelTheoryDb.toFixed(1)} dB relative to the desired ${tunedFcRealKhz.toFixed(0)} kHz station (+${params.imageAntennaRelDb.toFixed(0)} dB antenna - ${params.rfImageRejectionDb.toFixed(0)} dB RF rej). Both mix to f_IF = ${fIfRealKhz.toFixed(0)} kHz — the IF filter CANNOT remove it; raise RF preselector rejection or use a higher IF.`
    : null;

  // Display waveform over 8 ms interior slice
  const dispCount = Math.min(2048, Math.round(0.008 * fsSimHz));
  const dispStart = Math.floor(n * 0.25);
  const tDispMs = new Float64Array(dispCount);
  const recDisp = new Float64Array(dispCount);
  for (let i = 0; i < dispCount; i++) {
    tDispMs[i] = (i / fsSimHz) * 1000;
    recDisp[i] = recoveredAudio[dispStart + i];
  }

  // Exact A15 verification table (700, 1000, 1400 kHz)
  const a15Rows: A15TableRow[] = AM_FDM_STATIONS.map((st) => {
    const loReal = st.fcRealKhz + fIfRealKhz;
    const imReal = st.fcRealKhz + 2 * fIfRealKhz;
    return {
      fcRealKhz: st.fcRealKhz,
      fLoRealKhz: loReal,
      fImageRealKhz: imReal,
      fcSimKhz: st.fcRealKhz / scaleFactor,
      fLoSimKhz: loReal / scaleFactor,
      fImageSimKhz: imReal / scaleFactor,
      stationToneHz: st.toneHz,
    };
  });

  return {
    scaleFactor,
    fsSimHz,
    tunedFcRealKhz,
    tunedFcSimHz,
    fIfRealKhz,
    fIfSimHz,
    fLoRealKhz,
    fLoSimHz,
    fImageRealKhz,
    fImageSimHz,
    matchedStation,
    imageToneHz,
    netImageRelTheoryDb,
    netImageRelMeasuredDb,
    desiredAudioToneDbv,
    imageAudioToneDbv,
    isImageAudible,
    warningText,
    a15Rows,
    rfFreqRealKhz,
    rfFreqSimKhz,
    specAntennaDbv,
    specAfterRfFilterDbv,
    ifFreqSimKhz,
    ifFreqRealKhz,
    specPostMixerDbv,
    specAfterIfBpfDbv,
    tDispMs,
    recoveredAudio: recDisp,
    audioFreqHz,
    audioSpecDbv,
  };
}

// ============================================================================
// 2. FM BROADCAST SUPERHETERODYNE (IF = 10.7 MHz REAL, SCALED 1/1000x IN SIM)
// ============================================================================

export const FM_SUPERHET_SCALE = 1000; // 1 kHz sim = 1 MHz real (10.7 MHz real -> 10.7 kHz sim)

export interface FmFdmStation {
  id: string;
  label: string;
  fcRealMhz: number;
  fcSimHz: number;
  toneHz: number;
  dfSimHz: number;
}

export const FM_FDM_STATIONS: FmFdmStation[] = [
  {
    id: 'fm_90_1',
    label: '90.1 MHz (512 Hz tone)',
    fcRealMhz: 90.1,
    fcSimHz: 90_100,
    toneHz: 512,
    dfSimHz: 1_500,
  },
  {
    id: 'fm_96_0',
    label: '96.0 MHz (1024 Hz tone)',
    fcRealMhz: 96.0,
    fcSimHz: 96_000,
    toneHz: 1024,
    dfSimHz: 1_800,
  },
  {
    id: 'fm_102_5',
    label: '102.5 MHz (1536 Hz tone)',
    fcRealMhz: 102.5,
    fcSimHz: 102_500,
    toneHz: 1536,
    dfSimHz: 1_600,
  },
];

export interface FmSuperhetParams {
  tunedFcRealMhz: number;
  rfImageRejectionDb: number;
  imageEnabled: boolean;
  imageAntennaRelDb: number;
}

export interface FmSuperhetResult {
  scaleFactor: number;
  fIfRealMhz: number;
  fIfSimKhz: number;
  tunedFcRealMhz: number;
  fLoRealMhz: number;
  fImageRealMhz: number;
  imageSeparationMhz: number;
  matchedStation: FmFdmStation | null;
  netImageRelDb: number;
  rfFreqRealMhz: Float64Array;
  specAntennaDbv: Float64Array;
  specAfterRfDbv: Float64Array;
  ifFreqSimKhz: Float64Array;
  specPostMixerDbv: Float64Array;
  specAfterIfBpfDbv: Float64Array;
  tDispMs: Float64Array;
  recoveredAudio: Float64Array;
  expectedMessage: Float64Array;
  correlation: number;
}

export function simulateFmSuperhet(params: FmSuperhetParams): FmSuperhetResult {
  const scaleFactor = FM_SUPERHET_SCALE;
  const fsSimHz = 524_288;
  const n = 16_384;
  const fIfRealMhz = 10.7;
  const fIfSimHz = 10_700; // 10.7 kHz sim = 10.7 MHz real

  const tunedFcRealMhz = params.tunedFcRealMhz;
  const fLoRealMhz = tunedFcRealMhz + fIfRealMhz;
  const fImageRealMhz = tunedFcRealMhz + 2 * fIfRealMhz;

  const tunedFcSimHz = tunedFcRealMhz * 1000;
  const fLoSimHz = fLoRealMhz * 1000;
  const fImageSimHz = fImageRealMhz * 1000;

  const imageAmpV = params.imageEnabled ? Math.pow(10, params.imageAntennaRelDb / 20) : 0;

  const sAnt = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsSimHz;
    let sum = 0;
    for (let s = 0; s < FM_FDM_STATIONS.length; s++) {
      const st = FM_FDM_STATIONS[s];
      const beta = st.dfSimHz / st.toneHz;
      sum += Math.cos(TWO_PI * st.fcSimHz * t + beta * Math.sin(TWO_PI * st.toneHz * t));
    }
    if (params.imageEnabled && fImageSimHz < fsSimHz * 0.46) {
      sum += imageAmpV * Math.cos(TWO_PI * fImageSimHz * t + 1.2 * Math.sin(TWO_PI * 2048 * t));
    }
    sAnt[i] = sum;
  }

  // RF preselector tuned to desired FM station
  const sRf = applyRfPreselectorFft(
    sAnt,
    fsSimHz,
    tunedFcSimHz,
    4_500,
    fImageSimHz,
    params.rfImageRejectionDb,
  );

  // High-side LO mixer -> fixed IF = 10.7 kHz sim (10.7 MHz real)
  // Note: high-side injection inverts frequency deviation sign (fc - fLO = -fIF),
  // so cos(2*pi*fIF*t - phi(t)) has inverted FM polarity; we account for high-side sign inversion!
  const sMix = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsSimHz;
    sMix[i] = 2.0 * sRf[i] * Math.cos(TWO_PI * fLoSimHz * t);
  }

  const sIf = idealBandpassFft(sMix, fsSimHz, fIfSimHz - 4_500, fIfSimHz + 4_500);

  const matched =
    FM_FDM_STATIONS.find((st) => Math.abs(st.fcRealMhz - tunedFcRealMhz) < 0.5) ?? FM_FDM_STATIONS[1];
  const mRef = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mRef[i] = Math.cos(TWO_PI * matched.toneHz * (i / fsSimHz));
  }

  // FM discriminator on fixed IF = 10.7 kHz (negate because high-side LO inverts FM sidebands!)
  const disc = demodulateSlopeDiscriminator(
    sIf,
    mRef,
    fsSimHz,
    fIfSimHz,
    -matched.dfSimHz,
    matched.toneHz,
    {
      model: 'differentiator',
      btHz: 9_000,
      useLimiter: true,
    },
  );

  // Spectra
  const spAnt = computeSpectrum(sAnt, fsSimHz, { windowType: 'hann', oneSided: true });
  const spRf = computeSpectrum(sRf, fsSimHz, { windowType: 'hann', oneSided: true });
  const spMix = computeSpectrum(sMix, fsSimHz, { windowType: 'hann', oneSided: true });
  const spIf = computeSpectrum(sIf, fsSimHz, { windowType: 'hann', oneSided: true });

  // RF spectrum 80..135 MHz real (80..135 kHz sim)
  let rfStart = 0;
  let rfEnd = spAnt.fHz.length - 1;
  for (let i = 0; i < spAnt.fHz.length; i++) {
    if (spAnt.fHz[i] < 80_000) rfStart = i;
    if (spAnt.fHz[i] <= 135_000) rfEnd = i;
  }
  const rfLen = rfEnd - rfStart + 1;
  const rfFreqRealMhz = new Float64Array(rfLen);
  const specAntennaDbv = new Float64Array(rfLen);
  const specAfterRfDbv = new Float64Array(rfLen);
  for (let i = 0; i < rfLen; i++) {
    const idx = rfStart + i;
    rfFreqRealMhz[i] = spAnt.fHz[idx] / 1000; // 1 kHz sim = 1 MHz real
    specAntennaDbv[i] = Math.max(-95, spAnt.magnitudeDb[idx]);
    specAfterRfDbv[i] = Math.max(-95, spRf.magnitudeDb[idx]);
  }

  // IF spectrum 0..35 kHz sim
  let ifEnd = spMix.fHz.length - 1;
  for (let i = 0; i < spMix.fHz.length; i++) {
    if (spMix.fHz[i] <= 35_000) ifEnd = i;
  }
  const ifLen = ifEnd + 1;
  const ifFreqSimKhz = new Float64Array(ifLen);
  const specPostMixerDbv = new Float64Array(ifLen);
  const specAfterIfBpfDbv = new Float64Array(ifLen);
  for (let i = 0; i < ifLen; i++) {
    ifFreqSimKhz[i] = spMix.fHz[i] / 1000;
    specPostMixerDbv[i] = Math.max(-95, spMix.magnitudeDb[i]);
    specAfterIfBpfDbv[i] = Math.max(-95, spIf.magnitudeDb[i]);
  }

  const dispLen = Math.min(2048, Math.round(0.006 * fsSimHz));
  const dispStart = Math.floor(n * 0.25);
  const tDispMs = new Float64Array(dispLen);
  const recDisp = new Float64Array(dispLen);
  const expDisp = new Float64Array(dispLen);
  for (let i = 0; i < dispLen; i++) {
    tDispMs[i] = (i / fsSimHz) * 1000;
    recDisp[i] = disc.recovered[dispStart + i];
    expDisp[i] = mRef[dispStart + i];
  }

  return {
    scaleFactor,
    fIfRealMhz,
    fIfSimKhz: fIfSimHz / 1000,
    tunedFcRealMhz,
    fLoRealMhz,
    fImageRealMhz,
    imageSeparationMhz: 2 * fIfRealMhz,
    matchedStation: matched,
    netImageRelDb: params.imageEnabled ? params.imageAntennaRelDb - params.rfImageRejectionDb : -120,
    rfFreqRealMhz,
    specAntennaDbv,
    specAfterRfDbv,
    ifFreqSimKhz,
    specPostMixerDbv,
    specAfterIfBpfDbv,
    tDispMs,
    recoveredAudio: recDisp,
    expectedMessage: expDisp,
    correlation: disc.correlation,
  };
}

// ============================================================================
// 3. ZERO-IF / DIRECT-CONVERSION I-Q SDR RECEIVER
// ============================================================================

export interface ZeroIfIqParams {
  /** LO self-mixing DC offset injected into I/Q baseband (V). */
  dcOffsetV: number;
  /** 1/f flicker noise RMS level near DC (V). */
  flickerNoiseRmsV: number;
  /** I/Q amplitude gain mismatch (dB). */
  iqGainImbalanceDb: number;
  /** I/Q quadrature phase error from 90 deg (deg). */
  iqPhaseImbalanceDeg: number;
}

export interface ZeroIfIqResult {
  /** Complex two-sided baseband frequency axis (-8..+8 kHz). */
  bbFreqKhz: Float64Array;
  /** Clean ideal I/Q baseband spectrum (dBV): desired tone at +1.5 kHz, ZERO image at -1.5 kHz! */
  cleanSpecDbv: Float64Array;
  /** Impaired I/Q baseband spectrum (dBV): DC spike at 0 Hz, 1/f noise skirt, mirror spur at -1.5 kHz! */
  impairedSpecDbv: Float64Array;
  /** Theoretical vs measured Image Rejection Ratio (IRR) from I/Q imbalance (dB). */
  irrTheoryDb: number;
  irrMeasuredDb: number;
  dcSpikeDbv: number;
  lowFreqNoiseDbv: number;
  highFreqNoiseDbv: number;
  warningText: string | null;
}

export function simulateZeroIfIqReceiver(params: ZeroIfIqParams): ZeroIfIqResult {
  const fsHz = 131_072;
  const n = 8_192; // df = 16 Hz
  const fcHz = 32_000;
  const fSigOffsetHz = 1_536; // Desired USB-like signal at fc + 1.536 kHz -> baseband +1.536 kHz
  const fFarInterfererHz = fcHz + 18_000; // Strong +30 dB interferer (would be an image in superhet, trivially LPF'd in zero-IF!)

  // RF input: desired tone at fc + 1.536 kHz (amp 1.0 V) + strong +30 dB far station at fc + 18 kHz
  const sRf = new Float64Array(n);
  const farAmp = Math.pow(10, 30 / 20);
  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    sRf[i] =
      1.0 * Math.cos(TWO_PI * (fcHz + fSigOffsetHz) * t) +
      farAmp * Math.cos(TWO_PI * fFarInterfererHz * t + 0.4);
  }

  // Generate 1/f flicker noise via spectral shaping 1/sqrt(f) on white Gaussian noise
  const flickerI = new Float64Array(n);
  const flickerQ = new Float64Array(n);
  if (params.flickerNoiseRmsV > 1e-6) {
    const makePink = (seed: number): Float64Array => {
      const w = generateGaussianNoise(n, 0, 1.0, seed);
      const re = w.slice();
      const im = new Float64Array(n);
      fftInPlace(re, im, false);
      const half = n >> 1;
      const df = fsHz / n;
      re[0] = 0;
      im[0] = 0;
      for (let k = 1; k <= half; k++) {
        const f = k * df;
        // 1/f power density => 1/sqrt(f) amplitude shaping, band-limited to baseband 8 kHz
        const g = f <= 8_000 ? 1 / Math.sqrt(Math.max(f, 32)) : 0;
        re[k] *= g;
        im[k] *= g;
        if (k < half) {
          re[n - k] *= g;
          im[n - k] *= g;
        }
      }
      fftInPlace(re, im, true);
      let sq = 0;
      for (let i = 0; i < n; i++) sq += re[i] * re[i];
      const rms = Math.sqrt(sq / n);
      const sc = rms > 1e-12 ? params.flickerNoiseRmsV / rms : 0;
      for (let i = 0; i < n; i++) re[i] *= sc;
      return re;
    };
    flickerI.set(makePink(8801));
    flickerQ.set(makePink(8802));
  }

  // Quadrature mixing at f_LO = fcHz (Zero-IF):
  // Ideal: I_raw = 2*s*cos(wc*t), Q_raw = -2*s*sin(wc*t)
  // Impaired: Q arm has gain g = 10^(gainDb/20) and phase error phi = phaseDeg*pi/180
  const gQ = Math.pow(10, params.iqGainImbalanceDb / 20);
  const phiRad = (params.iqPhaseImbalanceDeg * Math.PI) / 180;

  const iCleanRaw = new Float64Array(n);
  const qCleanRaw = new Float64Array(n);
  const iImpRaw = new Float64Array(n);
  const qImpRaw = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    const arg = TWO_PI * fcHz * t;
    const s = sRf[i];
    iCleanRaw[i] = 2 * s * Math.cos(arg);
    qCleanRaw[i] = -2 * s * Math.sin(arg);

    iImpRaw[i] = 2 * s * Math.cos(arg);
    qImpRaw[i] = -2 * gQ * s * Math.sin(arg + phiRad);
  }

  // Baseband LPF at 7.5 kHz cleanly eliminates both 2*fc AND the +30 dB far interferer at +18 kHz!
  const iClean = idealLowpassFft(iCleanRaw, fsHz, 7_500);
  const qClean = idealLowpassFft(qCleanRaw, fsHz, 7_500);
  const iImp = idealLowpassFft(iImpRaw, fsHz, 7_500);
  const qImp = idealLowpassFft(qImpRaw, fsHz, 7_500);

  for (let i = 0; i < n; i++) {
    iImp[i] += params.dcOffsetV + flickerI[i];
    qImp[i] += params.dcOffsetV * 0.7 + flickerQ[i];
  }

  // Compute complex two-sided Hann-windowed FFT of Z(t) = I(t) + j Q(t)
  const complexSpecDb = (reIn: Float64Array, imIn: Float64Array): Float64Array => {
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    let wSum = 0;
    for (let i = 0; i < n; i++) {
      const w = 0.5 * (1 - Math.cos((TWO_PI * i) / (n - 1)));
      wSum += w;
      re[i] = reIn[i] * w;
      im[i] = imIn[i] * w;
    }
    fftInPlace(re, im, false);
    const out = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const mag = Math.hypot(re[k], im[k]) / wSum;
      out[k] = 20 * Math.log10(Math.max(mag, 1e-6));
    }
    return out;
  };

  const dbCleanFull = complexSpecDb(iClean, qClean);
  const dbImpFull = complexSpecDb(iImp, qImp);

  // Extract fftshifted slice [-7.5 kHz .. +7.5 kHz]
  const df = fsHz / n;
  const maxBinOff = Math.floor(7_500 / df);
  const len = 2 * maxBinOff + 1;
  const bbFreqKhz = new Float64Array(len);
  const cleanSpecDbv = new Float64Array(len);
  const impairedSpecDbv = new Float64Array(len);

  for (let j = 0; j < len; j++) {
    const kSigned = j - maxBinOff;
    const kIdx = kSigned >= 0 ? kSigned : n + kSigned;
    bbFreqKhz[j] = (kSigned * df) / 1000;
    cleanSpecDbv[j] = Math.max(-105, dbCleanFull[kIdx]);
    impairedSpecDbv[j] = Math.max(-105, dbImpFull[kIdx]);
  }

  // Theoretical IRR from I/Q imbalance
  const numIrr = 1 + gQ * gQ + 2 * gQ * Math.cos(phiRad);
  const denIrr = 1 + gQ * gQ - 2 * gQ * Math.cos(phiRad);
  const irrTheoryDb = denIrr > 1e-12 ? 10 * Math.log10(numIrr / denIrr) : 120;

  // Measure desired (+1.536 kHz) vs mirror image (-1.536 kHz) & DC spike (0 Hz)
  const desiredBin = Math.round(fSigOffsetHz / df);
  const mirrorBin = n - desiredBin;
  const desiredDbv = dbImpFull[desiredBin];
  const mirrorDbv = dbImpFull[mirrorBin];
  const irrMeasuredDb = desiredDbv - mirrorDbv;
  const dcSpikeDbv = dbImpFull[0];

  // Compare 1/f noise near DC (150..500 Hz) vs higher baseband (4000..5500 Hz)
  let lowSum = 0;
  let lowCnt = 0;
  let hiSum = 0;
  let hiCnt = 0;
  for (let k = 10; k < maxBinOff; k++) {
    const f = k * df;
    if (f >= 150 && f <= 500) {
      lowSum += dbImpFull[k];
      lowCnt++;
    } else if (f >= 4000 && f <= 5500) {
      hiSum += dbImpFull[k];
      hiCnt++;
    }
  }
  const lowFreqNoiseDbv = lowCnt > 0 ? lowSum / lowCnt : -105;
  const highFreqNoiseDbv = hiCnt > 0 ? hiSum / hiCnt : -105;

  const issues: string[] = [];
  if (params.dcOffsetV >= 0.05) issues.push(`DC offset spike at 0 Hz (${dcSpikeDbv.toFixed(1)} dBV)`);
  if (params.flickerNoiseRmsV >= 0.01)
    issues.push(
      `1/f flicker noise (+${Math.max(0, lowFreqNoiseDbv - highFreqNoiseDbv).toFixed(1)} dB rise near DC)`,
    );
  if (irrTheoryDb < 45) issues.push(`I/Q imbalance mirror spur at -1.54 kHz (IRR = ${irrMeasuredDb.toFixed(1)} dB)`);

  const warningText =
    issues.length > 0
      ? `WARN-ZERO-IF-IMPAIRMENTS: Zero-IF removes the external superhet image, but introduces: ${issues.join('; ')}.`
      : null;

  return {
    bbFreqKhz,
    cleanSpecDbv,
    impairedSpecDbv,
    irrTheoryDb,
    irrMeasuredDb,
    dcSpikeDbv,
    lowFreqNoiseDbv,
    highFreqNoiseDbv,
    warningText,
  };
}
