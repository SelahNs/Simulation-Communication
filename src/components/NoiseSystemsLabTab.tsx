/**
 * Noise & Systems Lab (5th top-bar workspace tab for ECEG-3174 Step 3).
 * Hosts Step 3 Chapter 4 & capstone system modules across Chunks 1-4:
 *   - Chunk 1: S3-01 SNR & Figure-of-Merit Explorer
 *   - Chunk 2: S3-02 FM Noise Behaviour & S3-03 Pre-/De-Emphasis + N10 Design
 *   - Upcoming Chunks 3-4: Link Budget & NF (S3-04), Complete Receiver Chain (S3-05),
 *     Scheme Comparison & Presets (S3-07).
 */

import { useState } from 'react';
import type { CourseSystemPreset } from '../dsp/schemeComparison';
import { EmphasisPanel } from './EmphasisPanel';
import { FmNoisePanel } from './FmNoisePanel';
import { LinkBudgetPanel } from './LinkBudgetPanel';
import { ReceiverChainPanel } from './ReceiverChainPanel';
import { SchemeComparisonPanel } from './SchemeComparisonPanel';
import { SnrExplorerPanel } from './SnrExplorerPanel';

type NoiseSystemsSubTab =
  | 'snr_explorer'
  | 'fm_noise'
  | 'emphasis'
  | 'link_budget'
  | 'receiver_chain'
  | 'scheme_comparison';

const SUB_TABS: Array<{ id: NoiseSystemsSubTab; label: string }> = [
  { id: 'snr_explorer', label: 'SNR Explorer (S3-01)' },
  { id: 'fm_noise', label: 'FM Noise & Threshold (S3-02)' },
  { id: 'emphasis', label: 'Pre-/De-Emphasis & N10 (S3-03)' },
  { id: 'link_budget', label: 'Link Budget & NF (S3-04)' },
  { id: 'receiver_chain', label: 'Receiver Chain (S3-05)' },
  { id: 'scheme_comparison', label: 'Comparison & Presets (S3-07)' },
];

export interface NoiseSystemsLabTabProps {
  onFeedSnrToChannel?: (snrDb: number, sourceLabel: string) => void;
  onJumpToModulationLab?: () => void;
  lastFedChannelNote?: string | null;
  onLoadCoursePreset?: (preset: CourseSystemPreset) => void;
  lastLoadedPresetNote?: string | null;
}

export function NoiseSystemsLabTab({
  onFeedSnrToChannel,
  onJumpToModulationLab,
  lastFedChannelNote,
  onLoadCoursePreset,
  lastLoadedPresetNote,
}: NoiseSystemsLabTabProps) {
  const [subTab, setSubTab] = useState<NoiseSystemsSubTab>('snr_explorer');

  return (
    <section className="space-y-4" data-testid="noise-systems-lab">
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            Noise & Systems Lab (Chapter 4 Performance & System Design)
          </h1>
          <p className="text-xs text-slate-600">
            {
              'Measured-vs-theory SNR, FM noise & threshold, pre-/de-emphasis, RF link budget & Friis NF, complete AM/FM receiver chain, scheme comparison, and course presets.'
            }
          </p>
        </div>

        <div className="flex flex-wrap items-center border border-slate-200 rounded-md p-0.5 bg-slate-50 text-xs">
          {SUB_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`noise-subtab-${t.id}`}
              onClick={() => setSubTab(t.id)}
              className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'snr_explorer' && <SnrExplorerPanel />}
      {subTab === 'fm_noise' && <FmNoisePanel />}
      {subTab === 'emphasis' && <EmphasisPanel />}
      {subTab === 'link_budget' && (
        <LinkBudgetPanel
          onFeedSnrToChannel={onFeedSnrToChannel}
          onJumpToModulationLab={onJumpToModulationLab}
          lastFedChannelNote={lastFedChannelNote}
        />
      )}
      {subTab === 'receiver_chain' && <ReceiverChainPanel />}
      {subTab === 'scheme_comparison' && (
        <SchemeComparisonPanel
          onLoadCoursePreset={onLoadCoursePreset}
          lastLoadedPresetNote={lastLoadedPresetNote}
        />
      )}
    </section>
  );
}
