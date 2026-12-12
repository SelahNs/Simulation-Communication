/**
 * Shared pure-DSP TypeScript types for ECEG-3174 Communication Systems Simulator.
 * All frequencies are in Hz (never rad/s omega), times in seconds, powers in Watts (1 ohm).
 */

export interface Complex {
  re: number;
  im: number;
}

export type SignalType =
  | 'sine'
  | 'triangle'
  | 'pulse_train'
  | 'square'
  | 'two_tone'
  | 'audio'
  | 'video';

export type WindowType = 'rect' | 'hann' | 'hamming' | 'blackman';

export type WorkspaceTab = 'modulation' | 'transforms' | 'tuner' | 'noise_systems' | 'theory';

export type SimulationMode = 'passband' | 'baseband';

export type ModulationType = 'am' | 'dsb_sc' | 'ssb' | 'vsb' | 'fm' | 'pm';

export type AmGeneratorModel = 'ideal' | 'square_law' | 'switching';

export type SsbSideband = 'usb' | 'lsb';

export type SsbMethod = 'hilbert' | 'filter';

export type VsbRollOff = 'raised_cosine' | 'linear';

export type DemodulatorType = 'envelope' | 'coherent' | 'squaring_loop' | 'costas_loop';

export type ChannelFilterType = 'none' | 'rc_lpf' | 'echo' | 'ideal_bpf';

export type NoiseMode = 'snr_pre' | 'n0_pr';

export interface InputParams {
  signalType: SignalType;
  f1Hz: number;
  ampV: number;
  dcOffsetV: number;
  dutyCycle: number; // 0.05..0.95 for square / pulse_train
  f2Hz: number;
  amp2V: number;
  fsHz: number;
  durationSec: number;
  fcHz: number;
  windowType: WindowType;
  spectrumScale: 'linear' | 'db';
}

export interface SampledSignal {
  samples: Float64Array;
  tSec: Float64Array;
  fsHz: number;
  name: string;
  unit: string;
}

export interface ComplexSignal {
  re: Float64Array;
  im: Float64Array;
  tSec: Float64Array;
  fsHz: number;
}

export interface SpectrumResult {
  fHz: Float64Array;
  re: Float64Array;
  im: Float64Array;
  magnitude: Float64Array;
  magnitudeDb: Float64Array;
  phaseRad: Float64Array;
  powerLinear: Float64Array;
  oneSided: boolean;
  nFft: number;
  dfHz: number;
}

export interface SignalStats {
  meanV: number;
  dcPowerWatt: number;
  acVarianceV2: number;
  totalPowerWatt: number;
  rmsV: number;
  peakAbsV: number;
  minV: number;
  maxV: number;
}

export interface WindowMetrics {
  coherentGain: number;
  noisePowerGain: number;
  enbwBins: number;
}

export interface SpectralPeak {
  fHz: number;
  amplitude: number;
  magnitudeDb: number;
  label: string;
}

export type WarningSeverity = 'warning' | 'error' | 'note';

export interface WarningItem {
  id: string;
  severity: WarningSeverity;
  code: string;
  title: string;
  detail: string;
}

export interface MeasuredVsTheory {
  id: string;
  label: string;
  unit: string;
  measured: number | null;
  theory: number | null;
  diffText: string;
  note?: string;
}

export type TestStatus = 'PASS' | 'FAIL' | 'NOT EXECUTED' | 'DEFERRED';

export interface TheoryCheckRow {
  id: string;
  group: 'F' | 'A' | 'B' | 'N' | 'X' | 'Y' | 'Z';
  title: string;
  expected: string;
  actual: string;
  diff: string;
  tolerance: string;
  status: TestStatus;
  methodNote?: string;
}

export interface UploadedAudioData {
  fileName: string;
  samples: Float64Array;
  sampleRateHz: number;
  durationSec: number;
  truncatedTo30s: boolean;
  objectUrl: string;
}

export interface UploadedVideoData {
  fileName: string;
  durationSec: number;
  widthPx: number;
  heightPx: number;
  objectUrl: string;
  file?: File;
}
