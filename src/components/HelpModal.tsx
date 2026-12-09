/**
 * Student Help Modal: lists every section, every control with units,
 * exact frequency-scaling note, and all course WARN notes from Parts 1-3.
 */

import { useEffect } from 'react';
import { X } from 'lucide-react';
import { COURSE_WARN_NOTES } from '../state/simDefaults';
import { SCALE_NOTE_TEXT } from './BlockDiagram';

interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function HelpModal({ isOpen, onClose }: HelpModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div>
            <h2 id="help-modal-title" className="text-lg font-semibold text-slate-900">
              ECEG-3174 Simulator Guide &amp; Course WARN Notes
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Introduction to Communication Systems · Addis Ababa University · Chapters 1-4 Theory
              Verification Tool
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help panel"
            className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="p-6 overflow-y-auto space-y-6 text-sm text-slate-700 leading-relaxed">
          {/* Scale note */}
          <section className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <h3 className="text-sm font-semibold text-slate-900 mb-1.5">
              Frequency Scaling &amp; Simulation Modes
            </h3>
            <p className="text-slate-700">
              <strong>Passband (Theory Mode):</strong> {SCALE_NOTE_TEXT} Once modulators are active
              (Chunk 3), an optional <em>Real-world fc equivalent</em> field can be entered to view
              the frequency scale factor directly.
            </p>
            <p className="text-slate-700 mt-2">
              <strong>Baseband (Media Mode):</strong> Uploaded audio files (first 30 s) run through
              the full-clip equivalent low-pass complex-envelope chain (AM/DSB-SC/SSB/VSB,
              Channel attenuation/LTI/AWGN, and Envelope/Coherent/Carrier-Recovery demodulation,
              with original/recovered playback and WAV export; justified by F11: Wi-Fi 20 MHz at
              2.412 GHz needs fs &gt; 4.844 GS/s passband vs 20 MS/s complex baseband, ~120x
              saving). Uploaded video files enforce strict &lt;= 30 s validation and preview
              original playback (video frame rasterization and reconstruction are Step 3, S3-06).
            </p>
          </section>

          {/* Sections and Controls */}
          <section>
            <h3 className="text-base font-semibold text-slate-900 mb-3">
              Workspace Sections &amp; Controls (All Frequencies in Hz, Load R = 1 ohm)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">1. Input Section (Source)</h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Default visible controls:</strong> Signal type (Sine, Triangle, Pulse
                    train, Square wave, Two-tone, Audio file, Video file), Frequency f1 (Hz),
                    Amplitude A1 (V), Duty cycle (%) for square/pulse train, DC offset (V), Tone 2
                    f2 (Hz) &amp; A2 (V) for two-tone, and Audio/Video file uploads (original
                    play/pause; strict &lt;= 30 s video check).
                  </li>
                  <li>
                    <strong>Analysis settings (collapsed by default):</strong> Expand to toggle
                    Auto mode (ON by default: sets fs &gt;= 8x highest frequency and &gt;= 10x
                    signal frequency, Hann window, duration &gt;= 10 periods with N a power of 2).
                    Turn Auto OFF to manually set Sample rate fs (Hz), Window type, and Window
                    duration T (ms). For uploaded audio, fs comes from the file and is read-only.
                  </li>
                  <li>
                    <strong>Carrier fc &amp; Real-world fc equivalent:</strong> Shown once
                    modulators are enabled in Chunk 3.
                  </li>
                </ul>
              </div>

              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">2. System Section (Tx / Rx)</h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Modulators (Chunk 3):</strong> Conventional AM (ka [V^-1] / mu, ideal /
                    square-law / switching), DSB-SC, SSB (Hilbert USB/LSB with phase &amp; gain
                    error; ideal filter), VSB (vestige fv [Hz], raised-cosine / linear ramp,
                    optional carrier).
                  </li>
                  <li>
                    <strong>Demodulators (Chunk 4):</strong> Diode + RC envelope detector (RC [us]
                    with 10/fc and diagonal-clipping bounds), Coherent detector (LO phase error
                    [deg], freq offset [Hz]), Squaring loop (2fc, /2, 180 deg ambiguity), Costas
                    loop.
                  </li>
                </ul>
              </div>

              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">3. Channel Section</h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Attenuation (dB):</strong> Path/cable power loss L (dB) applied before
                    additive noise.
                  </li>
                  <li>
                    <strong>Calibrated AWGN:</strong> Target SNR_pre (dB) inside receiver bandwidth
                    B_T, or direct one-sided N0 (dBm/Hz), with optional Rx pre-detection BPF and
                    reproducible noise seed.
                  </li>
                  <li>
                    <strong>Optional LTI filter:</strong> Ideal wire, 1st-order RC low-pass (f_3dB
                    and B_N), Two-path echo (a, T0 [us], ripple &amp; notch spacing), or Channel
                    BPF.
                  </li>
                  <li>
                    <strong>Physical readouts &amp; calculators:</strong> Live thermal noise k*T0*B_T
                    and quarter-wave antenna c / (4 f) in Channel panel, plus full interactive Course
                    Calculators inside the Theory Check tab.
                  </li>
                </ul>
              </div>

              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">
                  4. Displays, Transforms Lab &amp; Theory Check
                </h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Plots &amp; Audio Recovery:</strong> Message m(t), Modulated s(t) with
                    envelope overlay, Spectrum of s(t) / Pre-BPF v2(t) / Channel r(t) / Demod
                    m_hat(t) / m(t), VSB symmetry, Phasor / I-Q, Original vs Demodulated m_hat(t)
                    with Play Original / Play Recovered / Export WAV, and Carrier-Recovery Loop
                    Phase Lock.
                  </li>
                  <li>
                    <strong>Measured vs Theory:</strong> Modulation, Demodulation, and Channel/SNR
                    readouts (P_R, SNR_pre, gamma, SNR_out, Figure of Merit F, AM threshold drop)
                    computed directly from simulated samples alongside theory.
                  </li>
                  <li>
                    <strong>Transforms Lab:</strong> Fourier series &amp; Gibbs, FT pairs &amp;
                    properties, Rayleigh energy, all bandwidth definitions, LTI channel
                    magnitude/phase/group-delay/phase-delay, Hilbert/analytic/complex envelope,
                    Gaussian Q-function histogram, Wiener-Khinchin PSD &amp; B_N.
                  </li>
                  <li>
                    <strong>Theory Check &amp; Course Calculators:</strong> Automated live PASS/FAIL
                    verification of all 41 Step 1 checks (37 course vectors F1-F11, A1-A17 + A10b,
                    N1-N7, N9 plus 4 extra simulation checks X1-X4) alongside interactive calculators
                    for Thermal Noise, FSPL/Link Budget, Friis Cascade, Antenna/Cable/Amp, Coherent
                    LO tolerances, Superhet, and Shannon/Nyquist.
                  </li>
                </ul>
              </div>
            </div>
          </section>

          {/* WARN Notes Table */}
          <section>
            <h3 className="text-base font-semibold text-slate-900 mb-2">
              Course Ambiguities &amp; WARN Notes
            </h3>
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-semibold">Code</th>
                    <th className="py-2 px-3 font-semibold">Topic</th>
                    <th className="py-2 px-3 font-semibold">Handling in Simulator</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {COURSE_WARN_NOTES.map((item) => (
                    <tr key={item.id} className="align-top">
                      <td className="py-2.5 px-3 font-mono font-medium text-amber-800 whitespace-nowrap">
                        {item.id}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                        <div>{item.topic}</div>
                        <div className="text-slate-500 font-normal">{item.chapter}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{item.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span>Use Reset in the top bar at any time to restore all default parameters.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-sm font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
