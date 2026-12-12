/**
 * Pure DSP Link Budget, Thermal Noise, & Friis Noise-Figure Cascade Engine
 * for ECEG-3174 Step 3 Chunk 3 (S3-04).
 *
 * Conventions:
 * - Free-space path loss: FSPL_dB = 20 * log10(4 * pi * R / lambda), lambda = c / f (c = 3e8 m/s).
 * - Link budget: P_r = P_t + G_t + G_r - FSPL - L_cable - L_misc (dBm or dBW; dBm = dBW + 30).
 * - Thermal noise: P_N = k * T * B (k = 1.38e-23 J/K, T0 = 290 K -> k*T0 = 4.002e-21 W/Hz).
 * - Friis cascade (STRICTLY LINEAR F_i and G_i):
 *     F_total = F_1 + (F_2 - 1)/G_1 + (F_3 - 1)/(G_1 * G_2) + ...
 *     NF_total (dB) = 10 * log10(F_total).
 * - Receiver SNR: SNR_in = P_r - P_N (dB), SNR_out = SNR_in - NF_total (dB).
 */

import { freeSpacePathLossDb } from './channel';
import { SPEED_OF_LIGHT_MPS, T0_KELVIN } from './constants';
import {
  dbmToDbw,
  dbmToWatts,
  dbToPowerRatio,
  dbwToDbm,
  dbwToWatts,
  thermalNoisePowerWatt,
  wattsToDbm,
  wattsToDbw,
} from './math';

export type LinkPathMode = 'fspl' | 'direct_loss' | 'direct_pr';
export type LinkNoiseMode = 'thermal_ktb' | 'direct_noise';

export interface FriisStageItem {
  id: string;
  name: string;
  gainDb: number;
  nfDb: number;
}

export interface FriisStageBreakdown {
  id: string;
  name: string;
  gainDb: number;
  nfDb: number;
  gainLinear: number;
  noiseFactorLinear: number;
  cumulativeGainBeforeLinear: number;
  cumulativeGainBeforeDb: number;
  addedNoiseFactorLinear: number;
  contributionPct: number;
}

export interface FriisCascadeAnalysis {
  stages: FriisStageBreakdown[];
  fTotalLinear: number;
  nfTotalDb: number;
  totalGainDb: number;
  /** Illustrative WRONG result if dB values are plugged directly into Friis without linear conversion. */
  wrongDbPluggedValue: number;
  linearVsDbErrorDb: number;
}

export interface LinkBudgetScenario {
  presetId: string;
  label: string;
  description: string;
  note?: string;
  pathMode: LinkPathMode;
  ptDbm: number;
  gtDbi: number;
  grDbi: number;
  freqHz: number;
  distanceM: number;
  directPathLossDb: number;
  directPrDbw: number;
  cableLossDb: number;
  miscLossDb: number;
  sensitivityDbm: number;
  requiredSnrOutDb: number;
  noiseMode: LinkNoiseMode;
  tempKelvin: number;
  noiseBwHz: number;
  /** Explicit provenance label when noise bandwidth is assumed (e.g. AM Rx slide example). */
  noiseBwLabel?: string;
  directNoiseDbw: number;
  stages: FriisStageItem[];
}

export interface LinkBudgetAnalysis {
  wavelengthM: number;
  fsplDb: number;
  effectivePathLossDb: number;
  ptDbm: number;
  ptDbw: number;
  ptWatt: number;
  eirpDbm: number;
  eirpDbw: number;
  prDbm: number;
  prDbw: number;
  prWatt: number;
  sensitivityDbm: number;
  sensitivityDbw: number;
  sensitivityMarginDb: number;
  meetsSensitivity: boolean;
  noisePowerWatt: number;
  noisePowerDbw: number;
  noisePowerDbm: number;
  snrInDb: number;
  friis: FriisCascadeAnalysis;
  snrOutDb: number;
  rxOutputPowerDbw: number;
  rxOutputPowerDbm: number;
  snrMarginDb: number;
  meetsSnrReq: boolean;
  linkCloses: boolean;
  channelFeedSnrDb: number;
  channelFeedClamped: boolean;
}

export interface LinkSweepResult {
  xValues: Float64Array;
  xLabel: string;
  prDbm: Float64Array;
  snrOutDb: Float64Array;
  currentX: number;
}

// ---------------------------------------------------------------------------
// Friis Cascade Presets (Course Examples)
// ---------------------------------------------------------------------------

export const FRIIS_PRESETS: Record<
  'n6_cascade' | 'lna_first' | 'mixer_first' | 'single_rf_18db' | 'single_rf_15db',
  { label: string; stages: FriisStageItem[] }
> = {
  n6_cascade: {
    label: 'N6: LNA (4 dB, 20 dB) + Filter (-1 dB, 1 dB) + Mixer (12 dB) -> 4.3 dB',
    stages: [
      { id: 'st-lna', name: 'LNA', gainDb: 20, nfDb: 4 },
      { id: 'st-flt', name: 'RF Filter', gainDb: -1, nfDb: 1 },
      { id: 'st-mix', name: 'Mixer', gainDb: 0, nfDb: 12 },
    ],
  },
  lna_first: {
    label: 'LNA First: LNA (20/1) + Mixer (-7/10) + IF Amp (20/15) -> 4.6 dB',
    stages: [
      { id: 'st-lna', name: 'LNA', gainDb: 20, nfDb: 1 },
      { id: 'st-mix', name: 'Mixer', gainDb: -7, nfDb: 10 },
      { id: 'st-if', name: 'IF Amp', gainDb: 20, nfDb: 15 },
    ],
  },
  mixer_first: {
    label: 'Mixer First: Mixer (-7/10) + LNA (20/1) + IF Amp (20/15) -> 11.1 dB',
    stages: [
      { id: 'st-mix', name: 'Mixer', gainDb: -7, nfDb: 10 },
      { id: 'st-lna', name: 'LNA', gainDb: 20, nfDb: 1 },
      { id: 'st-if', name: 'IF Amp', gainDb: 20, nfDb: 15 },
    ],
  },
  single_rf_18db: {
    label: 'AM Rx RF Stage (G=20 dB, NF=18 dB)',
    stages: [{ id: 'st-rf', name: 'RF Amplifier', gainDb: 20, nfDb: 18 }],
  },
  single_rf_15db: {
    label: 'HF SSB Front-End (NF=15 dB)',
    stages: [{ id: 'st-rf', name: 'RF Front-End', gainDb: 15, nfDb: 15 }],
  },
};

// ---------------------------------------------------------------------------
// Course Link Budget Presets (Exact Course Numbers Only)
// ---------------------------------------------------------------------------

export const LINK_BUDGET_PRESETS: Record<
  'n2_100mhz' | 'n2_6dbi' | 'n2_85mhz_50km' | 'n2_85mhz_75km' | 'n3_5ghz' | 'n7_hf_ssb' | 'am_rx_slide',
  LinkBudgetScenario
> = {
  n2_100mhz: {
    presetId: 'n2_100mhz',
    label: 'N2: FM 100 MHz @ 50 km (0 dBi)',
    description: '100 MHz, 50 km, Pt = 10 kW (40 dBW / 70 dBm), Gt = Gr = 0 dBi -> FSPL 106.4 dB, Pr = -66.4 dBW (-36.4 dBm).',
    pathMode: 'fspl',
    ptDbm: 70.0, // 10 kW = 40 dBW = 70 dBm
    gtDbi: 0,
    grDbi: 0,
    freqHz: 100e6,
    distanceM: 50000,
    directPathLossDb: 106.42,
    directPrDbw: -66.42,
    cableLossDb: 0,
    miscLossDb: 0,
    sensitivityDbm: -90,
    requiredSnrOutDb: 15,
    noiseMode: 'thermal_ktb',
    tempKelvin: T0_KELVIN,
    noiseBwHz: 200000,
    directNoiseDbw: -151,
    stages: FRIIS_PRESETS.n6_cascade.stages.map((s) => ({ ...s })),
  },
  n2_6dbi: {
    presetId: 'n2_6dbi',
    label: 'N2: FM 100 MHz (+6 dBi Both)',
    description: 'Same 100 MHz, 50 km, 10 kW link with Gt = Gr = 6 dBi (+12 dB link gain -> Pr = -54.4 dBW / -24.4 dBm).',
    pathMode: 'fspl',
    ptDbm: 70.0,
    gtDbi: 6,
    grDbi: 6,
    freqHz: 100e6,
    distanceM: 50000,
    directPathLossDb: 106.42,
    directPrDbw: -54.42,
    cableLossDb: 0,
    miscLossDb: 0,
    sensitivityDbm: -90,
    requiredSnrOutDb: 15,
    noiseMode: 'thermal_ktb',
    tempKelvin: T0_KELVIN,
    noiseBwHz: 200000,
    directNoiseDbw: -151,
    stages: FRIIS_PRESETS.n6_cascade.stages.map((s) => ({ ...s })),
  },
  n2_85mhz_50km: {
    presetId: 'n2_85mhz_50km',
    label: 'N2: 85 MHz @ 50 km',
    description: '85 MHz, 50 km, Pt = 10 kW (40 dBW), 0 dBi -> FSPL = 105.0 dB.',
    pathMode: 'fspl',
    ptDbm: 70.0,
    gtDbi: 0,
    grDbi: 0,
    freqHz: 85e6,
    distanceM: 50000,
    directPathLossDb: 105.01,
    directPrDbw: -65.01,
    cableLossDb: 0,
    miscLossDb: 0,
    sensitivityDbm: -90,
    requiredSnrOutDb: 15,
    noiseMode: 'thermal_ktb',
    tempKelvin: T0_KELVIN,
    noiseBwHz: 200000,
    directNoiseDbw: -151,
    stages: FRIIS_PRESETS.n6_cascade.stages.map((s) => ({ ...s })),
  },
  n2_85mhz_75km: {
    presetId: 'n2_85mhz_75km',
    label: 'N2: 85 MHz @ 75 km',
    description: '85 MHz, 75 km, Pt = 10 kW (40 dBW), 0 dBi -> FSPL = 108.5 dB.',
    pathMode: 'fspl',
    ptDbm: 70.0,
    gtDbi: 0,
    grDbi: 0,
    freqHz: 85e6,
    distanceM: 75000,
    directPathLossDb: 108.53,
    directPrDbw: -68.53,
    cableLossDb: 0,
    miscLossDb: 0,
    sensitivityDbm: -90,
    requiredSnrOutDb: 15,
    noiseMode: 'thermal_ktb',
    tempKelvin: T0_KELVIN,
    noiseBwHz: 200000,
    directNoiseDbw: -151,
    stages: FRIIS_PRESETS.n6_cascade.stages.map((s) => ({ ...s })),
  },
  n3_5ghz: {
    presetId: 'n3_5ghz',
    label: 'N3: 5 GHz @ 500 m Microwave',
    description: '5 GHz, 500 m, Pt = 2 dBm, Gt = Gr = 25 dBi, no cable loss -> FSPL 100.4 dB, Pr = -48.4 dBm, S = -85 dBm, margin 36.6 dB.',
    note: 'Slide prints Pt as "2 dB", assumed 2 dBm (-28 dBW) to match Pr = -48.4 dBm and margin = 36.6 dB.',
    pathMode: 'fspl',
    ptDbm: 2.0,
    gtDbi: 25,
    grDbi: 25,
    freqHz: 5e9,
    distanceM: 500,
    directPathLossDb: 100.40,
    directPrDbw: -78.40,
    cableLossDb: 0,
    miscLossDb: 0,
    sensitivityDbm: -85,
    requiredSnrOutDb: 15,
    noiseMode: 'thermal_ktb',
    tempKelvin: T0_KELVIN,
    noiseBwHz: 20e6,
    directNoiseDbw: -131,
    stages: FRIIS_PRESETS.lna_first.stages.map((s) => ({ ...s })),
  },
  n7_hf_ssb: {
    presetId: 'n7_hf_ssb',
    label: 'N7: HF SSB (NOT Intelligible)',
    description: 'HF SSB: Pr = -105 dBW, noise = -125 dBW (SNR_in = 20 dB), RF NF = 15 dB -> SNR_out = 5 dB (< 10 dB req: NOT intelligible).',
    pathMode: 'direct_pr',
    ptDbm: 40.0,
    gtDbi: 0,
    grDbi: 0,
    freqHz: 14e6,
    distanceM: 500000,
    directPathLossDb: 115.0,
    directPrDbw: -105.0,
    cableLossDb: 0,
    miscLossDb: 0,
    sensitivityDbm: -95.0, // -125 dBW
    requiredSnrOutDb: 10.0,
    noiseMode: 'direct_noise',
    tempKelvin: T0_KELVIN,
    noiseBwHz: 3000,
    directNoiseDbw: -125.0,
    stages: FRIIS_PRESETS.single_rf_15db.stages.map((s) => ({ ...s })),
  },
  am_rx_slide: {
    presetId: 'am_rx_slide',
    label: 'AM Receiver Slide Example',
    description: 'Pt = 50 kW (47 dBW), path loss = 110 dB, Gt = 6 dBi, Gr = 0 dBi, RF amp G = 20 dB & NF = 18 dB, sensitivity = -100 dBW, req SNR >= 20 dB.',
    note: 'Noise bandwidth B = 10 kHz is assumed, not from the slides (editable below).',
    pathMode: 'direct_loss',
    ptDbm: wattsToDbm(50000), // 76.9897 dBm (46.9897 dBW ~ 47 dBW)
    gtDbi: 6,
    grDbi: 0,
    freqHz: 1e6,
    distanceM: 50000,
    directPathLossDb: 110.0,
    directPrDbw: -57.01,
    cableLossDb: 0,
    miscLossDb: 0,
    sensitivityDbm: dbwToDbm(-100), // -100 dBW = -70 dBm
    requiredSnrOutDb: 20.0,
    noiseMode: 'thermal_ktb',
    tempKelvin: T0_KELVIN,
    noiseBwHz: 10000,
    noiseBwLabel: 'assumed, not from the slides',
    directNoiseDbw: -163.98,
    stages: FRIIS_PRESETS.single_rf_18db.stages.map((s) => ({ ...s })),
  },
};

// ---------------------------------------------------------------------------
// Friis Cascade Evaluator (with Linear-vs-dB Trap Demonstration)
// ---------------------------------------------------------------------------

/**
 * Compute cascaded Friis noise factor using STRICTLY LINEAR values F_i and G_i,
 * plus the erroneous dB-plugged-in figure to power WARN-FRIIS-LINEAR-VS-DB.
 */
export function evaluateFriisCascade(stages: FriisStageItem[]): FriisCascadeAnalysis {
  if (stages.length === 0) {
    return {
      stages: [],
      fTotalLinear: 1,
      nfTotalDb: 0,
      totalGainDb: 0,
      wrongDbPluggedValue: 0,
      linearVsDbErrorDb: 0,
    };
  }

  let fTotalLinear = 0;
  let cumGainLin = 1;
  let cumGainDb = 0;

  // First pass: compute linear terms
  const temp = stages.map((st, idx) => {
    const gainLinear = dbToPowerRatio(st.gainDb);
    const noiseFactorLinear = dbToPowerRatio(Math.max(0, st.nfDb));
    const addedNoiseFactorLinear =
      idx === 0 ? noiseFactorLinear : (noiseFactorLinear - 1) / Math.max(1e-15, cumGainLin);
    const rec = {
      id: st.id,
      name: st.name,
      gainDb: st.gainDb,
      nfDb: st.nfDb,
      gainLinear,
      noiseFactorLinear,
      cumulativeGainBeforeLinear: cumGainLin,
      cumulativeGainBeforeDb: cumGainDb,
      addedNoiseFactorLinear,
      contributionPct: 0,
    };
    fTotalLinear += addedNoiseFactorLinear;
    cumGainLin *= gainLinear;
    cumGainDb += st.gainDb;
    return rec;
  });

  const breakdown: FriisStageBreakdown[] = temp.map((r) => ({
    ...r,
    contributionPct: fTotalLinear > 0 ? (r.addedNoiseFactorLinear / fTotalLinear) * 100 : 0,
  }));

  const nfTotalDb = 10 * Math.log10(Math.max(1e-12, fTotalLinear));

  // Compute the classic student mistake: plugging dB numbers directly into Friis
  // NF_wrong = NF1_dB + (NF2_dB - 1)/G1_dB + (NF3_dB - 1)/(G1_dB * G2_dB) + ...
  let wrongDbPluggedValue = stages[0].nfDb;
  let wrongCumGain = stages[0].gainDb;
  for (let i = 1; i < stages.length; i++) {
    const denom = Math.abs(wrongCumGain) >= 1e-6 ? wrongCumGain : 1;
    wrongDbPluggedValue += (stages[i].nfDb - 1) / denom;
    wrongCumGain = wrongCumGain * stages[i].gainDb;
  }

  return {
    stages: breakdown,
    fTotalLinear,
    nfTotalDb,
    totalGainDb: cumGainDb,
    wrongDbPluggedValue,
    linearVsDbErrorDb: Math.abs(wrongDbPluggedValue - nfTotalDb),
  };
}

// ---------------------------------------------------------------------------
// Complete Link Budget Evaluator
// ---------------------------------------------------------------------------

export function evaluateLinkBudgetScenario(scenario: LinkBudgetScenario): LinkBudgetAnalysis {
  const freqHz = Math.max(1, scenario.freqHz);
  const distanceM = Math.max(1, scenario.distanceM);
  const wavelengthM = SPEED_OF_LIGHT_MPS / freqHz;
  const fsplDb = freeSpacePathLossDb(distanceM, freqHz);

  const ptDbm = scenario.ptDbm;
  const ptDbw = dbmToDbw(ptDbm);
  const ptWatt = dbmToWatts(ptDbm);
  const eirpDbm = ptDbm + scenario.gtDbi;
  const eirpDbw = dbmToDbw(eirpDbm);

  let effectivePathLossDb = fsplDb;
  let prDbm: number;
  if (scenario.pathMode === 'direct_pr') {
    prDbm = dbwToDbm(scenario.directPrDbw);
    effectivePathLossDb = eirpDbm + scenario.grDbi - prDbm - scenario.cableLossDb - scenario.miscLossDb;
  } else if (scenario.pathMode === 'direct_loss') {
    effectivePathLossDb = scenario.directPathLossDb;
    prDbm =
      ptDbm +
      scenario.gtDbi +
      scenario.grDbi -
      effectivePathLossDb -
      scenario.cableLossDb -
      scenario.miscLossDb;
  } else {
    effectivePathLossDb = fsplDb;
    prDbm =
      ptDbm +
      scenario.gtDbi +
      scenario.grDbi -
      fsplDb -
      scenario.cableLossDb -
      scenario.miscLossDb;
  }

  const prDbw = dbmToDbw(prDbm);
  const prWatt = dbmToWatts(prDbm);

  const sensitivityDbm = scenario.sensitivityDbm;
  const sensitivityDbw = dbmToDbw(sensitivityDbm);
  const sensitivityMarginDb = prDbm - sensitivityDbm;
  const meetsSensitivity = sensitivityMarginDb >= 0;

  let noisePowerWatt: number;
  let noisePowerDbw: number;
  let noisePowerDbm: number;
  if (scenario.noiseMode === 'direct_noise') {
    noisePowerDbw = scenario.directNoiseDbw;
    noisePowerDbm = dbwToDbm(noisePowerDbw);
    noisePowerWatt = dbwToWatts(noisePowerDbw);
  } else {
    noisePowerWatt = thermalNoisePowerWatt(
      Math.max(1, scenario.noiseBwHz),
      Math.max(1, scenario.tempKelvin),
    );
    noisePowerDbw = wattsToDbw(noisePowerWatt);
    noisePowerDbm = wattsToDbm(noisePowerWatt);
  }

  const snrInDb = prDbw - noisePowerDbw;
  const friis = evaluateFriisCascade(scenario.stages);
  const snrOutDb = snrInDb - friis.nfTotalDb;
  const rxOutputPowerDbw = prDbw + friis.totalGainDb;
  const rxOutputPowerDbm = dbwToDbm(rxOutputPowerDbw);
  const snrMarginDb = snrOutDb - scenario.requiredSnrOutDb;
  const meetsSnrReq = snrMarginDb >= 0;
  const linkCloses = meetsSensitivity && meetsSnrReq;

  const channelFeedSnrDb = Math.max(-15, Math.min(60, Number(snrOutDb.toFixed(1))));
  const channelFeedClamped = Math.abs(channelFeedSnrDb - snrOutDb) > 0.15;

  return {
    wavelengthM,
    fsplDb,
    effectivePathLossDb,
    ptDbm,
    ptDbw,
    ptWatt,
    eirpDbm,
    eirpDbw,
    prDbm,
    prDbw,
    prWatt,
    sensitivityDbm,
    sensitivityDbw,
    sensitivityMarginDb,
    meetsSensitivity,
    noisePowerWatt,
    noisePowerDbw,
    noisePowerDbm,
    snrInDb,
    friis,
    snrOutDb,
    rxOutputPowerDbw,
    rxOutputPowerDbm,
    snrMarginDb,
    meetsSnrReq,
    linkCloses,
    channelFeedSnrDb,
    channelFeedClamped,
  };
}

/**
 * Generate a 40-point sweep of P_r (dBm) and SNR_out (dB) vs distance (FSPL mode)
 * or vs path loss (direct loss / direct Pr modes) for visual margin inspection.
 */
export function computeLinkSweep(scenario: LinkBudgetScenario): LinkSweepResult {
  const nPts = 41;
  const xValues = new Float64Array(nPts);
  const prDbm = new Float64Array(nPts);
  const snrOutDb = new Float64Array(nPts);

  if (scenario.pathMode === 'fspl') {
    const rKm = Math.max(0.05, scenario.distanceM / 1000);
    const rMin = Math.max(0.05, rKm * 0.1);
    const rMax = rKm * 3.0;
    for (let i = 0; i < nPts; i++) {
      const rCurKm = rMin + ((rMax - rMin) * i) / (nPts - 1);
      const res = evaluateLinkBudgetScenario({ ...scenario, distanceM: rCurKm * 1000 });
      xValues[i] = rCurKm;
      prDbm[i] = res.prDbm;
      snrOutDb[i] = res.snrOutDb;
    }
    return { xValues, xLabel: 'Distance R (km)', prDbm, snrOutDb, currentX: rKm };
  }

  // Sweep path loss around current effective loss (+/- 30 dB)
  const base = evaluateLinkBudgetScenario(scenario);
  const l0 = base.effectivePathLossDb;
  const lMin = Math.max(40, l0 - 30);
  const lMax = l0 + 30;
  for (let i = 0; i < nPts; i++) {
    const lCur = lMin + ((lMax - lMin) * i) / (nPts - 1);
    const res = evaluateLinkBudgetScenario({
      ...scenario,
      pathMode: 'direct_loss',
      directPathLossDb: lCur,
    });
    xValues[i] = lCur;
    prDbm[i] = res.prDbm;
    snrOutDb[i] = res.snrOutDb;
  }
  return { xValues, xLabel: 'Path Loss L_path (dB)', prDbm, snrOutDb, currentX: l0 };
}
