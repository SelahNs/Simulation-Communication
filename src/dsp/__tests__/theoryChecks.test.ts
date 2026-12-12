/**
 * Node test harness for ECEG-3174 pure DSP library (Chunk 1b) and Theory Check vectors.
 * Run with: npx --yes tsx --test src/dsp/__tests__/theoryChecks.test.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEchoChannel,
  applyRcLowpassIir,
  checkDistortionless,
  convolveFir,
  designFirBandpass,
  designFirLowpass,
  echoChannelFreqResponse,
  idealBandpassFft,
  idealLowpassFft,
  rcLowpassFreqResponse,
} from '../filters';
import { computeSignalStats } from '../math';
import { createTimeAxisSec, generateGaussianNoise } from '../signals';
import {
  checkAliasing,
  resampleBandlimited,
  resampleLinear,
  stft,
  welchPsd,
  wienerKhinchinCheck,
} from '../spectral';
import {
  complexEnvelope,
  reconstructPassbandFromComplexEnvelope,
  roundTripFftError,
} from '../transforms';
import { runImplementedTheoryChecks } from '../theoryChecks';

test('DSP library: FIR LPF/BPF, ideal FFT filters, causal RC IIR, echo channel & distortionless check', () => {
  const fsHz = 100000;
  const n = 4096;
  const t = createTimeAxisSec(n, fsHz);
  // Two tones: 1 kHz (passband) and 20 kHz (stopband for 5 kHz LPF)
  const x = new Float64Array(n);
  const lowTone = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    lowTone[i] = Math.cos(2 * Math.PI * 1000 * t[i]);
    x[i] = lowTone[i] + Math.cos(2 * Math.PI * 20000 * t[i]);
  }

  // FIR LPF
  const hLpf = designFirLowpass(101, 5000, fsHz, 'hamming');
  const yFir = convolveFir(x, hLpf, true);
  // Check interior 70% matches lowTone closely
  let errSq = 0;
  let refSq = 0;
  for (let i = 400; i < n - 400; i++) {
    const d = yFir[i] - lowTone[i];
    errSq += d * d;
    refSq += lowTone[i] * lowTone[i];
  }
  assert.ok(Math.sqrt(errSq / refSq) < 0.02, 'FIR LPF should reject 20 kHz and pass 1 kHz');

  // Ideal FFT LPF & BPF
  const yIdealLpf = idealLowpassFft(x, fsHz, 5000);
  const yIdealBpf = idealBandpassFft(x, fsHz, 15000, 25000);
  assert.ok(Math.abs(computeSignalStats(yIdealLpf).totalPowerWatt - 0.5) < 0.02);
  assert.ok(Math.abs(computeSignalStats(yIdealBpf).totalPowerWatt - 0.5) < 0.02);

  // FIR BPF
  const hBpf = designFirBandpass(101, 15000, 25000, fsHz, 'hamming');
  const yFirBpf = convolveFir(x, hBpf, true);
  assert.ok(Math.abs(computeSignalStats(yFirBpf.subarray(400, n - 400)).totalPowerWatt - 0.5) < 0.03);

  // Causal RC step response reaches 1 - 1/e (~0.6321) at t = RC
  const rcSec = 1e-4; // 100 us = 10 samples at 100 kHz
  const step = new Float64Array(500).fill(1);
  const yStep = applyRcLowpassIir(step, fsHz, rcSec);
  assert.ok(Math.abs(yStep[9] - (1 - Math.exp(-1))) < 0.05);

  // Echo channel time-domain application
  const impulse = new Float64Array(256);
  impulse[10] = 1;
  const yEcho = applyEchoChannel(impulse, fsHz, 0.5, 5e-5); // 5 samples delay
  assert.ok(Math.abs(yEcho[10] - 1) < 1e-9);
  assert.ok(Math.abs(yEcho[15] - 0.5) < 1e-9);

  // Distortionless check: ideal flat response passes, echo channel with a=0.5 fails
  const fAxis = new Float64Array(501);
  for (let i = 0; i < 501; i++) fAxis[i] = i * 1000;
  const flatMag = new Float64Array(501).fill(2.0);
  const constDelay = new Float64Array(501).fill(1e-4);
  assert.equal(checkDistortionless(fAxis, flatMag, constDelay, 0, 50000).isDistortionless, true);

  const echoResp = echoChannelFreqResponse(fAxis, 0.5, 1e-5);
  assert.equal(
    checkDistortionless(fAxis, echoResp.mag, echoResp.groupDelaySec, 0, 200000).isDistortionless,
    false,
  );

  // RC lowpass at f << f3dB is nearly distortionless
  const rcResp = rcLowpassFreqResponse(fAxis, 1e-6); // f3dB = 159 kHz
  assert.equal(
    checkDistortionless(fAxis, rcResp.mag, rcResp.groupDelaySec, 0, 10000).isDistortionless,
    true,
  );
});

test('DSP library: complex envelope reconstruction, Welch PSD, Wiener-Khinchin, STFT, resampler, aliasing', () => {
  const fsHz = 200000;
  const fcHz = 25000;
  const n = 4096;
  const t = createTimeAxisSec(n, fsHz);
  const passband = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const m = 1 + 0.5 * Math.cos(2 * Math.PI * 1000 * t[i]);
    passband[i] = m * Math.cos(2 * Math.PI * fcHz * t[i] + 0.4);
  }

  // Complex envelope extract + reconstruct
  const ce = complexEnvelope(passband, fsHz, fcHz);
  const recon = reconstructPassbandFromComplexEnvelope(ce.i, ce.q, fsHz, fcHz);
  let maxReconErr = 0;
  for (let i = 0; i < n; i++) {
    maxReconErr = Math.max(maxReconErr, Math.abs(recon[i] - passband[i]));
  }
  assert.ok(maxReconErr < 1e-10, `Passband reconstruction error too large: ${maxReconErr}`);
  assert.ok(
    Math.abs(ce.passbandEnergy - ce.halfComplexEnvelopeEnergy) / ce.passbandEnergy < 0.01,
    'Ex should equal 0.5 * E(x_tilde) for fc >> B',
  );
  assert.ok(roundTripFftError(passband) < 1e-11);

  // Welch PSD + Wiener-Khinchin on white noise
  const wn = generateGaussianNoise(32768, 0, 2.0, 9001); // variance = 4.0 W
  const wk = wienerKhinchinCheck(wn, fsHz, 128);
  assert.ok(Math.abs(wk.rxxZero - 4.0) / 4.0 < 0.03);
  assert.ok(wk.powerDiffPct < 3.0, `Wiener-Khinchin power diff ${wk.powerDiffPct}% too large`);
  const psdTwo = welchPsd(wn, fsHz, { oneSided: false, segmentLength: 1024 });
  assert.ok(Math.abs(psdTwo.totalPowerWatt - 4.0) / 4.0 < 0.03);

  // STFT output dimensions and peak bin
  const stftRes = stft(passband, fsHz, { frameSize: 512, hopSize: 128 });
  assert.ok(stftRes.numFrames > 20);
  assert.equal(stftRes.numBins, 257);
  // Check peak frequency in middle frame is near fc = 25 kHz
  const midFrame = stftRes.magDbFrames[Math.floor(stftRes.numFrames / 2)];
  let bestBin = 0;
  for (let k = 1; k < midFrame.length; k++) {
    if (midFrame[k] > midFrame[bestBin]) bestBin = k;
  }
  assert.ok(Math.abs(stftRes.fHz[bestBin] - fcHz) < 1500);

  // Resamplers (upsample and downsample a 1 kHz tone)
  const fsLow = 20000;
  const toneLow = new Float64Array(400);
  for (let i = 0; i < toneLow.length; i++) {
    toneLow[i] = Math.cos((2 * Math.PI * 1000 * i) / fsLow);
  }
  const up = resampleBandlimited(toneLow, fsLow, 80000);
  assert.equal(up.length, 1600);
  const back = resampleLinear(up, 80000, fsLow);
  assert.equal(back.length, 400);
  assert.ok(Math.abs(computeSignalStats(back).totalPowerWatt - 0.5) < 0.03);

  // Aliasing check
  assert.equal(checkAliasing(12000, 20000).isAliased, true);
  assert.equal(checkAliasing(1000, 200000, 20000).isAliased, false);
  assert.equal(checkAliasing(1000, 100000, 20000).meetsPassbandRecommendation, false);
});

test('S2-10: full-clip complex-baseband audio chain across all 6 schemes (AM, DSB-SC, SSB, VSB, FM disc/PLL, PM)', async () => {
  const { processAngleAudioBasebandChain, processAudioBasebandChain } = await import('../audio');
  const { createDefaultChannelParams } = await import('../channel');
  const fsHz = 22050;
  const n = 11025; // 0.5 s multi-tone audio clip
  const audio = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fsHz;
    audio[i] =
      0.5 * Math.sin(2 * Math.PI * 440 * t) +
      0.3 * Math.sin(2 * Math.PI * 880 * t + 0.4) +
      0.2 * Math.cos(2 * Math.PI * 1320 * t);
  }
  const cleanCh = createDefaultChannelParams();
  const baseTx = {
    scheme: 'am' as const,
    acV: 2.0,
    fcHz: 60000,
    amControlMode: 'mu' as const,
    kaPerV: 0.6,
    targetMu: 0.6,
    sqA1: 1,
    sqA2: 0.1,
    dsbCarrierLeakageDb: Infinity,
    ssbSideband: 'usb' as const,
    ssbMethod: 'hilbert' as const,
    ssbPhaseErrDeg: 0,
    ssbGainErrDb: 0,
    vsbMainSideband: 'usb' as const,
    vsbVestigeHz: 500,
    vsbRollOffShape: 'raised_cosine' as const,
    vsbWithCarrier: false,
    vsbCarrierScale: 1,
  };
  const envRx = {
    type: 'envelope' as const,
    rcUs: 160,
    envelopeAutoRc: true,
    loPhaseErrDeg: 0,
    loFreqOffsetHz: 0,
    incomingCarrierPhaseDeg: 0,
    squaringInvert180: false,
    loopNaturalFreqHz: 0,
  };
  const cohRx = { ...envRx, type: 'coherent' as const };

  const amRes = processAudioBasebandChain(audio, fsHz, { ...baseTx, scheme: 'am' }, cleanCh, envRx);
  const dsbRes = processAudioBasebandChain(audio, fsHz, { ...baseTx, scheme: 'dsb_sc' }, cleanCh, cohRx);
  const ssbRes = processAudioBasebandChain(audio, fsHz, { ...baseTx, scheme: 'ssb' }, cleanCh, cohRx);
  const vsbRes = processAudioBasebandChain(audio, fsHz, { ...baseTx, scheme: 'vsb' }, cleanCh, cohRx);

  assert.ok(amRes.correlation > 0.99, `AM audio corr=${amRes.correlation}`);
  assert.ok(dsbRes.correlation > 0.99, `DSB-SC audio corr=${dsbRes.correlation}`);
  assert.ok(ssbRes.correlation > 0.99, `SSB audio corr=${ssbRes.correlation}`);
  assert.ok(vsbRes.correlation > 0.99, `VSB audio corr=${vsbRes.correlation}`);

  // FM Discriminator
  const fmDisc = processAngleAudioBasebandChain(
    audio,
    fsHz,
    { scheme: 'fm', acV: 2.0, fcHz: 60000, kfValue: 3500, kfUnit: 'hz_per_v', kpRadPerV: 2.5 },
    cleanCh,
    {
      demodType: 'slope_diff',
      useLimiter: true,
      limiterThresholdV: 0.25,
      slopeBtHz: 18000,
      pllLoopBwHz: 4500,
      pllKvHzPerV: 3500,
    },
  );
  assert.ok(fmDisc.correlation > 0.98, `FM discriminator audio corr=${fmDisc.correlation}`);

  // FM PLL
  const fmPll = processAngleAudioBasebandChain(
    audio,
    fsHz,
    { scheme: 'fm', acV: 2.0, fcHz: 60000, kfValue: 3500, kfUnit: 'hz_per_v', kpRadPerV: 2.5 },
    cleanCh,
    {
      demodType: 'pll',
      useLimiter: true,
      limiterThresholdV: 0.25,
      slopeBtHz: 18000,
      pllLoopBwHz: 4500,
      pllKvHzPerV: 3500,
    },
  );
  assert.ok(fmPll.correlation > 0.95, `FM PLL audio corr=${fmPll.correlation}`);
  assert.equal(fmPll.anglePllLocked, true, 'FM PLL should report locked on clean audio');

  // PM Chain
  const pmRes = processAngleAudioBasebandChain(
    audio,
    fsHz,
    { scheme: 'pm', acV: 2.0, fcHz: 60000, kfValue: 3500, kfUnit: 'hz_per_v', kpRadPerV: 1.5 },
    cleanCh,
    {
      demodType: 'pm_chain',
      useLimiter: true,
      limiterThresholdV: 0.25,
      slopeBtHz: 18000,
      pllLoopBwHz: 4500,
      pllKvHzPerV: 3500,
    },
  );
  assert.ok(pmRes.correlation > 0.98, `PM chain audio corr=${pmRes.correlation}`);

  // Noisy FM audio produces finite measured SNR_out and SNR_pre
  const noisyCh = { ...cleanCh, awgnEnabled: true, targetSnrPreDb: 22 };
  const fmNoisy = processAngleAudioBasebandChain(
    audio,
    fsHz,
    { scheme: 'fm', acV: 2.0, fcHz: 60000, kfValue: 3500, kfUnit: 'hz_per_v', kpRadPerV: 2.5 },
    noisyCh,
    {
      demodType: 'slope_diff',
      useLimiter: true,
      limiterThresholdV: 0.25,
      slopeBtHz: 18000,
      pllLoopBwHz: 4500,
      pllKvHzPerV: 3500,
    },
  );
  assert.ok(fmNoisy.snrOutMeasuredDb !== null && fmNoisy.snrOutMeasuredDb > 12, `FM noisy SNR_out=${fmNoisy.snrOutMeasuredDb}`);
});

test('Theory Check vectors implemented through Step 3 Chunk 5 (66 checks: all 50 course vectors F1-F11, A1-A17, B1-B10, N1-N12 + 16 extras X1-X5, Y1-Y5, Z1-Z6)', () => {
  const rows = runImplementedTheoryChecks();
  assert.equal(rows.length, 66);
  const courseCount = rows.filter((r) => ['F', 'A', 'B', 'N'].includes(r.group)).length;
  const extraCount = rows.filter((r) => ['X', 'Y', 'Z'].includes(r.group)).length;
  assert.equal(courseCount, 50, 'Course table must contain exactly 50 official vectors');
  assert.equal(extraCount, 16, 'Extra checks must contain X1-X5, Y1-Y5, Z1-Z6');
  for (const id of ['N8', 'N10', 'N11', 'N12', 'X5', 'Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6']) {
    assert.ok(rows.some((r) => r.id === id), `${id} must be present`);
  }
  assert.ok(!rows.some((r) => r.id === 'A10b'), 'A10b must remain renamed to X5');
  for (const row of rows) {
    console.log(
      `[THEORY] ${row.id} | ${row.status} | expected: ${row.expected} | actual: ${row.actual} | diff: ${row.diff}`,
    );
  }
  const failures = rows.filter((r) => r.status !== 'PASS');
  assert.equal(
    failures.length,
    0,
    `Failed Theory Checks: ${failures.map((f) => `${f.id} (${f.actual})`).join('; ')}`,
  );
});
