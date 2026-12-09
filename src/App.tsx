/**
 * ECEG-3174 Introduction to Communication Systems Simulator
 * Chunk 6: Complete Step 1 Signal Chain — Source -> Transmitter (AM/Square-Law/Switching/
 * DSB-SC/SSB/VSB) -> Channel (Attenuation, Calibrated AWGN, LTI RC/Echo/BPF) ->
 * Receiver (Envelope, Coherent, Squaring Loop, Costas Loop) -> Displays, SNR Readouts,
 * Full-Clip Complex-Envelope Audio Playback/WAV Export, Course Calculators, and 41 Live Theory Checks.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Square, Volume2 } from 'lucide-react';
import {
  encodeWavMono16,
  prepareAudioBufferSamples,
  processAudioBasebandChain,
} from './dsp/audio';
import {
  applyChannel,
  createDefaultChannelParams,
  measureOutputSnr,
  type ChannelParams,
} from './dsp/channel';
import { computeSpectrum, findSpectralPeaks } from './dsp/fft';
import { computeSignalStats, nextPowerOf2 } from './dsp/math';
import {
  demodulateSignal,
  type DemodType,
  type DemodulatorParams,
} from './dsp/demodulators';
import {
  evaluateVsbFilter,
  measureToneAmplitudeAtFreq,
  modulateSignal,
  type ModScheme,
  type ModulatorParams,
} from './dsp/modulators';
import { estimateInputBandwidthHz, generateInputSignal } from './dsp/signals';
import type {
  InputParams,
  SimulationMode,
  UploadedAudioData,
  UploadedVideoData,
  WarningItem,
  WorkspaceTab,
} from './dsp/types';
import { BlockDiagram, type ChainStage } from './components/BlockDiagram';
import { ChannelPanel } from './components/ChannelPanel';
import { HelpModal } from './components/HelpModal';
import { InputPanel } from './components/InputPanel';
import { PhasorPlot } from './components/PhasorPlot';
import { PlotCanvas, type PlotMarker, type PlotSeries } from './components/PlotCanvas';
import { RxPanel } from './components/RxPanel';
import { TheoryCheckTab } from './components/TheoryCheckTab';
import { TopBar } from './components/TopBar';
import { TransformsLab } from './components/TransformsLab';
import { TxPanel } from './components/TxPanel';
import { WarnBanner } from './components/WarnBanner';
import { createDefaultInputParams, evaluateInputWarnings } from './state/simDefaults';

function createDefaultTxParams(): ModulatorParams {
  return {
    scheme: 'am',
    acV: 2.0,
    fcHz: 60000,
    amControlMode: 'mu',
    kaPerV: 0.6,
    targetMu: 0.6,
    sqA1: 1.0,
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
    vsbCarrierScale: 1.0,
  };
}

function createDefaultRxParams(): DemodulatorParams {
  return {
    type: 'envelope',
    rcUs: 160,
    envelopeAutoRc: true,
    loPhaseErrDeg: 0,
    loFreqOffsetHz: 0,
    incomingCarrierPhaseDeg: 35,
    squaringInvert180: false,
    loopNaturalFreqHz: 0,
  };
}

const DEMOD_LABELS: Record<DemodType, string> = {
  envelope: 'Diode + RC Envelope',
  coherent: 'Coherent Product',
  squaring_loop: 'Squaring Loop (2fc, /2)',
  costas_loop: 'Costas Loop (I-Q)',
};

const SCHEME_LABELS: Record<ModScheme, string> = {
  am: 'Conventional AM (DSB-LC)',
  square_law: 'Square-Law AM (+ BPF)',
  switching: 'Switching AM (+ BPF)',
  dsb_sc: 'DSB-SC (Suppressed Carrier)',
  ssb: 'SSB-SC (Single Sideband)',
  vsb: 'VSB (Vestigial Sideband)',
};

/**
 * Compute coherent automatic analysis settings:
 * - Passband mode: fs >= max(8*(fc + W), 10*fc, 32*fSig, 8000) (plus >= 6*fc when nonlinear 2fc/3fc harmonics exist)
 * - Hann window
 * - Exact integer number of message periods with N a power of 2 (capped at 65536) for zero truncation DC bias
 */
function resolveEffectiveParams(
  params: InputParams,
  autoAnalysis: boolean,
  audioData: UploadedAudioData | null,
  hasModulator: boolean,
  scheme: ModScheme,
  demodType: DemodType,
): InputParams {
  if (params.signalType === 'audio') {
    const fsHz = audioData ? audioData.sampleRateHz : params.fsHz;
    return {
      ...params,
      fsHz,
      windowType: autoAnalysis ? 'hann' : params.windowType,
    };
  }

  if (!autoAnalysis || params.signalType === 'video') {
    return params;
  }

  const fHighestBasebandHz = estimateInputBandwidthHz(params);
  const fSigHz =
    params.signalType === 'two_tone'
      ? Math.max(params.f1Hz, params.f2Hz)
      : params.f1Hz;
  const fPeriodHz =
    params.signalType === 'two_tone'
      ? Math.min(params.f1Hz, params.f2Hz)
      : params.f1Hz;

  const nonlinearFactor =
    scheme === 'square_law' || scheme === 'switching' || demodType === 'squaring_loop' ? 12 : 10;
  const minFsHz = hasModulator
    ? Math.max(
        8 * (params.fcHz + fHighestBasebandHz),
        nonlinearFactor * params.fcHz,
        32 * fSigHz,
        8000,
      )
    : Math.max(8 * fHighestBasebandHz, 10 * fSigHz, 32 * fSigHz, 8000);

  const maxPeriodsAtCap = Math.max(2, Math.floor((65536 / minFsHz) * Math.max(1, fPeriodHz)));
  const targetPeriods = Math.min(Math.max(10, Math.min(20, maxPeriodsAtCap)), maxPeriodsAtCap);
  const durationSec = targetPeriods / Math.max(1, fPeriodHz);
  const minSamples = Math.ceil(minFsHz * durationSec);
  const nPow2 = Math.min(65536, nextPowerOf2(Math.max(4096, minSamples)));
  const fsHz = nPow2 / durationSec;

  return {
    ...params,
    fsHz,
    durationSec,
    windowType: 'hann',
  };
}

function computeTheoreticalInputPower(params: InputParams): {
  powerWatt: number | null;
  peakAbsV: number | null;
  formulaNote: string;
} {
  const dc2 = params.dcOffsetV * params.dcOffsetV;
  switch (params.signalType) {
    case 'sine':
      return {
        powerWatt: (params.ampV * params.ampV) / 2 + dc2,
        peakAbsV: params.ampV + Math.abs(params.dcOffsetV),
        formulaNote: 'A1^2/2 + DC^2',
      };
    case 'triangle':
      return {
        powerWatt: (params.ampV * params.ampV) / 3 + dc2,
        peakAbsV: params.ampV + Math.abs(params.dcOffsetV),
        formulaNote: 'A1^2/3 + DC^2',
      };
    case 'square': {
      const waveMean = params.ampV * (2 * params.dutyCycle - 1);
      return {
        powerWatt: params.ampV * params.ampV + 2 * params.dcOffsetV * waveMean + dc2,
        peakAbsV: Math.max(
          Math.abs(params.ampV + params.dcOffsetV),
          Math.abs(-params.ampV + params.dcOffsetV),
        ),
        formulaNote: 'A1^2 + 2*DC*mean + DC^2',
      };
    }
    case 'pulse_train': {
      const d = params.dutyCycle;
      const waveMean = params.ampV * d;
      return {
        powerWatt: params.ampV * params.ampV * d + 2 * params.dcOffsetV * waveMean + dc2,
        peakAbsV: Math.max(Math.abs(params.ampV + params.dcOffsetV), Math.abs(params.dcOffsetV)),
        formulaNote: 'D*A1^2 + 2*DC*D*A1 + DC^2',
      };
    }
    case 'two_tone': {
      const pAc = (params.ampV * params.ampV + params.amp2V * params.amp2V) / 2;
      return {
        powerWatt: pAc + dc2,
        peakAbsV: null,
        formulaNote: '(A1^2 + A2^2)/2 + DC^2',
      };
    }
    default:
      return { powerWatt: null, peakAbsV: null, formulaNote: 'Empirical media waveform' };
  }
}

function formatDiffPct(measured: number, theory: number, unit: string, decimals = 3): string {
  const rawDiff = measured - theory;
  const diff = Math.abs(rawDiff) < 1e-10 ? 0 : rawDiff;
  const pct =
    Math.abs(theory) > 1e-12 ? (Math.abs(diff) / Math.abs(theory)) * 100 : Math.abs(diff) * 100;
  return `${diff >= 0 ? '+' : ''}${diff.toFixed(decimals)} ${unit} (${pct.toFixed(2)}%)`;
}

type SpectrumSourceView = 'modulated' | 'pre_bpf' | 'channel' | 'demodulated' | 'message';

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('modulation');
  const [activeStage, setActiveStage] = useState<ChainStage>('tx');
  const [helpOpen, setHelpOpen] = useState(false);

  const [inputParams, setInputParams] = useState<InputParams>(createDefaultInputParams);
  const [txParams, setTxParams] = useState<ModulatorParams>(createDefaultTxParams);
  const [channelParams, setChannelParams] = useState<ChannelParams>(createDefaultChannelParams);
  const [rxParams, setRxParams] = useState<DemodulatorParams>(createDefaultRxParams);
  const [autoAnalysis, setAutoAnalysis] = useState<boolean>(true);
  const [realWorldFcHz, setRealWorldFcHz] = useState<string>('');
  const [oneSidedSpec, setOneSidedSpec] = useState<boolean>(true);
  const [spectrumView, setSpectrumView] = useState<SpectrumSourceView>('modulated');
  const [zoomAroundFc, setZoomAroundFc] = useState<boolean>(true);
  const [showEnvelopeOverlay, setShowEnvelopeOverlay] = useState<boolean>(true);
  const [showDemodErrorTrace, setShowDemodErrorTrace] = useState<boolean>(false);
  const [audioData, setAudioData] = useState<UploadedAudioData | null>(null);
  const [videoData, setVideoData] = useState<UploadedVideoData | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [resetNonce, setResetNonce] = useState<number>(0);
  const [playingSource, setPlayingSource] = useState<'none' | 'orig' | 'rec'>('none');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioNodeRef = useRef<AudioBufferSourceNode | null>(null);

  const stopAudioPlayback = () => {
    if (audioNodeRef.current) {
      try {
        audioNodeRef.current.stop();
        audioNodeRef.current.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
      audioNodeRef.current = null;
    }
    setPlayingSource('none');
  };

  useEffect(() => {
    return () => {
      stopAudioPlayback();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  const hasModulator = true;

  const effectiveParams = useMemo(
    () =>
      resolveEffectiveParams(
        inputParams,
        autoAnalysis,
        audioData,
        hasModulator,
        txParams.scheme,
        rxParams.type,
      ),
    [inputParams, autoAnalysis, audioData, hasModulator, txParams.scheme, rxParams.type],
  );

  const simMode: SimulationMode =
    effectiveParams.signalType === 'audio' || effectiveParams.signalType === 'video'
      ? 'baseband'
      : 'passband';

  const handleParamChange = (patch: Partial<InputParams>) => {
    setInputParams((prev) => ({ ...prev, ...patch }));
    if (patch.fcHz !== undefined) {
      setTxParams((prev) => ({ ...prev, fcHz: patch.fcHz! }));
    }
  };

  const handleTxParamChange = (patch: Partial<ModulatorParams>) => {
    setTxParams((prev) => {
      const next = { ...prev, ...patch };
      if (
        patch.scheme &&
        patch.scheme !== 'square_law' &&
        patch.scheme !== 'switching' &&
        spectrumView === 'pre_bpf'
      ) {
        setSpectrumView('modulated');
      }
      return next;
    });
    if (patch.fcHz !== undefined) {
      setInputParams((prev) => ({ ...prev, fcHz: patch.fcHz! }));
    }
  };

  const handleRxParamChange = (patch: Partial<DemodulatorParams>) => {
    setRxParams((prev) => ({ ...prev, ...patch }));
  };

  const handleLoadPresetA4 = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 1000,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 100000,
      spectrumScale: 'linear',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'am',
      acV: 10.0,
      fcHz: 100000,
      amControlMode: 'mu',
      targetMu: 0.6,
      kaPerV: 0.6,
    }));
    setRxParams((prev) => ({ ...prev, type: 'envelope', envelopeAutoRc: true }));
    setSpectrumView('modulated');
    setZoomAroundFc(true);
    setActiveStage('tx');
  };

  const handleLoadPresetA5 = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'two_tone',
      f1Hz: 50,
      ampV: 0.4,
      f2Hz: 100,
      amp2V: 0.6,
      dcOffsetV: 0,
      fcHz: 20000,
      spectrumScale: 'linear',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'am',
      acV: 2.0,
      fcHz: 20000,
      amControlMode: 'ka',
      targetMu: 0.72,
      kaPerV: 0.8,
    }));
    setRxParams((prev) => ({ ...prev, type: 'envelope', envelopeAutoRc: true }));
    setSpectrumView('modulated');
    setZoomAroundFc(true);
    setActiveStage('tx');
  };

  const handleLoadPresetSsbErr = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 1000,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 20000,
      spectrumScale: 'db',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'ssb',
      acV: 2.0,
      fcHz: 20000,
      ssbSideband: 'usb',
      ssbMethod: 'hilbert',
      ssbPhaseErrDeg: 5.0,
      ssbGainErrDb: 0.0,
    }));
    setRxParams((prev) => ({
      ...prev,
      type: 'coherent',
      loPhaseErrDeg: 0,
      loFreqOffsetHz: 0,
    }));
    setSpectrumView('modulated');
    setZoomAroundFc(true);
    setActiveStage('tx');
  };

  const handleLoadPresetVsb = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'two_tone',
      f1Hz: 600,
      ampV: 0.7,
      f2Hz: 3000,
      amp2V: 0.7,
      dcOffsetV: 0,
      fcHz: 30000,
      spectrumScale: 'linear',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'vsb',
      acV: 2.0,
      fcHz: 30000,
      vsbMainSideband: 'usb',
      vsbVestigeHz: 1250,
      vsbRollOffShape: 'raised_cosine',
      vsbWithCarrier: false,
      vsbCarrierScale: 1.0,
    }));
    setRxParams((prev) => ({
      ...prev,
      type: 'coherent',
      loPhaseErrDeg: 0,
      loFreqOffsetHz: 0,
    }));
    setSpectrumView('modulated');
    setZoomAroundFc(true);
    setActiveStage('tx');
  };

  const handleLoadPresetA7 = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 500,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 100000,
      spectrumScale: 'linear',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'am',
      acV: 2.0,
      fcHz: 100000,
      amControlMode: 'mu',
      targetMu: 0.5,
      kaPerV: 0.5,
    }));
    setRxParams((prev) => ({
      ...prev,
      type: 'envelope',
      envelopeAutoRc: false,
      rcUs: 300,
    }));
    setActiveStage('rx');
  };

  const handleLoadPresetA9Null = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 1000,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 20000,
      spectrumScale: 'linear',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'dsb_sc',
      acV: 2.0,
      fcHz: 20000,
      dsbCarrierLeakageDb: Infinity,
    }));
    setRxParams((prev) => ({
      ...prev,
      type: 'coherent',
      loPhaseErrDeg: 90,
      loFreqOffsetHz: 0,
    }));
    setActiveStage('rx');
  };

  const handleLoadPresetA10Squaring = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 1000,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 20000,
      spectrumScale: 'linear',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'dsb_sc',
      acV: 2.0,
      fcHz: 20000,
      dsbCarrierLeakageDb: Infinity,
    }));
    setRxParams((prev) => ({
      ...prev,
      type: 'squaring_loop',
      incomingCarrierPhaseDeg: 35,
      squaringInvert180: false,
      loopNaturalFreqHz: 0,
    }));
    setActiveStage('rx');
  };

  const handleLoadPresetA10Costas = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 1000,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 20000,
      spectrumScale: 'linear',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'dsb_sc',
      acV: 2.0,
      fcHz: 20000,
      dsbCarrierLeakageDb: Infinity,
    }));
    setRxParams((prev) => ({
      ...prev,
      type: 'costas_loop',
      incomingCarrierPhaseDeg: 145,
      loopNaturalFreqHz: 0,
    }));
    setChannelParams(createDefaultChannelParams());
    setActiveStage('rx');
  };

  const handleChannelParamChange = (patch: Partial<ChannelParams>) => {
    setChannelParams((prev) => ({ ...prev, ...patch }));
  };

  const handlePresetN7Dsb = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 1000,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 20000,
      spectrumScale: 'db',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'dsb_sc',
      acV: 2.0, // P_R = 1.0 W
      fcHz: 20000,
    }));
    setChannelParams({
      ...createDefaultChannelParams(),
      awgnEnabled: true,
      awgnMode: 'n0_dbm_hz',
      n0DbmPerHz: -20, // N0 = 1e-5 W/Hz -> gamma = 20 dB, SNR_pre = 17 dB
      noiseSeed: 707,
      applyRxPreBpf: true,
    });
    setRxParams((prev) => ({
      ...prev,
      type: 'coherent',
      loPhaseErrDeg: 0,
      loFreqOffsetHz: 0,
    }));
    setSpectrumView('channel');
    setZoomAroundFc(true);
    setActiveStage('channel');
  };

  const handlePresetN7Ssb = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 1000,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 20000,
      spectrumScale: 'db',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'ssb',
      acV: 2.8284, // Equal P_R = 1.0 W as DSB preset
      fcHz: 20000,
      ssbSideband: 'usb',
      ssbMethod: 'hilbert',
      ssbPhaseErrDeg: 0,
      ssbGainErrDb: 0,
    }));
    setChannelParams({
      ...createDefaultChannelParams(),
      awgnEnabled: true,
      awgnMode: 'n0_dbm_hz',
      n0DbmPerHz: -20, // Same N0 = 1e-5 W/Hz -> SNR_pre = 20 dB (+3 dB), SNR_out = 20 dB (equal!)
      noiseSeed: 707,
      applyRxPreBpf: true,
    });
    setRxParams((prev) => ({
      ...prev,
      type: 'coherent',
      loPhaseErrDeg: 0,
      loFreqOffsetHz: 0,
    }));
    setSpectrumView('channel');
    setZoomAroundFc(true);
    setActiveStage('channel');
  };

  const handlePresetN9Threshold = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'sine',
      f1Hz: 500,
      ampV: 1.0,
      dcOffsetV: 0,
      fcHz: 50000,
      spectrumScale: 'db',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'am',
      acV: 2.0,
      fcHz: 50000,
      amControlMode: 'mu',
      targetMu: 0.8,
      kaPerV: 0.8,
    }));
    setChannelParams({
      ...createDefaultChannelParams(),
      awgnEnabled: true,
      awgnMode: 'snr_pre',
      targetSnrPreDb: 0,
      noiseSeed: 902,
      applyRxPreBpf: true,
    });
    setRxParams((prev) => ({
      ...prev,
      type: 'envelope',
      envelopeAutoRc: true,
    }));
    setSpectrumView('channel');
    setZoomAroundFc(true);
    setActiveStage('channel');
  };

  const handlePresetEcho = () => {
    setInputParams((prev) => ({
      ...prev,
      signalType: 'two_tone',
      f1Hz: 1000,
      ampV: 0.6,
      f2Hz: 3000,
      amp2V: 0.6,
      dcOffsetV: 0,
      fcHz: 40000,
      spectrumScale: 'db',
    }));
    setTxParams((prev) => ({
      ...prev,
      scheme: 'dsb_sc',
      acV: 2.0,
      fcHz: 40000,
    }));
    setChannelParams({
      ...createDefaultChannelParams(),
      ltiType: 'echo',
      echoGain: 0.6,
      echoDelayUs: 25,
      awgnEnabled: false,
    });
    setRxParams((prev) => ({
      ...prev,
      type: 'coherent',
      loPhaseErrDeg: 0,
      loFreqOffsetHz: 0,
    }));
    setSpectrumView('channel');
    setZoomAroundFc(false);
    setActiveStage('channel');
  };

  const handleToggleAutoAnalysis = (nextAuto: boolean) => {
    if (!nextAuto) {
      setInputParams((prev) => ({
        ...prev,
        fsHz: effectiveParams.fsHz,
        durationSec: effectiveParams.durationSec,
        windowType: effectiveParams.windowType,
      }));
    }
    setAutoAnalysis(nextAuto);
  };

  const handleReset = () => {
    stopAudioPlayback();
    if (audioData?.objectUrl) URL.revokeObjectURL(audioData.objectUrl);
    if (videoData?.objectUrl) URL.revokeObjectURL(videoData.objectUrl);
    setInputParams(createDefaultInputParams());
    setTxParams(createDefaultTxParams());
    setChannelParams(createDefaultChannelParams());
    setRxParams(createDefaultRxParams());
    setAutoAnalysis(true);
    setRealWorldFcHz('');
    setOneSidedSpec(true);
    setSpectrumView('modulated');
    setZoomAroundFc(true);
    setShowEnvelopeOverlay(true);
    setShowDemodErrorTrace(false);
    setAudioData(null);
    setVideoData(null);
    setMediaError(null);
    setActiveStage('tx');
    setResetNonce((n) => n + 1);
  };

  const handleSelectStage = (stage: ChainStage) => {
    setActiveStage(stage);
    const idMap: Record<ChainStage, string> = {
      source: 'section-input',
      tx: 'section-system',
      channel: 'section-channel',
      rx: 'section-rx',
      sink: 'section-displays',
    };
    const el = document.getElementById(idMap[stage]);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const activeSignal = useMemo(() => {
    if (effectiveParams.signalType === 'audio') {
      if (!audioData) return null;
      const previewLen = Math.min(
        audioData.samples.length,
        Math.floor(audioData.sampleRateHz * 0.1),
      );
      const samples = audioData.samples.subarray(0, previewLen);
      const tSec = new Float64Array(previewLen);
      for (let i = 0; i < previewLen; i++) tSec[i] = i / audioData.sampleRateHz;
      return {
        samples,
        tSec,
        fsHz: audioData.sampleRateHz,
        name: audioData.fileName,
        unit: 'V',
      };
    }
    if (effectiveParams.signalType === 'video') {
      return null;
    }
    return generateInputSignal(effectiveParams);
  }, [effectiveParams, audioData]);

  const wEstHz = useMemo(() => estimateInputBandwidthHz(effectiveParams), [effectiveParams]);

  // Run active modulator (all 6 schemes)
  const modResult = useMemo(() => {
    if (!activeSignal || simMode !== 'passband') return null;
    return modulateSignal(activeSignal.samples, activeSignal.fsHz, wEstHz, {
      ...txParams,
      fcHz: effectiveParams.fcHz,
    });
  }, [activeSignal, simMode, wEstHz, txParams, effectiveParams.fcHz]);

  const msgPowerWatt = useMemo(
    () => (activeSignal ? computeSignalStats(activeSignal.samples).totalPowerWatt : 0),
    [activeSignal],
  );

  // Run Section 3 Channel (Attenuation -> Optional LTI Filter -> Calibrated AWGN -> Rx Pre-BPF)
  const channelResult = useMemo(() => {
    if (modResult && activeSignal) {
      return applyChannel(modResult.samples, modResult.fsHz, channelParams, {
        scheme: modResult.scheme,
        fcHz: modResult.fcHz,
        wHz: wEstHz,
        ssbSideband: txParams.ssbSideband,
        vsbMainSideband: txParams.vsbMainSideband,
        vsbVestigeHz: txParams.vsbVestigeHz,
        kaEffectivePerV: modResult.metrics.kaEffectivePerV,
        messagePowerWatt: msgPowerWatt,
        muTheory: modResult.metrics.muTheory,
      });
    }
    if (activeSignal && simMode === 'baseband') {
      const audioBwHz = Math.min(activeSignal.fsHz * 0.45, 8000);
      return applyChannel(activeSignal.samples, activeSignal.fsHz, channelParams, {
        scheme: txParams.scheme,
        fcHz: effectiveParams.fcHz,
        wHz: audioBwHz,
        kaEffectivePerV: txParams.kaPerV,
        messagePowerWatt: msgPowerWatt,
        muTheory: txParams.targetMu,
        basebandOnly: true,
      });
    }
    return null;
  }, [
    modResult,
    activeSignal,
    simMode,
    channelParams,
    wEstHz,
    msgPowerWatt,
    effectiveParams.fcHz,
    txParams.scheme,
    txParams.ssbSideband,
    txParams.vsbMainSideband,
    txParams.vsbVestigeHz,
    txParams.kaPerV,
    txParams.targetMu,
  ]);

  // Run active Receiver (Rx) demodulator on post-channel signal (and noiseless reference when AWGN is active)
  const { demodResult, outputSnr } = useMemo(() => {
    if (!modResult || !activeSignal || !channelResult) {
      return { demodResult: null, outputSnr: null };
    }
    const rxMeta = {
      scheme: modResult.scheme,
      effectiveAcV: modResult.metrics.effectiveAcV * channelResult.metrics.attenuationGainLinear,
      kaEffectivePerV: modResult.metrics.kaEffectivePerV,
      muTheory: modResult.metrics.muTheory,
      overModulated: modResult.metrics.overModulated,
      ssbSideband: txParams.ssbSideband,
      vsbWithCarrier: txParams.vsbWithCarrier,
      vsbCarrierScale: txParams.vsbCarrierScale,
      messagePowerWatt: msgPowerWatt,
    };
    const res = demodulateSignal(
      channelResult.rxInputSamples,
      activeSignal.samples,
      modResult.fsHz,
      modResult.fcHz,
      wEstHz,
      rxParams,
      rxMeta,
    );

    if (!channelParams.awgnEnabled) {
      return { demodResult: res, outputSnr: null };
    }

    const cleanRes = demodulateSignal(
      channelResult.rxCleanSignalSamples,
      activeSignal.samples,
      modResult.fsHz,
      modResult.fcHz,
      wEstHz,
      rxParams,
      rxMeta,
    );
    const startFrac =
      rxParams.type === 'squaring_loop' || rxParams.type === 'costas_loop' ? 0.5 : 0.2;
    const snr = measureOutputSnr(
      res.recovered,
      cleanRes.recovered,
      channelResult.metrics.gammaBasebandLinear,
      channelResult.metrics.snrOutTheoryDb,
      startFrac,
    );
    return { demodResult: res, outputSnr: snr };
  }, [
    modResult,
    activeSignal,
    channelResult,
    channelParams.awgnEnabled,
    wEstHz,
    msgPowerWatt,
    rxParams,
    txParams.ssbSideband,
    txParams.vsbWithCarrier,
    txParams.vsbCarrierScale,
  ]);

  // Full-clip complex-envelope baseband pipeline for uploaded Audio files (up to 30 s, justified by F11)
  const audioChainResult = useMemo(() => {
    if (effectiveParams.signalType !== 'audio' || !audioData) return null;
    return processAudioBasebandChain(
      audioData.samples,
      audioData.sampleRateHz,
      { ...txParams, fcHz: effectiveParams.fcHz },
      channelParams,
      rxParams,
    );
  }, [effectiveParams.signalType, effectiveParams.fcHz, audioData, txParams, channelParams, rxParams]);

  const audioPreviewTms = useMemo(() => {
    if (!audioChainResult) return null;
    const tMs = new Float64Array(audioChainResult.previewTSec.length);
    for (let i = 0; i < tMs.length; i++) tMs[i] = audioChainResult.previewTSec[i] * 1000;
    return tMs;
  }, [audioChainResult]);

  const handlePlayAudio = (which: 'orig' | 'rec') => {
    stopAudioPlayback();
    const isAudioMode = Boolean(audioChainResult);
    const samples = isAudioMode
      ? which === 'orig'
        ? audioChainResult!.originalFull
        : audioChainResult!.recoveredFull
      : which === 'orig'
        ? activeSignal?.samples ?? null
        : demodResult?.recovered ?? channelResult?.rxInputSamples ?? null;
    const srcFs = isAudioMode ? audioChainResult!.workFsHz : activeSignal?.fsHz ?? 44100;
    if (!samples || samples.length === 0) return;

    const { pcm, fsHz } = prepareAudioBufferSamples(samples, srcFs, {
      repeatToMinSec: isAudioMode ? 0 : 1.5,
      maxSec: isAudioMode ? 30 : 15,
    });
    if (pcm.length === 0) return;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const buf = ctx.createBuffer(1, pcm.length, fsHz);
    buf.getChannelData(0).set(pcm);
    const node = ctx.createBufferSource();
    node.buffer = buf;
    node.connect(ctx.destination);
    node.onended = () => {
      audioNodeRef.current = null;
      setPlayingSource('none');
    };
    audioNodeRef.current = node;
    setPlayingSource(which);
    node.start();
  };

  const handleExportRecoveredWav = () => {
    const isAudioMode = Boolean(audioChainResult);
    const samples = isAudioMode
      ? audioChainResult!.recoveredFull
      : demodResult?.recovered ?? channelResult?.rxInputSamples ?? null;
    const srcFs = isAudioMode ? audioChainResult!.workFsHz : activeSignal?.fsHz ?? 44100;
    if (!samples || samples.length === 0) return;
    const { pcm, fsHz } = prepareAudioBufferSamples(samples, srcFs, {
      repeatToMinSec: isAudioMode ? 0 : 1.5,
      maxSec: isAudioMode ? 30 : 15,
    });
    const wavBuf = encodeWavMono16(pcm, fsHz);
    const blob = new Blob([wavBuf], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eceg3174_${txParams.scheme}_${rxParams.type}_recovered.wav`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Compute message analysis + cropped display window
  const signalAnalysis = useMemo(() => {
    if (!activeSignal) return null;
    const stats = computeSignalStats(activeSignal.samples);
    const spectrum = computeSpectrum(activeSignal.samples, activeSignal.fsHz, {
      windowType: effectiveParams.windowType,
      oneSided: oneSidedSpec,
      minFftSize: 32768,
      scaling: 'amplitude',
    });
    const peaks = findSpectralPeaks(spectrum, 4, 0.08, 12);

    const fPeriodHz =
      effectiveParams.signalType === 'two_tone'
        ? Math.min(effectiveParams.f1Hz, effectiveParams.f2Hz)
        : effectiveParams.signalType === 'audio'
          ? 25
          : effectiveParams.f1Hz;
    const displayDurationSec =
      simMode === 'passband'
        ? Math.min(effectiveParams.durationSec, 2.5 / Math.max(1, fPeriodHz))
        : activeSignal.samples.length / activeSignal.fsHz;
    const displayLen = Math.min(
      activeSignal.samples.length,
      Math.max(64, Math.floor(displayDurationSec * activeSignal.fsHz)),
    );

    const tMs = new Float64Array(displayLen);
    for (let i = 0; i < displayLen; i++) tMs[i] = activeSignal.tSec[i] * 1000;
    const msgDisplaySamples = activeSignal.samples.subarray(0, displayLen);

    const maxDisplayHz =
      effectiveParams.signalType === 'audio'
        ? Math.min(activeSignal.fsHz / 2, 12000)
        : Math.min(
            activeSignal.fsHz / 2,
            Math.max(5000, effectiveParams.f1Hz * 10, effectiveParams.f2Hz * 5),
          );

    const fKhzArr: number[] = [];
    const magArr: number[] = [];
    for (let i = 0; i < spectrum.fHz.length; i++) {
      const f = spectrum.fHz[i];
      if (Math.abs(f) <= maxDisplayHz) {
        fKhzArr.push(f / 1000);
        magArr.push(
          effectiveParams.spectrumScale === 'db' ? spectrum.magnitudeDb[i] : spectrum.magnitude[i],
        );
      }
    }

    const markers: PlotMarker[] = peaks
      .filter((p) => Math.abs(p.fHz) <= maxDisplayHz)
      .map((p) => ({
        axis: 'x',
        value: p.fHz / 1000,
        label: p.label,
        color: '#D97706',
      }));

    return {
      stats,
      spectrum,
      peaks,
      displayLen,
      tMs,
      msgDisplaySamples,
      fKhz: new Float64Array(fKhzArr),
      specY: new Float64Array(magArr),
      markers,
    };
  }, [
    activeSignal,
    simMode,
    effectiveParams.windowType,
    effectiveParams.spectrumScale,
    effectiveParams.signalType,
    effectiveParams.f1Hz,
    effectiveParams.f2Hz,
    effectiveParams.durationSec,
    oneSidedSpec,
  ]);

  // Compute modulated (or pre-BPF or post-channel) spectrum with markers at fc, fc +/- fm
  const modulatedAnalysis = useMemo(() => {
    if (!modResult || !signalAnalysis) return null;

    const viewingPreBpf = spectrumView === 'pre_bpf' && Boolean(modResult.preFilterSamples);
    const viewingChannel = spectrumView === 'channel' && Boolean(channelResult);
    const targetSamples = viewingPreBpf
      ? modResult.preFilterSamples!
      : viewingChannel
        ? channelResult!.rawReceivedSamples
        : modResult.samples;

    const spec = computeSpectrum(targetSamples, modResult.fsHz, {
      windowType: effectiveParams.windowType,
      oneSided: oneSidedSpec,
      minFftSize: 32768,
      scaling: 'amplitude',
    });

    const fcHz = modResult.fcHz;
    const nyquistHz = modResult.fsHz / 2;
    const halfSpanHz = Math.max(
      wEstHz * 2.5,
      txParams.scheme === 'vsb' ? (wEstHz + txParams.vsbVestigeHz) * 1.6 : 0,
      4 * effectiveParams.f1Hz,
      3500,
    );

    const fKhzArr: number[] = [];
    const magArr: number[] = [];
    const shouldZoom = zoomAroundFc && !viewingPreBpf;
    const preBpfLimitHz = Math.min(nyquistHz, fcHz * 3.2);

    for (let i = 0; i < spec.fHz.length; i++) {
      const f = spec.fHz[i];
      const inRange = viewingPreBpf
        ? oneSidedSpec
          ? f >= 0 && f <= preBpfLimitHz
          : Math.abs(f) <= preBpfLimitHz
        : !shouldZoom
          ? true
          : oneSidedSpec
            ? f >= Math.max(0, fcHz - halfSpanHz) && f <= Math.min(nyquistHz, fcHz + halfSpanHz)
            : Math.abs(f) <= Math.min(nyquistHz, fcHz + halfSpanHz);
      if (inRange) {
        fKhzArr.push(f / 1000);
        magArr.push(
          effectiveParams.spectrumScale === 'db' ? spec.magnitudeDb[i] : spec.magnitude[i],
        );
      }
    }

    const weightScale = oneSidedSpec ? 1 : 0.5;
    const markerSpecs: Array<{ fHz: number; tag: string; color: string }> = [
      { fHz: fcHz, tag: 'fc', color: '#1D4ED8' },
    ];

    if (viewingPreBpf) {
      if (2 * effectiveParams.f1Hz < nyquistHz) {
        markerSpecs.push({ fHz: 2 * effectiveParams.f1Hz, tag: '2fm', color: '#D97706' });
      }
      if (2 * fcHz < nyquistHz) {
        markerSpecs.push({ fHz: 2 * fcHz, tag: '2fc', color: '#DC2626' });
      }
      if (modResult.scheme === 'switching' && 3 * fcHz < nyquistHz) {
        markerSpecs.push({ fHz: 3 * fcHz, tag: '3fc', color: '#9333EA' });
      }
    } else {
      const tones =
        effectiveParams.signalType === 'two_tone'
          ? [
              { f: effectiveParams.f1Hz, name: 'f1' },
              { f: effectiveParams.f2Hz, name: 'f2' },
            ]
          : [{ f: effectiveParams.f1Hz, name: 'fm' }];

      for (const tone of tones) {
        if (fcHz - tone.f > 0) {
          markerSpecs.push({ fHz: fcHz - tone.f, tag: `fc-${tone.name}`, color: '#7C3AED' });
        }
        if (fcHz + tone.f < nyquistHz) {
          markerSpecs.push({ fHz: fcHz + tone.f, tag: `fc+${tone.name}`, color: '#0D9488' });
        }
      }
    }

    const markers: PlotMarker[] = [];
    for (const ms of markerSpecs) {
      const ampOneSided = measureToneAmplitudeAtFreq(targetSamples, modResult.fsHz, ms.fHz);
      const dispVal = ampOneSided * weightScale;
      const inPlot = viewingPreBpf
        ? ms.fHz <= preBpfLimitHz
        : !shouldZoom
          ? true
          : oneSidedSpec
            ? ms.fHz >= Math.max(0, fcHz - halfSpanHz) && ms.fHz <= Math.min(nyquistHz, fcHz + halfSpanHz)
            : ms.fHz <= Math.min(nyquistHz, fcHz + halfSpanHz);
      if (!inPlot) continue;

      markers.push({
        axis: 'x',
        value: ms.fHz / 1000,
        label: `${ms.tag} (${dispVal.toFixed(2)} V)`,
        color: ms.color,
      });

      if (!oneSidedSpec) {
        markers.push({
          axis: 'x',
          value: -ms.fHz / 1000,
          label: `-${ms.tag}`,
          color: ms.color,
        });
      }
    }

    // Measure actual primary-tone carrier, USB, and LSB amplitudes for PhasorPlot Panel 2
    const carrAmpMeas = measureToneAmplitudeAtFreq(modResult.samples, modResult.fsHz, fcHz);
    const usbAmpMeas = measureToneAmplitudeAtFreq(
      modResult.samples,
      modResult.fsHz,
      fcHz + effectiveParams.f1Hz,
    );
    const lsbAmpMeas = measureToneAmplitudeAtFreq(
      modResult.samples,
      modResult.fsHz,
      Math.max(1, fcHz - effectiveParams.f1Hz),
    );

    const nDisp = signalAnalysis.displayLen;
    return {
      spec,
      viewingPreBpf,
      viewingChannel,
      fKhz: new Float64Array(fKhzArr),
      specY: new Float64Array(magArr),
      markers,
      carrAmpMeas,
      usbAmpMeas,
      lsbAmpMeas,
      sDisp: modResult.samples.subarray(0, nDisp),
      envPosDisp: modResult.actualEnvelope.subarray(0, nDisp),
      envNegDisp: (() => {
        const out = new Float64Array(nDisp);
        for (let i = 0; i < nDisp; i++) out[i] = -modResult.actualEnvelope[i];
        return out;
      })(),
      signedEnvDisp: modResult.signedEnvelope.subarray(0, nDisp),
    };
  }, [
    modResult,
    channelResult,
    signalAnalysis,
    spectrumView,
    effectiveParams.windowType,
    effectiveParams.spectrumScale,
    effectiveParams.signalType,
    effectiveParams.f1Hz,
    effectiveParams.f2Hz,
    txParams.scheme,
    txParams.vsbVestigeHz,
    wEstHz,
    oneSidedSpec,
    zoomAroundFc,
  ]);

  // VSB complementary symmetry visualization data: H(fc + f), H(fc - f), and Sum === 1 across [-W, +W]
  const vsbFilterPlot = useMemo(() => {
    if (txParams.scheme !== 'vsb' || !modResult) return null;
    const spanHz = Math.max(wEstHz, txParams.vsbVestigeHz * 1.4, 1500);
    const pts = 241;
    const fOffKhz = new Float64Array(pts);
    const hPlus = new Float64Array(pts);
    const hMinus = new Float64Array(pts);
    const hSum = new Float64Array(pts);

    for (let i = 0; i < pts; i++) {
      const f = -spanHz + (2 * spanHz * i) / (pts - 1);
      fOffKhz[i] = f / 1000;
      const hp = evaluateVsbFilter(
        modResult.fcHz + f,
        modResult.fcHz,
        txParams.vsbVestigeHz,
        txParams.vsbMainSideband,
        txParams.vsbRollOffShape,
      );
      const hm = evaluateVsbFilter(
        modResult.fcHz - f,
        modResult.fcHz,
        txParams.vsbVestigeHz,
        txParams.vsbMainSideband,
        txParams.vsbRollOffShape,
      );
      hPlus[i] = hp;
      hMinus[i] = hm;
      hSum[i] = hp + hm;
    }

    const markers: PlotMarker[] = [
      { axis: 'x', value: -txParams.vsbVestigeHz / 1000, label: '-fv', color: '#7C3AED' },
      { axis: 'x', value: 0, label: '0 (fc)', color: '#1D4ED8' },
      { axis: 'x', value: txParams.vsbVestigeHz / 1000, label: '+fv', color: '#0D9488' },
    ];
    return { fOffKhz, hPlus, hMinus, hSum, markers };
  }, [
    txParams.scheme,
    txParams.vsbVestigeHz,
    txParams.vsbMainSideband,
    txParams.vsbRollOffShape,
    modResult,
    wEstHz,
  ]);

  // Demodulated time-domain comparison, loop lock trajectory, and demodulated spectrum
  const demodAnalysis = useMemo(() => {
    if (!demodResult || !activeSignal || !signalAnalysis) return null;

    const nTotal = demodResult.recovered.length;
    const nDisp = signalAnalysis.displayLen;
    const isLoop =
      demodResult.type === 'squaring_loop' || demodResult.type === 'costas_loop';
    // For loops, show steady-state tail window so students see locked +m or -m clearly
    const startIdx = isLoop ? Math.max(0, nTotal - nDisp) : 0;
    const endIdx = Math.min(nTotal, startIdx + nDisp);
    const sliceLen = endIdx - startIdx;

    const tMs = new Float64Array(sliceLen);
    for (let i = 0; i < sliceLen; i++) {
      tMs[i] = activeSignal.tSec[startIdx + i] * 1000;
    }
    const origSlice = activeSignal.samples.subarray(startIdx, endIdx);
    const recSlice = demodResult.recovered.subarray(startIdx, endIdx);
    const errSlice = demodResult.errorWaveform.subarray(startIdx, endIdx);

    // Full-duration downsampled phase lock trace for Squaring / Costas loops
    let loopPlot: {
      tFullMs: Float64Array;
      phaseErrDeg: Float64Array;
      vcoPhaseDeg: Float64Array;
    } | null = null;
    if (demodResult.loopErrorTrajectoryDeg && demodResult.loopPhaseTrajectoryDeg) {
      const stride = Math.max(1, Math.floor(nTotal / 800));
      const pts = Math.ceil(nTotal / stride);
      const tFullMs = new Float64Array(pts);
      const phaseErrDeg = new Float64Array(pts);
      const vcoPhaseDeg = new Float64Array(pts);
      for (let p = 0; p < pts; p++) {
        const idx = Math.min(nTotal - 1, p * stride);
        tFullMs[p] = activeSignal.tSec[idx] * 1000;
        phaseErrDeg[p] = demodResult.loopErrorTrajectoryDeg[idx];
        vcoPhaseDeg[p] = demodResult.loopPhaseTrajectoryDeg[idx];
      }
      loopPlot = { tFullMs, phaseErrDeg, vcoPhaseDeg };
    }

    // Demodulated baseband spectrum (using steady-state second half for loops, full record for envelope/coherent)
    const specInput = isLoop
      ? demodResult.recovered.subarray(Math.floor(nTotal * 0.5))
      : demodResult.recovered;
    const spec = computeSpectrum(specInput, demodResult.fsHz, {
      windowType: effectiveParams.windowType,
      oneSided: oneSidedSpec,
      minFftSize: 32768,
      scaling: 'amplitude',
    });
    const maxDisplayHz = Math.min(
      demodResult.fsHz / 2,
      Math.max(5000, effectiveParams.f1Hz * 10, effectiveParams.f2Hz * 5),
    );
    const fKhzArr: number[] = [];
    const magArr: number[] = [];
    for (let i = 0; i < spec.fHz.length; i++) {
      const f = spec.fHz[i];
      if (Math.abs(f) <= maxDisplayHz) {
        fKhzArr.push(f / 1000);
        magArr.push(
          effectiveParams.spectrumScale === 'db' ? spec.magnitudeDb[i] : spec.magnitude[i],
        );
      }
    }
    const peaks = findSpectralPeaks(spec, 4, 0.08, 12);
    const markers: PlotMarker[] = peaks
      .filter((p) => Math.abs(p.fHz) <= maxDisplayHz)
      .map((p) => ({
        axis: 'x',
        value: p.fHz / 1000,
        label: p.label,
        color: '#2563EB',
      }));

    return {
      isLoop,
      tMs,
      origSlice,
      recSlice,
      errSlice,
      loopPlot,
      spec,
      fKhz: new Float64Array(fKhzArr),
      specY: new Float64Array(magArr),
      markers,
    };
  }, [
    demodResult,
    activeSignal,
    signalAnalysis,
    effectiveParams.windowType,
    effectiveParams.spectrumScale,
    effectiveParams.f1Hz,
    effectiveParams.f2Hz,
    oneSidedSpec,
  ]);

  // Active runtime assumption warnings
  const warnings = useMemo<WarningItem[]>(() => {
    const list = evaluateInputWarnings(effectiveParams, mediaError);

    if (simMode === 'passband') {
      const passbandMaxHz = effectiveParams.fcHz + wEstHz;
      if (passbandMaxHz >= effectiveParams.fsHz / 2) {
        list.unshift({
          id: 'aliasing-passband',
          severity: 'error',
          code: 'ALIASING',
          title: `Passband aliasing: fc + W (${(passbandMaxHz / 1000).toFixed(1)} kHz) >= fs/2 (${(effectiveParams.fsHz / 2000).toFixed(1)} kHz)`,
          detail:
            'Turn Auto Analysis ON or increase sampling rate fs above 2*(fc + W) (recommended >= 8*fc).',
        });
      }
    }

    if (modResult?.metrics.overModulated) {
      list.push({
        id: 'am-overmod',
        severity: 'warning',
        code: 'OVERMOD',
        title: `Over-modulation detected: mu = ${modResult.metrics.muTheory.toFixed(2)} > 1`,
        detail: `Signed envelope drops to ${modResult.metrics.minSignedEnvelopeV.toFixed(2)} V (< 0), causing 180 deg phase reversals and envelope-detector distortion.`,
      });
    }

    if (modResult?.scheme === 'square_law' && modResult.metrics.nonlinearOverlapWarning) {
      list.push({
        id: 'sq-overlap',
        severity: 'warning',
        code: 'SQ-OVERLAP',
        title: `Square-law separation violated: fc <= 3W (${((3 * wEstHz) / 1000).toFixed(1)} kHz)`,
        detail: 'Baseband m^2(t) term extends to 2W and overlaps the lower AM sideband (fc - W).',
      });
    }

    if (modResult?.scheme === 'switching' && modResult.metrics.nonlinearOverlapWarning) {
      list.push({
        id: 'sw-overlap',
        severity: 'warning',
        code: 'SW-OVERLAP',
        title: `Switching modulator separation violated: fc <= 2W (${((2 * wEstHz) / 1000).toFixed(1)} kHz)`,
        detail: 'Baseband m(t) overlaps the lower AM sideband (fc - W); increase fc > 2W.',
      });
    }

    if (
      modResult?.scheme === 'ssb' &&
      txParams.ssbMethod === 'hilbert' &&
      (Math.abs(txParams.ssbPhaseErrDeg) > 1e-6 || Math.abs(txParams.ssbGainErrDb) > 1e-6)
    ) {
      list.push({
        id: 'ssb-imperf',
        severity: 'note',
        code: 'SSB-IMPERF',
        title: `SSB phase/gain imbalance active (phase ${txParams.ssbPhaseErrDeg.toFixed(1)} deg, gain ${txParams.ssbGainErrDb.toFixed(2)} dB)`,
        detail: `Unwanted sideband leaks into spectrum. Measured IRR = ${modResult.metrics.ssbIrrMeasuredDb?.toFixed(2) ?? '—'} dB (theory ${modResult.metrics.ssbIrrTheoryDb?.toFixed(2) ?? '—'} dB).`,
      });
    }

    if (demodResult) {
      const dm = demodResult.metrics;
      if (dm.suppressedCarrierEnvelopeWarning) {
        list.push({
          id: 'env-sc-incompat',
          severity: 'warning',
          code: 'ENV-SC',
          title: `Envelope detector incompatible with suppressed-carrier ${txParams.scheme.toUpperCase()}`,
          detail:
            'Without a strong carrier, the envelope tracks abs(m(t)) instead of m(t), causing severe rectification distortion. Switch Receiver to Coherent, Squaring Loop, or Costas Loop.',
        });
      }
      if (dm.rcTooSmallWarning && dm.envelopeBounds) {
        list.push({
          id: 'env-rc-ripple',
          severity: 'warning',
          code: 'RC-RIPPLE',
          title: `Envelope RC (${dm.rcUsedUs?.toFixed(1)} us) < 10/fc (${dm.envelopeBounds.rcMinRippleUs.toFixed(1)} us)`,
          detail:
            'RC time constant is too small relative to carrier period 1/fc, causing excessive carrier ripple in the demodulated output.',
        });
      }
      if (dm.diagonalClippingWarning && dm.envelopeBounds) {
        list.push({
          id: 'env-rc-diag',
          severity: 'warning',
          code: 'RC-DIAG-CLIP',
          title: `Diagonal clipping: Envelope RC (${dm.rcUsedUs?.toFixed(1)} us) > RC_max (${dm.envelopeBounds.rcMaxDiagUs?.toFixed(1) ?? '—'} us)`,
          detail:
            'Capacitor discharges slower than the downward envelope slope, clipping the falling edge of m(t). Reduce RC or enable Auto RC.',
        });
      }
      if (dm.quadratureNullWarning) {
        list.push({
          id: 'rx-quad-null',
          severity: 'warning',
          code: 'QUAD-NULL',
          title: `Quadrature Null Effect active (LO phase error phi = ${rxParams.loPhaseErrDeg.toFixed(1)} deg)`,
          detail:
            'Coherent demodulator output scales as cos(phi); near +/-90 deg the desired message vanishes completely.',
        });
      }
      if (dm.loopSchemeWarning) {
        list.push({
          id: 'rx-loop-scheme',
          severity: 'warning',
          code: 'LOOP-SCHEME',
          title: `${DEMOD_LABELS[demodResult.type]} requires symmetric sidebands (DSB-SC / AM)`,
          detail:
            'SSB and VSB-SC lack symmetric conjugate sidebands around fc, so squaring/Costas carrier recovery cannot extract a clean 2*fc or I*Q phase reference.',
        });
      }
    }

    if (channelParams.awgnEnabled && channelResult) {
      const isAmMod =
        txParams.scheme === 'am' ||
        txParams.scheme === 'square_law' ||
        txParams.scheme === 'switching';
      if (isAmMod && rxParams.type === 'envelope' && channelResult.metrics.snrPreMeasuredDb < 10) {
        list.push({
          id: 'am-env-threshold',
          severity: 'warning',
          code: 'AM-THRESH',
          title: `AM Envelope Detector below threshold (SNR_pre = ${channelResult.metrics.snrPreMeasuredDb.toFixed(1)} dB < 10 dB)`,
          detail:
            'Output SNR collapses sharply below the high-SNR linear curve F_AM = mu^2/(2+mu^2) due to noise-envelope capture. Switch Receiver to Coherent detection or raise SNR_pre.',
        });
      }
      if (txParams.scheme === 'ssb') {
        list.push({
          id: 'ssb-snr-note',
          severity: 'note',
          code: 'WARN-SSB-SNR',
          title: 'SSB vs DSB-SC noise comparison (F = 1 for both)',
          detail:
            'At equal received power P_R and noise PSD N0, SSB has +3 dB higher pre-detection SNR (B_T = W vs 2W) but identical post-detection SNR_out = P_R/(N0*W).',
        });
      }
    }

    if (audioChainResult && rxParams.type === 'envelope') {
      list.push({
        id: 'baseband-env-note',
        severity: 'note',
        code: 'WARN-BASEBAND-ENV',
        title: 'Baseband audio envelope mode: computes abs(complex envelope) minus DC',
        detail:
          'Complex-envelope baseband mode processes full clips up to 30 s cleanly (F11). Diode + RC carrier ripple and diagonal clipping are observable in passband mode only.',
      });
      if (audioChainResult.overModulated) {
        list.push({
          id: 'audio-overmod',
          severity: 'warning',
          code: 'OVERMOD',
          title: `Audio AM over-modulation active (mu = ${audioChainResult.muTheory.toFixed(2)} > 1)`,
          detail:
            'Complex envelope crosses zero on negative peaks, causing audible phase-reversal distortion in envelope detection. Lower mu <= 1 or use Coherent detection.',
        });
      }
    }

    return list;
  }, [
    effectiveParams,
    mediaError,
    simMode,
    wEstHz,
    modResult,
    demodResult,
    channelResult,
    audioChainResult,
    channelParams.awgnEnabled,
    txParams.scheme,
    txParams.ssbMethod,
    txParams.ssbPhaseErrDeg,
    txParams.ssbGainErrDb,
    rxParams.type,
    rxParams.loPhaseErrDeg,
  ]);

  const theoryPower = useMemo(
    () => computeTheoreticalInputPower(effectiveParams),
    [effectiveParams],
  );

  const powerDiffText = useMemo(() => {
    if (!signalAnalysis || theoryPower.powerWatt === null) return '—';
    return formatDiffPct(signalAnalysis.stats.totalPowerWatt, theoryPower.powerWatt, 'W', 4);
  }, [signalAnalysis, theoryPower]);

  const txSchemeLabel =
    txParams.scheme === 'ssb'
      ? `SSB-${txParams.ssbSideband.toUpperCase()} (${txParams.ssbMethod === 'hilbert' ? 'Hilbert' : 'Filter'})`
      : txParams.scheme === 'vsb'
        ? `VSB-${txParams.vsbMainSideband.toUpperCase()}${txParams.vsbWithCarrier ? '+C' : ''}`
        : SCHEME_LABELS[txParams.scheme];

  const txMetric = modResult
    ? txParams.scheme === 'am' || txParams.scheme === 'square_law' || txParams.scheme === 'switching'
      ? `fc=${(effectiveParams.fcHz / 1000).toFixed(1)} kHz · mu=${modResult.metrics.muTheory.toFixed(2)}`
      : txParams.scheme === 'ssb'
        ? `fc=${(effectiveParams.fcHz / 1000).toFixed(1)} kHz · BT=${(modResult.metrics.btTheoryHz / 1000).toFixed(1)} kHz`
        : txParams.scheme === 'vsb'
          ? `fc=${(effectiveParams.fcHz / 1000).toFixed(1)} kHz · fv=${(txParams.vsbVestigeHz / 1000).toFixed(2)} kHz`
          : `fc=${(effectiveParams.fcHz / 1000).toFixed(1)} kHz · eta=${modResult.metrics.etaMeasuredPct.toFixed(1)}%`
    : `fc=${(effectiveParams.fcHz / 1000).toFixed(1)} kHz`;

  const rxLabel = DEMOD_LABELS[rxParams.type];
  const rxMetric = demodResult
    ? rxParams.type === 'envelope'
      ? `RC=${demodResult.metrics.rcUsedUs?.toFixed(0) ?? '—'} us · err=${demodResult.metrics.rmsErrorPct.toFixed(1)}%`
      : rxParams.type === 'coherent'
        ? `phi=${rxParams.loPhaseErrDeg.toFixed(0)} deg · gain=${demodResult.metrics.amplitudeGainRatio.toFixed(2)}`
        : demodResult.metrics.loopLocked
          ? `${demodResult.metrics.loopInverted180 ? '180 deg' : '0 deg'} lock · r=${demodResult.metrics.correlation.toFixed(3)}`
          : `err=${demodResult.metrics.loopFinalErrorDeg?.toFixed(1) ?? '—'} deg`
    : audioChainResult
      ? `Baseband · err=${audioChainResult.rmsErrorPct.toFixed(1)}% · r=${audioChainResult.correlation.toFixed(3)}`
      : 'Ready';

  const channelLabel =
    channelParams.ltiType === 'echo'
      ? `Echo (a=${channelParams.echoGain.toFixed(1)})${channelParams.awgnEnabled ? ' + AWGN' : ''}`
      : channelParams.ltiType === 'rc_lpf'
        ? `RC LPF${channelParams.awgnEnabled ? ' + AWGN' : ''}`
        : channelParams.ltiType === 'bpf'
          ? `Channel BPF${channelParams.awgnEnabled ? ' + AWGN' : ''}`
          : channelParams.awgnEnabled
            ? 'AWGN Channel'
            : channelParams.attenuationDb > 0
              ? 'Attenuating Wire'
              : 'Ideal Wire';

  const channelMetric =
    channelParams.awgnEnabled && (audioChainResult || channelResult)
      ? `SNR_pre=${(audioChainResult ? audioChainResult.snrPreMeasuredDb : channelResult!.metrics.snrPreMeasuredDb).toFixed(1)} dB · L=${channelParams.attenuationDb.toFixed(0)} dB`
      : channelParams.attenuationDb > 0
        ? `L=${channelParams.attenuationDb.toFixed(1)} dB · Noiseless`
        : channelParams.ltiType === 'echo'
          ? `T0=${channelParams.echoDelayUs} us · a=${channelParams.echoGain.toFixed(2)}`
          : 'L=0 dB · Noiseless';

  const hasPreBpf = Boolean(modResult?.preFilterSamples);
  const isAmFamily =
    modResult?.scheme === 'am' ||
    modResult?.scheme === 'square_law' ||
    modResult?.scheme === 'switching';

  const modulatedTimeSeries = useMemo<PlotSeries[]>(() => {
    if (!modulatedAnalysis || !signalAnalysis || !modResult) return [];
    const series: PlotSeries[] = [
      {
        label: 's(t)',
        x: signalAnalysis.tMs,
        y: modulatedAnalysis.sDisp,
        color: '#1D4ED8',
        lineWidth: 1.15,
      },
    ];
    if (showEnvelopeOverlay) {
      series.push(
        {
          label: '+abs(env)',
          x: signalAnalysis.tMs,
          y: modulatedAnalysis.envPosDisp,
          color: '#D97706',
          lineWidth: 1.8,
        },
        {
          label: '-abs(env)',
          x: signalAnalysis.tMs,
          y: modulatedAnalysis.envNegDisp,
          color: '#D97706',
          lineWidth: 1.5,
        },
      );
      if (modResult.metrics.overModulated || modResult.scheme === 'dsb_sc') {
        series.push({
          label: 'Signed env',
          x: signalAnalysis.tMs,
          y: modulatedAnalysis.signedEnvDisp,
          color: '#DC2626',
          lineWidth: 1.5,
          dashed: true,
        });
      }
    }
    return series;
  }, [modulatedAnalysis, signalAnalysis, modResult, showEnvelopeOverlay]);

  const showModSpectrum =
    (spectrumView === 'modulated' || spectrumView === 'pre_bpf' || spectrumView === 'channel') &&
    Boolean(modulatedAnalysis);

  const channelIsActive =
    channelParams.awgnEnabled ||
    channelParams.attenuationDb > 0 ||
    channelParams.ltiType !== 'none';

  return (
    <div id="top" className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onReset={handleReset}
        onOpenHelp={() => setHelpOpen(true)}
      />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-4 space-y-4">
        {activeTab === 'modulation' && (
          <>
            <BlockDiagram
              inputParams={effectiveParams}
              simMode={simMode}
              activeStage={activeStage}
              onSelectStage={handleSelectStage}
              warningCount={warnings.length}
              hasModulator={hasModulator}
              realWorldFcHz={realWorldFcHz}
              txSchemeLabel={txSchemeLabel}
              txMetric={txMetric}
              channelLabel={channelLabel}
              channelMetric={channelMetric}
              rxLabel={rxLabel}
              rxMetric={rxMetric}
            />

            <WarnBanner warnings={warnings} />

            {/* Four-section workbench: Left controls (Input, System Tx/Rx, Channel) | Right Displays */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left control column */}
              <div className="lg:col-span-4 space-y-4">
                <InputPanel
                  params={inputParams}
                  effectiveParams={effectiveParams}
                  autoAnalysis={autoAnalysis}
                  onToggleAutoAnalysis={handleToggleAutoAnalysis}
                  onChange={handleParamChange}
                  audioData={audioData}
                  onAudioLoaded={setAudioData}
                  videoData={videoData}
                  onVideoLoaded={setVideoData}
                  onMediaError={setMediaError}
                  showCarrierControls={hasModulator}
                  realWorldFcHz={realWorldFcHz}
                  onChangeRealWorldFcHz={setRealWorldFcHz}
                />

                <TxPanel
                  params={{ ...txParams, fcHz: effectiveParams.fcHz }}
                  metrics={modResult ? modResult.metrics : null}
                  wEstHz={wEstHz}
                  onChange={handleTxParamChange}
                  onLoadPresetA4={handleLoadPresetA4}
                  onLoadPresetA5={handleLoadPresetA5}
                  onLoadPresetSsbErr={handleLoadPresetSsbErr}
                  onLoadPresetVsb={handleLoadPresetVsb}
                />

                <RxPanel
                  params={rxParams}
                  metrics={demodResult ? demodResult.metrics : null}
                  txScheme={txParams.scheme}
                  fcHz={effectiveParams.fcHz}
                  wEstHz={wEstHz}
                  onChange={handleRxParamChange}
                  onLoadPresetA7={handleLoadPresetA7}
                  onLoadPresetA9Null={handleLoadPresetA9Null}
                  onLoadPresetA10Squaring={handleLoadPresetA10Squaring}
                  onLoadPresetA10Costas={handleLoadPresetA10Costas}
                />

                {/* Section 3: Channel (Chunk 5) */}
                <div id="section-channel">
                  <ChannelPanel
                    channelParams={channelParams}
                    channelResult={channelResult}
                    scheme={txParams.scheme}
                    fcHz={effectiveParams.fcHz}
                    realWorldFcHz={realWorldFcHz}
                    btHz={channelResult?.metrics.preBpfBandwidthHz ?? 2 * wEstHz}
                    isEnvelopeDetector={rxParams.type === 'envelope'}
                    onChange={handleChannelParamChange}
                    onPresetN7Dsb={handlePresetN7Dsb}
                    onPresetN7Ssb={handlePresetN7Ssb}
                    onPresetN9Threshold={handlePresetN9Threshold}
                    onPresetEcho={handlePresetEcho}
                  />
                </div>
              </div>

              {/* Right Displays column */}
              <section
                id="section-displays"
                aria-labelledby="displays-section-heading"
                className="lg:col-span-8 space-y-4"
              >
                <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 id="displays-section-heading" className="text-sm font-semibold text-slate-900">
                      4. Displays &amp; Measured Readouts
                    </h2>
                    <p className="text-xs text-slate-500">
                      Time waveforms, envelope, spectrum markers, phasor I-Q, SNR &amp; theory comparison
                    </p>
                  </div>

                  {/* Spectrum controls */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {modulatedAnalysis && (
                      <div className="flex flex-wrap items-center border border-slate-200 rounded-md p-0.5 bg-slate-50">
                        <button
                          type="button"
                          onClick={() => setSpectrumView('modulated')}
                          className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                            spectrumView === 'modulated'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Modulated s(t)
                        </button>
                        {hasPreBpf && (
                          <button
                            type="button"
                            onClick={() => setSpectrumView('pre_bpf')}
                            className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                              spectrumView === 'pre_bpf'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Pre-BPF v2(t)
                          </button>
                        )}
                        {channelResult && (
                          <button
                            type="button"
                            onClick={() => setSpectrumView('channel')}
                            className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                              spectrumView === 'channel'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Channel r(t)
                          </button>
                        )}
                        {demodAnalysis && (
                          <button
                            type="button"
                            onClick={() => setSpectrumView('demodulated')}
                            className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                              spectrumView === 'demodulated'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Demod m_hat(t)
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSpectrumView('message')}
                          className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                            spectrumView === 'message'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Message m(t)
                        </button>
                      </div>
                    )}

                    <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50">
                      <button
                        type="button"
                        onClick={() => handleParamChange({ spectrumScale: 'linear' })}
                        className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                          effectiveParams.spectrumScale === 'linear'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Linear (V)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleParamChange({ spectrumScale: 'db' })}
                        className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                          effectiveParams.spectrumScale === 'db'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Log (dB)
                      </button>
                    </div>

                    <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50">
                      <button
                        type="button"
                        onClick={() => setOneSidedSpec(true)}
                        className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                          oneSidedSpec
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        One-sided
                      </button>
                      <button
                        type="button"
                        onClick={() => setOneSidedSpec(false)}
                        className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                          !oneSidedSpec
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Two-sided
                      </button>
                    </div>
                  </div>
                </div>

                {signalAnalysis ? (
                  <>
                    {/* Baseband message m(t) */}
                    <PlotCanvas
                      testId="plot-input-time"
                      title="Baseband Message m(t) — Time Domain"
                      subtitle={`fs = ${(activeSignal!.fsHz / 1000).toFixed(1)} kHz · N_total = ${activeSignal!.samples.length.toLocaleString()} (${autoAnalysis ? 'Auto' : 'Manual'}) · Showing first ${signalAnalysis.tMs[signalAnalysis.tMs.length - 1]?.toFixed(2) ?? '0'} ms`}
                      xLabel="Time (ms)"
                      yLabel="Amplitude (V)"
                      series={[
                        {
                          label: activeSignal!.name,
                          x: signalAnalysis.tMs,
                          y: signalAnalysis.msgDisplaySamples,
                          color: '#0D9488',
                          lineWidth: 1.75,
                        },
                      ]}
                      heightPx={190}
                    />

                    {/* Modulated passband s(t) with envelope overlay */}
                    {modResult && modulatedAnalysis && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-end px-1">
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={showEnvelopeOverlay}
                              onChange={(e) => setShowEnvelopeOverlay(e.target.checked)}
                              className="accent-blue-600"
                            />
                            <span>Show envelope overlay</span>
                          </label>
                        </div>
                        <PlotCanvas
                          testId="plot-modulated-time"
                          title={`Modulated Signal s(t) — ${txSchemeLabel}`}
                          subtitle={`fc = ${(modResult.fcHz / 1000).toFixed(1)} kHz · Eff Ac = ${modResult.metrics.effectiveAcV.toFixed(2)} V${isAmFamily ? ` · mu = ${modResult.metrics.muTheory.toFixed(2)} · ka = ${modResult.metrics.kaEffectivePerV.toFixed(3)} V^-1` : ''}`}
                          xLabel="Time (ms)"
                          yLabel="Amplitude (V)"
                          series={modulatedTimeSeries}
                          heightPx={240}
                        />
                      </div>
                    )}

                    {/* Spectrum plot: Modulated s(t) / Pre-BPF v2(t) / Channel r(t) / Message m(t) */}
                    {showModSpectrum && modulatedAnalysis ? (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-1 text-xs text-slate-600">
                          <span>
                            {modulatedAnalysis.viewingPreBpf
                              ? 'Unfiltered nonlinear output v2(t) before BPF (shows baseband, 2fm, fc, 2fc/3fc)'
                              : modulatedAnalysis.viewingChannel
                                ? `Post-channel received signal r(t) before Rx BPF (${channelLabel})`
                                : oneSidedSpec
                                  ? 'Y-axis: One-sided peak amplitude (V)'
                                  : 'Y-axis: Two-sided Fourier line weight (V) (= 1/2 of one-sided peak)'}
                          </span>
                          {!modulatedAnalysis.viewingPreBpf && (
                            <button
                              type="button"
                              onClick={() => setZoomAroundFc((z) => !z)}
                              className="text-blue-600 hover:text-blue-800 font-medium underline underline-offset-2"
                            >
                              {zoomAroundFc ? 'Show full Nyquist band' : 'Zoom around fc'}
                            </button>
                          )}
                        </div>
                        <PlotCanvas
                          testId="plot-modulated-spectrum"
                          title={
                            modulatedAnalysis.viewingPreBpf
                              ? `Pre-BPF Nonlinear Spectrum v2(t) — ${txSchemeLabel}`
                              : modulatedAnalysis.viewingChannel
                                ? `Received Channel Spectrum r(t) — ${channelLabel}`
                                : `Spectrum of modulated signal s(t) — ${txSchemeLabel}`
                          }
                          subtitle={`${oneSidedSpec ? 'One-sided peak amplitude' : 'Two-sided Fourier line weight'} · N_FFT = ${modulatedAnalysis.spec.nFft} · df = ${modulatedAnalysis.spec.dfHz.toFixed(1)} Hz · Window: ${effectiveParams.windowType}`}
                          xLabel="Frequency (kHz)"
                          yLabel={
                            effectiveParams.spectrumScale === 'db'
                              ? 'Magnitude (dB)'
                              : oneSidedSpec
                                ? 'One-sided Peak (V)'
                                : 'Two-sided Weight (V)'
                          }
                          series={[
                            {
                              label: modulatedAnalysis.viewingPreBpf
                                ? 'abs V2(f) pre-BPF'
                                : modulatedAnalysis.viewingChannel
                                  ? 'abs R(f) received'
                                  : oneSidedSpec
                                    ? 'abs S(f) (1-sided)'
                                    : 'abs S(f) (2-sided)',
                              x: modulatedAnalysis.fKhz,
                              y: modulatedAnalysis.specY,
                              color: modulatedAnalysis.viewingPreBpf
                                ? '#D97706'
                                : modulatedAnalysis.viewingChannel
                                  ? '#7C3AED'
                                  : '#1D4ED8',
                              lineWidth: 1.6,
                            },
                          ]}
                          markers={modulatedAnalysis.markers}
                          yRange={effectiveParams.spectrumScale === 'db' ? [-90, 25] : undefined}
                          heightPx={255}
                        />
                      </div>
                    ) : spectrumView === 'demodulated' && demodAnalysis ? (
                      <PlotCanvas
                        testId="plot-demod-spectrum"
                        title={`Spectrum of demodulated output m_hat(t) — ${rxLabel}`}
                        subtitle={`${oneSidedSpec ? 'One-sided peak amplitude' : 'Two-sided Fourier line weight'} · N_FFT = ${demodAnalysis.spec.nFft} · df = ${demodAnalysis.spec.dfHz.toFixed(1)} Hz · Window: ${effectiveParams.windowType}`}
                        xLabel="Frequency (kHz)"
                        yLabel={
                          effectiveParams.spectrumScale === 'db'
                            ? 'Magnitude (dB)'
                            : oneSidedSpec
                              ? 'One-sided Peak (V)'
                              : 'Two-sided Weight (V)'
                        }
                        series={[
                          {
                            label: oneSidedSpec
                              ? 'abs M_hat(f) (1-sided)'
                              : 'abs M_hat(f) (2-sided)',
                            x: demodAnalysis.fKhz,
                            y: demodAnalysis.specY,
                            color: '#2563EB',
                            lineWidth: 1.6,
                          },
                        ]}
                        markers={demodAnalysis.markers}
                        yRange={effectiveParams.spectrumScale === 'db' ? [-90, 20] : undefined}
                        heightPx={235}
                      />
                    ) : (
                      <PlotCanvas
                        testId="plot-input-spectrum"
                        title="Spectrum of message m(t)"
                        subtitle={`${oneSidedSpec ? 'One-sided peak amplitude' : 'Two-sided Fourier line weight'} · N_FFT = ${signalAnalysis.spectrum.nFft} · df = ${signalAnalysis.spectrum.dfHz.toFixed(1)} Hz · Window: ${effectiveParams.windowType}`}
                        xLabel="Frequency (kHz)"
                        yLabel={
                          effectiveParams.spectrumScale === 'db'
                            ? 'Magnitude (dB)'
                            : oneSidedSpec
                              ? 'One-sided Peak (V)'
                              : 'Two-sided Weight (V)'
                        }
                        series={[
                          {
                            label: oneSidedSpec ? 'abs M(f) (1-sided)' : 'abs M(f) (2-sided)',
                            x: signalAnalysis.fKhz,
                            y: signalAnalysis.specY,
                            color: '#0D9488',
                            lineWidth: 1.6,
                          },
                        ]}
                        markers={signalAnalysis.markers}
                        yRange={effectiveParams.spectrumScale === 'db' ? [-90, 20] : undefined}
                        heightPx={235}
                      />
                    )}

                    {/* Original m(t) vs Demodulated m_hat(t) Time-Domain Comparison + Audio Recovery */}
                    {demodResult && demodAnalysis && (
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-600">
                          <div className="flex flex-wrap items-center gap-1.5" data-testid="audio-recovery-controls">
                            <button
                              type="button"
                              onClick={() => handlePlayAudio('orig')}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                                playingSource === 'orig'
                                  ? 'bg-teal-600 text-white border-teal-600'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <Volume2 className="w-3 h-3" aria-hidden="true" />
                              <span>Play m(t)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePlayAudio('rec')}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                                playingSource === 'rec'
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <Volume2 className="w-3 h-3" aria-hidden="true" />
                              <span>Play m_hat(t)</span>
                            </button>
                            {playingSource !== 'none' && (
                              <button
                                type="button"
                                onClick={stopAudioPlayback}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-red-200 bg-red-50 text-red-700 text-[11px] font-medium hover:bg-red-100"
                              >
                                <Square className="w-2.5 h-2.5" aria-hidden="true" />
                                <span>Stop</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleExportRecoveredWav}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 text-[11px] font-medium hover:bg-slate-50"
                            >
                              <Download className="w-3 h-3" aria-hidden="true" />
                              <span>Export WAV</span>
                            </button>
                          </div>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={showDemodErrorTrace}
                              onChange={(e) => setShowDemodErrorTrace(e.target.checked)}
                              className="accent-blue-600"
                            />
                            <span>Show error m_hat(t) - m(t)</span>
                          </label>
                        </div>
                        <PlotCanvas
                          testId="plot-demod-time"
                          title={`Original m(t) vs. Demodulated m_hat(t) — ${rxLabel}`}
                          subtitle={`RMS err = ${demodResult.metrics.rmsErrorPct.toFixed(2)}% (polarity-aligned ${demodResult.metrics.rmsErrorAlignedPct.toFixed(2)}%) · corr = ${demodResult.metrics.correlation.toFixed(4)} · gain = ${demodResult.metrics.amplitudeGainRatio.toFixed(3)}`}
                          xLabel="Time (ms)"
                          yLabel="Amplitude (V)"
                          series={[
                            {
                              label: 'Original m(t)',
                              x: demodAnalysis.tMs,
                              y: demodAnalysis.origSlice,
                              color: '#0D9488',
                              lineWidth: 1.7,
                              dashed: true,
                            },
                            {
                              label: 'Demodulated m_hat(t)',
                              x: demodAnalysis.tMs,
                              y: demodAnalysis.recSlice,
                              color: '#1D4ED8',
                              lineWidth: 1.85,
                            },
                            ...(showDemodErrorTrace
                              ? [
                                  {
                                    label: 'Error m_hat - m',
                                    x: demodAnalysis.tMs,
                                    y: demodAnalysis.errSlice,
                                    color: '#DC2626',
                                    lineWidth: 1.25,
                                  },
                                ]
                              : []),
                          ]}
                          heightPx={225}
                        />
                      </div>
                    )}

                    {/* Full-Clip Complex-Envelope Baseband Audio Chain Recovery (Uploaded Audio Mode) */}
                    {audioChainResult && audioPreviewTms && (
                      <div data-testid="audio-baseband-recovery" className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-600">
                          <div className="flex flex-wrap items-center gap-1.5" data-testid="audio-recovery-controls">
                            <button
                              type="button"
                              onClick={() => handlePlayAudio('orig')}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                                playingSource === 'orig'
                                  ? 'bg-teal-600 text-white border-teal-600'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <Volume2 className="w-3 h-3" aria-hidden="true" />
                              <span>Play m(t)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePlayAudio('rec')}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                                playingSource === 'rec'
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <Volume2 className="w-3 h-3" aria-hidden="true" />
                              <span>Play m_hat(t)</span>
                            </button>
                            {playingSource !== 'none' && (
                              <button
                                type="button"
                                onClick={stopAudioPlayback}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-red-200 bg-red-50 text-red-700 text-[11px] font-medium hover:bg-red-100"
                              >
                                <Square className="w-2.5 h-2.5" aria-hidden="true" />
                                <span>Stop</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleExportRecoveredWav}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 text-[11px] font-medium hover:bg-slate-50"
                            >
                              <Download className="w-3 h-3" aria-hidden="true" />
                              <span>Export WAV</span>
                            </button>
                          </div>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={showDemodErrorTrace}
                              onChange={(e) => setShowDemodErrorTrace(e.target.checked)}
                              className="accent-blue-600"
                            />
                            <span>Show error m_hat(t) - m(t)</span>
                          </label>
                        </div>

                        <PlotCanvas
                          testId="plot-audio-demod-time"
                          title={`Complex-Envelope Baseband Audio Recovery (first 100 ms) — ${txSchemeLabel} -> ${rxLabel}`}
                          subtitle={`Full clip: ${audioChainResult.durationSec.toFixed(2)} s @ ${(audioChainResult.workFsHz / 1000).toFixed(2)} kHz · RMS err = ${audioChainResult.rmsErrorPct.toFixed(2)}% · corr = ${audioChainResult.correlation.toFixed(4)}`}
                          xLabel="Time (ms)"
                          yLabel="Amplitude (V)"
                          series={[
                            {
                              label: 'Original m(t)',
                              x: audioPreviewTms,
                              y: audioChainResult.previewOriginal,
                              color: '#0D9488',
                              lineWidth: 1.5,
                              dashed: true,
                            },
                            {
                              label: 'Recovered m_hat(t)',
                              x: audioPreviewTms,
                              y: audioChainResult.previewRecovered,
                              color: '#1D4ED8',
                              lineWidth: 1.6,
                            },
                            ...(showDemodErrorTrace
                              ? [
                                  {
                                    label: 'Error m_hat - m',
                                    x: audioPreviewTms,
                                    y: audioChainResult.previewError,
                                    color: '#DC2626',
                                    lineWidth: 1.2,
                                  },
                                ]
                              : []),
                          ]}
                          heightPx={225}
                        />

                        <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-xs font-mono tabular-nums text-slate-700 flex flex-wrap items-center gap-x-4 gap-y-1">
                          <span>
                            Clip: <strong>{audioChainResult.durationSec.toFixed(2)} s</strong> @{' '}
                            {(audioChainResult.workFsHz / 1000).toFixed(2)} kHz
                          </span>
                          <span>
                            RMS err: <strong>{audioChainResult.rmsErrorPct.toFixed(2)}%</strong>
                          </span>
                          <span>
                            Corr r: <strong>{audioChainResult.correlation.toFixed(4)}</strong>
                          </span>
                          {channelParams.awgnEnabled && (
                            <>
                              <span>
                                SNR_pre: <strong>{audioChainResult.snrPreMeasuredDb.toFixed(2)} dB</strong> (th{' '}
                                {audioChainResult.snrPreTheoryDb.toFixed(2)} dB)
                              </span>
                              <span>
                                SNR_out:{' '}
                                <strong>
                                  {audioChainResult.snrOutMeasuredDb !== null
                                    ? `${audioChainResult.snrOutMeasuredDb.toFixed(2)} dB`
                                    : '—'}
                                </strong>{' '}
                                (th {audioChainResult.snrOutTheoryDb.toFixed(2)} dB)
                              </span>
                              <span>
                                F:{' '}
                                <strong>
                                  {audioChainResult.figureOfMeritMeasuredLinear !== null
                                    ? audioChainResult.figureOfMeritMeasuredLinear.toFixed(3)
                                    : '—'}
                                </strong>{' '}
                                (th {audioChainResult.figureOfMeritTheoryLinear.toFixed(3)})
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Carrier-Recovery Loop Phase Lock Trajectory (Squaring Loop & Costas Loop) */}
                    {demodResult && demodAnalysis?.loopPlot && (
                      <PlotCanvas
                        testId="plot-loop-lock"
                        title={`Carrier-Recovery Loop Phase Lock — ${rxLabel}`}
                        subtitle={`Incoming theta_in = ${rxParams.incomingCarrierPhaseDeg.toFixed(0)} deg · Final error = ${demodResult.metrics.loopFinalErrorDeg?.toFixed(2) ?? '—'} deg · ${demodResult.metrics.loopLocked ? (demodResult.metrics.loopInverted180 ? 'LOCKED at 180 deg ambiguity (-m)' : 'LOCKED at 0 deg (+m)') : 'Tracking'}`}
                        xLabel="Time (ms)"
                        yLabel="Phase (deg)"
                        series={[
                          {
                            label: 'Phase error theta_e(t)',
                            x: demodAnalysis.loopPlot.tFullMs,
                            y: demodAnalysis.loopPlot.phaseErrDeg,
                            color: '#DC2626',
                            lineWidth: 1.8,
                          },
                          {
                            label: 'Recovered VCO phi_hat(t)',
                            x: demodAnalysis.loopPlot.tFullMs,
                            y: demodAnalysis.loopPlot.vcoPhaseDeg,
                            color: '#1D4ED8',
                            lineWidth: 1.5,
                            dashed: true,
                          },
                        ]}
                        markers={[
                          { axis: 'y', value: 0, label: '0 deg lock', color: '#059669' },
                          { axis: 'y', value: 180, label: '+180 deg', color: '#D97706' },
                          { axis: 'y', value: -180, label: '-180 deg', color: '#D97706' },
                        ]}
                        yRange={[-215, 215]}
                        heightPx={210}
                      />
                    )}

                    {/* VSB Vestigial Filter Complementary Symmetry Plot */}
                    {vsbFilterPlot && modResult?.metrics.vsbSymmetry && (
                      <PlotCanvas
                        testId="plot-vsb-symmetry"
                        title={`VSB Filter Complementary Symmetry — ${txParams.vsbRollOffShape === 'raised_cosine' ? 'Raised-Cosine' : 'Linear Ramp'}`}
                        subtitle={`H(fc + f) + H(fc - f) = 1.0000 across abs(f) < W · max error = ${modResult.metrics.vsbSymmetry.maxSymmetryError.toExponential(1)} · fv = ${(txParams.vsbVestigeHz / 1000).toFixed(2)} kHz`}
                        xLabel="Baseband Offset f from fc (kHz)"
                        yLabel="Filter Gain H"
                        series={[
                          {
                            label: 'H(fc + f)',
                            x: vsbFilterPlot.fOffKhz,
                            y: vsbFilterPlot.hPlus,
                            color: '#1D4ED8',
                            lineWidth: 1.8,
                          },
                          {
                            label: 'H(fc - f)',
                            x: vsbFilterPlot.fOffKhz,
                            y: vsbFilterPlot.hMinus,
                            color: '#7C3AED',
                            lineWidth: 1.6,
                            dashed: true,
                          },
                          {
                            label: 'Sum = 1',
                            x: vsbFilterPlot.fOffKhz,
                            y: vsbFilterPlot.hSum,
                            color: '#059669',
                            lineWidth: 2.0,
                          },
                        ]}
                        markers={vsbFilterPlot.markers}
                        yRange={[-0.05, 1.15]}
                        heightPx={205}
                      />
                    )}

                    {/* Phasor & Complex-Envelope I-Q View */}
                    {modResult && modulatedAnalysis && (
                      <PhasorPlot
                        scheme={modResult.scheme}
                        iEnv={modResult.iEnv}
                        qEnv={modResult.qEnv}
                        carrierAmpV={modulatedAnalysis.carrAmpMeas}
                        usbAmpV={modulatedAnalysis.usbAmpMeas}
                        lsbAmpV={modulatedAnalysis.lsbAmpMeas}
                      />
                    )}

                    {/* Measured vs Theory Modulation Readouts (1 ohm Load) */}
                    {modResult && (
                      <div
                        data-testid="modulation-readouts-table"
                        className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                      >
                        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Measured vs. Theory Modulation Readouts (1 ohm Load)
                          </h3>
                          <span className="text-xs font-mono tabular-nums text-slate-500">
                            fc/W = {(modResult.fcHz / Math.max(1, wEstHz)).toFixed(1)}x · fs/2 ={' '}
                            {(modResult.fsHz / 2000).toFixed(1)} kHz
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                              <tr>
                                <th className="py-2 px-4 font-semibold">Quantity</th>
                                <th className="py-2 px-4 font-semibold">Measured (from sim)</th>
                                <th className="py-2 px-4 font-semibold">Theory</th>
                                <th className="py-2 px-4 font-semibold">Difference / Note</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                              {isAmFamily && (
                                <tr>
                                  <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                    Modulation index mu
                                  </td>
                                  <td className="py-2 px-4 text-slate-900">
                                    {modResult.metrics.muMeasured !== null
                                      ? modResult.metrics.muMeasured.toFixed(4)
                                      : 'Over-mod (> 1)'}
                                  </td>
                                  <td className="py-2 px-4 text-slate-700">
                                    {modResult.metrics.muTheory.toFixed(4)}
                                  </td>
                                  <td className="py-2 px-4 text-slate-600">
                                    {modResult.metrics.muMeasured !== null
                                      ? `Amax=${modResult.metrics.aMaxMeasuredV.toFixed(2)} V, Amin=${modResult.metrics.aMinMeasuredV.toFixed(2)} V · ka=${modResult.metrics.kaEffectivePerV.toFixed(3)}`
                                      : `min(signed env)=${modResult.metrics.minSignedEnvelopeV.toFixed(2)} V < 0`}
                                  </td>
                                </tr>
                              )}
                              {modResult.scheme === 'ssb' && (
                                <tr>
                                  <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                    Sideband Suppression (IRR)
                                  </td>
                                  <td className="py-2 px-4 text-slate-900">
                                    {modResult.metrics.ssbIrrMeasuredDb !== null
                                      ? modResult.metrics.ssbIrrMeasuredDb >= 100
                                        ? '> 100 dB'
                                        : `${modResult.metrics.ssbIrrMeasuredDb.toFixed(2)} dB`
                                      : '—'}
                                  </td>
                                  <td className="py-2 px-4 text-slate-700">
                                    {modResult.metrics.ssbIrrTheoryDb !== null &&
                                    Number.isFinite(modResult.metrics.ssbIrrTheoryDb)
                                      ? `${modResult.metrics.ssbIrrTheoryDb.toFixed(2)} dB`
                                      : 'Ideal (inf dB)'}
                                  </td>
                                  <td className="py-2 px-4 text-slate-600">
                                    {txParams.ssbMethod === 'hilbert'
                                      ? `phase=${txParams.ssbPhaseErrDeg.toFixed(1)} deg, gain=${txParams.ssbGainErrDb.toFixed(2)} dB`
                                      : 'Zero-phase ideal FFT sideband filter'}
                                  </td>
                                </tr>
                              )}
                              {modResult.scheme === 'vsb' && modResult.metrics.vsbSymmetry && (
                                <tr>
                                  <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                    VSB Symmetry H(f-fc)+H(f+fc)
                                  </td>
                                  <td className="py-2 px-4 text-slate-900">
                                    {modResult.metrics.vsbSymmetry.minSum.toFixed(6)} ..{' '}
                                    {modResult.metrics.vsbSymmetry.maxSum.toFixed(6)}
                                  </td>
                                  <td className="py-2 px-4 text-slate-700">1.000000</td>
                                  <td className="py-2 px-4 text-slate-600">
                                    max err={modResult.metrics.vsbSymmetry.maxSymmetryError.toExponential(1)} (
                                    {modResult.metrics.vsbSymmetry.isSymmetric ? 'PASS' : 'FAIL'})
                                  </td>
                                </tr>
                              )}
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Carrier Power Pc
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {modResult.metrics.pcMeasuredWatt.toFixed(4)} W
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {modResult.metrics.pcTheoryWatt.toFixed(4)} W
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  {formatDiffPct(
                                    modResult.metrics.pcMeasuredWatt,
                                    modResult.metrics.pcTheoryWatt,
                                    'W',
                                  )}{' '}
                                  · carr peak={modResult.metrics.carrierPeakMeasuredV.toFixed(3)} V
                                </td>
                              </tr>
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Sideband Power Psb
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {modResult.metrics.psbMeasuredWatt.toFixed(4)} W
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {modResult.metrics.psbTheoryWatt.toFixed(4)} W
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  {formatDiffPct(
                                    modResult.metrics.psbMeasuredWatt,
                                    modResult.metrics.psbTheoryWatt,
                                    'W',
                                  )}
                                </td>
                              </tr>
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Total Transmitted Power Ps
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {modResult.metrics.psMeasuredWatt.toFixed(4)} W
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {modResult.metrics.psTheoryWatt.toFixed(4)} W
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  {formatDiffPct(
                                    modResult.metrics.psMeasuredWatt,
                                    modResult.metrics.psTheoryWatt,
                                    'W',
                                  )}
                                </td>
                              </tr>
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Power Efficiency eta = Psb / Ps
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {modResult.metrics.etaMeasuredPct.toFixed(2)} %
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {modResult.metrics.etaTheoryPct.toFixed(2)} %
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  {(
                                    modResult.metrics.etaMeasuredPct - modResult.metrics.etaTheoryPct
                                  ).toFixed(2)}{' '}
                                  % pts
                                </td>
                              </tr>
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Carrier Power Fraction Pc / Ps
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {modResult.metrics.carrierFractionMeasuredPct.toFixed(2)} %
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {modResult.metrics.carrierFractionTheoryPct.toFixed(2)} %
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  {(
                                    modResult.metrics.carrierFractionMeasuredPct -
                                    modResult.metrics.carrierFractionTheoryPct
                                  ).toFixed(2)}{' '}
                                  % pts
                                </td>
                              </tr>
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Transmission Bandwidth BT
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {(modResult.metrics.btMeasuredHz / 1000).toFixed(3)} kHz
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {(modResult.metrics.btTheoryHz / 1000).toFixed(3)} kHz
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  {modResult.scheme === 'ssb'
                                    ? `W = ${(wEstHz / 1000).toFixed(3)} kHz (half of DSB)`
                                    : modResult.scheme === 'vsb'
                                      ? `W + fv (${(wEstHz / 1000).toFixed(2)} + ${(txParams.vsbVestigeHz / 1000).toFixed(2)} kHz)`
                                      : `2*W (W = ${(wEstHz / 1000).toFixed(3)} kHz)`}
                                </td>
                              </tr>
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Message Power Pm = E[m^2]
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {signalAnalysis.stats.totalPowerWatt.toFixed(4)} W
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {theoryPower.powerWatt !== null
                                    ? `${theoryPower.powerWatt.toFixed(4)} W`
                                    : '—'}
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  {powerDiffText} · max abs(m)={signalAnalysis.stats.peakAbsV.toFixed(3)} V
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Channel & Noise / SNR Measured vs Theory Readouts (Chunk 5) */}
                    {channelResult && channelIsActive && (
                      <div
                        data-testid="channel-snr-readouts-table"
                        className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                      >
                        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Channel &amp; Noise / SNR Readouts — {channelLabel}
                          </h3>
                          <span className="text-xs font-mono tabular-nums text-slate-500">
                            B_T = {(channelResult.metrics.preBpfBandwidthHz / 1000).toFixed(2)} kHz ·
                            W = {(wEstHz / 1000).toFixed(2)} kHz
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                              <tr>
                                <th className="py-2 px-4 font-semibold">Quantity</th>
                                <th className="py-2 px-4 font-semibold">Measured (from sim)</th>
                                <th className="py-2 px-4 font-semibold">Theory</th>
                                <th className="py-2 px-4 font-semibold">Difference / Note</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Received Signal Power P_R
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {channelResult.metrics.rxPowerWatt.toExponential(3)} W
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {(
                                    channelResult.metrics.txPowerWatt *
                                    channelResult.metrics.attenuationGainLinear *
                                    channelResult.metrics.attenuationGainLinear
                                  ).toExponential(3)}{' '}
                                  W
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  {channelResult.metrics.rxPowerDbm.toFixed(2)} dBm (L ={' '}
                                  {channelParams.attenuationDb.toFixed(1)} dB)
                                </td>
                              </tr>
                              {channelParams.awgnEnabled && (
                                <>
                                  <tr>
                                    <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                      Pre-Detection SNR_pre (in B_T)
                                    </td>
                                    <td className="py-2 px-4 text-slate-900">
                                      {channelResult.metrics.snrPreMeasuredDb.toFixed(2)} dB
                                    </td>
                                    <td className="py-2 px-4 text-slate-700">
                                      {channelResult.metrics.snrPreTheoryDb.toFixed(2)} dB
                                    </td>
                                    <td className="py-2 px-4 text-slate-600">
                                      {(
                                        channelResult.metrics.snrPreMeasuredDb -
                                        channelResult.metrics.snrPreTheoryDb
                                      ).toFixed(2)}{' '}
                                      dB · N0 = {channelResult.metrics.n0OneSidedWPerHz.toExponential(2)} W/Hz
                                    </td>
                                  </tr>
                                  <tr>
                                    <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                      Baseband Reference gamma = P_R / (N0 * W)
                                    </td>
                                    <td className="py-2 px-4 text-slate-900">
                                      {channelResult.metrics.gammaBasebandDb.toFixed(2)} dB
                                    </td>
                                    <td className="py-2 px-4 text-slate-700">
                                      {channelResult.metrics.gammaBasebandLinear.toFixed(2)} (lin)
                                    </td>
                                    <td className="py-2 px-4 text-slate-600">
                                      2-sided N0/2 = {channelResult.metrics.n0TwoSidedWPerHz.toExponential(2)} W/Hz
                                    </td>
                                  </tr>
                                  {outputSnr && (
                                    <>
                                      <tr>
                                        <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                          Post-Detection SNR_out
                                        </td>
                                        <td className="py-2 px-4 text-slate-900">
                                          {outputSnr.snrOutMeasuredDb.toFixed(2)} dB
                                        </td>
                                        <td className="py-2 px-4 text-slate-700">
                                          {channelResult.metrics.snrOutTheoryDb.toFixed(2)} dB
                                        </td>
                                        <td className="py-2 px-4 text-slate-600">
                                          {outputSnr.thresholdPenaltyDb > 2.5
                                            ? `Threshold drop: -${outputSnr.thresholdPenaltyDb.toFixed(2)} dB`
                                            : `${(outputSnr.snrOutMeasuredDb - channelResult.metrics.snrOutTheoryDb).toFixed(2)} dB vs high-SNR theory`}
                                        </td>
                                      </tr>
                                      <tr>
                                        <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                          Figure of Merit F = SNR_out / gamma
                                        </td>
                                        <td className="py-2 px-4 text-slate-900">
                                          {outputSnr.figureOfMeritMeasuredLinear.toFixed(3)} (
                                          {outputSnr.figureOfMeritMeasuredDb.toFixed(2)} dB)
                                        </td>
                                        <td className="py-2 px-4 text-slate-700">
                                          {channelResult.metrics.figureOfMeritTheoryLinear.toFixed(3)} (
                                          {channelResult.metrics.figureOfMeritTheoryDb.toFixed(2)} dB)
                                        </td>
                                        <td className="py-2 px-4 text-slate-600">
                                          {isAmFamily
                                            ? 'AM: ka^2 Pm / (1 + ka^2 Pm)'
                                            : 'DSB-SC / SSB / VSB: F = 1.00 (0.00 dB)'}
                                        </td>
                                      </tr>
                                    </>
                                  )}
                                </>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Receiver / Demodulator Measured vs Theory Readouts (Chunk 4) */}
                    {demodResult && (
                      <div
                        data-testid="demod-readouts-table"
                        className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                      >
                        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Receiver (Rx) Demodulation Readouts — {rxLabel}
                          </h3>
                          <span className="text-xs font-mono tabular-nums text-slate-500">
                            Steady-state 1 ohm load
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                              <tr>
                                <th className="py-2 px-4 font-semibold">Quantity</th>
                                <th className="py-2 px-4 font-semibold">Measured (from sim)</th>
                                <th className="py-2 px-4 font-semibold">Theory</th>
                                <th className="py-2 px-4 font-semibold">Difference / Note</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Waveform RMS Error vs m(t)
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {demodResult.metrics.rmsErrorPct.toFixed(2)} %
                                </td>
                                <td className="py-2 px-4 text-slate-700">0.00 % (ideal)</td>
                                <td className="py-2 px-4 text-slate-600">
                                  aligned +/-m: {demodResult.metrics.rmsErrorAlignedPct.toFixed(2)}% ·
                                  corr r = {demodResult.metrics.correlation.toFixed(4)}
                                </td>
                              </tr>
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Amplitude Gain Ratio
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {demodResult.metrics.amplitudeGainRatio.toFixed(4)}
                                </td>
                                <td className="py-2 px-4 text-slate-700">
                                  {demodResult.metrics.amplitudeGainTheory !== null
                                    ? demodResult.metrics.amplitudeGainTheory.toFixed(4)
                                    : '—'}
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  P_rec = {demodResult.metrics.recoveredPowerWatt.toFixed(4)} W vs
                                  P_m = {demodResult.metrics.originalPowerWatt.toFixed(4)} W
                                </td>
                              </tr>
                              {demodResult.type === 'envelope' && demodResult.metrics.envelopeBounds && (
                                <tr>
                                  <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                    Envelope RC Window
                                  </td>
                                  <td className="py-2 px-4 text-slate-900">
                                    {demodResult.metrics.rcUsedUs?.toFixed(1)} us
                                  </td>
                                  <td className="py-2 px-4 text-slate-700">
                                    [{demodResult.metrics.envelopeBounds.rcMinRippleUs.toFixed(1)},{' '}
                                    {demodResult.metrics.envelopeBounds.rcMaxDiagUs !== null
                                      ? demodResult.metrics.envelopeBounds.rcMaxDiagUs.toFixed(1)
                                      : 'N/A'}
                                    ] us
                                  </td>
                                  <td className="py-2 px-4 text-slate-600">
                                    10/fc &lt;= RC &lt;= sqrt(1-mu^2)/(2 pi W mu)
                                  </td>
                                </tr>
                              )}
                              {demodResult.type === 'squaring_loop' && (
                                <tr>
                                  <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                    Squarer 2*fc Spectral Line
                                  </td>
                                  <td className="py-2 px-4 text-slate-900">
                                    {demodResult.metrics.squarer2fcMeasuredV?.toFixed(4) ?? '—'} V
                                  </td>
                                  <td className="py-2 px-4 text-slate-700">
                                    {demodResult.metrics.squarer2fcTheoryV !== null
                                      ? `${demodResult.metrics.squarer2fcTheoryV.toFixed(4)} V`
                                      : '—'}
                                  </td>
                                  <td className="py-2 px-4 text-slate-600">
                                    0.5 * Ac^2 * Pm at {((2 * demodResult.fcHz) / 1000).toFixed(1)} kHz
                                  </td>
                                </tr>
                              )}
                              {(demodResult.type === 'squaring_loop' ||
                                demodResult.type === 'costas_loop') && (
                                <tr>
                                  <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                    Carrier-Recovery Lock State
                                  </td>
                                  <td className="py-2 px-4 text-slate-900">
                                    {demodResult.metrics.loopLocked
                                      ? demodResult.metrics.loopInverted180
                                        ? 'LOCKED (180 deg)'
                                        : 'LOCKED (0 deg)'
                                      : 'UNLOCKED'}
                                  </td>
                                  <td className="py-2 px-4 text-slate-700">0 deg or 180 deg</td>
                                  <td className="py-2 px-4 text-slate-600">
                                    final err = {demodResult.metrics.loopFinalErrorDeg?.toFixed(2) ?? '—'}{' '}
                                    deg · t_lock ={' '}
                                    {demodResult.metrics.loopLockTimeMs !== null
                                      ? `${demodResult.metrics.loopLockTimeMs.toFixed(2)} ms`
                                      : '—'}
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Baseband media readout table */}
                    {!modResult && (
                      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Measured Baseband Input Readouts (1 ohm Load)
                          </h3>
                          <span className="text-xs font-mono tabular-nums text-slate-500">
                            Nyquist fs/2 = {(activeSignal!.fsHz / 2000).toFixed(1)} kHz
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                              <tr>
                                <td className="py-2 px-4 font-sans font-medium text-slate-900">
                                  Total Power Pm = E[m^2]
                                </td>
                                <td className="py-2 px-4 text-slate-900">
                                  {signalAnalysis.stats.totalPowerWatt.toFixed(4)} W
                                </td>
                                <td className="py-2 px-4 text-slate-600">
                                  max abs(m)={signalAnalysis.stats.peakAbsV.toFixed(4)} V · RMS=
                                  {signalAnalysis.stats.rmsV.toFixed(4)} V
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
                    {effectiveParams.signalType === 'audio'
                      ? 'Upload an audio file in Section 1 to view its time-domain waveform and spectrum.'
                      : 'Upload a video clip (<= 30 s) in Section 1 to verify duration validation and preview original playback.'}
                  </div>
                )}
              </section>
            </div>
          </>
        )}

        {activeTab === 'transforms' && <TransformsLab key={resetNonce} />}

        {activeTab === 'theory' && <TheoryCheckTab />}
      </main>

      <HelpModal isOpen={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
