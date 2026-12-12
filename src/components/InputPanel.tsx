/**
 * Input Section (Source): default controls (signal type, frequency, amplitude,
 * duty, DC offset, audio/video uploads with strict 30 s video check) plus
 * collapsible Analysis settings (collapsed by default, Auto ON by default).
 * Carrier fc and Real-world fc equivalent stay hidden until Chunk 3 modulators exist.
 */

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Pause, Play, Upload } from 'lucide-react';
import { MAX_MEDIA_DURATION_SEC } from '../dsp/constants';
import type {
  InputParams,
  SignalType,
  UploadedAudioData,
  UploadedVideoData,
  WindowType,
} from '../dsp/types';

interface InputPanelProps {
  params: InputParams;
  effectiveParams: InputParams;
  autoAnalysis: boolean;
  onToggleAutoAnalysis: (auto: boolean) => void;
  onChange: (next: Partial<InputParams>) => void;
  audioData: UploadedAudioData | null;
  onAudioLoaded: (data: UploadedAudioData | null) => void;
  videoData: UploadedVideoData | null;
  onVideoLoaded: (data: UploadedVideoData | null) => void;
  onMediaError: (err: string | null) => void;
  showCarrierControls?: boolean;
  realWorldFcHz?: string;
  onChangeRealWorldFcHz?: (val: string) => void;
}

const SIGNAL_OPTIONS: Array<{ value: SignalType; label: string }> = [
  { value: 'sine', label: 'Sine (cos)' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'pulse_train', label: 'Pulse train' },
  { value: 'square', label: 'Square wave' },
  { value: 'two_tone', label: 'Two-tone' },
  { value: 'audio', label: 'Audio file' },
  { value: 'video', label: 'Video file' },
];

export function InputPanel({
  params,
  effectiveParams,
  autoAnalysis,
  onToggleAutoAnalysis,
  onChange,
  audioData,
  onAudioLoaded,
  videoData,
  onVideoLoaded,
  onMediaError,
  showCarrierControls = false,
  realWorldFcHz = '',
  onChangeRealWorldFcHz,
}: InputPanelProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [isDecodingAudio, setIsDecodingAudio] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);

  useEffect(() => {
    setAudioPlaying(false);
  }, [audioData]);

  useEffect(() => {
    setVideoPlaying(false);
  }, [videoData]);

  const handleAudioFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onMediaError(null);
    setIsDecodingAudio(true);

    try {
      const arrayBuf = await file.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      await ctx.close();

      const rawChannel = decoded.getChannelData(0);
      const maxSamples = Math.floor(MAX_MEDIA_DURATION_SEC * decoded.sampleRate);
      const truncatedTo30s = rawChannel.length > maxSamples;
      const usedLen = Math.min(rawChannel.length, maxSamples);
      const samples = new Float64Array(usedLen);
      for (let i = 0; i < usedLen; i++) {
        samples[i] = rawChannel[i];
      }

      if (audioData?.objectUrl) {
        URL.revokeObjectURL(audioData.objectUrl);
      }
      const objectUrl = URL.createObjectURL(file);

      onAudioLoaded({
        fileName: file.name,
        samples,
        sampleRateHz: decoded.sampleRate,
        durationSec: usedLen / decoded.sampleRate,
        truncatedTo30s,
        objectUrl,
      });
    } catch {
      onMediaError(
        'Could not decode audio file. Please upload a valid WAV, MP3, OGG, or M4A audio file.',
      );
    } finally {
      setIsDecodingAudio(false);
    }
  };

  const handleVideoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onMediaError(null);

    const probeUrl = URL.createObjectURL(file);
    const probeVideo = document.createElement('video');
    probeVideo.preload = 'metadata';
    probeVideo.src = probeUrl;

    probeVideo.onloadedmetadata = () => {
      const durationSec = probeVideo.duration;
      if (!Number.isFinite(durationSec) || durationSec > MAX_MEDIA_DURATION_SEC) {
        URL.revokeObjectURL(probeUrl);
        onVideoLoaded(null);
        onMediaError(
          `Video "${file.name}" is ${Number.isFinite(durationSec) ? durationSec.toFixed(1) + ' s' : 'unknown length'}, which exceeds the strict ${MAX_MEDIA_DURATION_SEC} s maximum. File rejected.`,
        );
        e.target.value = '';
        return;
      }

      if (videoData?.objectUrl) {
        URL.revokeObjectURL(videoData.objectUrl);
      }

      onVideoLoaded({
        fileName: file.name,
        durationSec,
        widthPx: probeVideo.videoWidth,
        heightPx: probeVideo.videoHeight,
        objectUrl: probeUrl,
        file,
      });
    };

    probeVideo.onerror = () => {
      URL.revokeObjectURL(probeUrl);
      onVideoLoaded(null);
      onMediaError(
        `Could not read video metadata for "${file.name}". Please choose an MP4 or WebM clip <= ${MAX_MEDIA_DURATION_SEC} s.`,
      );
      e.target.value = '';
    };
  };

  const toggleOriginalAudio = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play()
        .then(() => setAudioPlaying(true))
        .catch(() => {});
    } else {
      el.pause();
      setAudioPlaying(false);
    }
  };

  const toggleOriginalVideo = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play()
        .then(() => setVideoPlaying(true))
        .catch(() => {});
    } else {
      el.pause();
      setVideoPlaying(false);
    }
  };

  const isAnalytical = params.signalType !== 'audio' && params.signalType !== 'video';
  const isAudio = params.signalType === 'audio';
  const showDuty = params.signalType === 'square' || params.signalType === 'pulse_train';
  const showSecondTone = params.signalType === 'two_tone';

  const effectiveSamples = Math.max(
    16,
    Math.round(effectiveParams.durationSec * effectiveParams.fsHz),
  );
  const displayedFsHz = isAudio && audioData ? audioData.sampleRateHz : effectiveParams.fsHz;

  return (
    <section
      id="section-input"
      aria-labelledby="input-section-heading"
      className="bg-white border border-slate-200 rounded-lg p-4 space-y-4"
    >
      <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
        <div>
          <h2 id="input-section-heading" className="text-sm font-semibold text-slate-900">
            1. Input Signal (Source)
          </h2>
          <p className="text-xs text-slate-500">Baseband message waveform m(t)</p>
        </div>
      </div>

      {/* Signal Type */}
      <div>
        <label htmlFor="signal-type-select" className="block text-xs font-medium text-slate-700 mb-1">
          Signal type
        </label>
        <select
          id="signal-type-select"
          value={params.signalType}
          onChange={(e) => {
            onMediaError(null);
            onChange({ signalType: e.target.value as SignalType });
          }}
          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
        >
          {SIGNAL_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Default analytical controls: frequency, amplitude, duty, DC offset */}
      {isAnalytical && (
        <div className="space-y-3">
          {/* Frequency f1 (Hz) */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="input-f1" className="font-medium text-slate-700">
                Frequency f1
              </label>
              <span className="font-mono tabular-nums text-slate-900">{params.f1Hz} Hz</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="input-f1"
                type="range"
                min={50}
                max={20000}
                step={50}
                value={params.f1Hz}
                onChange={(e) => onChange({ f1Hz: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="Frequency f1 in Hz"
                type="number"
                min={1}
                max={500000}
                step={50}
                value={params.f1Hz}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v > 0) onChange({ f1Hz: v });
                }}
                className="w-24 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
          </div>

          {/* Amplitude A1 (V) */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="input-amp" className="font-medium text-slate-700">
                Amplitude A1
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {params.ampV.toFixed(2)} V
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="input-amp"
                type="range"
                min={0.1}
                max={10}
                step={0.1}
                value={params.ampV}
                onChange={(e) => onChange({ ampV: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="Amplitude A1 in Volts"
                type="number"
                min={0}
                max={100}
                step={0.1}
                value={params.ampV}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0) onChange({ ampV: v });
                }}
                className="w-24 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
          </div>

          {/* Duty cycle (%) for square / pulse_train */}
          {showDuty && (
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <label htmlFor="input-duty" className="font-medium text-slate-700">
                  Duty cycle
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {Math.round(params.dutyCycle * 100)} %
                </span>
              </div>
              <input
                id="input-duty"
                type="range"
                min={5}
                max={95}
                step={5}
                value={Math.round(params.dutyCycle * 100)}
                onChange={(e) => onChange({ dutyCycle: Number(e.target.value) / 100 })}
                className="w-full accent-blue-600"
              />
            </div>
          )}

          {/* DC Offset (V) */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="input-dc" className="font-medium text-slate-700">
                DC offset
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {params.dcOffsetV.toFixed(2)} V
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="input-dc"
                type="range"
                min={-5}
                max={5}
                step={0.1}
                value={params.dcOffsetV}
                onChange={(e) => onChange({ dcOffsetV: Number(e.target.value) })}
                className="flex-1 accent-blue-600"
              />
              <input
                aria-label="DC offset in Volts"
                type="number"
                min={-20}
                max={20}
                step={0.1}
                value={params.dcOffsetV}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) onChange({ dcOffsetV: v });
                }}
                className="w-24 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
              />
            </div>
          </div>

          {/* Second tone controls for two_tone */}
          {showSecondTone && (
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">
                  Second tone: A2 sin(2 pi f2 t)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      f1Hz: 50,
                      ampV: 0.4,
                      f2Hz: 100,
                      amp2V: 0.6,
                      dcOffsetV: 0,
                    })
                  }
                  className="text-xs font-medium text-blue-600 hover:text-blue-800 underline underline-offset-2"
                >
                  Load A5 preset
                </button>
              </div>
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="input-f2" className="font-medium text-slate-700">
                    Frequency f2
                  </label>
                  <span className="font-mono tabular-nums text-slate-900">{params.f2Hz} Hz</span>
                </div>
                <input
                  id="input-f2"
                  type="range"
                  min={50}
                  max={20000}
                  step={50}
                  value={params.f2Hz}
                  onChange={(e) => onChange({ f2Hz: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="input-amp2" className="font-medium text-slate-700">
                    Amplitude A2
                  </label>
                  <span className="font-mono tabular-nums text-slate-900">
                    {params.amp2V.toFixed(2)} V
                  </span>
                </div>
                <input
                  id="input-amp2"
                  type="range"
                  min={0.1}
                  max={10}
                  step={0.1}
                  value={params.amp2V}
                  onChange={(e) => onChange({ amp2V: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>
            </div>
          )}

          {/* Carrier fc and optional Real-world fc equivalent (Chunk 3a+) */}
          {showCarrierControls && (
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="input-fc" className="font-medium text-slate-700">
                    Carrier frequency fc
                  </label>
                  <span className="font-mono tabular-nums text-slate-900">
                    {(params.fcHz / 1000).toFixed(1)} kHz
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="input-fc"
                    type="range"
                    min={1000}
                    max={120000}
                    step={1000}
                    value={Math.min(120000, Math.max(1000, params.fcHz))}
                    onChange={(e) => onChange({ fcHz: Number(e.target.value) })}
                    className="flex-1 accent-blue-600"
                  />
                  <input
                    aria-label="Carrier frequency fc in Hz"
                    type="number"
                    min={500}
                    max={500000}
                    step={1000}
                    value={params.fcHz}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 500) onChange({ fcHz: v });
                    }}
                    className="w-24 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="input-real-fc"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Real-world fc equivalent (Hz, optional)
                </label>
                <input
                  id="input-real-fc"
                  type="text"
                  placeholder="e.g. 1000000 (1 MHz) or 100e6"
                  value={realWorldFcHz}
                  onChange={(e) => onChangeRealWorldFcHz?.(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Audio Upload Controls */}
      {isAudio && (
        <div className="space-y-3 pt-1">
          <label className="flex items-center justify-center gap-2 w-full px-3 py-3 text-xs font-medium text-slate-700 bg-slate-50 border border-dashed border-slate-300 rounded-md cursor-pointer hover:bg-slate-100 transition-colors">
            <Upload className="w-4 h-4 text-slate-500" aria-hidden="true" />
            <span>
              {isDecodingAudio ? 'Decoding audio...' : 'Upload audio file (first 30 s used)'}
            </span>
            <input type="file" accept="audio/*" onChange={handleAudioFile} className="sr-only" />
          </label>

          {audioData ? (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2 text-xs">
              <div className="font-medium text-slate-900 truncate">{audioData.fileName}</div>
              <div className="font-mono tabular-nums text-slate-600">
                {audioData.durationSec.toFixed(2)} s · fs = {audioData.sampleRateHz} Hz (from file)
                · {audioData.samples.length.toLocaleString()} samples
              </div>
              {audioData.truncatedTo30s && (
                <p className="text-amber-800">
                  Audio exceeded 30 s; only the first 30.0 s will be simulated.
                </p>
              )}
              <audio
                ref={audioRef}
                src={audioData.objectUrl}
                onEnded={() => setAudioPlaying(false)}
                className="hidden"
              />
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={toggleOriginalAudio}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 transition-colors"
                >
                  {audioPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Pause Original</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Play Original</span>
                    </>
                  )}
                </button>
                <span className="text-slate-500">
                  Full-clip complex-envelope recovered audio playback &amp; WAV export are active in Displays.
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              No audio loaded yet. Upload a WAV, MP3, or OGG clip to inspect its waveform and
              spectrum in complex-envelope baseband mode.
            </p>
          )}
        </div>
      )}

      {/* Video Upload Controls (<= 30 s strict validation) */}
      {params.signalType === 'video' && (
        <div className="space-y-3 pt-1">
          <label className="flex items-center justify-center gap-2 w-full px-3 py-3 text-xs font-medium text-slate-700 bg-slate-50 border border-dashed border-slate-300 rounded-md cursor-pointer hover:bg-slate-100 transition-colors">
            <Upload className="w-4 h-4 text-slate-500" aria-hidden="true" />
            <span>Upload video file (strict max 30 s)</span>
            <input type="file" accept="video/*" onChange={handleVideoFile} className="sr-only" />
          </label>

          {videoData ? (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-900 truncate">{videoData.fileName}</span>
                <span className="font-mono tabular-nums text-slate-600 shrink-0">
                  {videoData.durationSec.toFixed(1)} s · {videoData.widthPx}x{videoData.heightPx}
                </span>
              </div>
              <video
                ref={videoRef}
                src={videoData.objectUrl}
                onEnded={() => setVideoPlaying(false)}
                className="w-full max-h-48 bg-slate-900 rounded border border-slate-200 object-contain"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={toggleOriginalVideo}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 transition-colors"
                >
                  {videoPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Pause Original</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Play Original</span>
                    </>
                  )}
                </button>
                <span className="text-slate-500">
                  Frame rasterization &amp; reconstruction are Step 3 (S3-06).
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Videos longer than 30.0 s are automatically rejected via duration check. Accepted
              clips play here in Step 1; video frame rasterization &amp; reconstruction are Step 3
              (S3-06).
            </p>
          )}
        </div>
      )}

      {/* Collapsible Analysis settings (collapsed by default; Auto ON by default) */}
      <div className="pt-2 border-t border-slate-200">
        <button
          type="button"
          onClick={() => setAnalysisOpen((open) => !open)}
          aria-expanded={analysisOpen}
          className="w-full flex items-center justify-between py-1.5 text-xs font-semibold text-slate-800 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <span className="inline-flex items-center gap-1.5">
            {analysisOpen ? (
              <ChevronDown className="w-4 h-4 text-slate-500" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500" aria-hidden="true" />
            )}
            <span>Analysis settings</span>
          </span>
          <span className="font-mono font-normal text-[11px] text-slate-500 tabular-nums">
            {isAudio && audioData
              ? `File fs=${(audioData.sampleRateHz / 1000).toFixed(1)} kHz`
              : autoAnalysis
                ? `Auto · ${(effectiveParams.fsHz / 1000).toFixed(1)} kHz`
                : `Manual · ${(params.fsHz / 1000).toFixed(1)} kHz`}
          </span>
        </button>

        {analysisOpen && (
          <div className="mt-2.5 space-y-3 pt-2 border-t border-slate-100 text-xs">
            {/* Auto toggle */}
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="font-medium text-slate-700">Auto (fs, Hann window, 10+ periods, N=2^k)</span>
              <input
                type="checkbox"
                checked={autoAnalysis}
                onChange={(e) => onToggleAutoAnalysis(e.target.checked)}
                className="w-4 h-4 accent-blue-600 rounded"
              />
            </label>

            {autoAnalysis ? (
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded font-mono tabular-nums text-[11px] text-slate-700 space-y-1">
                <div>
                  fs = {(displayedFsHz / 1000).toFixed(2)} kHz{' '}
                  {isAudio && audioData ? '(read-only from audio file)' : '(auto)'}
                </div>
                <div>Window = {effectiveParams.windowType}</div>
                {!isAudio && (
                  <div>
                    Duration = {(effectiveParams.durationSec * 1000).toFixed(2)} ms · N ={' '}
                    {effectiveSamples} samples
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {/* Sampling rate fs (read-only when audio uploaded) */}
                <div>
                  <label htmlFor="input-fs" className="block text-xs font-medium text-slate-700 mb-1">
                    Sample rate fs (Hz){isAudio && audioData ? ' — read-only from file' : ''}
                  </label>
                  <input
                    id="input-fs"
                    type="number"
                    min={1000}
                    max={2000000}
                    step={1000}
                    readOnly={isAudio && Boolean(audioData)}
                    disabled={isAudio && Boolean(audioData)}
                    value={displayedFsHz}
                    onChange={(e) => {
                      if (isAudio && audioData) return;
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 500) onChange({ fsHz: v });
                    }}
                    className={`w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border rounded ${
                      isAudio && audioData
                        ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                        : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  />
                </div>

                {/* Window type */}
                <div>
                  <label
                    htmlFor="analysis-window-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Window type
                  </label>
                  <select
                    id="analysis-window-select"
                    value={params.windowType}
                    onChange={(e) => onChange({ windowType: e.target.value as WindowType })}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded text-slate-900"
                  >
                    <option value="hann">Hann</option>
                    <option value="rect">Rectangular</option>
                    <option value="hamming">Hamming</option>
                    <option value="blackman">Blackman</option>
                  </select>
                </div>

                {/* Window length / duration */}
                {!isAudio && (
                  <div>
                    <label
                      htmlFor="input-dur"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Window duration T (ms)
                    </label>
                    <input
                      id="input-dur"
                      type="number"
                      min={1}
                      max={500}
                      step={1}
                      value={Number((params.durationSec * 1000).toFixed(2))}
                      onChange={(e) => {
                        const ms = Number(e.target.value);
                        if (Number.isFinite(ms) && ms >= 0.5 && ms <= 1000) {
                          onChange({ durationSec: ms / 1000 });
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
