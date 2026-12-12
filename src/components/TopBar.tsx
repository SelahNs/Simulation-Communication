/**
 * Top bar: 3-zone laboratory navigation with Reset and Help controls.
 */

import { HelpCircle, RotateCcw } from 'lucide-react';
import type { WorkspaceTab } from '../dsp/types';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onReset: () => void;
  onOpenHelp: () => void;
}

const NAV_TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'modulation', label: 'Modulation Lab' },
  { id: 'transforms', label: 'Transforms Lab' },
  { id: 'tuner', label: 'Tuner Lab' },
  { id: 'noise_systems', label: 'Noise & Systems' },
  { id: 'theory', label: 'Theory Check' },
];

export function TopBar({ activeTab, onSelectTab, onReset, onOpenHelp }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('modulation');
          }}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          ECEG-3174 CommSim
        </a>

        {/* Zone 2: Clean single-line workspace navigation */}
        <nav aria-label="Workspace sections" className="flex items-center gap-6 overflow-x-auto">
          {NAV_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`py-4 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
                  isActive
                    ? 'border-blue-600 text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Reset and Help controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Reset</span>
          </button>
          <button
            type="button"
            onClick={onOpenHelp}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <HelpCircle className="w-4 h-4" aria-hidden="true" />
            <span>Help</span>
          </button>
        </div>
      </div>
    </header>
  );
}
