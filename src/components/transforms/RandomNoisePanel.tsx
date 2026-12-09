/**
 * Chapter 1 Sub-Lab 5: Random Processes, Gaussian Histogram & Q-Function (F6),
 * Random-Phase Sinusoid Autocorrelation (F6), White vs. RC-Filtered Noise PSD,
 * Wiener-Khinchin Verification, and Noise-Equivalent Bandwidth B_N (F7, F8).
 */

import { useMemo, useState } from 'react';
import { applyRcLowpassFft, rcLowpassFreqResponse } from '../../dsp/filters';
import { computeSignalStats, qFunc, relativeErrorPct } from '../../dsp/math';
import { generateGaussianNoise, generateRandomPhaseSinusoid } from '../../dsp/signals';
import { autocorrelation, noiseEquivalentBandwidthHz, wienerKhinchinCheck } from '../../dsp/spectral';
import { PlotCanvas, type PlotMarker } from '../PlotCanvas';

type RandomMode = 'gaussian' | 'random_sine';

export function RandomNoisePanel() {
  const [mode, setMode] = useState<RandomMode>('gaussian');
  const [dcMeanV, setDcMeanV] = useState<number>(1.0); // F6 default: 1 V DC + sigma 0.5 V -> E[X^2] = 1.25 W
  const [sigmaV, setSigmaV] = useState<number>(0.5);
  const [thresholdV, setThresholdV] = useState<number>(1.0); // F6 default: P(n > 1 V) = Q(2) = 0.0228
  const [sampleCount, setSampleCount] = useState<number>(131072);
  const [enableRcFilter, setEnableRcFilter] = useState<boolean>(true);
  const [rcUs, setRcUs] = useState<number>(10.0); // fs = 500 kHz -> f3dB = 15.92 kHz, B_N = 25.00 kHz

  const [sineAmpV, setSineAmpV] = useState<number>(2.0);
  const [sineF0Hz, setSineF0Hz] = useState<number>(1000);
  const [seed, setSeed] = useState<number>(3174);

  const gaussianAnalysis = useMemo(() => {
    if (mode !== 'gaussian') return null;

    const fsHz = 2000000; // 2 MHz so RC filter 1/f^2 tail truncation at Nyquist is < 1%
    const rcSec = rcUs * 1e-6;
    const rawNoise = generateGaussianNoise(sampleCount, 0, sigmaV, seed);
    const xWithDc = new Float64Array(sampleCount);
    let exceedCount = 0;
    for (let i = 0; i < sampleCount; i++) {
      xWithDc[i] = dcMeanV + rawNoise[i];
      if (rawNoise[i] > thresholdV) exceedCount++;
    }

    const stats = computeSignalStats(xWithDc);
    const empiricalTailProb = exceedCount / sampleCount;
    const zVal = thresholdV / Math.max(1e-9, sigmaV);
    const theoryTailProb = qFunc(zVal);
    const theoryTotalPowerW = dcMeanV * dcMeanV + sigmaV * sigmaV;

    // Build normalized histogram PDF for xWithDc
    const numBins = 64;
    const xLo = dcMeanV - 4 * sigmaV;
    const xHi = dcMeanV + 4 * sigmaV;
    const binW = (xHi - xLo) / numBins;
    const counts = new Float64Array(numBins);
    for (let i = 0; i < sampleCount; i++) {
      const idx = Math.floor((xWithDc[i] - xLo) / binW);
      if (idx >= 0 && idx < numBins) counts[idx]++;
    }
    const histX = new Float64Array(numBins);
    const histPdf = new Float64Array(numBins);
    const theoryPdf = new Float64Array(numBins);
    const normFactor = 1 / (sigmaV * Math.sqrt(2 * Math.PI));
    for (let i = 0; i < numBins; i++) {
      const xv = xLo + (i + 0.5) * binW;
      histX[i] = xv;
      histPdf[i] = counts[i] / (sampleCount * binW);
      const u = (xv - dcMeanV) / sigmaV;
      theoryPdf[i] = normFactor * Math.exp(-0.5 * u * u);
    }

    // Zero-mean noise for Wiener-Khinchin PSD & RC-filtered B_N verification
    const noiseForPsd = enableRcFilter ? applyRcLowpassFft(rawNoise, fsHz, rcSec) : rawNoise;
    const wk = wienerKhinchinCheck(noiseForPsd, fsHz, 128);

    // Theoretical one-sided PSD of white input noise: S_in_one(f) = 2 * sigma^2 / fs (over [0, fs/2])
    const sInOneSided = (2 * sigmaV * sigmaV) / fsHz;
    const fKhz = new Float64Array(wk.psd.fHz.length);
    const theoryPsd = new Float64Array(wk.psd.fHz.length);
    const rcResp = rcLowpassFreqResponse(wk.psd.fHz, rcSec);
    const magSq = new Float64Array(wk.psd.fHz.length);
    for (let i = 0; i < wk.psd.fHz.length; i++) {
      fKhz[i] = wk.psd.fHz[i] / 1000;
      const m2 = rcResp.mag[i] * rcResp.mag[i];
      magSq[i] = m2;
      theoryPsd[i] = enableRcFilter ? sInOneSided * m2 : sInOneSided;
    }

    // B_N measured two ways: (1) integral of |H(f)|^2 df, (2) empirical filtered noise power / S_in_one(0)
    const bnIntegralHz = noiseEquivalentBandwidthHz(wk.psd.fHz, magSq, 1);
    const bnFromNoisePowerHz = sInOneSided > 0 ? wk.timeDomainPower / sInOneSided : 0;
    const bnTheoryHz = enableRcFilter ? 1 / (4 * rcSec) : fsHz / 2;

    // Autocorrelation lags in us + theoretical overlay
    const acLagsUs = new Float64Array(wk.ac.lagsSec.length);
    const acTheory = new Float64Array(wk.ac.lagsSec.length);
    const rcOutVarTheory = sInOneSided * (1 / (4 * rcSec));
    for (let i = 0; i < wk.ac.lagsSec.length; i++) {
      const tau = wk.ac.lagsSec[i];
      acLagsUs[i] = tau * 1e6;
      if (enableRcFilter) {
        acTheory[i] = rcOutVarTheory * Math.exp(-Math.abs(tau) / rcSec);
      } else {
        acTheory[i] = wk.ac.lagsSamples[i] === 0 ? sigmaV * sigmaV : 0;
      }
    }

    // Crop PSD to [0, 120 kHz] when RC filtered so rolloff and B_N are crystal clear
    const maxPsdKhz = enableRcFilter ? Math.min(250, Math.max(80, (rcResp.f3dBHz / 1e3) * 8)) : 250;
    const psdXArr: number[] = [];
    const psdMeasArr: number[] = [];
    const psdThArr: number[] = [];
    for (let i = 0; i < fKhz.length; i++) {
      if (fKhz[i] <= maxPsdKhz) {
        psdXArr.push(fKhz[i]);
        // Display in uW/kHz = 1e9 * W/Hz for legible numbers (1e-6 W/Hz -> 1000 uW/kHz)
        psdMeasArr.push(wk.psd.psdLinear[i] * 1e6);
        psdThArr.push(theoryPsd[i] * 1e6);
      }
    }

    return {
      fsHz,
      stats,
      empiricalTailProb,
      theoryTailProb,
      zVal,
      theoryTotalPowerW,
      histX,
      histPdf,
      theoryPdf,
      wk,
      psdX: new Float64Array(psdXArr),
      psdMeas: new Float64Array(psdMeasArr),
      psdTh: new Float64Array(psdThArr),
      acLagsUs,
      acTheory,
      f3dBHz: rcResp.f3dBHz,
      bnTheoryHz,
      bnIntegralHz,
      bnFromNoisePowerHz,
    };
  }, [mode, dcMeanV, sigmaV, thresholdV, sampleCount, enableRcFilter, rcUs, seed]);

  const sineAnalysis = useMemo(() => {
    if (mode !== 'random_sine') return null;

    const fsHz = 64000;
    const nSamples = 16384;
    const thetaRad = ((seed * 2654435761) % 360) * (Math.PI / 180);
    const sig = generateRandomPhaseSinusoid(nSamples, fsHz, sineF0Hz, sineAmpV, thetaRad);
    const maxLag = Math.min(400, Math.round((2.5 * fsHz) / Math.max(100, sineF0Hz)));
    const ac = autocorrelation(sig.samples, fsHz, maxLag, true);
    const wk = wienerKhinchinCheck(sig.samples, fsHz, maxLag);

    const tMs = new Float64Array(Math.min(512, nSamples));
    const xCrop = new Float64Array(tMs.length);
    for (let i = 0; i < tMs.length; i++) {
      tMs[i] = sig.tSec[i] * 1000;
      xCrop[i] = sig.samples[i];
    }

    const lagMs = new Float64Array(ac.lagsSec.length);
    const rTheory = new Float64Array(ac.lagsSec.length);
    let maxErr = 0;
    for (let i = 0; i < ac.lagsSec.length; i++) {
      const tau = ac.lagsSec[i];
      lagMs[i] = tau * 1000;
      const rt = 0.5 * sineAmpV * sineAmpV * Math.cos(2 * Math.PI * sineF0Hz * tau);
      rTheory[i] = rt;
      maxErr = Math.max(maxErr, Math.abs(ac.rxx[i] - rt));
    }

    return {
      thetaDeg: (thetaRad * 180) / Math.PI,
      tMs,
      xCrop,
      lagMs,
      rMeas: ac.rxx,
      rTheory,
      rZeroTheory: 0.5 * sineAmpV * sineAmpV,
      rZeroMeas: ac.rxxAtZero,
      maxErr,
      wk,
    };
  }, [mode, sineAmpV, sineF0Hz, seed]);

  const histMarkers: PlotMarker[] = gaussianAnalysis
    ? [
        {
          axis: 'x',
          value: dcMeanV + thresholdV,
          label: `mu + ${thresholdV.toFixed(2)} V (z=${gaussianAnalysis.zVal.toFixed(2)})`,
          color: '#DC2626',
        },
      ]
    : [];

  const psdMarkers: PlotMarker[] =
    gaussianAnalysis && enableRcFilter
      ? [
          {
            axis: 'x',
            value: gaussianAnalysis.f3dBHz / 1e3,
            label: `f3dB=${(gaussianAnalysis.f3dBHz / 1e3).toFixed(1)} kHz`,
            color: '#D97706',
          },
          {
            axis: 'x',
            value: gaussianAnalysis.bnTheoryHz / 1e3,
            label: `B_N=${(gaussianAnalysis.bnTheoryHz / 1e3).toFixed(1)} kHz`,
            color: '#0D9488',
          },
        ]
      : [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Controls */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="border-b border-slate-100 pb-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Random Processes, Q-Function &amp; Noise PSD
          </h2>
          <p className="text-xs text-slate-500">
            Gaussian PDF, Wiener-Khinchin theorem, and noise-equivalent bandwidth B_N
          </p>
        </div>

        {/* Process selector */}
        <div className="grid grid-cols-2 border border-slate-200 rounded-md p-0.5 bg-slate-50 text-xs">
          <button
            type="button"
            onClick={() => setMode('gaussian')}
            className={`py-1.5 rounded font-medium ${
              mode === 'gaussian' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Gaussian Noise
          </button>
          <button
            type="button"
            onClick={() => setMode('random_sine')}
            className={`py-1.5 rounded font-medium ${
              mode === 'random_sine' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Random-Phase Sine
          </button>
        </div>

        {mode === 'gaussian' && gaussianAnalysis && (
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="rn-dc" className="font-medium text-slate-700">
                  DC mean (V)
                </label>
                <span className="font-mono tabular-nums text-slate-900">{dcMeanV.toFixed(2)} V</span>
              </div>
              <input
                id="rn-dc"
                type="range"
                min={-2}
                max={3}
                step={0.1}
                value={dcMeanV}
                onChange={(e) => setDcMeanV(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="rn-sigma" className="font-medium text-slate-700">
                  Noise std dev sigma
                </label>
                <span className="font-mono tabular-nums text-slate-900">{sigmaV.toFixed(2)} V</span>
              </div>
              <input
                id="rn-sigma"
                type="range"
                min={0.1}
                max={2.0}
                step={0.05}
                value={sigmaV}
                onChange={(e) => setSigmaV(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="rn-thresh" className="font-medium text-slate-700">
                  Tail threshold v_th (for P(n &gt; v_th))
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {thresholdV.toFixed(2)} V (z = {gaussianAnalysis.zVal.toFixed(2)})
                </span>
              </div>
              <input
                id="rn-thresh"
                type="range"
                min={0.1}
                max={2.5}
                step={0.05}
                value={thresholdV}
                onChange={(e) => setThresholdV(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>

            <div>
              <label htmlFor="rn-samples" className="block text-xs font-medium text-slate-700 mb-1">
                Sample count N (seeded PRNG)
              </label>
              <select
                id="rn-samples"
                value={sampleCount}
                onChange={(e) => setSampleCount(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
              >
                <option value={32768}>32,768 samples</option>
                <option value={65536}>65,536 samples</option>
                <option value={131072}>131,072 samples</option>
                <option value={262144}>262,144 samples</option>
              </select>
            </div>

            <div className="pt-2 border-t border-slate-100 space-y-2.5">
              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span className="font-medium text-slate-700">Pass noise through RC low-pass filter</span>
                <input
                  type="checkbox"
                  checked={enableRcFilter}
                  onChange={(e) => setEnableRcFilter(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 rounded"
                />
              </label>
              {enableRcFilter && (
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label htmlFor="rn-rc" className="font-medium text-slate-700">
                      RC time constant
                    </label>
                    <span className="font-mono tabular-nums text-slate-900">{rcUs.toFixed(1)} us</span>
                  </div>
                  <input
                    id="rn-rc"
                    type="range"
                    min={2}
                    max={40}
                    step={1}
                    value={rcUs}
                    onChange={(e) => setRcUs(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>
              )}
            </div>

            {/* Measured vs Theory summary */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-xs">
              <div className="font-semibold text-slate-900">Gaussian &amp; Wiener-Khinchin Checks</div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">P(n &gt; v_th) meas / Q(z):</span>
                <span className="text-slate-900">
                  {gaussianAnalysis.empiricalTailProb.toFixed(4)} /{' '}
                  {gaussianAnalysis.theoryTailProb.toFixed(4)}
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">Total E[X^2] meas / theory:</span>
                <span className="text-slate-900">
                  {gaussianAnalysis.stats.totalPowerWatt.toFixed(4)} /{' '}
                  {gaussianAnalysis.theoryTotalPowerW.toFixed(4)} W
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">R_x(0) vs int S_x(f) df:</span>
                <span className="text-slate-900">
                  {gaussianAnalysis.wk.rxxZero.toFixed(4)} /{' '}
                  {gaussianAnalysis.wk.integratedPsdPower.toFixed(4)} W
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">Wiener-Khinchin diff:</span>
                <span className="text-slate-900">
                  {gaussianAnalysis.wk.powerDiffPct.toFixed(2)}%
                </span>
              </div>
              {enableRcFilter && (
                <>
                  <div className="flex justify-between font-mono tabular-nums pt-1 border-t border-slate-200">
                    <span className="text-slate-600 font-sans">B_N (from noise power):</span>
                    <span className="text-slate-900">
                      {(gaussianAnalysis.bnFromNoisePowerHz / 1e3).toFixed(2)} kHz
                    </span>
                  </div>
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600 font-sans">B_N theory = 1/(4 RC):</span>
                    <span className="text-slate-700">
                      {(gaussianAnalysis.bnTheoryHz / 1e3).toFixed(2)} kHz (err{' '}
                      {relativeErrorPct(
                        gaussianAnalysis.bnFromNoisePowerHz,
                        gaussianAnalysis.bnTheoryHz,
                      ).toFixed(2)}
                      %)
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {mode === 'random_sine' && sineAnalysis && (
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="rn-sine-a" className="font-medium text-slate-700">
                  Amplitude A
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {sineAmpV.toFixed(2)} V
                </span>
              </div>
              <input
                id="rn-sine-a"
                type="range"
                min={0.5}
                max={5}
                step={0.25}
                value={sineAmpV}
                onChange={(e) => setSineAmpV(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="rn-sine-f0" className="font-medium text-slate-700">
                  Frequency f0
                </label>
                <span className="font-mono tabular-nums text-slate-900">{sineF0Hz} Hz</span>
              </div>
              <input
                id="rn-sine-f0"
                type="range"
                min={250}
                max={4000}
                step={250}
                value={sineF0Hz}
                onChange={(e) => setSineF0Hz(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>

            <button
              type="button"
              onClick={() => setSeed((s) => s + 17)}
              className="w-full py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded"
            >
              Draw new random phase (current theta = {sineAnalysis.thetaDeg.toFixed(1)} deg)
            </button>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-xs">
              <div className="font-semibold text-slate-900">WSS Autocorrelation Check (F6)</div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">R(0) measured / A^2/2:</span>
                <span className="text-slate-900">
                  {sineAnalysis.rZeroMeas.toFixed(4)} / {sineAnalysis.rZeroTheory.toFixed(4)} W
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">Max abs(R_meas - R_theory):</span>
                <span className="text-slate-900">{sineAnalysis.maxErr.toFixed(4)} W</span>
              </div>
              <p className="text-[11px] text-slate-600 pt-1">
                Notice R(tau) = (A^2/2) cos(2 pi f0 tau) is completely independent of the random
                initial phase theta.
              </p>
            </div>
          </div>
        )}
      </aside>

      {/* Plots */}
      <div className="lg:col-span-8 space-y-4">
        {mode === 'gaussian' && gaussianAnalysis && (
          <>
            <PlotCanvas
              testId="plot-noise-hist"
              title="Gaussian Empirical Histogram vs. Theoretical PDF N(DC, sigma^2)"
              subtitle={`N = ${sampleCount.toLocaleString()} samples · P(n > ${thresholdV.toFixed(2)} V) = ${gaussianAnalysis.empiricalTailProb.toFixed(4)} vs Q(${gaussianAnalysis.zVal.toFixed(2)}) = ${gaussianAnalysis.theoryTailProb.toFixed(4)}`}
              xLabel="Voltage x (V)"
              yLabel="Probability density f_X(x)"
              series={[
                {
                  label: 'Empirical histogram',
                  x: gaussianAnalysis.histX,
                  y: gaussianAnalysis.histPdf,
                  color: '#1D4ED8',
                  lineWidth: 1.8,
                },
                {
                  label: 'Theoretical Gaussian PDF',
                  x: gaussianAnalysis.histX,
                  y: gaussianAnalysis.theoryPdf,
                  color: '#D97706',
                  dashed: true,
                  lineWidth: 1.8,
                },
              ]}
              markers={histMarkers}
              heightPx={220}
            />

            <PlotCanvas
              testId="plot-noise-psd"
              title={
                enableRcFilter
                  ? 'RC-Filtered Noise Welch PSD vs. Theory S_y(f) = S_x(f) abs(H(f))^2'
                  : 'White Noise Welch PSD vs. Flat Theory S_x(f) = 2 sigma^2 / fs'
              }
              subtitle={`Wiener-Khinchin: R(0) = ${gaussianAnalysis.wk.rxxZero.toFixed(4)} W vs integral S(f)df = ${gaussianAnalysis.wk.integratedPsdPower.toFixed(4)} W (${gaussianAnalysis.wk.psd.numSegments} Welch segments)`}
              xLabel="Frequency (kHz)"
              yLabel="One-sided PSD (uW / Hz)"
              series={[
                {
                  label: 'Measured Welch PSD',
                  x: gaussianAnalysis.psdX,
                  y: gaussianAnalysis.psdMeas,
                  color: '#0D9488',
                  lineWidth: 1.6,
                },
                {
                  label: 'Theoretical PSD',
                  x: gaussianAnalysis.psdX,
                  y: gaussianAnalysis.psdTh,
                  color: '#D97706',
                  dashed: true,
                  lineWidth: 1.8,
                },
              ]}
              markers={psdMarkers}
              heightPx={220}
            />

            <PlotCanvas
              testId="plot-noise-ac"
              title="Autocorrelation R_x(tau) — Measured vs. Theory"
              subtitle={
                enableRcFilter
                  ? `RC-filtered noise: R_y(tau) = R_y(0) exp(-abs(tau) / RC), RC = ${rcUs.toFixed(1)} us`
                  : 'White noise: impulse-like spike at lag tau = 0 with R(0) = sigma^2'
              }
              xLabel="Lag tau (us)"
              yLabel="Autocorrelation R(tau) (V^2)"
              series={[
                {
                  label: 'Measured R_x(tau)',
                  x: gaussianAnalysis.acLagsUs,
                  y: gaussianAnalysis.wk.ac.rxx,
                  color: '#1D4ED8',
                  lineWidth: 1.7,
                },
                {
                  label: 'Theoretical R_x(tau)',
                  x: gaussianAnalysis.acLagsUs,
                  y: gaussianAnalysis.acTheory,
                  color: '#D97706',
                  dashed: true,
                  lineWidth: 1.6,
                },
              ]}
              heightPx={205}
            />
          </>
        )}

        {mode === 'random_sine' && sineAnalysis && (
          <>
            <PlotCanvas
              testId="plot-sine-ac"
              title="Random-Phase Sinusoid Autocorrelation R_x(tau) vs. (A^2 / 2) cos(2 pi f0 tau)"
              subtitle={`theta = ${sineAnalysis.thetaDeg.toFixed(1)} deg · R(0) = ${sineAnalysis.rZeroMeas.toFixed(4)} W vs theory ${sineAnalysis.rZeroTheory.toFixed(4)} W`}
              xLabel="Lag tau (ms)"
              yLabel="R_x(tau) (V^2)"
              series={[
                {
                  label: 'Measured R_x(tau)',
                  x: sineAnalysis.lagMs,
                  y: sineAnalysis.rMeas,
                  color: '#1D4ED8',
                  lineWidth: 1.8,
                },
                {
                  label: 'Theory (A^2/2) cos(2 pi f0 tau)',
                  x: sineAnalysis.lagMs,
                  y: sineAnalysis.rTheory,
                  color: '#D97706',
                  dashed: true,
                  lineWidth: 1.6,
                },
              ]}
              heightPx={245}
            />

            <PlotCanvas
              testId="plot-sine-sample"
              title="Sample Realization X(t) = A cos(2 pi f0 t + theta)"
              subtitle={`f0 = ${sineF0Hz} Hz · A = ${sineAmpV.toFixed(2)} V · random phase theta = ${sineAnalysis.thetaDeg.toFixed(1)} deg`}
              xLabel="Time (ms)"
              yLabel="Amplitude (V)"
              series={[
                {
                  label: 'X(t)',
                  x: sineAnalysis.tMs,
                  y: sineAnalysis.xCrop,
                  color: '#0D9488',
                  lineWidth: 1.7,
                },
              ]}
              heightPx={210}
            />
          </>
        )}
      </div>
    </div>
  );
}
