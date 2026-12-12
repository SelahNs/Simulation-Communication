/**
 * Default simulation parameters, Reset factory, and course WARN registry for ECEG-3174.
 */

import type { InputParams, WarningItem } from '../dsp/types';
import { estimateInputBandwidthHz } from '../dsp/signals';

export function createDefaultInputParams(): InputParams {
  return {
    signalType: 'sine',
    f1Hz: 1000,
    ampV: 1.0,
    dcOffsetV: 0.0,
    dutyCycle: 0.5,
    f2Hz: 2000,
    amp2V: 0.5,
    fsHz: 600000,
    durationSec: 0.02, // 20 ms
    fcHz: 60000, // 60 kHz scaled passband carrier (fc/fm = 60, clean envelope RC window)
    windowType: 'hann',
    spectrumScale: 'linear',
  };
}

export interface CourseWarnNote {
  id: string;
  chapter: string;
  topic: string;
  note: string;
}

/**
 * Exhaustive list of course WARN items from Master Context Parts 1-3,
 * surfaced verbatim in the Help panel for students checking theory.
 */
export const COURSE_WARN_NOTES: CourseWarnNote[] = [
  {
    id: 'WARN-VSB-PCT',
    chapter: 'Ch 2 (VSB / A14)',
    topic: 'NTSC VSB bandwidth saving',
    note: 'Course slide quotes saving 3 MHz out of 9 MHz as "40%"; exact computed saving is 3 / 9 = 33.3%. Simulator always computes from numbers.',
  },
  {
    id: 'WARN-BESSEL-LABEL',
    chapter: 'Ch 3 (FM/PM)',
    topic: 'Small-beta Bessel approximation',
    note: 'Slide 25 mislabels J_n(beta) ~ (beta/2)^n / n! as "large beta"; it is the small-beta approximation (n >= 0, with J_-n = (-1)^n J_n).',
  },
  {
    id: 'WARN-SSB-SNR',
    chapter: 'Ch 4 (SSB vs DSB)',
    topic: 'Pre-detection vs post-detection SNR',
    note: 'At equal received power P_R and N_0, SSB has +3 dB higher PRE-detection SNR than DSB-SC (B_T = W vs 2W), but EQUAL POST-detection SNR (both have Figure of Merit F = 1).',
  },
  {
    id: 'WARN-KF-UNITS',
    chapter: 'Ch 3 & Ch 4 (FM)',
    topic: 'FM sensitivity k_f units',
    note: 'Chapter 3 states k_f in Hz/V while some Chapter 4 examples (e.g. N11) quote rad/s per V. Convert via k_f(Hz/V) = k_f(rad/s/V) / (2*pi).',
  },
  {
    id: 'WARN-N0-SIDED',
    chapter: 'Ch 1 & Ch 4 (Noise / N9)',
    topic: 'Two-sided N0/2 vs one-sided N0',
    note: 'Convention: N0/2 is the two-sided PSD over (-inf, +inf) and N0 is the one-sided PSD over [0, +inf). Noise power in bandwidth B is N0 * B under either convention. Check whether a problem specifies N0/2 (e.g. N9) or N0 (e.g. N11).',
  },
  {
    id: 'WARN-N3-DBM',
    chapter: 'Ch 4 (Link Budget / N3)',
    topic: 'Transmit power unit in 5 GHz example',
    note: 'At 5 GHz, d = 500 m (FSPL = 100.40 dB) with G_t = G_r = 25 dBi, the slide prints P_t = "2 dB" where P_t = 2 dBm is required to obtain P_r = -48.40 dBm and margin 36.60 dB.',
  },
  {
    id: 'WARN-FM-THRESH',
    chapter: 'Ch 4 (FM Threshold / N11)',
    topic: 'FM threshold collapse & limiter warning',
    note: 'High-SNR FM Figure of Merit formulas hold only above threshold (SNR_pre > ~10 dB). Below threshold (e.g. N11 at -7 dB), phase-encirclement click noise collapses output SNR and a hard limiter cannot prevent collapse.',
  },
  {
    id: 'WARN-FRIIS-LINEAR',
    chapter: 'Ch 4 (Friis Cascade / N6)',
    topic: 'Linear ratios vs dB in Friis formula',
    note: 'Friis noise factor F_total = F1 + (F2 - 1)/G1 + (F3 - 1)/(G1*G2) MUST use LINEAR noise factors F = 10^(NF/10) and linear gains G = 10^(G_dB/10). Plugging dB values directly yields an invalid result.',
  },
  {
    id: 'WARN-AM-RX-BW',
    chapter: 'Ch 4 (AM Receiver Example)',
    topic: 'Assumed noise bandwidth (10 kHz)',
    note: 'The course AM receiver link example specifies Pt = 50 kW, L = 110 dB, Gt = 6 dBi, Gr = 0 dBi, RF gain 20 dB, NF 18 dB, sensitivity -100 dBW, and required SNR >= 20 dB, but omits noise bandwidth B. The simulator defaults to B = 10 kHz (editable, labeled "assumed, not from the slides").',
  },
  {
    id: 'WARN-CARSON-SMALL-D',
    chapter: 'Ch 3 & Ch 4 (Carson / N10)',
    topic: 'Carson bandwidth rule for small D < 1',
    note: 'Carson rule B_T = 2(D + 1)W is accurate for wideband FM (D >= 1) and approximate when D < 1 (such as N10 with +7 dB pre-emphasis gain where D = 0.85). The simulator explicitly flags D < 1.',
  },
  {
    id: 'WARN-BASEBAND-ENV',
    chapter: 'Simulation Modes (Audio / Video)',
    topic: 'Baseband envelope detection',
    note: 'In complex-envelope baseband audio and video raster modes, envelope detection computes |complex envelope| minus DC. Diode + RC carrier ripple and diagonal clipping are observable in passband mode only.',
  },
  {
    id: 'WARN-ASSUMPTIONS',
    chapter: 'Runtime Checks',
    topic: 'Active simulation assumption guards',
    note: 'The top warning banner flags aliasing (f_s <= 2*f_max or f_s < 8*f_c in passband), f_c not >> W, mu > 1 with envelope detector, RC rule violation, nonzero DC offset in AM power theory, and filter transition limits.',
  },
];

/**
 * Evaluate Chunk 1a assumption-violation warnings for the current input parameters.
 */
export function evaluateInputWarnings(
  params: InputParams,
  mediaError: string | null,
): WarningItem[] {
  const warnings: WarningItem[] = [];

  if (mediaError) {
    warnings.push({
      id: 'media-error',
      severity: 'error',
      code: 'MEDIA-LIMIT',
      title: 'Media validation rejected file',
      detail: mediaError,
    });
  }

  const isAnalytical = params.signalType !== 'audio' && params.signalType !== 'video';
  const wEstHz = estimateInputBandwidthHz(params);
  const nyquistHz = params.fsHz / 2;

  if (isAnalytical) {
    const fHighestToneHz =
      params.signalType === 'two_tone'
        ? Math.max(params.f1Hz, params.f2Hz)
        : params.f1Hz;

    if (fHighestToneHz >= nyquistHz) {
      warnings.push({
        id: 'aliasing-baseband',
        severity: 'error',
        code: 'ALIASING',
        title: `Baseband aliasing: f_max (${fHighestToneHz.toFixed(0)} Hz) >= f_s/2 (${nyquistHz.toFixed(0)} Hz)`,
        detail:
          'Increase sampling rate f_s above 2 * f_max (recommended >= 8 * f_c for passband) or reduce signal frequency.',
      });
    } else if (wEstHz >= nyquistHz) {
      warnings.push({
        id: 'aliasing-harmonics',
        severity: 'warning',
        code: 'HARMONIC-ALIAS',
        title: `Upper harmonics exceed Nyquist (${nyquistHz.toFixed(0)} Hz)`,
        detail: `Estimated significant bandwidth W ~ ${wEstHz.toFixed(0)} Hz approaches or exceeds f_s/2. High-order harmonics will fold back.`,
      });
    }

    if (params.fsHz < 8 * params.fcHz) {
      warnings.push({
        id: 'passband-fs',
        severity: 'warning',
        code: 'FS-PASSBAND',
        title: `Passband sampling f_s (${(params.fsHz / 1000).toFixed(1)} kHz) < 8 * f_c (${((8 * params.fcHz) / 1000).toFixed(1)} kHz)`,
        detail:
          'Passband theory mode recommends f_s >= 8 * f_c for accurate envelope, spectrum, and waveform rendering.',
      });
    }

    if (params.fcHz < 10 * wEstHz) {
      warnings.push({
        id: 'fc-ratio',
        severity: 'warning',
        code: 'FC-NOT-GG-W',
        title: `Carrier assumption violated: f_c (${(params.fcHz / 1000).toFixed(1)} kHz) is not >> W (${(wEstHz / 1000).toFixed(2)} kHz)`,
        detail:
          'Modulation theory (envelope detection, Bedrosian theorem, clean sideband separation) assumes f_c >> W (at least 10x W).',
      });
    }

    if (Math.abs(params.dcOffsetV) > 1e-9) {
      warnings.push({
        id: 'dc-offset-note',
        severity: 'note',
        code: 'DC-OFFSET',
        title: `Nonzero DC offset (${params.dcOffsetV.toFixed(2)} V) active`,
        detail:
          'Standard AM power formulas P_s = (A_c^2 / 2)(1 + k_a^2 P_m) assume mean(m) = 0. Measured total power includes DC power = mean(m)^2.',
      });
    }
  }

  return warnings;
}
