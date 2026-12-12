/**
 * S3-04 Link Budget & Noise-Figure Workbench Panel (ECEG-3174 Chapter 4).
 *
 * Covers:
 * - Full editable link budget (Pt, Gt, Gr, f, R, FSPL, L_cable, L_misc, Pr in dBm/dBW, sensitivity & margin)
 * - Thermal noise k*T*B (or direct noise floor for N7)
 * - Interactive Friis cascade editor (add/remove/reorder stages, LNA-first vs Mixer-first, WARN-FRIIS-LINEAR-VS-DB)
 * - Course scenarios N2 (+6 dBi & 85 MHz variants), N3, N7, and AM Receiver slide example (10 kHz assumed BW)
 * - "Feed SNR to Channel" action that pushes computed SNR_out directly to Modulation Lab AWGN channel
 */

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import {
  computeLinkSweep,
  evaluateLinkBudgetScenario,
  FRIIS_PRESETS,
  LINK_BUDGET_PRESETS,
  type FriisStageItem,
  type LinkBudgetScenario,
} from '../dsp/linkBudget';
import { dbmToDbw, dbwToDbm } from '../dsp/math';
import { PlotCanvas, type PlotMarker, type PlotSeries } from './PlotCanvas';

interface LinkBudgetPanelProps {
  onFeedSnrToChannel?: (snrDb: number, sourceLabel: string) => void;
  onJumpToModulationLab?: () => void;
  lastFedChannelNote?: string | null;
}

type LinkPresetKey = keyof typeof LINK_BUDGET_PRESETS;

const PRESET_ORDER: LinkPresetKey[] = [
  'n2_100mhz',
  'n2_6dbi',
  'n2_85mhz_50km',
  'n2_85mhz_75km',
  'n3_5ghz',
  'n7_hf_ssb',
  'am_rx_slide',
];

function cloneScenario(key: LinkPresetKey): LinkBudgetScenario {
  const base = LINK_BUDGET_PRESETS[key];
  return {
    ...base,
    stages: base.stages.map((s) => ({ ...s })),
  };
}

export function LinkBudgetPanel({
  onFeedSnrToChannel,
  onJumpToModulationLab,
  lastFedChannelNote,
}: LinkBudgetPanelProps) {
  const [scenario, setScenario] = useState<LinkBudgetScenario>(() => cloneScenario('n2_100mhz'));

  const analysis = useMemo(() => evaluateLinkBudgetScenario(scenario), [scenario]);
  const sweep = useMemo(() => computeLinkSweep(scenario), [scenario]);

  const loadPreset = (key: LinkPresetKey) => {
    setScenario(cloneScenario(key));
  };

  const loadFriisPreset = (key: keyof typeof FRIIS_PRESETS) => {
    setScenario((prev) => ({
      ...prev,
      stages: FRIIS_PRESETS[key].stages.map((s, idx) => ({ ...s, id: `${s.id}-${idx}` })),
    }));
  };

  const updateStage = (idx: number, patch: Partial<FriisStageItem>) => {
    setScenario((prev) => {
      const next = prev.stages.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      return { ...prev, stages: next };
    });
  };

  const moveStage = (idx: number, dir: -1 | 1) => {
    setScenario((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.stages.length) return prev;
      const next = [...prev.stages];
      const tmp = next[idx];
      next[idx] = next[target];
      next[target] = tmp;
      return { ...prev, stages: next };
    });
  };

  const removeStage = (idx: number) => {
    setScenario((prev) => {
      if (prev.stages.length <= 1) return prev;
      return { ...prev, stages: prev.stages.filter((_, i) => i !== idx) };
    });
  };

  const addStage = () => {
    setScenario((prev) => ({
      ...prev,
      stages: [
        ...prev.stages,
        {
          id: `st-${Date.now()}-${prev.stages.length}`,
          name: `Stage ${prev.stages.length + 1}`,
          gainDb: 10,
          nfDb: 6,
        },
      ],
    }));
  };

  const swapFirstTwoStages = () => {
    moveStage(0, 1);
  };

  // --- Plot Series ---
  const prSweepSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Received Power P_r (dBm)',
        x: sweep.xValues,
        y: sweep.prDbm,
        color: '#2563EB',
        lineWidth: 2.2,
      },
    ],
    [sweep],
  );

  const prSweepMarkers: PlotMarker[] = useMemo(
    () => [
      {
        axis: 'y',
        value: analysis.sensitivityDbm,
        label: `Sensitivity S_min (${analysis.sensitivityDbm.toFixed(1)} dBm)`,
        color: '#DC2626',
      },
      {
        axis: 'x',
        value: sweep.currentX,
        label: `Operating (${sweep.currentX.toFixed(1)})`,
        color: '#059669',
      },
    ],
    [analysis.sensitivityDbm, sweep.currentX],
  );

  const snrSweepSeries: PlotSeries[] = useMemo(
    () => [
      {
        label: 'Output SNR_out = SNR_in - NF (dB)',
        x: sweep.xValues,
        y: sweep.snrOutDb,
        color: '#7C3AED',
        lineWidth: 2.2,
      },
    ],
    [sweep],
  );

  const snrSweepMarkers: PlotMarker[] = useMemo(
    () => [
      {
        axis: 'y',
        value: scenario.requiredSnrOutDb,
        label: `Required SNR (${scenario.requiredSnrOutDb.toFixed(1)} dB)`,
        color: '#DC2626',
      },
      {
        axis: 'x',
        value: sweep.currentX,
        label: `Operating (${sweep.currentX.toFixed(1)})`,
        color: '#059669',
      },
    ],
    [scenario.requiredSnrOutDb, sweep.currentX],
  );

  const handleFeedClick = () => {
    if (!onFeedSnrToChannel) return;
    onFeedSnrToChannel(analysis.channelFeedSnrDb, scenario.label);
  };

  return (
    <div className="space-y-4" data-testid="link-budget-panel">
      {/* Course Scenario Presets Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              S3-04 RF Link Budget, Thermal Noise (kTB) & Friis Noise-Figure Workbench
            </h2>
            <p className="text-xs text-slate-600">
              {
                'P_r = P_t + G_t + G_r - FSPL - L_cable - L_misc; FSPL = 20 log10(4 pi R / lambda); SNR_out = SNR_in - NF_total. All inputs are editable.'
              }
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="feed-snr-to-channel-btn"
              onClick={handleFeedClick}
              disabled={!onFeedSnrToChannel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                Feed SNR_out ({analysis.channelFeedSnrDb.toFixed(1)} dB) to Channel
              </span>
            </button>
            {lastFedChannelNote && onJumpToModulationLab && (
              <button
                type="button"
                data-testid="jump-to-mod-lab-btn"
                onClick={onJumpToModulationLab}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 transition-colors"
              >
                <span>Open Modulation Lab</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Preset Buttons */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
          {PRESET_ORDER.map((key) => {
            const p = LINK_BUDGET_PRESETS[key];
            const active = scenario.presetId === key;
            return (
              <button
                key={key}
                type="button"
                data-testid={`lb-preset-${key}`}
                onClick={() => loadPreset(key)}
                className={`px-2.5 py-1 text-xs rounded-md border font-medium transition-colors ${
                  active
                    ? 'bg-blue-50 border-blue-300 text-blue-900'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        {/* Scenario Description / Provenance Note / Channel Feed Confirmation */}
        <div className="space-y-1.5 text-xs">
          <div className="text-slate-700">{scenario.description}</div>
          {scenario.note && (
            <div
              data-testid="scenario-provenance-note"
              className="flex items-center gap-1.5 text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
              <span>{scenario.note}</span>
            </div>
          )}
          {lastFedChannelNote && (
            <div
              data-testid="channel-feed-confirmation"
              className="flex items-center gap-1.5 text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>
                {lastFedChannelNote}
                {analysis.channelFeedClamped &&
                  ` (clamped from ${analysis.snrOutDb.toFixed(1)} dB to Channel AWGN range [-15, 60] dB)`}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Main Editable Inputs + Live Budget Readouts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Editable RF Link & Noise Inputs */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">1. Editable Link & Noise Inputs</h3>
            <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50 text-[11px]">
              {(
                [
                  ['fspl', 'FSPL (f, R)'],
                  ['direct_loss', 'Direct Loss'],
                  ['direct_pr', 'Direct P_r'],
                ] as const
              ).map(([mode, lbl]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setScenario((p) => ({ ...p, pathMode: mode }))}
                  className={`px-2 py-0.5 rounded font-medium ${
                    scenario.pathMode === mode
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {scenario.pathMode === 'direct_pr' ? (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Received Power P_r (dBW)</span>
                <input
                  type="number"
                  step="0.5"
                  value={scenario.directPrDbw}
                  onChange={(e) =>
                    setScenario((p) => ({ ...p, directPrDbw: Number(e.target.value) }))
                  }
                  className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded"
                />
                <div className="text-[11px] font-mono text-slate-500">
                  = {dbwToDbm(scenario.directPrDbw).toFixed(2)} dBm
                </div>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Required SNR_out (dB)</span>
                <input
                  type="number"
                  step="1"
                  value={scenario.requiredSnrOutDb}
                  onChange={(e) =>
                    setScenario((p) => ({ ...p, requiredSnrOutDb: Number(e.target.value) }))
                  }
                  className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded"
                />
              </label>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Pt (dBm)</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number(scenario.ptDbm.toFixed(2))}
                  onChange={(e) => setScenario((p) => ({ ...p, ptDbm: Number(e.target.value) }))}
                  className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                />
                <div className="text-[10px] font-mono text-slate-500">
                  {analysis.ptDbw.toFixed(2)} dBW ·{' '}
                  {analysis.ptWatt >= 1
                    ? `${analysis.ptWatt.toFixed(1)} W`
                    : `${(analysis.ptWatt * 1000).toFixed(2)} mW`}
                </div>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Gt (dBi)</span>
                <input
                  type="number"
                  step="1"
                  value={scenario.gtDbi}
                  onChange={(e) => setScenario((p) => ({ ...p, gtDbi: Number(e.target.value) }))}
                  className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Gr (dBi)</span>
                <input
                  type="number"
                  step="1"
                  value={scenario.grDbi}
                  onChange={(e) => setScenario((p) => ({ ...p, grDbi: Number(e.target.value) }))}
                  className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                />
              </label>

              {scenario.pathMode === 'fspl' ? (
                <>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Frequency f (MHz)</span>
                    <input
                      type="number"
                      step="1"
                      value={Number((scenario.freqHz / 1e6).toFixed(3))}
                      onChange={(e) =>
                        setScenario((p) => ({
                          ...p,
                          freqHz: Math.max(0.001, Number(e.target.value) || 1) * 1e6,
                        }))
                      }
                      className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                    />
                    <div className="text-[10px] font-mono text-slate-500">
                      lambda = {analysis.wavelengthM.toFixed(3)} m
                    </div>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Distance R (km)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={Number((scenario.distanceM / 1000).toFixed(3))}
                      onChange={(e) =>
                        setScenario((p) => ({
                          ...p,
                          distanceM: Math.max(0.001, Number(e.target.value) || 0.1) * 1000,
                        }))
                      }
                      className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                    />
                  </label>
                </>
              ) : (
                <label className="space-y-1 col-span-2">
                  <span className="font-medium text-slate-700">Path Loss L_path (dB)</span>
                  <input
                    type="number"
                    step="1"
                    value={scenario.directPathLossDb}
                    onChange={(e) =>
                      setScenario((p) => ({ ...p, directPathLossDb: Number(e.target.value) }))
                    }
                    className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                  />
                </label>
              )}

              <label className="space-y-1">
                <span className="font-medium text-slate-700">L_cable (dB)</span>
                <input
                  type="number"
                  step="0.5"
                  value={scenario.cableLossDb}
                  onChange={(e) =>
                    setScenario((p) => ({ ...p, cableLossDb: Number(e.target.value) || 0 }))
                  }
                  className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700">L_misc (dB)</span>
                <input
                  type="number"
                  step="0.5"
                  value={scenario.miscLossDb}
                  onChange={(e) =>
                    setScenario((p) => ({ ...p, miscLossDb: Number(e.target.value) || 0 }))
                  }
                  className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700">Sensitivity S_min (dBm)</span>
                <input
                  type="number"
                  step="1"
                  value={scenario.sensitivityDbm}
                  onChange={(e) =>
                    setScenario((p) => ({ ...p, sensitivityDbm: Number(e.target.value) }))
                  }
                  className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                />
                <div className="text-[10px] font-mono text-slate-500">
                  = {dbmToDbw(scenario.sensitivityDbm).toFixed(1)} dBW
                </div>
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700">Req SNR_out (dB)</span>
                <input
                  type="number"
                  step="1"
                  value={scenario.requiredSnrOutDb}
                  onChange={(e) =>
                    setScenario((p) => ({ ...p, requiredSnrOutDb: Number(e.target.value) }))
                  }
                  className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                />
              </label>
            </div>
          )}

          {/* Thermal Noise / Direct Noise Input */}
          <div className="pt-2.5 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800">Input Noise Floor Model</span>
              <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50 text-[11px]">
                <button
                  type="button"
                  onClick={() => setScenario((p) => ({ ...p, noiseMode: 'thermal_ktb' }))}
                  className={`px-2 py-0.5 rounded font-medium ${
                    scenario.noiseMode === 'thermal_ktb'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Thermal kTB
                </button>
                <button
                  type="button"
                  onClick={() => setScenario((p) => ({ ...p, noiseMode: 'direct_noise' }))}
                  className={`px-2 py-0.5 rounded font-medium ${
                    scenario.noiseMode === 'direct_noise'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Direct P_N (dBW)
                </button>
              </div>
            </div>

            {scenario.noiseMode === 'thermal_ktb' ? (
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">
                    Noise Bandwidth B (kHz)
                    {scenario.noiseBwLabel && (
                      <span
                        data-testid="assumed-bw-label"
                        className="ml-1 text-[10px] font-semibold text-amber-800"
                      >
                        ({scenario.noiseBwLabel})
                      </span>
                    )}
                  </span>
                  <input
                    type="number"
                    step="1"
                    value={Number((scenario.noiseBwHz / 1000).toFixed(3))}
                    onChange={(e) =>
                      setScenario((p) => ({
                        ...p,
                        noiseBwHz: Math.max(0.01, Number(e.target.value) || 1) * 1000,
                      }))
                    }
                    className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Temperature T (K)</span>
                  <input
                    type="number"
                    step="10"
                    value={scenario.tempKelvin}
                    onChange={(e) =>
                      setScenario((p) => ({
                        ...p,
                        tempKelvin: Math.max(1, Number(e.target.value) || 290),
                      }))
                    }
                    className="w-full px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                  />
                </label>
              </div>
            ) : (
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-slate-700">Direct Input Noise Power P_N (dBW)</span>
                <input
                  type="number"
                  step="1"
                  value={scenario.directNoiseDbw}
                  onChange={(e) =>
                    setScenario((p) => ({ ...p, directNoiseDbw: Number(e.target.value) }))
                  }
                  className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded"
                />
              </label>
            )}
          </div>
        </div>

        {/* Right: Live Calculated Link Budget & Receiver SNR Readouts */}
        <div
          data-testid="link-budget-readouts"
          className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              2. Computed Link Budget & SNR Budget
            </h3>
            <span
              data-testid="link-verdict"
              className={`text-xs font-mono font-bold px-2.5 py-1 rounded border ${
                analysis.linkCloses
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-red-50 border-red-300 text-red-800'
              }`}
            >
              {analysis.linkCloses
                ? 'LINK CLOSES / INTELLIGIBLE'
                : !analysis.meetsSnrReq
                  ? 'NOT INTELLIGIBLE (SNR FAIL)'
                  : 'BELOW SENSITIVITY'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums">
            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-slate-500">
                {scenario.pathMode === 'fspl' ? 'FSPL (20 log10 4piR/lam)' : 'Effective Path Loss'}
              </div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">
                {analysis.effectivePathLossDb.toFixed(2)} dB
              </div>
              <div className="text-[10px] text-slate-500">
                EIRP = {analysis.eirpDbm.toFixed(1)} dBm
              </div>
            </div>

            <div className="bg-blue-50/60 border border-blue-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-blue-800">Received Power P_r</div>
              <div className="text-sm font-bold text-blue-950 mt-0.5">
                {analysis.prDbm.toFixed(2)} dBm
              </div>
              <div className="text-[11px] text-blue-800">
                {analysis.prDbw.toFixed(2)} dBW ({analysis.prWatt.toExponential(2)} W)
              </div>
            </div>

            <div
              className={`border rounded p-2.5 ${
                analysis.meetsSensitivity
                  ? 'bg-emerald-50/50 border-emerald-200'
                  : 'bg-red-50/70 border-red-200'
              }`}
            >
              <div className="font-sans text-[11px] text-slate-600">Sensitivity Margin</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  analysis.meetsSensitivity ? 'text-emerald-900' : 'text-red-900'
                }`}
              >
                {analysis.sensitivityMarginDb >= 0 ? '+' : ''}
                {analysis.sensitivityMarginDb.toFixed(2)} dB
              </div>
              <div className="text-[10px] text-slate-600">
                vs S_min = {analysis.sensitivityDbm.toFixed(1)} dBm ({analysis.sensitivityDbw.toFixed(1)} dBW)
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-slate-500">
                Input Noise P_N ({scenario.noiseMode === 'thermal_ktb' ? 'kTB' : 'direct'})
              </div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">
                {analysis.noisePowerDbw.toFixed(2)} dBW
              </div>
              <div className="text-[10px] text-slate-500">
                {analysis.noisePowerDbm.toFixed(2)} dBm ({analysis.noisePowerWatt.toExponential(2)} W)
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums">
            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Input SNR_in = P_r - P_N</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">
                {analysis.snrInDb.toFixed(2)} dB
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Cascade NF_total (Friis)</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">
                {analysis.friis.nfTotalDb.toFixed(2)} dB
              </div>
              <div className="text-[10px] text-slate-500">
                F = {analysis.friis.fTotalLinear.toFixed(3)} · G = {analysis.friis.totalGainDb.toFixed(1)} dB
              </div>
            </div>
            <div
              className={`border rounded p-2.5 ${
                analysis.meetsSnrReq
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-red-50 border-red-300'
              }`}
            >
              <div className="font-sans text-[11px] text-slate-700 font-medium">
                Output SNR_out = SNR_in - NF
              </div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  analysis.meetsSnrReq ? 'text-emerald-950' : 'text-red-900'
                }`}
              >
                {analysis.snrOutDb.toFixed(2)} dB
              </div>
              <div className="text-[10px] text-slate-600">
                Margin vs {scenario.requiredSnrOutDb} dB: {analysis.snrMarginDb >= 0 ? '+' : ''}
                {analysis.snrMarginDb.toFixed(2)} dB
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Rx Chain Output Power</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">
                {analysis.rxOutputPowerDbw.toFixed(2)} dBW
              </div>
              <div className="text-[10px] text-slate-500">
                {analysis.rxOutputPowerDbm.toFixed(2)} dBm
              </div>
            </div>
          </div>

          {/* Step-by-step equation trace */}
          <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2 text-[11px] font-mono tabular-nums text-slate-700">
            P_r = {analysis.ptDbm.toFixed(2)} dBm + {scenario.gtDbi.toFixed(1)} +{' '}
            {scenario.grDbi.toFixed(1)} - {analysis.effectivePathLossDb.toFixed(2)} -{' '}
            {scenario.cableLossDb.toFixed(1)} - {scenario.miscLossDb.toFixed(1)} ={' '}
            <span className="font-semibold text-slate-900">{analysis.prDbm.toFixed(2)} dBm</span> (
            {analysis.prDbw.toFixed(2)} dBW) {'->'} SNR_out = {analysis.snrInDb.toFixed(2)} -{' '}
            {analysis.friis.nfTotalDb.toFixed(2)} ={' '}
            <span className="font-semibold text-slate-900">{analysis.snrOutDb.toFixed(2)} dB</span>
          </div>
        </div>
      </div>

      {/* Section 3: Interactive Friis Cascade Editor & WARN-FRIIS-LINEAR-VS-DB */}
      <div
        data-testid="friis-cascade-editor"
        className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              3. Friis Noise-Figure Cascade Editor (Stage Reordering & LNA-First vs Mixer-First)
            </h3>
            <p className="text-xs text-slate-600">
              F_total = F_1 + (F_2 - 1)/G_1 + (F_3 - 1)/(G_1 * G_2) + ... Always use linear ratios
              F_i = 10^(NF_i/10) and G_i = 10^(G_i_dB/10).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              data-testid="friis-preset-n6"
              onClick={() => loadFriisPreset('n6_cascade')}
              className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700"
            >
              N6 (4.3 dB)
            </button>
            <button
              type="button"
              data-testid="friis-preset-lna-first"
              onClick={() => loadFriisPreset('lna_first')}
              className="px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 font-medium text-emerald-900"
            >
              LNA First (4.6 dB)
            </button>
            <button
              type="button"
              data-testid="friis-preset-mixer-first"
              onClick={() => loadFriisPreset('mixer_first')}
              className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 font-medium text-amber-900"
            >
              Mixer First (11.1 dB)
            </button>
            {scenario.stages.length >= 2 && (
              <button
                type="button"
                data-testid="friis-swap-first-two"
                onClick={swapFirstTwoStages}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-300 bg-blue-50 hover:bg-blue-100 font-medium text-blue-900"
              >
                <ArrowUpDown className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Swap Stage 1 & 2</span>
              </button>
            )}
            <button
              type="button"
              onClick={addStage}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add Stage</span>
            </button>
          </div>
        </div>

        {/* WARN-FRIIS-LINEAR-VS-DB */}
        <div
          data-testid="friis-linear-vs-db-warning"
          className="bg-amber-50/70 border border-amber-200 rounded-md px-3.5 py-2 flex items-start gap-2 text-xs text-amber-950"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <span className="font-semibold">WARN-FRIIS-LINEAR-VS-DB: </span>
            Never plug dB numbers directly into Friis. For the current cascade, correct linear Friis
            gives{' '}
            <span className="font-mono font-bold">
              F = {analysis.friis.fTotalLinear.toFixed(3)} ({analysis.friis.nfTotalDb.toFixed(2)}{' '}
              dB)
            </span>
            , whereas plugging dB values directly gives the wrong figure{' '}
            <span className="font-mono font-semibold text-red-800">
              {analysis.friis.wrongDbPluggedValue.toFixed(2)}
            </span>{' '}
            (off by {analysis.friis.linearVsDbErrorDb.toFixed(2)} dB).
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-y border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-2.5 font-semibold w-14">Order</th>
                <th className="py-2 px-2.5 font-semibold">Stage Name</th>
                <th className="py-2 px-2.5 font-semibold w-28">Gain G_i (dB)</th>
                <th className="py-2 px-2.5 font-semibold w-28">NF_i (dB)</th>
                <th className="py-2 px-2.5 font-semibold">Linear G_i / F_i</th>
                <th className="py-2 px-2.5 font-semibold">Friis Term</th>
                <th className="py-2 px-2.5 font-semibold text-right">Share of F_total</th>
                <th className="py-2 px-2.5 font-semibold text-right w-24">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {analysis.friis.stages.map((st, idx) => (
                <tr key={st.id} className="hover:bg-slate-50/60">
                  <td className="py-1.5 px-2.5 font-semibold text-slate-700">#{idx + 1}</td>
                  <td className="py-1.5 px-2.5 font-sans">
                    <input
                      type="text"
                      value={st.name}
                      onChange={(e) => updateStage(idx, { name: e.target.value })}
                      className="w-full max-w-[180px] px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                    />
                  </td>
                  <td className="py-1.5 px-2.5">
                    <input
                      type="number"
                      step="0.5"
                      value={st.gainDb}
                      onChange={(e) =>
                        updateStage(idx, { gainDb: Number(e.target.value) || 0 })
                      }
                      className="w-20 px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                    />
                  </td>
                  <td className="py-1.5 px-2.5">
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={st.nfDb}
                      onChange={(e) =>
                        updateStage(idx, { nfDb: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-20 px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                    />
                  </td>
                  <td className="py-1.5 px-2.5 text-slate-600 whitespace-nowrap">
                    G={st.gainLinear.toFixed(2)} · F={st.noiseFactorLinear.toFixed(2)}
                  </td>
                  <td className="py-1.5 px-2.5 text-slate-900 whitespace-nowrap">
                    +{st.addedNoiseFactorLinear.toFixed(3)}
                  </td>
                  <td className="py-1.5 px-2.5 text-right font-semibold text-slate-900">
                    {st.contributionPct.toFixed(1)}%
                  </td>
                  <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Move ${st.name} up`}
                        disabled={idx === 0}
                        onClick={() => moveStage(idx, -1)}
                        className="p-1 border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${st.name} down`}
                        disabled={idx === analysis.friis.stages.length - 1}
                        onClick={() => moveStage(idx, 1)}
                        className="p-1 border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${st.name}`}
                        disabled={analysis.friis.stages.length <= 1}
                        onClick={() => removeStage(idx)}
                        className="p-1 border border-slate-200 rounded text-red-600 hover:bg-red-50 disabled:opacity-30"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 4: Link Margin & SNR Sweep Plots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <PlotCanvas
          title="Received Power P_r (dBm) vs Range / Path Loss"
          subtitle="Red dashed line shows receiver sensitivity S_min; vertical line marks current operating point"
          xLabel={sweep.xLabel}
          yLabel="Received Power P_r (dBm)"
          series={prSweepSeries}
          markers={prSweepMarkers}
          heightPx={250}
          testId="link-pr-sweep-plot"
        />
        <PlotCanvas
          title="Receiver Output SNR_out (dB) vs Range / Path Loss"
          subtitle="Includes full Friis cascade NF_total; link stays intelligible above the red required-SNR line"
          xLabel={sweep.xLabel}
          yLabel="Output SNR_out (dB)"
          series={snrSweepSeries}
          markers={snrSweepMarkers}
          heightPx={250}
          testId="link-snr-sweep-plot"
        />
      </div>
    </div>
  );
}
