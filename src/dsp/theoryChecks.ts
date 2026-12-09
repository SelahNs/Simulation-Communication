/**
 * Executable Theory Check suite for ECEG-3174 Step 1.
 * Every row computes actual values from pure /src/dsp functions (never hardcoded)
 * and compares against Master Context Part 3 expectations (1% closed-form, 3% simulation).
 */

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

/** A10b: DSB-SC Carrier Recovery — Squaring Loop (2fc line, /2, 180 deg ambiguity) & Costas Loop (0 deg vs 180 deg lock). */
export function runTestA10b(): TheoryCheckRow {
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
    id: 'A10b',
    group: 'A',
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

/** Run all Theory Check tests implemented through Chunk 6 (41 vectors: F1-F11, A1-A17 + A10b, N1-N7, N9, X1-X4). */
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
    runTestA10b(),
    runTestA11(),
    runTestA12(),
    runTestA13(),
    runTestA14(),
    runTestA15(),
    runTestA16(),
    runTestA17(),
    runTestN1(),
    runTestN2(),
    runTestN3(),
    runTestN4(),
    runTestN5(),
    runTestN6(),
    runTestN7(),
    runTestN9(),
    runTestX1(),
    runTestX2(),
    runTestX3(),
    runTestX4(),
  ];
}
