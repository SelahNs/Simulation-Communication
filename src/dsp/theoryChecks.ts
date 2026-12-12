/**
 * Executable Theory Check suite for ECEG-3174 Step 1.
 * Every row computes actual values from pure /src/dsp functions (never hardcoded)
 * and compares against Master Context Part 3 expectations (1% closed-form, 3% simulation).
 */

import {
  applyLimiterAndBpf,
  demodulatePllFm,
  demodulatePmChain,
  demodulateSlopeDiscriminator,
} from './angleDemodulators';
import {
  compareZeroCrossingsAmVsAngle,
  evaluateAngleNonlinearity,
  evaluateConstantPowerSweep,
  kfToHzPerV,
  modulateAngle,
  verifyFmPmDuality,
} from './angleModulators';
import {
  analyzeMultitoneB6,
  besselJ,
  computeBesselSpectrum,
  computeCarsonBandwidth,
  computeFmBroadcastEfficiency,
  computeFmVsPmBandwidthSweep,
  computeN98Table,
  findJ0Zeros,
} from './besselBandwidth';
import {
  ARMSTRONG_B8_PRESET,
  designArmstrongTransmitter,
  phaseNoiseIncreaseDb,
  simulateArmstrongMultiplierAndMixer,
  simulatePhaseNoiseMultiplication,
} from './fmGeneration';
import {
  computeN10Design,
  EMPHASIS_PRESETS,
  N10_DEFAULT_INPUT,
  simulatePreDeEmphasis,
  theoreticalDeEmphasisGain,
} from './emphasis';
import {
  evaluateDeviationDoublingTradeoff,
  evaluateN11Scenario,
  measureAngleOutputNoisePsd,
  N11_DEFAULT_SCENARIO,
  simulateFmClickDemo,
} from './fmNoise';
import {
  evaluateFriisCascade,
  evaluateLinkBudgetScenario,
  FRIIS_PRESETS,
  LINK_BUDGET_PRESETS,
} from './linkBudget';
import {
  createDefaultReceiverChainParams,
  evaluateReceiverChain,
} from './receiverChain';
import {
  buildSchemeComparison,
  computeShannonCapacity,
  COURSE_SYSTEM_PRESETS,
  createDefaultSchemeComparisonParams,
  getCoursePresetById,
  recommendSchemes,
} from './schemeComparison';
import { evaluateAllSchemesSnr, evaluateSingleSchemeSnr } from './snrExplorer';
import {
  generateTestPatternFrame,
  processVideoFrameRaster,
  type VideoScheme,
} from './videoRaster';
import {
  KT0_DBM_PER_HZ,
  TOLERANCE_CLOSED_FORM_PCT,
  TOLERANCE_SIMULATION_PCT,
} from './constants';
import { computeSpectrum } from './fft';
import {
  applyRcLowpassFft,
  echoChannelFreqResponse,
  idealLowpassFft,
  rcLowpassFreqResponse,
} from './filters';
import {
  applyChannel,
  coherentPhaseLossStats,
  computeChannelSnrBudget,
  computeLinkBudget,
  createDefaultChannelParams,
  evaluateReceiverSnrBudget,
  freeSpacePathLossDb,
  loFreqErrorStats,
  measureOutputSnr,
  type ChannelTxInfo,
} from './channel';
import {
  computeEnvelopeRcBounds,
  demodulateCoherent,
  demodulateCostasLoop,
  demodulateEnvelope,
  demodulateSquaringLoop,
  type DemodulatorParams,
  type TxDemodMetadata,
} from './demodulators';
import {
  checkVsbSymmetry,
  envelopeExtremaToAmParams,
  measureToneAmplitudeAtFreq,
  modulateAmOrDsbSc,
  modulateSquareLawAm,
  modulateSsb,
  modulateSwitchingAm,
  modulateVsb,
  ssbFilterSharpnessRatio,
  ssbImageRejectionTheoryDb,
  type ModulatorParams,
} from './modulators';
import {
  amplifierStage,
  basebandSavingAnalysis,
  cableLossDb,
  computeSignalStats,
  dbToPowerRatio,
  friisCascadeFromDb,
  nyquistSignallingPulsesPerSec,
  qFunc,
  quarterWaveAntennaM,
  relativeErrorPct,
  shannonCapacityBps,
  superhetFrequencies,
  thermalNoisePowerWatt,
  wattsToDbm,
  wattsToDbw,
} from './math';
import {
  generateGaussianNoise,
  generateRandomPhaseSinusoid,
  generateRectPulse,
  generateSincPulse,
} from './signals';
import {
  autocorrelation,
  measureBasebandBandwidths,
  noiseEquivalentBandwidthHz,
  rectPulseAnalyticalBandwidths,
  welchPsd,
} from './spectral';
import {
  analyticSignal,
  checkBedrosianTheorem,
  checkHilbertOrthogonalityAndEnergy,
  hilbertTransform,
  rayleighEnergyCheck,
  squareWaveFourierCoeff,
  squareWaveFourierStudy,
} from './transforms';
import type { TheoryCheckRow } from './types';

/** F1: Square wave +/-1, 50% duty Fourier series, power fractions, Gibbs overshoot. */
export function runTestF1(): TheoryCheckRow {
  const c0 = squareWaveFourierCoeff(0);
  const c1 = squareWaveFourierCoeff(1);
  const c2 = squareWaveFourierCoeff(2);
  const c3 = squareWaveFourierCoeff(3);
  const study = squareWaveFourierStudy(199, 1000, 200000, 1, 1);
  const pf = study.powerFractionByHarmonic.map((p) => p.fractionPct);
  const expectedPf = [81.057, 90.063, 93.306, 94.96];

  const errC1 = relativeErrorPct(c1, 0.63662);
  const errC3 = relativeErrorPct(c3, -0.21221);
  const errPf = Math.max(...pf.map((v, i) => relativeErrorPct(v, expectedPf[i])));
  const errGibbs = relativeErrorPct(study.gibbsOvershootPct, 8.95);
  const maxErr = Math.max(errC1, errC3, errPf, errGibbs);

  const pass =
    Math.abs(c0) < 1e-12 &&
    Math.abs(c2) < 1e-12 &&
    errC1 < TOLERANCE_CLOSED_FORM_PCT &&
    errC3 < TOLERANCE_CLOSED_FORM_PCT &&
    errPf < TOLERANCE_CLOSED_FORM_PCT &&
    errGibbs < TOLERANCE_SIMULATION_PCT;

  return {
    id: 'F1',
    group: 'F',
    title: 'Square wave (+/-1, 50% duty) c_n, power fractions & Gibbs',
    expected: 'c1=0.6366, c3=-0.2122, c0=c2=0; P(1/3/5/7)=81.1/90.1/93.3/95.0%; Gibbs~8.95%',
    actual: `c1=${c1.toFixed(4)}, c3=${c3.toFixed(4)}, c0=${c0}, c2=${c2}; P=${pf.map((v) => v.toFixed(1)).join('/')}% ; Gibbs=${study.gibbsOvershootPct.toFixed(2)}% (N=199)`,
    diff: `max err ${maxErr.toFixed(2)}%`,
    tolerance: '1% closed-form / 3% Gibbs',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** F2: Rect pulse tau = 1 us bandwidths (FFT at fs >= 100 MS/s AND numerical |X(f)|^2 integration). */
export function runTestF2(): TheoryCheckRow {
  const tauSec = 1e-6;
  // Simulated FFT with fs = 200 MS/s (>= 100 MS/s)
  const fsHz = 200e6;
  const nSamples = 65536;
  const pulse = generateRectPulse(nSamples, fsHz, tauSec, 1);
  const spec = computeSpectrum(pulse.samples, fsHz, {
    windowType: 'rect',
    oneSided: true,
    scaling: 'density',
  });
  const densitySq = new Float64Array(spec.magnitude.length);
  for (let i = 0; i < densitySq.length; i++) {
    densitySq[i] = spec.magnitude[i] * spec.magnitude[i];
  }
  const fftBw = measureBasebandBandwidths(spec.fHz, densitySq, {
    knownTotalOneSidedEnergy: tauSec / 2,
  });
  const numBw = rectPulseAnalyticalBandwidths(tauSec);

  const err3dB = relativeErrorPct(fftBw.bw3dBHz, 443e3);
  const err90 = relativeErrorPct(fftBw.bw90Hz, 849e3);
  const errNull = relativeErrorPct(fftBw.nullToNullHz, 1.0e6);
  const err95 = relativeErrorPct(fftBw.bw95Hz, 2.07e6);
  const err99Num = relativeErrorPct(numBw.bw99Hz, 10.3e6);
  const err99Fft = relativeErrorPct(fftBw.bw99Hz, 10.3e6);

  const maxErr = Math.max(err3dB, err90, errNull, err95, err99Num);
  const pass =
    err3dB <= TOLERANCE_SIMULATION_PCT &&
    err90 <= TOLERANCE_SIMULATION_PCT &&
    errNull <= TOLERANCE_SIMULATION_PCT &&
    err95 <= TOLERANCE_SIMULATION_PCT &&
    err99Num <= TOLERANCE_SIMULATION_PCT;

  return {
    id: 'F2',
    group: 'F',
    title: 'Rect pulse tau = 1 us one-sided bandwidths (FFT & integral)',
    expected: '3dB=443 kHz, 90%=849 kHz, null=1.00 MHz, 95%=2.07 MHz, 99%=10.3 MHz',
    actual: `FFT(200 MS/s): 3dB=${(fftBw.bw3dBHz / 1e3).toFixed(1)} kHz, 90%=${(fftBw.bw90Hz / 1e3).toFixed(1)} kHz, null=${(fftBw.nullToNullHz / 1e6).toFixed(3)} MHz, 95%=${(fftBw.bw95Hz / 1e6).toFixed(2)} MHz, 99%=${(fftBw.bw99Hz / 1e6).toFixed(2)} MHz | Integral 99%=${(numBw.bw99Hz / 1e6).toFixed(2)} MHz`,
    diff: `max err ${maxErr.toFixed(2)}% (FFT 99% diff ${err99Fft.toFixed(2)}%)`,
    tolerance: '3% simulation',
    status: pass ? 'PASS' : 'FAIL',
    methodNote: 'Both simulated FFT (fs=200 MS/s, N=65536) and numerical integral of |tau*sinc(f*tau)|^2 shown per Amendment D.',
  };
}

/** F3: Energy of sinc(2Wt) with W = 1 kHz = 1/(2W) = 0.5 ms (time vs frequency). */
export function runTestF3(): TheoryCheckRow {
  const wHz = 1000;
  const fsHz = 64000;
  const nSamples = 16384; // T = 0.256 s = 512 lobes -> very low truncation error
  const sig = generateSincPulse(nSamples, fsHz, wHz, 1);
  const res = rayleighEnergyCheck(sig.samples, fsHz);
  const expectedE = 1 / (2 * wHz); // 0.0005 V^2 s

  const errTime = relativeErrorPct(res.energyTimeV2s, expectedE);
  const errFreq = relativeErrorPct(res.energyFreqV2s, expectedE);
  const maxErr = Math.max(errTime, errFreq, res.relativeDiffPct);
  const pass = maxErr <= TOLERANCE_CLOSED_FORM_PCT;

  return {
    id: 'F3',
    group: 'F',
    title: 'Rayleigh energy of sinc(2Wt), W = 1 kHz (time vs freq)',
    expected: 'E_time = E_freq = 0.5000 ms (V^2 s)',
    actual: `E_time=${(res.energyTimeV2s * 1e3).toFixed(4)} ms, E_freq=${(res.energyFreqV2s * 1e3).toFixed(4)} ms`,
    diff: `time err ${errTime.toFixed(3)}%, t-vs-f ${res.relativeDiffPct.toFixed(4)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** F4: Echo channel a = 0.5, T0 = 1 us. */
export function runTestF4(): TheoryCheckRow {
  const n = 2001;
  const fHz = new Float64Array(n);
  for (let i = 0; i < n; i++) fHz[i] = (i / (n - 1)) * 4e6; // 0..4 MHz
  const resp = echoChannelFreqResponse(fHz, 0.5, 1e-6);

  let measMax = -Infinity;
  let measMin = Infinity;
  for (let i = 0; i < n; i++) {
    if (resp.mag[i] > measMax) measMax = resp.mag[i];
    if (resp.mag[i] < measMin) measMin = resp.mag[i];
  }
  const measRippleDb = 20 * Math.log10(measMax / measMin);
  const errRipple = relativeErrorPct(measRippleDb, 9.5424);
  const errMax = relativeErrorPct(measMax, 1.5);
  const errMin = relativeErrorPct(measMin, 0.5);
  const errNotch = relativeErrorPct(resp.notchSpacingHz, 1e6);
  const maxErr = Math.max(errRipple, errMax, errMin, errNotch);

  return {
    id: 'F4',
    group: 'F',
    title: 'Echo channel a = 0.5, T0 = 1 us',
    expected: 'max|H|=1.50, min|H|=0.50, ripple=9.54 dB, notch spacing=1.00 MHz',
    actual: `max|H|=${measMax.toFixed(3)}, min|H|=${measMin.toFixed(3)}, ripple=${measRippleDb.toFixed(2)} dB, notch=${(resp.notchSpacingHz / 1e6).toFixed(3)} MHz`,
    diff: `max err ${maxErr.toFixed(3)}%`,
    tolerance: '1%',
    status: maxErr <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/** F5: Hilbert transform properties, analytic signal, envelope, and Bedrosian theorem. */
export function runTestF5(): TheoryCheckRow {
  const n = 4096;
  const fsHz = 65536;
  const f0Hz = 512; // exact bin
  const fcHz = 8192; // exact bin, >> f0
  const cosArr = new Float64Array(n);
  const sinArr = new Float64Array(n);
  const envSig = new Float64Array(n);
  const msg = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    cosArr[i] = Math.cos(2 * Math.PI * f0Hz * t);
    sinArr[i] = Math.sin(2 * Math.PI * f0Hz * t);
    msg[i] = 1 + 0.5 * Math.cos(2 * Math.PI * f0Hz * t);
    envSig[i] = msg[i] * Math.cos(2 * Math.PI * fcHz * t);
  }

  const hCos = hilbertTransform(cosArr);
  const hSin = hilbertTransform(sinArr);
  let errCos = 0;
  let errSin = 0;
  for (let i = 0; i < n; i++) {
    errCos = Math.max(errCos, Math.abs(hCos[i] - sinArr[i]));
    errSin = Math.max(errSin, Math.abs(hSin[i] + cosArr[i]));
  }

  const ortho = checkHilbertOrthogonalityAndEnergy(cosArr);
  const analytic = analyticSignal(envSig);
  let envErrSq = 0;
  let envRefSq = 0;
  for (let i = 0; i < n; i++) {
    const d = analytic.envelope[i] - msg[i];
    envErrSq += d * d;
    envRefSq += msg[i] * msg[i];
  }
  const envRelErr = Math.sqrt(envErrSq / envRefSq);
  const bedrosian = checkBedrosianTheorem(msg, fsHz, fcHz);

  const pass =
    errCos < 1e-10 &&
    errSin < 1e-10 &&
    ortho.doubleHilbertRmsError < 1e-10 &&
    Math.abs(ortho.energyRatio - 1) < 1e-10 &&
    Math.abs(ortho.normalizedInnerProduct) < 1e-10 &&
    analytic.negFreqEnergyRatio < 1e-12 &&
    envRelErr < 1e-6 &&
    bedrosian.relativeRmsError < 1e-6;

  return {
    id: 'F5',
    group: 'F',
    title: 'Hilbert properties, analytic one-sidedness, envelope & Bedrosian',
    expected: 'H{cos}=sin, H{sin}=-cos, H{H{x}}=-x, E ratio=1, <x,x^>=0, negE=0, |x+|=env, Bedrosian=0',
    actual: `errCos=${errCos.toExponential(1)}, E_ratio=${ortho.energyRatio.toFixed(6)}, <x,x^>=${ortho.normalizedInnerProduct.toExponential(1)}, negE=${analytic.negFreqEnergyRatio.toExponential(1)}, envErr=${envRelErr.toExponential(1)}, Bedrosian=${bedrosian.relativeRmsError.toExponential(1)}`,
    diff: `max err ${Math.max(errCos, errSin, envRelErr, bedrosian.relativeRmsError).toExponential(2)}`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** F6: Gaussian N(0, 0.5^2) with >= 1e6 seeded samples, E[X^2] = 1.25 W, random-phase sinusoid R(tau). */
export function runTestF6(): TheoryCheckRow {
  const nSamples = 1_000_000;
  const sigmaV = 0.5;
  const noise = generateGaussianNoise(nSamples, 0, sigmaV, 202601);

  let exceedCount = 0;
  let dcPlusNoiseSqSum = 0;
  for (let i = 0; i < nSamples; i++) {
    const v = noise[i];
    if (v > 1.0) exceedCount++;
    const x = 1.0 + v;
    dcPlusNoiseSqSum += x * x;
  }

  const pMeasured = exceedCount / nSamples;
  const pTheory = qFunc(2); // 0.0227501
  const powerMeasured = dcPlusNoiseSqSum / nSamples;

  // Random-phase sinusoid R(tau) = (A^2/2) * cos(2*pi*f0*tau)
  const fsHz = 16000;
  const f0Hz = 1000;
  const ampV = 2.0;
  const sinSig = generateRandomPhaseSinusoid(8192, fsHz, f0Hz, ampV, 1.2345);
  const ac = autocorrelation(sinSig.samples, fsHz, 32, true);
  let maxAcErr = 0;
  for (let i = 0; i < ac.lagsSec.length; i++) {
    const expectedR = 0.5 * ampV * ampV * Math.cos(2 * Math.PI * f0Hz * ac.lagsSec[i]);
    maxAcErr = Math.max(maxAcErr, Math.abs(ac.rxx[i] - expectedR));
  }

  const errQ = relativeErrorPct(pMeasured, pTheory);
  const errP = relativeErrorPct(powerMeasured, 1.25);
  const errAcPct = (maxAcErr / (0.5 * ampV * ampV)) * 100;
  const maxErr = Math.max(errQ, errP, errAcPct);
  const pass = maxErr <= TOLERANCE_SIMULATION_PCT;

  return {
    id: 'F6',
    group: 'F',
    title: 'Gaussian Q(2) (1e6 samples), DC+noise power, random-phase R(tau)',
    expected: `P(n>1V)=Q(2)=${pTheory.toFixed(4)}, E[X^2]=1.250 W, R(tau)=(A^2/2)cos(2pi f0 tau)`,
    actual: `P(n>1V)=${pMeasured.toFixed(4)} (N=1e6), E[X^2]=${powerMeasured.toFixed(4)} W, max|R_err|=${maxAcErr.toExponential(2)}`,
    diff: `Q err ${errQ.toFixed(2)}%, P err ${errP.toFixed(2)}%, R err ${errAcPct.toFixed(3)}%`,
    tolerance: '3% simulation',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** F7: RC low-pass RC = 1 us: f3dB, B_N = 1/(4RC), kT0*B_N, plus filtered white-noise check. */
export function runTestF7(): TheoryCheckRow {
  const rcSec = 1e-6;
  const nF = 4001;
  const fHz = new Float64Array(nF);
  for (let i = 0; i < nF; i++) fHz[i] = (i / (nF - 1)) * 20e6;
  const resp = rcLowpassFreqResponse(fHz, rcSec);
  const magSq = new Float64Array(nF);
  for (let i = 0; i < nF; i++) magSq[i] = resp.mag[i] * resp.mag[i];
  const bnIntegratedHz = noiseEquivalentBandwidthHz(fHz, magSq, 1);

  const pThermalW = thermalNoisePowerWatt(resp.bnHz);
  const pThermalDbm = wattsToDbm(pThermalW);

  // Measure B_N from filtered white noise: white noise with N0 = 1 W/Hz => variance = fs/2
  const fsSimHz = 40e6; // Nyquist = 20 MHz >> 159 kHz
  const nSim = 262144;
  const sigmaWhite = Math.sqrt(fsSimHz / 2); // N0 = 1 W/Hz (two-sided 0.5 W/Hz)
  const white = generateGaussianNoise(nSim, 0, sigmaWhite, 7771);
  const filtered = applyRcLowpassFft(white, fsSimHz, rcSec);
  const fStats = computeSignalStats(filtered);
  const bnMeasuredHz = fStats.totalPowerWatt; // Since N0 = 1 W/Hz and |H(0)| = 1, P_out = B_N

  const errF3 = relativeErrorPct(resp.f3dBHz, 159.155e3);
  const errBnClosed = relativeErrorPct(resp.bnHz, 250e3);
  const errBnSim = relativeErrorPct(bnMeasuredHz, 250e3);
  const errDbm = Math.abs(pThermalDbm - -120.0);

  const pass =
    errF3 <= TOLERANCE_CLOSED_FORM_PCT &&
    errBnClosed <= TOLERANCE_CLOSED_FORM_PCT &&
    errBnSim <= TOLERANCE_SIMULATION_PCT &&
    errDbm <= 0.1;

  return {
    id: 'F7',
    group: 'F',
    title: 'RC LPF (RC = 1 us): f3dB, B_N, kT0*B_N & filtered noise',
    expected: 'f3dB=159.2 kHz, B_N=250.0 kHz, kT0*B_N=1.00e-15 W (-120.0 dBm)',
    actual: `f3dB=${(resp.f3dBHz / 1e3).toFixed(2)} kHz, B_N=${(resp.bnHz / 1e3).toFixed(1)} kHz (int=${(bnIntegratedHz / 1e3).toFixed(1)} kHz, sim=${(bnMeasuredHz / 1e3).toFixed(1)} kHz), kT0*B_N=${pThermalW.toExponential(2)} W (${pThermalDbm.toFixed(2)} dBm)`,
    diff: `B_N sim err ${errBnSim.toFixed(2)}%, dBm diff ${errDbm.toFixed(3)} dB`,
    tolerance: '1% closed-form / 3% sim',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** F8: dB/noise: Ps = -90 dBm, Pn = -101 dBm => SNR = 11 dB; kT0 = -174 dBm/Hz. */
export function runTestF8(): TheoryCheckRow {
  const snrDb = -90 - -101;
  const kt0ExactDbmPerHz = wattsToDbm(thermalNoisePowerWatt(1));
  const diffKt0 = Math.abs(kt0ExactDbmPerHz - KT0_DBM_PER_HZ);
  const pass = Math.abs(snrDb - 11) < 1e-9 && diffKt0 < 0.05;

  return {
    id: 'F8',
    group: 'F',
    title: 'dB SNR subtraction & thermal floor kT0',
    expected: 'SNR = 11.0 dB; kT0 = -174.0 dBm/Hz',
    actual: `SNR = ${snrDb.toFixed(1)} dB; kT0 = ${kt0ExactDbmPerHz.toFixed(2)} dBm/Hz`,
    diff: `kT0 diff ${diffKt0.toFixed(3)} dB`,
    tolerance: '0.1 dB',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** F9: Friis ordering (LNA first vs Mixer first). */
export function runTestF9(): TheoryCheckRow {
  const lnaFirst = friisCascadeFromDb([
    { gainDb: 20, nfDb: 1 },
    { gainDb: -7, nfDb: 10 },
    { gainDb: 0, nfDb: 15 },
  ]);
  const mixerFirst = friisCascadeFromDb([
    { gainDb: -7, nfDb: 10 },
    { gainDb: 20, nfDb: 1 },
    { gainDb: 0, nfDb: 15 },
  ]);

  const err1 = relativeErrorPct(lnaFirst.fTotalLinear, 2.88);
  const err2 = relativeErrorPct(mixerFirst.fTotalLinear, 12.83);
  const maxErr = Math.max(err1, err2);

  return {
    id: 'F9',
    group: 'F',
    title: 'Friis cascade ordering (LNA first vs Mixer first)',
    expected: 'LNA first: F=2.88 (4.6 dB); Mixer first: F=12.8 (11.1 dB)',
    actual: `LNA first: F=${lnaFirst.fTotalLinear.toFixed(2)} (${lnaFirst.nfTotalDb.toFixed(2)} dB); Mixer first: F=${mixerFirst.fTotalLinear.toFixed(2)} (${mixerFirst.nfTotalDb.toFixed(2)} dB)`,
    diff: `max F err ${maxErr.toFixed(2)}%`,
    tolerance: '1%',
    status: maxErr <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/** F10: Shannon capacity (B=3 kHz, SNR=30 dB) & Nyquist signalling limit. */
export function runTestF10(): TheoryCheckRow {
  const cBps = shannonCapacityBps(3000, dbToPowerRatio(30));
  const nyq = nyquistSignallingPulsesPerSec(3000);
  const errC = relativeErrorPct(cBps, 29901.68);
  const pass = errC <= TOLERANCE_CLOSED_FORM_PCT && nyq === 6000;

  return {
    id: 'F10',
    group: 'F',
    title: 'Shannon-Hartley capacity & Nyquist pulse limit',
    expected: 'C = 29.90 kbit/s; Nyquist = 6000 pulses/s',
    actual: `C = ${(cBps / 1000).toFixed(2)} kbit/s; Nyquist = ${nyq} pulses/s`,
    diff: `C err ${errC.toFixed(3)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** F11: Wi-Fi ch.1 baseband sampling saving. */
export function runTestF11(): TheoryCheckRow {
  const res = basebandSavingAnalysis(2.412e9, 20e6);
  const errFs = relativeErrorPct(res.passbandMinFsHz, 4.844e9);
  const errSave = relativeErrorPct(res.savingFactor, 121.1);
  const pass = errFs < 0.01 && res.complexBasebandFsHz === 20e6 && res.realValuesBasebandPerSec === 40e6 && errSave < 1;

  return {
    id: 'F11',
    group: 'F',
    title: 'Complex baseband sampling saving (Wi-Fi 2.412 GHz, 20 MHz)',
    expected: 'Passband fs > 4.844 GS/s vs 20 MS/s complex (40M real/s), ~121x (~120x)',
    actual: `Passband fs=${(res.passbandMinFsHz / 1e9).toFixed(3)} GS/s vs ${(res.complexBasebandFsHz / 1e6).toFixed(0)} MS/s (${(res.realValuesBasebandPerSec / 1e6).toFixed(0)}M real/s), saving=${res.savingFactor.toFixed(1)}x`,
    diff: `fs err ${errFs.toFixed(3)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A15: Superheterodyne closed-form frequencies and image rejection (per Answer 1). */
export function runTestA15(): TheoryCheckRow {
  const c1 = superhetFrequencies(1000e3, 455e3);
  const c2 = superhetFrequencies(1400e3, 455e3);
  const c3 = superhetFrequencies(700e3, 455e3);
  const relImageDb = 30 - 40; // +30 dB stronger image with 40 dB RF rejection => -10 dB

  const pass =
    c1.fLoHz === 1455e3 &&
    c1.fImageHz === 1910e3 &&
    c2.fLoHz === 1855e3 &&
    c2.fImageHz === 2310e3 &&
    c3.fLoHz === 1155e3 &&
    c3.fImageHz === 1610e3 &&
    relImageDb === -10;

  return {
    id: 'A15',
    group: 'A',
    title: 'Superheterodyne LO, image frequencies (IF = 455 kHz) & rejection',
    expected: '(1000: 1455/1910), (1400: 1855/2310), (700: 1155/1610) kHz; image +30 - 40 = -10 dB',
    actual: `(1000: ${c1.fLoHz / 1e3}/${c1.fImageHz / 1e3}), (1400: ${c2.fLoHz / 1e3}/${c2.fImageHz / 1e3}), (700: ${c3.fLoHz / 1e3}/${c3.fImageHz / 1e3}) kHz; rel image = ${relImageDb} dB`,
    diff: '0.00%',
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
    methodNote: 'Closed-form calculation in Step 1 (interactive superheterodyne tuner UI stays in Step 2).',
  };
}

/** A16: Quarter-wave antenna length L = c / (4*f). */
export function runTestA16(): TheoryCheckRow {
  const l3k = quarterWaveAntennaM(3000);
  const l1M = quarterWaveAntennaM(1e6);
  const l100M = quarterWaveAntennaM(100e6);
  const maxErr = Math.max(
    relativeErrorPct(l3k, 25000),
    relativeErrorPct(l1M, 75),
    relativeErrorPct(l100M, 0.75),
  );

  return {
    id: 'A16',
    group: 'A',
    title: 'Quarter-wave antenna length c / (4f)',
    expected: '3 kHz -> 25 km; 1 MHz -> 75 m; 100 MHz -> 0.75 m',
    actual: `3 kHz -> ${(l3k / 1000).toFixed(2)} km; 1 MHz -> ${l1M.toFixed(2)} m; 100 MHz -> ${l100M.toFixed(2)} m`,
    diff: `max err ${maxErr.toFixed(3)}%`,
    tolerance: '1%',
    status: maxErr <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/** N1: Thermal noise power at 290 K (with user correction: 200 kHz expected -120.97 dBm, -121.0 +/- 0.1). */
export function runTestN1(): TheoryCheckRow {
  const p15k = thermalNoisePowerWatt(15000);
  const dbm15k = wattsToDbm(p15k);
  const p200k = thermalNoisePowerWatt(200000);
  const dbm200k = wattsToDbm(p200k);
  const kt0W = thermalNoisePowerWatt(1);
  const kt0Dbw = 10 * Math.log10(kt0W);

  const err15kDb = Math.abs(dbm15k - -132.22);
  const err200kDb = Math.abs(dbm200k - -120.97);
  const errKt0Db = Math.abs(kt0Dbw - -204.0);
  const pass = err15kDb <= 0.1 && err200kDb <= 0.1 && errKt0Db <= 0.1;

  return {
    id: 'N1',
    group: 'N',
    title: 'Thermal noise at T0 = 290 K (15 kHz, 200 kHz, kT0)',
    expected: '15 kHz: 6.0e-17 W (-132.22 dBm); 200 kHz: -120.97 dBm (-121.0 +/- 0.1); kT0 = 4.0e-21 W/Hz (-204 dBW/Hz)',
    actual: `15 kHz: ${p15k.toExponential(2)} W (${dbm15k.toFixed(2)} dBm); 200 kHz: ${dbm200k.toFixed(2)} dBm; kT0 = ${kt0W.toExponential(2)} W/Hz (${kt0Dbw.toFixed(2)} dBW/Hz)`,
    diff: `max dB diff ${Math.max(err15kDb, err200kDb, errKt0Db).toFixed(3)} dB`,
    tolerance: '+/- 0.1 dB',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A1: 5 cos(2 pi 500 t) cos(2 pi 100k t) -> lines at 99.5/100.5 kHz, 2.5 V each (1-sided), no carrier, 1 kHz span. */
export function runTestA1(): TheoryCheckRow {
  const fsHz = 1024000; // df = 31.25 Hz at N = 32768 -> exact bins at 99.5, 100.0, 100.5 kHz
  const n = 32768;
  const fmHz = 500;
  const fcHz = 100000;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);
  }
  const mod = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'dsb_sc',
    acV: 5,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 0,
    targetMu: 0,
    dsbCarrierLeakageDb: Infinity,
  });

  const aLsb = measureToneAmplitudeAtFreq(mod.samples, fsHz, fcHz - fmHz);
  const aCarrier = measureToneAmplitudeAtFreq(mod.samples, fsHz, fcHz);
  const aUsb = measureToneAmplitudeAtFreq(mod.samples, fsHz, fcHz + fmHz);
  const btHz = mod.metrics.btMeasuredHz;

  const errLsb = relativeErrorPct(aLsb, 2.5);
  const errUsb = relativeErrorPct(aUsb, 2.5);
  const errBt = relativeErrorPct(btHz, 1000);
  const maxErr = Math.max(errLsb, errUsb, errBt);
  const pass =
    errLsb <= TOLERANCE_CLOSED_FORM_PCT &&
    errUsb <= TOLERANCE_CLOSED_FORM_PCT &&
    aCarrier < 1e-3 &&
    errBt <= TOLERANCE_SIMULATION_PCT;

  return {
    id: 'A1',
    group: 'A',
    title: 'Product modulation 5 cos(2 pi 500 t) cos(2 pi 100k t)',
    expected: 'Lines 99.5 / 100.5 kHz, 2.50 V each (1-sided), carrier = 0 V, occupied = 1.00 kHz',
    actual: `99.5 kHz: ${aLsb.toFixed(3)} V, 100.5 kHz: ${aUsb.toFixed(3)} V, carrier: ${aCarrier.toExponential(1)} V, BT = ${(btHz / 1000).toFixed(3)} kHz`,
    diff: `max err ${maxErr.toFixed(2)}%`,
    tolerance: '1% amplitude / 3% BT',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A2: Rect pulse on carrier: tau = 2 ms at 20 MHz -> 1 kHz; tau = 1 ms at 10 kHz -> 2 kHz null-to-null. */
export function runTestA2(): TheoryCheckRow {
  // Case 1: tau = 2 ms on 20 MHz carrier via complex-envelope baseband (justified by F11)
  const tau1 = 2e-3;
  const fs1 = 64000;
  const n1 = 32768;
  const pulse1 = generateRectPulse(n1, fs1, tau1, 1);
  const spec1 = computeSpectrum(pulse1.samples, fs1, {
    windowType: 'rect',
    oneSided: true,
    scaling: 'density',
  });
  const dSq1 = new Float64Array(spec1.magnitude.length);
  for (let i = 0; i < dSq1.length; i++) dSq1[i] = spec1.magnitude[i] * spec1.magnitude[i];
  const bw1 = measureBasebandBandwidths(spec1.fHz, dSq1);
  const nullToNull1Hz = 2 * bw1.nullToNullHz; // two-sided passband width around 20 MHz

  // Case 2: tau = 1 ms on 10 kHz carrier via direct passband simulation
  const tau2 = 1e-3;
  const fc2 = 10000;
  const fs2 = 128000;
  const n2 = 32768;
  const pulse2 = generateRectPulse(n2, fs2, tau2, 1);
  const mod2 = modulateAmOrDsbSc(pulse2.samples, fs2, 1 / tau2, {
    scheme: 'dsb_sc',
    acV: 1,
    fcHz: fc2,
    amControlMode: 'ka',
    kaPerV: 0,
    targetMu: 0,
    dsbCarrierLeakageDb: Infinity,
  });
  const spec2 = computeSpectrum(mod2.samples, fs2, {
    windowType: 'rect',
    oneSided: true,
    scaling: 'density',
  });
  // Find first null above fc2 and first null below fc2
  const centerIdx = Math.round(fc2 / spec2.dfHz);
  const peakMag2 = spec2.magnitude[centerIdx];
  let upperNullHz = fc2 + 1000;
  for (let i = centerIdx + 2; i < spec2.magnitude.length - 1; i++) {
    if (
      spec2.magnitude[i] < 0.05 * peakMag2 &&
      spec2.magnitude[i] <= spec2.magnitude[i - 1] &&
      spec2.magnitude[i] <= spec2.magnitude[i + 1]
    ) {
      upperNullHz = spec2.fHz[i];
      break;
    }
  }
  let lowerNullHz = fc2 - 1000;
  for (let i = centerIdx - 2; i > 0; i--) {
    if (
      spec2.magnitude[i] < 0.05 * peakMag2 &&
      spec2.magnitude[i] <= spec2.magnitude[i - 1] &&
      spec2.magnitude[i] <= spec2.magnitude[i + 1]
    ) {
      lowerNullHz = spec2.fHz[i];
      break;
    }
  }
  const nullToNull2Hz = upperNullHz - lowerNullHz;

  const err1 = relativeErrorPct(nullToNull1Hz, 1000);
  const err2 = relativeErrorPct(nullToNull2Hz, 2000);
  const maxErr = Math.max(err1, err2);
  const pass = maxErr <= TOLERANCE_SIMULATION_PCT;

  return {
    id: 'A2',
    group: 'A',
    title: 'Rect pulse null-to-null passband bandwidth (2/tau)',
    expected: 'tau = 2 ms at 20 MHz -> 1.00 kHz; tau = 1 ms at 10 kHz -> 2.00 kHz',
    actual: `Case 1 (2 ms, complex env at 20 MHz): ${(nullToNull1Hz / 1000).toFixed(3)} kHz; Case 2 (1 ms, passband at 10 kHz): ${(nullToNull2Hz / 1000).toFixed(3)} kHz`,
    diff: `max err ${maxErr.toFixed(2)}%`,
    tolerance: '3% simulation',
    status: pass ? 'PASS' : 'FAIL',
    methodNote:
      'Case 1 uses complex-envelope baseband (fs = 64 kHz, shifted to fc = 20 MHz per F11); Case 2 uses direct passband simulation (fc = 10 kHz, fs = 128 kHz).',
  };
}

/** A3: Envelope extrema Amax = 12 V, Amin = 4 V -> mu = 0.5, Ac = 8 V. */
export function runTestA3(): TheoryCheckRow {
  const { mu, acV } = envelopeExtremaToAmParams(12, 4);
  // Also round-trip through simulated AM tone and measure Amax, Amin from waveform
  const fsHz = 160000;
  const n = 4096;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * 1000 * i) / fsHz);
  const mod = modulateAmOrDsbSc(m, fsHz, 1000, {
    scheme: 'am',
    acV,
    fcHz: 20000,
    amControlMode: 'mu',
    kaPerV: mu,
    targetMu: mu,
    dsbCarrierLeakageDb: Infinity,
  });

  const errMu = relativeErrorPct(mu, 0.5);
  const errAc = relativeErrorPct(acV, 8);
  const errMax = relativeErrorPct(mod.metrics.aMaxMeasuredV, 12);
  const errMin = relativeErrorPct(mod.metrics.aMinMeasuredV, 4);
  const maxErr = Math.max(errMu, errAc, errMax, errMin);

  return {
    id: 'A3',
    group: 'A',
    title: 'AM envelope extrema (Amax = 12 V, Amin = 4 V)',
    expected: 'mu = 0.500, Ac = 8.00 V (round-trip Amax = 12.00 V, Amin = 4.00 V)',
    actual: `mu = ${mu.toFixed(3)}, Ac = ${acV.toFixed(2)} V (sim Amax = ${mod.metrics.aMaxMeasuredV.toFixed(2)} V, Amin = ${mod.metrics.aMinMeasuredV.toFixed(2)} V)`,
    diff: `max err ${maxErr.toFixed(3)}%`,
    tolerance: '1%',
    status: maxErr <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/** A4: Tone AM Ac = 10 V, mu = 0.6, fm = 1 kHz, fc = 100 kHz, 1 ohm. */
export function runTestA4(): TheoryCheckRow {
  const fsHz = 1024000;
  const n = 32768;
  const fmHz = 1000;
  const fcHz = 100000;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  const mod = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'am',
    acV: 10,
    fcHz,
    amControlMode: 'mu',
    kaPerV: 0.6,
    targetMu: 0.6,
    dsbCarrierLeakageDb: Infinity,
  });

  const aCarrier = measureToneAmplitudeAtFreq(mod.samples, fsHz, fcHz);
  const aLsb = measureToneAmplitudeAtFreq(mod.samples, fsHz, fcHz - fmHz);
  const aUsb = measureToneAmplitudeAtFreq(mod.samples, fsHz, fcHz + fmHz);
  const pLsb = 0.5 * aLsb * aLsb;
  const pUsb = 0.5 * aUsb * aUsb;

  const errs = [
    relativeErrorPct(aCarrier, 10),
    relativeErrorPct(mod.metrics.pcMeasuredWatt, 50),
    relativeErrorPct(aLsb, 3),
    relativeErrorPct(aUsb, 3),
    relativeErrorPct(pLsb, 4.5),
    relativeErrorPct(pUsb, 4.5),
    relativeErrorPct(mod.metrics.psMeasuredWatt, 59),
    relativeErrorPct(mod.metrics.etaMeasuredPct, 15.254),
    relativeErrorPct(mod.metrics.carrierFractionMeasuredPct, 84.746),
    relativeErrorPct(mod.metrics.btMeasuredHz, 2000),
  ];
  const maxErr = Math.max(...errs);

  return {
    id: 'A4',
    group: 'A',
    title: 'Tone AM Ac = 10 V, mu = 0.6, fm = 1 kHz, fc = 100 kHz',
    expected: 'Carrier 10 V (50 W), SB 99/101 kHz 3 V (4.5 W ea), Ps = 59 W, eta = 15.3%, carr = 84.7%, BT = 2 kHz',
    actual: `Carr ${aCarrier.toFixed(2)} V (${mod.metrics.pcMeasuredWatt.toFixed(2)} W), SB ${aLsb.toFixed(2)}/${aUsb.toFixed(2)} V (${pLsb.toFixed(2)}/${pUsb.toFixed(2)} W), Ps = ${mod.metrics.psMeasuredWatt.toFixed(2)} W, eta = ${mod.metrics.etaMeasuredPct.toFixed(1)}%, carr = ${mod.metrics.carrierFractionMeasuredPct.toFixed(1)}%, BT = ${(mod.metrics.btMeasuredHz / 1000).toFixed(2)} kHz`,
    diff: `max err ${maxErr.toFixed(2)}%`,
    tolerance: '1% / 3% sim',
    status: maxErr <= TOLERANCE_SIMULATION_PCT ? 'PASS' : 'FAIL',
  };
}

/** A5: Two-tone AM m = 0.4 cos(2 pi 50 t) + 0.6 sin(2 pi 100 t), Ac = 2 V, fc = 20 kHz, with diode + RC envelope detector check. */
export function runTestA5(): TheoryCheckRow {
  const fsHz = 409600; // 80 ms = 32768 samples -> 20.48 samples/carrier cycle, exact 4 cycles of 50 Hz & 8 cycles of 100 Hz
  const n = 32768;
  const fcHz = 20000;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    m[i] = 0.4 * Math.cos(2 * Math.PI * 50 * t) + 0.6 * Math.sin(2 * Math.PI * 100 * t);
  }
  const mStats = computeSignalStats(m);
  const maxKa = 1 / mStats.peakAbsV;

  // Over-modulated case ka = 3
  const modOver = modulateAmOrDsbSc(m, fsHz, 100, {
    scheme: 'am',
    acV: 2,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 3.0,
    targetMu: 2.69,
    dsbCarrierLeakageDb: Infinity,
  });

  // Valid case ka = 0.8
  const modOk = modulateAmOrDsbSc(m, fsHz, 100, {
    scheme: 'am',
    acV: 2,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 0.8,
    targetMu: 0.72,
    dsbCarrierLeakageDb: Infinity,
  });

  // Diode + RC envelope detector check (RC = 1000 us inside [500, 1542] us for fc=20 kHz, W=100 Hz, mu=0.72)
  const metaOver: TxDemodMetadata = {
    scheme: 'am',
    effectiveAcV: 2,
    kaEffectivePerV: 3.0,
    muTheory: modOver.metrics.muTheory,
    overModulated: true,
    messagePowerWatt: mStats.totalPowerWatt,
  };
  const metaOk: TxDemodMetadata = {
    scheme: 'am',
    effectiveAcV: 2,
    kaEffectivePerV: 0.8,
    muTheory: modOk.metrics.muTheory,
    overModulated: false,
    messagePowerWatt: mStats.totalPowerWatt,
  };
  const rcEnvUs = 1000;
  const demodOver = demodulateEnvelope(modOver.samples, m, fsHz, fcHz, 100, rcEnvUs, metaOver, false);
  const demodOk = demodulateEnvelope(modOk.samples, m, fsHz, fcHz, 100, rcEnvUs, metaOk, false);

  const errs = [
    relativeErrorPct(mStats.peakAbsV, 0.89775),
    relativeErrorPct(mStats.totalPowerWatt, 0.26),
    relativeErrorPct(modOver.metrics.muTheory, 2.693),
    relativeErrorPct(modOk.metrics.muTheory, 0.7182),
    relativeErrorPct(modOk.metrics.etaMeasuredPct, 14.27),
    relativeErrorPct(maxKa, 1.1139),
  ];
  const maxErr = Math.max(...errs);
  const pass =
    maxErr <= TOLERANCE_SIMULATION_PCT &&
    modOver.metrics.overModulated &&
    demodOver.metrics.envelopeOverModWarning &&
    demodOver.metrics.rmsErrorPct > 30 &&
    !modOk.metrics.overModulated &&
    !demodOk.metrics.envelopeOverModWarning &&
    demodOk.metrics.rmsErrorPct < 6 &&
    demodOk.metrics.correlation > 0.997;

  return {
    id: 'A5',
    group: 'A',
    title: 'Two-tone AM (0.4 cos 50 + 0.6 sin 100, Ac=2 V, fc=20 kHz) & diode + RC envelope demod',
    expected: 'max abs(m)=0.898 V, Pm=0.26 V^2, max ka=1.114; ka=3 (mu=2.69) diode+RC fails (>30% err); ka=0.8 (mu=0.72, eta=14.3%) diode+RC works (<6% err, r>0.997)',
    actual: `max abs(m)=${mStats.peakAbsV.toFixed(3)} V, Pm=${mStats.totalPowerWatt.toFixed(3)} V^2, max ka=${maxKa.toFixed(3)}; ka=3 -> mu=${modOver.metrics.muTheory.toFixed(2)} (diode+RC err ${demodOver.metrics.rmsErrorPct.toFixed(1)}%, FAILS); ka=0.8 -> mu=${modOk.metrics.muTheory.toFixed(2)}, eta=${modOk.metrics.etaMeasuredPct.toFixed(1)}% (diode+RC err ${demodOk.metrics.rmsErrorPct.toFixed(2)}%, r=${demodOk.metrics.correlation.toFixed(4)}, WORKS)`,
    diff: `max param err ${maxErr.toFixed(2)}%, ka=0.8 env RMS ${demodOk.metrics.rmsErrorPct.toFixed(2)}%`,
    tolerance: '3% param / 6% diode+RC',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A8: DSB-SC tone fm = 10 kHz, fc = 1 MHz (complex-envelope shifted by fc per Amendment 3 & F11). */
export function runTestA8(): TheoryCheckRow {
  const acV = 2;
  const amV = 1;
  const fmHz = 10000;
  const fcHz = 1e6;
  // Complex envelope s_tilde(t) = Ac * Am * cos(2 pi fm t) at fs = 256 kHz, N = 8192 (df = 31.25 Hz, exact bin 320)
  const fsBaseHz = 256000;
  const n = 8192;
  const sTilde = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    sTilde[i] = acV * amV * Math.cos((2 * Math.PI * fmHz * i) / fsBaseHz);
  }
  const specBase = computeSpectrum(sTilde, fsBaseHz, {
    windowType: 'rect',
    oneSided: false,
    scaling: 'amplitude',
  });
  // Two-sided passband S(f) near +fc is 0.5 * S_tilde(f - fc)
  const half = specBase.fHz.length >> 1;
  const binOffset = Math.round(fmHz / specBase.dfHz);
  const fLsbHz = fcHz + specBase.fHz[half - binOffset];
  const fUsbHz = fcHz + specBase.fHz[half + binOffset];
  const wLsb = 0.5 * specBase.magnitude[half - binOffset];
  const wCarr = 0.5 * specBase.magnitude[half];
  const wUsb = 0.5 * specBase.magnitude[half + binOffset];
  const btHz = fUsbHz - fLsbHz;
  // Passband power Ps = 0.5 * E[abs(s_tilde)^2] (F5/F11)
  const psMeasured = 0.5 * computeSignalStats(sTilde).totalPowerWatt;
  const expectedWeight = (acV * amV) / 4; // 0.5 V
  const expectedPs = (acV * acV * amV * amV) / 4; // 1.0 W

  const maxErr = Math.max(
    relativeErrorPct(fLsbHz, 990e3),
    relativeErrorPct(fUsbHz, 1010e3),
    relativeErrorPct(wLsb, expectedWeight),
    relativeErrorPct(wUsb, expectedWeight),
    relativeErrorPct(btHz, 20000),
    relativeErrorPct(psMeasured, expectedPs),
  );
  const pass = maxErr <= TOLERANCE_CLOSED_FORM_PCT && wCarr < 1e-10;

  return {
    id: 'A8',
    group: 'A',
    title: 'DSB-SC tone fm = 10 kHz, fc = 1 MHz (Ac = 2 V, Am = 1 V)',
    expected: 'Lines 990 / 1010 kHz, 2-sided weight Ac*Am/4 = 0.500 V, no carrier, BT = 20.0 kHz, Ps = Ac^2*Am^2/4 = 1.000 W',
    actual: `Lines ${(fLsbHz / 1e3).toFixed(1)} / ${(fUsbHz / 1e3).toFixed(1)} kHz, weights ${wLsb.toFixed(3)} / ${wUsb.toFixed(3)} V, carrier ${wCarr.toExponential(1)} V, BT = ${(btHz / 1e3).toFixed(1)} kHz, Ps = ${psMeasured.toFixed(3)} W`,
    diff: `max err ${maxErr.toFixed(3)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
    methodNote:
      'Complex-envelope baseband at fs = 256 kHz (N = 8192) shifted by +fc = 1 MHz (justified by F11; passband two-sided spectrum is 0.5 * S_tilde(f - fc)).',
  };
}

/** A17: Tone AM at mu = 1.0 -> carrier fraction = 66.7%, eta = 33.3%. */
export function runTestA17(): TheoryCheckRow {
  const fsHz = 409600;
  const n = 16384;
  const fmHz = 1000;
  const fcHz = 40000;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  const mod = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'am',
    acV: 4,
    fcHz,
    amControlMode: 'mu',
    kaPerV: 1.0,
    targetMu: 1.0,
    dsbCarrierLeakageDb: Infinity,
  });

  const errCarr = relativeErrorPct(mod.metrics.carrierFractionMeasuredPct, 200 / 3);
  const errEta = relativeErrorPct(mod.metrics.etaMeasuredPct, 100 / 3);
  const maxErr = Math.max(errCarr, errEta);

  return {
    id: 'A17',
    group: 'A',
    title: 'Tone AM at mu = 1.0 maximum efficiency limit',
    expected: 'Carrier fraction = 66.7%, efficiency eta = 33.3%',
    actual: `Carrier fraction = ${mod.metrics.carrierFractionMeasuredPct.toFixed(2)}%, eta = ${mod.metrics.etaMeasuredPct.toFixed(2)}%`,
    diff: `max err ${maxErr.toFixed(2)}%`,
    tolerance: '1%',
    status: maxErr <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/** N4: Cable loss 0.05 dB/m x 100 m = 5 dB. */
export function runTestN4(): TheoryCheckRow {
  const loss = cableLossDb(0.05, 100);
  const err = relativeErrorPct(loss, 5);
  return {
    id: 'N4',
    group: 'N',
    title: '0.05 dB/m x 100 m = 5 dB',
    expected: '5.00 dB',
    actual: `${loss.toFixed(2)} dB`,
    diff: `${err.toFixed(3)}%`,
    tolerance: '1%',
    status: err <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/** N5: Amplifier output power and SNR. */
export function runTestN5(): TheoryCheckRow {
  const out = amplifierStage(-60, 40, 20, 10);
  const pass = Math.abs(out.pOutDbw - -40) < 1e-9 && Math.abs(out.snrOutDb - 30) < 1e-9;
  return {
    id: 'N5',
    group: 'N',
    title: 'Amplifier output power & SNR (NF = 10 dB, G = 20 dB)',
    expected: 'P_out = -40 dBW, SNR_out = 30 dB',
    actual: `P_out = ${out.pOutDbw.toFixed(1)} dBW, SNR_out = ${out.snrOutDb.toFixed(1)} dB`,
    diff: '0.0 dB',
    tolerance: '0.1 dB',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** N6: 3-stage Friis cascade (LNA + filter + mixer). */
export function runTestN6(): TheoryCheckRow {
  const res = friisCascadeFromDb([
    { gainDb: 20, nfDb: 4 },
    { gainDb: -1, nfDb: 1 },
    { gainDb: 0, nfDb: 12 },
  ]);
  const errF = relativeErrorPct(res.fTotalLinear, 2.701);
  const errNf = Math.abs(res.nfTotalDb - 4.32);
  const pass = errF <= TOLERANCE_CLOSED_FORM_PCT && errNf <= 0.1;

  return {
    id: 'N6',
    group: 'N',
    title: 'Friis 3-stage cascade (LNA 4 dB/20 dB, Filter -1 dB/1 dB, Mixer 12 dB)',
    expected: 'F = 2.70, NF = 4.32 dB',
    actual: `F = ${res.fTotalLinear.toFixed(3)}, NF = ${res.nfTotalDb.toFixed(2)} dB`,
    diff: `F err ${errF.toFixed(2)}%, NF diff ${errNf.toFixed(3)} dB`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A6: Square-law (a1 = 1, a2 = 0.1 -> ka = 0.2) and Switching AM modulator models (BPF isolates AM when fc > 3W / 2W). */
export function runTestA6(): TheoryCheckRow {
  const fsHz = 409600;
  const n = 16384; // 40 ms exact integer cycles of 1 kHz and 20 kHz
  const fmHz = 1000;
  const fcHz = 20000;
  const acV = 4.0;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);
  }

  // 1) Square-law AM: a1 = 1.0, a2 = 0.1 => eff Ac = 4 V, ka = 2*a2/a1 = 0.2 V^-1, SB peak = 0.4 V
  //    Pre-BPF nonlinear terms: 2*fm = a2*0.5 = 0.050 V, 2*fc = a2*Ac^2/2 = 0.800 V
  const sq = modulateSquareLawAm(m, fsHz, fmHz, acV, fcHz, 1.0, 0.1);
  const sqCarr = measureToneAmplitudeAtFreq(sq.samples, fsHz, fcHz);
  const sqUsb = measureToneAmplitudeAtFreq(sq.samples, fsHz, fcHz + fmHz);
  const sqLsb = measureToneAmplitudeAtFreq(sq.samples, fsHz, fcHz - fmHz);
  const sqPre2fm = measureToneAmplitudeAtFreq(sq.preFilterSamples!, fsHz, 2 * fmHz);
  const sqPre2fc = measureToneAmplitudeAtFreq(sq.preFilterSamples!, fsHz, 2 * fcHz);
  const sqPost2fc = measureToneAmplitudeAtFreq(sq.samples, fsHz, 2 * fcHz);

  // 2) Switching AM: eff Ac = Ac/2 = 2 V, ka = 4/(pi*Ac) = 0.3183 V^-1, SB peak = 1/pi = 0.3183 V
  const sw = modulateSwitchingAm(m, fsHz, fmHz, acV, fcHz);
  const swCarr = measureToneAmplitudeAtFreq(sw.samples, fsHz, fcHz);
  const swUsb = measureToneAmplitudeAtFreq(sw.samples, fsHz, fcHz + fmHz);
  const swLsb = measureToneAmplitudeAtFreq(sw.samples, fsHz, fcHz - fmHz);
  const swPost2fc = measureToneAmplitudeAtFreq(sw.samples, fsHz, 2 * fcHz);

  const expectedSwSb = 1 / Math.PI; // 0.31831 V
  const expectedSwKa = 4 / (Math.PI * acV); // 0.31831 V^-1
  const errs = [
    relativeErrorPct(sqCarr, 4.0),
    relativeErrorPct(sqUsb, 0.4),
    relativeErrorPct(sqLsb, 0.4),
    relativeErrorPct(sq.metrics.kaEffectivePerV, 0.2),
    relativeErrorPct(sqPre2fm, 0.05),
    relativeErrorPct(sqPre2fc, 0.8),
    relativeErrorPct(swCarr, 2.0),
    relativeErrorPct(swUsb, expectedSwSb),
    relativeErrorPct(swLsb, expectedSwSb),
    relativeErrorPct(sw.metrics.kaEffectivePerV, expectedSwKa),
  ];
  const maxErr = Math.max(...errs);
  const pass =
    maxErr <= TOLERANCE_CLOSED_FORM_PCT &&
    sqPost2fc < 1e-4 &&
    swPost2fc < 1e-4 &&
    !sq.metrics.nonlinearOverlapWarning &&
    !sw.metrics.nonlinearOverlapWarning;

  return {
    id: 'A6',
    group: 'A',
    title: 'Square-Law (a1=1, a2=0.1 -> ka=0.2) & Switching AM modulator models (Ac=4 V, fc=20 kHz)',
    expected: 'Sq-Law: Ac_eff=4.00 V, ka=0.200, SB=0.400 V (pre 2fm=0.050, 2fc=0.800 V -> BPF rejects); Switch: Ac_eff=2.00 V, ka=0.318, SB=0.318 V',
    actual: `Sq-Law: Ac=${sqCarr.toFixed(2)} V, ka=${sq.metrics.kaEffectivePerV.toFixed(3)}, SB=${sqUsb.toFixed(3)}/${sqLsb.toFixed(3)} V (pre 2fm=${sqPre2fm.toFixed(3)}, 2fc=${sqPre2fc.toFixed(3)} -> post ${sqPost2fc.toExponential(1)} V); Switch: Ac=${swCarr.toFixed(2)} V, ka=${sw.metrics.kaEffectivePerV.toFixed(3)}, SB=${swUsb.toFixed(3)} V`,
    diff: `max err ${maxErr.toFixed(3)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A11: SSB-USB & SSB-LSB spectrum, bandwidth (BT = W = half of DSB-SC), power (half of DSB-SC), constant tone envelope. */
export function runTestA11(): TheoryCheckRow {
  const fsHz = 409600;
  const n = 16384;
  const fmHz = 1000;
  const fcHz = 20000;
  const acV = 2.0;
  const mTone = new Float64Array(n);
  const mMulti = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    mTone[i] = Math.cos(2 * Math.PI * fmHz * t);
    // Bandlimited voice-like multi-tone spanning 0.5..3.0 kHz (W = 3 kHz)
    mMulti[i] =
      0.5 * Math.cos(2 * Math.PI * 500 * t) +
      0.5 * Math.cos(2 * Math.PI * 1500 * t) +
      0.5 * Math.cos(2 * Math.PI * 3000 * t);
  }

  const dsbTone = modulateAmOrDsbSc(mTone, fsHz, fmHz, {
    scheme: 'dsb_sc',
    acV,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 0,
    targetMu: 0,
    dsbCarrierLeakageDb: Infinity,
  });
  const ssbUsb = modulateSsb(mTone, fsHz, fmHz, acV, fcHz, 'usb', 'hilbert', 0, 0);
  const ssbLsb = modulateSsb(mTone, fsHz, fmHz, acV, fcHz, 'lsb', 'hilbert', 0, 0);
  const ssbMulti = modulateSsb(mMulti, fsHz, 3000, acV, fcHz, 'usb', 'hilbert', 0, 0);
  const dsbMulti = modulateAmOrDsbSc(mMulti, fsHz, 3000, {
    scheme: 'dsb_sc',
    acV,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 0,
    targetMu: 0,
    dsbCarrierLeakageDb: Infinity,
  });

  const usbAt21k = measureToneAmplitudeAtFreq(ssbUsb.samples, fsHz, fcHz + fmHz);
  const usbAt19k = measureToneAmplitudeAtFreq(ssbUsb.samples, fsHz, fcHz - fmHz);
  const usbAtCarr = measureToneAmplitudeAtFreq(ssbUsb.samples, fsHz, fcHz);
  const lsbAt19k = measureToneAmplitudeAtFreq(ssbLsb.samples, fsHz, fcHz - fmHz);
  const lsbAt21k = measureToneAmplitudeAtFreq(ssbLsb.samples, fsHz, fcHz + fmHz);
  const envRippleV = ssbUsb.metrics.aMaxMeasuredV - ssbUsb.metrics.aMinMeasuredV;

  const errs = [
    relativeErrorPct(usbAt21k, 1.0),
    relativeErrorPct(lsbAt19k, 1.0),
    relativeErrorPct(ssbUsb.metrics.psMeasuredWatt, 0.5),
    relativeErrorPct(ssbLsb.metrics.psMeasuredWatt, 0.5),
    relativeErrorPct(ssbUsb.metrics.psMeasuredWatt / dsbTone.metrics.psMeasuredWatt, 0.5),
    relativeErrorPct(ssbMulti.metrics.btMeasuredHz, 3000),
    relativeErrorPct(dsbMulti.metrics.btMeasuredHz, 6000),
  ];
  const maxErr = Math.max(...errs);
  const pass =
    maxErr <= TOLERANCE_CLOSED_FORM_PCT &&
    usbAt19k < 1e-6 &&
    usbAtCarr < 1e-6 &&
    lsbAt21k < 1e-6 &&
    envRippleV < 1e-6;

  return {
    id: 'A11',
    group: 'A',
    title: 'SSB USB/LSB spectrum, power (0.5*P_DSB), BT = W & constant tone envelope',
    expected: 'USB 21 kHz = 1.00 V (19 kHz/fc = 0), LSB 19 kHz = 1.00 V, P_SSB = 0.500 W (50% of DSB), BT_SSB = 3.00 kHz vs DSB 6.00 kHz, env ripple = 0 V',
    actual: `USB 21k=${usbAt21k.toFixed(3)} V (19k=${usbAt19k.toExponential(1)}), LSB 19k=${lsbAt19k.toFixed(3)} V, P_SSB=${ssbUsb.metrics.psMeasuredWatt.toFixed(3)} W (${((ssbUsb.metrics.psMeasuredWatt / dsbTone.metrics.psMeasuredWatt) * 100).toFixed(1)}% DSB), BT=${(ssbMulti.metrics.btMeasuredHz / 1000).toFixed(2)} vs ${(dsbMulti.metrics.btMeasuredHz / 1000).toFixed(2)} kHz, ripple=${envRippleV.toExponential(1)} V`,
    diff: `max err ${maxErr.toFixed(3)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A12: SSB Hilbert vs Ideal-filter equivalence + filter sharpness (600 Hz / fc: 9 MHz = 6.7e-5, 455 kHz = 1.3e-3). */
export function runTestA12(): TheoryCheckRow {
  const fsHz = 409600;
  const n = 16384;
  const fcHz = 20000;
  const acV = 2.0;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    m[i] = 0.6 * Math.cos(2 * Math.PI * 500 * t) + 0.4 * Math.cos(2 * Math.PI * 1500 * t);
  }

  const usbHilb = modulateSsb(m, fsHz, 1500, acV, fcHz, 'usb', 'hilbert', 0, 0);
  const usbFilt = modulateSsb(m, fsHz, 1500, acV, fcHz, 'usb', 'filter', 0, 0);
  const lsbHilb = modulateSsb(m, fsHz, 1500, acV, fcHz, 'lsb', 'hilbert', 0, 0);
  const lsbFilt = modulateSsb(m, fsHz, 1500, acV, fcHz, 'lsb', 'filter', 0, 0);

  const relRmsDiff = (a: Float64Array, b: Float64Array): number => {
    let e2 = 0;
    let r2 = 0;
    for (let i = 0; i < a.length; i++) {
      const d = a[i] - b[i];
      e2 += d * d;
      r2 += a[i] * a[i];
    }
    return r2 > 0 ? Math.sqrt(e2 / r2) * 100 : 0;
  };

  const usbDiffPct = relRmsDiff(usbHilb.samples, usbFilt.samples);
  const lsbDiffPct = relRmsDiff(lsbHilb.samples, lsbFilt.samples);
  const pDiffPct = relativeErrorPct(usbHilb.metrics.psMeasuredWatt, usbFilt.metrics.psMeasuredWatt);

  // Practical SSB filter fractional transition bandwidth (600 Hz guard band for 300 Hz voice low-end)
  const sharp9M = ssbFilterSharpnessRatio(600, 9e6); // 6.667e-5 (~6.7e-5)
  const sharp455k = ssbFilterSharpnessRatio(600, 455e3); // 1.319e-3 (~1.3e-3)
  const err9M = relativeErrorPct(sharp9M, 600 / 9e6);
  const err455k = relativeErrorPct(sharp455k, 600 / 455e3);
  const sharpPass =
    Math.abs(sharp9M - 6.6667e-5) / 6.6667e-5 <= 0.01 &&
    Math.abs(sharp455k - 1.3187e-3) / 1.3187e-3 <= 0.01;

  const maxErr = Math.max(usbDiffPct, lsbDiffPct, pDiffPct, err9M, err455k);
  const pass = maxErr <= TOLERANCE_CLOSED_FORM_PCT && sharpPass;

  return {
    id: 'A12',
    group: 'A',
    title: 'SSB Hilbert vs Ideal-filter equivalence & filter sharpness (600 Hz / fc)',
    expected: 'Hilbert vs Filter RMS diff ~ 0%; sharpness 600 Hz / 9 MHz = 6.7e-5, 600 Hz / 455 kHz = 1.3e-3',
    actual: `USB diff=${usbDiffPct.toExponential(2)}%, LSB diff=${lsbDiffPct.toExponential(2)}%; 9 MHz=${sharp9M.toExponential(2)}, 455 kHz=${sharp455k.toExponential(2)} (${(sharp455k / sharp9M).toFixed(1)}x easier)`,
    diff: `max err ${maxErr.toExponential(2)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A13: SSB phase-shift imperfection — quadrature phase & gain errors vs exact IRR_dB formula. */
export function runTestA13(): TheoryCheckRow {
  const fsHz = 409600;
  const n = 16384;
  const fmHz = 1000;
  const fcHz = 20000;
  const acV = 2.0;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  const runCase = (phaseDeg: number, gainDb: number) => {
    const res = modulateSsb(m, fsHz, fmHz, acV, fcHz, 'usb', 'hilbert', phaseDeg, gainDb);
    const aUsb = measureToneAmplitudeAtFreq(res.samples, fsHz, fcHz + fmHz);
    const aLsb = measureToneAmplitudeAtFreq(res.samples, fsHz, fcHz - fmHz);
    const irrMeasDb = 20 * Math.log10(aUsb / Math.max(1e-15, aLsb));
    const irrTheoryDb = ssbImageRejectionTheoryDb(phaseDeg, gainDb);
    return { irrMeasDb, irrTheoryDb, diffDb: Math.abs(irrMeasDb - irrTheoryDb) };
  };

  const c1 = runCase(5, 0); // 27.20 dB
  const c2 = runCase(0, 0.5); // 30.82 dB
  const c3 = runCase(5, 0.5); // 25.63 dB
  const maxDiffDb = Math.max(c1.diffDb, c2.diffDb, c3.diffDb);
  const pass = maxDiffDb <= 0.1;

  return {
    id: 'A13',
    group: 'A',
    title: 'SSB Hartley phase/gain imperfection sideband suppression ratio (IRR)',
    expected: '5 deg -> 27.20 dB; 0.5 dB -> 30.82 dB; 5 deg + 0.5 dB -> 25.63 dB',
    actual: `5 deg -> ${c1.irrMeasDb.toFixed(2)} dB; 0.5 dB -> ${c2.irrMeasDb.toFixed(2)} dB; combined -> ${c3.irrMeasDb.toFixed(2)} dB`,
    diff: `max diff ${maxDiffDb.toFixed(4)} dB`,
    tolerance: '0.1 dB',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A14: VSB filter symmetry H(f - fc) + H(f + fc) = 1 for |f| < W, BT ~ W + fv, coherent recovery & NTSC 33.3% saving. */
export function runTestA14(): TheoryCheckRow {
  // Scaled NTSC ratio (1000x): W = 4.5 kHz (<-> 4.5 MHz), fv = 1.25 kHz (<-> 1.25 MHz), fc = 30 kHz
  const fsHz = 409600;
  const n = 16384; // df = 25 Hz
  const fcHz = 30000;
  const wHz = 4500;
  const fvHz = 1250;
  const acV = 2.0;

  // 1) Numerical symmetry check for both raised-cosine and linear ramp across (-W, +W)
  const symRc = checkVsbSymmetry(fcHz, fvHz, wHz, 'usb', 'raised_cosine');
  const symLin = checkVsbSymmetry(fcHz, fvHz, wHz, 'usb', 'linear');

  // 2) Wideband multi-tone spanning 50 Hz .. 4500 Hz (90 equal-amplitude tones, exact FFT bins)
  const m = new Float64Array(n);
  const numTones = 90;
  for (let k = 1; k <= numTones; k++) {
    const fTone = k * 50;
    const phase = (k * k * 1.7) % (2 * Math.PI); // Schroeder-like phase spread for bounded peak
    for (let i = 0; i < n; i++) {
      m[i] += (0.2 / Math.sqrt(numTones)) * Math.cos(2 * Math.PI * fTone * (i / fsHz) + phase);
    }
  }

  const vsbRc = modulateVsb(m, fsHz, wHz, acV, fcHz, fvHz, 'usb', 'raised_cosine', false, 1);

  // Measure occupied VSB spectrum support at -66 dB (0.05% of peak) to resolve raised-cosine tail near fc - fv
  const spec = computeSpectrum(vsbRc.samples, fsHz, {
    windowType: 'rect',
    oneSided: true,
    scaling: 'amplitude',
  });
  let maxMag = 0;
  for (let i = 0; i < spec.fHz.length; i++) {
    if (spec.fHz[i] >= fcHz - 2 * fvHz && spec.fHz[i] <= fcHz + wHz + 1000) {
      if (spec.magnitude[i] > maxMag) maxMag = spec.magnitude[i];
    }
  }
  const thresh = 5e-4 * maxMag;
  let fLo = fcHz;
  let fHi = fcHz;
  let seen = false;
  for (let i = 0; i < spec.fHz.length; i++) {
    const f = spec.fHz[i];
    if (f >= fcHz - 2 * fvHz && f <= fcHz + wHz + 1000 && spec.magnitude[i] >= thresh) {
      if (!seen) {
        fLo = f;
        seen = true;
      }
      fHi = f;
    }
  }
  const btMeasuredHz = fHi - fLo;
  const btTheoryHz = wHz + fvHz; // 5750 Hz

  // 3) Verify distortionless coherent demodulation: LPF(2 * s_vsb(t) * cos(2*pi*fc*t)) === 0.5 * Ac * m(t)
  const mixed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mixed[i] = 2 * vsbRc.samples[i] * Math.cos((2 * Math.PI * fcHz * i) / fsHz);
  }
  const recovered = idealLowpassFft(mixed, fsHz, wHz + 250);
  let errSq = 0;
  let refSq = 0;
  for (let i = 0; i < n; i++) {
    const expected = 0.5 * acV * m[i];
    const d = recovered[i] - expected;
    errSq += d * d;
    refSq += expected * expected;
  }
  const demodRmsErrPct = refSq > 0 ? Math.sqrt(errSq / refSq) * 100 : 0;

  // 4) Exact NTSC saving (WARN-VSB-PCT: 3 MHz saved out of 9 MHz = 33.3%, not slide's "40%")
  const ntscSavingPct = ((9 - 6) / 9) * 100;

  const btErrPct = relativeErrorPct(btMeasuredHz, btTheoryHz);
  const maxSymErr = Math.max(symRc.maxSymmetryError, symLin.maxSymmetryError);
  const pass =
    symRc.isSymmetric &&
    symLin.isSymmetric &&
    btErrPct <= TOLERANCE_SIMULATION_PCT &&
    demodRmsErrPct <= 0.1 &&
    Math.abs(ntscSavingPct - 33.333) < 0.05;

  return {
    id: 'A14',
    group: 'A',
    title: 'VSB raised-cosine/linear symmetry H(f-fc)+H(f+fc)=1, BT ~ W+fv & NTSC saving',
    expected: 'max sym err = 0 (RC & linear), BT ~ 5.75 kHz (W=4.5, fv=1.25 kHz), coherent demod err = 0%, NTSC saving = 33.3% (WARN-VSB-PCT)',
    actual: `RC sym err = ${symRc.maxSymmetryError.toExponential(1)}, Lin sym err = ${symLin.maxSymmetryError.toExponential(1)}, BT = ${(btMeasuredHz / 1000).toFixed(2)} kHz, demod err = ${demodRmsErrPct.toFixed(4)}%, NTSC saving = ${ntscSavingPct.toFixed(1)}%`,
    diff: `BT err ${btErrPct.toFixed(2)}%, sym err ${maxSymErr.toExponential(1)}`,
    tolerance: '1% sym / 3% BT',
    status: pass ? 'PASS' : 'FAIL',
    methodNote: '1000x scaled NTSC ratios (W=4.5 kHz, fv=1.25 kHz, fc=30 kHz); WARN-VSB-PCT: exact 3/9 saving is 33.3% (course slide prints 40%).',
  };
}

/** A7: Diode + RC Envelope Detector — RC bounds (10/fc, diagonal clip incl. mu=0.8 fm=5 kHz -> RC<=23.9 us) & failure modes. */
export function runTestA7(): TheoryCheckRow {
  // fc = 100 kHz, fm = 500 Hz, mu = 0.5 -> 1/fc = 10 us, 10/fc = 100 us, RC_max_diag = sqrt(0.75)/(pi*500) = 551.3 us
  const fsHz = 2048000; // 20.48 samples per carrier cycle for accurate peak capture
  const n = 32768; // 16 ms = 8 exact cycles of fm = 500 Hz
  const fmHz = 500;
  const fcHz = 100000;
  const acV = 2.0;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);
  }

  const amNormal = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'am',
    acV,
    fcHz,
    amControlMode: 'mu',
    kaPerV: 0.5,
    targetMu: 0.5,
    dsbCarrierLeakageDb: Infinity,
  });
  const amOver = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'am',
    acV,
    fcHz,
    amControlMode: 'mu',
    kaPerV: 1.5,
    targetMu: 1.5,
    dsbCarrierLeakageDb: Infinity,
  });

  const metaNormal: TxDemodMetadata = {
    scheme: 'am',
    effectiveAcV: acV,
    kaEffectivePerV: 0.5,
    muTheory: 0.5,
    overModulated: false,
    messagePowerWatt: 0.5,
  };
  const metaOver: TxDemodMetadata = {
    scheme: 'am',
    effectiveAcV: acV,
    kaEffectivePerV: 1.5,
    muTheory: 1.5,
    overModulated: true,
    messagePowerWatt: 0.5,
  };

  const bounds = computeEnvelopeRcBounds(fcHz, fmHz, 0.5);
  const expectedRcMin = 100.0; // 10 / 100 kHz = 100 us
  const expectedRcMax = (Math.sqrt(1 - 0.25) / (2 * Math.PI * fmHz * 0.5)) * 1e6; // 551.33 us

  // Course diagonal-clipping benchmark: mu = 0.8, fm = 5 kHz -> RC <= 23.873 us (23.9 us)
  const boundsCourse = computeEnvelopeRcBounds(1e6, 5000, 0.8);
  const rcMaxCourseUs = boundsCourse.rcMaxDiagUs ?? 0;
  const expectedCourseRcMaxUs = (Math.sqrt(1 - 0.64) / (2 * Math.PI * 5000 * 0.8)) * 1e6; // 23.8732 us

  // 1) Good RC = 350 us (inside [100.0, 551.3] us)
  const good = demodulateEnvelope(amNormal.samples, m, fsHz, fcHz, fmHz, 350, metaNormal, false);
  // 2) Too small RC = 8 us (< 1/fc = 10 us -> carrier ripple)
  const ripple = demodulateEnvelope(amNormal.samples, m, fsHz, fcHz, fmHz, 8, metaNormal, false);
  // 3) Too large RC = 3000 us (>> 551.3 us -> diagonal clipping)
  const diagClip = demodulateEnvelope(amNormal.samples, m, fsHz, fcHz, fmHz, 3000, metaNormal, false);
  // 4) Over-modulated mu = 1.5 with good RC = 350 us -> severe distortion
  const overMod = demodulateEnvelope(amOver.samples, m, fsHz, fcHz, fmHz, 350, metaOver, false);

  const errBounds = Math.max(
    relativeErrorPct(bounds.rcMinRippleUs, expectedRcMin),
    relativeErrorPct(bounds.rcMaxDiagUs ?? 0, expectedRcMax),
    relativeErrorPct(rcMaxCourseUs, expectedCourseRcMaxUs),
  );
  const pass =
    errBounds <= TOLERANCE_CLOSED_FORM_PCT &&
    Math.abs(rcMaxCourseUs - 23.873) < 0.05 &&
    good.metrics.rmsErrorPct <= 5.0 &&
    good.metrics.correlation >= 0.998 &&
    !good.metrics.rcTooSmallWarning &&
    !good.metrics.diagonalClippingWarning &&
    ripple.metrics.rcTooSmallWarning &&
    ripple.metrics.rmsErrorPct > 25 &&
    diagClip.metrics.diagonalClippingWarning &&
    diagClip.metrics.rmsErrorPct > 20 &&
    overMod.metrics.envelopeOverModWarning &&
    overMod.metrics.rmsErrorPct > 25;

  return {
    id: 'A7',
    group: 'A',
    title: 'Diode + RC Envelope Detector bounds (mu=0.8, fm=5 kHz -> RC<=23.9 us) & failure modes',
    expected: 'mu=0.8, fm=5 kHz -> RC <= 23.9 us; [100.0, 551.3] us: RC=350 us clean (<5%, r>0.998), 8 us ripple, 3000 us diag clip, mu=1.5 distorts',
    actual: `mu=0.8, fm=5 kHz -> RC <= ${rcMaxCourseUs.toFixed(1)} us (${rcMaxCourseUs.toFixed(2)} us); good err=${good.metrics.rmsErrorPct.toFixed(2)}% (r=${good.metrics.correlation.toFixed(4)}); ripple=${ripple.metrics.rmsErrorPct.toFixed(1)}%; clip=${diagClip.metrics.rmsErrorPct.toFixed(1)}%; mu=1.5=${overMod.metrics.rmsErrorPct.toFixed(1)}%`,
    diff: `bounds err ${errBounds.toFixed(3)}%, good RMS ${good.metrics.rmsErrorPct.toFixed(2)}%`,
    tolerance: '1% bounds / 5% RC ripple',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A9: Coherent Detector — 20 deg (-0.54 dB), 1 dB limit (26.97 deg), 60/90 deg Quadrature Null, deltaF beating, SSB non-null. */
export function runTestA9(): TheoryCheckRow {
  const fsHz = 409600;
  const n = 16384; // 40 ms (df = 25 Hz, exact integer cycles of 50 Hz, 950 Hz, 1000 Hz, 1050 Hz)
  const fmHz = 1000;
  const fcHz = 20000;
  const acV = 2.0;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);
  }

  const dsb = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'dsb_sc',
    acV,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 0,
    targetMu: 0,
    dsbCarrierLeakageDb: Infinity,
  });
  const ssb = modulateSsb(m, fsHz, fmHz, acV, fcHz, 'usb', 'hilbert', 0, 0);

  const metaDsb: TxDemodMetadata = {
    scheme: 'dsb_sc',
    effectiveAcV: acV,
    kaEffectivePerV: 0,
    muTheory: 0,
    overModulated: false,
    messagePowerWatt: 0.5,
  };
  const metaSsb: TxDemodMetadata = {
    scheme: 'ssb',
    effectiveAcV: acV,
    kaEffectivePerV: 0,
    muTheory: 0,
    overModulated: false,
    ssbSideband: 'usb',
    messagePowerWatt: 0.5,
  };

  const dsb0 = demodulateCoherent(dsb.samples, m, fsHz, fcHz, fmHz, 0, 0, metaDsb);
  const dsb20 = demodulateCoherent(dsb.samples, m, fsHz, fcHz, fmHz, 20, 0, metaDsb);
  const dsb60 = demodulateCoherent(dsb.samples, m, fsHz, fcHz, fmHz, 60, 0, metaDsb);
  const dsb90 = demodulateCoherent(dsb.samples, m, fsHz, fcHz, fmHz, 90, 0, metaDsb);
  const dsbBeat = demodulateCoherent(dsb.samples, m, fsHz, fcHz, fmHz, 0, 50, metaDsb);
  const beat950 = measureToneAmplitudeAtFreq(dsbBeat.recovered, fsHz, 950);
  const beat1050 = measureToneAmplitudeAtFreq(dsbBeat.recovered, fsHz, 1050);

  const dsb20LossDb = 20 * Math.log10(dsb20.metrics.amplitudeGainRatio);
  const phase1dB = coherentPhaseLossStats(20, 1.0); // gain 0.9397 (-0.540 dB), 1 dB limit = 26.972 deg

  const ssb90 = demodulateCoherent(ssb.samples, m, fsHz, fcHz, fmHz, 90, 0, metaSsb);
  const ssbShift = demodulateCoherent(ssb.samples, m, fsHz, fcHz, fmHz, 0, 50, metaSsb);
  const ssbShift950 = measureToneAmplitudeAtFreq(ssbShift.recovered, fsHz, 950);

  const errs = [
    relativeErrorPct(dsb0.metrics.amplitudeGainRatio, 1.0),
    relativeErrorPct(dsb20.metrics.amplitudeGainRatio, Math.cos((20 * Math.PI) / 180)),
    relativeErrorPct(Math.abs(dsb20LossDb), 0.5403),
    relativeErrorPct(phase1dB.maxAllowedPhiDeg, 26.9718),
    relativeErrorPct(dsb60.metrics.amplitudeGainRatio, 0.5),
    relativeErrorPct(beat950, 0.5),
    relativeErrorPct(beat1050, 0.5),
    relativeErrorPct(ssb90.metrics.amplitudeGainRatio, 1.0),
    relativeErrorPct(ssbShift950, 1.0),
  ];
  const maxErr = Math.max(...errs);
  const pass =
    maxErr <= TOLERANCE_CLOSED_FORM_PCT &&
    dsb0.metrics.rmsErrorPct < 0.05 &&
    dsb90.metrics.amplitudeGainRatio < 1e-6 &&
    dsb90.metrics.quadratureNullWarning &&
    !ssb90.metrics.quadratureNullWarning;

  return {
    id: 'A9',
    group: 'A',
    title: 'Coherent Detector: 20 deg (-0.54 dB), 1 dB limit (26.97 deg), 90 deg Null & SSB phase shift',
    expected: '20 deg -> 0.940 (-0.54 dB), loss <= 1 dB -> abs(phi) <= 26.97 deg; 60 deg -> 0.500, 90 deg -> 0.000 (null), dF=50 Hz -> 950/1050 Hz; SSB 90 deg -> 1.000',
    actual: `20 deg=${dsb20.metrics.amplitudeGainRatio.toFixed(3)} (${dsb20LossDb.toFixed(2)} dB), 1 dB limit=${phase1dB.maxAllowedPhiDeg.toFixed(2)} deg; 60 deg=${dsb60.metrics.amplitudeGainRatio.toFixed(3)}, 90 deg=${dsb90.metrics.amplitudeGainRatio.toExponential(1)}, beat=${beat950.toFixed(3)}/${beat1050.toFixed(3)} V; SSB 90 deg=${ssb90.metrics.amplitudeGainRatio.toFixed(3)}, 950 Hz=${ssbShift950.toFixed(3)} V`,
    diff: `max err ${maxErr.toFixed(3)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** A10: LO frequency error sign flips (10 Hz -> 20/s, every 50 ms) & oscillator ppm tolerances (1 ppm @ 10 MHz, 5 Hz @ 100 MHz). */
export function runTestA10(): TheoryCheckRow {
  // Simulate DSB-SC coherent demod with deltaF = 10 Hz over 200 ms -> extract slow cos(2*pi*10*t) envelope and count sign flips
  const fsHz = 163840;
  const n = 32768; // exactly 0.200 s (df = 5 Hz, exact integer cycles of 10 Hz, 1000 Hz, 20000 Hz)
  const fmHz = 1000;
  const fcHz = 20000;
  const acV = 2.0;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);
  }
  const dsb = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'dsb_sc',
    acV,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 0,
    targetMu: 0,
    dsbCarrierLeakageDb: Infinity,
  });
  const metaDsb: TxDemodMetadata = {
    scheme: 'dsb_sc',
    effectiveAcV: acV,
    kaEffectivePerV: 0,
    muTheory: 0,
    overModulated: false,
    messagePowerWatt: 0.5,
  };
  const beat10 = demodulateCoherent(dsb.samples, m, fsHz, fcHz, fmHz, 0, 10, metaDsb);

  // Extract slow beating envelope cos(2*pi*10*t) by coherent product with 2*cos(2*pi*fm*t) + LPF at 200 Hz
  const envProd = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    envProd[i] = 2 * beat10.recovered[i] * m[i];
  }
  const beatEnv = idealLowpassFft(envProd, fsHz, 200);
  const crossingsSec: number[] = [];
  for (let i = 1; i < n; i++) {
    if ((beatEnv[i - 1] >= 0 && beatEnv[i] < 0) || (beatEnv[i - 1] < 0 && beatEnv[i] >= 0)) {
      const frac = Math.abs(beatEnv[i - 1]) / (Math.abs(beatEnv[i - 1]) + Math.abs(beatEnv[i]) + 1e-18);
      crossingsSec.push((i - 1 + frac) / fsHz);
    }
  }
  const durationSec = n / fsHz;
  const flipsPerSecMeas = crossingsSec.length / durationSec;
  let avgIntervalMs = 0;
  if (crossingsSec.length >= 2) {
    let sumInt = 0;
    for (let k = 1; k < crossingsSec.length; k++) {
      sumInt += (crossingsSec[k] - crossingsSec[k - 1]) * 1000;
    }
    avgIntervalMs = sumInt / (crossingsSec.length - 1);
  }

  // Analytical oscillator ppm checks
  const stats10Hz = loFreqErrorStats(10, 10e6); // 20 flips/s, 50 ms, 1 ppm at 10 MHz
  const deltaFAt10MHz1ppm = 1e-6 * 10e6; // 10 Hz
  const stats100MHz = loFreqErrorStats(5, 100e6); // 0.05 ppm

  const errs = [
    relativeErrorPct(flipsPerSecMeas, 20),
    relativeErrorPct(avgIntervalMs, 50),
    relativeErrorPct(stats10Hz.signFlipsPerSec, 20),
    relativeErrorPct(stats10Hz.flipIntervalMs, 50),
    relativeErrorPct(deltaFAt10MHz1ppm, 10),
    relativeErrorPct(stats100MHz.ppmAtFc, 0.05),
  ];
  const maxErr = Math.max(...errs);
  const pass = maxErr <= TOLERANCE_CLOSED_FORM_PCT;

  return {
    id: 'A10',
    group: 'A',
    title: 'LO frequency error sign flips (10 Hz -> 20/s, 50 ms) & oscillator ppm tolerances',
    expected: '10 Hz error -> 20 sign flips/s (every 50.0 ms); 1 ppm at 10 MHz = 10.0 Hz; 5 Hz at 100 MHz = 0.050 ppm',
    actual: `sim: ${flipsPerSecMeas.toFixed(1)} flips/s (every ${avgIntervalMs.toFixed(2)} ms); 1 ppm @ 10 MHz = ${deltaFAt10MHz1ppm.toFixed(1)} Hz; 5 Hz @ 100 MHz = ${stats100MHz.ppmAtFc.toFixed(3)} ppm`,
    diff: `max err ${maxErr.toFixed(3)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** X5 (formerly A10b): DSB-SC Carrier Recovery — Squaring Loop (2fc line, /2, 180 deg ambiguity) & Costas Loop (0 deg vs 180 deg lock). */
export function runTestX5(): TheoryCheckRow {
  const fsHz = 409600;
  const n = 16384; // 40 ms
  const fmHz = 1000;
  const fcHz = 20000;
  const acV = 2.0;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);
  }

  const dsb = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'dsb_sc',
    acV,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 0,
    targetMu: 0,
    dsbCarrierLeakageDb: Infinity,
  });
  const metaDsb: TxDemodMetadata = {
    scheme: 'dsb_sc',
    effectiveAcV: acV,
    kaEffectivePerV: 0,
    muTheory: 0,
    overModulated: false,
    messagePowerWatt: 0.5,
  };

  // 1) Squaring loop with unknown carrier phase 35 deg (normal + inverted 180 deg ambiguity)
  const sqNorm = demodulateSquaringLoop(dsb.samples, m, fsHz, fcHz, fmHz, 35, false, 0, metaDsb);
  const sqInv = demodulateSquaringLoop(dsb.samples, m, fsHz, fcHz, fmHz, 35, true, 0, metaDsb);

  // 2) Costas loop: 35 deg -> locks to 0 deg (+m); 145 deg -> locks to 180 deg (-m)
  const costas35 = demodulateCostasLoop(dsb.samples, m, fsHz, fcHz, fmHz, 35, 0, metaDsb);
  const costas145 = demodulateCostasLoop(dsb.samples, m, fsHz, fcHz, fmHz, 145, 0, metaDsb);

  const err2fcPct = relativeErrorPct(sqNorm.metrics.squarer2fcMeasuredV ?? 0, 1.0);
  const sqErrDeg = Math.abs(sqNorm.metrics.loopFinalErrorDeg ?? 99);
  const c35ErrDeg = Math.abs(costas35.metrics.loopFinalErrorDeg ?? 99);
  const c145Dist180 = Math.abs(180 - Math.abs(costas145.metrics.loopFinalErrorDeg ?? 0));

  const pass =
    err2fcPct <= TOLERANCE_CLOSED_FORM_PCT &&
    sqNorm.metrics.loopLocked &&
    !sqNorm.metrics.loopInverted180 &&
    sqNorm.metrics.correlation > 0.999 &&
    sqInv.metrics.loopLocked &&
    sqInv.metrics.loopInverted180 &&
    sqInv.metrics.correlation < -0.999 &&
    costas35.metrics.loopLocked &&
    !costas35.metrics.loopInverted180 &&
    costas35.metrics.correlation > 0.999 &&
    costas145.metrics.loopLocked &&
    costas145.metrics.loopInverted180 &&
    costas145.metrics.correlation < -0.999 &&
    sqErrDeg < 2.0 &&
    c35ErrDeg < 2.0 &&
    c145Dist180 < 2.0;

  return {
    id: 'X5',
    group: 'X',
    title: 'DSB-SC Carrier Recovery: Squaring Loop (2fc, /2) & Costas Loop (0/180 deg lock)',
    expected: 'Sq-Loop: 2fc line = 1.000 V, locks to 35 deg (r=+1 / inv r=-1); Costas: 35 deg -> 0 deg lock (+m), 145 deg -> 180 deg lock (-m)',
    actual: `Sq-Loop: 2fc=${(sqNorm.metrics.squarer2fcMeasuredV ?? 0).toFixed(3)} V, err=${sqErrDeg.toFixed(2)} deg (r=${sqNorm.metrics.correlation.toFixed(4)} / inv ${sqInv.metrics.correlation.toFixed(4)}); Costas: 35 deg err=${c35ErrDeg.toFixed(2)} deg (r=${costas35.metrics.correlation.toFixed(4)}), 145 deg -> 180 deg (r=${costas145.metrics.correlation.toFixed(4)})`,
    diff: `2fc err ${err2fcPct.toFixed(3)}%, max lock err ${Math.max(sqErrDeg, c35ErrDeg, c145Dist180).toFixed(2)} deg`,
    tolerance: '1% 2fc / 2 deg lock',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** N2: Free-Space Path Loss & Received Power (100 MHz @ 50 km, 10 kW, 0 dBi; 85 MHz @ 50 km & 75 km). */
export function runTestN2(): TheoryCheckRow {
  const fspl100M50k = freeSpacePathLossDb(50000, 100e6); // 106.427 dB
  const pt10kWDbm = wattsToDbm(10000); // 70.00 dBm (40.00 dBW)
  const lb100M = computeLinkBudget({
    ptDbm: pt10kWDbm,
    gtDbi: 0,
    grDbi: 0,
    freqHz: 100e6,
    distanceM: 50000,
  });
  const prDbw = lb100M.prDbm - 30; // -66.43 dBW
  const fspl85M50k = freeSpacePathLossDb(50000, 85e6); // 105.016 dB
  const fspl85M75k = freeSpacePathLossDb(75000, 85e6); // 108.538 dB

  const maxDiffDb = Math.max(
    Math.abs(fspl100M50k - 106.4),
    Math.abs(prDbw - -66.4),
    Math.abs(lb100M.prDbm - -36.4),
    Math.abs(fspl85M50k - 105.0),
    Math.abs(fspl85M75k - 108.5),
  );

  return {
    id: 'N2',
    group: 'N',
    title: 'Free-Space Path Loss & 10 kW Link (100 MHz @ 50 km; 85 MHz @ 50 & 75 km)',
    expected:
      '100 MHz, 50 km: FSPL=106.4 dB, Pr=-66.4 dBW (-36.4 dBm); 85 MHz: 105.0 dB @ 50 km, 108.5 dB @ 75 km',
    actual: `100 MHz, 50 km: FSPL=${fspl100M50k.toFixed(2)} dB, Pr=${prDbw.toFixed(2)} dBW (${lb100M.prDbm.toFixed(2)} dBm); 85 MHz: ${fspl85M50k.toFixed(2)} dB @ 50 km, ${fspl85M75k.toFixed(2)} dB @ 75 km`,
    diff: `max diff ${maxDiffDb.toFixed(3)} dB`,
    tolerance: '0.1 dB',
    status: maxDiffDb <= 0.1 ? 'PASS' : 'FAIL',
  };
}

/** N3: 5 GHz Friis Link Budget at d = 500 m (Pt = 2 dBm, Gt = Gr = 25 dBi -> FSPL = 100.40 dB, Pr = -48.40 dBm, margin = 36.60 dB). */
export function runTestN3(): TheoryCheckRow {
  const distanceM = 500;
  const lb = computeLinkBudget({
    ptDbm: 2.0,
    gtDbi: 25.0,
    grDbi: 25.0,
    freqHz: 5e9,
    distanceM,
    cableLossDb: 0,
    sensitivityDbm: -85.0,
  });
  const errFspl = Math.abs(lb.fsplDb - 100.40);
  const errPr = Math.abs(lb.prDbm - -48.40);
  const errMargin = Math.abs((lb.marginDb ?? 0) - 36.60);
  const maxDiffDb = Math.max(errFspl, errPr, errMargin);

  return {
    id: 'N3',
    group: 'N',
    title: '5 GHz Link Budget at d = 500 m (WARN-N3-DBM: Pt = 2 dBm, Gt = Gr = 25 dBi)',
    expected:
      'd = 500 m @ 5 GHz: FSPL = 100.40 dB, Pr = -48.40 dBm, margin (vs -85 dBm) = 36.60 dB',
    actual: `d = ${distanceM} m @ 5 GHz: FSPL = ${lb.fsplDb.toFixed(2)} dB, Pr = ${lb.prDbm.toFixed(2)} dBm, margin = ${(lb.marginDb ?? 0).toFixed(2)} dB`,
    diff: `max diff ${maxDiffDb.toFixed(3)} dB`,
    tolerance: '0.1 dB',
    status: maxDiffDb <= 0.1 ? 'PASS' : 'FAIL',
    methodNote:
      'WARN-N3-DBM: course slide prints Pt = "2 dB" where Pt = 2 dBm (with d = 500 m, Gt = Gr = 25 dBi) yields Pr = -48.4 dBm and 36.6 dB margin.',
  };
}

/** N7: HF SSB Receiver Intelligibility (Pr = -105 dBW, Pn = -125 dBW, NF = 15 dB, req = 10 dB). */
export function runTestN7(): TheoryCheckRow {
  const res = evaluateReceiverSnrBudget(-105, -125, 15, 10);
  const maxDiffDb = Math.max(
    Math.abs(res.snrInDb - 20),
    Math.abs(res.snrOutDb - 5),
    Math.abs(res.marginDb - -5),
  );
  const pass = maxDiffDb <= 0.1 && !res.intelligible;

  return {
    id: 'N7',
    group: 'N',
    title: 'HF SSB Receiver Intelligibility (Pr=-105 dBW, Pn=-125 dBW, NF=15 dB, req=10 dB)',
    expected: 'SNR_in = 20.0 dB, SNR_out = 5.0 dB (< 10 dB req, margin = -5.0 dB -> NOT intelligible)',
    actual: `SNR_in = ${res.snrInDb.toFixed(1)} dB, SNR_out = ${res.snrOutDb.toFixed(1)} dB (margin = ${res.marginDb.toFixed(1)} dB -> ${res.intelligible ? 'intelligible' : 'NOT intelligible'})`,
    diff: `max diff ${maxDiffDb.toFixed(2)} dB`,
    tolerance: '0.1 dB',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** N9: 40 kW Link, 80 dB Loss, N0/2 = 1e-10 W/Hz, W = 10 kHz -> PR = 4e-4 W, SNR_ref = 200 (23 dB), SNR_pre (BT=2W) = 100 (20 dB). */
export function runTestN9(): TheoryCheckRow {
  const ptWatt = 40000;
  const lossDb = 80;
  const n0TwoSided = 1e-10;
  const wHz = 10000;
  const budget = computeChannelSnrBudget(ptWatt, lossDb, n0TwoSided, wHz, 2 * wHz);

  // Also verify consistency through applyChannel() with exact attenuation & one-sided N0 = 2*(N0/2)
  const fsHz = 204800;
  const n = 4096;
  const txTone = new Float64Array(n);
  const amp = Math.sqrt(2 * ptWatt); // Power = A^2 / 2 = 40 kW
  for (let i = 0; i < n; i++) txTone[i] = amp * Math.cos((2 * Math.PI * 30000 * i) / fsHz);
  const ch = applyChannel(
    txTone,
    fsHz,
    {
      ...createDefaultChannelParams(),
      attenuationDb: lossDb,
      awgnEnabled: true,
      awgnMode: 'n0_dbm_hz',
      n0DbmPerHz: wattsToDbm(budget.n0OneSidedWPerHz),
      noiseSeed: 909,
      applyRxPreBpf: true,
    },
    {
      scheme: 'dsb_sc',
      fcHz: 30000,
      wHz,
      kaEffectivePerV: 0,
      messagePowerWatt: 0.5,
      muTheory: 0,
    },
  );

  const errPr = relativeErrorPct(budget.prWatt, 4e-4);
  const errRef = relativeErrorPct(budget.snrRefLinear, 200);
  const errPre = relativeErrorPct(budget.snrPreLinear, 100);
  const errChPr = relativeErrorPct(ch.metrics.rxPowerWatt, 4e-4);
  const errChRef = relativeErrorPct(ch.metrics.gammaBasebandLinear, 200);
  const errChPre = relativeErrorPct(ch.metrics.snrPreTheoryLinear, 100);
  const maxErrPct = Math.max(errPr, errRef, errPre, errChPr, errChRef, errChPre);

  return {
    id: 'N9',
    group: 'N',
    title: 'Channel SNR Budget (Pt=40 kW, L=80 dB, N0/2=1e-10 W/Hz, W=10 kHz, BT=2W)',
    expected: 'P_R = 4.00e-4 W (-34.0 dBW), SNR_ref = 200.0 (23.01 dB), SNR_pre(2W) = 100.0 (20.00 dB)',
    actual: `P_R = ${budget.prWatt.toExponential(2)} W (${wattsToDbw(budget.prWatt).toFixed(2)} dBW), SNR_ref = ${budget.snrRefLinear.toFixed(1)} (${budget.snrRefDb.toFixed(2)} dB), SNR_pre = ${budget.snrPreLinear.toFixed(1)} (${budget.snrPreDb.toFixed(2)} dB) [applyChannel agrees]`,
    diff: `max err ${maxErrPct.toFixed(4)}%`,
    tolerance: '1%',
    status: maxErrPct <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
    methodNote: 'WARN-N0-SIDED: two-sided N0/2 = 1e-10 W/Hz corresponds to one-sided N0 = 2e-10 W/Hz.',
  };
}

/** X1 (former N7): DSB-SC vs SSB AWGN SNR & Figure of Merit F = 1 (WARN-SSB-SNR, tightened to 0.2 dB via WT = 5120). */
export function runTestX1(): TheoryCheckRow {
  // Equal P_R = 1.0 W, W = 8 kHz, N = 131072, fs = 204.8 kHz (T = 0.64 s -> WT = 5120 independent bins, sigma = 0.06 dB)
  // Set N0 = 1.25e-6 W/Hz -> N0*W = 0.01 W -> gamma = P_R / (N0 * W) = 100 (20.00 dB)
  const fsHz = 204800;
  const n = 131072;
  const fmHz = 2000;
  const wHz = 8000;
  const fcHz = 40000;
  const n0WPerHz = 1.25e-6;
  const n0Dbm = wattsToDbm(n0WPerHz);

  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  // DSB-SC: Ac = 2.0 V -> Ps = 0.5 * Ac^2 * Pm = 1.0 W
  const dsb = modulateAmOrDsbSc(m, fsHz, wHz, {
    scheme: 'dsb_sc',
    acV: 2.0,
    fcHz,
    amControlMode: 'ka',
    kaPerV: 0,
    targetMu: 0,
    dsbCarrierLeakageDb: Infinity,
  });
  // SSB-SC: Ac = 2*sqrt(2) V -> Ps = 0.25 * Ac^2 * Pm = 1.0 W (EQUAL P_R)
  const acSsb = 2 * Math.SQRT2;
  const ssb = modulateSsb(m, fsHz, wHz, acSsb, fcHz, 'usb', 'hilbert', 0, 0);

  const chParams = {
    ...createDefaultChannelParams(),
    awgnEnabled: true,
    awgnMode: 'n0_dbm_hz' as const,
    n0DbmPerHz: n0Dbm,
    noiseSeed: 707,
    applyRxPreBpf: true,
  };

  const dsbInfo: ChannelTxInfo = {
    scheme: 'dsb_sc',
    fcHz,
    wHz,
    kaEffectivePerV: 0,
    messagePowerWatt: 0.5,
    muTheory: 0,
  };
  const ssbInfo: ChannelTxInfo = {
    scheme: 'ssb',
    fcHz,
    wHz,
    ssbSideband: 'usb',
    kaEffectivePerV: 0,
    messagePowerWatt: 0.5,
    muTheory: 0,
  };

  const chDsb = applyChannel(dsb.samples, fsHz, chParams, dsbInfo);
  const chSsb = applyChannel(ssb.samples, fsHz, chParams, ssbInfo);

  const metaDsb: TxDemodMetadata = {
    scheme: 'dsb_sc',
    effectiveAcV: 2.0,
    kaEffectivePerV: 0,
    muTheory: 0,
    overModulated: false,
    messagePowerWatt: 0.5,
  };
  const metaSsb: TxDemodMetadata = {
    scheme: 'ssb',
    effectiveAcV: acSsb,
    kaEffectivePerV: 0,
    muTheory: 0,
    overModulated: false,
    ssbSideband: 'usb',
    messagePowerWatt: 0.5,
  };

  const dsbDemodNoisy = demodulateCoherent(chDsb.rxInputSamples, m, fsHz, fcHz, wHz, 0, 0, metaDsb);
  const dsbDemodClean = demodulateCoherent(chDsb.rxCleanSignalSamples, m, fsHz, fcHz, wHz, 0, 0, metaDsb);
  const ssbDemodNoisy = demodulateCoherent(chSsb.rxInputSamples, m, fsHz, fcHz, wHz, 0, 0, metaSsb);
  const ssbDemodClean = demodulateCoherent(chSsb.rxCleanSignalSamples, m, fsHz, fcHz, wHz, 0, 0, metaSsb);

  // startFraction = 0.0: ideal FFT coherent detector has zero startup transient (preserves full periodic orthogonality)
  const snrDsb = measureOutputSnr(
    dsbDemodNoisy.recovered,
    dsbDemodClean.recovered,
    chDsb.metrics.gammaBasebandLinear,
    chDsb.metrics.snrOutTheoryDb,
    0.0,
  );
  const snrSsb = measureOutputSnr(
    ssbDemodNoisy.recovered,
    ssbDemodClean.recovered,
    chSsb.metrics.gammaBasebandLinear,
    chSsb.metrics.snrOutTheoryDb,
    0.0,
  );

  const preDiffDb = chSsb.metrics.snrPreMeasuredDb - chDsb.metrics.snrPreMeasuredDb; // ~ +3.01 dB
  const postDiffDb = Math.abs(snrSsb.snrOutMeasuredDb - snrDsb.snrOutMeasuredDb); // ~ 0 dB
  const maxSnrErrDb = Math.max(
    Math.abs(chDsb.metrics.snrPreMeasuredDb - 16.99),
    Math.abs(chSsb.metrics.snrPreMeasuredDb - 20.0),
    Math.abs(snrDsb.snrOutMeasuredDb - 20.0),
    Math.abs(snrSsb.snrOutMeasuredDb - 20.0),
    Math.abs(preDiffDb - 3.01),
  );
  const pass = maxSnrErrDb <= 0.2 && postDiffDb <= 0.2;

  return {
    id: 'X1',
    group: 'X',
    title: 'DSB-SC vs SSB AWGN SNR & Figure of Merit F = 1 (WARN-SSB-SNR)',
    expected:
      'Equal P_R, N0 (gamma=20.00 dB): DSB SNR_pre=16.99 dB vs SSB 20.00 dB (+3.01 dB); BOTH SNR_out=20.00 dB (F=1.00, 0 dB)',
    actual: `DSB: pre=${chDsb.metrics.snrPreMeasuredDb.toFixed(2)} dB, out=${snrDsb.snrOutMeasuredDb.toFixed(2)} dB (F=${snrDsb.figureOfMeritMeasuredLinear.toFixed(3)}); SSB: pre=${chSsb.metrics.snrPreMeasuredDb.toFixed(2)} dB (+${preDiffDb.toFixed(2)} dB), out=${snrSsb.snrOutMeasuredDb.toFixed(2)} dB (F=${snrSsb.figureOfMeritMeasuredLinear.toFixed(3)})`,
    diff: `max SNR err ${maxSnrErrDb.toFixed(2)} dB, post diff ${postDiffDb.toFixed(2)} dB`,
    tolerance: '0.20 dB sim (WT=5120)',
    status: pass ? 'PASS' : 'FAIL',
    methodNote:
      'WARN-SSB-SNR: SSB gains +3 dB pre-detection SNR (BT=W vs 2W) but identical post-detection SNR (F=1 for both). WT=5120 bins gives 0.06 dB 1-sigma noise variance.',
  };
}

/** X2 (former N8): Conventional AM AWGN Figure of Merit F_AM = mu^2 / (2 + mu^2) at mu = 1.0 (-4.77 dB) & mu = 0.5 (-9.54 dB). */
export function runTestX2(): TheoryCheckRow {
  const fsHz = 204800;
  const n = 65536;
  const fmHz = 1000;
  const fcHz = 20000;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  const runAmCase = (mu: number, seed: number) => {
    const mod = modulateAmOrDsbSc(m, fsHz, fmHz, {
      scheme: 'am',
      acV: 2.0,
      fcHz,
      amControlMode: 'mu',
      kaPerV: mu,
      targetMu: mu,
      dsbCarrierLeakageDb: Infinity,
    });
    const info: ChannelTxInfo = {
      scheme: 'am',
      fcHz,
      wHz: fmHz,
      kaEffectivePerV: mu,
      messagePowerWatt: 0.5,
      muTheory: mu,
    };
    const ch = applyChannel(
      mod.samples,
      fsHz,
      {
        ...createDefaultChannelParams(),
        awgnEnabled: true,
        awgnMode: 'snr_pre',
        targetSnrPreDb: 22.0,
        noiseSeed: seed,
        applyRxPreBpf: true,
      },
      info,
    );
    const meta: TxDemodMetadata = {
      scheme: 'am',
      effectiveAcV: 2.0,
      kaEffectivePerV: mu,
      muTheory: mu,
      overModulated: false,
      messagePowerWatt: 0.5,
    };
    const dNoisy = demodulateCoherent(ch.rxInputSamples, m, fsHz, fcHz, fmHz, 0, 0, meta);
    const dClean = demodulateCoherent(ch.rxCleanSignalSamples, m, fsHz, fcHz, fmHz, 0, 0, meta);
    const out = measureOutputSnr(
      dNoisy.recovered,
      dClean.recovered,
      ch.metrics.gammaBasebandLinear,
      ch.metrics.snrOutTheoryDb,
      0.0,
    );
    return { ch, out };
  };

  const c10 = runAmCase(1.0, 801);
  const c05 = runAmCase(0.5, 802);

  const f10TheoryDb = 10 * Math.log10(1 / 3);
  const f05TheoryDb = 10 * Math.log10(1 / 9);
  const err10Db = Math.abs(c10.out.figureOfMeritMeasuredDb - f10TheoryDb);
  const err05Db = Math.abs(c05.out.figureOfMeritMeasuredDb - f05TheoryDb);
  const maxErrDb = Math.max(err10Db, err05Db);

  return {
    id: 'X2',
    group: 'X',
    title: 'Conventional AM Figure of Merit F = mu^2 / (2 + mu^2) in AWGN',
    expected:
      'mu=1.0: F=0.333 (-4.77 dB, SNR_out=20.24 dB); mu=0.5: F=0.111 (-9.54 dB, SNR_out=15.47 dB)',
    actual: `mu=1.0: F=${c10.out.figureOfMeritMeasuredLinear.toFixed(3)} (${c10.out.figureOfMeritMeasuredDb.toFixed(2)} dB, out=${c10.out.snrOutMeasuredDb.toFixed(2)} dB); mu=0.5: F=${c05.out.figureOfMeritMeasuredLinear.toFixed(3)} (${c05.out.figureOfMeritMeasuredDb.toFixed(2)} dB, out=${c05.out.snrOutMeasuredDb.toFixed(2)} dB)`,
    diff: `max F err ${maxErrDb.toFixed(2)} dB`,
    tolerance: '0.75 dB sim',
    status: maxErrDb <= 0.75 ? 'PASS' : 'FAIL',
  };
}

/** X3 (former N9): AM Envelope Detector Threshold Collapse (SNR_pre < 10 dB) & N0/2 vs N0 convention (WARN-N0-SIDED). */
export function runTestX3(): TheoryCheckRow {
  const fsHz = 819200;
  const n = 65536;
  const fmHz = 2500;
  const fcHz = 80000;
  const mu = 0.8;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  const mod = modulateAmOrDsbSc(m, fsHz, fmHz, {
    scheme: 'am',
    acV: 2.0,
    fcHz,
    amControlMode: 'mu',
    kaPerV: mu,
    targetMu: mu,
    dsbCarrierLeakageDb: Infinity,
  });
  const info: ChannelTxInfo = {
    scheme: 'am',
    fcHz,
    wHz: fmHz,
    kaEffectivePerV: mu,
    messagePowerWatt: 0.5,
    muTheory: mu,
  };
  const meta: TxDemodMetadata = {
    scheme: 'am',
    effectiveAcV: 2.0,
    kaEffectivePerV: mu,
    muTheory: mu,
    overModulated: false,
    messagePowerWatt: 0.5,
  };

  const rcUs = 36;
  const chHigh = applyChannel(
    mod.samples,
    fsHz,
    {
      ...createDefaultChannelParams(),
      awgnEnabled: true,
      awgnMode: 'snr_pre',
      targetSnrPreDb: 22.0,
      noiseSeed: 901,
      applyRxPreBpf: true,
    },
    info,
  );
  const chLow = applyChannel(
    mod.samples,
    fsHz,
    {
      ...createDefaultChannelParams(),
      awgnEnabled: true,
      awgnMode: 'snr_pre',
      targetSnrPreDb: 0.0,
      noiseSeed: 902,
      applyRxPreBpf: true,
    },
    info,
  );
  const chDeep = applyChannel(
    mod.samples,
    fsHz,
    {
      ...createDefaultChannelParams(),
      awgnEnabled: true,
      awgnMode: 'snr_pre',
      targetSnrPreDb: -8.0,
      noiseSeed: 903,
      applyRxPreBpf: true,
    },
    info,
  );

  const postLpfHz = fmHz * 1.02;
  const envHighNoisy = idealLowpassFft(
    demodulateEnvelope(chHigh.rxInputSamples, m, fsHz, fcHz, fmHz, rcUs, meta, false).recovered,
    fsHz,
    postLpfHz,
  );
  const envHighClean = idealLowpassFft(
    demodulateEnvelope(chHigh.rxCleanSignalSamples, m, fsHz, fcHz, fmHz, rcUs, meta, false).recovered,
    fsHz,
    postLpfHz,
  );
  const envLowNoisy = idealLowpassFft(
    demodulateEnvelope(chLow.rxInputSamples, m, fsHz, fcHz, fmHz, rcUs, meta, false).recovered,
    fsHz,
    postLpfHz,
  );
  const envLowClean = idealLowpassFft(
    demodulateEnvelope(chLow.rxCleanSignalSamples, m, fsHz, fcHz, fmHz, rcUs, meta, false).recovered,
    fsHz,
    postLpfHz,
  );
  const envDeepNoisy = idealLowpassFft(
    demodulateEnvelope(chDeep.rxInputSamples, m, fsHz, fcHz, fmHz, rcUs, meta, false).recovered,
    fsHz,
    postLpfHz,
  );
  const envDeepClean = idealLowpassFft(
    demodulateEnvelope(chDeep.rxCleanSignalSamples, m, fsHz, fcHz, fmHz, rcUs, meta, false).recovered,
    fsHz,
    postLpfHz,
  );
  const cohLowNoisy = demodulateCoherent(
    chLow.rxInputSamples,
    m,
    fsHz,
    fcHz,
    postLpfHz,
    0,
    0,
    meta,
  ).recovered;
  const cohLowClean = demodulateCoherent(
    chLow.rxCleanSignalSamples,
    m,
    fsHz,
    fcHz,
    postLpfHz,
    0,
    0,
    meta,
  ).recovered;

  const snrHigh = measureOutputSnr(
    envHighNoisy,
    envHighClean,
    chHigh.metrics.gammaBasebandLinear,
    chHigh.metrics.snrOutTheoryDb,
    0.2,
  );
  const snrLow = measureOutputSnr(
    envLowNoisy,
    envLowClean,
    chLow.metrics.gammaBasebandLinear,
    chLow.metrics.snrOutTheoryDb,
    0.2,
  );
  const snrDeep = measureOutputSnr(
    envDeepNoisy,
    envDeepClean,
    chDeep.metrics.gammaBasebandLinear,
    chDeep.metrics.snrOutTheoryDb,
    0.2,
  );
  const snrCohLow = measureOutputSnr(
    cohLowNoisy,
    cohLowClean,
    chLow.metrics.gammaBasebandLinear,
    chLow.metrics.snrOutTheoryDb,
    0.2,
  );

  const twoSidedPower = 2 * chHigh.metrics.n0TwoSidedWPerHz * chHigh.metrics.preBpfBandwidthHz;
  const oneSidedPower = chHigh.metrics.n0OneSidedWPerHz * chHigh.metrics.preBpfBandwidthHz;
  const sidedErrPct = relativeErrorPct(twoSidedPower, oneSidedPower);

  const highDiffDb = Math.abs(snrHigh.snrOutMeasuredDb - chHigh.metrics.snrOutTheoryDb);
  const cohLowDiffDb = Math.abs(snrCohLow.snrOutMeasuredDb - chLow.metrics.snrOutTheoryDb);
  const lowCollapsePenaltyDb = snrLow.thresholdPenaltyDb;
  const deepCollapsePenaltyDb = snrDeep.thresholdPenaltyDb;
  const pass =
    highDiffDb <= 1.5 &&
    cohLowDiffDb <= 1.5 &&
    lowCollapsePenaltyDb >= 1.0 &&
    deepCollapsePenaltyDb >= 4.0 &&
    sidedErrPct < 1e-9;

  return {
    id: 'X3',
    group: 'X',
    title: 'AM Envelope Threshold Collapse (SNR_pre < 10 dB) & N0/2 vs N0 (WARN-N0-SIDED)',
    expected:
      '22 dB: linear F_AM (18.9 dB); 0 dB: coherent linear (-3.1 dB), envelope knee >=1 dB; -8 dB: deep collapse >=4 dB; 2*(N0/2)*B = N0*B',
    actual: `22 dB: ${snrHigh.snrOutMeasuredDb.toFixed(2)} dB (th ${chHigh.metrics.snrOutTheoryDb.toFixed(2)}); 0 dB: coh ${snrCohLow.snrOutMeasuredDb.toFixed(2)} dB vs env ${snrLow.snrOutMeasuredDb.toFixed(2)} dB (-${lowCollapsePenaltyDb.toFixed(2)} dB); -8 dB: drop -${deepCollapsePenaltyDb.toFixed(2)} dB; N0 err=${sidedErrPct.toFixed(1)}%`,
    diff: `22 dB diff ${highDiffDb.toFixed(2)} dB, 0/-8 dB drops ${lowCollapsePenaltyDb.toFixed(2)}/${deepCollapsePenaltyDb.toFixed(2)} dB`,
    tolerance: '1.5 dB linear / >=1 & >=4 dB drop',
    status: pass ? 'PASS' : 'FAIL',
    methodNote: 'WARN-N0-SIDED: N0/2 (two-sided) and N0 (one-sided) give identical band noise power N0*B.',
  };
}

/** X4 (former N10): Calibrated AWGN variance (N0 * fs / 2), BPF noise power (N0 * B_T) & Welch PSD noise floor. */
export function runTestX4(): TheoryCheckRow {
  const fsHz = 204800;
  const n = 65536;
  const fcHz = 30000;
  const wHz = 5000;
  const n0WPerHz = 1e-5;
  const n0Dbm = wattsToDbm(n0WPerHz);

  const zerosSig = new Float64Array(n);
  const ch = applyChannel(
    zerosSig,
    fsHz,
    {
      ...createDefaultChannelParams(),
      awgnEnabled: true,
      awgnMode: 'n0_dbm_hz',
      n0DbmPerHz: n0Dbm,
      noiseSeed: 1010,
      applyRxPreBpf: true,
    },
    {
      scheme: 'dsb_sc',
      fcHz,
      wHz,
      kaEffectivePerV: 0,
      messagePowerWatt: 0.5,
      muTheory: 0,
    },
  );

  const rawVarMeas = computeSignalStats(ch.rawReceivedSamples).totalPowerWatt;
  const rawVarTheory = n0WPerHz * (fsHz * 0.5);
  const bpfPowerMeas = ch.metrics.preNoisePowerMeasuredWatt;
  const bpfPowerTheory = n0WPerHz * (2 * wHz);

  const psd1 = welchPsd(ch.rawReceivedSamples, fsHz, {
    segmentLength: 1024,
    oneSided: true,
    windowType: 'hann',
  });
  let sumPsd = 0;
  let cntPsd = 0;
  for (let i = 10; i < psd1.psdLinear.length - 10; i++) {
    sumPsd += psd1.psdLinear[i];
    cntPsd++;
  }
  const meanPsd1 = sumPsd / Math.max(1, cntPsd);

  const errVar = relativeErrorPct(rawVarMeas, rawVarTheory);
  const errBpf = relativeErrorPct(bpfPowerMeas, bpfPowerTheory);
  const errPsd = relativeErrorPct(meanPsd1, n0WPerHz);
  const maxErr = Math.max(errVar, errBpf, errPsd);

  return {
    id: 'X4',
    group: 'X',
    title: 'Calibrated AWGN variance (N0*fs/2), BPF power (N0*BT) & Welch PSD floor',
    expected: `Var = ${rawVarTheory.toFixed(3)} W, BPF(10 kHz) = ${bpfPowerTheory.toFixed(3)} W, Welch PSD = ${n0WPerHz.toExponential(1)} W/Hz`,
    actual: `Var = ${rawVarMeas.toFixed(3)} W, BPF = ${bpfPowerMeas.toFixed(4)} W, Welch PSD = ${meanPsd1.toExponential(2)} W/Hz`,
    diff: `max err ${maxErr.toFixed(2)}%`,
    tolerance: '3% simulation',
    status: maxErr <= TOLERANCE_SIMULATION_PCT ? 'PASS' : 'FAIL',
  };
}

/** Y1 (extra): FM & PM definitions (Df, beta_f, beta_p, D), kf unit toggle (WARN-KF-UNITS), and FM/PM duality. */
export function runTestY1(): TheoryCheckRow {
  const fsHz = 819200;
  const n = 16384; // 20 ms -> exact integer cycles of 1 kHz & 60 kHz
  const fmHz = 1000;
  const fcHz = 60000;
  const acV = 2.0;
  const amV = 2.0;
  const kfHzPerV = 2500; // Df = 2500 * 2 = 5000 Hz -> beta_f = 5.0
  const kfRadPerSecPerV = 2 * Math.PI * kfHzPerV; // WARN-KF-UNITS equivalence
  const kpRadPerV = 1.5; // beta_p = 1.5 * 2 = 3.0 rad -> Df_pm = beta_p * fm = 3000 Hz

  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    m[i] = amV * Math.cos((2 * Math.PI * fmHz * i) / fsHz);
  }

  const fmHzMode = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: kfHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV,
  });
  const fmRadMode = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: kfRadPerSecPerV,
    kfUnit: 'rad_s_per_v',
    kpRadPerV,
  });
  const pmRes = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'pm',
    acV,
    fcHz,
    kfValue: kfHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV,
  });
  const duality = verifyFmPmDuality(m, fsHz, fmHz, fmHz, acV, fcHz, kfHzPerV, kpRadPerV);

  const kfUnitRoundTripErr = relativeErrorPct(kfToHzPerV(kfRadPerSecPerV, 'rad_s_per_v'), kfHzPerV);
  const fmDfErr = relativeErrorPct(fmHzMode.metrics.deltaFMeasuredHz, 5000);
  const fmBetaErr = relativeErrorPct(fmHzMode.metrics.betaF ?? 0, 5.0);
  const fmPeakPhiErr = relativeErrorPct(fmHzMode.metrics.peakPhaseDevRad, 5.0);
  const fmRadModeDfErr = relativeErrorPct(fmRadMode.metrics.deltaFMeasuredHz, 5000);
  const pmBetaErr = relativeErrorPct(pmRes.metrics.betaP ?? 0, 3.0);
  const pmDfErr = relativeErrorPct(pmRes.metrics.deltaFMeasuredHz, 3000);
  const maxFormulaErr = Math.max(
    kfUnitRoundTripErr,
    fmDfErr,
    fmBetaErr,
    fmPeakPhiErr,
    fmRadModeDfErr,
    pmBetaErr,
    pmDfErr,
  );
  const maxDualityErrPct = Math.max(duality.fmEquivRmsDiffPct, duality.pmEquivRmsDiffPct);

  const pass = maxFormulaErr <= TOLERANCE_CLOSED_FORM_PCT && maxDualityErrPct <= 0.5;

  return {
    id: 'Y1',
    group: 'Y',
    title: 'FM & PM deviation, beta_f/beta_p, kf Hz/V vs rad/s/V (WARN-KF-UNITS) & FM/PM duality',
    expected:
      'FM: Df=5.00 kHz, beta_f=5.00, peak phi=5.00 rad (Hz/V == rad/s/V); PM: beta_p=3.00 rad, Df=3.00 kHz; duality RMS diff < 0.5%',
    actual: `FM: Df=${(fmHzMode.metrics.deltaFMeasuredHz / 1000).toFixed(3)} kHz (rad-mode ${(fmRadMode.metrics.deltaFMeasuredHz / 1000).toFixed(3)}), beta_f=${fmHzMode.metrics.betaF?.toFixed(3)}, phi=${fmHzMode.metrics.peakPhaseDevRad.toFixed(3)} rad; PM: beta_p=${pmRes.metrics.betaP?.toFixed(3)}, Df=${(pmRes.metrics.deltaFMeasuredHz / 1000).toFixed(3)} kHz; duality int+PM=${duality.fmEquivRmsDiffPct.toFixed(4)}%, diff+FM=${duality.pmEquivRmsDiffPct.toFixed(4)}%`,
    diff: `max err ${maxFormulaErr.toFixed(3)}%, duality ${maxDualityErrPct.toFixed(4)}%`,
    tolerance: '1% closed-form / 0.5% duality',
    status: pass ? 'PASS' : 'FAIL',
    methodNote: 'WARN-KF-UNITS: kf(rad/s/V) = 2*pi*kf(Hz/V); duality maps kp = 2*pi*kf.',
  };
}

/** Y2 (extra): Angle properties — constant envelope & power Ps = Ac^2/2 across beta, superposition failure (intermod lines), AM vs FM zero crossings. */
export function runTestY2(): TheoryCheckRow {
  const fsHz = 819200;
  const n = 16384; // 20 ms
  const fcHz = 60000;
  const acV = 2.0; // Ps_theory = Ac^2 / 2 = 2.000 W
  const fmHz = 1000;

  const powerRows = evaluateConstantPowerSweep(fsHz, n, fcHz, acV, fmHz, 'fm');
  const maxPowerErrPct = Math.max(...powerRows.map((r) => r.powerErrPct));
  const maxEnvRipplePct = Math.max(...powerRows.map((r) => r.envelopeRipplePct));

  const nonlin = evaluateAngleNonlinearity(fsHz, n, fcHz, acV, 'fm', 2500, 2.0, 1000, 0.8, 2500, 0.8);

  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);
  const fmSig = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: 12000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 2.0,
  });
  const zc = compareZeroCrossingsAmVsAngle(m, fmSig.samples, fsHz, fcHz, acV, fmHz, 120);

  const pass =
    maxPowerErrPct <= TOLERANCE_CLOSED_FORM_PCT &&
    maxEnvRipplePct <= 0.5 &&
    nonlin.superpositionRmsDiffPct > 25 &&
    nonlin.actualIntermodSumAmpV > 0.1 &&
    nonlin.linearIntermodSumAmpV < 0.01 &&
    zc.amStats.peakToPeakSpreadPct < 2.0 &&
    zc.angleStats.peakToPeakSpreadPct > 30.0;

  return {
    id: 'Y2',
    group: 'Y',
    title: 'Angle properties: constant Ps=Ac^2/2 & envelope, superposition failure (intermod), zero-crossing spread',
    expected:
      'Ps=2.000 W (+/-1%) & env ripple <0.5% for beta=0.2..5; nonlin RMS >25% with fc+f1+f2 intermod (>0.1 V vs <0.01 V linear); ZC spread AM <2% vs FM >30%',
    actual: `max Ps err=${maxPowerErrPct.toFixed(3)}%, max env ripple=${maxEnvRipplePct.toFixed(3)}%; nonlin RMS=${nonlin.superpositionRmsDiffPct.toFixed(1)}%, intermod(fc+f1+f2)=${nonlin.actualIntermodSumAmpV.toFixed(3)} V vs ${nonlin.linearIntermodSumAmpV.toFixed(4)} V; ZC spread AM=${zc.amStats.peakToPeakSpreadPct.toFixed(2)}% vs FM=${zc.angleStats.peakToPeakSpreadPct.toFixed(1)}%`,
    diff: `Ps err ${maxPowerErrPct.toFixed(3)}%, ripple ${maxEnvRipplePct.toFixed(3)}%`,
    tolerance: '1% power / 0.5% env / qualitative demos',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** B1: Pulse message m = +/-1 V pulses, kf = 1e5 Hz/V, kp = pi/2 rad/V, fc = 100 MHz (scaled 1000x in sim, ratios preserved). */
export function runTestB1(): TheoryCheckRow {
  const scale = 1000; // 100 MHz -> 100 kHz, 1e5 Hz/V -> 100 Hz/V (preserves Df/fc = 1e-3)
  const fsSimHz = 1024000;
  const n = 8192; // 8 ms -> 4 full 500 Hz bipolar pulses
  const fcSimHz = 100e6 / scale; // 100 kHz
  const kfSimHzPerV = 1e5 / scale; // 100 Hz/V
  const kpRadPerV = Math.PI / 2;
  const pulseFreqHz = 500;

  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsSimHz;
    m[i] = Math.sin(2 * Math.PI * pulseFreqHz * t) >= 0 ? 1.0 : -1.0;
  }

  const fmRes = modulateAngle(m, fsSimHz, pulseFreqHz, pulseFreqHz, {
    scheme: 'fm',
    acV: 2.0,
    fcHz: fcSimHz,
    kfValue: kfSimHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV,
  });
  const pmRes = modulateAngle(m, fsSimHz, pulseFreqHz, pulseFreqHz, {
    scheme: 'pm',
    acV: 2.0,
    fcHz: fcSimHz,
    kfValue: kfSimHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV,
  });

  // Measure high/low FM instantaneous frequency states (scaled back by 1000x to real MHz)
  let fHighSim = -Infinity;
  let fLowSim = Infinity;
  for (let i = 0; i < n; i++) {
    if (fmRes.instFreqHz[i] > fHighSim) fHighSim = fmRes.instFreqHz[i];
    if (fmRes.instFreqHz[i] < fLowSim) fLowSim = fmRes.instFreqHz[i];
  }
  const fHighMHz = (fHighSim * scale) / 1e6;
  const fLowMHz = (fLowSim * scale) / 1e6;
  const freqJumpKHz = ((fHighSim - fLowSim) * scale) / 1e3;

  // Measure PM edge phase step (max |phi[i] - phi[i-1]| at pulse transitions) and dm/dt coeff kp/(2*pi)
  let maxPmPhaseStepRad = 0;
  for (let i = 1; i < n; i++) {
    const step = Math.abs(pmRes.phaseDevRad[i] - pmRes.phaseDevRad[i - 1]);
    if (step > maxPmPhaseStepRad) maxPmPhaseStepRad = step;
  }
  const pmDerivCoeff = kpRadPerV / (2 * Math.PI); // 0.25 = 1/4

  const maxErrPct = Math.max(
    relativeErrorPct(fHighMHz, 100.1),
    relativeErrorPct(fLowMHz, 99.9),
    relativeErrorPct(freqJumpKHz, 200.0),
    relativeErrorPct(maxPmPhaseStepRad, Math.PI),
    relativeErrorPct(pmDerivCoeff, 0.25),
  );

  return {
    id: 'B1',
    group: 'B',
    title: 'Pulse +/-1 V FM & PM (kf=1e5 Hz/V, kp=pi/2 rad/V, fc=100 MHz scaled 1000x)',
    expected:
      'FM: 100.1 / 99.9 MHz, jump 200.0 kHz at edges; PM: fi = fc + (1/4) dm/dt, phase step pi = 3.1416 rad at edges',
    actual: `FM: ${fHighMHz.toFixed(3)} / ${fLowMHz.toFixed(3)} MHz, jump ${freqJumpKHz.toFixed(1)} kHz; PM: coeff=${pmDerivCoeff.toFixed(4)} (1/4), edge step=${maxPmPhaseStepRad.toFixed(4)} rad`,
    diff: `max err ${maxErrPct.toFixed(4)}%`,
    tolerance: '1%',
    status: maxErrPct <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
    methodNote: 'Simulated at 1000x scaled frequency (fc_sim=100 kHz, kf_sim=100 Hz/V) with exact Df/fc ratio preserved.',
  };
}

/** B2: Tone FM (Df=5 kHz, fm=2 kHz -> beta=2.5, BT=14 kHz; Ax3 & fm=1 kHz -> Df=15 kHz, beta=15, BT=32 kHz) vs PM (beta_p=7.5 rad, Df=7.5 kHz, BT=17 kHz). */
export function runTestB2(): TheoryCheckRow {
  const fsHz = 1024000;
  const n = 16384; // 16 ms -> exact integer cycles of 1 kHz & 2 kHz
  const fcHz = 100000;
  const acV = 2.0;

  const makeTone = (ampV: number, fmHz: number) => {
    const m = new Float64Array(n);
    for (let i = 0; i < n; i++) m[i] = ampV * Math.cos((2 * Math.PI * fmHz * i) / fsHz);
    return m;
  };

  // Case 1: FM Df = 5 kHz, fm = 2 kHz (A = 1 V, kf = 5000 Hz/V)
  const fm1 = modulateAngle(makeTone(1.0, 2000), fsHz, 2000, 2000, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: 5000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 2.5,
  });
  // Case 2: FM amplitude x3 (A = 3 V) and fm = 1 kHz
  const fm2 = modulateAngle(makeTone(3.0, 1000), fsHz, 1000, 1000, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: 5000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 2.5,
  });
  // Case 3: Same as PM (kp = 2.5 rad/V so initial beta_p = 2.5, then A x3 = 3 V & fm = 1 kHz)
  const pm2 = modulateAngle(makeTone(3.0, 1000), fsHz, 1000, 1000, {
    scheme: 'pm',
    acV,
    fcHz,
    kfValue: 5000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 2.5,
  });

  const maxErrPct = Math.max(
    relativeErrorPct(fm1.metrics.betaF ?? 0, 2.5),
    relativeErrorPct(fm1.metrics.carsonBwHz / 1000, 14.0),
    relativeErrorPct(fm2.metrics.deltaFMeasuredHz / 1000, 15.0),
    relativeErrorPct(fm2.metrics.betaF ?? 0, 15.0),
    relativeErrorPct(fm2.metrics.carsonBwHz / 1000, 32.0),
    relativeErrorPct(pm2.metrics.betaP ?? 0, 7.5),
    relativeErrorPct(pm2.metrics.deltaFMeasuredHz / 1000, 7.5),
    relativeErrorPct(pm2.metrics.carsonBwHz / 1000, 17.0),
  );

  return {
    id: 'B2',
    group: 'B',
    title: 'Tone FM vs PM scaling (Df=5 kHz, fm=2 kHz -> Ax3, fm=1 kHz)',
    expected:
      'FM1: beta=2.5, BT=14 kHz; FM2(Ax3,1 kHz): Df=15 kHz, beta=15, BT=32 kHz; PM2: beta_p=7.5 rad, Df=7.5 kHz, BT=17 kHz',
    actual: `FM1: beta=${fm1.metrics.betaF?.toFixed(2)}, BT=${(fm1.metrics.carsonBwHz / 1000).toFixed(1)} kHz; FM2: Df=${(fm2.metrics.deltaFMeasuredHz / 1000).toFixed(2)} kHz, beta=${fm2.metrics.betaF?.toFixed(2)}, BT=${(fm2.metrics.carsonBwHz / 1000).toFixed(1)} kHz; PM2: beta_p=${pm2.metrics.betaP?.toFixed(2)} rad, Df=${(pm2.metrics.deltaFMeasuredHz / 1000).toFixed(2)} kHz, BT=${(pm2.metrics.carsonBwHz / 1000).toFixed(1)} kHz`,
    diff: `max err ${maxErrPct.toFixed(3)}%`,
    tolerance: '1%',
    status: maxErrPct <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/** B3: FM broadcast (Df=75 kHz, W=15 kHz -> D=5, BT=180 kHz, 200 kHz channel, 10 kHz guard) & Two-way radio (Df=2.5 & 5 kHz, W=3 kHz). */
export function runTestB3(): TheoryCheckRow {
  const bcast = computeCarsonBandwidth(75000, 15000);
  const guardEachSideKhz = (200 - bcast.carsonBwHz / 1000) / 2;
  const twoWayNarrow = computeCarsonBandwidth(2500, 3000);
  const twoWayWide = computeCarsonBandwidth(5000, 3000);

  const maxErrPct = Math.max(
    relativeErrorPct(bcast.deviationRatioD, 5.0),
    relativeErrorPct(bcast.carsonBwHz / 1000, 180.0),
    relativeErrorPct(guardEachSideKhz, 10.0),
    relativeErrorPct(twoWayNarrow.deviationRatioD, 2.5 / 3.0),
    relativeErrorPct(twoWayNarrow.carsonBwHz / 1000, 11.0),
    relativeErrorPct(twoWayWide.deviationRatioD, 5.0 / 3.0),
    relativeErrorPct(twoWayWide.carsonBwHz / 1000, 16.0),
  );

  return {
    id: 'B3',
    group: 'B',
    title: 'FM Broadcast (75/15 kHz) & Two-Way Radio (2.5/3 & 5/3 kHz) Carson Bandwidth',
    expected:
      'Broadcast: D=5.00, BT=180 kHz (200 kHz ch, 10 kHz guard); Two-way: D=0.83, BT=11 kHz (2.5 kHz) & D=1.67, BT=16 kHz (5 kHz)',
    actual: `Broadcast: D=${bcast.deviationRatioD.toFixed(2)}, BT=${(bcast.carsonBwHz / 1000).toFixed(1)} kHz (guard ${guardEachSideKhz.toFixed(1)} kHz); Two-way: D=${twoWayNarrow.deviationRatioD.toFixed(2)}, BT=${(twoWayNarrow.carsonBwHz / 1000).toFixed(1)} kHz & D=${twoWayWide.deviationRatioD.toFixed(2)}, BT=${(twoWayWide.carsonBwHz / 1000).toFixed(1)} kHz`,
    diff: `max err ${maxErrPct.toFixed(4)}%`,
    tolerance: '1%',
    status: maxErrPct <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/** B4: Bessel values J0/J1/J2(1), J0/J1(5), J0 zeros (2.405, 5.520, 8.654), sum(Jn^2)=1 & simulated spectrum line heights. */
export function runTestB4(): TheoryCheckRow {
  const j0_1 = besselJ(0, 1);
  const j1_1 = besselJ(1, 1);
  const j2_1 = besselJ(2, 1);
  const j0_5 = besselJ(0, 5);
  const j1_5 = besselJ(1, 5);
  const zeros = findJ0Zeros(3);

  const testBetas = [0.5, 1.0, 2.405, 5.0, 10.0];
  let maxSumErrPct = 0;
  for (const b of testBetas) {
    const s = computeBesselSpectrum(b, 2.0, 60000, 1000, Math.ceil(b + 16));
    maxSumErrPct = Math.max(maxSumErrPct, relativeErrorPct(s.sumJnSquared, 1.0));
  }

  // Verify simulated FM tone line heights match Ac * |Jn(beta)| at beta = 1 and beta = 5
  const fsHz = 819200;
  const n = 16384; // 20 ms -> exact bin alignment for 1 kHz & 60 kHz
  const fcHz = 60000;
  const fmHz = 1000;
  const acV = 2.0;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  const fmB1 = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: 1000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 1,
  });
  const fmB5 = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'fm',
    acV,
    fcHz,
    kfValue: 5000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 5,
  });

  const simErrPct = Math.max(
    relativeErrorPct(measureToneAmplitudeAtFreq(fmB1.samples, fsHz, fcHz), acV * Math.abs(j0_1)),
    relativeErrorPct(measureToneAmplitudeAtFreq(fmB1.samples, fsHz, fcHz + fmHz), acV * Math.abs(j1_1)),
    relativeErrorPct(measureToneAmplitudeAtFreq(fmB1.samples, fsHz, fcHz + 2 * fmHz), acV * Math.abs(j2_1)),
    relativeErrorPct(measureToneAmplitudeAtFreq(fmB5.samples, fsHz, fcHz), acV * Math.abs(j0_5)),
    relativeErrorPct(measureToneAmplitudeAtFreq(fmB5.samples, fsHz, fcHz + fmHz), acV * Math.abs(j1_5)),
  );

  const formulaErrPct = Math.max(
    relativeErrorPct(j0_1, 0.7652),
    relativeErrorPct(j1_1, 0.4401),
    relativeErrorPct(j2_1, 0.1149),
    relativeErrorPct(j0_5, -0.1776),
    relativeErrorPct(j1_5, -0.3276),
    relativeErrorPct(zeros[0], 2.405),
    relativeErrorPct(zeros[1], 5.520),
    relativeErrorPct(zeros[2], 8.654),
    maxSumErrPct,
  );
  const maxErrPct = Math.max(formulaErrPct, simErrPct);

  return {
    id: 'B4',
    group: 'B',
    title: 'Bessel Jn(beta) values, J0 carrier nulls, sum(Jn^2)=1 & simulated line heights',
    expected:
      'J0/1/2(1)=0.7652/0.4401/0.1149; J0/1(5)=-0.1776/-0.3276; nulls 2.405/5.520/8.654; sum Jn^2=1; sim lines match Ac|Jn|',
    actual: `J(1)=${j0_1.toFixed(4)}/${j1_1.toFixed(4)}/${j2_1.toFixed(4)}; J(5)=${j0_5.toFixed(4)}/${j1_5.toFixed(4)}; nulls=${zeros.map((z) => z.toFixed(3)).join('/')}; sum err=${maxSumErrPct.toExponential(1)}%; sim line err=${simErrPct.toFixed(3)}%`,
    diff: `max err ${maxErrPct.toFixed(3)}%`,
    tolerance: '1%',
    status: maxErrPct <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
    methodNote: 'WARN-BESSEL-LABEL: (beta/2)^n/n! is the small-beta approximation (slide mislabels it "large beta").',
  };
}

/** B5: N98 exact from Bessel power vs floor(beta) + 1 for beta = 0.5, 1, 2, 5, 10 => 1, 2, 3, 6, 11; BT = 2, 4, 6, 12, 22 fm. */
export function runTestB5(): TheoryCheckRow {
  const rows = computeN98Table([0.5, 1, 2, 5, 10]);
  const expectedN = [1, 2, 3, 6, 11];
  const expectedBt = [2, 4, 6, 12, 22];

  const exactMatch = rows.every(
    (r, idx) =>
      r.n98Exact === expectedN[idx] &&
      r.nFloorPlus1 === expectedN[idx] &&
      r.btN98OverFm === expectedBt[idx] &&
      r.powerInN98Pct >= 98.0,
  );

  return {
    id: 'B5',
    group: 'B',
    title: 'N98 exact (from Bessel 98% power) vs floor(beta) + 1 table',
    expected: 'beta = 0.5, 1, 2, 5, 10 -> N98 = 1, 2, 3, 6, 11 (matches floor+1); BT/fm = 2, 4, 6, 12, 22',
    actual: `N98 = ${rows.map((r) => r.n98Exact).join(', ')} (floor+1 = ${rows.map((r) => r.nFloorPlus1).join(', ')}); BT/fm = ${rows.map((r) => r.btN98OverFm).join(', ')}`,
    diff: exactMatch ? '0 mismatch (exact)' : 'mismatch',
    tolerance: 'exact integer match',
    status: exactMatch ? 'PASS' : 'FAIL',
  };
}

/** B6: Multitone s = 10 cos(wc t + 4 sin(1000 pi t) * 2 sin(2000 pi t)) = 10 cos(wc t + 4[cos 1000 pi t - cos 3000 pi t]). */
export function runTestB6(): TheoryCheckRow {
  const res = analyzeMultitoneB6(819200, 16384, 100000);
  const maxErrPct = Math.max(
    relativeErrorPct(res.psMeasuredWatt, 50.0),
    relativeErrorPct(res.maxPhaseMeasuredRad, 6.1584),
    relativeErrorPct(res.deltaFMeasuredHz / 1000, 8.0),
    relativeErrorPct(res.wHz / 1000, 1.5),
    relativeErrorPct(res.carsonBtHz / 1000, 19.0),
    relativeErrorPct(res.carsonBtX4FmHz / 1000, 28.0),
    relativeErrorPct(res.carsonBtX4PmHz / 1000, 76.0),
  );
  const pass = maxErrPct <= TOLERANCE_CLOSED_FORM_PCT && res.identityRmsDiff < 1e-11;

  return {
    id: 'B6',
    group: 'B',
    title: 'Multitone 10 cos(wc t + 4[cos 1000 pi t - cos 3000 pi t]), fc=1 MHz & x4 freq scaling',
    expected:
      'Ps=50.0 W, max|phi|=6.158 rad (at cos=1/sqrt3), Df=8.0 kHz, W=1.5 kHz, BT=19.0 kHz; freq x4: FM BT=28.0 kHz, PM BT=76.0 kHz',
    actual: `Ps=${res.psMeasuredWatt.toFixed(2)} W, max|phi|=${res.maxPhaseMeasuredRad.toFixed(3)} rad, Df=${(res.deltaFMeasuredHz / 1000).toFixed(2)} kHz, W=${(res.wHz / 1000).toFixed(1)} kHz, BT=${(res.carsonBtHz / 1000).toFixed(1)} kHz; x4: FM=${(res.carsonBtX4FmHz / 1000).toFixed(1)} kHz, PM=${(res.carsonBtX4PmHz / 1000).toFixed(1)} kHz (id diff=${res.identityRmsDiff.toExponential(1)})`,
    diff: `max err ${maxErrPct.toFixed(3)}%`,
    tolerance: '1%',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** B7: FM vs PM bandwidth vs fm (Df = 75 kHz fixed vs beta_p = 5 fixed, fm = 0.5-15 kHz). */
export function runTestB7(): TheoryCheckRow {
  const sw = computeFmVsPmBandwidthSweep(75000, 5.0, 500, 15000, 60);
  const maxErrPct = Math.max(
    relativeErrorPct(sw.fmAtMinKhz, 151.0),
    relativeErrorPct(sw.fmAtMaxKhz, 180.0),
    relativeErrorPct(sw.pmAtMinKhz, 6.0),
    relativeErrorPct(sw.pmAtMaxKhz, 180.0),
  );

  return {
    id: 'B7',
    group: 'B',
    title: 'FM vs PM Carson bandwidth vs fm (Df=75 kHz fixed vs beta_p=5 fixed, fm 0.5-15 kHz)',
    expected: 'Both 180.0 kHz at fm=15 kHz; FM 151.0-180.0 kHz; PM 6.0-180.0 kHz',
    actual: `FM: ${sw.fmAtMinKhz.toFixed(1)}-${sw.fmAtMaxKhz.toFixed(1)} kHz; PM: ${sw.pmAtMinKhz.toFixed(1)}-${sw.pmAtMaxKhz.toFixed(1)} kHz (meet at ${sw.fmAtMaxKhz.toFixed(1)} kHz @ 15 kHz)`,
    diff: `max err ${maxErrPct.toFixed(4)}%`,
    tolerance: '1%',
    status: maxErrPct <= TOLERANCE_CLOSED_FORM_PCT ? 'PASS' : 'FAIL',
  };
}

/**
 * B8: Armstrong 96 MHz: f1=200 kHz, beta1=0.2 at 50 Hz (Df1=10 Hz),
 * x75 (3x5x5) -> 15 MHz, 750 Hz; mixer LO 14.04 MHz (difference) -> 0.96 MHz;
 * x100 (4x5x5) -> 96 MHz, 75 kHz, beta=5 at 15 kHz; N=7500=75x100;
 * legacy beta1=0.02 at 15 kHz => 6 at 50 Hz (not narrowband).
 */
export function runTestB8(): TheoryCheckRow {
  const des = designArmstrongTransmitter(ARMSTRONG_B8_PRESET);
  const sim = simulateArmstrongMultiplierAndMixer();

  const st1 = des.stages[1]; // x75 -> 15 MHz, 750 Hz
  const st2 = des.stages[2]; // mixer LO 14.04 MHz -> 0.96 MHz, 750 Hz
  const st3 = des.stages[3]; // x100 -> 96 MHz, 75 kHz, beta=5 @ 15 kHz

  const errs = [
    relativeErrorPct(des.df1Hz, 10),
    relativeErrorPct(st1.carrierHz, 15e6),
    relativeErrorPct(st1.dfHz, 750),
    relativeErrorPct(des.fLoHz, 14.04e6),
    relativeErrorPct(st2.carrierHz, 0.96e6),
    relativeErrorPct(st2.dfHz, 750),
    relativeErrorPct(st3.carrierHz, 96e6),
    relativeErrorPct(st3.dfHz, 75e3),
    relativeErrorPct(des.finalBetaAtFmHigh, 5.0),
    relativeErrorPct(des.nTotalActual, 7500),
    relativeErrorPct(des.legacyComparison.legacyBetaAtFmLow, 6.0),
  ];
  const maxFormulaErrPct = Math.max(...errs);

  // Scaled passband simulation check (f1=8 kHz -> x3 -> Mix LO 16 kHz -> x5 => 40 kHz, Df=1536 Hz)
  const simFcErrPct = relativeErrorPct(sim.measuredFcOutHz, sim.expectedFcOutHz);
  const simDfErrPct = relativeErrorPct(sim.measuredDfOutHz, sim.expectedDfOutHz);
  const simMixDfErrPct = relativeErrorPct(sim.measuredDf3Hz, sim.measuredDf2Hz);

  const pass =
    maxFormulaErrPct <= TOLERANCE_CLOSED_FORM_PCT &&
    simFcErrPct <= 0.5 &&
    simDfErrPct <= TOLERANCE_SIMULATION_PCT &&
    simMixDfErrPct <= 1.0 &&
    des.isBeta1NarrowbandSafe &&
    !des.legacyComparison.isNarrowbandValid &&
    des.arctanDistortionAtBeta1.thdPct < 0.5 &&
    des.legacyComparison.arctanThdAtFmLowPct > 20;

  return {
    id: 'B8',
    group: 'B',
    title: 'Armstrong 96 MHz (x75, LO 14.04 MHz, x100, N=7500) & legacy beta1=0.02 @ 15 kHz',
    expected:
      'Df1=10 Hz; x75->15 MHz/750 Hz; LO 14.04 MHz->0.96 MHz; x100->96 MHz/75 kHz (beta=5 @ 15 kHz, N=7500); legacy=6.0 @ 50 Hz (not NB); sim Df x15',
    actual: `Df1=${des.df1Hz.toFixed(0)} Hz; x75(${st1.factorization})->${(st1.carrierHz / 1e6).toFixed(1)} MHz/${st1.dfHz.toFixed(0)} Hz; LO=${(des.fLoHz / 1e6).toFixed(2)} MHz->${(st2.carrierHz / 1e6).toFixed(2)} MHz; x100(${st3.factorization})->${(st3.carrierHz / 1e6).toFixed(1)} MHz/${(st3.dfHz / 1e3).toFixed(1)} kHz (beta=${des.finalBetaAtFmHigh.toFixed(2)}, N=${des.nTotalActual}); legacy=${des.legacyComparison.legacyBetaAtFmLow.toFixed(1)} (THD ${des.legacyComparison.arctanThdAtFmLowPct.toFixed(1)}% vs ${des.arctanDistortionAtBeta1.thdPct.toFixed(2)}%); sim Df err=${simDfErrPct.toFixed(2)}%`,
    diff: `formula err ${maxFormulaErrPct.toFixed(4)}%, sim Df err ${simDfErrPct.toFixed(2)}%`,
    tolerance: '1% closed-form / 3% sim',
    status: pass ? 'PASS' : 'FAIL',
    methodNote: 'WARN-ARMSTRONG-LEGACY: Always design beta1 <= 0.2-0.3 at the lowest fm (50 Hz), never at 15 kHz.',
  };
}

/** B9: Phase noise multiplication: x75 => +37.5 dB; x7500 => +77.5 dB (20 log10 N) + simulated x5 check. */
export function runTestB9(): TheoryCheckRow {
  const pn75Db = phaseNoiseIncreaseDb(75); // 37.5012 dB
  const pn7500Db = phaseNoiseIncreaseDb(7500); // 77.5012 dB
  const simX5 = simulatePhaseNoiseMultiplication(5); // theory +13.9794 dB

  const diff75Db = Math.abs(pn75Db - 37.5);
  const diff7500Db = Math.abs(pn7500Db - 77.5);
  const simDiffDb = Math.abs(simX5.measuredIncreaseDb - simX5.theoryIncreaseDb);
  const pass = diff75Db <= 0.05 && diff7500Db <= 0.05 && simDiffDb <= 0.35;

  return {
    id: 'B9',
    group: 'B',
    title: 'Frequency-multiplier phase noise increase: 20 log10(N) (x75, x7500 & sim x5)',
    expected: 'x75 => +37.5 dB; x7500 => +77.5 dB; sim x5 => +13.98 dB',
    actual: `x75: +${pn75Db.toFixed(2)} dB; x7500: +${pn7500Db.toFixed(2)} dB; sim x5: +${simX5.measuredIncreaseDb.toFixed(2)} dB (th +${simX5.theoryIncreaseDb.toFixed(2)} dB)`,
    diff: `formula max ${Math.max(diff75Db, diff7500Db).toFixed(3)} dB, sim ${simDiffDb.toFixed(2)} dB`,
    tolerance: '0.05 dB formula / 0.35 dB sim',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/** B10: FM broadcast band efficiency: 103 channels x 15 kHz / 21 MHz (87.5-108.5 MHz) = 7.4%. */
export function runTestB10(): TheoryCheckRow {
  const eff = computeFmBroadcastEfficiency(103, 15000, 87.5e6, 108.5e6);
  const expectedPct = (103 * 15000) / 21e6 * 100; // 7.35714% (~7.4%)
  const diffPctPts = Math.abs(eff.efficiencyPct - 7.35714);

  return {
    id: 'B10',
    group: 'B',
    title: 'FM broadcast band spectral efficiency (103 ch x 15 kHz / 21 MHz, 87.5-108.5 MHz)',
    expected: `7.4% (${expectedPct.toFixed(2)}%)`,
    actual: `${eff.efficiencyPct.toFixed(2)}% (${eff.efficiencyPct.toFixed(1)}%)`,
    diff: `${diffPctPts.toFixed(4)} % pts`,
    tolerance: '0.1 % pts',
    status: diffPctPts <= 0.1 ? 'PASS' : 'FAIL',
    methodNote: 'Computed here as 103 * 15 kHz / 21 MHz = 7.36% (7.4%); confirm instructor intended channel count.',
  };
}

/**
 * Y3 (Extra — S2-07): Slope-detector condition (2*kf*|m|max)/BT < 1 & PM demodulator chain.
 * Verifies linear-slope BPF recovers cleanly when ratio = 0.625 < 1, distorts when ratio = 1.25 > 1,
 * and PM demodulator chain (diff -> env -> DC block -> integrate) recovers m(t) cleanly.
 */
export function runTestY3(): TheoryCheckRow {
  const fsHz = 262_144;
  const n = 16_384;
  const fcHz = 40_000;
  const fmHz = 1_024;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  // Case 1: Df = 5 kHz, BT = 16 kHz -> ratio = 10 / 16 = 0.625 < 1 (clean)
  const fmOk = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'fm',
    acV: 2.0,
    fcHz,
    kfValue: 5_000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 3.0,
  });
  const slopeOk = demodulateSlopeDiscriminator(fmOk.samples, m, fsHz, fcHz, 5_000, fmHz, {
    model: 'linear_slope_bpf',
    btHz: 16_000,
    useLimiter: true,
  });

  // Case 2: Df = 10 kHz, BT = 16 kHz -> ratio = 20 / 16 = 1.25 > 1 (clips/folds over peak!)
  const fmClip = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'fm',
    acV: 2.0,
    fcHz,
    kfValue: 10_000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 3.0,
  });
  const slopeClip = demodulateSlopeDiscriminator(fmClip.samples, m, fsHz, fcHz, 10_000, fmHz, {
    model: 'linear_slope_bpf',
    btHz: 16_000,
    useLimiter: true,
  });

  // Case 3: PM demodulator chain (kp = 2.5 rad/V)
  const pmMod = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'pm',
    acV: 2.0,
    fcHz,
    kfValue: 5_000,
    kfUnit: 'hz_per_v',
    kpRadPerV: 2.5,
  });
  const pmDem = demodulatePmChain(pmMod.samples, m, fsHz, fcHz, 2.5, fmHz, true);

  const pass =
    slopeOk.conditionSatisfied &&
    Math.abs(slopeOk.slopeConditionRatio - 0.625) < 0.01 &&
    slopeOk.rmsErrorPct <= 3.0 &&
    slopeOk.correlation >= 0.995 &&
    !slopeClip.conditionSatisfied &&
    Math.abs(slopeClip.slopeConditionRatio - 1.25) < 0.01 &&
    slopeClip.rmsErrorPct >= 15.0 &&
    pmDem.rmsErrorPct <= 3.0 &&
    pmDem.correlation >= 0.995;

  return {
    id: 'Y3',
    group: 'Y',
    title: 'Slope-detector condition (2 kf |m|max)/BT < 1 & PM demodulator chain',
    expected:
      'Ratio 0.625 (<1): RMS err < 3% (r>0.995); Ratio 1.25 (>1): clip distortion > 15%; PM chain: RMS err < 3% (r>0.995)',
    actual: `OK(0.625): err=${slopeOk.rmsErrorPct.toFixed(2)}% (r=${slopeOk.correlation.toFixed(4)}); Clip(1.25): err=${slopeClip.rmsErrorPct.toFixed(1)}% (r=${slopeClip.correlation.toFixed(3)}); PM chain: err=${pmDem.rmsErrorPct.toFixed(2)}% (r=${pmDem.correlation.toFixed(4)})`,
    diff: `OK err ${slopeOk.rmsErrorPct.toFixed(2)}%, PM err ${pmDem.rmsErrorPct.toFixed(2)}%`,
    tolerance: '3% linear / >15% clip',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * Y4 (Extra — S2-07): PLL FM demodulator tracking v(t) = (kf / kv) * m(t).
 * Tests locked tracking at two distinct VCO sensitivities (kv=2.5 kHz/V -> gain 2.00;
 * kv=10 kHz/V -> gain 0.50) and verifies small-angle phase detector e(t) ~ sin(phi1 - phi2).
 */
export function runTestY4(): TheoryCheckRow {
  const fsHz = 262_144;
  const n = 16_384;
  const fcHz = 50_000;
  const fmHz = 1_024;
  const kfHzPerV = 5_000;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.cos((2 * Math.PI * fmHz * i) / fsHz);

  const fmMod = modulateAngle(m, fsHz, fmHz, fmHz, {
    scheme: 'fm',
    acV: 2.0,
    fcHz,
    kfValue: kfHzPerV,
    kfUnit: 'hz_per_v',
    kpRadPerV: 3.0,
  });

  // Test 1: kv = 2.5 kHz/V -> expected v(t) = 2.00 * m(t)
  const pll2x = demodulatePllFm(fmMod.samples, m, fsHz, fcHz, kfHzPerV, fmHz, {
    kvHzPerV: 2_500,
    loopBandwidthHz: 10_000,
    useLimiter: true,
  });

  // Test 2: kv = 10 kHz/V -> expected v(t) = 0.50 * m(t)
  const pllHalf = demodulatePllFm(fmMod.samples, m, fsHz, fcHz, kfHzPerV, fmHz, {
    kvHzPerV: 10_000,
    loopBandwidthHz: 10_000,
    useLimiter: true,
  });

  const gainErr2xPct = relativeErrorPct(pll2x.measuredGainRatio, 2.0);
  const gainErrHalfPct = relativeErrorPct(pllHalf.measuredGainRatio, 0.5);
  const maxGainErrPct = Math.max(gainErr2xPct, gainErrHalfPct);
  const maxRmsErrPct = Math.max(pll2x.rmsErrorVsTheoryPct, pllHalf.rmsErrorVsTheoryPct);

  const pass =
    pll2x.isLocked &&
    pllHalf.isLocked &&
    maxGainErrPct <= 2.5 &&
    maxRmsErrPct <= 3.0 &&
    pll2x.correlation >= 0.995 &&
    pllHalf.correlation >= 0.995;

  return {
    id: 'Y4',
    group: 'Y',
    title: 'PLL FM demodulator lock & scaling v(t) = (kf / kv) m(t)',
    expected:
      'Both locked; kv=2.5k -> v/m = 2.00; kv=10k -> v/m = 0.50; tracking RMS err < 3% (r > 0.995)',
    actual: `kv=2.5k: LOCK=${pll2x.isLocked}, v/m=${pll2x.measuredGainRatio.toFixed(3)}, err=${pll2x.rmsErrorVsTheoryPct.toFixed(2)}% (phi=${pll2x.rmsSteadyPhaseErrorDeg.toFixed(1)} deg); kv=10k: v/m=${pllHalf.measuredGainRatio.toFixed(3)}, err=${pllHalf.rmsErrorVsTheoryPct.toFixed(2)}%`,
    diff: `gain err ${maxGainErrPct.toFixed(2)}%, RMS err ${maxRmsErrPct.toFixed(2)}%`,
    tolerance: '2.5% gain / 3% RMS',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * Y5 (Extra — S2-07): Hard Limiter + BPF AM amplitude-noise removal, odd harmonics & threshold.
 * Injects 40% AM ripple onto FM (fc=20 kHz, fs=262.144 kHz): above threshold strips AM ripple to <1.5%
 * (>25 dB suppression) and BPF strips 3*fc odd harmonic (>50 dB); below threshold AM ripple stays >30%.
 */
export function runTestY5(): TheoryCheckRow {
  const fsHz = 262_144;
  const n = 8_192;
  const fcHz = 20_000;
  const fmHz = 1_024;
  const sig = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ti = i / fsHz;
    sig[i] = 1.0 * Math.cos(2 * Math.PI * fcHz * ti + 2.5 * Math.sin(2 * Math.PI * fmHz * ti));
  }

  // Above threshold: Ac = 1.0 V >> V_th = 0.15 V
  const above = applyLimiterAndBpf(sig, fsHz, fcHz, {
    thresholdV: 0.15,
    clipLevelV: 1.0,
    injectAmRippleDepth: 0.4,
    injectAmRippleFreqHz: 512,
    inputGain: 1.0,
    bpfBandwidthHz: 14_000,
  });

  // Below threshold: Ac = 0.08 V < V_th = 0.20 V -> linear region, fails to limit!
  const below = applyLimiterAndBpf(sig, fsHz, fcHz, {
    thresholdV: 0.2,
    clipLevelV: 1.0,
    injectAmRippleDepth: 0.4,
    injectAmRippleFreqHz: 512,
    inputGain: 0.08,
    bpfBandwidthHz: 14_000,
  });

  const pass =
    above.isAboveThreshold &&
    above.inputRipplePct >= 35 &&
    above.outputRipplePct <= 1.5 &&
    above.amSuppressionDb >= 25 &&
    above.h3PreBpfDbc > -14 &&
    above.h3PreBpfDbc < -6 &&
    above.h3PostBpfDbc <= -50 &&
    !below.isAboveThreshold &&
    below.outputRipplePct >= 30;

  return {
    id: 'Y5',
    group: 'Y',
    title: 'Hard Limiter + BPF: AM-noise stripping, odd harmonics (3fc/5fc) & input threshold',
    expected:
      'Above th: 40% AM -> <1.5% (>25 dB supp), 3fc ~ -9.5 dBc pre-BPF / <-50 dBc post-BPF; Below th: AM >30% (unstripped)',
    actual: `Above th: ${above.inputRipplePct.toFixed(1)}% -> ${above.outputRipplePct.toFixed(2)}% (${above.amSuppressionDb.toFixed(1)} dB), 3fc pre=${above.h3PreBpfDbc.toFixed(1)} / post=${above.h3PostBpfDbc.toFixed(1)} dBc; Below th: ${below.outputRipplePct.toFixed(1)}%`,
    diff: `residual AM ${above.outputRipplePct.toFixed(2)}%, 3fc rej ${Math.abs(above.h3PostBpfDbc).toFixed(0)} dB`,
    tolerance: '<1.5% AM / >25 dB supp / >50 dB 3fc rej',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * N8: Figure of Merit F = SNR_post / SNR_ref measured from calibrated simulation:
 * AM (mu=1 tone) = 1/3 (-4.77 dB), DSB-SC = 1 (0 dB), SSB = 1 (0 dB, +3.01 dB pre-detection vs DSB-SC),
 * FM (D=2 sine) = 6 (+7.78 dB; tone formula F = 1.5*D^2 also checked at D=3 -> 13.5),
 * PM (kp=2 rad/V, Pm=0.5 W) = kp^2*Pm = 2 (+3.01 dB).
 * Uses a 1.0 s window (N = 65536, 2*W*T = 4096 DOF, fs/fm = 256) at SNR_ref = 36 dB to
 * eliminate AM exact-zero trough rectification bias and achieve <= 0.3 dB accuracy.
 */
export function runTestN8(): TheoryCheckRow {
  const snap = evaluateAllSchemesSnr({
    snrRefDb: 36,
    amMu: 1.0,
    fmDeviationRatioD: 2.0,
    pmKpRadPerV: 2.0,
    fmToneHz: 256,
    wHz: 2048,
    numSamples: 65536,
    fsHz: 65536,
    seed: 3174,
  });

  // Also check FM tone scaling F = 1.5 * D^2 at D = 3 (theory 13.50 = +11.30 dB)
  const fmD3 = evaluateSingleSchemeSnr('fm', snap.byId.baseband.n0OneSidedWPerHz, {
    ...snap.params,
    fmDeviationRatioD: 3.0,
  });

  const am = snap.byId.am;
  const dsb = snap.byId.dsb_sc;
  const ssb = snap.byId.ssb;
  const fm2 = snap.byId.fm;
  const pm = snap.byId.pm;

  const amErrDb = Math.abs(am.fomDiffDb);
  const ssbPreErrDb = Math.abs(snap.ssbVsDsbPreGainMeasuredDb - 3.0103);
  const ssbPostDiffDb = Math.abs(snap.ssbVsDsbPostDiffMeasuredDb);
  const maxFomErrDb = Math.max(
    amErrDb,
    Math.abs(dsb.fomDiffDb),
    Math.abs(ssb.fomDiffDb),
    Math.abs(fm2.fomDiffDb),
    Math.abs(fmD3.fomDiffDb),
    Math.abs(pm.fomDiffDb),
  );

  const tolDb = 0.3;
  const pass = amErrDb <= tolDb && maxFomErrDb <= tolDb && ssbPreErrDb <= tolDb && ssbPostDiffDb <= tolDb;

  return {
    id: 'N8',
    group: 'N',
    title: 'Figure of Merit F Measured vs Theory (AM, DSB-SC, SSB, FM 1.5 D^2, PM kp^2 Pm)',
    expected:
      'AM(mu=1)=0.333 (-4.77 dB); DSB=1.00; SSB=1.00 (+3.01 dB pre vs DSB); FM(D=2)=6.00 (+7.78 dB), FM(D=3)=13.50; PM(kp=2)=2.00 (+3.01 dB)',
    actual: `AM=${am.fomMeasuredLinear.toFixed(3)} (${am.fomMeasuredDb.toFixed(2)} dB), DSB=${dsb.fomMeasuredLinear.toFixed(2)}, SSB=${ssb.fomMeasuredLinear.toFixed(2)} (pre +${snap.ssbVsDsbPreGainMeasuredDb.toFixed(2)} dB), FM(D=2)=${fm2.fomMeasuredLinear.toFixed(2)} (+${fm2.fomMeasuredDb.toFixed(2)} dB), FM(D=3)=${fmD3.fomMeasuredLinear.toFixed(2)}, PM=${pm.fomMeasuredLinear.toFixed(2)} (+${pm.fomMeasuredDb.toFixed(2)} dB)`,
    diff: `AM err ${amErrDb.toFixed(2)} dB, max F err ${maxFomErrDb.toFixed(2)} dB, SSB pre err ${ssbPreErrDb.toFixed(2)} dB`,
    tolerance: '0.3 dB (sim)',
    status: pass ? 'PASS' : 'FAIL',
    methodNote:
      'Measured via 1.0 s complex-baseband simulation (N=65536, 2*W*T=4096 DOF, fs/fm=256, SNR_ref=36 dB) to avoid AM mu=1 trough-rectification bias.',
  };
}

/**
 * N10: FM Design with and without 7 dB processing gain:
 * Pm = 1 W, W = 50 kHz, SNR_pre = 14 dB (25.1), req SNR_post = 30 dB:
 *   D = 1.60, B_T ~ 260 kHz; with 7 dB gain (req 23 dB): D = 0.85, B_T ~ 185 kHz (Carson approx for D < 1).
 */
export function runTestN10(): TheoryCheckRow {
  const res = computeN10Design(N10_DEFAULT_INPUT);
  const d1Err = Math.abs(res.withoutGain.dSolution - 1.60);
  const bt1ErrPct = relativeErrorPct(res.withoutGain.carsonBtHz, 260000);
  const d2Err = Math.abs(res.withGain.dSolution - 0.85);
  const bt2ErrPct = relativeErrorPct(res.withGain.carsonBtHz, 185000);

  const pass =
    d1Err <= 0.01 &&
    bt1ErrPct <= 1.0 &&
    d2Err <= 0.01 &&
    bt2ErrPct <= 1.0 &&
    !res.withoutGain.carsonSmallDWarning &&
    res.withGain.carsonSmallDWarning;

  return {
    id: 'N10',
    group: 'N',
    title: 'FM System Design (SNR_post = 6 D^2 (D+1) Pm SNR_pre) With & Without 7 dB Gain',
    expected:
      'No gain (30 dB): D = 1.60, B_T ~ 260 kHz; +7 dB gain (23 dB): D = 0.85, B_T ~ 185 kHz (Carson D < 1 warn)',
    actual: `No gain: D = ${res.withoutGain.dSolution.toFixed(2)}, B_T = ${(res.withoutGain.carsonBtHz / 1000).toFixed(1)} kHz; +7 dB: D = ${res.withGain.dSolution.toFixed(2)}, B_T = ${(res.withGain.carsonBtHz / 1000).toFixed(1)} kHz (D<1 warn=${res.withGain.carsonSmallDWarning})`,
    diff: `max D diff ${Math.max(d1Err, d2Err).toFixed(3)}, max B_T diff ${Math.max(bt1ErrPct, bt2ErrPct).toFixed(2)}%`,
    tolerance: '0.01 D / 1% B_T',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * N11: DSB-SC vs FM Threshold Failure Check:
 * W = 15 kHz, B_T = 500 kHz, loss = 80 dB, N0 = 5e-10 W/Hz, Pt = 5 kW, Pm = 3 W:
 * P_R = 5e-5 W, SNR_ref = 6.67 (8.2 dB), DSB post = 8.2 dB (fails 20 dB);
 * FM kf = 1.5e5 rad/s/V = 23.87 kHz/V: F = 22.8, high-SNR post = 21.8 dB (passes formula),
 * but SNR_pre = -7.0 dB in 500 kHz (below threshold -> warning required).
 */
export function runTestN11(): TheoryCheckRow {
  const res = evaluateN11Scenario(N11_DEFAULT_SCENARIO);
  const prErrPct = relativeErrorPct(res.prWatt, 5e-5);
  const refErrPct = relativeErrorPct(res.snrRefLinear, 20 / 3);
  const kfErrPct = relativeErrorPct(res.kfHzPerV, 23873.24146);
  const fErrPct = relativeErrorPct(res.fmFomLinear, 22.79726);
  const postDiffDb = Math.abs(res.fmHighSnrPostDb - 21.82);
  const preDiffDb = Math.abs(res.fmSnrPreDb - -6.99);

  const pass =
    prErrPct <= 0.1 &&
    refErrPct <= 0.1 &&
    kfErrPct <= 0.1 &&
    fErrPct <= 0.2 &&
    postDiffDb <= 0.1 &&
    preDiffDb <= 0.1 &&
    !res.dsbMeetsReq &&
    res.fmHighSnrMeetsReq &&
    res.fmBelowThresholdWarning;

  return {
    id: 'N11',
    group: 'N',
    title: 'FM High-SNR Formula vs Pre-Detection Threshold Failure (DSB 8.2 dB vs FM SNR_pre = -7 dB)',
    expected:
      'P_R=5e-5 W, SNR_ref=6.67 (8.2 dB), DSB=8.2 dB (FAIL); FM kf=23.87 kHz/V -> F=22.8, post=21.8 dB, SNR_pre=-7.0 dB (BELOW THRESHOLD)',
    actual: `P_R=${res.prWatt.toExponential(2)} W, SNR_ref=${res.snrRefLinear.toFixed(2)} (${res.snrRefDb.toFixed(2)} dB), DSB=${res.dsbPostDb.toFixed(2)} dB (pass=${res.dsbMeetsReq}); FM kf=${(res.kfHzPerV / 1000).toFixed(2)} kHz/V, F=${res.fmFomLinear.toFixed(2)}, post=${res.fmHighSnrPostDb.toFixed(2)} dB, SNR_pre=${res.fmSnrPreDb.toFixed(2)} dB (warn=${res.fmBelowThresholdWarning})`,
    diff: `max err ${Math.max(prErrPct, refErrPct, fErrPct).toFixed(3)}%, SNR_pre diff ${preDiffDb.toFixed(2)} dB`,
    tolerance: '0.2% / 0.1 dB + warn',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * N12: Output Noise PSD measured from calibrated simulation:
 * PM flat N0 / Ac^2 (total power 2 * W * N0 / Ac^2);
 * FM parabolic N0 * f^2 / Ac^2 (total power 2 * W^3 * N0 / (3 * Ac^2), S(0.8W)/S(0.4W) = 4.0).
 */
export function runTestN12(): TheoryCheckRow {
  const res = measureAngleOutputNoisePsd({
    acV: 2.0,
    n0OneSidedWPerHz: 1e-10,
    wHz: 15000,
    fsHz: 131072,
    numSamples: 65536,
    seed: 5120,
  });

  const pmRatioErrPct = relativeErrorPct(res.pmFlatnessRatioMeasured, 1.0);
  const fmRatioErrPct = relativeErrorPct(res.fmParabolicRatioMeasured, 4.0);

  const pass =
    res.pmPowerErrPct <= 5.0 &&
    res.fmPowerErrPct <= 5.0 &&
    pmRatioErrPct <= 15.0 &&
    fmRatioErrPct <= 15.0;

  return {
    id: 'N12',
    group: 'N',
    title: 'Output Noise PSD Measured: PM Flat (N0/Ac^2) vs FM Parabolic (N0 f^2/Ac^2)',
    expected: `PM P_no = ${res.pmPowerTheory.toExponential(3)} rad^2 (flat ratio 1.00); FM P_no = ${res.fmPowerTheory.toExponential(3)} Hz^2 (parabolic ratio 4.00)`,
    actual: `PM P_no = ${res.pmPowerMeasured.toExponential(3)} rad^2 (ratio ${res.pmFlatnessRatioMeasured.toFixed(2)}); FM P_no = ${res.fmPowerMeasured.toExponential(3)} Hz^2 (ratio ${res.fmParabolicRatioMeasured.toFixed(2)})`,
    diff: `PM pow err ${res.pmPowerErrPct.toFixed(2)}%, FM pow err ${res.fmPowerErrPct.toFixed(2)}%, f^2 ratio err ${fmRatioErrPct.toFixed(1)}%`,
    tolerance: '5% power / 15% Welch ratio (sim)',
    status: pass ? 'PASS' : 'FAIL',
    methodNote: 'Welch two-sided PSD measured from 65536-sample complex-baseband carrier + AWGN (Ac=2 V, W=15 kHz).',
  };
}

/**
 * Z1 (Extra): FM Threshold Click Collapse & Deviation-Doubling +6.02 dB Gain (S3-02).
 */
export function runTestZ1(): TheoryCheckRow {
  const above = simulateFmClickDemo(18, 2.0, 7331);
  const below = simulateFmClickDemo(4, 2.0, 7331);
  const dev = evaluateDeviationDoublingTradeoff(8401);

  const stepGains = dev.doublingRows
    .map((r) => r.gainVsPrevDoublingDb)
    .filter((v): v is number => v !== null);
  const maxDoublingErrDb = Math.max(...stepGains.map((g) => Math.abs(g - 6.0206)));

  const pass =
    above.clickCount === 0 &&
    below.clickCount >= 5 &&
    below.thresholdPenaltyDb >= 6.0 &&
    below.belowThreshold &&
    !above.belowThreshold &&
    maxDoublingErrDb <= 0.6;

  return {
    id: 'Z1',
    group: 'Z',
    title: 'FM Click-Noise Threshold Collapse (18 dB vs 4 dB) & Deviation-Doubling +6.02 dB Gain',
    expected:
      '18 dB: 0 clicks (above th); 4 dB: >=5 clicks & >=6 dB penalty; D doubling (0.5->1->2->4->8): +6.02 dB/step',
    actual: `18 dB: ${above.clickCount} clicks (pen ${above.thresholdPenaltyDb.toFixed(1)} dB); 4 dB: ${below.clickCount} clicks (pen ${below.thresholdPenaltyDb.toFixed(1)} dB); doubling gains: ${stepGains.map((g) => `+${g.toFixed(2)}`).join(', ')} dB`,
    diff: `max doubling err ${maxDoublingErrDb.toFixed(2)} dB`,
    tolerance: '0.6 dB doubling / >=5 clicks below th',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * Z2 (Extra): FM Pre-/De-Emphasis (75 us / 50 us), Flat Cascade & Measured Noise Reduction (S3-03).
 */
export function runTestZ2(): TheoryCheckRow {
  const us = simulatePreDeEmphasis({
    f3dBHz: EMPHASIS_PRESETS.us_75us.f3dBHz,
    wHz: 15000,
    bypass: false,
    seed: 9123,
  });
  const eu = simulatePreDeEmphasis({
    f3dBHz: EMPHASIS_PRESETS.eu_50us.f3dBHz,
    wHz: 15000,
    bypass: false,
    seed: 9123,
  });
  const byp = simulatePreDeEmphasis({
    f3dBHz: EMPHASIS_PRESETS.us_75us.f3dBHz,
    wHz: 15000,
    bypass: true,
    seed: 9123,
  });

  const usTh = theoreticalDeEmphasisGain(15000, EMPHASIS_PRESETS.us_75us.f3dBHz).gainDb; // +13.20 dB
  const euTh = theoreticalDeEmphasisGain(15000, EMPHASIS_PRESETS.eu_50us.f3dBHz).gainDb; // +10.17 dB
  const usErrDb = Math.abs(us.snrImprovementMeasuredDb - usTh);
  const euErrDb = Math.abs(eu.snrImprovementMeasuredDb - euTh);

  const pass =
    usErrDb <= 0.4 &&
    euErrDb <= 0.4 &&
    Math.abs(byp.snrImprovementMeasuredDb) <= 0.01 &&
    us.maxCascadeRippleDb < 0.001 &&
    eu.maxCascadeRippleDb < 0.001;

  return {
    id: 'Z2',
    group: 'Z',
    title: 'FM Pre-/De-Emphasis (75 us US & 50 us EU): Flat Cascade & Measured SNR Improvement',
    expected: `75 us (2.12 kHz): +${usTh.toFixed(2)} dB; 50 us (3.18 kHz): +${euTh.toFixed(2)} dB; Bypass: 0.00 dB; |H_pe*H_de| ripple < 0.001 dB`,
    actual: `75 us: +${us.snrImprovementMeasuredDb.toFixed(2)} dB; 50 us: +${eu.snrImprovementMeasuredDb.toFixed(2)} dB; Bypass: ${byp.snrImprovementMeasuredDb.toFixed(2)} dB; cascade ripple ${Math.max(us.maxCascadeRippleDb, eu.maxCascadeRippleDb).toExponential(1)} dB`,
    diff: `75 us err ${usErrDb.toFixed(2)} dB, 50 us err ${euErrDb.toFixed(2)} dB`,
    tolerance: '0.4 dB gain / 0.001 dB cascade',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * Z3 (Extra): Link Budget & Friis NF Workbench (S3-04) reproducing N2, N3, N7,
 * the AM Receiver slide example (10 kHz assumed BW), and Friis LNA-first vs Mixer-first cascades.
 */
export function runTestZ3(): TheoryCheckRow {
  const n2Base = evaluateLinkBudgetScenario(LINK_BUDGET_PRESETS.n2_100mhz);
  const n2Gain = evaluateLinkBudgetScenario(LINK_BUDGET_PRESETS.n2_6dbi);
  const n2_85_50 = evaluateLinkBudgetScenario(LINK_BUDGET_PRESETS.n2_85mhz_50km);
  const n2_85_75 = evaluateLinkBudgetScenario(LINK_BUDGET_PRESETS.n2_85mhz_75km);
  const n3 = evaluateLinkBudgetScenario(LINK_BUDGET_PRESETS.n3_5ghz);
  const n7 = evaluateLinkBudgetScenario(LINK_BUDGET_PRESETS.n7_hf_ssb);
  const amRx = evaluateLinkBudgetScenario(LINK_BUDGET_PRESETS.am_rx_slide);

  const friisN6 = evaluateFriisCascade(FRIIS_PRESETS.n6_cascade.stages);
  const friisLnaFirst = evaluateFriisCascade(FRIIS_PRESETS.lna_first.stages);
  const friisMixerFirst = evaluateFriisCascade(FRIIS_PRESETS.mixer_first.stages);

  const diffsDb = [
    Math.abs(n2Base.fsplDb - 106.42),
    Math.abs(n2Base.prDbw - -66.42),
    Math.abs(n2Base.prDbm - -36.42),
    Math.abs(n2Gain.prDbw - n2Base.prDbw - 12.0),
    Math.abs(n2_85_50.fsplDb - 105.01),
    Math.abs(n2_85_75.fsplDb - 108.53),
    Math.abs(n3.fsplDb - 100.40),
    Math.abs(n3.prDbm - -48.40),
    Math.abs(n3.sensitivityMarginDb - 36.60),
    Math.abs(n7.snrInDb - 20.0),
    Math.abs(n7.snrOutDb - 5.0),
    Math.abs(amRx.prDbw - -57.01),
    Math.abs(amRx.sensitivityMarginDb - 42.99),
    Math.abs(amRx.noisePowerDbw - -163.98),
    Math.abs(amRx.snrOutDb - 88.97),
    Math.abs(friisN6.nfTotalDb - 4.32),
    Math.abs(friisLnaFirst.nfTotalDb - 4.60),
    Math.abs(friisMixerFirst.nfTotalDb - 11.08),
  ];
  const maxDiffDb = Math.max(...diffsDb);

  const pass =
    maxDiffDb <= 0.08 &&
    n3.linkCloses &&
    !n7.linkCloses &&
    !n7.meetsSnrReq &&
    amRx.linkCloses &&
    LINK_BUDGET_PRESETS.am_rx_slide.noiseBwLabel === 'assumed, not from the slides' &&
    friisMixerFirst.nfTotalDb > friisLnaFirst.nfTotalDb + 6.0 &&
    friisLnaFirst.linearVsDbErrorDb > 1.0 &&
    friisMixerFirst.linearVsDbErrorDb > 1.0 &&
    n7.channelFeedSnrDb === 5.0;

  return {
    id: 'Z3',
    group: 'Z',
    title: 'Link Budget Workbench (N2, N3, N7, AM Rx Slide) & Friis Reorder (LNA-First vs Mixer-First)',
    expected:
      'N2: 106.42/-66.42 dBW (+12 dB @ 6 dBi; 85 MHz 105.01/108.53); N3: -48.40 dBm (36.60 dB margin); N7: 5.0 dB FAIL; AM Rx: -57.01 dBW (+42.99 dB, 10 kHz assumed); Friis: N6 4.32, LNA 4.60 vs Mixer 11.08 dB',
    actual: `N2: ${n2Base.fsplDb.toFixed(2)}/${n2Base.prDbw.toFixed(2)} dBW (+${(n2Gain.prDbw - n2Base.prDbw).toFixed(1)}, 85M:${n2_85_50.fsplDb.toFixed(2)}/${n2_85_75.fsplDb.toFixed(2)}); N3: ${n3.prDbm.toFixed(2)} dBm (${n3.sensitivityMarginDb.toFixed(2)} dB); N7: ${n7.snrOutDb.toFixed(1)} dB (closes=${n7.linkCloses}); AM: ${amRx.prDbw.toFixed(2)} dBW (SNR=${amRx.snrOutDb.toFixed(2)} dB); Friis: ${friisN6.nfTotalDb.toFixed(2)} / ${friisLnaFirst.nfTotalDb.toFixed(2)} vs ${friisMixerFirst.nfTotalDb.toFixed(2)} dB`,
    diff: `max err ${maxDiffDb.toFixed(3)} dB`,
    tolerance: '0.08 dB + link verdicts + assumed label',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * Z4 (Extra): Complete AM & FM Receiver Chain (S3-05) — IF 455 kHz / 10.7 MHz,
 * exact stage-by-stage Friis NF consistency (LNA-first vs Mixer-first), post-detection SNR,
 * FM 75 us de-emphasis gain, and weak-signal threshold detection.
 */
export function runTestZ4(): TheoryCheckRow {
  const amRes = evaluateReceiverChain(createDefaultReceiverChainParams('am_superhet'));
  const fmRes = evaluateReceiverChain(createDefaultReceiverChainParams('fm_superhet'));

  // Reorder RF stages to Mixer-First (11.08 dB) on FM chain and check exact Friis drop
  const mixFirst = FRIIS_PRESETS.mixer_first.stages;
  const fmMixFirst = evaluateReceiverChain({
    ...createDefaultReceiverChainParams('fm_superhet'),
    rfLnaGainDb: mixFirst[0].gainDb,
    rfLnaNfDb: mixFirst[0].nfDb,
    mixerGainDb: mixFirst[1].gainDb,
    mixerNfDb: mixFirst[1].nfDb,
    ifAmpGainDb: mixFirst[2].gainDb,
    ifAmpNfDb: mixFirst[2].nfDb,
  });

  // Weak-signal FM below threshold (noise floor in 180 kHz = -121.43 dBm, NF = 4.60 dB -> -112 dBm gives SNR_pre = 4.8 dB < 10 dB)
  const fmWeak = evaluateReceiverChain({
    ...createDefaultReceiverChainParams('fm_superhet'),
    prAntennaDbm: -112.0,
  });

  const amFriisConsistencyErr = Math.abs(
    amRes.snrIfPreTheoryDb - (amRes.snrAntennaInDb - amRes.friis.nfTotalDb),
  );
  const fmFriisConsistencyErr = Math.abs(
    fmRes.snrIfPreTheoryDb - (fmRes.snrAntennaInDb - fmRes.friis.nfTotalDb),
  );
  const mixFirstConsistencyErr = Math.abs(
    fmMixFirst.snrIfPreTheoryDb - (fmMixFirst.snrAntennaInDb - fmMixFirst.friis.nfTotalDb),
  );
  const maxFriisErr = Math.max(
    amFriisConsistencyErr,
    fmFriisConsistencyErr,
    mixFirstConsistencyErr,
  );

  const lnaNfDiff = Math.abs(fmRes.friis.nfTotalDb - 4.60);
  const mixNfDiff = Math.abs(fmMixFirst.friis.nfTotalDb - 11.08);
  const deEmphErr = Math.abs(fmRes.deEmphasisGainMeasuredDb - 13.20);
  const amDetErr = Math.abs(amRes.detectorFomMeasuredDb - amRes.detectorFomTheoryDb);
  const fmDetErr = Math.abs(fmRes.detectorFomMeasuredDb - fmRes.detectorFomTheoryDb);

  const pass =
    amRes.stages.length === 6 &&
    fmRes.stages.length === 6 &&
    amRes.fIfRealHz === 455_000 &&
    amRes.fLoRealHz === 1_455_000 &&
    amRes.fImageRealHz === 1_910_000 &&
    fmRes.fIfRealHz === 10_700_000 &&
    fmRes.fLoRealHz === 106_700_000 &&
    fmRes.fImageRealHz === 117_400_000 &&
    maxFriisErr < 1e-6 &&
    lnaNfDiff < 0.05 &&
    mixNfDiff < 0.05 &&
    deEmphErr <= 0.4 &&
    amDetErr <= 0.6 &&
    fmDetErr <= 0.8 &&
    !fmRes.belowThresholdWarning &&
    fmWeak.belowThresholdWarning;

  return {
    id: 'Z4',
    group: 'Z',
    title: 'Complete AM (455 kHz) & FM (10.7 MHz) Receiver Chain Stage SNR & Friis Consistency (S3-05)',
    expected:
      'AM IF 455/LO 1455/Im 1910 kHz; FM IF 10.7/LO 106.7/Im 117.4 MHz; SNR_pre = SNR_in - NF_Friis (err <1e-6 dB, LNA 4.60 vs Mixer 11.08 dB); FM 75 us de-emph +13.2 dB; weak FM below-threshold warn',
    actual: `AM IF=${(amRes.fIfRealHz / 1e3).toFixed(0)}/Im=${(amRes.fImageRealHz / 1e3).toFixed(0)} kHz; FM IF=${(fmRes.fIfRealHz / 1e6).toFixed(1)}/Im=${(fmRes.fImageRealHz / 1e6).toFixed(1)} MHz; NF LNA=${fmRes.friis.nfTotalDb.toFixed(2)} vs Mix=${fmMixFirst.friis.nfTotalDb.toFixed(2)} dB; De-Emph=+${fmRes.deEmphasisGainMeasuredDb.toFixed(2)} dB; weakTh=${fmWeak.belowThresholdWarning}`,
    diff: `Friis err ${maxFriisErr.toExponential(1)} dB, det err ${Math.max(amDetErr, fmDetErr).toFixed(2)} dB`,
    tolerance: '1e-6 dB Friis / 0.8 dB sim det',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * Z5 (Extra): Scheme Comparison Table, Shannon Capacity, Choose-a-Scheme Helper,
 * and all 6 Course System Presets (S3-07).
 */
export function runTestZ5(): TheoryCheckRow {
  const comp = buildSchemeComparison(createDefaultSchemeComparisonParams());
  const byId = Object.fromEntries(comp.rows.map((r) => [r.id, r]));

  const shannonCheck = computeShannonCapacity(10_000, 15); // 10 kHz @ 15 dB (SNR=31.623) -> 50.28 kbps
  const shannonErrPct = relativeErrorPct(
    shannonCheck.capacityBps,
    10_000 * Math.log2(1 + Math.pow(10, 1.5)),
  );

  // Tight bandwidth B_avail = W = 3 kHz, coherent budget -> SSB must be RECOMMENDED
  const recs = recommendSchemes({
    wHz: 3000,
    availableBwHz: 3000,
    linkSnrRefDb: 20,
    requiredPostSnrDb: 18,
    powerEfficiencyNeed: 'high',
    complexityBudget: 'coherent_lo',
  });
  const ssbRec = recs.find((r) => r.id === 'ssb');

  // Verify exact course numbers on all 6 preset families
  const mwR13 = getCoursePresetById('mw_am_r13');
  const mwR2 = getCoursePresetById('mw_am_r2');
  const air25 = getCoursePresetById('aviation_vhf_25');
  const air833 = getCoursePresetById('aviation_vhf_833');
  const hfSsb = getCoursePresetById('hf_ssb_voice');
  const fmBc = getCoursePresetById('fm_broadcast');
  const fm125 = getCoursePresetById('two_way_fm_125');
  const fm25 = getCoursePresetById('two_way_fm_25');
  const ntsc = getCoursePresetById('ntsc_vsb');

  const fomErrsDb = [
    Math.abs(byId.am.fomTheoryLinear - 1 / 3),
    Math.abs(byId.dsb_sc.fomTheoryLinear - 1.0),
    Math.abs(byId.ssb.fomTheoryLinear - 1.0),
    Math.abs(byId.fm.fomTheoryLinear - 6.0),
    Math.abs(byId.pm.fomTheoryLinear - 2.0),
  ];
  const maxFomTheoryErr = Math.max(...fomErrsDb);
  const maxMeasErrDb = Math.max(
    Math.abs((byId.am.fomMeasuredDb ?? 0) - byId.am.fomTheoryDb),
    Math.abs((byId.dsb_sc.fomMeasuredDb ?? 0) - byId.dsb_sc.fomTheoryDb),
    Math.abs((byId.ssb.fomMeasuredDb ?? 0) - byId.ssb.fomTheoryDb),
    Math.abs((byId.fm.fomMeasuredDb ?? 0) - byId.fm.fomTheoryDb),
    Math.abs((byId.pm.fomMeasuredDb ?? 0) - byId.pm.fomTheoryDb),
  );

  const presetsValid =
    COURSE_SYSTEM_PRESETS.length === 9 &&
    mwR13.channelBwRealHz === 9000 &&
    mwR13.ifRealHz === 455_000 &&
    mwR2.channelBwRealHz === 10000 &&
    air25.channelBwRealHz === 25000 &&
    air833.channelBwRealHz === 8330 &&
    hfSsb.btRealHz === 3000 &&
    fmBc.channelBwRealHz === 200_000 &&
    fmBc.dfRealHz === 75_000 &&
    fmBc.wRealHz === 15_000 &&
    fmBc.btRealHz === 180_000 &&
    Math.abs(fmBc.sim.kfHzPerV / fmBc.sim.f1Hz - 5.0) < 1e-6 &&
    fm125.btRealHz === 11_000 &&
    fm25.btRealHz === 16_000 &&
    ntsc.wRealHz === 4_200_000 &&
    ntsc.channelBwRealHz === 6_000_000 &&
    ntsc.sim.f1Hz === 4_200 &&
    ntsc.sim.vsbVestigeHz === 1_250;

  const pass =
    comp.rows.length === 6 &&
    maxFomTheoryErr < 1e-9 &&
    maxMeasErrDb <= 0.6 &&
    shannonErrPct < 0.001 &&
    ssbRec?.fit === 'RECOMMENDED' &&
    presetsValid;

  return {
    id: 'Z5',
    group: 'Z',
    title: 'Scheme Comparison Matrix, Shannon C=B*log2(1+SNR), Helper & 6 Course Presets (S3-07)',
    expected:
      '6 schemes (AM 1/3, DSB 1, SSB 1, VSB 1.25W, FM D=2 -> 6.0, PM -> 2.0); C(10k,15dB)=50.28 kbps; SSB recommended for B=W; all 6 course presets exact',
    actual: `F: AM=${byId.am.fomTheoryLinear.toFixed(3)}, FM=${byId.fm.fomTheoryLinear.toFixed(1)} (meas ${(byId.fm.fomMeasuredLinear ?? 0).toFixed(2)}); C=${(shannonCheck.capacityBps / 1000).toFixed(2)} kbps; SSB fit=${ssbRec?.fit}; FM BC D_sim=${(fmBc.sim.kfHzPerV / fmBc.sim.f1Hz).toFixed(1)}, 2-way=${fm125.btRealHz / 1000}/${fm25.btRealHz / 1000} kHz, NTSC=${ntsc.wRealHz / 1e6}/${ntsc.channelBwRealHz / 1e6} MHz`,
    diff: `meas F err ${maxMeasErrDb.toFixed(2)} dB, Shannon err ${shannonErrPct.toFixed(4)}%`,
    tolerance: '0.6 dB sim F / exact course presets',
    status: pass ? 'PASS' : 'FAIL',
  };
}

/**
 * Z6: Video raster-scan round trip (S3-06):
 *  - Clean round trip across all 6 schemes (AM, DSB-SC, SSB, VSB, FM, PM) yields high PSNR & r > 0.98
 *  - Monotonic PSNR decrease as SNR_pre drops (30 -> 18 -> 12 -> 4 dB)
 *  - Lower PSNR in AM (mu=0.8, envelope) than in FM (D=2.5) at the same low pre-detection SNR
 *    above FM threshold (SNR_pre = 13 dB).
 */
export function runTestZ6(): TheoryCheckRow {
  const frame = generateTestPatternFrame(0, 24);
  const cleanCh = createDefaultChannelParams();
  const baseTx: ModulatorParams = {
    scheme: 'am',
    acV: 2.0,
    fcHz: 60000,
    amControlMode: 'mu',
    kaPerV: 0.8,
    targetMu: 0.8,
    sqA1: 1,
    sqA2: 0.1,
    dsbCarrierLeakageDb: Infinity,
    ssbSideband: 'usb',
    ssbMethod: 'hilbert',
    ssbPhaseErrDeg: 0,
    ssbGainErrDb: 0,
    vsbMainSideband: 'usb',
    vsbVestigeHz: 500,
    vsbRollOffShape: 'raised_cosine',
    vsbWithCarrier: false,
    vsbCarrierScale: 1,
  };
  const baseAngle = {
    scheme: 'fm' as const,
    acV: 2.0,
    fcHz: 60000,
    kfValue: 5000,
    kfUnit: 'hz_per_v' as const,
    kpRadPerV: 1.5,
  };
  const envRx: DemodulatorParams = {
    type: 'envelope',
    rcUs: 160,
    envelopeAutoRc: true,
    loPhaseErrDeg: 0,
    loFreqOffsetHz: 0,
    incomingCarrierPhaseDeg: 0,
    squaringInvert180: false,
    loopNaturalFreqHz: 0,
  };
  const cohRx: DemodulatorParams = { ...envRx, type: 'coherent' };

  // 1) Clean round trip across all 6 schemes
  const schemes: VideoScheme[] = ['am', 'dsb_sc', 'ssb', 'vsb', 'fm', 'pm'];
  let minCleanPsnr = Infinity;
  let minCleanCorr = Infinity;
  for (let idx = 0; idx < schemes.length; idx++) {
    const sc = schemes[idx];
    const res = processVideoFrameRaster(frame, {
      scheme: sc,
      txParams: { ...baseTx, scheme: sc === 'fm' || sc === 'pm' ? 'am' : sc },
      angleParams: { ...baseAngle, scheme: sc === 'pm' ? 'pm' : 'fm' },
      channelParams: cleanCh,
      rxParams: sc === 'am' ? envRx : cohRx,
      fmDeviationRatioOverride: 2.5,
      pmBetaOverride: 1.5,
      frameIndex: idx,
    });
    if (res.metrics.psnrDb < minCleanPsnr) minCleanPsnr = res.metrics.psnrDb;
    if (res.metrics.correlation < minCleanCorr) minCleanCorr = res.metrics.correlation;
  }

  // 2) Monotonic PSNR decrease as SNR_pre drops in AM (30 -> 18 -> 12 -> 4 dB)
  const snrLevels = [30, 18, 12, 4];
  const amSweepPsnr: number[] = [];
  for (let i = 0; i < snrLevels.length; i++) {
    const r = processVideoFrameRaster(frame, {
      scheme: 'am',
      txParams: baseTx,
      angleParams: baseAngle,
      rxParams: envRx,
      frameIndex: 10 + i,
      channelParams: {
        ...cleanCh,
        awgnEnabled: true,
        awgnMode: 'snr_pre',
        targetSnrPreDb: snrLevels[i],
      },
    });
    amSweepPsnr.push(r.metrics.psnrDb);
  }
  const monotonic =
    amSweepPsnr[0] > amSweepPsnr[1] &&
    amSweepPsnr[1] > amSweepPsnr[2] &&
    amSweepPsnr[2] > amSweepPsnr[3];

  // 3) Same low pre-detection SNR above FM threshold (SNR_pre = 13 dB): FM PSNR > AM PSNR
  const lowSnrCh = {
    ...cleanCh,
    awgnEnabled: true,
    awgnMode: 'snr_pre' as const,
    targetSnrPreDb: 13,
  };
  const amLow = processVideoFrameRaster(frame, {
    scheme: 'am',
    txParams: baseTx,
    angleParams: baseAngle,
    rxParams: envRx,
    frameIndex: 25,
    channelParams: lowSnrCh,
  });
  const fmLow = processVideoFrameRaster(frame, {
    scheme: 'fm',
    txParams: baseTx,
    angleParams: baseAngle,
    rxParams: cohRx,
    fmDeviationRatioOverride: 2.5,
    frameIndex: 25,
    channelParams: lowSnrCh,
  });
  const fmAdvantageDb = fmLow.metrics.psnrDb - amLow.metrics.psnrDb;

  const pass =
    minCleanPsnr >= 26 &&
    minCleanCorr >= 0.98 &&
    monotonic &&
    amSweepPsnr[0] >= 25 &&
    amSweepPsnr[3] <= 18 &&
    fmAdvantageDb >= 3.0;

  return {
    id: 'Z6',
    group: 'Z',
    title: 'Video Raster-Scan Round Trip, Monotonic PSNR vs SNR & AM vs FM at 13 dB SNR_pre (S3-06)',
    expected:
      'All 6 schemes clean PSNR >= 26 dB (r >= 0.98); AM PSNR strictly decreases 30>18>12>4 dB; at 13 dB SNR_pre (above FM threshold), FM PSNR exceeds AM PSNR by >= 3 dB',
    actual: `Clean min PSNR=${minCleanPsnr.toFixed(1)} dB (r=${minCleanCorr.toFixed(3)}); AM sweep 30/18/12/4 dB -> ${amSweepPsnr.map((v) => v.toFixed(1)).join('/')} dB; @13 dB SNR_pre: AM ${amLow.metrics.psnrDb.toFixed(1)} dB vs FM ${fmLow.metrics.psnrDb.toFixed(1)} dB (+${fmAdvantageDb.toFixed(1)} dB)`,
    diff: `monotonic=${monotonic ? 'yes' : 'no'}, FM-AM @13 dB = +${fmAdvantageDb.toFixed(1)} dB`,
    tolerance: 'clean >=26 dB, monotonic, FM-AM >=3 dB',
    status: pass ? 'PASS' : 'FAIL',
    methodNote:
      '96x72 grayscale frame rasterized to 6912-pixel 1-D baseband signal, passed through complex-baseband modulator + calibrated AWGN + demodulator, rebuilt to 96x72.',
  };
}

/** Run all Theory Check tests implemented through Step 3 Chunk 5 (66 vectors: all 50 official course vectors F1-F11, A1-A17, B1-B10, N1-N12 + 16 extras X1-X5, Y1-Y5, Z1-Z6). */
export function runImplementedTheoryChecks(): TheoryCheckRow[] {
  return [
    runTestF1(),
    runTestF2(),
    runTestF3(),
    runTestF4(),
    runTestF5(),
    runTestF6(),
    runTestF7(),
    runTestF8(),
    runTestF9(),
    runTestF10(),
    runTestF11(),
    runTestA1(),
    runTestA2(),
    runTestA3(),
    runTestA4(),
    runTestA5(),
    runTestA6(),
    runTestA7(),
    runTestA8(),
    runTestA9(),
    runTestA10(),
    runTestA11(),
    runTestA12(),
    runTestA13(),
    runTestA14(),
    runTestA15(),
    runTestA16(),
    runTestA17(),
    runTestB1(),
    runTestB2(),
    runTestB3(),
    runTestB4(),
    runTestB5(),
    runTestB6(),
    runTestB7(),
    runTestB8(),
    runTestB9(),
    runTestB10(),
    runTestN1(),
    runTestN2(),
    runTestN3(),
    runTestN4(),
    runTestN5(),
    runTestN6(),
    runTestN7(),
    runTestN8(),
    runTestN9(),
    runTestN10(),
    runTestN11(),
    runTestN12(),
    runTestX1(),
    runTestX2(),
    runTestX3(),
    runTestX4(),
    runTestX5(),
    runTestY1(),
    runTestY2(),
    runTestY3(),
    runTestY4(),
    runTestY5(),
    runTestZ1(),
    runTestZ2(),
    runTestZ3(),
    runTestZ4(),
    runTestZ5(),
    runTestZ6(),
  ];
}
