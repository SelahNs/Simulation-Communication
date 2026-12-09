/**
 * Interactive Course Calculators Panel for ECEG-3174 (Chunk 5):
 * Thermal Noise (N1), Free-Space Path Loss & Friis Link Budget (N2/N3),
 * Multi-stage Friis Noise Figure Cascade (F9/N6), Quarter-Wave Antenna (A16),
 * Cable Loss (N4), Amplifier Stage (N5), Coherent LO Tolerances (A9/A10),
 * Superheterodyne (A15), and Shannon/Nyquist (F10).
 */

import { useState } from 'react';
import { ArrowUpDown } from 'lucide-react';
import {
  coherentPhaseLossStats,
  computeLinkBudget,
  loFreqErrorStats,
} from '../dsp/channel';
import { BOLTZMANN_J_PER_K, T0_KELVIN } from '../dsp/constants';
import {
  amplifierStage,
  cableLossDb,
  dbToPowerRatio,
  friisCascadeFromDb,
  nyquistSignallingPulsesPerSec,
  quarterWaveAntennaM,
  shannonCapacityBps,
  superhetFrequencies,
  thermalNoisePowerWatt,
  wattsToDbm,
  wattsToDbw,
} from '../dsp/math';

interface CascadeStageRow {
  name: string;
  gainDb: number;
  nfDb: number;
}

export function CalculatorsPanel() {
  // 1. Thermal Noise (N1)
  const [noiseBwHz, setNoiseBwHz] = useState<number>(15000);
  const [noiseTempK, setNoiseTempK] = useState<number>(T0_KELVIN);

  // 2. Link Budget / FSPL (N2 / N3)
  const [lbPtDbm, setLbPtDbm] = useState<number>(2);
  const [lbGtDbi, setLbGtDbi] = useState<number>(25);
  const [lbGrDbi, setLbGrDbi] = useState<number>(25);
  const [lbFreqMHz, setLbFreqMHz] = useState<number>(5000);
  const [lbDistM, setLbDistM] = useState<number>(500);
  const [lbCableDb, setLbCableDb] = useState<number>(0);
  const [lbSensDbm, setLbSensDbm] = useState<number>(-85);

  // 3. Friis Noise Figure Cascade (F9 / N6)
  const [stages, setStages] = useState<CascadeStageRow[]>([
    { name: 'Stage 1 (LNA)', gainDb: 20, nfDb: 4 },
    { name: 'Stage 2 (Filter)', gainDb: -1, nfDb: 1 },
    { name: 'Stage 3 (Mixer)', gainDb: 10, nfDb: 12 },
  ]);

  // 4. Quarter-Wave Antenna (A16), Cable (N4), Amplifier (N5)
  const [antFreqHz, setAntFreqHz] = useState<number>(1000000);
  const [cableAlpha, setCableAlpha] = useState<number>(0.05);
  const [cableLenM, setCableLenM] = useState<number>(100);
  const [ampPinDbw, setAmpPinDbw] = useState<number>(-60);
  const [ampSnrInDb, setAmpSnrInDb] = useState<number>(40);
  const [ampGainDb, setAmpGainDb] = useState<number>(20);
  const [ampNfDb, setAmpNfDb] = useState<number>(10);

  // 5. Coherent Phase/Freq Tolerance (A9 / A10) & Superhet (A15)
  const [cohPhiDeg, setCohPhiDeg] = useState<number>(20);
  const [loDeltaFHz, setLoDeltaFHz] = useState<number>(10);
  const [loFcMHz, setLoFcMHz] = useState<number>(10);
  const [superFcKHz, setSuperFcKHz] = useState<number>(1000);
  const [superIfKHz, setSuperIfKHz] = useState<number>(455);

  // 6. Shannon Capacity & Nyquist (F10)
  const [shBwHz, setShBwHz] = useState<number>(3000);
  const [shSnrDb, setShSnrDb] = useState<number>(30);

  // Computed results
  const pnWatt = thermalNoisePowerWatt(Math.max(0, noiseBwHz), Math.max(0, noiseTempK));
  const pnDbm = pnWatt > 0 ? wattsToDbm(pnWatt) : -Infinity;
  const pnDbw = pnWatt > 0 ? wattsToDbw(pnWatt) : -Infinity;
  const ktWHz = BOLTZMANN_J_PER_K * Math.max(0, noiseTempK);
  const ktDbmHz = ktWHz > 0 ? wattsToDbm(ktWHz) : -Infinity;

  const linkRes = computeLinkBudget({
    ptDbm: lbPtDbm,
    gtDbi: lbGtDbi,
    grDbi: lbGrDbi,
    freqHz: Math.max(1e3, lbFreqMHz * 1e6),
    distanceM: Math.max(0.01, lbDistM),
    cableLossDb: lbCableDb,
    sensitivityDbm: lbSensDbm,
  });

  const friisRes = friisCascadeFromDb(stages);
  const totalGainDb = stages.reduce((acc, s) => acc + s.gainDb, 0);

  const antLenM = quarterWaveAntennaM(Math.max(1, antFreqHz));
  const cableLoss = cableLossDb(cableAlpha, cableLenM);
  const ampRes = amplifierStage(ampPinDbw, ampSnrInDb, ampGainDb, ampNfDb);

  const cohStats = coherentPhaseLossStats(cohPhiDeg, 1.0);
  const loStats = loFreqErrorStats(loDeltaFHz, Math.max(1, loFcMHz * 1e6));
  const superRes = superhetFrequencies(superFcKHz * 1e3, superIfKHz * 1e3);

  const shCapBps = shannonCapacityBps(Math.max(0, shBwHz), dbToPowerRatio(shSnrDb));
  const shNyq = nyquistSignallingPulsesPerSec(Math.max(0, shBwHz));

  const updateStage = (idx: number, patch: Partial<CascadeStageRow>) => {
    setStages((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const swapFirstTwoStages = () => {
    setStages((prev) => (prev.length >= 2 ? [prev[1], prev[0], ...prev.slice(2)] : prev));
  };

  return (
    <div data-testid="course-calculators-panel" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* 1. Thermal Noise Calculator (N1) */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Thermal Noise Floor (N1: P_N = k * T * B)
            </h2>
            <p className="text-xs text-slate-500">
              k = 1.38e-23 J/K · T0 = 290 K -&gt; -174.0 dBm/Hz (-204.0 dBW/Hz)
            </p>
          </div>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => {
                setNoiseBwHz(15000);
                setNoiseTempK(290);
              }}
              className="px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded bg-slate-50 hover:bg-slate-100"
            >
              15 kHz
            </button>
            <button
              type="button"
              onClick={() => {
                setNoiseBwHz(200000);
                setNoiseTempK(290);
              }}
              className="px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded bg-slate-50 hover:bg-slate-100"
            >
              200 kHz
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div>
            <label className="block text-slate-600 mb-1">Bandwidth B (Hz)</label>
            <input
              type="number"
              value={noiseBwHz}
              onChange={(e) => setNoiseBwHz(Number(e.target.value) || 0)}
              className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Temperature T (K)</label>
            <input
              type="number"
              value={noiseTempK}
              onChange={(e) => setNoiseTempK(Number(e.target.value) || 0)}
              className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
        </div>
        <div
          data-testid="calc-thermal-result"
          className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs font-mono tabular-nums space-y-1 text-slate-800"
        >
          <div>
            P_N = <strong>{pnWatt.toExponential(3)} W</strong> ·{' '}
            <strong>{pnDbm.toFixed(2)} dBm</strong> · {pnDbw.toFixed(2)} dBW
          </div>
          <div className="text-slate-600">
            PSD k*T = {ktWHz.toExponential(3)} W/Hz ({ktDbmHz.toFixed(2)} dBm/Hz)
          </div>
        </div>
      </section>

      {/* 2. FSPL & Friis Link Budget (N2 / N3) */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Free-Space Path Loss & Link Budget (N2 / N3)
            </h2>
            <p className="text-xs text-slate-500">
              FSPL = 20 log10(4 pi d f / c) · P_r = P_t + G_t + G_r - FSPL - L_c
            </p>
          </div>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => {
                setLbPtDbm(2);
                setLbGtDbi(25);
                setLbGrDbi(25);
                setLbFreqMHz(5000);
                setLbDistM(500);
                setLbCableDb(0);
                setLbSensDbm(-85);
              }}
              className="px-2 py-0.5 text-[11px] font-mono border border-blue-200 text-blue-700 rounded bg-blue-50 hover:bg-blue-100"
            >
              N3 (5 GHz, 500 m)
            </button>
            <button
              type="button"
              onClick={() => {
                setLbPtDbm(70);
                setLbGtDbi(0);
                setLbGrDbi(0);
                setLbFreqMHz(100);
                setLbDistM(50000);
                setLbCableDb(0);
                setLbSensDbm(-90);
              }}
              className="px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded bg-slate-50 hover:bg-slate-100"
            >
              N2 (100 MHz, 50 km)
            </button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">P_t (dBm)</label>
            <input
              type="number"
              value={lbPtDbm}
              onChange={(e) => setLbPtDbm(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">G_t (dBi)</label>
            <input
              type="number"
              value={lbGtDbi}
              onChange={(e) => setLbGtDbi(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">G_r (dBi)</label>
            <input
              type="number"
              value={lbGrDbi}
              onChange={(e) => setLbGrDbi(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Freq (MHz)</label>
            <input
              type="number"
              value={lbFreqMHz}
              onChange={(e) => setLbFreqMHz(Number(e.target.value) || 1)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Distance (m)</label>
            <input
              type="number"
              value={lbDistM}
              onChange={(e) => setLbDistM(Number(e.target.value) || 1)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Sens S_min (dBm)</label>
            <input
              type="number"
              value={lbSensDbm}
              onChange={(e) => setLbSensDbm(Number(e.target.value) || -90)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
        </div>
        <div
          data-testid="calc-link-result"
          className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs font-mono tabular-nums space-y-1 text-slate-800"
        >
          <div>
            FSPL = <strong>{linkRes.fsplDb.toFixed(2)} dB</strong> · P_r ={' '}
            <strong>{linkRes.prDbm.toFixed(2)} dBm</strong> ({(linkRes.prDbm - 30).toFixed(2)} dBW) · Margin ={' '}
            <strong>{linkRes.marginDb?.toFixed(2) ?? '—'} dB</strong>
          </div>
          <div className="text-[11px] text-slate-600">
            lambda = {(linkRes.wavelengthM * 100).toFixed(2)} cm · d = {lbDistM} m · WARN-N3-DBM: P_t uses dBm (slide prints &quot;2 dB&quot;).
          </div>
        </div>
      </section>

      {/* 3. Multi-Stage Friis Noise Figure Cascade (F9 / N6) */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Friis Noise Figure Cascade (F9 / N6)
            </h2>
            <p className="text-xs text-slate-500">
              F = F1 + (F2 - 1)/G1 + (F3 - 1)/(G1*G2) [linear inside formula]
            </p>
          </div>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={swapFirstTwoStages}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] border border-slate-200 rounded bg-slate-50 hover:bg-slate-100"
            >
              <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
              <span>Swap 1-2</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setStages([
                  { name: 'Stage 1 (LNA)', gainDb: 10, nfDb: 3 },
                  { name: 'Stage 2 (Mixer)', gainDb: 0, nfDb: 10 },
                ])
              }
              className="px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded bg-slate-50 hover:bg-slate-100"
            >
              F9
            </button>
            <button
              type="button"
              onClick={() =>
                setStages([
                  { name: 'Stage 1 (LNA)', gainDb: 20, nfDb: 4 },
                  { name: 'Stage 2 (Filter)', gainDb: -1, nfDb: 1 },
                  { name: 'Stage 3 (Mixer)', gainDb: 10, nfDb: 12 },
                ])
              }
              className="px-2 py-0.5 text-[11px] font-mono border border-blue-200 text-blue-700 rounded bg-blue-50 hover:bg-blue-100"
            >
              N6
            </button>
          </div>
        </div>
        <div className="space-y-1.5 text-xs">
          {stages.map((st, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center">
              <span className="col-span-4 text-slate-700 truncate">{st.name}</span>
              <div className="col-span-4 flex items-center gap-1">
                <span className="text-[11px] text-slate-500">G:</span>
                <input
                  type="number"
                  value={st.gainDb}
                  onChange={(e) => updateStage(idx, { gainDb: Number(e.target.value) || 0 })}
                  className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-300 rounded"
                />
                <span className="text-[10px] text-slate-400">dB</span>
              </div>
              <div className="col-span-4 flex items-center gap-1">
                <span className="text-[11px] text-slate-500">NF:</span>
                <input
                  type="number"
                  value={st.nfDb}
                  onChange={(e) => updateStage(idx, { nfDb: Number(e.target.value) || 0 })}
                  className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-300 rounded"
                />
                <span className="text-[10px] text-slate-400">dB</span>
              </div>
            </div>
          ))}
        </div>
        <div
          data-testid="calc-friis-result"
          className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs font-mono tabular-nums text-slate-800"
        >
          F_total = <strong>{friisRes.fTotalLinear.toFixed(3)}</strong> · NF_total ={' '}
          <strong>{friisRes.nfTotalDb.toFixed(2)} dB</strong> · Total Gain ={' '}
          {totalGainDb.toFixed(1)} dB
        </div>
      </section>

      {/* 4. Quarter-Wave Antenna (A16), Cable Loss (N4) & Amplifier (N5) */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Antenna (A16), Cable Loss (N4) & Amplifier (N5)
          </h2>
          <p className="text-xs text-slate-500">
            L = c/(4f), L_cable = alpha * d, P_out = P_in + G, SNR_out = SNR_in - NF
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Antenna freq f (Hz)</label>
            <input
              type="number"
              value={antFreqHz}
              onChange={(e) => setAntFreqHz(Number(e.target.value) || 1)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 font-mono tabular-nums flex flex-col justify-center">
            <span className="text-[10px] text-slate-500">Quarter-wave L = c/(4f)</span>
            <strong>
              {antLenM >= 1000 ? `${(antLenM / 1000).toFixed(2)} km` : `${antLenM.toFixed(2)} m`}
            </strong>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">alpha (dB/m)</label>
            <input
              type="number"
              step={0.01}
              value={cableAlpha}
              onChange={(e) => setCableAlpha(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Length (m)</label>
            <input
              type="number"
              value={cableLenM}
              onChange={(e) => setCableLenM(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1 font-mono tabular-nums flex flex-col justify-center">
            <span className="text-[10px] text-slate-500">Cable loss</span>
            <strong>{cableLoss.toFixed(2)} dB</strong>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1.5 text-xs">
          <div>
            <label className="block text-[10px] text-slate-600">Pin (dBW)</label>
            <input
              type="number"
              value={ampPinDbw}
              onChange={(e) => setAmpPinDbw(Number(e.target.value) || 0)}
              className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-600">SNRin (dB)</label>
            <input
              type="number"
              value={ampSnrInDb}
              onChange={(e) => setAmpSnrInDb(Number(e.target.value) || 0)}
              className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-600">Gain (dB)</label>
            <input
              type="number"
              value={ampGainDb}
              onChange={(e) => setAmpGainDb(Number(e.target.value) || 0)}
              className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-600">NF (dB)</label>
            <input
              type="number"
              value={ampNfDb}
              onChange={(e) => setAmpNfDb(Number(e.target.value) || 0)}
              className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-800">
          Amp out: P_out = <strong>{ampRes.pOutDbw.toFixed(1)} dBW</strong> · SNR_out ={' '}
          <strong>{ampRes.snrOutDb.toFixed(1)} dB</strong>
        </div>
      </section>

      {/* 5. Coherent LO Tolerance (A9/A10) & Superhet (A15) */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Coherent LO Tolerances (A9 / A10) & Superhet (A15)
          </h2>
          <p className="text-xs text-slate-500">
            cos(phi) attenuation, sign-flip rate 2*deltaF, ppm = deltaF / fc, and f_image = fc + 2*f_IF
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Phase err phi (deg)</label>
            <input
              type="number"
              value={cohPhiDeg}
              onChange={(e) => setCohPhiDeg(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">LO err dF (Hz)</label>
            <input
              type="number"
              value={loDeltaFHz}
              onChange={(e) => setLoDeltaFHz(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Carrier fc (MHz)</label>
            <input
              type="number"
              value={loFcMHz}
              onChange={(e) => setLoFcMHz(Number(e.target.value) || 1)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded p-2 text-xs font-mono tabular-nums space-y-0.5 text-slate-800">
          <div>
            cos({cohPhiDeg} deg) = <strong>{cohStats.gainLinear.toFixed(3)}</strong> (
            {cohStats.lossDb.toFixed(2)} dB) · 1 dB limit: abs(phi) &lt;={' '}
            <strong>{cohStats.maxAllowedPhiDeg.toFixed(2)} deg</strong>
          </div>
          <div>
            dF = {loDeltaFHz} Hz -&gt; <strong>{loStats.signFlipsPerSec.toFixed(1)} flips/s</strong>{' '}
            (every {loStats.flipIntervalMs.toFixed(1)} ms) · <strong>{loStats.ppmAtFc.toFixed(3)} ppm</strong>{' '}
            @ {loFcMHz} MHz
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs pt-1 border-t border-slate-100">
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Tune fc (kHz)</label>
            <input
              type="number"
              value={superFcKHz}
              onChange={(e) => setSuperFcKHz(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">f_IF (kHz)</label>
            <input
              type="number"
              value={superIfKHz}
              onChange={(e) => setSuperIfKHz(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1 font-mono tabular-nums flex flex-col justify-center">
            <span className="text-[10px] text-slate-500">f_LO / f_image</span>
            <strong>
              {(superRes.fLoHz / 1e3).toFixed(0)} / {(superRes.fImageHz / 1e3).toFixed(0)} kHz
            </strong>
          </div>
        </div>
      </section>

      {/* 6. Shannon-Hartley Capacity & Nyquist Signalling (F10) */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Shannon Capacity & Nyquist Limit (F10)
          </h2>
          <p className="text-xs text-slate-500">
            C = B * log2(1 + SNR_linear) · Nyquist max rate = 2 * B pulses/s
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div>
            <label className="block text-slate-600 mb-1">Channel BW B (Hz)</label>
            <input
              type="number"
              value={shBwHz}
              onChange={(e) => setShBwHz(Number(e.target.value) || 0)}
              className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">SNR (dB)</label>
            <input
              type="number"
              value={shSnrDb}
              onChange={(e) => setShSnrDb(Number(e.target.value) || 0)}
              className="w-full px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 rounded"
            />
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs font-mono tabular-nums space-y-1 text-slate-800">
          <div>
            Shannon Capacity C = <strong>{(shCapBps / 1000).toFixed(2)} kbit/s</strong> (
            {shCapBps.toFixed(0)} bit/s)
          </div>
          <div className="text-slate-600">
            Nyquist rate 2*B = <strong>{shNyq.toFixed(0)} pulses/s</strong>
          </div>
        </div>
      </section>
    </div>
  );
}
