/**
 * Section 3: Channel Panel for ECEG-3174 (Chunk 5).
 * Controls channel attenuation (dB), calibrated AWGN (target SNR_pre or direct N0),
 * optional LTI channel filters (RC LPF, two-path Echo, BPF), plus compact live
 * thermal-noise (k*T0*B) and quarter-wave antenna (c / 4f) readouts.
 */

import { RefreshCw } from 'lucide-react';
import type { AwgnCalibrationMode, ChannelLtiType, ChannelParams, ChannelResult } from '../dsp/channel';
import { quarterWaveAntennaM, thermalNoisePowerWatt, wattsToDbm } from '../dsp/math';
import type { ModScheme } from '../dsp/modulators';

interface ChannelPanelProps {
  channelParams: ChannelParams;
  channelResult: ChannelResult | null;
  scheme: ModScheme;
  fcHz: number;
  realWorldFcHz: string;
  btHz: number;
  isEnvelopeDetector: boolean;
  onChange: (patch: Partial<ChannelParams>) => void;
  onPresetN7Dsb: () => void;
  onPresetN7Ssb: () => void;
  onPresetN9Threshold: () => void;
  onPresetEcho: () => void;
}

function formatLength(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  if (meters >= 1) return `${meters.toFixed(2)} m`;
  return `${(meters * 100).toFixed(2)} cm`;
}

export function ChannelPanel({
  channelParams,
  channelResult,
  scheme,
  fcHz,
  realWorldFcHz,
  btHz,
  isEnvelopeDetector,
  onChange,
  onPresetN7Dsb,
  onPresetN7Ssb,
  onPresetN9Threshold,
  onPresetEcho,
}: ChannelPanelProps) {
  const isAmFamily = scheme === 'am' || scheme === 'square_law' || scheme === 'switching';
  const m = channelResult?.metrics ?? null;
  const amThresholdRisk =
    isAmFamily &&
    isEnvelopeDetector &&
    channelParams.awgnEnabled &&
    m !== null &&
    m.snrPreMeasuredDb < 10.0;

  const realFcNum = Number(realWorldFcHz);
  const useRealFc =
    realWorldFcHz.trim() !== '' && Number.isFinite(realFcNum) && realFcNum > 0;
  const antennaFreqHz = useRealFc ? realFcNum : fcHz;
  const antennaLenM = quarterWaveAntennaM(antennaFreqHz);
  const thermalB = Math.max(1, btHz);
  const thermalW = thermalNoisePowerWatt(thermalB);
  const thermalDbm = wattsToDbm(thermalW);

  return (
    <section
      aria-labelledby="channel-panel-heading"
      className="bg-white border border-slate-200 rounded-lg p-4 space-y-3.5"
    >
      <div>
        <h2 id="channel-panel-heading" className="text-sm font-semibold text-slate-900">
          3. Channel
        </h2>
        <p className="text-xs text-slate-500">
          Attenuation (dB), calibrated AWGN (SNR_pre or N0), and optional LTI channel filter
        </p>
      </div>

      {/* Attenuation (dB) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <label htmlFor="ch-atten-range" className="font-medium text-slate-700">
            Channel attenuation L
          </label>
          <span className="font-mono tabular-nums text-slate-900">
            {channelParams.attenuationDb.toFixed(1)} dB
          </span>
        </div>
        <div className="flex items-center gap-2">
          <input
            id="ch-atten-range"
            type="range"
            min={0}
            max={60}
            step={0.5}
            value={channelParams.attenuationDb}
            onChange={(e) => onChange({ attenuationDb: Number(e.target.value) })}
            className="flex-1 accent-blue-600"
          />
          <input
            type="number"
            aria-label="Channel attenuation in dB"
            min={0}
            max={80}
            step={0.5}
            value={channelParams.attenuationDb}
            onChange={(e) =>
              onChange({ attenuationDb: Math.max(0, Number(e.target.value) || 0) })
            }
            className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
          />
        </div>
        {m && channelParams.attenuationDb > 0 && (
          <div className="text-[11px] font-mono tabular-nums text-slate-600">
            Gain = {m.attenuationGainLinear.toFixed(4)} · P_R = {m.rxPowerWatt.toExponential(2)} W (
            {m.rxPowerDbm.toFixed(1)} dBm)
          </div>
        )}
      </div>

      {/* AWGN Enable & Calibration */}
      <div className="pt-2 border-t border-slate-100 space-y-2.5">
        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            data-testid="ch-awgn-toggle"
            checked={channelParams.awgnEnabled}
            onChange={(e) => onChange({ awgnEnabled: e.target.checked })}
            className="accent-blue-600"
          />
          <span>Enable calibrated AWGN noise</span>
        </label>

        {channelParams.awgnEnabled && (
          <div className="space-y-2.5 pl-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-600">Calibration</span>
              <div className="flex border border-slate-200 rounded p-0.5 bg-slate-50 text-[11px]">
                {(
                  [
                    ['snr_pre', 'SNR_pre (dB)'],
                    ['n0_dbm_hz', 'N0 (dBm/Hz)'],
                  ] as [AwgnCalibrationMode, string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChange({ awgnMode: mode })}
                    className={`px-2 py-0.5 rounded font-medium ${
                      channelParams.awgnMode === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {channelParams.awgnMode === 'snr_pre' ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="ch-snr-range" className="font-medium text-slate-700">
                    Target pre-detection SNR_pre
                  </label>
                  <span className="font-mono tabular-nums text-slate-900">
                    {channelParams.targetSnrPreDb.toFixed(1)} dB
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="ch-snr-range"
                    type="range"
                    min={-6}
                    max={40}
                    step={0.5}
                    value={channelParams.targetSnrPreDb}
                    onChange={(e) => onChange({ targetSnrPreDb: Number(e.target.value) })}
                    className="flex-1 accent-blue-600"
                  />
                  <input
                    type="number"
                    aria-label="Target SNR_pre in dB"
                    min={-15}
                    max={60}
                    step={0.5}
                    value={channelParams.targetSnrPreDb}
                    onChange={(e) =>
                      onChange({ targetSnrPreDb: Number(e.target.value) || 0 })
                    }
                    className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {[25, 15, 6, 0].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onChange({ targetSnrPreDb: val })}
                      className="px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded bg-slate-50 hover:bg-slate-100 text-slate-700"
                    >
                      {val} dB
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="ch-n0-input" className="font-medium text-slate-700">
                    One-sided PSD N0 (dBm/Hz)
                  </label>
                  <span className="font-mono tabular-nums text-slate-900">
                    {channelParams.n0DbmPerHz.toFixed(1)} dBm/Hz
                  </span>
                </div>
                <input
                  id="ch-n0-input"
                  type="number"
                  min={-210}
                  max={30}
                  step={1}
                  value={channelParams.n0DbmPerHz}
                  onChange={(e) => onChange({ n0DbmPerHz: Number(e.target.value) || -60 })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded"
                />
                <div className="flex flex-wrap gap-1">
                  {[
                    [-20, '-20 dBm/Hz (X1)'],
                    [-40, '-40 dBm/Hz'],
                    [-174, '-174 (kT0)'],
                  ].map(([val, lbl]) => (
                    <button
                      key={String(val)}
                      type="button"
                      onClick={() => onChange({ n0DbmPerHz: Number(val) })}
                      className="px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded bg-slate-50 hover:bg-slate-100 text-slate-700"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={channelParams.applyRxPreBpf}
                  onChange={(e) => onChange({ applyRxPreBpf: e.target.checked })}
                  className="accent-blue-600"
                />
                <span>Rx pre-detection BPF (B_T)</span>
              </label>
              <button
                type="button"
                onClick={() => onChange({ noiseSeed: (channelParams.noiseSeed + 17) % 99991 + 1 })}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border border-slate-200 rounded bg-slate-50 hover:bg-slate-100 text-slate-700"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Seed #{channelParams.noiseSeed}</span>
              </button>
            </div>

            {m && (
              <div
                data-testid="channel-awgn-status"
                className={`rounded-md border px-2.5 py-2 text-[11px] font-mono tabular-nums space-y-0.5 ${
                  amThresholdRisk
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>
                    {amThresholdRisk
                      ? 'BELOW AM THRESHOLD (< 10 dB)'
                      : `SNR_pre = ${m.snrPreMeasuredDb.toFixed(2)} dB`}
                  </span>
                  <span>gamma = {m.gammaBasebandDb.toFixed(2)} dB</span>
                </div>
                <div>
                  N0 = {m.n0OneSidedWPerHz.toExponential(2)} W/Hz (N0/2 ={' '}
                  {m.n0TwoSidedWPerHz.toExponential(2)}) · B_T = {(m.preBpfBandwidthHz / 1000).toFixed(2)}{' '}
                  kHz
                </div>
                <div>
                  Theory F = {m.figureOfMeritTheoryLinear.toFixed(3)} ({m.figureOfMeritTheoryDb.toFixed(2)}{' '}
                  dB) · SNR_out = {m.snrOutTheoryDb.toFixed(2)} dB
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Optional LTI Channel Filter */}
      <div className="pt-2 border-t border-slate-100 space-y-2">
        <div className="space-y-1">
          <label htmlFor="ch-lti-select" className="block text-xs font-medium text-slate-700">
            Optional LTI channel filter
          </label>
          <select
            id="ch-lti-select"
            value={channelParams.ltiType}
            onChange={(e) => onChange({ ltiType: e.target.value as ChannelLtiType })}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="none">Ideal Wire (No LTI distortion)</option>
            <option value="rc_lpf">1st-Order RC Low-Pass Filter</option>
            <option value="echo">Two-Path Echo h(t) = delta(t) + a delta(t - T0)</option>
            <option value="bpf">Channel Bandpass Filter (around fc)</option>
          </select>
        </div>

        {channelParams.ltiType === 'rc_lpf' && (
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <label htmlFor="ch-rc-cutoff" className="text-slate-700">
                3-dB cutoff f_3dB (Hz)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {(channelParams.rcCutoffHz / 1000).toFixed(1)} kHz
              </span>
            </div>
            <input
              id="ch-rc-cutoff"
              type="number"
              min={100}
              max={500000}
              step={500}
              value={channelParams.rcCutoffHz}
              onChange={(e) =>
                onChange({ rcCutoffHz: Math.max(100, Number(e.target.value) || 1000) })
              }
              className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
            />
            {m?.rcBnHz && (
              <div className="text-[11px] font-mono tabular-nums text-slate-600">
                Noise-eq BW B_N = (pi/2)*f_3dB = {(m.rcBnHz / 1000).toFixed(2)} kHz
              </div>
            )}
          </div>
        )}

        {channelParams.ltiType === 'echo' && (
          <div className="space-y-1.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="ch-echo-a" className="block text-[11px] text-slate-600 mb-0.5">
                  Echo gain a
                </label>
                <input
                  id="ch-echo-a"
                  type="number"
                  min={-0.9}
                  max={0.9}
                  step={0.05}
                  value={channelParams.echoGain}
                  onChange={(e) =>
                    onChange({
                      echoGain: Math.max(-0.95, Math.min(0.95, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="ch-echo-t0" className="block text-[11px] text-slate-600 mb-0.5">
                  Delay T0 (us)
                </label>
                <input
                  id="ch-echo-t0"
                  type="number"
                  min={1}
                  max={5000}
                  step={1}
                  value={channelParams.echoDelayUs}
                  onChange={(e) =>
                    onChange({ echoDelayUs: Math.max(0.1, Number(e.target.value) || 1) })
                  }
                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                />
              </div>
            </div>
            {m?.echoRippleDb !== null && m?.echoNotchSpacingHz !== null && m && (
              <div
                data-testid="channel-echo-info"
                className="text-[11px] font-mono tabular-nums text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1"
              >
                Ripple = {m.echoRippleDb.toFixed(2)} dB · Notch spacing 1/T0 ={' '}
                {(m.echoNotchSpacingHz / 1000).toFixed(2)} kHz
              </div>
            )}
          </div>
        )}

        {channelParams.ltiType === 'bpf' && (
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <label htmlFor="ch-bpf-bw" className="text-slate-700">
                Channel BPF width (Hz)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {(channelParams.bpfBandwidthHz / 1000).toFixed(2)} kHz
              </span>
            </div>
            <input
              id="ch-bpf-bw"
              type="number"
              min={200}
              max={200000}
              step={200}
              value={channelParams.bpfBandwidthHz}
              onChange={(e) =>
                onChange({ bpfBandwidthHz: Math.max(200, Number(e.target.value) || 2000) })
              }
              className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
        )}
      </div>

      {/* Compact Thermal Noise & Quarter-Wave Antenna Readout */}
      <div
        data-testid="channel-physical-readouts"
        className="pt-2 border-t border-slate-100 rounded-md bg-slate-50 border border-slate-200 px-2.5 py-2 text-[11px] font-mono tabular-nums text-slate-700 space-y-1"
      >
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Thermal k*T0*B_T:</span>
          <span className="text-slate-900">
            {thermalW.toExponential(2)} W ({thermalDbm.toFixed(2)} dBm)
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-500">
            lambda/4 ({useRealFc ? 'real fc' : 'sim fc'}):
          </span>
          <span className="text-slate-900">{formatLength(antennaLenM)}</span>
        </div>
      </div>

      {/* Channel Presets */}
      <div className="pt-2 border-t border-slate-100 space-y-1.5">
        <div className="text-[11px] font-medium text-slate-600">Channel presets:</div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={onPresetN7Dsb}
            className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 transition-colors"
          >
            X1 DSB 20 dB
          </button>
          <button
            type="button"
            onClick={onPresetN7Ssb}
            className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 transition-colors"
          >
            X1 SSB 20 dB
          </button>
          <button
            type="button"
            onClick={onPresetN9Threshold}
            className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 transition-colors"
          >
            X3 AM Thresh 0 dB
          </button>
          <button
            type="button"
            onClick={onPresetEcho}
            className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 transition-colors"
          >
            Echo Multipath
          </button>
        </div>
      </div>
    </section>
  );
}
