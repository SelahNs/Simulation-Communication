/**
 * Step 3 Chunk 5 (S3-06): Video Frame Raster-Scan Reconstruction & Parallel Audio Panel.
 *
 * - Downscales uploaded video frames (<= 30 s) or built-in synthetic test clip to 96x72 grayscale
 * - Processes at <= 10 fps (4, 5, 8, or 10 fps) non-blockingly with progress bar & Cancel button
 * - Explicit UI notice whenever a clip exceeds the 120-frame cap (partial clip processing)
 * - Routes each frame's 1-D raster scanline through the active Modulation Lab scheme
 *   (AM, DSB-SC, SSB, VSB, FM, PM) + Channel (attenuation, AWGN, LTI) + Detector
 * - Displays Original and Recovered videos side-by-side with SEPARATE Play/Pause controls
 * - Routes the video's audio track in parallel through the existing Step 1/2 audio chain
 *   with its OWN Play Original / Play Recovered / Pause / Export WAV controls
 * - Shows live PSNR (dB), Correlation r, and middle-scanline 1-D waveform comparison.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Film, Pause, Play, RefreshCw, Square, Volume2, X } from 'lucide-react';
import type { AngleModulatorParams } from '../dsp/angleModulators';
import {
  encodeWavMono16,
  prepareAudioBufferSamples,
  processAngleAudioBasebandChain,
  processAudioBasebandChain,
  type BasebandAudioChainResult,
} from '../dsp/audio';
import type { ChannelParams } from '../dsp/channel';
import type { DemodulatorParams } from '../dsp/demodulators';
import type { ModulatorParams } from '../dsp/modulators';
import type { UploadedVideoData } from '../dsp/types';
import {
  generateTestClipAudio,
  generateTestPatternFrame,
  processVideoFrameRaster,
  rgbaToGrayscale,
  VIDEO_MAX_FRAMES,
  VIDEO_RASTER_HEIGHT,
  VIDEO_RASTER_WIDTH,
  type VideoScheme,
} from '../dsp/videoRaster';
import type { LiveAngleRxParams } from './AngleDemodPanel';
import { PlotCanvas, type PlotSeries } from './PlotCanvas';
import type { UnifiedTxScheme } from './TxPanel';

export interface VideoReconstructionPanelProps {
  videoData: UploadedVideoData | null;
  activeTxScheme: UnifiedTxScheme;
  txParams: ModulatorParams;
  angleParams: AngleModulatorParams;
  channelParams: ChannelParams;
  rxParams: DemodulatorParams;
  angleRxParams: LiveAngleRxParams;
}

interface ProcessedVideoClip {
  sourceLabel: string;
  fps: number;
  width: number;
  height: number;
  sourceDurationSec: number;
  processedDurationSec: number;
  isPartial: boolean;
  wasCancelled: boolean;
  originalFrames: Uint8ClampedArray[];
  recoveredFrames: Uint8ClampedArray[];
  psnrPerFrameDb: number[];
  corrPerFrame: number[];
  meanPsnrDb: number;
  meanCorrelation: number;
  meanSnrPreMeasuredDb: number | null;
  elapsedMs: number;
  schemeLabel: string;
}

function mapUnifiedSchemeToVideoScheme(scheme: UnifiedTxScheme): VideoScheme {
  if (scheme === 'square_law' || scheme === 'switching') return 'am';
  return scheme;
}

function drawGrayToCanvas(
  canvas: HTMLCanvasElement | null,
  gray: Uint8ClampedArray | undefined,
  w: number,
  h: number,
): void {
  if (!canvas || !gray) return;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0; i < w * h; i++) {
    const v = gray[i];
    const o = i * 4;
    d[o] = v;
    d[o + 1] = v;
    d[o + 2] = v;
    d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

async function seekVideoToTime(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Video frame seek error'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onErr);
    video.currentTime = Math.max(0, Math.min(video.duration || timeSec, timeSec));
  });
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

export function VideoReconstructionPanel({
  videoData,
  activeTxScheme,
  txParams,
  angleParams,
  channelParams,
  rxParams,
  angleRxParams,
}: VideoReconstructionPanelProps) {
  const [targetFps, setTargetFps] = useState<4 | 5 | 8 | 10>(8);
  const [useSyntheticClip, setUseSyntheticClip] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progressCurrent, setProgressCurrent] = useState<number>(0);
  const [progressTotal, setProgressTotal] = useState<number>(0);
  const [progressStatus, setProgressStatus] = useState<string>('');
  const [processError, setProcessError] = useState<string | null>(null);
  const [clip, setClip] = useState<ProcessedVideoClip | null>(null);

  // Separate playback state for Original vs Recovered video players
  const [origPlaying, setOrigPlaying] = useState<boolean>(false);
  const [recPlaying, setRecPlaying] = useState<boolean>(false);
  const [origFrameIdx, setOrigFrameIdx] = useState<number>(0);
  const [recFrameIdx, setRecFrameIdx] = useState<number>(0);

  // Parallel audio track state (processed through existing Step 1/2 audio chain)
  const [rawVideoAudio, setRawVideoAudio] = useState<{
    samples: Float64Array;
    fsHz: number;
    label: string;
  } | null>(null);
  const [audioStatusNote, setAudioStatusNote] = useState<string>(
    'No video audio track loaded yet.',
  );
  const [playingAudioWhich, setPlayingAudioWhich] = useState<'none' | 'orig' | 'rec'>('none');

  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cancelRef = useRef<boolean>(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioNodeRef = useRef<AudioBufferSourceNode | null>(null);

  const videoScheme = mapUnifiedSchemeToVideoScheme(activeTxScheme);
  const isAngle = videoScheme === 'fm' || videoScheme === 'pm';

  // When a real video file is uploaded, switch off synthetic mode and decode its audio track
  useEffect(() => {
    if (!videoData) return;
    setUseSyntheticClip(false);
    setProcessError(null);
    let cancelled = false;

    const extractAudio = async () => {
      if (!videoData.file) {
        setRawVideoAudio(null);
        setAudioStatusNote('Uploaded clip has no raw file buffer for Web Audio decoding.');
        return;
      }
      setAudioStatusNote('Decoding video audio track...');
      try {
        const buf = await videoData.file.arrayBuffer();
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(buf.slice(0));
        await ctx.close();
        if (cancelled) return;
        const ch = decoded.getChannelData(0);
        const maxLen = Math.min(ch.length, Math.floor(30 * decoded.sampleRate));
        const samples = new Float64Array(maxLen);
        for (let i = 0; i < maxLen; i++) samples[i] = ch[i];
        setRawVideoAudio({
          samples,
          fsHz: decoded.sampleRate,
          label: `${videoData.fileName} audio (${(maxLen / decoded.sampleRate).toFixed(1)} s)`,
        });
        setAudioStatusNote(
          `Decoded audio track: ${(maxLen / decoded.sampleRate).toFixed(1)} s @ ${decoded.sampleRate} Hz (routed through active ${activeTxScheme.toUpperCase()} audio chain).`,
        );
      } catch {
        if (cancelled) return;
        setRawVideoAudio(null);
        setAudioStatusNote(
          'No decodable audio track detected in this video file (silent video or unsupported audio codec).',
        );
      }
    };
    extractAudio();
    return () => {
      cancelled = true;
    };
  }, [videoData]);

  // Process the video's audio track in parallel through the EXISTING Step 1/2 audio chain
  const parallelAudioResult: BasebandAudioChainResult | null = useMemo(() => {
    if (!rawVideoAudio || rawVideoAudio.samples.length === 0) return null;
    if (isAngle) {
      return processAngleAudioBasebandChain(
        rawVideoAudio.samples,
        rawVideoAudio.fsHz,
        {
          ...angleParams,
          scheme: videoScheme === 'pm' ? 'pm' : 'fm',
          acV: txParams.acV,
        },
        channelParams,
        {
          demodType: angleRxParams.mode === 'pll_fm' ? 'pll' : angleRxParams.mode,
          useLimiter: angleRxParams.useLimiter,
          limiterThresholdV: 0.25,
          slopeBtHz: angleRxParams.slopeBtKhz * 1000,
          pllLoopBwHz: angleRxParams.pllLoopBwHz,
          pllKvHzPerV: angleRxParams.pllKvHzPerV,
        },
      );
    }
    return processAudioBasebandChain(
      rawVideoAudio.samples,
      rawVideoAudio.fsHz,
      txParams,
      channelParams,
      rxParams,
    );
  }, [
    rawVideoAudio,
    isAngle,
    videoScheme,
    angleParams,
    txParams,
    channelParams,
    rxParams,
    angleRxParams,
  ]);

  const stopParallelAudio = () => {
    if (audioNodeRef.current) {
      try {
        audioNodeRef.current.stop();
        audioNodeRef.current.disconnect();
      } catch {
        // Ignore already stopped
      }
      audioNodeRef.current = null;
    }
    setPlayingAudioWhich('none');
  };

  useEffect(() => {
    return () => {
      cancelRef.current = true;
      stopParallelAudio();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  const handlePlayParallelAudio = (which: 'orig' | 'rec') => {
    if (playingAudioWhich === which) {
      stopParallelAudio();
      return;
    }
    stopParallelAudio();
    if (!parallelAudioResult) return;
    const src =
      which === 'orig' ? parallelAudioResult.originalFull : parallelAudioResult.recoveredFull;
    const { pcm, fsHz } = prepareAudioBufferSamples(src, parallelAudioResult.workFsHz, {
      repeatToMinSec: 0,
      maxSec: 30,
    });
    if (pcm.length === 0) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
      setPlayingAudioWhich('none');
    };
    audioNodeRef.current = node;
    setPlayingAudioWhich(which);
    node.start();
  };

  const handleExportVideoAudioWav = () => {
    if (!parallelAudioResult) return;
    const { pcm, fsHz } = prepareAudioBufferSamples(
      parallelAudioResult.recoveredFull,
      parallelAudioResult.workFsHz,
      { repeatToMinSec: 0, maxSec: 30 },
    );
    const wavBuf = encodeWavMono16(pcm, fsHz);
    const blob = new Blob([wavBuf], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eceg3174_video_audio_${videoScheme}_recovered.wav`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Independent Original Video playback timer
  useEffect(() => {
    if (!origPlaying || !clip || clip.originalFrames.length === 0) return;
    const intervalMs = Math.max(80, Math.round(1000 / clip.fps));
    const timer = window.setInterval(() => {
      setOrigFrameIdx((idx) => (idx + 1) % clip.originalFrames.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [origPlaying, clip]);

  // Independent Recovered Video playback timer
  useEffect(() => {
    if (!recPlaying || !clip || clip.recoveredFrames.length === 0) return;
    const intervalMs = Math.max(80, Math.round(1000 / clip.fps));
    const timer = window.setInterval(() => {
      setRecFrameIdx((idx) => (idx + 1) % clip.recoveredFrames.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [recPlaying, clip]);

  // Repaint Original & Recovered canvases whenever frame indices or clip change
  useEffect(() => {
    if (!clip) return;
    const idx = Math.min(origFrameIdx, Math.max(0, clip.originalFrames.length - 1));
    drawGrayToCanvas(origCanvasRef.current, clip.originalFrames[idx], clip.width, clip.height);
  }, [clip, origFrameIdx]);

  useEffect(() => {
    if (!clip) return;
    const idx = Math.min(recFrameIdx, Math.max(0, clip.recoveredFrames.length - 1));
    drawGrayToCanvas(recCanvasRef.current, clip.recoveredFrames[idx], clip.width, clip.height);
  }, [clip, recFrameIdx]);

  // Core non-blocking video frame rasterization & reconstruction pipeline
  const runVideoPipeline = async (forceSynthetic: boolean) => {
    cancelRef.current = false;
    setOrigPlaying(false);
    setRecPlaying(false);
    setProcessError(null);
    setIsProcessing(true);

    const tStart = performance.now();
    const useSynth = forceSynthetic || !videoData;
    if (forceSynthetic) {
      setUseSyntheticClip(true);
      const synthAudio = generateTestClipAudio(3.0, 16000);
      setRawVideoAudio({
        samples: synthAudio,
        fsHz: 16000,
        label: 'Synthetic Test Pattern Audio (3.0 s, 440/880 Hz)',
      });
      setAudioStatusNote(
        `Synthetic 3.0 s companion audio routed through active ${activeTxScheme.toUpperCase()} audio chain.`,
      );
    }

    try {
      const sourceDurationSec = useSynth ? 3.0 : Math.min(30.0, videoData!.durationSec);
      const totalRequestedFrames = Math.max(1, Math.floor(sourceDurationSec * targetFps));
      const numFrames = Math.min(VIDEO_MAX_FRAMES, totalRequestedFrames);
      const isPartial = totalRequestedFrames > VIDEO_MAX_FRAMES;
      const processedDurationSec = numFrames / targetFps;

      setProgressTotal(numFrames);
      setProgressCurrent(0);
      setProgressStatus(
        `Preparing ${numFrames} frames (${VIDEO_RASTER_WIDTH}x${VIDEO_RASTER_HEIGHT} grayscale @ ${targetFps} fps)...`,
      );

      // Prepare hidden video & scratch canvas if decoding an uploaded video clip
      let videoEl: HTMLVideoElement | null = null;
      let scratchCanvas: HTMLCanvasElement | null = null;
      let scratchCtx: CanvasRenderingContext2D | null = null;

      if (!useSynth && videoData) {
        videoEl = document.createElement('video');
        videoEl.src = videoData.objectUrl;
        videoEl.muted = true;
        videoEl.playsInline = true;
        videoEl.preload = 'auto';
        await new Promise<void>((resolve, reject) => {
          videoEl!.onloadeddata = () => resolve();
          videoEl!.onerror = () => reject(new Error('Could not decode uploaded video frames.'));
        });
        scratchCanvas = document.createElement('canvas');
        scratchCanvas.width = VIDEO_RASTER_WIDTH;
        scratchCanvas.height = VIDEO_RASTER_HEIGHT;
        scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });
      }

      const originalFrames: Uint8ClampedArray[] = [];
      const recoveredFrames: Uint8ClampedArray[] = [];
      const psnrPerFrameDb: number[] = [];
      const corrPerFrame: number[] = [];
      let snrPreSum = 0;
      let snrPreCount = 0;

      for (let f = 0; f < numFrames; f++) {
        if (cancelRef.current) break;

        let origGray: Uint8ClampedArray;
        if (useSynth) {
          origGray = generateTestPatternFrame(f, numFrames);
        } else {
          const tSec = Math.min(sourceDurationSec - 0.01, f / targetFps);
          await seekVideoToTime(videoEl!, tSec);
          if (cancelRef.current) break;
          scratchCtx!.drawImage(videoEl!, 0, 0, VIDEO_RASTER_WIDTH, VIDEO_RASTER_HEIGHT);
          const imgData = scratchCtx!.getImageData(
            0,
            0,
            VIDEO_RASTER_WIDTH,
            VIDEO_RASTER_HEIGHT,
          );
          origGray = rgbaToGrayscale(imgData.data, VIDEO_RASTER_WIDTH * VIDEO_RASTER_HEIGHT);
        }

        const res = processVideoFrameRaster(origGray, {
          scheme: videoScheme,
          txParams,
          angleParams,
          channelParams,
          rxParams,
          angleUseLimiter: angleRxParams.useLimiter,
          frameIndex: f,
        });

        originalFrames.push(res.originalGray);
        recoveredFrames.push(res.recoveredGray);
        psnrPerFrameDb.push(res.metrics.psnrDb);
        corrPerFrame.push(res.metrics.correlation);
        if (res.metrics.snrPreMeasuredDb !== null) {
          snrPreSum += res.metrics.snrPreMeasuredDb;
          snrPreCount++;
        }

        // Paint live frame preview as we go so user sees reconstruction happening in real time!
        drawGrayToCanvas(
          origCanvasRef.current,
          res.originalGray,
          VIDEO_RASTER_WIDTH,
          VIDEO_RASTER_HEIGHT,
        );
        drawGrayToCanvas(
          recCanvasRef.current,
          res.recoveredGray,
          VIDEO_RASTER_WIDTH,
          VIDEO_RASTER_HEIGHT,
        );

        setProgressCurrent(f + 1);
        setProgressStatus(
          `Frame ${f + 1}/${numFrames} · PSNR ${res.metrics.psnrDb.toFixed(1)} dB · r = ${res.metrics.correlation.toFixed(3)}`,
        );

        // Yield back to browser UI event loop after every frame (strictly non-blocking!)
        await yieldToBrowser();
      }

      const elapsedMs = performance.now() - tStart;
      const count = psnrPerFrameDb.length;
      if (count > 0) {
        const meanPsnrDb = psnrPerFrameDb.reduce((a, b) => a + b, 0) / count;
        const meanCorrelation = corrPerFrame.reduce((a, b) => a + b, 0) / count;
        setClip({
          sourceLabel: useSynth
            ? 'Synthetic Moving Test Pattern (3.0 s)'
            : `${videoData!.fileName} (${videoData!.durationSec.toFixed(1)} s)`,
          fps: targetFps,
          width: VIDEO_RASTER_WIDTH,
          height: VIDEO_RASTER_HEIGHT,
          sourceDurationSec,
          processedDurationSec: count / targetFps,
          isPartial: isPartial || cancelRef.current,
          wasCancelled: cancelRef.current,
          originalFrames,
          recoveredFrames,
          psnrPerFrameDb,
          corrPerFrame,
          meanPsnrDb,
          meanCorrelation,
          meanSnrPreMeasuredDb: snrPreCount > 0 ? snrPreSum / snrPreCount : null,
          elapsedMs,
          schemeLabel: activeTxScheme.toUpperCase(),
        });
        setOrigFrameIdx(0);
        setRecFrameIdx(0);
      }
    } catch (err) {
      setProcessError(
        err instanceof Error ? err.message : 'Failed to process video frames.',
      );
    } finally {
      setIsProcessing(false);
    }
  };

  // Middle scanline (row 36 of 72) comparison for the currently displayed recovered frame
  const scanlineSeries: PlotSeries[] = useMemo(() => {
    if (!clip || clip.recoveredFrames.length === 0) return [];
    const idx = Math.min(recFrameIdx, clip.recoveredFrames.length - 1);
    const orig = clip.originalFrames[idx];
    const rec = clip.recoveredFrames[idx];
    const row = Math.floor(clip.height / 2);
    const x = new Float64Array(clip.width);
    const yOrig = new Float64Array(clip.width);
    const yRec = new Float64Array(clip.width);
    for (let c = 0; c < clip.width; c++) {
      x[c] = c;
      yOrig[c] = (orig[row * clip.width + c] / 255) * 2 - 1;
      yRec[c] = (rec[row * clip.width + c] / 255) * 2 - 1;
    }
    return [
      { label: 'Original Scanline m(t)', x, y: yOrig, color: '#0F172A', lineWidth: 1.8 },
      { label: 'Recovered Scanline m_hat(t)', x, y: yRec, color: '#2563EB', lineWidth: 1.5 },
    ];
  }, [clip, recFrameIdx]);

  const activeDurationSec = useSyntheticClip ? 3.0 : videoData ? videoData.durationSec : 0;
  const projectedFrames = Math.floor(activeDurationSec * targetFps);
  const willBePartial = projectedFrames > VIDEO_MAX_FRAMES;

  const currentRecPsnr =
    clip && clip.psnrPerFrameDb.length > 0
      ? clip.psnrPerFrameDb[Math.min(recFrameIdx, clip.psnrPerFrameDb.length - 1)]
      : null;
  const currentRecCorr =
    clip && clip.corrPerFrame.length > 0
      ? clip.corrPerFrame[Math.min(recFrameIdx, clip.corrPerFrame.length - 1)]
      : null;

  return (
    <div className="space-y-4" data-testid="video-reconstruction-panel">
      {/* Control Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Film className="w-4 h-4 text-blue-600" aria-hidden="true" />
              <span>Video Raster-Scan Reconstruction (S3-06 · 96x72 Grayscale)</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Each frame is downscaled to 96x72 grayscale, raster-scanned into a 1-D baseband signal,
              transmitted through the active{' '}
              <span className="font-mono font-semibold text-slate-900">
                {activeTxScheme.toUpperCase()}
              </span>{' '}
              modulator & channel (
              {channelParams.awgnEnabled
                ? channelParams.awgnMode === 'snr_pre'
                  ? `AWGN SNR_pre = ${channelParams.targetSnrPreDb.toFixed(1)} dB`
                  : `AWGN N0 = ${channelParams.n0DbmPerHz} dBm/Hz`
                : 'Noiseless channel'}
              {channelParams.ltiType !== 'none' ? `, LTI: ${channelParams.ltiType}` : ''}),
              demodulated, and rebuilt into video frames.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="text-slate-600">Rate (&lt;=10 fps):</span>
              <select
                data-testid="video-fps-select"
                value={targetFps}
                disabled={isProcessing}
                onChange={(e) => setTargetFps(Number(e.target.value) as 4 | 5 | 8 | 10)}
                className="px-2 py-1 border border-slate-300 rounded bg-white font-mono text-slate-900"
              >
                <option value={4}>4 fps (up to 30 s)</option>
                <option value={5}>5 fps (up to 24 s)</option>
                <option value={8}>8 fps (up to 15 s)</option>
                <option value={10}>10 fps (up to 12 s)</option>
              </select>
            </label>

            {videoData && (
              <button
                type="button"
                data-testid="video-process-uploaded-btn"
                disabled={isProcessing}
                onClick={() => runVideoPipeline(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Process Uploaded Video</span>
              </button>
            )}

            <button
              type="button"
              data-testid="video-run-synthetic-btn"
              disabled={isProcessing}
              onClick={() => runVideoPipeline(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-blue-200 bg-blue-50 text-blue-800 font-medium hover:bg-blue-100 disabled:opacity-50"
            >
              <Film className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Run Synthetic Test Clip (3 s)</span>
            </button>

            {isProcessing && (
              <button
                type="button"
                data-testid="video-cancel-btn"
                onClick={() => {
                  cancelRef.current = true;
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-red-600 text-white font-medium hover:bg-red-700"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            )}
          </div>
        </div>

        {/* Partial-clip notice when duration * fps > 120 frames */}
        {(willBePartial || clip?.isPartial) && (
          <div
            data-testid="video-partial-notice"
            className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2"
          >
            {clip?.wasCancelled
              ? `Processing cancelled early: showing ${clip.recoveredFrames.length} reconstructed frames (${clip.processedDurationSec.toFixed(1)} s of ${clip.sourceDurationSec.toFixed(1)} s).`
              : `Partial clip notice: at ${targetFps} fps, browser processing is capped at ${VIDEO_MAX_FRAMES} frames (${(VIDEO_MAX_FRAMES / targetFps).toFixed(1)} s) to stay responsive. Select 4 fps to process a full 30.0 s clip.`}
          </div>
        )}

        {/* Non-blocking Progress Bar */}
        {(isProcessing || progressTotal > 0) && (
          <div data-testid="video-progress-block" className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-600">
              <span>{progressStatus || 'Ready'}</span>
              <span>
                {progressCurrent} / {progressTotal} frames (
                {progressTotal > 0 ? Math.round((progressCurrent / progressTotal) * 100) : 0}%)
              </span>
            </div>
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
              <div
                data-testid="video-progress-bar"
                className={`h-full transition-all duration-75 ${
                  isProcessing ? 'bg-blue-600' : 'bg-emerald-600'
                }`}
                style={{
                  width: `${
                    progressTotal > 0 ? Math.min(100, (progressCurrent / progressTotal) * 100) : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {processError && (
          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
            {processError}
          </div>
        )}
      </div>

      {/* Side-by-Side Original vs Recovered Video Players (SEPARATE Play/Pause Controls) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Left: Original Grayscale Video */}
        <div
          data-testid="video-original-card"
          className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                Original Video (96x72 Grayscale)
              </h3>
              <p className="text-[11px] text-slate-500">
                {clip ? clip.sourceLabel : 'Upload a video <= 30 s or run the 3 s test clip'}
              </p>
            </div>
            <button
              type="button"
              data-testid="video-orig-play-btn"
              disabled={!clip || clip.originalFrames.length === 0}
              onClick={() => setOrigPlaying((p) => !p)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {origPlaying ? (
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
          </div>

          <div className="bg-slate-950 rounded-md overflow-hidden flex items-center justify-center aspect-[4/3] border border-slate-800">
            <canvas
              ref={origCanvasRef}
              data-testid="video-original-canvas"
              width={VIDEO_RASTER_WIDTH}
              height={VIDEO_RASTER_HEIGHT}
              className="w-full h-full object-contain [image-rendering:pixelated]"
            />
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600">
            <span>
              Frame {clip ? origFrameIdx + 1 : 0} / {clip ? clip.originalFrames.length : 0}
            </span>
            <span>{clip ? `${clip.fps} fps · ${(origFrameIdx / clip.fps).toFixed(2)} s` : '—'}</span>
          </div>
        </div>

        {/* Right: Recovered Video through Selected Modulation + Channel */}
        <div
          data-testid="video-recovered-card"
          className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                Recovered Video ({clip ? clip.schemeLabel : activeTxScheme.toUpperCase()} + Channel)
              </h3>
              <p className="text-[11px] text-slate-500">
                Demodulated 1-D scanline rebuilt to 96x72 (low SNR = snow, echo = ghosting)
              </p>
            </div>
            <button
              type="button"
              data-testid="video-rec-play-btn"
              disabled={!clip || clip.recoveredFrames.length === 0}
              onClick={() => setRecPlaying((p) => !p)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {recPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Pause Recovered</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Play Recovered</span>
                </>
              )}
            </button>
          </div>

          <div className="bg-slate-950 rounded-md overflow-hidden flex items-center justify-center aspect-[4/3] border border-slate-800">
            <canvas
              ref={recCanvasRef}
              data-testid="video-recovered-canvas"
              width={VIDEO_RASTER_WIDTH}
              height={VIDEO_RASTER_HEIGHT}
              className="w-full h-full object-contain [image-rendering:pixelated]"
            />
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600">
            <span>
              Frame {clip ? recFrameIdx + 1 : 0} / {clip ? clip.recoveredFrames.length : 0}
            </span>
            <span>
              {currentRecPsnr !== null && currentRecCorr !== null
                ? `Frame PSNR: ${currentRecPsnr.toFixed(2)} dB · r = ${currentRecCorr.toFixed(4)}`
                : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Measured Quality Readouts & 1-D Scanline Plot */}
      {clip && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div
            data-testid="video-quality-readouts"
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs"
          >
            <h3 className="font-semibold text-slate-900 uppercase tracking-wide">
              Measured Video Reconstruction Readouts
            </h3>
            <div className="space-y-1.5 font-mono tabular-nums">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="font-sans text-slate-600">Mean Clip PSNR</span>
                <span className="font-semibold text-blue-700">{clip.meanPsnrDb.toFixed(2)} dB</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="font-sans text-slate-600">Mean Pearson Correlation r</span>
                <span className="font-semibold text-slate-900">
                  {clip.meanCorrelation.toFixed(4)}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="font-sans text-slate-600">Measured Channel SNR_pre</span>
                <span className="text-slate-900">
                  {clip.meanSnrPreMeasuredDb !== null
                    ? `${clip.meanSnrPreMeasuredDb.toFixed(2)} dB`
                    : 'Noiseless (AWGN off)'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="font-sans text-slate-600">Frames / Rate</span>
                <span className="text-slate-900">
                  {clip.recoveredFrames.length} frames @ {clip.fps} fps
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="font-sans text-slate-600">Processing Time</span>
                <span className="text-slate-700">
                  {(clip.elapsedMs / 1000).toFixed(2)} s (
                  {(clip.elapsedMs / Math.max(1, clip.recoveredFrames.length)).toFixed(1)} ms/frame)
                </span>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              Change modulation (e.g. AM vs FM) or Channel SNR in the left sidebar and click{' '}
              <strong>Run Synthetic Test Clip</strong> / <strong>Process Uploaded Video</strong> to
              compare picture quality and snow.
            </p>
          </div>

          <div className="lg:col-span-2">
            <PlotCanvas
              title="1-D Raster Scanline Comparison (Row 36 of 72)"
              subtitle="Shows how additive channel noise on the 1-D demodulated baseband scanline produces 2-D snow"
              xLabel="Horizontal Pixel Column (0 to 95)"
              yLabel="Normalized Luminance m(t)"
              series={scanlineSeries}
              heightPx={220}
              testId="video-scanline-plot"
            />
          </div>
        </div>
      )}

      {/* Parallel Video Audio Track Card (routed through existing Step 1/2 audio chain) */}
      <div
        data-testid="video-parallel-audio-card"
        className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              <span>Parallel Video Audio Track (Active {activeTxScheme.toUpperCase()} Audio Chain)</span>
            </h3>
            <p className="text-[11px] text-slate-600 mt-0.5">{audioStatusNote}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              data-testid="video-audio-orig-btn"
              disabled={!parallelAudioResult}
              onClick={() => handlePlayParallelAudio('orig')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {playingAudioWhich === 'orig' ? (
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{playingAudioWhich === 'orig' ? 'Pause Orig Audio' : 'Play Orig Audio'}</span>
            </button>
            <button
              type="button"
              data-testid="video-audio-rec-btn"
              disabled={!parallelAudioResult}
              onClick={() => handlePlayParallelAudio('rec')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {playingAudioWhich === 'rec' ? (
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{playingAudioWhich === 'rec' ? 'Pause Rec Audio' : 'Play Rec Audio'}</span>
            </button>
            {playingAudioWhich !== 'none' && (
              <button
                type="button"
                onClick={stopParallelAudio}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              >
                <Square className="w-3 h-3" aria-hidden="true" />
                <span>Stop</span>
              </button>
            )}
            <button
              type="button"
              data-testid="video-audio-export-btn"
              disabled={!parallelAudioResult}
              onClick={handleExportVideoAudioWav}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export Audio WAV</span>
            </button>
          </div>
        </div>

        {parallelAudioResult && (
          <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono tabular-nums text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-1.5">
            <span>Track: {rawVideoAudio?.label}</span>
            <span>Audio Correlation r = {parallelAudioResult.correlation.toFixed(4)}</span>
            <span>
              Audio SNR_out ={' '}
              {parallelAudioResult.snrOutMeasuredDb !== null
                ? `${parallelAudioResult.snrOutMeasuredDb.toFixed(2)} dB`
                : 'Noiseless'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
