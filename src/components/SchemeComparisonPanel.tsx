/**
 * Step 3 Chunk 4 (S3-07): Scheme Comparison Matrix, "Choose a Scheme" Helper,
 * Shannon Capacity Readout, and 6 Editable Course Presets loadable into Modulation Lab.
 */

import { useMemo, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import {
  buildSchemeComparison,
  computeShannonCapacity,
  COURSE_SYSTEM_PRESETS,
  createDefaultSchemeComparisonParams,
  recommendSchemes,
  type ComplexityBudget,
  type CoursePresetId,
  type CourseSystemPreset,
  type PowerEfficiencyNeed,
  type SchemeComparisonParams,
} from '../dsp/schemeComparison';

export interface SchemeComparisonPanelProps {
  onLoadCoursePreset?: (preset: CourseSystemPreset) => void;
  lastLoadedPresetNote?: string | null;
}

function formatRate(bps: number): string {
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(2)} Mbps`;
  if (bps >= 1e3) return `${(bps / 1e3).toFixed(1)} kbps`;
  return `${bps.toFixed(0)} bps`;
}

function formatFreq(hz: number): string {
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(1)} kHz`;
  return `${hz.toFixed(0)} Hz`;
}

export function SchemeComparisonPanel({
  onLoadCoursePreset,
  lastLoadedPresetNote,
}: SchemeComparisonPanelProps) {
  // Section A: Comparison Matrix parameters
  const [compParams, setCompParams] = useState<SchemeComparisonParams>(
    createDefaultSchemeComparisonParams,
  );
  const snapshot = useMemo(() => buildSchemeComparison(compParams), [compParams]);

  // Section B: "Choose a Scheme" helper + Shannon readout
  const [helperWKhz, setHelperWKhz] = useState<number>(5.0);
  const [helperAvailBwKhz, setHelperAvailBwKhz] = useState<number>(30.0);
  const [helperLinkSnrRefDb, setHelperLinkSnrRefDb] = useState<number>(22.0);
  const [helperReqSnrDb, setHelperReqSnrDb] = useState<number>(26.0);
  const [helperPowerNeed, setHelperPowerNeed] = useState<PowerEfficiencyNeed>('high');
  const [helperComplexity, setHelperComplexity] = useState<ComplexityBudget>('moderate_fm');

  const recommendations = useMemo(
    () =>
      recommendSchemes({
        wHz: helperWKhz * 1000,
        availableBwHz: helperAvailBwKhz * 1000,
        linkSnrRefDb: helperLinkSnrRefDb,
        requiredPostSnrDb: helperReqSnrDb,
        powerEfficiencyNeed: helperPowerNeed,
        complexityBudget: helperComplexity,
      }),
    [
      helperWKhz,
      helperAvailBwKhz,
      helperLinkSnrRefDb,
      helperReqSnrDb,
      helperPowerNeed,
      helperComplexity,
    ],
  );

  // Shannon capacity over the user's available bandwidth B_avail at pre-detection SNR
  // SNR_in(B_avail) = SNR_ref * (W / B_avail) -> dB: SNR_ref - 10*log10(B_avail / W)
  const channelSnrAtAvailBwDb =
    helperLinkSnrRefDb - 10 * Math.log10(Math.max(0.1, helperAvailBwKhz / Math.max(0.1, helperWKhz)));
  const shannonAvail = useMemo(
    () => computeShannonCapacity(helperAvailBwKhz * 1000, channelSnrAtAvailBwDb),
    [helperAvailBwKhz, channelSnrAtAvailBwDb],
  );
  const shannonBaseband = useMemo(
    () => computeShannonCapacity(helperWKhz * 1000, helperLinkSnrRefDb),
    [helperWKhz, helperLinkSnrRefDb],
  );

  // Section C: 6 Course Presets (editable clones stored by preset ID)
  const [editablePresets, setEditablePresets] = useState<Record<CoursePresetId, CourseSystemPreset>>(
    () => {
      const map = {} as Record<CoursePresetId, CourseSystemPreset>;
      for (const p of COURSE_SYSTEM_PRESETS) {
        map[p.id] = { ...p, sim: { ...p.sim } };
      }
      return map;
    },
  );

  // Variant toggles for the 3 multi-variant course systems (MW AM, Aviation VHF, Two-Way FM)
  const [mwVariant, setMwVariant] = useState<'mw_am_r13' | 'mw_am_r2'>('mw_am_r13');
  const [airVariant, setAirVariant] = useState<'aviation_vhf_25' | 'aviation_vhf_833'>(
    'aviation_vhf_25',
  );
  const [twoWayVariant, setTwoWayVariant] = useState<'two_way_fm_125' | 'two_way_fm_25'>(
    'two_way_fm_125',
  );

  const visiblePresetIds: CoursePresetId[] = [
    mwVariant,
    airVariant,
    'hf_ssb_voice',
    'fm_broadcast',
    twoWayVariant,
    'ntsc_vsb',
  ];

  const updatePresetSim = (
    id: CoursePresetId,
    patch: Partial<CourseSystemPreset['sim']>,
  ) => {
    setEditablePresets((prev) => ({
      ...prev,
      [id]: {
        ...prev[id],
        sim: { ...prev[id].sim, ...patch },
      },
    }));
  };

  return (
    <div className="space-y-4" data-testid="scheme-comparison-panel">
      {/* SECTION A: Scheme Comparison Matrix */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Analog Modulation Scheme Comparison (Equal P_R, N_0, W; Ideal AWGN)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Compares transmission bandwidth B_T, power efficiency eta, Figure of Merit F (closed-form
              theory alongside live measured SNR Explorer values), detector complexity, and Shannon capacity.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1">
              <span className="text-slate-600">W (kHz):</span>
              <input
                type="number"
                min={0.5}
                max={50}
                step={0.5}
                value={Number((compParams.wHz / 1000).toFixed(1))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0.5) {
                    setCompParams((prev) => ({ ...prev, wHz: v * 1000 }));
                  }
                }}
                className="w-16 px-1.5 py-1 border border-slate-300 rounded font-mono tabular-nums bg-white"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-slate-600">SNR_ref (dB):</span>
              <input
                type="number"
                min={0}
                max={40}
                step={1}
                value={compParams.snrRefDb}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    setCompParams((prev) => ({ ...prev, snrRefDb: v }));
                  }
                }}
                className="w-16 px-1.5 py-1 border border-slate-300 rounded font-mono tabular-nums bg-white"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-slate-600">AM mu:</span>
              <input
                type="number"
                min={0.1}
                max={1.0}
                step={0.1}
                value={compParams.amMu}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    setCompParams((prev) => ({
                      ...prev,
                      amMu: Math.max(0.1, Math.min(1.0, v)),
                    }));
                  }
                }}
                className="w-14 px-1.5 py-1 border border-slate-300 rounded font-mono tabular-nums bg-white"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-slate-600">FM D:</span>
              <input
                type="number"
                min={0.5}
                max={8}
                step={0.5}
                value={compParams.fmD}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    setCompParams((prev) => ({ ...prev, fmD: Math.max(0.5, Math.min(8, v)) }));
                  }
                }}
                className="w-14 px-1.5 py-1 border border-slate-300 rounded font-mono tabular-nums bg-white"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-slate-600">PM beta_p:</span>
              <input
                type="number"
                min={0.5}
                max={8}
                step={0.5}
                value={compParams.pmBetaP}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    setCompParams((prev) => ({
                      ...prev,
                      pmBetaP: Math.max(0.5, Math.min(8, v)),
                    }));
                  }
                }}
                className="w-14 px-1.5 py-1 border border-slate-300 rounded font-mono tabular-nums bg-white"
              />
            </label>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table
            data-testid="scheme-comparison-table"
            className="w-full text-left border-collapse text-xs"
          >
            <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3 font-semibold">Scheme</th>
                <th className="py-2 px-3 font-semibold">Bandwidth B_T</th>
                <th className="py-2 px-3 font-semibold">Power Efficiency</th>
                <th className="py-2 px-3 font-semibold">Figure of Merit F (Theory vs Meas)</th>
                <th className="py-2 px-3 font-semibold text-right">SNR_post (Th / Meas)</th>
                <th className="py-2 px-3 font-semibold">Receiver & Threshold</th>
                <th className="py-2 px-3 font-semibold text-right">Shannon C (B_T)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {snapshot.rows.map((row) => (
                <tr key={row.id} className="align-top hover:bg-slate-50/60">
                  <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                    {row.name}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums">
                    <div className="text-slate-900 font-semibold">{formatFreq(row.btHz)}</div>
                    <div className="text-[11px] text-slate-500">{row.btFormula}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 max-w-[200px]">
                    {row.efficiencySummary}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums">
                    <div className="text-slate-900">
                      Th: {row.fomTheoryLinear.toFixed(2)} ({row.fomTheoryDb >= 0 ? '+' : ''}
                      {row.fomTheoryDb.toFixed(2)} dB)
                    </div>
                    <div className="text-[11px] text-blue-700">
                      {row.fomMeasuredLinear !== null && row.fomMeasuredDb !== null
                        ? `Meas: ${row.fomMeasuredLinear.toFixed(2)} (${row.fomMeasuredDb >= 0 ? '+' : ''}${row.fomMeasuredDb.toFixed(2)} dB)`
                        : 'Analytical VSB reference'}
                    </div>
                    <div className="text-[10px] font-sans text-slate-500">{row.fomFormula}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="text-teal-700 font-semibold">
                      {row.snrPostTheoryDb.toFixed(1)} dB
                    </div>
                    <div className="text-[11px] text-blue-700">
                      {row.snrPostMeasuredDb !== null
                        ? `${row.snrPostMeasuredDb.toFixed(1)} dB`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      pre: {row.snrPreTheoryDb.toFixed(1)} dB
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 max-w-[230px]">
                    {row.detectorAndComplexity}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="text-slate-900 font-semibold">
                      {formatRate(row.shannonCapacityBps)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {row.shannonSpectralEffBpsPerHz.toFixed(2)} b/s/Hz
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION B: "Choose a Scheme" Helper + Shannon Capacity Readout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div
          data-testid="choose-scheme-helper"
          className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Choose a Scheme Helper</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Enter your bandwidth, SNR, power-efficiency, and receiver-complexity constraints to see
              which modulation schemes fit and why.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-slate-600 block">Message BW W (kHz)</span>
              <input
                type="number"
                min={0.5}
                max={10000}
                step={0.5}
                value={helperWKhz}
                onChange={(e) => setHelperWKhz(Math.max(0.5, Number(e.target.value) || 0.5))}
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Available B_avail (kHz)</span>
              <input
                type="number"
                min={0.5}
                max={50000}
                step={1}
                data-testid="helper-avail-bw-input"
                value={helperAvailBwKhz}
                onChange={(e) => setHelperAvailBwKhz(Math.max(0.5, Number(e.target.value) || 0.5))}
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Link SNR_ref (dB)</span>
              <input
                type="number"
                min={-5}
                max={50}
                step={1}
                value={helperLinkSnrRefDb}
                onChange={(e) => setHelperLinkSnrRefDb(Number(e.target.value) || 0)}
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Required SNR_post (dB)</span>
              <input
                type="number"
                min={0}
                max={60}
                step={1}
                value={helperReqSnrDb}
                onChange={(e) => setHelperReqSnrDb(Number(e.target.value) || 0)}
                className="w-full px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Power Efficiency Need</span>
              <select
                value={helperPowerNeed}
                onChange={(e) => setHelperPowerNeed(e.target.value as PowerEfficiencyNeed)}
                className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
              >
                <option value="low">Low (carrier waste OK)</option>
                <option value="medium">Medium</option>
                <option value="high">High (battery / satellite)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Receiver Complexity</span>
              <select
                value={helperComplexity}
                onChange={(e) => setHelperComplexity(e.target.value as ComplexityBudget)}
                className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-slate-900"
              >
                <option value="simple_envelope">Simple Envelope Only</option>
                <option value="moderate_fm">Moderate (FM Limiter / VSB)</option>
                <option value="coherent_lo">Coherent LO / Carrier Recovery</option>
              </select>
            </label>
          </div>

          {/* Shannon Capacity Readout */}
          <div
            data-testid="shannon-readout"
            className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1.5 text-xs"
          >
            <div className="font-semibold text-slate-900">
              Shannon-Hartley Capacity: C = B * log2(1 + SNR)
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
              <div>
                <div className="text-[10px] font-sans text-slate-500">
                  Channel B = {helperAvailBwKhz.toFixed(1)} kHz (SNR{' '}
                  {channelSnrAtAvailBwDb.toFixed(1)} dB)
                </div>
                <div className="text-sm font-semibold text-blue-700">
                  {formatRate(shannonAvail.capacityBps)}
                </div>
                <div className="text-[10px] text-slate-500">
                  {shannonAvail.spectralEfficiencyBpsPerHz.toFixed(2)} bits/s/Hz
                </div>
              </div>
              <div>
                <div className="text-[10px] font-sans text-slate-500">
                  Baseband W = {helperWKhz.toFixed(1)} kHz (SNR_ref {helperLinkSnrRefDb.toFixed(1)}{' '}
                  dB)
                </div>
                <div className="text-sm font-semibold text-slate-900">
                  {formatRate(shannonBaseband.capacityBps)}
                </div>
                <div className="text-[10px] text-slate-500">
                  {shannonBaseband.spectralEfficiencyBpsPerHz.toFixed(2)} bits/s/Hz
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Ranked Scheme Fit Cards */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
            Evaluated Scheme Fit & Engineering Rationale
          </h3>
          <div
            data-testid="scheme-recommendations-grid"
            className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
          >
            {recommendations.map((rec) => (
              <div
                key={rec.id}
                data-testid={`scheme-rec-${rec.id}`}
                className={`rounded-md border p-3 text-xs space-y-1.5 ${
                  rec.fit === 'RECOMMENDED'
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : rec.fit === 'POSSIBLE'
                      ? 'border-amber-200 bg-amber-50/40'
                      : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{rec.name}</span>
                  <span
                    className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded ${
                      rec.fit === 'RECOMMENDED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : rec.fit === 'POSSIBLE'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {rec.fit.replace('_', ' ')}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-[11px] text-slate-600">
                  B_T = {formatFreq(rec.bwRequiredHz)} · SNR_pre = {rec.predictedPreSnrDb.toFixed(1)}{' '}
                  dB · SNR_post = {rec.predictedPostSnrDb.toFixed(1)} dB
                </div>
                {rec.blockers.length > 0 && (
                  <ul className="list-disc pl-4 text-[11px] text-red-700 space-y-0.5">
                    {rec.blockers.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                )}
                <ul className="list-disc pl-4 text-[11px] text-slate-700 space-y-0.5">
                  {rec.reasons.slice(0, 3).map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* SECTION C: 6 Course System Presets (Editable & Loadable into Modulation Lab) */}
      <div
        data-testid="course-presets-section"
        className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              6 Real-World Course System Presets (Loadable into Modulation Lab)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Exact ECEG-3174 course specifications. All passband simulation frequencies are explicitly
              scaled with both scale factors and real-world values displayed.
            </p>
          </div>
          {lastLoadedPresetNote && (
            <div
              data-testid="preset-loaded-banner"
              className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1"
            >
              {lastLoadedPresetNote}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {visiblePresetIds.map((presetId) => {
            const p = editablePresets[presetId];
            return (
              <div
                key={p.groupIndex}
                data-testid={`course-preset-card-${p.id}`}
                className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/40 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-mono text-blue-700 font-semibold">
                        Preset {p.groupIndex} · {p.scheme.toUpperCase()}
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900">{p.title}</h3>
                    </div>

                    {/* Variant toggles for MW AM, Aviation VHF, and Two-Way FM */}
                    {p.groupIndex === 1 && (
                      <div className="flex border border-slate-200 rounded bg-white p-0.5 text-[10px]">
                        <button
                          type="button"
                          data-testid="variant-mw-r13"
                          onClick={() => setMwVariant('mw_am_r13')}
                          className={`px-1.5 py-0.5 rounded font-medium ${
                            mwVariant === 'mw_am_r13'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          9 kHz
                        </button>
                        <button
                          type="button"
                          data-testid="variant-mw-r2"
                          onClick={() => setMwVariant('mw_am_r2')}
                          className={`px-1.5 py-0.5 rounded font-medium ${
                            mwVariant === 'mw_am_r2'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          10 kHz
                        </button>
                      </div>
                    )}
                    {p.groupIndex === 2 && (
                      <div className="flex border border-slate-200 rounded bg-white p-0.5 text-[10px]">
                        <button
                          type="button"
                          data-testid="variant-air-25"
                          onClick={() => setAirVariant('aviation_vhf_25')}
                          className={`px-1.5 py-0.5 rounded font-medium ${
                            airVariant === 'aviation_vhf_25'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          25 kHz
                        </button>
                        <button
                          type="button"
                          data-testid="variant-air-833"
                          onClick={() => setAirVariant('aviation_vhf_833')}
                          className={`px-1.5 py-0.5 rounded font-medium ${
                            airVariant === 'aviation_vhf_833'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          8.33 kHz
                        </button>
                      </div>
                    )}
                    {p.groupIndex === 5 && (
                      <div className="flex border border-slate-200 rounded bg-white p-0.5 text-[10px]">
                        <button
                          type="button"
                          data-testid="variant-2way-125"
                          onClick={() => setTwoWayVariant('two_way_fm_125')}
                          className={`px-1.5 py-0.5 rounded font-medium ${
                            twoWayVariant === 'two_way_fm_125'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          12.5 kHz
                        </button>
                        <button
                          type="button"
                          data-testid="variant-2way-25"
                          onClick={() => setTwoWayVariant('two_way_fm_25')}
                          className={`px-1.5 py-0.5 rounded font-medium ${
                            twoWayVariant === 'two_way_fm_25'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          25 kHz
                        </button>
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 leading-snug">{p.courseSummary}</p>

                  {/* Real-world specification grid */}
                  <div className="bg-white border border-slate-200 rounded p-2 text-[11px] font-mono tabular-nums space-y-1">
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Band:</span>
                      <span className="text-slate-900">{p.bandLabel}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Channel / B_T:</span>
                      <span className="text-slate-900">
                        {formatFreq(p.channelBwRealHz)} / B_T {formatFreq(p.btRealHz)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Real f_c / W:</span>
                      <span className="text-slate-900">
                        {formatFreq(p.fcRealHz)} / {formatFreq(p.wRealHz)}
                      </span>
                    </div>
                    {p.ifRealHz !== null && (
                      <div className="flex justify-between">
                        <span className="font-sans text-slate-500">Standard IF:</span>
                        <span className="text-blue-700">{formatFreq(p.ifRealHz)}</span>
                      </div>
                    )}
                    {p.dfRealHz !== null && p.dRatio !== null && (
                      <div className="flex justify-between">
                        <span className="font-sans text-slate-500">Df / D:</span>
                        <span className="text-blue-700">
                          {formatFreq(p.dfRealHz)} / D = {p.dRatio.toFixed(2)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Explicit Scale Factor & Editable Sim Values */}
                  <div className="text-[11px] text-slate-600 bg-blue-50/50 border border-blue-100 rounded px-2 py-1.5">
                    <span className="font-semibold text-blue-900">
                      Scale 1/{p.carrierScaleFactor}x
                      {p.basebandScaleFactor > 1 ? ` (BB 1/${p.basebandScaleFactor}x)` : ''}:
                    </span>{' '}
                    {p.scaleNote}
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    <label className="space-y-0.5">
                      <span className="text-slate-500 block">Sim fc (kHz)</span>
                      <input
                        type="number"
                        min={5}
                        max={200}
                        step={0.5}
                        value={Number((p.sim.fcHz / 1000).toFixed(2))}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 5) {
                            updatePresetSim(p.id, { fcHz: v * 1000 });
                          }
                        }}
                        className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums bg-white"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-500 block">Sim fm (kHz)</span>
                      <input
                        type="number"
                        min={0.2}
                        max={20}
                        step={0.1}
                        value={Number((p.sim.f1Hz / 1000).toFixed(2))}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 0.2) {
                            updatePresetSim(p.id, { f1Hz: v * 1000 });
                          }
                        }}
                        className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums bg-white"
                      />
                    </label>
                    {p.scheme === 'am' && (
                      <label className="space-y-0.5">
                        <span className="text-slate-500 block">AM mu</span>
                        <input
                          type="number"
                          min={0.1}
                          max={1.0}
                          step={0.1}
                          value={p.sim.amMu}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              updatePresetSim(p.id, { amMu: Math.max(0.1, Math.min(1.0, v)) });
                            }
                          }}
                          className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums bg-white"
                        />
                      </label>
                    )}
                    {p.scheme === 'fm' && (
                      <label className="space-y-0.5">
                        <span className="text-slate-500 block">Sim Df (kHz)</span>
                        <input
                          type="number"
                          min={0.5}
                          max={30}
                          step={0.5}
                          value={Number((p.sim.kfHzPerV / 1000).toFixed(2))}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v >= 0.5) {
                              updatePresetSim(p.id, { kfHzPerV: v * 1000 });
                            }
                          }}
                          className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums bg-white"
                        />
                      </label>
                    )}
                    {p.scheme === 'vsb' && (
                      <label className="space-y-0.5">
                        <span className="text-slate-500 block">Sim fv (kHz)</span>
                        <input
                          type="number"
                          min={0.2}
                          max={3}
                          step={0.05}
                          value={Number((p.sim.vsbVestigeHz / 1000).toFixed(2))}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v >= 0.2) {
                              updatePresetSim(p.id, { vsbVestigeHz: v * 1000 });
                            }
                          }}
                          className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono tabular-nums bg-white"
                        />
                      </label>
                    )}
                    {p.scheme === 'ssb' && (
                      <label className="space-y-0.5">
                        <span className="text-slate-500 block">Sideband</span>
                        <select
                          value={p.sim.ssbSideband}
                          onChange={(e) =>
                            updatePresetSim(p.id, {
                              ssbSideband: e.target.value as 'usb' | 'lsb',
                            })
                          }
                          className="w-full px-1 py-0.5 border border-slate-300 rounded bg-white text-slate-900"
                        >
                          <option value="usb">USB</option>
                          <option value="lsb">LSB</option>
                        </select>
                      </label>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  data-testid={`load-preset-${p.id}`}
                  onClick={() => onLoadCoursePreset?.(p)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors"
                >
                  <span>Load into Modulation Lab</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
