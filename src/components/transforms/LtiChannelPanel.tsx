/**
 * Chapter 1 Sub-Lab 3: LTI Channel Analysis (RC Low-Pass Filter, Two-Path Echo Channel,
 * and Ideal Distortionless Channel) with Magnitude, Phase, Group Delay, Phase Delay,
 * Distortionless Condition Check, Noise-Equivalent Bandwidth B_N, and Pulse Response (F4, F7).
 */

import { useMemo, useState } from 'react';
import {
  applyEchoChannel,
  applyRcLowpassFft,
  applyTransferFunctionFft,
  checkDistortionless,
  echoChannelFreqResponse,
  rcLowpassFreqResponse,
} from '../../dsp/filters';
import { amplitudeRatioToDb, relativeErrorPct } from '../../dsp/math';
import { generateGaussianPulse } from '../../dsp/signals';
import { noiseEquivalentBandwidthHz } from '../../dsp/spectral';
import { PlotCanvas, type PlotMarker } from '../PlotCanvas';

type ChannelKind = 'rc' | 'echo' | 'ideal';

export function LtiChannelPanel() {
  const [channelKind, setChannelKind] = useState<ChannelKind>('rc');
  const [rcUs, setRcUs] = useState<number>(1.0); // F7 default: 1 us -> f3dB = 159.15 kHz, B_N = 250 kHz
  const [echoA, setEchoA] = useState<number>(0.5); // F4 default: a = 0.5, T0 = 1 us -> ripple 9.54 dB, notch 1 MHz
  const [echoT0Us, setEchoT0Us] = useState<number>(1.0);
  const [idealGainK, setIdealGainK] = useState<number>(0.8);
  const [idealDelayUs, setIdealDelayUs] = useState<number>(1.0);
  const [checkBandMhz, setCheckBandMhz] = useState<number>(0.5);
  const [magDbMode, setMagDbMode] = useState<boolean>(false);

  const analysis = useMemo(() => {
    const fMaxMhz = channelKind === 'rc' ? Math.max(1.5, 10 / (2 * Math.PI * rcUs)) : 3.0;
    const fMaxHz = fMaxMhz * 1e6;
    const nFreq = 1201;
    const fHz = new Float64Array(nFreq);
    const fMhz = new Float64Array(nFreq);
    for (let i = 0; i < nFreq; i++) {
      fHz[i] = (i / (nFreq - 1)) * fMaxHz;
      fMhz[i] = fHz[i] / 1e6;
    }

    let mag: Float64Array;
    let magDb: Float64Array;
    let phaseRad: Float64Array;
    let groupDelaySec: Float64Array;
    let phaseDelaySec: Float64Array;

    let rcF3dBHz = 0;
    let rcBnTheoryHz = 0;
    let rcBnNumHz = 0;
    let echoMaxMag = 1;
    let echoMinMag = 1;
    let echoRippleDb = 0;
    let echoNotchHz = 0;

    if (channelKind === 'rc') {
      const rcSec = rcUs * 1e-6;
      const resp = rcLowpassFreqResponse(fHz, rcSec);
      mag = resp.mag;
      magDb = resp.magDb;
      phaseRad = resp.phaseRad;
      groupDelaySec = resp.groupDelaySec;
      phaseDelaySec = resp.phaseDelaySec;
      rcF3dBHz = resp.f3dBHz;
      rcBnTheoryHz = resp.bnHz;

      // Compute numerical B_N on a wide grid up to 100 * f3dB for accurate integral
      const nWide = 20001;
      const fWide = new Float64Array(nWide);
      const wideMaxHz = 100 * rcF3dBHz;
      for (let i = 0; i < nWide; i++) fWide[i] = (i / (nWide - 1)) * wideMaxHz;
      const wideResp = rcLowpassFreqResponse(fWide, rcSec);
      const magSq = new Float64Array(nWide);
      for (let i = 0; i < nWide; i++) magSq[i] = wideResp.mag[i] * wideResp.mag[i];
      rcBnNumHz = noiseEquivalentBandwidthHz(fWide, magSq, 1);
    } else if (channelKind === 'echo') {
      const t0Sec = echoT0Us * 1e-6;
      const resp = echoChannelFreqResponse(fHz, echoA, t0Sec);
      mag = resp.mag;
      magDb = resp.magDb;
      phaseRad = resp.phaseRad;
      groupDelaySec = resp.groupDelaySec;
      phaseDelaySec = resp.phaseDelaySec;
      echoMaxMag = resp.maxMag;
      echoMinMag = resp.minMag;
      echoRippleDb = resp.rippleDb;
      echoNotchHz = resp.notchSpacingHz;
    } else {
      const tdSec = idealDelayUs * 1e-6;
      mag = new Float64Array(nFreq).fill(idealGainK);
      magDb = new Float64Array(nFreq).fill(amplitudeRatioToDb(idealGainK));
      phaseRad = new Float64Array(nFreq);
      groupDelaySec = new Float64Array(nFreq).fill(tdSec);
      phaseDelaySec = new Float64Array(nFreq).fill(tdSec);
      for (let i = 0; i < nFreq; i++) {
        phaseRad[i] = -2 * Math.PI * fHz[i] * tdSec;
      }
    }

    const groupDelayUs = new Float64Array(nFreq);
    const phaseDelayUs = new Float64Array(nFreq);
    for (let i = 0; i < nFreq; i++) {
      groupDelayUs[i] = groupDelaySec[i] * 1e6;
      phaseDelayUs[i] = phaseDelaySec[i] * 1e6;
    }

    const bandLimitHz = Math.min(fMaxHz, checkBandMhz * 1e6);
    const distCheck = checkDistortionless(fHz, mag, groupDelaySec, 0, bandLimitHz);

    // Time-domain pulse response preview using a Gaussian test pulse
    const fsTimeHz = 40e6;
    const nTime = 2048;
    const pulseWidthSec = 0.35e-6;
    const centerSec = 10e-6;
    const testPulse = generateGaussianPulse(nTime, fsTimeHz, pulseWidthSec, 1, centerSec);

    let yTime: Float64Array;
    if (channelKind === 'rc') {
      yTime = applyRcLowpassFft(testPulse.samples, fsTimeHz, rcUs * 1e-6);
    } else if (channelKind === 'echo') {
      yTime = applyEchoChannel(testPulse.samples, fsTimeHz, echoA, echoT0Us * 1e-6);
    } else {
      const tdSec = idealDelayUs * 1e-6;
      yTime = applyTransferFunctionFft(testPulse.samples, fsTimeHz, (f) => {
        const ang = -2 * Math.PI * f * tdSec;
        return { re: idealGainK * Math.cos(ang), im: idealGainK * Math.sin(ang) };
      });
    }

    // Crop around pulse (center - 2 us to center + 8 us)
    const tCropUs: number[] = [];
    const xCrop: number[] = [];
    const yCrop: number[] = [];
    for (let i = 0; i < nTime; i++) {
      const tRelUs = (testPulse.tSec[i] - centerSec) * 1e6;
      if (tRelUs >= -1.5 && tRelUs <= 6.5) {
        tCropUs.push(tRelUs);
        xCrop.push(testPulse.samples[i]);
        yCrop.push(yTime[i]);
      }
    }

    return {
      fMhz,
      magPlot: magDbMode ? magDb : mag,
      phaseRad,
      groupDelayUs,
      phaseDelayUs,
      distCheck,
      rcF3dBHz,
      rcBnTheoryHz,
      rcBnNumHz,
      echoMaxMag,
      echoMinMag,
      echoRippleDb,
      echoNotchHz,
      tCropUs: new Float64Array(tCropUs),
      xCrop: new Float64Array(xCrop),
      yCrop: new Float64Array(yCrop),
      bandLimitMhz: bandLimitHz / 1e6,
    };
  }, [channelKind, rcUs, echoA, echoT0Us, idealGainK, idealDelayUs, checkBandMhz, magDbMode]);

  const magMarkers: PlotMarker[] = [
    {
      axis: 'x',
      value: analysis.bandLimitMhz,
      label: `Check band ${analysis.bandLimitMhz.toFixed(2)} MHz`,
      color: '#64748B',
    },
  ];
  if (channelKind === 'rc') {
    magMarkers.push(
      {
        axis: 'x',
        value: analysis.rcF3dBHz / 1e6,
        label: `f3dB = ${(analysis.rcF3dBHz / 1e3).toFixed(1)} kHz`,
        color: '#D97706',
      },
      {
        axis: 'x',
        value: analysis.rcBnTheoryHz / 1e6,
        label: `B_N = ${(analysis.rcBnTheoryHz / 1e3).toFixed(1)} kHz`,
        color: '#0D9488',
      },
    );
  } else if (channelKind === 'echo') {
    magMarkers.push({
      axis: 'x',
      value: 0.5 / echoT0Us,
      label: `1st notch ${(0.5 / echoT0Us).toFixed(2)} MHz`,
      color: '#DC2626',
    });
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Controls */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="border-b border-slate-100 pb-2">
          <h2 className="text-sm font-semibold text-slate-900">
            LTI Channel &amp; Distortionless Verification
          </h2>
          <p className="text-xs text-slate-500">
            Distortionless: abs(H(f)) = K and linear phase (tau_g = tau_p = td)
          </p>
        </div>

        {/* Channel model */}
        <div>
          <label htmlFor="lti-kind-select" className="block text-xs font-medium text-slate-700 mb-1">
            LTI channel model
          </label>
          <select
            id="lti-kind-select"
            value={channelKind}
            onChange={(e) => setChannelKind(e.target.value as ChannelKind)}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
          >
            <option value="rc">RC Low-Pass Filter H(f) = 1/(1 + j 2 pi f RC) [F7]</option>
            <option value="echo">Two-Path Echo h(t) = delta(t) + a delta(t - T0) [F4]</option>
            <option value="ideal">Ideal Distortionless H(f) = K exp(-j 2 pi f td)</option>
          </select>
        </div>

        {channelKind === 'rc' && (
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="lti-rc" className="font-medium text-slate-700">
                Time constant RC
              </label>
              <span className="font-mono tabular-nums text-slate-900">{rcUs.toFixed(2)} us</span>
            </div>
            <input
              id="lti-rc"
              type="range"
              min={0.2}
              max={5.0}
              step={0.1}
              value={rcUs}
              onChange={(e) => setRcUs(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>
        )}

        {channelKind === 'echo' && (
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="lti-echo-a" className="font-medium text-slate-700">
                  Echo amplitude a
                </label>
                <span className="font-mono tabular-nums text-slate-900">{echoA.toFixed(2)}</span>
              </div>
              <input
                id="lti-echo-a"
                type="range"
                min={0.05}
                max={0.9}
                step={0.05}
                value={echoA}
                onChange={(e) => setEchoA(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="lti-echo-t0" className="font-medium text-slate-700">
                  Echo delay T0
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {echoT0Us.toFixed(2)} us
                </span>
              </div>
              <input
                id="lti-echo-t0"
                type="range"
                min={0.25}
                max={3.0}
                step={0.05}
                value={echoT0Us}
                onChange={(e) => setEchoT0Us(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
          </div>
        )}

        {channelKind === 'ideal' && (
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="lti-ideal-k" className="font-medium text-slate-700">
                  Constant gain K
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {idealGainK.toFixed(2)}
                </span>
              </div>
              <input
                id="lti-ideal-k"
                type="range"
                min={0.2}
                max={2.0}
                step={0.1}
                value={idealGainK}
                onChange={(e) => setIdealGainK(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="lti-ideal-td" className="font-medium text-slate-700">
                  Constant delay td
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {idealDelayUs.toFixed(2)} us
                </span>
              </div>
              <input
                id="lti-ideal-td"
                type="range"
                min={0.2}
                max={4.0}
                step={0.1}
                value={idealDelayUs}
                onChange={(e) => setIdealDelayUs(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
          </div>
        )}

        {/* Distortionless check band */}
        <div className="pt-2 border-t border-slate-100 space-y-3">
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="lti-check-band" className="font-medium text-slate-700">
                Distortionless check band [0, f_band]
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {checkBandMhz.toFixed(2)} MHz
              </span>
            </div>
            <input
              id="lti-check-band"
              type="range"
              min={0.05}
              max={2.0}
              step={0.05}
              value={checkBandMhz}
              onChange={(e) => setCheckBandMhz(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Magnitude scale</span>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setMagDbMode(false)}
                className={`px-2 py-0.5 rounded font-medium ${
                  !magDbMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Linear
              </button>
              <button
                type="button"
                onClick={() => setMagDbMode(true)}
                className={`px-2 py-0.5 rounded font-medium ${
                  magDbMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Log (dB)
              </button>
            </div>
          </div>
        </div>

        {/* Distortionless Check Summary */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">Distortionless Check</span>
            <span
              className={`font-mono font-semibold ${
                analysis.distCheck.isDistortionless ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {analysis.distCheck.isDistortionless ? 'DISTORTIONLESS' : 'DISTORTING'}
            </span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Passband mag ripple:</span>
            <span className="text-slate-900">
              {Number.isFinite(analysis.distCheck.magRippleDb)
                ? `${analysis.distCheck.magRippleDb.toFixed(2)} dB`
                : 'Infinite (null)'}
            </span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Group-delay spread:</span>
            <span className="text-slate-900">
              {(analysis.distCheck.groupDelaySpreadSec * 1e6).toFixed(3)} us
            </span>
          </div>
          <div className="flex justify-between font-mono tabular-nums">
            <span className="text-slate-600 font-sans">Mean group delay:</span>
            <span className="text-slate-900">
              {(analysis.distCheck.meanGroupDelaySec * 1e6).toFixed(3)} us
            </span>
          </div>
        </div>

        {/* Channel-specific Theory Readouts */}
        <div className="p-3 bg-white border border-slate-200 rounded-md space-y-1.5 text-xs">
          <div className="font-semibold text-slate-900">Measured vs. Theory Parameters</div>
          {channelKind === 'rc' && (
            <>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">f_3dB = 1/(2 pi RC):</span>
                <span className="text-slate-900">{(analysis.rcF3dBHz / 1e3).toFixed(2)} kHz</span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">B_N (numerical integral):</span>
                <span className="text-slate-900">{(analysis.rcBnNumHz / 1e3).toFixed(2)} kHz</span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">B_N theory = 1/(4 RC):</span>
                <span className="text-slate-700">
                  {(analysis.rcBnTheoryHz / 1e3).toFixed(2)} kHz (err{' '}
                  {relativeErrorPct(analysis.rcBnNumHz, analysis.rcBnTheoryHz).toFixed(2)}%)
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">Ratio B_N / f_3dB:</span>
                <span className="text-slate-900">
                  {(analysis.rcBnNumHz / analysis.rcF3dBHz).toFixed(4)} (pi/2 = 1.5708)
                </span>
              </div>
            </>
          )}
          {channelKind === 'echo' && (
            <>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">max abs(H) / min abs(H):</span>
                <span className="text-slate-900">
                  {analysis.echoMaxMag.toFixed(3)} / {analysis.echoMinMag.toFixed(3)}
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">Peak-to-null ripple:</span>
                <span className="text-slate-900">{analysis.echoRippleDb.toFixed(2)} dB</span>
              </div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-slate-600 font-sans">Notch spacing 1 / T0:</span>
                <span className="text-slate-900">{(analysis.echoNotchHz / 1e6).toFixed(3)} MHz</span>
              </div>
            </>
          )}
          {channelKind === 'ideal' && (
            <div className="text-slate-600">
              Constant gain K = {idealGainK.toFixed(2)} and constant delay tau_g = tau_p ={' '}
              {idealDelayUs.toFixed(2)} us across all frequencies. Output pulse is an exact delayed,
              scaled replica of input.
            </div>
          )}
        </div>
      </aside>

      {/* Four Frequency-Response Plots + Pulse Response */}
      <div className="lg:col-span-8 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <PlotCanvas
            testId="plot-lti-mag"
            title="Magnitude Response abs(H(f))"
            subtitle={magDbMode ? '20 log10 abs(H(f)) (dB)' : 'Linear voltage gain abs(H(f))'}
            xLabel="Frequency (MHz)"
            yLabel={magDbMode ? 'abs(H(f)) (dB)' : 'abs(H(f))'}
            series={[
              {
                label: 'abs(H(f))',
                x: analysis.fMhz,
                y: analysis.magPlot,
                color: '#1D4ED8',
                lineWidth: 1.8,
              },
            ]}
            markers={magMarkers}
            yRange={magDbMode ? [-40, 10] : undefined}
            heightPx={205}
          />

          <PlotCanvas
            testId="plot-lti-phase"
            title="Phase Response angle(H(f))"
            subtitle="Unwrapped phase theta(f) in radians"
            xLabel="Frequency (MHz)"
            yLabel="Phase (rad)"
            series={[
              {
                label: 'theta(f)',
                x: analysis.fMhz,
                y: analysis.phaseRad,
                color: '#0D9488',
                lineWidth: 1.8,
              },
            ]}
            heightPx={205}
          />

          <PlotCanvas
            testId="plot-lti-group-delay"
            title="Group Delay tau_g(f)"
            subtitle="tau_g(f) = -(1 / (2 pi)) * d(theta)/df"
            xLabel="Frequency (MHz)"
            yLabel="Group delay (us)"
            series={[
              {
                label: 'tau_g(f)',
                x: analysis.fMhz,
                y: analysis.groupDelayUs,
                color: '#D97706',
                lineWidth: 1.8,
              },
            ]}
            heightPx={205}
          />

          <PlotCanvas
            testId="plot-lti-phase-delay"
            title="Phase Delay tau_p(f)"
            subtitle="tau_p(f) = -theta(f) / (2 pi f)"
            xLabel="Frequency (MHz)"
            yLabel="Phase delay (us)"
            series={[
              {
                label: 'tau_p(f)',
                x: analysis.fMhz,
                y: analysis.phaseDelayUs,
                color: '#7C3AED',
                lineWidth: 1.8,
              },
            ]}
            heightPx={205}
          />
        </div>

        <PlotCanvas
          testId="plot-lti-time"
          title="Time-Domain Pulse Response: Input x(t) vs. Channel Output y(t)"
          subtitle="Gaussian test pulse (width 0.35 us) passed through H(f) to visualize delay, dispersion, or echo"
          xLabel="Time relative to pulse center (us)"
          yLabel="Amplitude (V)"
          series={[
            {
              label: 'Input pulse x(t)',
              x: analysis.tCropUs,
              y: analysis.xCrop,
              color: '#94A3B8',
              dashed: true,
              lineWidth: 1.5,
            },
            {
              label: 'Channel output y(t)',
              x: analysis.tCropUs,
              y: analysis.yCrop,
              color: '#1D4ED8',
              lineWidth: 1.8,
            },
          ]}
          heightPx={200}
        />
      </div>
    </div>
  );
}
