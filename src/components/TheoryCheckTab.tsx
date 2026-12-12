/**
 * Step 3 Chunk 6 (S3-08): Master Theory Check Tab
 *
 * - Master Table of EXACTLY the 50 official course vectors (F1-F11, A1-A17, B1-B10, N1-N12)
 *   showing ID, Test Vector, Expected, Measured / Computed, Difference, Tolerance, and PASS/FAIL.
 * - Separate Extra Simulation & Integration Checks section (X1-X5, Y1-Y5, Z1-Z6 = 16 checks).
 * - Export JSON and Export CSV buttons downloading all 66 results cleanly.
 * - Course Calculators sub-view preserved intact.
 */

import { useEffect, useMemo, useState } from 'react';
import { Calculator, Download, Play } from 'lucide-react';
import { runImplementedTheoryChecks } from '../dsp/theoryChecks';
import type { TheoryCheckRow } from '../dsp/types';
import { CalculatorsPanel } from './CalculatorsPanel';

type CourseGroupFilter = 'ALL' | 'F' | 'A' | 'B' | 'N';
type ExtraGroupFilter = 'ALL' | 'X' | 'Y' | 'Z';
type SubView = 'checks' | 'calculators';

const COURSE_GROUPS = new Set(['F', 'A', 'B', 'N']);
const EXTRA_GROUPS = new Set(['X', 'Y', 'Z']);

function csvEscape(value: string): string {
  const s = value.replace(/\r?\n/g, ' ');
  if (/[",]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CheckTable({
  rows,
  isRunning,
  testId,
}: {
  rows: TheoryCheckRow[];
  isRunning: boolean;
  testId: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table data-testid={testId} className="w-full text-left border-collapse text-xs">
        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
          <tr>
            <th className="py-2.5 px-3 font-semibold w-14">ID</th>
            <th className="py-2.5 px-3 font-semibold">Test Vector</th>
            <th className="py-2.5 px-3 font-semibold">Expected</th>
            <th className="py-2.5 px-3 font-semibold">Measured / Computed</th>
            <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Difference</th>
            <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Tolerance</th>
            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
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
                {row.diff}
              </td>
              <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                {row.tolerance}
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
          {rows.length === 0 && (
            <tr>
              <td colSpan={7} className="py-8 text-center text-slate-500">
                {isRunning ? 'Executing Theory Check runners...' : 'No checks in this group.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function TheoryCheckTab() {
  const [subView, setSubView] = useState<SubView>('checks');
  const [rows, setRows] = useState<TheoryCheckRow[]>([]);
  const [courseFilter, setCourseFilter] = useState<CourseGroupFilter>('ALL');
  const [extraFilter, setExtraFilter] = useState<ExtraGroupFilter>('ALL');
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const executeAll = () => {
    setIsRunning(true);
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

  const courseRows = useMemo(
    () => rows.filter((r) => COURSE_GROUPS.has(r.group)),
    [rows],
  );
  const extraRows = useMemo(
    () => rows.filter((r) => EXTRA_GROUPS.has(r.group)),
    [rows],
  );

  const visibleCourseRows =
    courseFilter === 'ALL' ? courseRows : courseRows.filter((r) => r.group === courseFilter);
  const visibleExtraRows =
    extraFilter === 'ALL' ? extraRows : extraRows.filter((r) => r.group === extraFilter);

  const totalPassCount = rows.filter((r) => r.status === 'PASS').length;
  const totalFailCount = rows.filter((r) => r.status === 'FAIL').length;
  const coursePassCount = courseRows.filter((r) => r.status === 'PASS').length;
  const extraPassCount = extraRows.filter((r) => r.status === 'PASS').length;

  const handleExportJson = () => {
    if (rows.length === 0) return;
    const payload = {
      suite: 'ECEG-3174 Communication Systems Simulator Theory Check Suite',
      exportedAtIso: new Date().toISOString(),
      executionTimeMs: elapsedMs !== null ? Number(elapsedMs.toFixed(1)) : null,
      summary: {
        totalChecks: rows.length,
        totalPass: totalPassCount,
        totalFail: totalFailCount,
        courseVectorsTotal: courseRows.length,
        courseVectorsPass: coursePassCount,
        extraChecksTotal: extraRows.length,
        extraChecksPass: extraPassCount,
      },
      courseVectors: courseRows,
      extraChecks: extraRows,
    };
    triggerFileDownload(
      JSON.stringify(payload, null, 2),
      'eceg3174-theory-checks.json',
      'application/json;charset=utf-8',
    );
    setExportNotice(`Exported ${rows.length} checks to eceg3174-theory-checks.json`);
  };

  const handleExportCsv = () => {
    if (rows.length === 0) return;
    const header = [
      'section',
      'id',
      'group',
      'title',
      'expected',
      'actual',
      'diff',
      'tolerance',
      'status',
      'methodNote',
    ].join(',');
    const lines = [
      header,
      ...courseRows.map((r) =>
        [
          'course',
          r.id,
          r.group,
          r.title,
          r.expected,
          r.actual,
          r.diff,
          r.tolerance,
          r.status,
          r.methodNote ?? '',
        ]
          .map(csvEscape)
          .join(','),
      ),
      ...extraRows.map((r) =>
        [
          'extra',
          r.id,
          r.group,
          r.title,
          r.expected,
          r.actual,
          r.diff,
          r.tolerance,
          r.status,
          r.methodNote ?? '',
        ]
          .map(csvEscape)
          .join(','),
      ),
    ];
    triggerFileDownload(
      lines.join('\n'),
      'eceg3174-theory-checks.csv',
      'text/csv;charset=utf-8',
    );
    setExportNotice(`Exported ${rows.length} checks to eceg3174-theory-checks.csv`);
  };

  return (
    <section className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            {subView === 'checks'
              ? 'Master Theory Check Suite (Live Browser Execution)'
              : 'Course Calculators (Noise, Link Budget, Friis, Antenna, Tolerances)'}
          </h1>
          <p className="text-xs text-slate-600">
            {subView === 'checks'
              ? 'Master Table of all 50 official course vectors (F1-F11, A1-A17, B1-B10, N1-N12) plus 16 extra simulation checks (X1-X5, Y1-Y5, Z1-Z6).'
              : 'Interactive ECEG-3174 Chapter 1-4 formulas backed by the same verified /src/dsp functions.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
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
              Theory Checks ({rows.length || 66})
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
                <div
                  data-testid="theory-summary-counts"
                  className="text-xs font-mono tabular-nums text-slate-700"
                >
                  <span className="text-emerald-700 font-semibold">{totalPassCount} PASS</span>
                  {totalFailCount > 0 && (
                    <>
                      {' '}
                      · <span className="text-red-700 font-semibold">{totalFailCount} FAIL</span>
                    </>
                  )}{' '}
                  · {rows.length} total
                  {elapsedMs !== null && ` (${elapsedMs.toFixed(0)} ms)`}
                </div>
              )}

              <button
                type="button"
                data-testid="export-theory-json-btn"
                onClick={handleExportJson}
                disabled={isRunning || rows.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export JSON</span>
              </button>

              <button
                type="button"
                data-testid="export-theory-csv-btn"
                onClick={handleExportCsv}
                disabled={isRunning || rows.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export CSV</span>
              </button>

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

      {exportNotice && subView === 'checks' && (
        <div
          data-testid="export-theory-notice"
          className="text-xs font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-1.5 flex items-center justify-between"
        >
          <span>{exportNotice}</span>
          <button
            type="button"
            onClick={() => setExportNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 underline font-sans"
          >
            Dismiss
          </button>
        </div>
      )}

      {subView === 'calculators' ? (
        <CalculatorsPanel />
      ) : (
        <div className="space-y-5">
          {/* Master Table: Exactly 50 Official Course Vectors (F1-F11, A1-A17, B1-B10, N1-N12) */}
          <div
            data-testid="master-course-section"
            className="bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Master Course Verification Table (50 Official Course Vectors)
                </h2>
                <p className="text-xs text-slate-600">
                  Groups F (11), A (17), B (10), and N (12) computed live from pure /src/dsp modules.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span
                  data-testid="master-course-count"
                  className="text-xs font-mono font-semibold text-emerald-700"
                >
                  {coursePassCount} / {courseRows.length || 50} PASS
                </span>
                <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-white text-xs">
                  {(['ALL', 'F', 'A', 'B', 'N'] as CourseGroupFilter[]).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setCourseFilter(g)}
                      className={`px-2.5 py-1 rounded font-mono font-medium transition-colors ${
                        courseFilter === g
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {g === 'ALL' ? 'All 50' : `Group ${g}`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <CheckTable
              rows={visibleCourseRows}
              isRunning={isRunning}
              testId="master-course-table"
            />
          </div>

          {/* Separate Section: 16 Extra Simulation & Integration Checks (X1-X5, Y1-Y5, Z1-Z6) */}
          <div
            data-testid="extra-checks-section"
            className="bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Extra Simulation &amp; Integration Checks (16 Additional Vectors)
                </h2>
                <p className="text-xs text-slate-600">
                  Step 1 AWGN &amp; carrier-recovery checks (X1-X5), Step 2 angle modulation/demodulation checks (Y1-Y5), and Step 3 systems/video checks (Z1-Z6).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span
                  data-testid="extra-checks-count"
                  className="text-xs font-mono font-semibold text-emerald-700"
                >
                  {extraPassCount} / {extraRows.length || 16} PASS
                </span>
                <div className="flex items-center border border-slate-200 rounded-md p-0.5 bg-white text-xs">
                  {(['ALL', 'X', 'Y', 'Z'] as ExtraGroupFilter[]).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setExtraFilter(g)}
                      className={`px-2.5 py-1 rounded font-mono font-medium transition-colors ${
                        extraFilter === g
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {g === 'ALL' ? 'All 16' : `Group ${g}`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <CheckTable
              rows={visibleExtraRows}
              isRunning={isRunning}
              testId="extra-checks-table"
            />
          </div>
        </div>
      )}
    </section>
  );
}
