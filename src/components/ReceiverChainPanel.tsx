/**
 * Step 3 Chunk 4 (S3-05): Complete AM & FM Superheterodyne Receiver Chain Panel.
 *
 * Traces signal level (dBm/dBW), noise level (dBm/dBW), cumulative NF (dB), and
 * measured-vs-theory SNR (dB) across all 6 stages:
 *   Antenna -> RF Filter/LNA -> Mixer & Fixed IF -> Detector -> De-Emphasis -> Audio.
 */

import { useMemo, useState } from 'react';
import {
  createDefaultReceiverChainParams,
  evaluateReceiverChain,
  type AmDetectorChoice,
  type FmDetectorChoice,
  type ReceiverArchType,
  type ReceiverChainParams,
  type ReceiverEmphasisChoice,
} from '../dsp/receiverChain';
import { FRIIS_PRESETS } from '../dsp/linkBudget';
import { PlotCanvas, type PlotMarker, type PlotSeries } from './PlotCanvas';

function formatFreq(hz: number): string {
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(1)} kHz`;
  return `${hz.toFixed(0)} Hz`;
}

export function ReceiverChainPanel() {
  const [params, setParams] = useState<ReceiverChainParams>(() =>
    createDefaultReceiverChainParams('fm_superhet'),
  );

  const result = useMemo(() => evaluateReceiverChain(params), [params]);
  const isFm = params.arch === 'fm_superhet';

  const switchArch = (arch: ReceiverArchType) => {
    setParams(createDefaultReceiverChainParams(arch));
  };

  const applyFriisFrontEnd = (presetKey: 'lna_first' | 'mixer_first' | 'n6_cascade') => {
    const st = FRIIS_PRESETS[presetKey].stages;
    setParams((prev) => ({
      ...prev,
      rfLnaGainDb: st[0].gainDb,
      rfLnaNfDb: st[0].nfDb,
      mixerGainDb: st[1].gainDb,
      mixerNfDb: st[1].nfDb,
      ifAmpGainDb: st[2].gainDb,
      ifAmpNfDb: st[2].nfDb,
    }));
  };

  const levelSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Signal Level (dBm)',
        x: result.stageIndices,
        y: result.signalProfileDbm,
        color: '#2563EB',
        lineWidth: 2.2,
      },
      {
        label: 'Noise Level (dBm)',
        x: result.stageIndices,
        y: result.noiseProfileDbm,
        color: '#DC2626',
        lineWidth: 2,
        dashed: true,
      },
    ],
    [result],
  );

  const snrSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Theory SNR (dB)',
        x: result.stageIndices,
        y: result.snrTheoryProfileDb,
        color: '#0D9488',
        lineWidth: 2,
        dashed: true,
      },
      {
        label: 'Measured SNR (dB)',
        x: result.stageIndices,
        y: result.snrMeasuredProfileDb,
        color: '#2563EB',
        lineWidth: 2.4,
      },
    ],
    [result],
  );

  const snrMarkers: PlotMarker[] = useMemo(
    () => [
      {
        axis: 'y',
        value: 10,
        label: '10 dB threshold knee',
        color: '#D97706',
      },
      {
        axis: 'y',
        value: params.requiredAudioSnrDb,
        label: `Target audio SNR (${params.requiredAudioSnrDb.toFixed(0)} dB)`,
        color: '#059669',
      },
    ],
    [params.requiredAudioSnrDb],
  );

  return (
    <div className="space-y-4" data-testid="receiver-chain-panel">
      {/* Architecture & Front-End Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Complete AM & FM Superheterodyne Receiver Chain (S3-05)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {
                'End-to-end stage cascade: Antenna -> RF Filter/LNA -> Mixer & Fixed IF -> Detector -> De-Emphasis -> Audio. RF stages use the Link Budget Friis cascade; post-detection SNR is measured live via the SNR Explorer engine.'
              }
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50 text-xs">
              <button
                type="button"
                data-testid="rx-arch-am_superhet"
                onClick={() => switchArch('am_superhet')}
                className={`px-3 py-1 rounded font-medium transition-colors ${
                  !isFm ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                AM Superhet (IF 455 kHz)
              </button>
              <button
                type="button"
                data-testid="rx-arch-fm_superhet"
                onClick={() => switchArch('fm_superhet')}
                className={`px-3 py-1 rounded font-medium transition-colors ${
                  isFm ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                FM Superhet (IF 10.7 MHz)
              </button>
            </div>
          </div>
        </div>

        {/* Quick scenario / Friis order presets */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 font-medium">RF Front-End Order:</span>
          <button
            type="button"
            data-testid="rx-friis-lna-first"
            onClick={() => applyFriisFrontEnd('lna_first')}
            className="px-2.5 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium"
          >
            LNA First (NF 4.6 dB)
          </button>
          <button
            type="button"
            data-testid="rx-friis-mixer-first"
            onClick={() => applyFriisFrontEnd('mixer_first')}
            className="px-2.5 py-1 rounded border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 font-medium"
          >
            Mixer First (NF 11.1 dB)
          </button>
          <button
            type="button"
            data-testid="rx-friis-n6"
            onClick={() => applyFriisFrontEnd('n6_cascade')}
            className="px-2.5 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium"
          >
            N6 Cascade (NF 4.3 dB)
          </button>
          <button
            type="button"
            data-testid="rx-low-snr-demo"
            onClick={() =>
              setParams((prev) => ({
                ...prev,
                prAntennaDbm: isFm ? -112.0 : -125.0,
              }))
            }
            className="px-2.5 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-medium"
          >
            Below-Threshold Demo (Weak Signal)
          </button>
        </div>

        {/* Superheterodyne Frequency Plan Bar (Real & Scaled) */}
        <div
          data-testid="rx-superhet-freq-bar"
          className="grid grid-cols-2 sm:grid-cols-5 gap-2 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs font-mono tabular-nums"
        >
          <div>
            <div className="text-[10px] font-sans text-slate-500">Tuned Carrier f_c</div>
            <div className="font-semibold text-slate-900">{formatFreq(result.fcRealHz)}</div>
            <div className="text-[10px] text-slate-500">
              sim: {formatFreq(result.fcSimHz)} (1/{result.scaleFactor}x)
            </div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-slate-500">Fixed IF (Tuner Lab)</div>
            <div className="font-semibold text-blue-700">{formatFreq(result.fIfRealHz)}</div>
            <div className="text-[10px] text-slate-500">sim: {formatFreq(result.fIfSimHz)}</div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-slate-500">LO f_LO = f_c + f_IF</div>
            <div className="font-semibold text-slate-900">{formatFreq(result.fLoRealHz)}</div>
            <div className="text-[10px] text-slate-500">sim: {formatFreq(result.fLoSimHz)}</div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-slate-500">Image f_im = f_c + 2*f_IF</div>
            <div className="font-semibold text-amber-700">{formatFreq(result.fImageRealHz)}</div>
            <div className="text-[10px] text-slate-500">
              RF rej: -{params.rfImageRejectionDb.toFixed(0)} dB
            </div>
          </div>
          <div>
            <div className="text-[10px] font-sans text-slate-500">IF Channel BW B_T</div>
            <div className="font-semibold text-slate-900">{formatFreq(result.channelBtHz)}</div>
            <div className="text-[10px] text-slate-500">
              {isFm
                ? `D=${result.deviationRatioD.toFixed(2)}, W=${(params.wHz / 1000).toFixed(1)} kHz`
                : `2W (W=${(params.wHz / 1000).toFixed(1)} kHz, mu=${params.amMu.toFixed(2)})`}
            </div>
          </div>
        </div>
      </div>

      {/* Editable Stage Parameters */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Column 1: Antenna & Signal Parameters */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
            1. Antenna & Signal Settings
          </h3>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-slate-600 block">Antenna P_r (dBm)</span>
              <input
                type="number"
                step={1}
                value={params.prAntennaDbm}
                onChange={(e) =>
                  setParams((prev) => ({ ...prev, prAntennaDbm: Number(e.target.value) || -90 }))
                }
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">
                {isFm ? 'Tuned f_c (MHz)' : 'Tuned f_c (kHz)'}
              </span>
              <input
                type="number"
                step={isFm ? 0.1 : 10}
                value={isFm ? Number((params.fcRealHz / 1e6).toFixed(2)) : Number((params.fcRealHz / 1e3).toFixed(0))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (!Number.isFinite(v) || v <= 0) return;
                  setParams((prev) => ({
                    ...prev,
                    fcRealHz: isFm ? v * 1e6 : v * 1e3,
                  }));
                }}
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Message BW W (kHz)</span>
              <input
                type="number"
                min={0.5}
                max={30}
                step={0.5}
                value={Number((params.wHz / 1000).toFixed(1))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (!Number.isFinite(v) || v < 0.5) return;
                  setParams((prev) => ({ ...prev, wHz: v * 1000 }));
                }}
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            {isFm ? (
              <label className="space-y-1">
                <span className="text-slate-600 block">Peak Dev Df (kHz)</span>
                <input
                  type="number"
                  min={1}
                  max={150}
                  step={1}
                  value={Number((params.fmDfHz / 1000).toFixed(1))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v) || v < 1) return;
                    setParams((prev) => ({ ...prev, fmDfHz: v * 1000 }));
                  }}
                  className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
                />
              </label>
            ) : (
              <label className="space-y-1">
                <span className="text-slate-600 block">AM Index mu (0.1-1.0)</span>
                <input
                  type="number"
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  value={params.amMu}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v)) return;
                    setParams((prev) => ({ ...prev, amMu: Math.max(0.1, Math.min(1.0, v)) }));
                  }}
                  className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
                />
              </label>
            )}
          </div>
        </div>

        {/* Column 2: RF Front-End Friis Stages */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
              2-3. RF Front-End (Friis Cascade)
            </h3>
            <span
              data-testid="rx-chain-friis-nf"
              className="text-xs font-mono font-semibold text-blue-700"
            >
              NF_tot = {result.friis.nfTotalDb.toFixed(2)} dB
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <label className="space-y-1">
              <span className="text-slate-600 block">LNA G (dB)</span>
              <input
                type="number"
                step={1}
                value={params.rfLnaGainDb}
                onChange={(e) =>
                  setParams((prev) => ({ ...prev, rfLnaGainDb: Number(e.target.value) || 0 }))
                }
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Mixer G (dB)</span>
              <input
                type="number"
                step={1}
                value={params.mixerGainDb}
                onChange={(e) =>
                  setParams((prev) => ({ ...prev, mixerGainDb: Number(e.target.value) || 0 }))
                }
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">IF G (dB)</span>
              <input
                type="number"
                step={1}
                value={params.ifAmpGainDb}
                onChange={(e) =>
                  setParams((prev) => ({ ...prev, ifAmpGainDb: Number(e.target.value) || 0 }))
                }
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">LNA NF (dB)</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={params.rfLnaNfDb}
                onChange={(e) =>
                  setParams((prev) => ({
                    ...prev,
                    rfLnaNfDb: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Mixer NF (dB)</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={params.mixerNfDb}
                onChange={(e) =>
                  setParams((prev) => ({
                    ...prev,
                    mixerNfDb: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">IF NF (dB)</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={params.ifAmpNfDb}
                onChange={(e) =>
                  setParams((prev) => ({
                    ...prev,
                    ifAmpNfDb: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
          </div>
        </div>

        {/* Column 3: Detector, De-Emphasis & Target */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
            4-6. Detector, De-Emphasis & Audio
          </h3>
          <div className="space-y-2 text-xs">
            <label className="block space-y-1">
              <span className="text-slate-600 block">Detector Topology</span>
              {isFm ? (
                <select
                  data-testid="rx-detector-select"
                  value={params.fmDetector}
                  onChange={(e) =>
                    setParams((prev) => ({
                      ...prev,
                      fmDetector: e.target.value as FmDetectorChoice,
                    }))
                  }
                  className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                >
                  <option value="discriminator">Limiter + FM Discriminator</option>
                  <option value="pll">Limiter + FM PLL Detector (~2.5 dB lower threshold)</option>
                </select>
              ) : (
                <select
                  data-testid="rx-detector-select"
                  value={params.amDetector}
                  onChange={(e) =>
                    setParams((prev) => ({
                      ...prev,
                      amDetector: e.target.value as AmDetectorChoice,
                    }))
                  }
                  className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
                >
                  <option value="envelope">Diode + RC Envelope Detector</option>
                  <option value="product">Coherent Product Detector (no threshold knee)</option>
                </select>
              )}
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-slate-600 block">De-Emphasis</span>
                <select
                  data-testid="rx-emphasis-select"
                  value={isFm ? params.emphasis : 'bypass'}
                  disabled={!isFm}
                  onChange={(e) =>
                    setParams((prev) => ({
                      ...prev,
                      emphasis: e.target.value as ReceiverEmphasisChoice,
                    }))
                  }
                  className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="us_75us">75 us (US, 2.12 kHz)</option>
                  <option value="eu_50us">50 us (EU, 3.18 kHz)</option>
                  <option value="bypass">Bypass (0 dB)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">Target Audio SNR (dB)</span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  step={1}
                  value={params.requiredAudioSnrDb}
                  onChange={(e) =>
                    setParams((prev) => ({
                      ...prev,
                      requiredAudioSnrDb: Number(e.target.value) || 20,
                    }))
                  }
                  className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums"
                />
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Visual 6-Stage Block Diagram Cascade */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
            Signal, Noise & SNR Progression Across Receiver Stages
          </h3>
          <div
            data-testid="rx-chain-verdict"
            className={`text-xs font-mono font-semibold px-2.5 py-0.5 rounded border ${
              result.meetsAudioReq && !result.belowThresholdWarning
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : result.belowThresholdWarning
                  ? 'bg-red-50 text-red-800 border-red-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            Audio SNR = {result.finalAudioSnrMeasuredDb.toFixed(2)} dB (th{' '}
            {result.finalAudioSnrTheoryDb.toFixed(2)} dB) ·{' '}
            {result.belowThresholdWarning
              ? 'BELOW THRESHOLD'
              : result.meetsAudioReq
                ? 'LINK PASS'
                : 'BELOW TARGET'}
          </div>
        </div>

        <div
          data-testid="rx-stage-cards"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5"
        >
          {result.stages.map((st) => (
            <div
              key={st.id}
              data-testid={`rx-stage-${st.id}`}
              className={`rounded-md border p-2.5 flex flex-col justify-between gap-1.5 text-xs ${
                st.warning
                  ? 'border-amber-300 bg-amber-50/40'
                  : st.id === 'audio'
                    ? 'border-blue-200 bg-blue-50/30'
                    : 'border-slate-200 bg-slate-50/50'
              }`}
            >
              <div>
                <div className="font-semibold text-slate-900">{st.name}</div>
                <div className="text-[11px] text-slate-600 leading-tight mt-0.5">{st.subtitle}</div>
              </div>
              <div className="space-y-0.5 font-mono tabular-nums text-[11px] pt-1 border-t border-slate-200/80">
                <div className="flex justify-between">
                  <span className="text-slate-500">Sig:</span>
                  <span className="text-slate-900">{st.signalLevelDbm.toFixed(1)} dBm</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Noise:</span>
                  <span className="text-red-700">{st.noiseLevelDbm.toFixed(1)} dBm</span>
                </div>
                <div className="flex justify-between font-semibold">
                  <span className="text-slate-600">SNR:</span>
                  <span className="text-blue-700">{st.snrMeasuredDb.toFixed(2)} dB</span>
                </div>
                <div className="flex justify-between text-[10px] text-slate-500">
                  <span>Theory:</span>
                  <span>{st.snrTheoryDb.toFixed(2)} dB</span>
                </div>
              </div>
              {st.warning && (
                <div className="text-[10px] text-amber-800 bg-amber-100/70 rounded px-1.5 py-1 leading-snug">
                  {st.warning}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Stage-by-Stage Tabular Breakdown */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
            Stage-by-Stage Signal Level, Noise Level & SNR Table (Measured vs Theory)
          </h3>
          <span className="text-[11px] font-mono tabular-nums text-slate-600">
            SNR_in ({result.snrAntennaInDb.toFixed(2)}) - NF_Friis (
            {result.friis.nfTotalDb.toFixed(2)}) = SNR_pre ({result.snrIfPreTheoryDb.toFixed(2)}{' '}
            dB) · SNR_ref = {result.snrRefBasebandDb.toFixed(2)} dB
          </span>
        </div>
        <div className="overflow-x-auto">
          <table
            data-testid="receiver-chain-table"
            className="w-full text-left border-collapse text-xs"
          >
            <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3 font-semibold">Stage</th>
                <th className="py-2 px-3 font-semibold">Frequency / Band</th>
                <th className="py-2 px-3 font-semibold text-right">Signal (dBm / dBW)</th>
                <th className="py-2 px-3 font-semibold text-right">Noise (dBm / dBW)</th>
                <th className="py-2 px-3 font-semibold text-right">Cum. NF</th>
                <th className="py-2 px-3 font-semibold text-right">SNR Theory</th>
                <th className="py-2 px-3 font-semibold text-right">SNR Measured</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {result.stages.map((st) => (
                <tr key={st.id} className="align-top hover:bg-slate-50/60">
                  <td className="py-2 px-3 font-sans">
                    <div className="font-semibold text-slate-900">{st.name}</div>
                    <div className="text-[11px] text-slate-500">{st.note}</div>
                  </td>
                  <td className="py-2 px-3 font-sans text-[11px] text-slate-700 whitespace-nowrap">
                    <div>{st.freqLabel}</div>
                    <div className="text-slate-500">BW = {formatFreq(st.bandwidthHz)}</div>
                  </td>
                  <td className="py-2 px-3 text-right text-slate-900 whitespace-nowrap">
                    <div>{st.signalLevelDbm.toFixed(2)} dBm</div>
                    <div className="text-[10px] text-slate-500">
                      {st.signalLevelDbw.toFixed(2)} dBW
                    </div>
                  </td>
                  <td className="py-2 px-3 text-right text-red-700 whitespace-nowrap">
                    <div>{st.noiseLevelDbm.toFixed(2)} dBm</div>
                    <div className="text-[10px] text-slate-500">
                      {st.noiseLevelDbw.toFixed(2)} dBW
                    </div>
                  </td>
                  <td className="py-2 px-3 text-right text-slate-700 whitespace-nowrap">
                    {st.cumulativeNfDb.toFixed(2)} dB
                  </td>
                  <td className="py-2 px-3 text-right text-teal-700 font-semibold whitespace-nowrap">
                    {st.snrTheoryDb.toFixed(2)} dB
                  </td>
                  <td className="py-2 px-3 text-right text-blue-700 font-semibold whitespace-nowrap">
                    {st.snrMeasuredDb.toFixed(2)} dB
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Two Stage Profile Plots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <PlotCanvas
          title="Signal & Noise Level Profile (Stages 1 to 6)"
          subtitle="RF stages track exact Friis gain & noise; Detector normalizes audio line output to 0 dBm"
          xLabel="Receiver Stage Index (1=Ant, 2=RF/LNA, 3=IF, 4=Det, 5=De-Emph, 6=Audio)"
          yLabel="Power Level (dBm)"
          series={levelSeries}
          heightPx={230}
          testId="rx-chain-level-plot"
        />
        <PlotCanvas
          title="Stage-by-Stage SNR Profile (Measured vs Theory)"
          subtitle="Shows RF front-end NF drop (1->3), detector FOM/threshold (3->4), and FM de-emphasis boost (4->5)"
          xLabel="Receiver Stage Index (1=Ant, 2=RF/LNA, 3=IF, 4=Det, 5=De-Emph, 6=Audio)"
          yLabel="SNR (dB)"
          series={snrSeries}
          markers={snrMarkers}
          heightPx={230}
          testId="rx-chain-snr-plot"
        />
      </div>
    </div>
  );
}
