/**
 * Interactive Source -> Tx -> Channel -> Rx -> Sink block diagram
 * with exact course frequency-scaling note.
 */

import { ArrowRight } from 'lucide-react';
import type { InputParams, SimulationMode } from '../dsp/types';

export type ChainStage = 'source' | 'tx' | 'channel' | 'rx' | 'sink';

interface BlockDiagramProps {
  inputParams: InputParams;
  simMode: SimulationMode;
  activeStage: ChainStage;
  onSelectStage: (stage: ChainStage) => void;
  warningCount: number;
  hasModulator?: boolean;
  realWorldFcHz?: string;
  txSchemeLabel?: string;
  txMetric?: string;
  channelLabel?: string;
  channelMetric?: string;
  rxLabel?: string;
  rxMetric?: string;
}

const SIGNAL_LABELS: Record<InputParams['signalType'], string> = {
  sine: 'Sine (cos)',
  triangle: 'Triangle',
  pulse_train: 'Pulse train',
  square: 'Square wave',
  two_tone: 'Two-tone',
  audio: 'Audio clip',
  video: 'Video clip',
};

export const SCALE_NOTE_TEXT =
  'Simulation runs at reduced frequencies for speed. Shapes and ratios (fc/fm, beta, mu, bandwidth/fm) match a real system. Multiply every frequency by the same factor to get real values.';

export function BlockDiagram({
  inputParams,
  simMode,
  activeStage,
  onSelectStage,
  warningCount,
  hasModulator = false,
  realWorldFcHz = '',
  txSchemeLabel,
  txMetric,
  channelLabel,
  channelMetric,
  rxLabel,
  rxMetric,
}: BlockDiagramProps) {
  const realFcNum = Number(realWorldFcHz);
  const scaleFactorNote =
    hasModulator && realWorldFcHz.trim() !== '' && Number.isFinite(realFcNum) && realFcNum > 0
      ? ` (scale factor ${(realFcNum / Math.max(1, inputParams.fcHz)).toFixed(1)}x for real fc = ${(realFcNum / 1e6).toFixed(3)} MHz)`
      : '';

  const stages: Array<{
    id: ChainStage;
    title: string;
    subtitle: string;
    metric: string;
  }> = [
    {
      id: 'source',
      title: 'Information Source',
      subtitle: SIGNAL_LABELS[inputParams.signalType],
      metric:
        inputParams.signalType === 'audio' || inputParams.signalType === 'video'
          ? 'Media input (<= 30 s)'
          : `f1=${inputParams.f1Hz} Hz · A=${inputParams.ampV.toFixed(2)} V`,
    },
    {
      id: 'tx',
      title: 'Transmitter (Tx)',
      subtitle: txSchemeLabel ?? 'AM / DSB / SSB / VSB',
      metric: hasModulator
        ? (txMetric ?? `fc=${(inputParams.fcHz / 1000).toFixed(1)} kHz`)
        : 'Modulators in Chunk 3',
    },
    {
      id: 'channel',
      title: 'Channel',
      subtitle: channelLabel ?? 'Ideal Wire',
      metric: channelMetric ?? 'L=0 dB · Noiseless',
    },
    {
      id: 'rx',
      title: 'Receiver (Rx)',
      subtitle: rxLabel ?? 'Env / Coherent / Loops',
      metric: rxMetric ?? 'Active (Chunk 4)',
    },
    {
      id: 'sink',
      title: 'Destination (Sink)',
      subtitle: 'Displays & Readouts',
      metric: `fs=${(inputParams.fsHz / 1000).toFixed(1)} kHz · ${(inputParams.durationSec * 1000).toFixed(1)} ms`,
    },
  ];

  return (
    <section
      aria-label="Communication system block diagram"
      className="bg-white border border-slate-200 rounded-lg px-4 py-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-900">System Signal Chain</span>
          <span aria-hidden="true">·</span>
          <span>
            Mode:{' '}
            <strong className="font-medium text-slate-800">
              {simMode === 'passband'
                ? 'Passband (Scaled Theory Mode)'
                : 'Baseband (Complex-Envelope Media Mode)'}
            </strong>
          </span>
        </div>
        {warningCount > 0 && (
          <span className="font-mono tabular-nums text-amber-700 font-medium">
            {warningCount} active {warningCount === 1 ? 'warning' : 'warnings'}
          </span>
        )}
      </div>

      <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2">
        {stages.map((stage, idx) => {
          const isSelected = activeStage === stage.id;
          return (
            <div key={stage.id} className="flex-1 flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => onSelectStage(stage.id)}
                className={`w-full text-left px-3 py-2 rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  isSelected
                    ? 'bg-blue-50/70 border-blue-600 text-slate-900'
                    : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100/80 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 truncate">{stage.title}</div>
                <div className="text-xs text-slate-600 truncate mt-0.5">{stage.subtitle}</div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate mt-1">
                  {stage.metric}
                </div>
              </button>
              {idx < stages.length - 1 && (
                <ArrowRight
                  className="hidden lg:block w-4 h-4 text-slate-400 shrink-0"
                  aria-hidden="true"
                />
              )}
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-slate-600 leading-snug">
        <strong className="font-medium text-slate-800">Scale note:</strong> {SCALE_NOTE_TEXT}
        {scaleFactorNote}
      </p>
    </section>
  );
}
