/**
 * Step 2 Chunk 5 (S2-08): Superheterodyne & Zero-IF / SDR Tuner Lab (4th Top-Bar Tab)
 *
 * Implements three interactive receiver laboratories:
 *  1. AM Superheterodyne (455 kHz IF, scaled 1/20x in passband simulation):
 *     - 3-station FDM band (700, 1000, 1400 kHz), RF preselector, tunable high-side LO,
 *       fixed IF filter, envelope detector
 *     - Exact A15 table (700/1000/1400 kHz -> LO 1155/1455/1855 -> Image 1610/1910/2310 kHz)
 *     - Image-rejection slider & A15 -10 dB audible-image preset (+30 dB antenna - 40 dB RF rej)
 *  2. FM Superheterodyne (10.7 MHz IF, scaled 1/1000x in passband simulation):
 *     - 3 FM broadcast stations (90.1, 96.0, 102.5 MHz), image separation 2*fIF = 21.4 MHz,
 *       fixed 10.7 MHz IF BPF + limiter + FM discriminator
 *  3. Zero-IF / Direct-Conversion I-Q SDR Receiver:
 *     - Eliminates external superhet image frequency via complex quadrature downconversion
 *     - Interactive sliders + educational breakdown of DC offset, 1/f flicker noise, and I/Q imbalance (IRR)
 */

import { useMemo, useState } from 'react';
import {
  AM_FDM_STATIONS,
  FM_FDM_STATIONS,
  simulateAmSuperhet,
  simulateFmSuperhet,
  simulateZeroIfIqReceiver,
} from '../dsp/superheterodyne';
import { PlotCanvas } from './PlotCanvas';

type TunerSubMode = 'am_superhet' | 'fm_superhet' | 'zero_if_iq';

export function TunerLabTab() {
  const [subMode, setSubMode] = useState<TunerSubMode>('am_superhet');

  // --- AM Superheterodyne State (defaults directly to A15 1400 kHz -10 dB image case) ---
  const [amTunedFcKhz, setAmTunedFcKhz] = useState<number>(1400);
  const [amIfKhz, setAmIfKhz] = useState<number>(455);
  const [amImageEnabled, setAmImageEnabled] = useState<boolean>(true);
  const [amImageAntennaDb, setAmImageAntennaDb] = useState<number>(30);
  const [amRfRejDb, setAmRfRejDb] = useState<number>(40);

  // --- FM Superheterodyne State (IF = 10.7 MHz real / 10.7 kHz sim) ---
  const [fmTunedFcMhz, setFmTunedFcMhz] = useState<number>(96.0);
  const [fmImageEnabled, setFmImageEnabled] = useState<boolean>(true);
  const [fmImageAntennaDb, setFmImageAntennaDb] = useState<number>(30);
  const [fmRfRejDb, setFmRfRejDb] = useState<number>(50);

  // --- Zero-IF / I-Q SDR State ---
  const [zeroDcOffsetV, setZeroDcOffsetV] = useState<number>(0.18);
  const [zeroFlickerV, setZeroFlickerV] = useState<number>(0.04);
  const [zeroGainImbDb, setZeroGainImbDb] = useState<number>(1.2);
  const [zeroPhaseImbDeg, setZeroPhaseImbDeg] = useState<number>(6.0);

  const amRes = useMemo(
    () =>
      subMode === 'am_superhet'
        ? simulateAmSuperhet({
            tunedFcRealKhz: amTunedFcKhz,
            fIfRealKhz: amIfKhz,
            imageEnabled: amImageEnabled,
            imageAntennaRelDb: amImageAntennaDb,
            rfImageRejectionDb: amRfRejDb,
          })
        : null,
    [subMode, amTunedFcKhz, amIfKhz, amImageEnabled, amImageAntennaDb, amRfRejDb],
  );

  const fmRes = useMemo(
    () =>
      subMode === 'fm_superhet'
        ? simulateFmSuperhet({
            tunedFcRealMhz: fmTunedFcMhz,
            imageEnabled: fmImageEnabled,
            imageAntennaRelDb: fmImageAntennaDb,
            rfImageRejectionDb: fmRfRejDb,
          })
        : null,
    [subMode, fmTunedFcMhz, fmImageEnabled, fmImageAntennaDb, fmRfRejDb],
  );

  const zeroRes = useMemo(
    () =>
      subMode === 'zero_if_iq'
        ? simulateZeroIfIqReceiver({
            dcOffsetV: zeroDcOffsetV,
            flickerNoiseRmsV: zeroFlickerV,
            iqGainImbalanceDb: zeroGainImbDb,
            iqPhaseImbalanceDeg: zeroPhaseImbDeg,
          })
        : null,
    [subMode, zeroDcOffsetV, zeroFlickerV, zeroGainImbDb, zeroPhaseImbDeg],
  );

  return (
    <div data-testid="tuner-lab-tab" className="space-y-4">
      {/* Header & Sub-mode Selector */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900">
            Superheterodyne &amp; Zero-IF Receiver Tuner Lab (S2-08)
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Antenna {'->'} RF Preselector {'->'} Mixer (Tunable LO) {'->'} Fixed IF Filter {'->'}{' '}
            Detector · Multi-station FDM tuning, image frequency (A15), 10.7 MHz FM IF, and Zero-IF
            I/Q SDR
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-lg border border-slate-200">
          <button
            type="button"
            data-testid="tuner-mode-am"
            onClick={() => setSubMode('am_superhet')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              subMode === 'am_superhet'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            AM Superhet (455 kHz IF, A15)
          </button>
          <button
            type="button"
            data-testid="tuner-mode-fm"
            onClick={() => setSubMode('fm_superhet')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              subMode === 'fm_superhet'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            FM Superhet (10.7 MHz IF)
          </button>
          <button
            type="button"
            data-testid="tuner-mode-zeroif"
            onClick={() => setSubMode('zero_if_iq')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              subMode === 'zero_if_iq'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            Zero-IF / I-Q (SDR)
          </button>
        </div>
      </div>

      {/* ================================================================== */}
      {/* MODE 1: AM SUPERHETERODYNE (455 kHz IF, A15 TABLE, -10 dB CASE)    */}
      {/* ================================================================== */}
      {subMode === 'am_superhet' && amRes && (
        <div className="space-y-4">
          {/* Architecture Strip & Stated Frequency Scaling Notice */}
          <div className="bg-slate-900 text-slate-100 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-mono">
              Antenna (FDM: 700, 1000, 1400 kHz) {'->'} RF Preselector ({amRes.tunedFcRealKhz.toFixed(0)} kHz) {'->'}{' '}
              Mixer (f_LO = {amRes.fLoRealKhz.toFixed(0)} kHz) {'->'} Fixed IF BPF (
              {amRes.fIfRealKhz.toFixed(0)} kHz) {'->'} Envelope Detector
            </div>
            <div className="font-mono text-amber-300">
              Passband Scale = 1/{amRes.scaleFactor}x (1 kHz sim = {amRes.scaleFactor} kHz real ·
              IF {amRes.fIfRealKhz.toFixed(0)} kHz real = {(amRes.fIfSimHz / 1000).toFixed(2)} kHz
              sim)
            </div>
          </div>

          {amRes.warningText && (
            <div
              data-testid="warn-image-audible"
              className="bg-amber-50 border border-amber-300 text-amber-950 rounded-lg px-4 py-2.5 text-xs leading-relaxed"
            >
              <span className="font-bold">Warning: </span>
              {amRes.warningText}
            </div>
          )}

          {/* KPI Readouts: Both Real-World & Scaled Simulated Values */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] font-medium text-slate-500">Tuned Carrier fc</div>
              <div className="text-base font-bold font-mono text-slate-900 mt-0.5">
                {amRes.tunedFcRealKhz.toFixed(0)} kHz
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                sim: {(amRes.tunedFcSimHz / 1000).toFixed(2)} kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] font-medium text-slate-500">LO (f_LO = fc + f_IF)</div>
              <div className="text-base font-bold font-mono text-blue-700 mt-0.5">
                {amRes.fLoRealKhz.toFixed(0)} kHz
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                sim: {(amRes.fLoSimHz / 1000).toFixed(2)} kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] font-medium text-slate-500">Fixed IF (f_IF)</div>
              <div className="text-base font-bold font-mono text-teal-700 mt-0.5">
                {amRes.fIfRealKhz.toFixed(0)} kHz
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                sim: {(amRes.fIfSimHz / 1000).toFixed(2)} kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] font-medium text-slate-500">Image (f_im = fc + 2 f_IF)</div>
              <div className="text-base font-bold font-mono text-red-700 mt-0.5">
                {amRes.fImageRealKhz.toFixed(0)} kHz
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                sim: {(amRes.fImageSimHz / 1000).toFixed(2)} kHz · f_im - f_LO = f_IF
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] font-medium text-slate-500">Net Image in IF</div>
              <div
                data-testid="am-net-image-db"
                className={`text-base font-bold font-mono mt-0.5 ${
                  amRes.isImageAudible ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {amImageEnabled ? `${amRes.netImageRelMeasuredDb.toFixed(1)} dB` : 'OFF'}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                {amImageEnabled
                  ? `theory: ${amRes.netImageRelTheoryDb.toFixed(1)} dB (${amRes.isImageAudible ? 'audible' : 'rejected'})`
                  : 'Image interferer disabled'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left Controls + A15 Table */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    Tuner &amp; Image Rejection Controls
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setAmTunedFcKhz(1400);
                      setAmIfKhz(455);
                      setAmImageEnabled(true);
                      setAmImageAntennaDb(30);
                      setAmRfRejDb(40);
                    }}
                    className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 underline underline-offset-2"
                  >
                    Load A15 (-10 dB) Case
                  </button>
                </div>

                {/* Quick FDM Station Selector */}
                <div className="space-y-1">
                  <div className="text-xs font-medium text-slate-700">FDM Stations (AM Band)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {AM_FDM_STATIONS.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setAmTunedFcKhz(st.fcRealKhz)}
                        className={`px-2 py-1.5 rounded text-xs font-mono font-semibold border transition-colors ${
                          Math.abs(amTunedFcKhz - st.fcRealKhz) < 5
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {st.fcRealKhz} kHz
                      </button>
                    ))}
                  </div>
                </div>

                {/* Continuous RF Tuning Slider */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-700 font-medium">Tune Carrier fc (moves LO)</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {amTunedFcKhz.toFixed(0)} kHz
                    </span>
                  </div>
                  <input
                    type="range"
                    min={550}
                    max={1600}
                    step={10}
                    value={amTunedFcKhz}
                    onChange={(e) => setAmTunedFcKhz(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>

                {/* Fixed IF Slider (demonstrates selectivity vs image separation tradeoff) */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-700 font-medium">Fixed IF (f_IF)</span>
                    <span className="font-mono font-semibold text-teal-700">
                      {amIfKhz.toFixed(0)} kHz (2 f_IF = {(2 * amIfKhz).toFixed(0)} kHz)
                    </span>
                  </div>
                  <input
                    type="range"
                    min={250}
                    max={700}
                    step={5}
                    value={amIfKhz}
                    onChange={(e) => setAmIfKhz(Number(e.target.value))}
                    className="w-full accent-teal-600"
                  />
                  <p className="text-[11px] text-slate-500">
                    Higher IF pushes f_im farther away (easier RF rejection) at the cost of harder
                    IF adjacent-channel selectivity. 455 kHz is the classic AM broadcast compromise.
                  </p>
                </div>

                <hr className="border-slate-200" />

                {/* Image Interferer & RF Preselector Rejection */}
                <label className="flex items-center justify-between text-xs font-medium text-slate-800 cursor-pointer">
                  <span>Inject Image Interferer at f_im ({amRes.fImageRealKhz.toFixed(0)} kHz)</span>
                  <input
                    type="checkbox"
                    checked={amImageEnabled}
                    onChange={(e) => setAmImageEnabled(e.target.checked)}
                    className="accent-red-600"
                  />
                </label>

                {amImageEnabled && (
                  <>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-700">Image Strength at Antenna (rel. desired)</span>
                        <span className="font-mono font-semibold text-red-700">
                          +{amImageAntennaDb.toFixed(0)} dB
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={50}
                        step={1}
                        value={amImageAntennaDb}
                        onChange={(e) => setAmImageAntennaDb(Number(e.target.value))}
                        className="w-full accent-red-600"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-700 font-medium">
                          RF Preselector Image Rejection
                        </span>
                        <span className="font-mono font-semibold text-blue-700">
                          {amRfRejDb.toFixed(0)} dB
                        </span>
                      </div>
                      <input
                        type="range"
                        data-testid="am-rf-rejection-slider"
                        min={0}
                        max={75}
                        step={1}
                        value={amRfRejDb}
                        onChange={(e) => setAmRfRejDb(Number(e.target.value))}
                        className="w-full accent-blue-600"
                      />
                      <div className="text-[11px] font-mono text-slate-600">
                        Net at Mixer/IF = +{amImageAntennaDb} dB - {amRfRejDb} dB ={' '}
                        <span className="font-bold">
                          {(amImageAntennaDb - amRfRejDb).toFixed(1)} dB
                        </span>{' '}
                        (measured: {amRes.netImageRelMeasuredDb.toFixed(1)} dB)
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Exact A15 Table */}
              <div
                data-testid="a15-table"
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-900">
                    Test A15 Superheterodyne Table (IF = {amIfKhz} kHz)
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500">Real (Sim 1/20x)</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-sans">
                      <tr>
                        <th className="py-1.5 px-2.5">Station fc</th>
                        <th className="py-1.5 px-2.5">LO (fc+IF)</th>
                        <th className="py-1.5 px-2.5">Image (fc+2IF)</th>
                        <th className="py-1.5 px-2">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {amRes.a15Rows.map((row) => (
                        <tr
                          key={row.fcRealKhz}
                          className={
                            Math.abs(amTunedFcKhz - row.fcRealKhz) < 5 ? 'bg-blue-50/70' : ''
                          }
                        >
                          <td className="py-1.5 px-2.5">
                            <div className="font-semibold text-slate-900">{row.fcRealKhz} kHz</div>
                            <div className="text-[10px] text-slate-500">
                              ({row.fcSimKhz.toFixed(1)} sim)
                            </div>
                          </td>
                          <td className="py-1.5 px-2.5">
                            <div className="text-blue-700">{row.fLoRealKhz} kHz</div>
                            <div className="text-[10px] text-slate-500">
                              ({row.fLoSimKhz.toFixed(2)} sim)
                            </div>
                          </td>
                          <td className="py-1.5 px-2.5">
                            <div className="text-red-700">{row.fImageRealKhz} kHz</div>
                            <div className="text-[10px] text-slate-500">
                              ({row.fImageSimKhz.toFixed(1)} sim)
                            </div>
                          </td>
                          <td className="py-1.5 px-2">
                            <button
                              type="button"
                              onClick={() => setAmTunedFcKhz(row.fcRealKhz)}
                              className="px-2 py-0.5 text-[11px] font-sans font-medium rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-800"
                            >
                              Tune
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-100 text-[11px] text-slate-600 leading-snug">
                  Why the IF filter fails on images: both |fc - f_LO| = {amIfKhz} kHz and |f_im -
                  f_LO| = {amIfKhz} kHz translate directly onto the fixed IF passband. Only the RF
                  preselector BEFORE the mixer can attenuate f_im.
                </div>
              </div>
            </div>

            {/* Right Plots */}
            <div className="lg:col-span-8 space-y-4">
              <PlotCanvas
                testId="plot-am-rf-spectrum"
                title="1. RF Stage: Multi-Station FDM Antenna vs. Post-RF Preselector Spectrum"
                subtitle={`Real-world kHz shown (sim = real / ${amRes.scaleFactor}) · Desired fc = ${amRes.tunedFcRealKhz} kHz · Image f_im = ${amRes.fImageRealKhz} kHz`}
                xLabel="RF Frequency — Real World (kHz) [Sim = Real / 20]"
                yLabel="Magnitude (dBV)"
                yRange={[-95, 35]}
                series={[
                  {
                    label: 'Antenna FDM + Image',
                    x: amRes.rfFreqRealKhz,
                    y: amRes.specAntennaDbv,
                    color: '#94A3B8',
                    lineWidth: 1.2,
                  },
                  {
                    label: 'After RF Preselector',
                    x: amRes.rfFreqRealKhz,
                    y: amRes.specAfterRfFilterDbv,
                    color: '#1D4ED8',
                    lineWidth: 1.7,
                  },
                ]}
                markers={[
                  { axis: 'x', value: amRes.tunedFcRealKhz, label: `fc ${amRes.tunedFcRealKhz}`, color: '#0D9488' },
                  { axis: 'x', value: amRes.fLoRealKhz, label: `LO ${amRes.fLoRealKhz}`, color: '#7C3AED' },
                  { axis: 'x', value: amRes.fImageRealKhz, label: `img ${amRes.fImageRealKhz}`, color: '#DC2626' },
                ]}
                heightPx={225}
              />

              <PlotCanvas
                testId="plot-am-if-spectrum"
                title="2. Mixer Output vs. Fixed IF Filter Output (Image Lands Directly on f_IF)"
                subtitle={`IF = ${amRes.fIfRealKhz} kHz real (${(amRes.fIfSimHz / 1000).toFixed(2)} kHz sim) · Adjacent FDM stations rejected; residual image sits right inside IF passband`}
                xLabel="IF Frequency — Real World Equivalent (kHz) [Sim = Real / 20]"
                yLabel="Magnitude (dBV)"
                yRange={[-95, 25]}
                series={[
                  {
                    label: 'Post-Mixer (all products)',
                    x: amRes.ifFreqRealKhz,
                    y: amRes.specPostMixerDbv,
                    color: '#94A3B8',
                    lineWidth: 1.2,
                  },
                  {
                    label: 'After Fixed IF BPF',
                    x: amRes.ifFreqRealKhz,
                    y: amRes.specAfterIfBpfDbv,
                    color: '#0D9488',
                    lineWidth: 1.8,
                  },
                ]}
                markers={[
                  {
                    axis: 'x',
                    value: amRes.fIfRealKhz,
                    label: `f_IF ${amRes.fIfRealKhz} kHz`,
                    color: '#D97706',
                  },
                ]}
                heightPx={215}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <PlotCanvas
                  testId="plot-am-audio-spectrum"
                  title="3. Detector Audio Spectrum (Desired vs. Image Tone)"
                  subtitle={`Desired tone = ${amRes.matchedStation ? `${amRes.matchedStation.toneHz} Hz` : 'off-station'} (${amRes.desiredAudioToneDbv.toFixed(1)} dBV) · Image tone = ${amRes.imageToneHz} Hz (${amRes.imageAudioToneDbv.toFixed(1)} dBV)`}
                  xLabel="Audio Frequency (Hz)"
                  yLabel="Magnitude (dBV)"
                  yRange={[-95, 10]}
                  series={[
                    {
                      label: 'Envelope Detector Output',
                      x: amRes.audioFreqHz,
                      y: amRes.audioSpecDbv,
                      color: '#1D4ED8',
                      lineWidth: 1.7,
                    },
                  ]}
                  markers={[
                    ...(amRes.matchedStation
                      ? [
                          {
                            axis: 'x' as const,
                            value: amRes.matchedStation.toneHz,
                            label: `Desired ${amRes.matchedStation.toneHz} Hz`,
                            color: '#0D9488',
                          },
                        ]
                      : []),
                    {
                      axis: 'x',
                      value: amRes.imageToneHz,
                      label: `Image ${amRes.imageToneHz} Hz`,
                      color: '#DC2626',
                    },
                  ]}
                  heightPx={205}
                />

                <PlotCanvas
                  testId="plot-am-recovered-wave"
                  title="4. Recovered Baseband Audio Waveform"
                  subtitle={
                    amRes.isImageAudible
                      ? 'Distorted by audible image interference (raise RF rejection to clean up)'
                      : 'Clean recovered station tone'
                  }
                  xLabel="Time (ms)"
                  yLabel="Amplitude (V)"
                  series={[
                    {
                      label: 'Recovered Audio',
                      x: amRes.tDispMs,
                      y: amRes.recoveredAudio,
                      color: '#1D4ED8',
                      lineWidth: 1.6,
                    },
                  ]}
                  heightPx={205}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* MODE 2: FM SUPERHETERODYNE (10.7 MHz IF, SCALED 1/1000x IN SIM)    */}
      {/* ================================================================== */}
      {subMode === 'fm_superhet' && fmRes && (
        <div className="space-y-4">
          <div className="bg-slate-900 text-slate-100 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-mono">
              FM Broadcast Band (88-108 MHz) {'->'} RF Preselector ({fmRes.tunedFcRealMhz.toFixed(1)}{' '}
              MHz) {'->'} Mixer (f_LO = {fmRes.fLoRealMhz.toFixed(1)} MHz) {'->'} Fixed IF = 10.7
              MHz {'->'} Limiter + FM Discriminator
            </div>
            <div className="font-mono text-amber-300">
              Passband Scale = 1/{fmRes.scaleFactor}x (1 kHz sim = 1 MHz real · IF 10.7 MHz real ={' '}
              {fmRes.fIfSimKhz.toFixed(1)} kHz sim)
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">Tuned FM Station</div>
              <div className="text-base font-bold font-mono text-slate-900 mt-0.5">
                {fmRes.tunedFcRealMhz.toFixed(1)} MHz
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                sim: {fmRes.tunedFcRealMhz.toFixed(1)} kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">LO (fc + 10.7 MHz)</div>
              <div className="text-base font-bold font-mono text-blue-700 mt-0.5">
                {fmRes.fLoRealMhz.toFixed(1)} MHz
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                sim: {fmRes.fLoRealMhz.toFixed(1)} kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">Fixed FM IF</div>
              <div className="text-base font-bold font-mono text-teal-700 mt-0.5">
                {fmRes.fIfRealMhz.toFixed(1)} MHz
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                sim: {fmRes.fIfSimKhz.toFixed(1)} kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">Image (fc + 21.4 MHz)</div>
              <div className="text-base font-bold font-mono text-red-700 mt-0.5">
                {fmRes.fImageRealMhz.toFixed(1)} MHz
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                2 f_IF = {fmRes.imageSeparationMhz.toFixed(1)} MHz away!
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">Recovered Audio Corr r</div>
              <div className="text-base font-bold font-mono text-emerald-700 mt-0.5">
                {fmRes.correlation.toFixed(4)}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                Net img: {fmImageEnabled ? `${fmRes.netImageRelDb.toFixed(0)} dB` : 'OFF'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                FM Broadcast Tuner Controls
              </h2>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-700">Select FM Station</div>
                <div className="flex flex-col gap-1.5">
                  {FM_FDM_STATIONS.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setFmTunedFcMhz(st.fcRealMhz)}
                      className={`px-3 py-1.5 rounded text-left text-xs font-mono border transition-colors ${
                        Math.abs(fmTunedFcMhz - st.fcRealMhz) < 0.05
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <hr className="border-slate-200" />

              <label className="flex items-center justify-between text-xs font-medium text-slate-800 cursor-pointer">
                <span>Image Interferer at {fmRes.fImageRealMhz.toFixed(1)} MHz</span>
                <input
                  type="checkbox"
                  checked={fmImageEnabled}
                  onChange={(e) => setFmImageEnabled(e.target.checked)}
                  className="accent-red-600"
                />
              </label>

              {fmImageEnabled && (
                <>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-700">Image Antenna Level</span>
                      <span className="font-mono text-red-700">+{fmImageAntennaDb} dB</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      step={1}
                      value={fmImageAntennaDb}
                      onChange={(e) => setFmImageAntennaDb(Number(e.target.value))}
                      className="w-full accent-red-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-700">RF Preselector Rejection</span>
                      <span className="font-mono text-blue-700">{fmRfRejDb} dB</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={75}
                      step={1}
                      value={fmRfRejDb}
                      onChange={(e) => setFmRfRejDb(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </div>
                </>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-[11px] text-slate-600 leading-relaxed">
                <strong className="text-slate-800">Why 10.7 MHz for FM?</strong> Because the entire
                FM broadcast band is 20 MHz wide (88-108 MHz), choosing f_IF = 10.7 MHz pushes every
                image frequency 2 f_IF = 21.4 MHz away — completely outside the FM broadcast band
                (into aircraft VHF navigation 109.4-129.4 MHz), making RF image rejection much easier
                than AM at 455 kHz.
              </div>
            </div>

            <div className="lg:col-span-8 space-y-4">
              <PlotCanvas
                testId="plot-fm-rf-spectrum"
                title="1. FM Band RF Spectrum (80-135 MHz Real / 80-135 kHz Sim)"
                subtitle={`Tuned fc = ${fmRes.tunedFcRealMhz.toFixed(1)} MHz · Image at ${fmRes.fImageRealMhz.toFixed(1)} MHz (21.4 MHz above fc)`}
                xLabel="RF Frequency — Real World (MHz) [Sim = Real / 1000]"
                yLabel="Magnitude (dBV)"
                yRange={[-95, 30]}
                series={[
                  {
                    label: 'Antenna FM FDM + Image',
                    x: fmRes.rfFreqRealMhz,
                    y: fmRes.specAntennaDbv,
                    color: '#94A3B8',
                    lineWidth: 1.2,
                  },
                  {
                    label: 'After RF Preselector',
                    x: fmRes.rfFreqRealMhz,
                    y: fmRes.specAfterRfDbv,
                    color: '#1D4ED8',
                    lineWidth: 1.7,
                  },
                ]}
                markers={[
                  { axis: 'x', value: fmRes.tunedFcRealMhz, label: `fc ${fmRes.tunedFcRealMhz.toFixed(1)}`, color: '#0D9488' },
                  { axis: 'x', value: fmRes.fLoRealMhz, label: `LO ${fmRes.fLoRealMhz.toFixed(1)}`, color: '#7C3AED' },
                  { axis: 'x', value: fmRes.fImageRealMhz, label: `img ${fmRes.fImageRealMhz.toFixed(1)}`, color: '#DC2626' },
                ]}
                heightPx={215}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <PlotCanvas
                  testId="plot-fm-if-spectrum"
                  title="2. Fixed FM IF Stage (10.7 MHz Real / 10.7 kHz Sim)"
                  subtitle="Mixer output vs. fixed 10.7 MHz IF bandpass filter"
                  xLabel="IF Frequency — Real World (MHz) [Sim kHz]"
                  yLabel="Magnitude (dBV)"
                  yRange={[-95, 25]}
                  series={[
                    {
                      label: 'Post-Mixer',
                      x: fmRes.ifFreqSimKhz,
                      y: fmRes.specPostMixerDbv,
                      color: '#94A3B8',
                      lineWidth: 1.2,
                    },
                    {
                      label: 'After 10.7 MHz IF BPF',
                      x: fmRes.ifFreqSimKhz,
                      y: fmRes.specAfterIfBpfDbv,
                      color: '#0D9488',
                      lineWidth: 1.8,
                    },
                  ]}
                  markers={[{ axis: 'x', value: 10.7, label: 'IF 10.7 MHz', color: '#D97706' }]}
                  heightPx={205}
                />

                <PlotCanvas
                  testId="plot-fm-recovered"
                  title="3. Limiter + FM Discriminator Output"
                  subtitle={`Station ${fmRes.matchedStation?.label ?? ''} · corr r = ${fmRes.correlation.toFixed(4)}`}
                  xLabel="Time (ms)"
                  yLabel="Normalized Audio (V)"
                  series={[
                    {
                      label: 'Expected Tone',
                      x: fmRes.tDispMs,
                      y: fmRes.expectedMessage,
                      color: '#0D9488',
                      lineWidth: 1.5,
                      dashed: true,
                    },
                    {
                      label: 'Recovered FM Audio',
                      x: fmRes.tDispMs,
                      y: fmRes.recoveredAudio,
                      color: '#1D4ED8',
                      lineWidth: 1.75,
                    },
                  ]}
                  heightPx={205}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* MODE 3: ZERO-IF / DIRECT-CONVERSION I-Q SDR RECEIVER               */}
      {/* ================================================================== */}
      {subMode === 'zero_if_iq' && zeroRes && (
        <div className="space-y-4">
          <div className="bg-slate-900 text-slate-100 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-mono">
              RF Input (fc + 1.54 kHz desired + +30 dB interferer at fc + 18 kHz) {'->'} Quadrature
              I/Q Mixers (f_LO = fc, 0 Hz IF) {'->'} Baseband LPFs (7.5 kHz) {'->'} Complex Z(t) =
              I(t) + j Q(t)
            </div>
            <div className="font-mono text-emerald-300">
              External Image Frequency = ELIMINATED (f_IF = 0 Hz)
            </div>
          </div>

          {zeroRes.warningText && (
            <div
              data-testid="warn-zero-if"
              className="bg-amber-50 border border-amber-300 text-amber-950 rounded-lg px-4 py-2.5 text-xs leading-relaxed"
            >
              <span className="font-bold">Warning: </span>
              {zeroRes.warningText}
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">I/Q Image Rejection (IRR)</div>
              <div className="text-base font-bold font-mono text-blue-700 mt-0.5">
                {zeroRes.irrMeasuredDb.toFixed(1)} dB
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                theory: {zeroRes.irrTheoryDb > 100 ? '> 100 dB' : `${zeroRes.irrTheoryDb.toFixed(1)} dB`}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">DC Offset Spike (0 Hz)</div>
              <div className="text-base font-bold font-mono text-red-700 mt-0.5">
                {zeroRes.dcSpikeDbv.toFixed(1)} dBV
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                LO self-mixing leakage
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">1/f Flicker Rise Near DC</div>
              <div className="text-base font-bold font-mono text-amber-700 mt-0.5">
                +{Math.max(0, zeroRes.lowFreqNoiseDbv - zeroRes.highFreqNoiseDbv).toFixed(1)} dB
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                150-500 Hz vs 4-5.5 kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">Far +30 dB Interferer</div>
              <div className="text-base font-bold font-mono text-emerald-700 mt-0.5">
                Eliminated
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                Rejected by baseband LPF
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    Zero-IF / SDR Impairments
                  </h2>
                  <div className="flex gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setZeroDcOffsetV(0);
                        setZeroFlickerV(0);
                        setZeroGainImbDb(0);
                        setZeroPhaseImbDeg(0);
                      }}
                      className="text-emerald-700 font-semibold underline underline-offset-2"
                    >
                      Ideal I/Q
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setZeroDcOffsetV(0.18);
                        setZeroFlickerV(0.04);
                        setZeroGainImbDb(1.2);
                        setZeroPhaseImbDeg(6.0);
                      }}
                      className="text-blue-700 font-semibold underline underline-offset-2"
                    >
                      Typical
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-700">DC Offset (LO self-mixing)</span>
                    <span className="font-mono font-semibold">{zeroDcOffsetV.toFixed(2)} V</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={zeroDcOffsetV}
                    onChange={(e) => setZeroDcOffsetV(Number(e.target.value))}
                    className="w-full accent-red-600"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-700">1/f Flicker Noise (RMS)</span>
                    <span className="font-mono font-semibold">{zeroFlickerV.toFixed(3)} V</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.12}
                    step={0.005}
                    value={zeroFlickerV}
                    onChange={(e) => setZeroFlickerV(Number(e.target.value))}
                    className="w-full accent-amber-600"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-700">I/Q Gain Imbalance</span>
                    <span className="font-mono font-semibold">{zeroGainImbDb.toFixed(2)} dB</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={3.0}
                    step={0.05}
                    value={zeroGainImbDb}
                    onChange={(e) => setZeroGainImbDb(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-700">I/Q Phase Imbalance</span>
                    <span className="font-mono font-semibold">{zeroPhaseImbDeg.toFixed(1)} deg</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={15}
                    step={0.5}
                    value={zeroPhaseImbDeg}
                    onChange={(e) => setZeroPhaseImbDeg(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>

              {/* Required Zero-IF Trade-offs Note */}
              <div
                data-testid="zero-if-tradeoffs-note"
                className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2 text-xs text-slate-700 leading-relaxed"
              >
                <div className="font-bold text-slate-900">
                  Zero-IF / Direct-Conversion I-Q Trade-offs
                </div>
                <p>
                  <strong className="text-slate-900">Advantage:</strong> Setting f_LO = fc with
                  quadrature I/Q mixing eliminates the external superheterodyne image frequency
                  (no bulky RF image-reject filter or SAW IF filter needed).
                </p>
                <p>
                  <strong className="text-red-700">1. DC Offset:</strong> LO leakage into the RF
                  port self-mixes down to 0 Hz, creating a large spike right in the center of the
                  desired baseband channel.
                </p>
                <p>
                  <strong className="text-amber-700">2. 1/f (Flicker) Noise:</strong> Active
                  baseband amplifiers have noise power proportional to 1/f, elevating the noise
                  floor near 0 Hz where the downconverted signal now sits.
                </p>
                <p>
                  <strong className="text-blue-700">3. I/Q Imbalance:</strong> Any gain mismatch or
                  departure from exact 90 deg quadrature causes positive frequencies (+f) to fold
                  onto negative frequencies (-f) as an internal self-image spur limited by IRR.
                </p>
              </div>
            </div>

            <div className="lg:col-span-8">
              <PlotCanvas
                testId="plot-zeroif-spectrum"
                title="Complex Two-Sided Baseband Spectrum Z(f) = FT{ I(t) + j Q(t) }"
                subtitle="Desired tone at +1.54 kHz · Ideal I/Q has ZERO image at -1.54 kHz · Impairments create DC spike (0 Hz), 1/f noise skirt, and mirror spur (-1.54 kHz)"
                xLabel="Complex Baseband Frequency (kHz)"
                yLabel="Magnitude (dBV)"
                yRange={[-105, 10]}
                series={[
                  {
                    label: 'Ideal Clean I/Q',
                    x: zeroRes.bbFreqKhz,
                    y: zeroRes.cleanSpecDbv,
                    color: '#0D9488',
                    lineWidth: 1.5,
                    dashed: true,
                  },
                  {
                    label: 'Impaired Zero-IF I/Q',
                    x: zeroRes.bbFreqKhz,
                    y: zeroRes.impairedSpecDbv,
                    color: '#1D4ED8',
                    lineWidth: 1.8,
                  },
                ]}
                markers={[
                  { axis: 'x', value: 0, label: 'DC 0 Hz', color: '#DC2626' },
                  { axis: 'x', value: 1.536, label: 'Desired +1.54 kHz', color: '#0D9488' },
                  { axis: 'x', value: -1.536, label: 'I/Q Mirror -1.54 kHz', color: '#D97706' },
                ]}
                heightPx={340}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
