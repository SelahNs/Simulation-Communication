/**
 * Unit tests for Chunk 1a pure DSP modules (math, fft, windows, signals)
 * and assumption-violation warning logic.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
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
  shannonCapacityBps,
  sinc,
  superhetFrequencies,
  thermalNoisePowerWatt,
  wattsToDbm,
} from '../math';
import { computeSpectrum, fft, ifft } from '../fft';
import { computeWindowMetrics, createWindow } from '../windows';
import { generateGaussianNoise, generateInputSignal } from '../signals';
import { createDefaultInputParams, evaluateInputWarnings } from '../../state/simDefaults';

test('math: course closed-form formulas (F8, F9, F10, F11, A15, A16, N1, N4, N5, N6)', () => {
  // F8 / N1 thermal noise
  assert.ok(Math.abs(wattsToDbm(thermalNoisePowerWatt(15000)) - -132.22) < 0.05);
  assert.ok(Math.abs(wattsToDbm(thermalNoisePowerWatt(200000)) - -120.97) < 0.05);

  // F9 Friis ordering
  const lnaFirst = friisCascadeFromDb([
    { gainDb: 20, nfDb: 1 },
    { gainDb: -7, nfDb: 10 },
    { gainDb: 0, nfDb: 15 },
  ]);
  assert.ok(Math.abs(lnaFirst.fTotalLinear - 2.88) < 0.02);
  assert.ok(Math.abs(lnaFirst.nfTotalDb - 4.6) < 0.05);

  const mixerFirst = friisCascadeFromDb([
    { gainDb: -7, nfDb: 10 },
    { gainDb: 20, nfDb: 1 },
    { gainDb: 0, nfDb: 15 },
  ]);
  assert.ok(Math.abs(mixerFirst.fTotalLinear - 12.83) < 0.05);
  assert.ok(Math.abs(mixerFirst.nfTotalDb - 11.08) < 0.05);

  // N6 Friis
  const n6 = friisCascadeFromDb([
    { gainDb: 20, nfDb: 4 },
    { gainDb: -1, nfDb: 1 },
    { gainDb: 0, nfDb: 12 },
  ]);
  assert.ok(Math.abs(n6.fTotalLinear - 2.7) < 0.02);
  assert.ok(Math.abs(n6.nfTotalDb - 4.32) < 0.05);

  // F10 Shannon & Nyquist
  const cap = shannonCapacityBps(3000, dbToPowerRatio(30));
  assert.ok(Math.abs(cap - 29901.68) < 1);
  assert.equal(nyquistSignallingPulsesPerSec(3000), 6000);

  // F11 Baseband saving
  const wifi = basebandSavingAnalysis(2.412e9, 20e6);
  assert.equal(wifi.passbandMinFsHz, 4.844e9);
  assert.equal(wifi.complexBasebandFsHz, 20e6);
  assert.equal(wifi.realValuesBasebandPerSec, 40e6);
  assert.ok(Math.abs(wifi.savingFactor - 121.1) < 0.2);

  // A15 Superheterodyne closed-form
  assert.deepEqual(superhetFrequencies(1000e3, 455e3), { fLoHz: 1455e3, fImageHz: 1910e3 });
  assert.deepEqual(superhetFrequencies(1400e3, 455e3), { fLoHz: 1855e3, fImageHz: 2310e3 });
  assert.deepEqual(superhetFrequencies(700e3, 455e3), { fLoHz: 1155e3, fImageHz: 1610e3 });

  // A16 Quarter-wave antenna
  assert.equal(quarterWaveAntennaM(3000), 25000);
  assert.equal(quarterWaveAntennaM(1e6), 75);
  assert.equal(quarterWaveAntennaM(100e6), 0.75);

  // N4 Cable & N5 Amplifier
  assert.equal(cableLossDb(0.05, 100), 5);
  assert.deepEqual(amplifierStage(-60, 40, 20, 10), { pOutDbw: -40, snrOutDb: 30 });

  // Q(2) and sinc
  assert.ok(Math.abs(qFunc(2) - 0.02275) < 1e-4);
  assert.equal(sinc(0), 1);
  assert.ok(Math.abs(sinc(1)) < 1e-12);
});

test('fft: round-trip IFFT(FFT(x)) === x and calibrated tone peak accuracy', () => {
  const n = 2048;
  const fsHz = 16384; // bin spacing = 8 Hz
  const f0Hz = 1024; // exact bin 128
  const ampV = 3.5;
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = ampV * Math.cos((2 * Math.PI * f0Hz * i) / fsHz);
  }

  const fwd = fft(x);
  const inv = ifft(fwd.re, fwd.im);
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    maxErr = Math.max(maxErr, Math.abs(inv.re[i] - x[i]), Math.abs(inv.im[i]));
  }
  assert.ok(maxErr < 1e-11, `IFFT round-trip max error too large: ${maxErr}`);

  const specOne = computeSpectrum(x, fsHz, { windowType: 'rect', oneSided: true });
  const binIdx = Math.round(f0Hz / specOne.dfHz);
  assert.ok(Math.abs(specOne.magnitude[binIdx] - ampV) < 1e-9);

  const specTwo = computeSpectrum(x, fsHz, { windowType: 'rect', oneSided: false });
  const posIdx = specTwo.fHz.indexOf(f0Hz);
  assert.ok(Math.abs(specTwo.magnitude[posIdx] - ampV / 2) < 1e-9);
});

test('windows: Hann coherent gain and ENBW match standard values', () => {
  const w = createWindow('hann', 4096);
  const m = computeWindowMetrics(w);
  assert.ok(Math.abs(m.coherentGain - 0.5) < 1e-3);
  assert.ok(Math.abs(m.enbwBins - 1.5) < 1e-3);
});

test('signals: two-tone A5 peak = 0.898 V, Pm = 0.26 V^2; Gaussian noise stats', () => {
  const params = {
    ...createDefaultInputParams(),
    signalType: 'two_tone' as const,
    f1Hz: 50,
    ampV: 0.4,
    f2Hz: 100,
    amp2V: 0.6,
    dcOffsetV: 0,
    fsHz: 100000,
    durationSec: 0.04, // exact 2 cycles of 50 Hz, 4 cycles of 100 Hz
  };
  const sig = generateInputSignal(params);
  const stats = computeSignalStats(sig.samples);
  assert.ok(Math.abs(stats.peakAbsV - 0.89775) < 0.002, `Expected ~0.898 V, got ${stats.peakAbsV}`);
  assert.ok(Math.abs(stats.totalPowerWatt - 0.26) < 0.002, `Expected 0.26 W, got ${stats.totalPowerWatt}`);

  const noise = generateGaussianNoise(200000, 1.0, 0.5, 42);
  const nStats = computeSignalStats(noise);
  assert.ok(Math.abs(nStats.meanV - 1.0) < 0.01);
  assert.ok(Math.abs(nStats.totalPowerWatt - 1.25) < 0.02);
});

test('warnings: detects aliasing and fc not >> W', () => {
  const bad = {
    ...createDefaultInputParams(),
    f1Hz: 120000,
    fsHz: 200000,
    fcHz: 20000,
  };
  const warns = evaluateInputWarnings(bad, null);
  assert.ok(warns.some((w) => w.code === 'ALIASING'));
  assert.ok(warns.some((w) => w.code === 'FC-NOT-GG-W'));
});
