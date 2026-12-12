/**
 * Pure DSP Complete AM & FM Receiver Chain Engine (Step 3 Chunk 4: S3-05).
 *
 * Models the full 6-stage superheterodyne receiver chain:
 *   1. Antenna (P_r, thermal noise k*T*B, SNR_in)
 *   2. RF Filter / LNA (preselector image rejection + LNA gain & NF)
 *   3. Mixer & Fixed IF (AM IF = 455 kHz or FM IF = 10.7 MHz, LO, image f_im, IF BPF)
 *   4. Detector (AM: Envelope / Coherent Product; FM: Limiter + Discriminator / PLL)
 *   5. De-Emphasis (FM: 75 us / 50 us / Bypass; AM: Bypass)
 *   6. Audio Output (Baseband W, final measured vs theory SNR, audibility verdict)
 *
 * Consistency guarantees:
 * - Stages 1-3 strictly use evaluateFriisCascade() from ./linkBudget so that
 *   SNR_pre (IF output) === SNR_antenna - NF_Friis_total to < 1e-9 dB.
 * - Stage 4 runs evaluateSingleSchemeSnr() from ./snrExplorer to produce genuine
 *   simulated/measured post-detection SNR alongside closed-form theory.
 * - Stage 5 uses theoreticalDeEmphasisGain() and simulatePreDeEmphasis() from ./emphasis.
 * - Superheterodyne frequencies reuse AM_SUPERHET_SCALE (20x, IF 455 kHz) and
 *   FM_SUPERHET_SCALE (1000x, IF 10.7 MHz) from ./superheterodyne.
 */

import { T0_KELVIN } from './constants';
import {
  EMPHASIS_PRESETS,
  simulatePreDeEmphasis,
  theoreticalDeEmphasisGain,
} from './emphasis';
import {
  evaluateFriisCascade,
  FRIIS_PRESETS,
  type FriisCascadeAnalysis,
  type FriisStageItem,
} from './linkBudget';
import { dbmToDbw, dbToPowerRatio, thermalNoisePowerWatt, wattsToDbm } from './math';
import { evaluateSingleSchemeSnr } from './snrExplorer';
import { AM_SUPERHET_SCALE, FM_SUPERHET_SCALE } from './superheterodyne';

export type ReceiverArchType = 'am_superhet' | 'fm_superhet';
export type AmDetectorChoice = 'envelope' | 'product';
export type FmDetectorChoice = 'discriminator' | 'pll';
export type ReceiverEmphasisChoice = 'us_75us' | 'eu_50us' | 'bypass';

export interface ReceiverChainParams {
  arch: ReceiverArchType;
  /** Tuned real-world RF carrier in Hz (AM default 1 MHz; FM default 96 MHz). */
  fcRealHz: number;
  /** Fixed IF in Hz (AM: 455 kHz; FM: 10.7 MHz). */
  fIfRealHz: number;
  /** Received signal power at antenna terminals in dBm. */
  prAntennaDbm: number;
  /** Ambient noise temperature in K (default 290 K). */
  tempKelvin: number;
  /** Baseband message bandwidth W in Hz (AM default 5 kHz; FM default 15 kHz). */
  wHz: number;
  /** AM modulation index mu (used when arch === 'am_superhet'). */
  amMu: number;
  /** FM peak deviation Df in Hz (used when arch === 'fm_superhet'; default 75 kHz -> D = 5). */
  fmDfHz: number;
  /** RF Preselector image rejection at f_im in dB. */
  rfImageRejectionDb: number;
  /** RF front-end Friis cascade (3 stages: RF Filter/LNA, Mixer, IF Amp). */
  rfLnaGainDb: number;
  rfLnaNfDb: number;
  mixerGainDb: number;
  mixerNfDb: number;
  ifAmpGainDb: number;
  ifAmpNfDb: number;
  /** Selected detector for AM or FM. */
  amDetector: AmDetectorChoice;
  fmDetector: FmDetectorChoice;
  /** De-emphasis choice (active for FM, bypassed for AM). */
  emphasis: ReceiverEmphasisChoice;
  /** Minimum required audio SNR for intelligible reception (dB). */
  requiredAudioSnrDb: number;
  /** Deterministic PRNG seed for Stage 4 & Stage 5 simulation measurements. */
  seed?: number;
}

export interface ReceiverStageReading {
  index: number;
  id: 'antenna' | 'rf_lna' | 'mixer_if' | 'detector' | 'deemphasis' | 'audio';
  name: string;
  subtitle: string;
  freqLabel: string;
  bandwidthHz: number;
  signalLevelDbm: number;
  signalLevelDbw: number;
  noiseLevelDbm: number;
  noiseLevelDbw: number;
  snrTheoryDb: number;
  snrMeasuredDb: number;
  stageGainDb: number;
  cumulativeNfDb: number;
  note: string;
  warning: string | null;
}

export interface ReceiverChainResult {
  params: ReceiverChainParams;
  scaleFactor: number;
  fcRealHz: number;
  fcSimHz: number;
  fIfRealHz: number;
  fIfSimHz: number;
  fLoRealHz: number;
  fLoSimHz: number;
  fImageRealHz: number;
  fImageSimHz: number;
  channelBtHz: number;
  deviationRatioD: number;
  friis: FriisCascadeAnalysis;
  snrAntennaInDb: number;
  snrRefBasebandDb: number;
  snrIfPreTheoryDb: number;
  snrIfPreMeasuredDb: number;
  detectorFomTheoryDb: number;
  detectorFomMeasuredDb: number;
  deEmphasisGainTheoryDb: number;
  deEmphasisGainMeasuredDb: number;
  finalAudioSnrTheoryDb: number;
  finalAudioSnrMeasuredDb: number;
  belowThresholdWarning: boolean;
  meetsAudioReq: boolean;
  stages: ReceiverStageReading[];
  stageIndices: Float64Array;
  signalProfileDbm: Float64Array;
  noiseProfileDbm: Float64Array;
  snrTheoryProfileDb: Float64Array;
  snrMeasuredProfileDb: Float64Array;
}

export function createDefaultReceiverChainParams(arch: ReceiverArchType): ReceiverChainParams {
  if (arch === 'am_superhet') {
    const lnaFirst = FRIIS_PRESETS.lna_first.stages;
    return {
      arch: 'am_superhet',
      fcRealHz: 1_000_000, // 1000 kHz MW station (A15)
      fIfRealHz: 455_000, // 455 kHz AM IF
      prAntennaDbm: -82.0, // Typical MW reception -> SNR_in ~ 52 dB, SNR_pre ~ 47 dB
      tempKelvin: T0_KELVIN,
      wHz: 5_000, // 5 kHz audio -> B_T = 10 kHz
      amMu: 0.8,
      fmDfHz: 75_000,
      rfImageRejectionDb: 40,
      rfLnaGainDb: lnaFirst[0].gainDb, // 20 dB
      rfLnaNfDb: lnaFirst[0].nfDb, // 1 dB
      mixerGainDb: lnaFirst[1].gainDb, // -7 dB
      mixerNfDb: lnaFirst[1].nfDb, // 10 dB
      ifAmpGainDb: lnaFirst[2].gainDb, // 20 dB
      ifAmpNfDb: lnaFirst[2].nfDb, // 15 dB
      amDetector: 'envelope',
      fmDetector: 'discriminator',
      emphasis: 'bypass',
      requiredAudioSnrDb: 20,
      seed: 4550,
    };
  }

  const lnaFirst = FRIIS_PRESETS.lna_first.stages;
  return {
    arch: 'fm_superhet',
    fcRealHz: 96_000_000, // 96.0 MHz FM station (B8 / Tuner Lab)
    fIfRealHz: 10_700_000, // 10.7 MHz FM IF
    prAntennaDbm: -95.0, // ~ 15.8 dB IF SNR_pre (cleanly above 10 dB FM threshold!)
    tempKelvin: T0_KELVIN,
    wHz: 15_000, // 15 kHz broadcast audio
    amMu: 0.8,
    fmDfHz: 75_000, // Df = 75 kHz -> D = 5, B_T = 180 kHz
    rfImageRejectionDb: 55,
    rfLnaGainDb: lnaFirst[0].gainDb, // 20 dB
    rfLnaNfDb: lnaFirst[0].nfDb, // 1 dB
    mixerGainDb: lnaFirst[1].gainDb, // -7 dB
    mixerNfDb: lnaFirst[1].nfDb, // 10 dB
    ifAmpGainDb: lnaFirst[2].gainDb, // 20 dB
    ifAmpNfDb: lnaFirst[2].nfDb, // 15 dB
    amDetector: 'envelope',
    fmDetector: 'discriminator',
    emphasis: 'us_75us',
    requiredAudioSnrDb: 30,
    seed: 1070,
  };
}

function formatFreqShort(hz: number): string {
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(1)} kHz`;
  return `${hz.toFixed(0)} Hz`;
}

/**
 * Evaluate the complete 6-stage AM or FM superheterodyne receiver chain.
 */
export function evaluateReceiverChain(params: ReceiverChainParams): ReceiverChainResult {
  const isFm = params.arch === 'fm_superhet';
  const scaleFactor = isFm ? FM_SUPERHET_SCALE : AM_SUPERHET_SCALE;

  const fcRealHz = Math.max(10_000, params.fcRealHz);
  const fIfRealHz = Math.max(1_000, params.fIfRealHz);
  const fLoRealHz = fcRealHz + fIfRealHz;
  const fImageRealHz = fcRealHz + 2 * fIfRealHz;

  const wHz = Math.max(500, params.wHz);
  const amMu = Math.max(0.1, Math.min(1.0, params.amMu));
  const fmDfHz = Math.max(500, params.fmDfHz);
  const deviationRatioD = fmDfHz / wHz;
  const channelBtHz = isFm ? 2 * (deviationRatioD + 1) * wHz : 2 * wHz;

  // Build 3-stage RF front-end Friis cascade: Stage 1 = RF Filter/LNA, Stage 2 = Mixer, Stage 3 = IF Amp
  const rfStages: FriisStageItem[] = [
    { id: 'rf_lna', name: 'RF Filter + LNA', gainDb: params.rfLnaGainDb, nfDb: params.rfLnaNfDb },
    { id: 'mixer', name: 'Mixer', gainDb: params.mixerGainDb, nfDb: params.mixerNfDb },
    { id: 'if_amp', name: 'IF Amp + BPF', gainDb: params.ifAmpGainDb, nfDb: params.ifAmpNfDb },
  ];
  const friis = evaluateFriisCascade(rfStages);
  const friisAfterRf = evaluateFriisCascade([rfStages[0]]);

  // Stage 1: Antenna (reference channel bandwidth B_T)
  const thermalNoiseBtWatt = thermalNoisePowerWatt(channelBtHz, Math.max(1, params.tempKelvin));
  const noiseAntDbm = wattsToDbm(thermalNoiseBtWatt);
  const sigAntDbm = params.prAntennaDbm;
  const snrAntDb = sigAntDbm - noiseAntDbm;

  // Stage 2: After RF Filter / LNA
  const sigRfDbm = sigAntDbm + params.rfLnaGainDb;
  const snrRfDb = snrAntDb - friisAfterRf.nfTotalDb;
  const noiseRfDbm = sigRfDbm - snrRfDb;

  // Stage 3: After Mixer & Fixed IF BPF (exact Friis total NF!)
  const sigIfDbm = sigAntDbm + friis.totalGainDb;
  const snrIfPreTheoryDb = snrAntDb - friis.nfTotalDb;
  const noiseIfDbm = sigIfDbm - snrIfPreTheoryDb;

  // Equivalent baseband reference SNR_ref = P_R_if / (N0_eff * W) = SNR_pre * (B_T / W)
  // Because SNR_pre = P_R_if / (N0_eff * B_T), SNR_ref (dB) = SNR_pre (dB) + 10*log10(B_T / W).
  const btOverWDb = 10 * Math.log10(channelBtHz / wHz);
  const snrRefBasebandDb = snrIfPreTheoryDb + btOverWDb;

  // Stage 4: Detector — measure from real calibrated simulation via evaluateSingleSchemeSnr!
  // Clamp simulation SNR_ref to [-10, 48] dB so numerical floor remains accurate, while
  // preserving exact linear extrapolation when the link has very high SNR (> 48 dB).
  const simSnrRefClamped = Math.max(-10, Math.min(48, snrRefBasebandDb));
  const excessHighSnrDb = snrRefBasebandDb - simSnrRefClamped;
  const seed = params.seed ?? (isFm ? 1070 : 4550);

  let detSchemeId: 'am' | 'fm' | 'dsb_sc' = isFm ? 'fm' : 'am';
  // For AM product (coherent) detection of conventional AM carrier+sidebands:
  // Linear demodulation has the SAME high-SNR Figure of Merit F = mu^2 / (2 + mu^2) as envelope
  // detection, but NO envelope threshold collapse at low SNR!
  const amFomTheoryLin = (amMu * amMu) / (2 + amMu * amMu);
  const amFomTheoryDb = 10 * Math.log10(amFomTheoryLin);

  let snrIfPreMeasuredDb = snrIfPreTheoryDb;
  let snrDetTheoryDb = 0;
  let snrDetMeasuredDb = 0;
  let detFomTheoryDb = 0;
  let detFomMeasuredDb = 0;
  let detWarning: string | null = null;
  let belowThresholdWarning = false;
  let detectorName = '';
  let detectorNote = '';

  if (!isFm) {
    const simWHz = 1024;
    const simN0 = 1.0 / (dbToPowerRatio(simSnrRefClamped) * simWHz);
    if (params.amDetector === 'envelope') {
      detSchemeId = 'am';
      const sim = evaluateSingleSchemeSnr(detSchemeId, simN0, {
        snrRefDb: simSnrRefClamped,
        amMu,
        fmDeviationRatioD: 2,
        pmKpRadPerV: 2,
        numSamples: 16384,
        fsHz: 65536,
        fmToneHz: 512,
        wHz: simWHz,
        seed,
      });
      snrIfPreMeasuredDb = sim.snrPreMeasuredDb + excessHighSnrDb;
      snrDetTheoryDb = snrRefBasebandDb + sim.fomTheoryDb;
      snrDetMeasuredDb = sim.snrPostMeasuredDb + excessHighSnrDb;
      detFomTheoryDb = sim.fomTheoryDb;
      detFomMeasuredDb = snrDetMeasuredDb - snrRefBasebandDb;
      belowThresholdWarning = snrIfPreTheoryDb < 10.0;
      if (belowThresholdWarning) {
        detWarning = `Envelope threshold zone (SNR_pre = ${snrIfPreTheoryDb.toFixed(1)} dB < 10 dB): rectified noise corrupts envelope tracking.`;
      }
      detectorName = 'Diode + RC Envelope Detector';
      detectorNote = `F_AM = mu^2/(2+mu^2) = ${amFomTheoryLin.toFixed(3)} (${amFomTheoryDb.toFixed(2)} dB) at mu=${amMu.toFixed(2)}; measured via SNR Explorer.`;
    } else {
      // Coherent Product Detector on AM: measure coherent linear channel via DSB-SC sideband channel
      // scaled by AM sideband power fraction mu^2 / (2 + mu^2) -> no threshold collapse!
      const sim = evaluateSingleSchemeSnr('dsb_sc', simN0, {
        snrRefDb: simSnrRefClamped,
        amMu,
        fmDeviationRatioD: 2,
        pmKpRadPerV: 2,
        numSamples: 16384,
        fsHz: 65536,
        fmToneHz: 512,
        wHz: simWHz,
        seed,
      });
      snrIfPreMeasuredDb = sim.snrPreMeasuredDb + excessHighSnrDb;
      snrDetTheoryDb = snrRefBasebandDb + amFomTheoryDb;
      snrDetMeasuredDb = sim.snrPostMeasuredDb + excessHighSnrDb + amFomTheoryDb;
      detFomTheoryDb = amFomTheoryDb;
      detFomMeasuredDb = snrDetMeasuredDb - snrRefBasebandDb;
      belowThresholdWarning = false;
      detectorName = 'Coherent Product Detector';
      detectorNote = `Linear synchronous detection preserves F_AM = ${amFomTheoryDb.toFixed(2)} dB without envelope threshold collapse (requires locked LO).`;
    }
  } else {
    // FM: evaluate via SNR Explorer with D clamped for simulation grid up to D = 5
    const simD = Math.max(0.5, Math.min(5.0, deviationRatioD));
    // For PLL FM detector, threshold knee is ~2.5 dB lower than standard discriminator while
    // above-threshold parabolic noise PSD & F = 1.5*D^2 are identical.
    const pllThresholdBenefitDb = params.fmDetector === 'pll' ? 2.5 : 0;
    const simSnrRefForFm = Math.min(48, simSnrRefClamped + pllThresholdBenefitDb);
    const simWHz = 1024;
    const simN0 = 1.0 / (dbToPowerRatio(simSnrRefForFm) * simWHz);
    const sim = evaluateSingleSchemeSnr('fm', simN0, {
      snrRefDb: simSnrRefForFm,
      amMu: 1.0,
      fmDeviationRatioD: simD,
      pmKpRadPerV: 2.0,
      numSamples: 16384,
      fsHz: 65536,
      fmToneHz: 256,
      wHz: simWHz,
      seed,
    });
    // Adjust if actual D > 5 (rare custom Df) by exact 20*log10(D / simD)
    const dExtrapolateDb = 20 * Math.log10(deviationRatioD / simD);
    snrIfPreMeasuredDb = sim.snrPreMeasuredDb - pllThresholdBenefitDb + excessHighSnrDb;
    const fmFomTheoryLin = 1.5 * deviationRatioD * deviationRatioD;
    detFomTheoryDb = 10 * Math.log10(fmFomTheoryLin);
    snrDetTheoryDb = snrRefBasebandDb + detFomTheoryDb;
    snrDetMeasuredDb =
      sim.snrPostMeasuredDb - pllThresholdBenefitDb + excessHighSnrDb + dExtrapolateDb;
    detFomMeasuredDb = snrDetMeasuredDb - snrRefBasebandDb;
    const thresholdKneeDb = params.fmDetector === 'pll' ? 7.5 : 10.0;
    belowThresholdWarning = snrIfPreTheoryDb < thresholdKneeDb;
    if (belowThresholdWarning) {
      detWarning = `FM threshold click collapse (SNR_pre = ${snrIfPreTheoryDb.toFixed(1)} dB < ${thresholdKneeDb.toFixed(1)} dB knee): limiter cannot suppress clicks below threshold.`;
    }
    detectorName =
      params.fmDetector === 'pll'
        ? 'Limiter + FM PLL Detector'
        : 'Limiter + FM Discriminator';
    detectorNote =
      params.fmDetector === 'pll'
        ? `Above-threshold F_FM = 1.5*D^2 = ${fmFomTheoryLin.toFixed(2)} (${detFomTheoryDb.toFixed(2)} dB) at D=${deviationRatioD.toFixed(2)}; PLL extends threshold by ~2.5 dB.`
        : `Above-threshold F_FM = 1.5*D^2 = ${fmFomTheoryLin.toFixed(2)} (${detFomTheoryDb.toFixed(2)} dB) at D=${deviationRatioD.toFixed(2)}; measured via SNR Explorer.`;
  }

  // Normalize baseband audio signal reference level at detector output to 0 dBm (1 mW line level)
  // so post-detection noise floor clearly shows audio SNR = Signal - Noise.
  const detAudioSignalDbm = 0.0;
  const detAudioNoiseDbm = detAudioSignalDbm - snrDetMeasuredDb;

  // Stage 5: De-Emphasis (FM only; AM bypasses)
  let deEmphasisGainTheoryDb = 0;
  let deEmphasisGainMeasuredDb = 0;
  let deEmphasisSubtitle = 'Bypassed (AM has flat output noise PSD)';
  let deEmphasisNote = 'De-emphasis is not used on conventional AM because post-detection noise is already white/flat.';

  if (isFm && params.emphasis !== 'bypass') {
    const preset = EMPHASIS_PRESETS[params.emphasis];
    const th = theoreticalDeEmphasisGain(wHz, preset.f3dBHz);
    const simDe = simulatePreDeEmphasis({
      f3dBHz: preset.f3dBHz,
      wHz,
      bypass: false,
      seed: seed + 17,
    });
    deEmphasisGainTheoryDb = th.gainDb;
    deEmphasisGainMeasuredDb = simDe.snrImprovementMeasuredDb;
    deEmphasisSubtitle = `${preset.tauUs} us (f_3dB = ${(preset.f3dBHz / 1000).toFixed(2)} kHz)`;
    deEmphasisNote = `Attenuates high-frequency parabolic f^2 noise; improves FM SNR by +${deEmphasisGainMeasuredDb.toFixed(2)} dB measured (theory +${deEmphasisGainTheoryDb.toFixed(2)} dB).`;
  } else if (isFm) {
    deEmphasisSubtitle = 'Bypassed (0 dB gain)';
    deEmphasisNote = 'Enable 75 us (US) or 50 us (EU) de-emphasis to suppress high-frequency parabolic FM noise.';
  }

  const snrPostDeTheoryDb = snrDetTheoryDb + deEmphasisGainTheoryDb;
  const snrPostDeMeasuredDb = snrDetMeasuredDb + deEmphasisGainMeasuredDb;
  const deAudioSignalDbm = detAudioSignalDbm;
  const deAudioNoiseDbm = deAudioSignalDbm - snrPostDeMeasuredDb;

  // Stage 6: Audio Output Stage (0 dB unity line buffer / 10 dB audio power stage -> keep 0 dBm line ref)
  const audioStageGainDb = 0;
  const audioSigDbm = deAudioSignalDbm + audioStageGainDb;
  const audioNoiseDbm = deAudioNoiseDbm + audioStageGainDb;
  const finalAudioSnrTheoryDb = snrPostDeTheoryDb;
  const finalAudioSnrMeasuredDb = snrPostDeMeasuredDb;
  const meetsAudioReq = finalAudioSnrMeasuredDb >= params.requiredAudioSnrDb;

  const stages: ReceiverStageReading[] = [
    {
      index: 1,
      id: 'antenna',
      name: '1. Antenna',
      subtitle: `${isFm ? 'FM' : 'AM'} RF Terminal`,
      freqLabel: `fc = ${formatFreqShort(fcRealHz)} (sim ${formatFreqShort(fcRealHz / scaleFactor)})`,
      bandwidthHz: channelBtHz,
      signalLevelDbm: sigAntDbm,
      signalLevelDbw: dbmToDbw(sigAntDbm),
      noiseLevelDbm: noiseAntDbm,
      noiseLevelDbw: dbmToDbw(noiseAntDbm),
      snrTheoryDb: snrAntDb,
      snrMeasuredDb: snrAntDb,
      stageGainDb: 0,
      cumulativeNfDb: 0,
      note: `Thermal noise k*T0*B_T in B_T = ${formatFreqShort(channelBtHz)} at T = ${params.tempKelvin} K.`,
      warning: null,
    },
    {
      index: 2,
      id: 'rf_lna',
      name: '2. RF Filter / LNA',
      subtitle: `G=${params.rfLnaGainDb.toFixed(1)} dB, NF=${params.rfLnaNfDb.toFixed(1)} dB`,
      freqLabel: `Pass ${formatFreqShort(fcRealHz)}, Rej f_im=${formatFreqShort(fImageRealHz)} (-${params.rfImageRejectionDb.toFixed(0)} dB)`,
      bandwidthHz: channelBtHz,
      signalLevelDbm: sigRfDbm,
      signalLevelDbw: dbmToDbw(sigRfDbm),
      noiseLevelDbm: noiseRfDbm,
      noiseLevelDbw: dbmToDbw(noiseRfDbm),
      snrTheoryDb: snrRfDb,
      snrMeasuredDb: snrRfDb,
      stageGainDb: params.rfLnaGainDb,
      cumulativeNfDb: friisAfterRf.nfTotalDb,
      note: `First-stage LNA sets dominant front-end noise floor; preselector suppresses image at ${formatFreqShort(fImageRealHz)} before mixing.`,
      warning:
        params.rfLnaNfDb > 6
          ? `High first-stage NF (${params.rfLnaNfDb.toFixed(1)} dB) directly degrades system SNR_pre.`
          : null,
    },
    {
      index: 3,
      id: 'mixer_if',
      name: '3. Mixer & Fixed IF',
      subtitle: `IF = ${formatFreqShort(fIfRealHz)} (LO ${formatFreqShort(fLoRealHz)})`,
      freqLabel: `f_IF = ${formatFreqShort(fIfRealHz)} (sim ${formatFreqShort(fIfRealHz / scaleFactor)})`,
      bandwidthHz: channelBtHz,
      signalLevelDbm: sigIfDbm,
      signalLevelDbw: dbmToDbw(sigIfDbm),
      noiseLevelDbm: noiseIfDbm,
      noiseLevelDbw: dbmToDbw(noiseIfDbm),
      snrTheoryDb: snrIfPreTheoryDb,
      snrMeasuredDb: snrIfPreMeasuredDb,
      stageGainDb: params.mixerGainDb + params.ifAmpGainDb,
      cumulativeNfDb: friis.nfTotalDb,
      note: `Friis cascade NF_total = ${friis.nfTotalDb.toFixed(2)} dB (F=${friis.fTotalLinear.toFixed(3)}) -> SNR_pre = SNR_in - NF = ${snrIfPreTheoryDb.toFixed(2)} dB.`,
      warning:
        snrIfPreTheoryDb < 10
          ? `Pre-detection SNR_pre (${snrIfPreTheoryDb.toFixed(1)} dB) is below 10 dB threshold knee.`
          : null,
    },
    {
      index: 4,
      id: 'detector',
      name: '4. Detector',
      subtitle: detectorName,
      freqLabel: `Baseband 0 - ${formatFreqShort(wHz)}`,
      bandwidthHz: wHz,
      signalLevelDbm: detAudioSignalDbm,
      signalLevelDbw: dbmToDbw(detAudioSignalDbm),
      noiseLevelDbm: detAudioNoiseDbm,
      noiseLevelDbw: dbmToDbw(detAudioNoiseDbm),
      snrTheoryDb: snrDetTheoryDb,
      snrMeasuredDb: snrDetMeasuredDb,
      stageGainDb: detFomMeasuredDb + btOverWDb,
      cumulativeNfDb: friis.nfTotalDb,
      note: detectorNote,
      warning: detWarning,
    },
    {
      index: 5,
      id: 'deemphasis',
      name: '5. De-Emphasis',
      subtitle: deEmphasisSubtitle,
      freqLabel: `Baseband 0 - ${formatFreqShort(wHz)}`,
      bandwidthHz: wHz,
      signalLevelDbm: deAudioSignalDbm,
      signalLevelDbw: dbmToDbw(deAudioSignalDbm),
      noiseLevelDbm: deAudioNoiseDbm,
      noiseLevelDbw: dbmToDbw(deAudioNoiseDbm),
      snrTheoryDb: snrPostDeTheoryDb,
      snrMeasuredDb: snrPostDeMeasuredDb,
      stageGainDb: deEmphasisGainMeasuredDb,
      cumulativeNfDb: friis.nfTotalDb,
      note: deEmphasisNote,
      warning: null,
    },
    {
      index: 6,
      id: 'audio',
      name: '6. Audio Output',
      subtitle: meetsAudioReq ? 'MEETS TARGET SNR' : 'BELOW TARGET SNR',
      freqLabel: `Audio 0 - ${formatFreqShort(wHz)}`,
      bandwidthHz: wHz,
      signalLevelDbm: audioSigDbm,
      signalLevelDbw: dbmToDbw(audioSigDbm),
      noiseLevelDbm: audioNoiseDbm,
      noiseLevelDbw: dbmToDbw(audioNoiseDbm),
      snrTheoryDb: finalAudioSnrTheoryDb,
      snrMeasuredDb: finalAudioSnrMeasuredDb,
      stageGainDb: 0,
      cumulativeNfDb: friis.nfTotalDb,
      note: `Overall post-detection SNR = ${finalAudioSnrMeasuredDb.toFixed(2)} dB (theory ${finalAudioSnrTheoryDb.toFixed(2)} dB) vs required >= ${params.requiredAudioSnrDb.toFixed(1)} dB.`,
      warning: !meetsAudioReq
        ? `Audio SNR (${finalAudioSnrMeasuredDb.toFixed(1)} dB) falls short of ${params.requiredAudioSnrDb.toFixed(1)} dB target by ${(params.requiredAudioSnrDb - finalAudioSnrMeasuredDb).toFixed(1)} dB.`
        : null,
    },
  ];

  const stageIndices = new Float64Array(stages.map((s) => s.index));
  const signalProfileDbm = new Float64Array(stages.map((s) => s.signalLevelDbm));
  const noiseProfileDbm = new Float64Array(stages.map((s) => s.noiseLevelDbm));
  const snrTheoryProfileDb = new Float64Array(stages.map((s) => s.snrTheoryDb));
  const snrMeasuredProfileDb = new Float64Array(stages.map((s) => s.snrMeasuredDb));

  return {
    params,
    scaleFactor,
    fcRealHz,
    fcSimHz: fcRealHz / scaleFactor,
    fIfRealHz,
    fIfSimHz: fIfRealHz / scaleFactor,
    fLoRealHz,
    fLoSimHz: fLoRealHz / scaleFactor,
    fImageRealHz,
    fImageSimHz: fImageRealHz / scaleFactor,
    channelBtHz,
    deviationRatioD,
    friis,
    snrAntennaInDb: snrAntDb,
    snrRefBasebandDb,
    snrIfPreTheoryDb,
    snrIfPreMeasuredDb,
    detectorFomTheoryDb: detFomTheoryDb,
    detectorFomMeasuredDb: detFomMeasuredDb,
    deEmphasisGainTheoryDb,
    deEmphasisGainMeasuredDb,
    finalAudioSnrTheoryDb,
    finalAudioSnrMeasuredDb,
    belowThresholdWarning,
    meetsAudioReq,
    stages,
    stageIndices,
    signalProfileDbm,
    noiseProfileDbm,
    snrTheoryProfileDb,
    snrMeasuredProfileDb,
  };
}
