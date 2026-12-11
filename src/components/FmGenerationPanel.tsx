/**
 * Step 2 Chunk 3 (S2-06): FM/PM Generation Lab Panel
 * Sub-views:
 *  1. Armstrong Designer (exact B8 96 MHz slide table, legacy beta1=0.02@15kHz comparison,
 *     scaled passband multiplier/mixer harmonic-selection sim, arctan distortion vs beta1,
 *     and B9 phase noise +20 log10 N)
 *  2. Direct VCO (varactor nonlinearity c2/c3, thermal carrier drift vs 2 kHz tolerance)
 *  3. PLL-Stabilised Direct FM (/N, crystal ref, message injected AFTER loop filter,
 *     loop bandwidth vs lowest fm)
 *  4. Saturated Class C/E/F PA (AM-to-PM conversion & spectral regrowth: FM vs AM)
 */

import { useMemo, useState } from 'react';
import {
  ARMSTRONG_B8_PRESET,
  designArmstrongTransmitter,
  evaluateArctanDistortionSweep,
  simulateArmstrongMultiplierAndMixer,
  simulateDirectVco,
  simulatePhaseNoiseMultiplication,
  simulatePllStabilisedDirectFm,
  simulateSaturatedPaAmToPm,
  type ArmstrongDesignInput,
} from '../dsp/fmGeneration';
import { PlotCanvas, type PlotMarker } from './PlotCanvas';

type GenSubTab = 'armstrong' | 'direct_vco' | 'pll_fm' | 'saturated_pa';

function formatFreqAuto(hz: number): string {
  const abs = Math.abs(hz);
  if (abs >= 1e6) return `${(hz / 1e6).toFixed(3)} MHz`;
  if (abs >= 1e3) return `${(hz / 1e3).toFixed(2)} kHz`;
  return `${hz.toFixed(1)} Hz`;
}

export function FmGenerationPanel() {
  const [subTab, setSubTab] = useState<GenSubTab>('armstrong');

  // --- 1. Armstrong state (defaults to exact B8 slide table) ---
  const [armInput, setArmInput] = useState<ArmstrongDesignInput>(ARMSTRONG_B8_PRESET);
  const [armSpecStage, setArmSpecStage] = useState<'harmonic_select' | 'full_chain'>(
    'harmonic_select',
  );

  // --- 2. Direct VCO state ---
  const [vcoC2, setVcoC2] = useState<number>(0.08);
  const [vcoC3, setVcoC3] = useState<number>(0.05);
  const [vcoDriftHz, setVcoDriftHz] = useState<number>(2500);

  // --- 3. PLL-stabilised direct FM state ---
  const [pllDivideN, setPllDivideN] = useState<number>(960);
  const [pllLoopBwHz, setPllLoopBwHz] = useState<number>(5);
  const [pllFmHz, setPllFmHz] = useState<number>(50);
  const [pllDriftHz, setPllDriftHz] = useState<number>(2500);

  // --- 4. Saturated PA AM-to-PM state ---
  const [paDriveRatio, setPaDriveRatio] = useState<number>(1.3);
  const [paAmToPmMaxDeg, setPaAmToPmMaxDeg] = useState<number>(30);

  // Memoized DSP computations (lazy per active sub-tab)
  const armDesign = useMemo(() => designArmstrongTransmitter(armInput), [armInput]);
  const armSim = useMemo(
    () => (subTab === 'armstrong' ? simulateArmstrongMultiplierAndMixer() : null),
    [subTab],
  );
  const armArctanSweep = useMemo(
    () => (subTab === 'armstrong' ? evaluateArctanDistortionSweep() : null),
    [subTab],
  );
  const armPhaseNoiseSim = useMemo(
    () => (subTab === 'armstrong' ? simulatePhaseNoiseMultiplication(5) : null),
    [subTab],
  );

  const directVcoRes = useMemo(() => {
    if (subTab !== 'direct_vco') return null;
    return simulateDirectVco({
      fcHz: 96_000_000,
      kfHzPerV: 15_000,
      fmHz: 1_000,
      amV: 1.0,
      acV: 1.0,
      varactorC2: vcoC2,
      varactorC3: vcoC3,
      driftHz: vcoDriftHz,
      fsHz: 64_000,
      numSamples: 256,
    });
  }, [subTab, vcoC2, vcoC3, vcoDriftHz]);

  const pllRes = useMemo(() => {
    if (subTab !== 'pll_fm') return null;
    return simulatePllStabilisedDirectFm({
      fcHz: 96_000_000,
      divideByN: pllDivideN,
      loopBandwidthHz: pllLoopBwHz,
      fmHz: pllFmHz,
      targetDfHz: 5_000,
      vcoDriftHz: pllDriftHz,
    });
  }, [subTab, pllDivideN, pllLoopBwHz, pllFmHz, pllDriftHz]);

  const paRes = useMemo(() => {
    if (subTab !== 'saturated_pa') return null;
    return simulateSaturatedPaAmToPm({
      driveRatio: paDriveRatio,
      amToPmMaxDeg: paAmToPmMaxDeg,
    });
  }, [subTab, paDriveRatio, paAmToPmMaxDeg]);

  // Helper to update Armstrong inputs (clears explicit N1/N2 overrides unless explicitly edited)
  const updateArmField = (patch: Partial<ArmstrongDesignInput>, clearOverrides = true) => {
    setArmInput((prev) => ({
      ...prev,
      ...patch,
      ...(clearOverrides ? { n1Override: undefined, n2Override: undefined } : {}),
    }));
  };

  return (
    <div className="space-y-3" data-testid="fm-generation-panel">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs">
        <div>
          <span className="font-semibold text-slate-900">FM Generation (S2-06):</span>{' '}
          <span className="text-slate-600">
            Indirect Armstrong crystal chain, direct VCO, PLL-stabilised direct FM, and saturated PA
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1 bg-white border border-slate-200 rounded p-0.5">
          {(
            [
              { id: 'armstrong', label: 'Armstrong Designer (B8/B9)' },
              { id: 'direct_vco', label: 'Direct VCO (Varactor/Drift)' },
              { id: 'pll_fm', label: 'PLL-Stabilised Direct FM' },
              { id: 'saturated_pa', label: 'Saturated PA (AM-to-PM)' },
            ] as Array<{ id: GenSubTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-2.5 py-1 rounded font-medium whitespace-nowrap transition-colors ${
                subTab === t.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* SUB-TAB 1: ARMSTRONG INDIRECT FM DESIGNER (B8 & B9)                  */}
      {/* ==================================================================== */}
      {subTab === 'armstrong' && (
        <div className="space-y-3" data-testid="armstrong-designer-view">
          {/* Preset & parameter controls */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Armstrong Crystal Chain Parameters (Design beta1 at LOWEST fm)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setArmInput(ARMSTRONG_B8_PRESET)}
                  className="px-2 py-1 rounded border border-blue-200 bg-blue-50 text-blue-800 font-medium hover:bg-blue-100"
                >
                  Load B8 Slide Preset (96 MHz, N=7500)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setArmInput({
                      f1Hz: 250_000,
                      beta1AtLowestFm: 0.25,
                      fmLowHz: 50,
                      fmHighHz: 15_000,
                      targetFcHz: 100_000_000,
                      targetDfHz: 75_000,
                      n1Override: 60,
                      n2Override: 100,
                      mixerSide: 'difference',
                    })
                  }
                  className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-100"
                >
                  FM 100 MHz Example (N=6000)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2">
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-slate-600">Crystal f1 (kHz)</span>
                <input
                  type="number"
                  step={10}
                  min={10}
                  max={5000}
                  value={Math.round(armInput.f1Hz / 1000)}
                  onChange={(e) =>
                    updateArmField({ f1Hz: Math.max(10, Number(e.target.value) || 200) * 1000 }, false)
                  }
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono text-slate-900"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-slate-600">beta1 @ fm_low</span>
                <input
                  type="number"
                  step={0.05}
                  min={0.05}
                  max={2.0}
                  value={armInput.beta1AtLowestFm}
                  onChange={(e) =>
                    updateArmField({
                      beta1AtLowestFm: Math.max(0.02, Math.min(2.0, Number(e.target.value) || 0.2)),
                    })
                  }
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono text-slate-900"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-slate-600">Lowest fm (Hz)</span>
                <input
                  type="number"
                  step={10}
                  min={20}
                  max={1000}
                  value={armInput.fmLowHz}
                  onChange={(e) =>
                    updateArmField({ fmLowHz: Math.max(10, Number(e.target.value) || 50) })
                  }
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono text-slate-900"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-slate-600">Target fc (MHz)</span>
                <input
                  type="number"
                  step={0.5}
                  min={10}
                  max={500}
                  value={Number((armInput.targetFcHz / 1e6).toFixed(2))}
                  onChange={(e) =>
                    updateArmField(
                      { targetFcHz: Math.max(1, Number(e.target.value) || 96) * 1e6 },
                      false,
                    )
                  }
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono text-slate-900"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-slate-600">Target Df (kHz)</span>
                <input
                  type="number"
                  step={5}
                  min={1}
                  max={200}
                  value={Number((armInput.targetDfHz / 1000).toFixed(1))}
                  onChange={(e) =>
                    updateArmField({ targetDfHz: Math.max(1, Number(e.target.value) || 75) * 1000 })
                  }
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono text-slate-900"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-slate-600">Stage 1 mult (n1)</span>
                <input
                  type="number"
                  step={1}
                  min={1}
                  max={500}
                  value={armDesign.n1}
                  onChange={(e) => {
                    const n1Val = Math.max(1, Math.round(Number(e.target.value) || 75));
                    setArmInput((prev) => ({
                      ...prev,
                      n1Override: n1Val,
                      n2Override: Math.max(1, Math.round(armDesign.nTotalRequired / n1Val)),
                    }));
                  }}
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono text-slate-900"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] text-slate-600">Stage 3 mult (n2)</span>
                <input
                  type="number"
                  step={1}
                  min={1}
                  max={500}
                  value={armDesign.n2}
                  onChange={(e) => {
                    const n2Val = Math.max(1, Math.round(Number(e.target.value) || 100));
                    setArmInput((prev) => ({
                      ...prev,
                      n1Override: armDesign.n1,
                      n2Override: n2Val,
                    }));
                  }}
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono text-slate-900"
                />
              </label>
            </div>
          </div>

          {/* Summary KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Initial NBFM Deviation</div>
              <div className="text-sm font-semibold text-slate-900">
                Df1 = {armDesign.df1Hz.toFixed(1)} Hz
              </div>
              <div className="text-[11px] text-slate-600">
                beta1 = {armDesign.input.beta1AtLowestFm.toFixed(2)} @ {armDesign.input.fmLowHz} Hz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Total Multiplication</div>
              <div className="text-sm font-semibold text-blue-700">
                N = {armDesign.nTotalActual} ({armDesign.n1} x {armDesign.n2})
              </div>
              <div className="text-[11px] text-slate-600">
                LO = {(armDesign.fLoHz / 1e6).toFixed(3)} MHz ({armDesign.mixerMode})
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Final Output (Theory)</div>
              <div className="text-sm font-semibold text-emerald-700">
                {(armDesign.finalFcHz / 1e6).toFixed(2)} MHz / {(armDesign.finalDfHz / 1000).toFixed(1)}{' '}
                kHz
              </div>
              <div className="text-[11px] text-slate-600">
                beta({(armDesign.input.fmHighHz / 1000).toFixed(0)} kHz) ={' '}
                {armDesign.finalBetaAtFmHigh.toFixed(2)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">
                Phase Noise Penalty (20 log10 N)
              </div>
              <div className="text-sm font-semibold text-amber-700">
                +{armDesign.phaseNoiseTotalDb.toFixed(2)} dB
              </div>
              <div className="text-[11px] text-slate-600">
                After x{armDesign.n1}: +{armDesign.phaseNoiseStage1Db.toFixed(2)} dB (B9)
              </div>
            </div>
          </div>

          {/* Stage-by-stage Multiplier / Mixer Table */}
          <div className="overflow-x-auto border border-slate-200 rounded-md">
            <table className="w-full text-left border-collapse text-xs" data-testid="armstrong-stage-table">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-semibold">Stage</th>
                  <th className="py-2 px-3 font-semibold">Factorization</th>
                  <th className="py-2 px-3 font-semibold">Carrier f</th>
                  <th className="py-2 px-3 font-semibold">Deviation Df</th>
                  <th className="py-2 px-3 font-semibold">beta @ {armDesign.input.fmLowHz} Hz</th>
                  <th className="py-2 px-3 font-semibold">
                    beta @ {(armDesign.input.fmHighHz / 1000).toFixed(0)} kHz
                  </th>
                  <th className="py-2 px-3 font-semibold">Phase Noise (+20 log10 N)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {armDesign.stages.map((st) => (
                  <tr key={st.stage}>
                    <td className="py-1.5 px-3 font-sans font-medium text-slate-900">
                      <div>{st.stage}</div>
                      <div className="text-[11px] font-normal text-slate-500">{st.operation}</div>
                    </td>
                    <td className="py-1.5 px-3 text-slate-700">{st.factorization}</td>
                    <td className="py-1.5 px-3 text-slate-900 font-semibold">
                      {formatFreqAuto(st.carrierHz)}
                    </td>
                    <td className="py-1.5 px-3 text-blue-700 font-semibold">
                      {formatFreqAuto(st.dfHz)}
                    </td>
                    <td className="py-1.5 px-3 text-slate-700">{st.betaAtFmLow.toFixed(2)}</td>
                    <td className="py-1.5 px-3 text-slate-700">{st.betaAtFmHigh.toFixed(4)}</td>
                    <td className="py-1.5 px-3 text-amber-700">
                      +{st.phaseNoiseIncreaseDb.toFixed(2)} dB (x{st.cumulativeN})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Legacy comparison warning banner + current beta1 safety check */}
          <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-950 space-y-1">
            <div>
              <span className="font-semibold">Legacy Case Comparison:</span>{' '}
              {armDesign.legacyComparison.warningText}
            </div>
            <div className="font-mono text-[11px] text-amber-900">
              {`Current beta1 = ${armDesign.input.beta1AtLowestFm.toFixed(2)} (${
                armDesign.isBeta1NarrowbandSafe ? 'SAFE <= 0.3' : 'WARN > 0.3'
              }): arctan phase THD = ${armDesign.arctanDistortionAtBeta1.thdPct.toFixed(3)}%, peak phase err = ${armDesign.arctanDistortionAtBeta1.peakPhaseErrPct.toFixed(2)}%, parasitic AM ripple = ${armDesign.arctanDistortionAtBeta1.amRipplePct.toFixed(2)}%`}
            </div>
          </div>

          {/* Two-column visual checks: (left) Scaled Passband Harmonic Selection & Mixer Sim, (right) Arctan Distortion vs beta1 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {armSim && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    Simulated Multiplier Harmonic Selection &amp; Mixer Check
                  </span>
                  <div className="flex items-center border border-slate-200 rounded p-0.5 bg-slate-50">
                    <button
                      type="button"
                      onClick={() => setArmSpecStage('harmonic_select')}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                        armSpecStage === 'harmonic_select'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      x3 Cube + BPF
                    </button>
                    <button
                      type="button"
                      onClick={() => setArmSpecStage('full_chain')}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                        armSpecStage === 'full_chain'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Mixer + x5 Out
                    </button>
                  </div>
                </div>

                {armSpecStage === 'harmonic_select' ? (
                  <PlotCanvas
                    testId="plot-armstrong-harmonic-selection"
                    title="x3 Nonlinear Multiplier Comb (f1=8 kHz & 3f1=24 kHz) -> BPF Selects 3f1"
                    subtitle={`Fundamental 8 kHz rejected by ${armSim.fundamentalRejectionDb.toFixed(1)} dB · Measured Df: ${armSim.measuredDf1Hz.toFixed(1)} Hz -> ${armSim.measuredDf2Hz.toFixed(1)} Hz (x3.00)`}
                    xLabel="Frequency (kHz)"
                    yLabel="Magnitude (dBV)"
                    yRange={[-95, 10]}
                    series={[
                      {
                        label: 'After s^3 (f1 + 3f1 comb)',
                        x: armSim.freqKhz,
                        y: armSim.specAfterCubeDbv,
                        color: '#94a3b8',
                        dashed: true,
                      },
                      {
                        label: 'After BPF @ 24 kHz (selected)',
                        x: armSim.freqKhz,
                        y: armSim.specAfterBpf1Dbv,
                        color: '#2563eb',
                      },
                    ]}
                    markers={[
                      { axis: 'x', value: 8, label: 'f1=8k (rej)', color: '#dc2626' },
                      { axis: 'x', value: 24, label: '3f1=24k (kept)', color: '#059669' },
                    ]}
                    heightPx={215}
                  />
                ) : (
                  <PlotCanvas
                    testId="plot-armstrong-full-chain"
                    title="Full Scaled Chain: 8 kHz -> x3 (24 kHz) -> Mix LO 16 kHz (8 kHz) -> x5 (40 kHz)"
                    subtitle={`Mixer keeps Df=${armSim.measuredDf3Hz.toFixed(1)} Hz unchanged · Final out: ${(armSim.measuredFcOutHz / 1000).toFixed(2)} kHz, Df=${armSim.measuredDfOutHz.toFixed(1)} Hz (expected ${armSim.expectedDfOutHz.toFixed(1)} Hz)`}
                    xLabel="Frequency (kHz)"
                    yLabel="Magnitude (dBV)"
                    yRange={[-95, 10]}
                    series={[
                      {
                        label: 'After Mixer (8 kHz, Df=307 Hz)',
                        x: armSim.freqKhz,
                        y: armSim.specAfterMixerDbv,
                        color: '#d97706',
                        dashed: true,
                      },
                      {
                        label: 'Final x5 Out (40 kHz, Df=1536 Hz)',
                        x: armSim.freqKhz,
                        y: armSim.specFinalOutDbv,
                        color: '#059669',
                      },
                    ]}
                    markers={[
                      { axis: 'x', value: 8, label: 'Post-mix 8k', color: '#d97706' },
                      { axis: 'x', value: 40, label: 'Final 40k (beta=3)', color: '#059669' },
                    ]}
                    heightPx={215}
                  />
                )}

                {armPhaseNoiseSim && (
                  <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-[11px] font-mono text-slate-700">
                    {`Simulated Phase Noise Check (x${armPhaseNoiseSim.nMult} multiplier): RMS phase ${(armPhaseNoiseSim.rmsPhaseInRad * 1000).toFixed(2)} mrad -> ${(armPhaseNoiseSim.rmsPhaseOutRad * 1000).toFixed(2)} mrad (+${armPhaseNoiseSim.measuredIncreaseDb.toFixed(2)} dB vs theory +${armPhaseNoiseSim.theoryIncreaseDb.toFixed(2)} dB)`}
                  </div>
                )}
              </div>
            )}

            {armArctanSweep && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  Indirect NBFM Arctan Distortion vs beta1 (Keep beta1 {'<='} 0.2-0.3)
                </div>
                <PlotCanvas
                  testId="plot-armstrong-arctan-distortion"
                  title="Phase Distortion from phi(t) = atan(beta1 sin(wm t)) & Parasitic AM Ripple"
                  subtitle={`At beta1=${armDesign.input.beta1AtLowestFm.toFixed(2)}: THD=${armDesign.arctanDistortionAtBeta1.thdPct.toFixed(3)}%, AM ripple=${armDesign.arctanDistortionAtBeta1.amRipplePct.toFixed(2)}% (vs beta1=6 legacy: THD=${armDesign.legacyComparison.arctanThdAtFmLowPct.toFixed(1)}%)`}
                  xLabel="Initial NBFM Index beta1 (rad)"
                  yLabel="Distortion / Error (%)"
                  series={[
                    {
                      label: 'Phase THD (%)',
                      x: armArctanSweep.betaGrid,
                      y: armArctanSweep.thdPctGrid,
                      color: '#dc2626',
                    },
                    {
                      label: 'Peak Phase Error (%)',
                      x: armArctanSweep.betaGrid,
                      y: armArctanSweep.peakPhaseErrPctGrid,
                      color: '#2563eb',
                    },
                    {
                      label: 'Parasitic AM Ripple (%)',
                      x: armArctanSweep.betaGrid,
                      y: armArctanSweep.amRipplePctGrid,
                      color: '#d97706',
                      dashed: true,
                    },
                  ]}
                  markers={
                    [
                      {
                        axis: 'x',
                        value: Math.min(2.0, armDesign.input.beta1AtLowestFm),
                        label: `beta1=${armDesign.input.beta1AtLowestFm.toFixed(2)}`,
                        color: '#059669',
                      },
                      { axis: 'x', value: 0.3, label: 'NB limit 0.3', color: '#64748b' },
                    ] as PlotMarker[]
                  }
                  heightPx={215}
                />
                <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-[11px] text-slate-600">
                  Indirect NBFM adds quadrature sidebands that create both{' '}
                  <span className="font-mono">atan(beta1 sin)</span> phase compression (3rd harmonic
                  distortion) and <span className="font-mono">sqrt(1 + beta1^2 sin^2)</span>{' '}
                  envelope ripple (removed by a limiter before multiplication).
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 2: DIRECT VCO (VARACTOR NONLINEARITY & DRIFT)                */}
      {/* ==================================================================== */}
      {subTab === 'direct_vco' && directVcoRes && (
        <div className="space-y-3" data-testid="direct-vco-view">
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Direct LC-Tank Varactor VCO: fi(t) = fc + drift + kf (m + c2 m^2 + c3 m^3)
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setVcoC2(0);
                    setVcoC3(0);
                    setVcoDriftHz(0);
                  }}
                  className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                >
                  Ideal Linear VCO
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVcoC2(0.08);
                    setVcoC3(0.05);
                    setVcoDriftHz(2500);
                  }}
                  className="px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
                >
                  Typical Drift + Varactor
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Quadratic varactor c2 (1/V)</span>
                  <span className="font-mono font-semibold text-slate-900">{vcoC2.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={-0.25}
                  max={0.25}
                  step={0.01}
                  value={vcoC2}
                  onChange={(e) => setVcoC2(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Cubic varactor c3 (1/V^2)</span>
                  <span className="font-mono font-semibold text-slate-900">{vcoC3.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={-0.25}
                  max={0.25}
                  step={0.01}
                  value={vcoC3}
                  onChange={(e) => setVcoC3(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Thermal carrier drift (Hz)</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {vcoDriftHz >= 0 ? '+' : ''}
                    {vcoDriftHz} Hz
                  </span>
                </div>
                <input
                  type="range"
                  min={-5000}
                  max={5000}
                  step={100}
                  value={vcoDriftHz}
                  onChange={(e) => setVcoDriftHz(Number(e.target.value))}
                  className="w-full accent-amber-600"
                />
              </label>
            </div>
          </div>

          {directVcoRes.warningText && (
            <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-950 font-medium">
              {directVcoRes.warningText}
            </div>
          )}

          {/* Readouts */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Total Carrier Shift</div>
              <div
                className={`text-sm font-semibold ${
                  directVcoRes.exceedsBroadcastDrift2kHz ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {directVcoRes.meanCarrierShiftHz >= 0 ? '+' : ''}
                {directVcoRes.meanCarrierShiftHz.toFixed(0)} Hz
              </div>
              <div className="text-[11px] text-slate-500">
                Tolerance: +/-2000 Hz (c2 shift {directVcoRes.rectificationShiftHz.toFixed(0)} Hz)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Frequency Deviation THD</div>
              <div className="text-sm font-semibold text-slate-900">
                {directVcoRes.thdPct.toFixed(2)}%
              </div>
              <div className="text-[11px] text-slate-500">Ideal = 0.00%</div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">2nd / 3rd Harmonic</div>
              <div className="text-sm font-semibold text-slate-900">
                {directVcoRes.h2Dbc.toFixed(1)} / {directVcoRes.h3Dbc.toFixed(1)} dBc
              </div>
              <div className="text-[11px] text-slate-500">
                H1 = {(directVcoRes.h1Hz / 1000).toFixed(2)} kHz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Peak Deviation</div>
              <div className="text-sm font-semibold text-blue-700">
                {(directVcoRes.peakDevVcoHz / 1000).toFixed(2)} kHz
              </div>
              <div className="text-[11px] text-slate-500">
                Ideal = {(directVcoRes.peakDevIdealHz / 1000).toFixed(2)} kHz
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <PlotCanvas
              testId="plot-vco-tuning-curve"
              title="VCO Tuning Characteristic: Actual Varactor vs Linear Tangent"
              subtitle="Even c2 curves asymmetrically (adds DC carrier shift); odd c3 compresses/expands peaks"
              xLabel="Control Voltage m (V)"
              yLabel="Freq Offset fi - fc (Hz)"
              series={[
                {
                  label: 'Ideal linear kf * m',
                  x: directVcoRes.vGrid,
                  y: directVcoRes.fIdealCurveHz,
                  color: '#64748b',
                  dashed: true,
                },
                {
                  label: 'Nonlinear + drifted VCO',
                  x: directVcoRes.vGrid,
                  y: directVcoRes.fVcoCurveHz,
                  color: '#dc2626',
                },
              ]}
              heightPx={215}
            />
            <PlotCanvas
              testId="plot-vco-fi-waveform"
              title="Instantaneous Frequency Offset fi(t) - fc (2 ms)"
              subtitle={`Measured mean carrier offset = ${directVcoRes.meanCarrierShiftHz.toFixed(0)} Hz · THD = ${directVcoRes.thdPct.toFixed(2)}%`}
              xLabel="Time (ms)"
              yLabel="fi(t) - fc (Hz)"
              series={[
                {
                  label: 'Ideal FM fi(t) - fc',
                  x: directVcoRes.tMs,
                  y: directVcoRes.fiIdealOffsetHz,
                  color: '#2563eb',
                  dashed: true,
                },
                {
                  label: 'Direct VCO fi(t) - fc',
                  x: directVcoRes.tMs,
                  y: directVcoRes.fiVcoOffsetHz,
                  color: '#dc2626',
                },
              ]}
              heightPx={215}
            />
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 3: PLL-STABILISED DIRECT FM                                  */}
      {/* ==================================================================== */}
      {subTab === 'pll_fm' && pllRes && (
        <div className="space-y-3" data-testid="pll-stabilised-fm-view">
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-[11px] text-slate-800">
                {`[VCO 96 MHz] -> [/N=${pllRes.divideByN}] -> [Phase Det vs Crystal f_ref=${formatFreqAuto(pllRes.crystalRefHz)}] -> [Loop Filter f_loop=${pllRes.loopBandwidthHz} Hz] -> (+ m(t) AFTER loop filter) -> [VCO]`}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPllLoopBwHz(5);
                    setPllFmHz(50);
                    setPllDriftHz(2500);
                  }}
                  className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-900 font-medium hover:bg-emerald-100"
                >
                  Good: f_loop=5 Hz {'<<'} fm=50 Hz
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPllLoopBwHz(150);
                    setPllFmHz(50);
                    setPllDriftHz(2500);
                  }}
                  className="px-2 py-0.5 rounded border border-red-200 bg-red-50 text-red-900 font-medium hover:bg-red-100"
                >
                  Bad: f_loop=150 Hz (cancels fm=50 Hz!)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Loop BW f_loop (Hz)</span>
                  <span className="font-mono font-semibold text-slate-900">{pllLoopBwHz} Hz</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={300}
                  step={1}
                  value={pllLoopBwHz}
                  onChange={(e) => setPllLoopBwHz(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Message fm (Hz)</span>
                  <span className="font-mono font-semibold text-slate-900">{pllFmHz} Hz</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={500}
                  step={5}
                  value={pllFmHz}
                  onChange={(e) => setPllFmHz(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Divide-by-N</span>
                  <span className="font-mono font-semibold text-slate-900">{pllDivideN}</span>
                </div>
                <input
                  type="range"
                  min={100}
                  max={4000}
                  step={20}
                  value={pllDivideN}
                  onChange={(e) => setPllDivideN(Number(e.target.value))}
                  className="w-full accent-slate-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Open-Loop Drift (Hz)</span>
                  <span className="font-mono font-semibold text-slate-900">+{pllDriftHz} Hz</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={5000}
                  step={100}
                  value={pllDriftHz}
                  onChange={(e) => setPllDriftHz(Number(e.target.value))}
                  className="w-full accent-amber-600"
                />
              </label>
            </div>
          </div>

          {pllRes.warningText && (
            <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-950 font-medium">
              {pllRes.warningText}
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Crystal Ref (fc / N)</div>
              <div className="text-sm font-semibold text-slate-900">
                {formatFreqAuto(pllRes.crystalRefHz)}
              </div>
              <div className="text-[11px] text-slate-500">96 MHz / {pllRes.divideByN}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Residual Steady-State Drift</div>
              <div className="text-sm font-semibold text-emerald-700">
                {pllRes.residualDriftHz.toFixed(1)} Hz
              </div>
              <div className="text-[11px] text-slate-500">
                From +{pllRes.vcoDriftHz} Hz ({pllRes.driftRejectionDb.toFixed(1)} dB rej)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Recovered Modulation Df</div>
              <div
                className={`text-sm font-semibold ${
                  pllRes.loopCancelsMessage ? 'text-red-700' : 'text-blue-700'
                }`}
              >
                {pllRes.measuredDfHz.toFixed(0)} Hz ({(pllRes.msgPassRatioMeasured * 100).toFixed(1)}
                %)
              </div>
              <div className="text-[11px] text-slate-500">
                Target Df = {pllRes.targetDfHz.toFixed(0)} Hz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Theory |H_msg(fm)|</div>
              <div className="text-sm font-semibold text-slate-900">
                {pllRes.msgPassDbTheory.toFixed(2)} dB
              </div>
              <div className="text-[11px] text-slate-500">
                Ratio fm/f_loop = {(pllRes.fmHz / pllRes.loopBandwidthHz).toFixed(1)}x
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <PlotCanvas
              testId="plot-pll-fm-transfer"
              title="Closed-Loop Transfer vs Frequency: Message (HPF) vs Loop Tracking (LPF)"
              subtitle="DC drift falls inside LPF and is cancelled; audio message above f_loop passes untouched"
              xLabel="Frequency (Hz, 0.5 to 600 Hz zoom)"
              yLabel="Magnitude (dB)"
              xRange={[0, 600]}
              yRange={[-45, 6]}
              series={[
                {
                  label: '|H_msg(f)| Message passband (HPF)',
                  x: pllRes.sweepFreqHz,
                  y: pllRes.sweepMsgMagDb,
                  color: '#2563eb',
                },
                {
                  label: '|H_loop(f)| Drift tracking (LPF)',
                  x: pllRes.sweepFreqHz,
                  y: pllRes.sweepLoopLpfMagDb,
                  color: '#d97706',
                  dashed: true,
                },
              ]}
              markers={[
                { axis: 'x', value: pllRes.loopBandwidthHz, label: `f_loop=${pllRes.loopBandwidthHz} Hz`, color: '#dc2626' },
                { axis: 'x', value: pllRes.fmHz, label: `fm=${pllRes.fmHz} Hz`, color: '#059669' },
              ]}
              heightPx={215}
            />
            <PlotCanvas
              testId="plot-pll-fm-time"
              title="Time-Domain Simulation: Open-Loop Drifted VCO vs PLL-Stabilised FM"
              subtitle={`Open-loop mean = +${pllRes.vcoDriftHz} Hz · Locked steady mean = ${pllRes.residualDriftHz.toFixed(1)} Hz · Measured Df = ${pllRes.measuredDfHz.toFixed(0)} Hz`}
              xLabel="Time (ms)"
              yLabel="fi(t) - fc (Hz)"
              series={[
                {
                  label: 'Open-loop VCO (with thermal drift)',
                  x: pllRes.tMs,
                  y: pllRes.fiOpenLoopOffsetHz,
                  color: '#94a3b8',
                  dashed: true,
                },
                {
                  label: 'PLL-stabilised VCO output',
                  x: pllRes.tMs,
                  y: pllRes.fiPllLockedOffsetHz,
                  color: '#2563eb',
                },
              ]}
              heightPx={215}
            />
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 4: SATURATED CLASS C/E/F PA (AM-TO-PM DEMO)                  */}
      {/* ==================================================================== */}
      {subTab === 'saturated_pa' && paRes && (
        <div className="space-y-3" data-testid="saturated-pa-view">
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Saturated Nonlinear Power Amplifier (Class C/E/F, eta {'>='} 70%): Constant-Envelope FM
                vs Varying-Envelope AM
              </span>
              <span className="font-mono text-emerald-700 font-semibold">
                Est. Saturated PA Efficiency: {paRes.classCEfficiencyPct.toFixed(0)}%
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">Input Drive Ratio (r_avg / A_sat)</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {paRes.driveRatio.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={2.0}
                  step={0.05}
                  value={paDriveRatio}
                  onChange={(e) => setPaDriveRatio(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">PA Saturation AM-to-PM Coefficient (deg)</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {paAmToPmMaxDeg.toFixed(0)} deg
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={50}
                  step={2}
                  value={paAmToPmMaxDeg}
                  onChange={(e) => setPaAmToPmMaxDeg(Number(e.target.value))}
                  className="w-full accent-red-600"
                />
              </label>
            </div>
          </div>

          {/* Side-by-side comparison cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2 text-emerald-950">
              <div className="font-sans font-semibold text-emerald-900">
                Constant-Envelope FM through Saturated PA
              </div>
              <div>
                Envelope variation: {paRes.fmEnvelopeVariationPct.toFixed(2)}% · AM-to-PM distortion:{' '}
                {paRes.fmAmToPmPeakToPeakDeg.toFixed(2)} deg
              </div>
              <div>
                Spectral shape error: {paRes.fmSpectralRegrowthDbc.toFixed(3)} dB (zero splatter —
                safe for high-efficiency Class C/E/F PA)
              </div>
            </div>
            <div className="bg-red-50 border border-red-200 rounded-md px-3 py-2 text-red-950">
              <div className="font-sans font-semibold text-red-900">
                Varying-Envelope AM (mu=0.8) through Saturated PA
              </div>
              <div>
                AM-AM compression: {paRes.amEnvelopeCompressionPct.toFixed(1)}% · AM-to-PM distortion:{' '}
                {paRes.amAmToPmPeakToPeakDeg.toFixed(1)} deg pk-pk
              </div>
              <div>
                Out-of-band splatter (fc +/- 2fm, 3fm): {paRes.amSpectralRegrowthDbc.toFixed(1)} dBc
                (requires backed-off linear Class A/AB PA)
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <PlotCanvas
              testId="plot-pa-am-am-pm"
              title="PA AM-AM Compression & AM-to-PM Curve"
              subtitle="Operating at r/A_sat = const keeps FM at a single point"
              xLabel="Normalized Input Envelope r / A_sat"
              yLabel="Output Env (blue) / Phase / 30 deg (red)"
              series={[
                {
                  label: 'AM-AM r_out / A_sat',
                  x: paRes.rInNormGrid,
                  y: paRes.rOutNormGrid,
                  color: '#2563eb',
                },
                {
                  label: 'AM-PM shift (deg / 30)',
                  x: paRes.rInNormGrid,
                  y: Float64Array.from(paRes.phaseShiftDegGrid, (d) => d / 30),
                  color: '#dc2626',
                  dashed: true,
                },
              ]}
              markers={[{ axis: 'x', value: paRes.driveRatio, label: 'FM fixed pt', color: '#059669' }]}
              heightPx={205}
            />
            <PlotCanvas
              testId="plot-pa-phase-distortion"
              title="Induced AM-to-PM Phase Distortion delta_phi(t)"
              subtitle={`FM = 0.00 deg flat · AM = ${paRes.amAmToPmPeakToPeakDeg.toFixed(1)} deg pk-pk`}
              xLabel="Time (ms)"
              yLabel="Phase Error (deg)"
              series={[
                {
                  label: 'FM phase distortion (0 deg)',
                  x: paRes.tMs,
                  y: paRes.fmPhaseDistortionDeg,
                  color: '#059669',
                },
                {
                  label: 'AM induced AM-to-PM (deg)',
                  x: paRes.tMs,
                  y: paRes.amPhaseDistortionDeg,
                  color: '#dc2626',
                },
              ]}
              heightPx={205}
            />
            <PlotCanvas
              testId="plot-pa-spectral-regrowth"
              title="PA Output Spectrum: AM Splatter vs Clean AM Input"
              subtitle={`AM develops fc +/- 2fm, 3fm sidebands (${paRes.amSpectralRegrowthDbc.toFixed(1)} dBc)`}
              xLabel="Frequency (kHz)"
              yLabel="Magnitude (dBV)"
              yRange={[-85, 5]}
              series={[
                {
                  label: 'AM Input (clean fc +/- fm)',
                  x: paRes.freqKhz,
                  y: paRes.amInSpecDbv,
                  color: '#94a3b8',
                  dashed: true,
                },
                {
                  label: 'AM After Saturated PA (splatter)',
                  x: paRes.freqKhz,
                  y: paRes.amOutSpecDbv,
                  color: '#dc2626',
                },
              ]}
              markers={[
                { axis: 'x', value: 20, label: 'fc', color: '#475569' },
                { axis: 'x', value: 22.05, label: '+2fm', color: '#dc2626' },
                { axis: 'x', value: 23.07, label: '+3fm', color: '#dc2626' },
              ]}
              heightPx={205}
            />
          </div>
        </div>
      )}
    </div>
  );
}
