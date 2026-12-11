/**
 * Minimal runtime Theory Check tab: runs all implemented pure /src/dsp runners
 * directly in the browser, displaying expected, measured/computed, difference, and PASS/FAIL.
 * New runners are picked up automatically from runImplementedTheoryChecks() as each chunk lands.
 */

import { useEffect, useState } from 'react';
import { Calculator, Play } from 'lucide-react';
import { runImplementedTheoryChecks } from '../dsp/theoryChecks';
import type { TheoryCheckRow } from '../dsp/types';
import { CalculatorsPanel } from './CalculatorsPanel';

type GroupFilter = 'ALL' | 'F' | 'A' | 'B' | 'N' | 'X' | 'Y';
type SubView = 'checks' | 'calculators';

export function TheoryCheckTab() {
  const [subView, setSubView] = useState<SubView>('checks');
  const [rows, setRows] = useState<TheoryCheckRow[]>([]);
  const [groupFilter, setGroupFilter] = useState<GroupFilter>('ALL');
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [isRunning, setIsRunning] = useState<boolean>(false);

  const executeAll = () => {
    setIsRunning(true);
    // Yield one frame so the button reflects running state cleanly
    window.setTimeout(() => {
      const t0 = performance.now();
      const results = runImplementedTheoryChecks();
      const dt = performance.now() - t0;
      setRows(results);
      setElapsedMs(dt);
      setIsRunning(false);
    }, 10);
  };

  useEffect(() => {
    executeAll();
  }, []);

  const visibleRows =
    groupFilter === 'ALL' ? rows : rows.filter((r) => r.group === groupFilter);

  const passCount = rows.filter((r) => r.status === 'PASS').length;
  const failCount = rows.filter((r) => r.status === 'FAIL').length;

  return (
    <section className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            {subView === 'checks'
              ? 'Theory Check Suite (Live Browser Execution)'
              : 'Course Calculators (Noise, Link Budget, Friis, Antenna, Tolerances)'}
          </h1>
          <p className="text-xs text-slate-600">
            {subView === 'checks'
              ? 'Executes all 56 pure /src/dsp checks in-browser (41 Step 1 checks F/A/N/X + Step 2 checks B1-B10 & Y1-Y5).'
              : 'Interactive ECEG-3174 Chapter 1-4 formulas backed by the same verified /src/dsp functions.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50 text-xs">
            <button
              type="button"
              onClick={() => setSubView('checks')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                subView === 'checks'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Theory Checks ({rows.length || 56})
            </button>
            <button
              type="button"
              onClick={() => setSubView('calculators')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors ${
                subView === 'calculators'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Course Calculators</span>
            </button>
          </div>

          {subView === 'checks' && (
            <>
              {rows.length > 0 && (
                <div className="text-xs font-mono tabular-nums text-slate-700">
                  <span className="text-emerald-700 font-semibold">{passCount} PASS</span>
                  {failCount > 0 && (
                    <>
                      {' '}
                      · <span className="text-red-700 font-semibold">{failCount} FAIL</span>
                    </>
                  )}{' '}
                  · {rows.length} total
                  {elapsedMs !== null && ` (${elapsedMs.toFixed(0)} ms)`}
                </div>
              )}

              <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-slate-50 text-xs">
                {(['ALL', 'F', 'A', 'B', 'N', 'X', 'Y'] as GroupFilter[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupFilter(g)}
                    className={`px-2.5 py-1 rounded font-mono font-medium transition-colors ${
                      groupFilter === g
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {g === 'ALL' ? 'All' : `Group ${g}`}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={executeAll}
                disabled={isRunning}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-60 transition-colors"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isRunning ? 'Running...' : 'Run all'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {subView === 'calculators' ? (
        <CalculatorsPanel />
      ) : (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold w-14">ID</th>
                    <th className="py-2.5 px-3 font-semibold">Test Vector</th>
                    <th className="py-2.5 px-3 font-semibold">Expected</th>
                    <th className="py-2.5 px-3 font-semibold">Measured / Computed</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Difference</th>
                    <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleRows.map((row) => (
                    <tr key={row.id} className="align-top hover:bg-slate-50/60">
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.id}
                      </td>
                      <td className="py-2.5 px-3 text-slate-900">
                        <div className="font-medium">{row.title}</div>
                        {row.methodNote && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{row.methodNote}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                        {row.expected}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-900">
                        {row.actual}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        <div>{row.diff}</div>
                        <div className="text-[10px] text-slate-400 font-sans">tol: {row.tolerance}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-right whitespace-nowrap">
                        <span
                          className={
                            row.status === 'PASS'
                              ? 'text-emerald-700'
                              : row.status === 'FAIL'
                                ? 'text-red-700'
                                : 'text-slate-500'
                          }
                        >
                          {row.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {visibleRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        {isRunning ? 'Executing Theory Check runners...' : 'No checks in this group.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Explicit Step 3 Deferred Roadmap (S2-11) */}
          <div
            data-testid="deferred-step3-section"
            className="bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Deferred to Step 3 (Explicit Scope Boundary)
                </h2>
                <p className="text-xs text-slate-600">
                  Items intentionally deferred from Step 1 and Step 2 to be delivered in Step 3.
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-slate-600">
                13 items · DEFERRED (Step 3)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-semibold w-28">Item / ID</th>
                    <th className="py-2 px-3 font-semibold w-40">Category</th>
                    <th className="py-2 px-3 font-semibold">Deferred Step 3 Scope</th>
                    <th className="py-2 px-3 font-semibold text-right w-32">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {DEFERRED_STEP3_ITEMS.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/50">
                      <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {item.id}
                      </td>
                      <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                        {item.category}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{item.description}</td>
                      <td className="py-2 px-3 font-mono font-semibold text-right text-amber-700 whitespace-nowrap">
                        DEFERRED
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

const DEFERRED_STEP3_ITEMS: Array<{
  id: string;
  category: string;
  description: string;
}> = [
  {
    id: 'N8',
    category: 'Theory Vector',
    description: 'FM/PM post-detection noise performance and wideband SNR gain numerical vector.',
  },
  {
    id: 'N10',
    category: 'Theory Vector',
    description: 'FM wideband improvement factor (1.5 beta^2 / 3 D^2) vs AM/DSB-SC/SSB vector.',
  },
  {
    id: 'N11',
    category: 'Theory Vector',
    description: 'FM threshold effect (CNR knee ~10-13 dB) and click-noise breakdown verification vector.',
  },
  {
    id: 'N12',
    category: 'Theory Vector',
    description: 'Pre-emphasis and de-emphasis (75 us / 50 us) audio SNR improvement numerical vector.',
  },
  {
    id: 'FM Threshold Sweep',
    category: 'Noise & SNR Lab',
    description: 'Interactive SNR_out vs CNR sweep curves comparing AM, DSB-SC, SSB, and FM across threshold.',
  },
  {
    id: 'Pre-/De-Emphasis',
    category: 'FM Noise Lab',
    description: 'Interactive 75 us (US) and 50 us (EU) RC emphasis filters with transfer curves and SNR gain.',
  },
  {
    id: 'Link Budget UI',
    category: 'System Design',
    description: 'Dedicated end-to-end RF link budget workbench (Pt, Gt, Gr, FSPL, losses, NF, sensitivity, fade margin).',
  },
  {
    id: 'FM Noise Views',
    category: 'FM Noise Lab',
    description: 'Parabolic FM output noise PSD (S_no(f) proportional to f^2) vs flat AM/DSB noise PSD plots.',
  },
  {
    id: 'Receiver Chain View',
    category: 'System View',
    description: 'Complete stage-by-stage receiver chain inspector (RF -> IF -> Limiter -> Demod -> De-emphasis -> Audio).',
  },
  {
    id: 'S3-06 Video',
    category: 'Media Pipeline',
    description: 'Video frame rasterization, scanline modulation/channel transmission, and frame reconstruction.',
  },
  {
    id: 'Scheme Comparison',
    category: 'Capstone Matrix',
    description: 'Side-by-side comparison of bandwidth, power efficiency, figure of merit F, and complexity across all schemes.',
  },
  {
    id: 'Presets',
    category: 'Course Scenarios',
    description: 'Curated one-click ECEG-3174 lecture and exam scenario presets spanning Chapters 1-4.',
  },
  {
    id: 'Deployment Link',
    category: 'Release & Ops',
    description: 'Public production deployment URL and final Step 3 release verification.',
  },
];
