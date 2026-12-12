/**
 * Pure DSP Scheme Comparison Matrix, "Choose a Scheme" Helper, Shannon Capacity,
 * and 6 Editable Course Presets (Step 3 Chunk 4: S3-07).
 *
 * All course numbers match ECEG-3174 Chapters 1-4 exactly:
 * - Scheme comparison at equal P_R, N0, W in ideal AWGN:
 *     AM (conventional), DSB-SC, SSB, VSB, FM, PM
 * - Shannon capacity: C = B * log2(1 + SNR_linear)
 * - 6 Course Presets (loadable into Modulation Lab with explicit scale factor & real values):
 *     1. MW AM Broadcast (531-1602 kHz 9 kHz Reg 1/3 or 530-1700 kHz 10 kHz Reg 2, IF 455 kHz)
 *     2. Aviation VHF AM (118-137 MHz, 25 kHz or 8.33 kHz channels)
 *     3. HF SSB Voice (2.3-26 MHz short-wave, ~3 kHz channel)
 *     4. FM Broadcast (87.5-108.5 MHz, 200 kHz spacing, Df = 75 kHz, W = 15 kHz, D = 5, BT = 180 kHz)
 *     5. Two-Way FM (12.5 kHz channel Df=2.5 kHz W=3 kHz BT=11 kHz; 25 kHz channel Df=5 kHz W=3 kHz BT=16 kHz)
 *     6. NTSC VSB (video 4.2 MHz, VSB 6 MHz channel; DSB would need 9 MHz)
 */

import { dbToPowerRatio, powerRatioToDb } from './math';
import { evaluateAllSchemesSnr } from './snrExplorer';
import type { UnifiedTxScheme } from '../components/TxPanel';

export type ComparisonSchemeId = 'am' | 'dsb_sc' | 'ssb' | 'vsb' | 'fm' | 'pm';

export interface SchemeComparisonParams {
  /** Message bandwidth W in Hz (default 5000 Hz). */
  wHz: number;
  /** Baseband reference SNR_ref = P_R / (N0 * W) in dB (default 22 dB). */
  snrRefDb: number;
  /** AM modulation index mu (default 1.0 -> tone eta = 33.3%, F = 1/3). */
  amMu: number;
  /** VSB vestige fraction fv / W (default 0.25 -> B_T = 1.25 * W). */
  vsbVestigeRatio: number;
  /** FM deviation ratio D = Df / W (default 2.0 -> F = 6.0; try 5.0 for broadcast). */
  fmD: number;
  /** PM phase deviation beta_p = kp * Am (default 2.0 rad -> F = 2.0). */
  pmBetaP: number;
}

export interface SchemeComparisonRow {
  id: ComparisonSchemeId;
  name: string;
  btFormula: string;
  btHz: number;
  btMultipleOfW: number;
  efficiencySummary: string;
  etaTonePct: number;
  fomFormula: string;
  fomTheoryLinear: number;
  fomTheoryDb: number;
  fomMeasuredLinear: number | null;
  fomMeasuredDb: number | null;
  snrPreTheoryDb: number;
  snrPostTheoryDb: number;
  snrPostMeasuredDb: number | null;
  detectorAndComplexity: string;
  complexityTier: 'low' | 'medium' | 'high';
  constantEnvelope: boolean;
  hasThreshold: boolean;
  shannonCapacityBps: number;
  shannonSpectralEffBpsPerHz: number;
}

export interface SchemeComparisonSnapshot {
  params: SchemeComparisonParams;
  rows: SchemeComparisonRow[];
  basebandShannonBps: number;
  basebandSpectralEffBpsPerHz: number;
}

export function createDefaultSchemeComparisonParams(): SchemeComparisonParams {
  return {
    wHz: 5000,
    snrRefDb: 22,
    amMu: 1.0,
    vsbVestigeRatio: 0.25,
    fmD: 2.0,
    pmBetaP: 2.0,
  };
}

/**
 * Exact Shannon-Hartley channel capacity: C = B * log2(1 + SNR_linear).
 */
export function computeShannonCapacity(
  bandwidthHz: number,
  snrDb: number,
): {
  bandwidthHz: number;
  snrDb: number;
  snrLinear: number;
  capacityBps: number;
  spectralEfficiencyBpsPerHz: number;
} {
  const b = Math.max(1, bandwidthHz);
  const snrLinear = dbToPowerRatio(snrDb);
  const spectralEfficiencyBpsPerHz = Math.log2(1 + Math.max(0, snrLinear));
  return {
    bandwidthHz: b,
    snrDb,
    snrLinear,
    capacityBps: b * spectralEfficiencyBpsPerHz,
    spectralEfficiencyBpsPerHz,
  };
}

/**
 * Build the 6-scheme ECEG-3174 comparison matrix at equal P_R, N0, W in ideal AWGN,
 * combining exact course closed-form formulas with live measured values from SNR Explorer.
 */
export function buildSchemeComparison(
  params: SchemeComparisonParams,
): SchemeComparisonSnapshot {
  const wHz = Math.max(100, params.wHz);
  const mu = Math.max(0.1, Math.min(1.0, params.amMu));
  const vsbRatio = Math.max(0.1, Math.min(0.35, params.vsbVestigeRatio));
  const fmD = Math.max(0.5, Math.min(10, params.fmD));
  const pmBeta = Math.max(0.5, Math.min(10, params.pmBetaP));

  // Measure AM, DSB-SC, SSB, FM, PM live via SNR Explorer (clamped to valid sim D/kp)
  const simD = Math.min(4.0, fmD);
  const simKp = Math.min(4.0, pmBeta);
  const simSnap = evaluateAllSchemesSnr({
    snrRefDb: Math.max(-5, Math.min(40, params.snrRefDb)),
    amMu: mu,
    fmDeviationRatioD: simD,
    pmKpRadPerV: simKp,
    numSamples: 16384,
    fsHz: 65536,
    fmToneHz: 512,
    wHz: 1024,
    seed: 3070,
  });

  const basebandCap = computeShannonCapacity(wHz, params.snrRefDb);

  const amEtaLin = (mu * mu) / (2 + mu * mu);
  const amFomLin = amEtaLin; // tone Pn = 0.5 -> mu^2*Pn / (1 + mu^2*Pn) = mu^2 / (2 + mu^2)
  const fmFomLin = 1.5 * fmD * fmD; // tone Pm/max|m|^2 = 0.5 -> 3*D^2*0.5 = 1.5*D^2
  const pmFomLin = 0.5 * pmBeta * pmBeta; // tone Pm = 0.5 -> kp^2 * Pm = 0.5 * beta_p^2

  // Extrapolate measured FM/PM FOM smoothly if user enters D > 4 or beta_p > 4
  const fmMeasuredFomDb =
    simSnap.byId.fm.fomMeasuredDb + 20 * Math.log10(fmD / simD);
  const pmMeasuredFomDb =
    simSnap.byId.pm.fomMeasuredDb + 20 * Math.log10(pmBeta / simKp);

  const makeRow = (
    id: ComparisonSchemeId,
    name: string,
    btFormula: string,
    btMultipleOfW: number,
    efficiencySummary: string,
    etaTonePct: number,
    fomFormula: string,
    fomTheoryLinear: number,
    fomMeasuredDb: number | null,
    snrPostMeasuredDb: number | null,
    detectorAndComplexity: string,
    complexityTier: 'low' | 'medium' | 'high',
    constantEnvelope: boolean,
    hasThreshold: boolean,
  ): SchemeComparisonRow => {
    const btHz = btMultipleOfW * wHz;
    const snrPreTheoryDb = params.snrRefDb - 10 * Math.log10(btMultipleOfW);
    const fomTheoryDb = powerRatioToDb(fomTheoryLinear, -100);
    const snrPostTheoryDb = params.snrRefDb + fomTheoryDb;
    const cap = computeShannonCapacity(btHz, snrPreTheoryDb);
    return {
      id,
      name,
      btFormula,
      btHz,
      btMultipleOfW,
      efficiencySummary,
      etaTonePct,
      fomFormula,
      fomTheoryLinear,
      fomTheoryDb,
      fomMeasuredLinear: fomMeasuredDb !== null ? dbToPowerRatio(fomMeasuredDb) : null,
      fomMeasuredDb,
      snrPreTheoryDb,
      snrPostTheoryDb,
      snrPostMeasuredDb,
      detectorAndComplexity,
      complexityTier,
      constantEnvelope,
      hasThreshold,
      shannonCapacityBps: cap.capacityBps,
      shannonSpectralEffBpsPerHz: cap.spectralEfficiencyBpsPerHz,
    };
  };

  const rows: SchemeComparisonRow[] = [
    makeRow(
      'am',
      'AM (Conventional)',
      'B_T = 2W',
      2.0,
      `eta <= 33.3% (tone), < 10% speech (now ${(amEtaLin * 100).toFixed(1)}%)`,
      amEtaLin * 100,
      'F = mu^2*Pn/(1+mu^2*Pn) <= 1/3',
      amFomLin,
      simSnap.byId.am.fomMeasuredDb,
      simSnap.byId.am.snrPostMeasuredDb + (params.snrRefDb - simSnap.params.snrRefDb),
      'Envelope detector (diode + RC), simple & low cost',
      'low',
      false,
      true,
    ),
    makeRow(
      'dsb_sc',
      'DSB-SC',
      'B_T = 2W',
      2.0,
      'High efficiency (100% power in sidebands, no carrier)',
      100.0,
      'F = 1 (0 dB)',
      1.0,
      simSnap.byId.dsb_sc.fomMeasuredDb,
      simSnap.byId.dsb_sc.snrPostMeasuredDb + (params.snrRefDb - simSnap.params.snrRefDb),
      'Coherent detection + carrier recovery (Squaring / Costas loop)',
      'high',
      false,
      false,
    ),
    makeRow(
      'ssb',
      'SSB',
      'B_T = W',
      1.0,
      'High efficiency (100% sideband, half BW of DSB)',
      100.0,
      'F = 1 (0 dB; +3 dB SNR_pre)',
      1.0,
      simSnap.byId.ssb.fomMeasuredDb,
      simSnap.byId.ssb.snrPostMeasuredDb + (params.snrRefDb - simSnap.params.snrRefDb),
      'Coherent detection with accurate LO (tight frequency stability)',
      'high',
      false,
      false,
    ),
    makeRow(
      'vsb',
      'VSB',
      `B_T ~ ${(1 + vsbRatio).toFixed(2)}W (1.1-1.25W)`,
      1 + vsbRatio,
      'High (suppressed carrier) or moderate with carrier (TV)',
      100.0,
      'F ~ 1 (coherent) / < 1/3 (+carrier)',
      1.0,
      null,
      null,
      'Coherent detector, or envelope detector when carrier added',
      'medium',
      false,
      false,
    ),
    makeRow(
      'fm',
      'FM',
      'B_T = 2(D + 1)W',
      2 * (fmD + 1),
      'Constant envelope -> efficient nonlinear (Class-C) PA',
      100.0,
      `F = 3*D^2*Pm/max|m|^2 (tone 1.5*D^2 = ${fmFomLin.toFixed(1)})`,
      fmFomLin,
      fmMeasuredFomDb,
      simSnap.byId.fm.snrPostMeasuredDb +
        (params.snrRefDb - simSnap.params.snrRefDb) +
        20 * Math.log10(fmD / simD),
      'Limiter + discriminator or PLL; needs above-threshold SNR_pre >= 10 dB',
      'medium',
      true,
      true,
    ),
    makeRow(
      'pm',
      'PM',
      'B_T = 2(beta_p + 1)W',
      2 * (pmBeta + 1),
      'Constant envelope -> efficient nonlinear PA',
      100.0,
      `F = kp^2*Pm (tone 0.5*beta_p^2 = ${pmFomLin.toFixed(1)})`,
      pmFomLin,
      pmMeasuredFomDb,
      simSnap.byId.pm.snrPostMeasuredDb +
        (params.snrRefDb - simSnap.params.snrRefDb) +
        20 * Math.log10(pmBeta / simKp),
      'Limiter + phase detector / discriminator+integrator; above-threshold',
      'medium',
      true,
      true,
    ),
  ];

  return {
    params,
    rows,
    basebandShannonBps: basebandCap.capacityBps,
    basebandSpectralEffBpsPerHz: basebandCap.spectralEfficiencyBpsPerHz,
  };
}

// ---------------------------------------------------------------------------
// "Choose a Scheme" Interactive Helper
// ---------------------------------------------------------------------------

export type PowerEfficiencyNeed = 'low' | 'medium' | 'high';
export type ComplexityBudget = 'simple_envelope' | 'moderate_fm' | 'coherent_lo';

export interface SchemeSelectorCriteria {
  wHz: number;
  availableBwHz: number;
  linkSnrRefDb: number;
  requiredPostSnrDb: number;
  powerEfficiencyNeed: PowerEfficiencyNeed;
  complexityBudget: ComplexityBudget;
}

export interface SchemeRecommendation {
  id: ComparisonSchemeId;
  name: string;
  fit: 'RECOMMENDED' | 'POSSIBLE' | 'NOT_FIT';
  bwRequiredHz: number;
  predictedPostSnrDb: number;
  predictedPreSnrDb: number;
  reasons: string[];
  blockers: string[];
}

export function recommendSchemes(
  criteria: SchemeSelectorCriteria,
): SchemeRecommendation[] {
  const wHz = Math.max(100, criteria.wHz);
  const availBw = Math.max(100, criteria.availableBwHz);
  const refDb = criteria.linkSnrRefDb;
  const reqDb = criteria.requiredPostSnrDb;

  // Choose feasible FM D and PM beta_p that fit inside available bandwidth if possible
  const maxDFromBw = Math.max(0.5, availBw / (2 * wHz) - 1);
  const fmD = Math.min(5.0, Math.max(0.5, maxDFromBw));
  const pmBeta = Math.min(5.0, Math.max(0.5, maxDFromBw));

  const candidates: Array<{
    id: ComparisonSchemeId;
    name: string;
    bwRequiredHz: number;
    fomDb: number;
    complexityTier: 'low' | 'medium' | 'high';
    highPowerEff: boolean;
    hasThreshold: boolean;
    thresholdKneeDb: number;
    note: string;
  }> = [
    {
      id: 'am',
      name: 'AM (Conventional)',
      bwRequiredHz: 2 * wHz,
      fomDb: 10 * Math.log10(1 / 3), // -4.77 dB (best-case tone mu=1)
      complexityTier: 'low',
      highPowerEff: false,
      hasThreshold: true,
      thresholdKneeDb: 10,
      note: 'Simplest envelope receiver, but wastes >= 67% power in carrier (F <= 1/3).',
    },
    {
      id: 'dsb_sc',
      name: 'DSB-SC',
      bwRequiredHz: 2 * wHz,
      fomDb: 0,
      complexityTier: 'high',
      highPowerEff: true,
      hasThreshold: false,
      thresholdKneeDb: -999,
      note: 'High power efficiency (F = 1) and no threshold, but uses 2W and needs carrier recovery.',
    },
    {
      id: 'ssb',
      name: 'SSB',
      bwRequiredHz: wHz,
      fomDb: 0,
      complexityTier: 'high',
      highPowerEff: true,
      hasThreshold: false,
      thresholdKneeDb: -999,
      note: 'Minimum bandwidth (B_T = W), F = 1, +3 dB higher pre-detection SNR, no threshold; requires stable LO.',
    },
    {
      id: 'vsb',
      name: 'VSB',
      bwRequiredHz: 1.25 * wHz,
      fomDb: 0,
      complexityTier: 'medium',
      highPowerEff: true,
      hasThreshold: false,
      thresholdKneeDb: -999,
      note: 'Near-SSB bandwidth (~1.1-1.25W) while preserving DC/low-frequency components (video/data).',
    },
    {
      id: 'fm',
      name: `FM (D = ${fmD.toFixed(2)})`,
      bwRequiredHz: 2 * (fmD + 1) * wHz,
      fomDb: 10 * Math.log10(1.5 * fmD * fmD),
      complexityTier: 'medium',
      highPowerEff: true,
      hasThreshold: true,
      thresholdKneeDb: 10,
      note: `Trades bandwidth (B_T = ${((2 * (fmD + 1) * wHz) / 1000).toFixed(1)} kHz) for +${(10 * Math.log10(1.5 * fmD * fmD)).toFixed(1)} dB SNR gain (constant envelope).`,
    },
    {
      id: 'pm',
      name: `PM (beta_p = ${pmBeta.toFixed(2)})`,
      bwRequiredHz: 2 * (pmBeta + 1) * wHz,
      fomDb: 10 * Math.log10(0.5 * pmBeta * pmBeta),
      complexityTier: 'medium',
      highPowerEff: true,
      hasThreshold: true,
      thresholdKneeDb: 10,
      note: `Constant-envelope angle modulation with flat output noise PSD (F = 0.5*beta_p^2).`,
    },
  ];

  const complexityRank = { low: 1, medium: 2, high: 3 } as const;
  const budgetRank =
    criteria.complexityBudget === 'simple_envelope'
      ? 1
      : criteria.complexityBudget === 'moderate_fm'
        ? 2
        : 3;

  return candidates
    .map((c) => {
      const reasons: string[] = [];
      const blockers: string[] = [];

      const btMultiple = c.bwRequiredHz / wHz;
      const preSnrDb = refDb - 10 * Math.log10(btMultiple);
      const postSnrDb = refDb + c.fomDb;

      if (c.bwRequiredHz <= availBw + 1e-6) {
        reasons.push(
          `Fits bandwidth: needs ${(c.bwRequiredHz / 1000).toFixed(1)} kHz <= ${(availBw / 1000).toFixed(1)} kHz.`,
        );
      } else {
        blockers.push(
          `Exceeds available bandwidth: needs ${(c.bwRequiredHz / 1000).toFixed(1)} kHz > ${(availBw / 1000).toFixed(1)} kHz.`,
        );
      }

      if (c.hasThreshold && preSnrDb < c.thresholdKneeDb) {
        blockers.push(
          `Below ${c.thresholdKneeDb} dB threshold (SNR_pre = ${preSnrDb.toFixed(1)} dB): nonlinear collapse expected.`,
        );
      } else if (postSnrDb >= reqDb - 0.05) {
        reasons.push(
          `Meets post-detection SNR: ${postSnrDb.toFixed(1)} dB >= ${reqDb.toFixed(1)} dB required.`,
        );
      } else {
        blockers.push(
          `Short on post-detection SNR: ${postSnrDb.toFixed(1)} dB < ${reqDb.toFixed(1)} dB required.`,
        );
      }

      if (criteria.powerEfficiencyNeed === 'high' && !c.highPowerEff) {
        blockers.push('Low power efficiency (carrier wastes >= 67% TX power; < 10% on speech).');
      } else if (c.highPowerEff) {
        reasons.push('High TX power efficiency (no wasted carrier / constant envelope).');
      }

      if (complexityRank[c.complexityTier] > budgetRank) {
        blockers.push(`Exceeds receiver complexity budget (${c.complexityTier} vs ${criteria.complexityBudget}).`);
      } else {
        reasons.push(`Within receiver complexity budget (${c.complexityTier}).`);
      }

      reasons.push(c.note);

      const fit: SchemeRecommendation['fit'] =
        blockers.length === 0
          ? 'RECOMMENDED'
          : blockers.length === 1 && !blockers[0].startsWith('Exceeds available bandwidth')
            ? 'POSSIBLE'
            : 'NOT_FIT';

      return {
        id: c.id,
        name: c.name,
        fit,
        bwRequiredHz: c.bwRequiredHz,
        predictedPostSnrDb: postSnrDb,
        predictedPreSnrDb: preSnrDb,
        reasons,
        blockers,
      };
    })
    .sort((a, b) => {
      const order = { RECOMMENDED: 0, POSSIBLE: 1, NOT_FIT: 2 };
      if (order[a.fit] !== order[b.fit]) return order[a.fit] - order[b.fit];
      return b.predictedPostSnrDb - a.predictedPostSnrDb;
    });
}

// ---------------------------------------------------------------------------
// 6 Course System Presets (Exact Course Numbers, Scaled Simulation Mapping)
// ---------------------------------------------------------------------------

export type CoursePresetId =
  | 'mw_am_r13'
  | 'mw_am_r2'
  | 'aviation_vhf_25'
  | 'aviation_vhf_833'
  | 'hf_ssb_voice'
  | 'fm_broadcast'
  | 'two_way_fm_125'
  | 'two_way_fm_25'
  | 'ntsc_vsb';

export interface CourseSystemPreset {
  id: CoursePresetId;
  groupIndex: number;
  title: string;
  variantLabel: string;
  bandLabel: string;
  channelSpacingLabel: string;
  courseSummary: string;
  scheme: UnifiedTxScheme;
  // Real-world course specifications
  fcRealHz: number;
  wRealHz: number;
  channelBwRealHz: number;
  btRealHz: number;
  ifRealHz: number | null;
  dfRealHz: number | null;
  dRatio: number | null;
  vestigeRealHz: number | null;
  // Scaled simulation parameters loaded into Modulation Lab
  carrierScaleFactor: number;
  basebandScaleFactor: number;
  scaleNote: string;
  sim: {
    fcHz: number;
    f1Hz: number;
    ampV: number;
    acV: number;
    amMu: number;
    kfHzPerV: number;
    kpRadPerV: number;
    vsbVestigeHz: number;
    ssbSideband: 'usb' | 'lsb';
    rxType: 'envelope' | 'coherent';
    angleRxMode: 'slope_diff' | 'pll_fm' | 'pm_chain';
    realWorldFcLabel: string;
  };
}

export const COURSE_SYSTEM_PRESETS: CourseSystemPreset[] = [
  {
    id: 'mw_am_r13',
    groupIndex: 1,
    title: 'MW AM Broadcast',
    variantLabel: 'Regions 1 & 3 (9 kHz)',
    bandLabel: '531-1602 kHz (Regions 1 & 3)',
    channelSpacingLabel: '9 kHz spacing',
    courseSummary: 'Conventional AM, 531-1602 kHz (9 kHz spacing, W = 4.5 kHz, B_T = 9 kHz), superhet IF = 455 kHz.',
    scheme: 'am',
    fcRealHz: 999_000,
    wRealHz: 4_500,
    channelBwRealHz: 9_000,
    btRealHz: 9_000,
    ifRealHz: 455_000,
    dfRealHz: null,
    dRatio: null,
    vestigeRealHz: null,
    carrierScaleFactor: 20,
    basebandScaleFactor: 1,
    scaleNote: 'Carrier scaled 1/20x (999 kHz real -> 49.95 kHz sim); audio baseband 1:1 (fm = 2.0 kHz inside W = 4.5 kHz).',
    sim: {
      fcHz: 50_000,
      f1Hz: 2_000,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.7,
      kfHzPerV: 5000,
      kpRadPerV: 2.0,
      vsbVestigeHz: 500,
      ssbSideband: 'usb',
      rxType: 'envelope',
      angleRxMode: 'slope_diff',
      realWorldFcLabel: '999 kHz (MW R1/R3)',
    },
  },
  {
    id: 'mw_am_r2',
    groupIndex: 1,
    title: 'MW AM Broadcast',
    variantLabel: 'Region 2 (10 kHz)',
    bandLabel: '530-1700 kHz (Region 2)',
    channelSpacingLabel: '10 kHz spacing',
    courseSummary: 'Conventional AM, 530-1700 kHz (10 kHz spacing, W = 5 kHz, B_T = 10 kHz), superhet IF = 455 kHz.',
    scheme: 'am',
    fcRealHz: 1_000_000,
    wRealHz: 5_000,
    channelBwRealHz: 10_000,
    btRealHz: 10_000,
    ifRealHz: 455_000,
    dfRealHz: null,
    dRatio: null,
    vestigeRealHz: null,
    carrierScaleFactor: 20,
    basebandScaleFactor: 1,
    scaleNote: 'Carrier scaled 1/20x (1000 kHz real -> 50.0 kHz sim); audio baseband 1:1 (fm = 2.5 kHz inside W = 5 kHz).',
    sim: {
      fcHz: 50_000,
      f1Hz: 2_500,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.7,
      kfHzPerV: 5000,
      kpRadPerV: 2.0,
      vsbVestigeHz: 500,
      ssbSideband: 'usb',
      rxType: 'envelope',
      angleRxMode: 'slope_diff',
      realWorldFcLabel: '1000 kHz (MW R2)',
    },
  },
  {
    id: 'aviation_vhf_25',
    groupIndex: 2,
    title: 'Aviation VHF AM',
    variantLabel: '25 kHz channel',
    bandLabel: '118-137 MHz (VHF Airband)',
    channelSpacingLabel: '25 kHz (also 8.33 kHz)',
    courseSummary: 'Conventional AM chosen so simultaneous transmissions sum rather than capture; 118-137 MHz, 25 kHz channels (W = 3 kHz, B_T = 6 kHz).',
    scheme: 'am',
    fcRealHz: 125_000_000,
    wRealHz: 3_000,
    channelBwRealHz: 25_000,
    btRealHz: 6_000,
    ifRealHz: 10_700_000,
    dfRealHz: null,
    dRatio: null,
    vestigeRealHz: null,
    carrierScaleFactor: 2000,
    basebandScaleFactor: 1,
    scaleNote: 'Carrier scaled 1/2000x (125.0 MHz real -> 62.5 kHz sim); voice baseband 1:1 (fm = 1.5 kHz inside W = 3 kHz).',
    sim: {
      fcHz: 62_500,
      f1Hz: 1_500,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.8,
      kfHzPerV: 5000,
      kpRadPerV: 2.0,
      vsbVestigeHz: 500,
      ssbSideband: 'usb',
      rxType: 'envelope',
      angleRxMode: 'slope_diff',
      realWorldFcLabel: '125.0 MHz (Airband 25 kHz)',
    },
  },
  {
    id: 'aviation_vhf_833',
    groupIndex: 2,
    title: 'Aviation VHF AM',
    variantLabel: '8.33 kHz channel',
    bandLabel: '118-137 MHz (VHF Airband)',
    channelSpacingLabel: '8.33 kHz narrow spacing',
    courseSummary: 'Narrow-spaced European VHF Airband (118-137 MHz, 8.33 kHz channels, conventional AM voice W = 3 kHz, B_T = 6 kHz).',
    scheme: 'am',
    fcRealHz: 121_500_000,
    wRealHz: 3_000,
    channelBwRealHz: 8_330,
    btRealHz: 6_000,
    ifRealHz: 10_700_000,
    dfRealHz: null,
    dRatio: null,
    vestigeRealHz: null,
    carrierScaleFactor: 2000,
    basebandScaleFactor: 1,
    scaleNote: 'Carrier scaled 1/2000x (121.5 MHz real -> 60.75 kHz sim); voice baseband 1:1 (fm = 1.5 kHz inside W = 3 kHz).',
    sim: {
      fcHz: 60_750,
      f1Hz: 1_500,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.8,
      kfHzPerV: 5000,
      kpRadPerV: 2.0,
      vsbVestigeHz: 500,
      ssbSideband: 'usb',
      rxType: 'envelope',
      angleRxMode: 'slope_diff',
      realWorldFcLabel: '121.5 MHz (Airband 8.33 kHz)',
    },
  },
  {
    id: 'hf_ssb_voice',
    groupIndex: 3,
    title: 'HF SSB Voice',
    variantLabel: '3 kHz USB',
    bandLabel: '2.3-26 MHz (Short-Wave HF)',
    channelSpacingLabel: '~3 kHz channel',
    courseSummary: 'Short-wave HF 2.3-26 MHz, single sideband voice B_T = W = 3 kHz, coherent detection (maximum spectral & power efficiency).',
    scheme: 'ssb',
    fcRealHz: 14_200_000,
    wRealHz: 3_000,
    channelBwRealHz: 3_000,
    btRealHz: 3_000,
    ifRealHz: 455_000,
    dfRealHz: null,
    dRatio: null,
    vestigeRealHz: null,
    carrierScaleFactor: 500,
    basebandScaleFactor: 1,
    scaleNote: 'Carrier scaled 1/500x (14.2 MHz real -> 28.4 kHz sim); voice baseband 1:1 (fm = 1.5 kHz inside W = 3 kHz).',
    sim: {
      fcHz: 28_400,
      f1Hz: 1_500,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.7,
      kfHzPerV: 5000,
      kpRadPerV: 2.0,
      vsbVestigeHz: 500,
      ssbSideband: 'usb',
      rxType: 'coherent',
      angleRxMode: 'slope_diff',
      realWorldFcLabel: '14.2 MHz (HF SSB)',
    },
  },
  {
    id: 'fm_broadcast',
    groupIndex: 4,
    title: 'FM Broadcast',
    variantLabel: 'D = 5 (180 kHz / 200 kHz)',
    bandLabel: '87.5-108.5 MHz',
    channelSpacingLabel: '200 kHz spacing (10 kHz guard/side)',
    courseSummary: 'Commercial FM broadcast: 87.5-108.5 MHz, 200 kHz channel, Df = 75 kHz, W = 15 kHz, D = 5, B_T = 180 kHz, IF = 10.7 MHz.',
    scheme: 'fm',
    fcRealHz: 96_000_000,
    wRealHz: 15_000,
    channelBwRealHz: 200_000,
    btRealHz: 180_000,
    ifRealHz: 10_700_000,
    dfRealHz: 75_000,
    dRatio: 5.0,
    vestigeRealHz: null,
    carrierScaleFactor: 1000,
    basebandScaleFactor: 10,
    scaleNote: 'Carrier scaled 1/1000x (96.0 MHz -> 96.0 kHz sim); baseband & Df scaled 1/10x (W = 1.5 kHz, Df = 7.5 kHz -> exact D = 5.0, B_T_sim = 18.0 kHz).',
    sim: {
      fcHz: 96_000,
      f1Hz: 1_500,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.7,
      kfHzPerV: 7_500,
      kpRadPerV: 5.0,
      vsbVestigeHz: 500,
      ssbSideband: 'usb',
      rxType: 'envelope',
      angleRxMode: 'pll_fm',
      realWorldFcLabel: '96.0 MHz (FM Broadcast)',
    },
  },
  {
    id: 'two_way_fm_125',
    groupIndex: 5,
    title: 'Two-Way FM',
    variantLabel: '12.5 kHz channel',
    bandLabel: 'VHF/UHF LMR (12.5 kHz narrow)',
    channelSpacingLabel: '12.5 kHz channel',
    courseSummary: 'Two-way narrowband FM radio: Df = 2.5 kHz, W = 3 kHz, D = 0.83, Carson B_T = 2*(2.5 + 3) = 11 kHz inside 12.5 kHz channel.',
    scheme: 'fm',
    fcRealHz: 150_000_000,
    wRealHz: 3_000,
    channelBwRealHz: 12_500,
    btRealHz: 11_000,
    ifRealHz: 10_700_000,
    dfRealHz: 2_500,
    dRatio: 2.5 / 3.0,
    vestigeRealHz: null,
    carrierScaleFactor: 2500,
    basebandScaleFactor: 1,
    scaleNote: 'Carrier scaled 1/2500x (150.0 MHz -> 60.0 kHz sim); baseband 1:1 (W = 3 kHz, Df = 2.5 kHz -> exact D = 0.83, B_T = 11 kHz).',
    sim: {
      fcHz: 60_000,
      f1Hz: 3_000,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.7,
      kfHzPerV: 2_500,
      kpRadPerV: 0.833,
      vsbVestigeHz: 500,
      ssbSideband: 'usb',
      rxType: 'envelope',
      angleRxMode: 'slope_diff',
      realWorldFcLabel: '150.0 MHz (2-Way FM 12.5 kHz)',
    },
  },
  {
    id: 'two_way_fm_25',
    groupIndex: 5,
    title: 'Two-Way FM',
    variantLabel: '25 kHz channel',
    bandLabel: 'VHF/UHF LMR (25 kHz wide)',
    channelSpacingLabel: '25 kHz channel',
    courseSummary: 'Two-way standard FM radio: Df = 5 kHz, W = 3 kHz, D = 1.67, Carson B_T = 2*(5 + 3) = 16 kHz inside 25 kHz channel.',
    scheme: 'fm',
    fcRealHz: 150_000_000,
    wRealHz: 3_000,
    channelBwRealHz: 25_000,
    btRealHz: 16_000,
    ifRealHz: 10_700_000,
    dfRealHz: 5_000,
    dRatio: 5.0 / 3.0,
    vestigeRealHz: null,
    carrierScaleFactor: 2500,
    basebandScaleFactor: 1,
    scaleNote: 'Carrier scaled 1/2500x (150.0 MHz -> 60.0 kHz sim); baseband 1:1 (W = 3 kHz, Df = 5.0 kHz -> exact D = 1.67, B_T = 16 kHz).',
    sim: {
      fcHz: 60_000,
      f1Hz: 3_000,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.7,
      kfHzPerV: 5_000,
      kpRadPerV: 1.667,
      vsbVestigeHz: 500,
      ssbSideband: 'usb',
      rxType: 'envelope',
      angleRxMode: 'slope_diff',
      realWorldFcLabel: '150.0 MHz (2-Way FM 25 kHz)',
    },
  },
  {
    id: 'ntsc_vsb',
    groupIndex: 6,
    title: 'NTSC VSB Television',
    variantLabel: '6 MHz channel (vs 9 MHz DSB)',
    bandLabel: '54-216 MHz (VHF TV, Ch 2 = 55.25 MHz)',
    channelSpacingLabel: '6 MHz channel (DSB would need 9 MHz)',
    courseSummary: 'Analog NTSC TV: video W = 4.2 MHz, vestige fv = 1.25 MHz, VSB B_T = 5.45 MHz inside 6 MHz channel (DSB would need 9 MHz).',
    scheme: 'vsb',
    fcRealHz: 55_250_000,
    wRealHz: 4_200_000,
    channelBwRealHz: 6_000_000,
    btRealHz: 5_450_000,
    ifRealHz: 45_750_000,
    dfRealHz: null,
    dRatio: null,
    vestigeRealHz: 1_250_000,
    carrierScaleFactor: 1000,
    basebandScaleFactor: 1000,
    scaleNote: 'Uniform 1/1000x scale across BOTH carrier & video baseband (55.25 MHz -> 55.25 kHz; W 4.2 MHz -> 4.2 kHz; fv 1.25 MHz -> 1.25 kHz; 6 MHz ch -> 6 kHz).',
    sim: {
      fcHz: 55_250,
      f1Hz: 4_200,
      ampV: 1.0,
      acV: 2.0,
      amMu: 0.7,
      kfHzPerV: 5000,
      kpRadPerV: 2.0,
      vsbVestigeHz: 1_250,
      ssbSideband: 'usb',
      rxType: 'coherent',
      angleRxMode: 'slope_diff',
      realWorldFcLabel: '55.25 MHz (NTSC Ch 2 VSB)',
    },
  },
];

export function getCoursePresetById(id: CoursePresetId): CourseSystemPreset {
  const found = COURSE_SYSTEM_PRESETS.find((p) => p.id === id);
  return found ?? COURSE_SYSTEM_PRESETS[0];
}
