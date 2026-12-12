/**
 * Step 3 Chunk 6 (S3-09): Complete Student Help Modal
 * Lists every workspace tab, every section and control with units (Steps 1-3),
 * frequency-scaling and simulation-mode notes, and all 12 course WARN notes.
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
      data-testid="help-modal-dialog"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[88vh] flex flex-col bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div>
            <h2 id="help-modal-title" className="text-lg font-semibold text-slate-900">
              ECEG-3174 Simulator Guide &amp; Course WARN Reference (Steps 1–3)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Introduction to Communication Systems · Addis Ababa University · Chapters 1–4 Complete
              Interactive Lab &amp; 50-Vector Theory Verification Suite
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
          {/* Scale & Simulation Modes */}
          <section className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Frequency Scaling &amp; Three Simulation Modes
            </h3>
            <p className="text-xs text-slate-700">
              <strong>1. Passband (Scaled Theory Mode):</strong> {SCALE_NOTE_TEXT} Course presets
              (MW AM, VHF Aviation AM, HF SSB, FM Broadcast, Two-Way FM, NTSC VSB) automatically
              display both the real-world RF values and the exact frequency scale factor alongside
              the simulated Hz values.
            </p>
            <p className="text-xs text-slate-700">
              <strong>2. Complex-Baseband Audio Mode (up to 30 s):</strong> Uploaded audio clips
              run through the full-clip equivalent low-pass complex-envelope chain for all 6 schemes
              (AM, DSB-SC, SSB, VSB, FM discriminator/PLL, PM) with Play Original, Play Recovered,
              Stop, Export WAV, waveform overlay, and correlation/SNR readouts (justified by F11:
              Wi-Fi 20 MHz at 2.412 GHz needs &gt; 4.844 GS/s passband vs 20 MS/s complex baseband).
            </p>
            <p className="text-xs text-slate-700">
              <strong>3. Raster-Scan Video Mode (up to 30 s, S3-06):</strong> Each frame is
              downscaled to 96x72 grayscale, raster-scanned to a 1-D baseband signal, sent through
              the active modulation scheme and channel, demodulated, and rebuilt into frames so
              channel noise appears as snow. Runs non-blockingly at &lt;= 10 fps (4, 5, 8, or 10
              fps) with a progress bar, Cancel button, partial-clip notice if capped at 120 frames
              (4 fps covers the full 30 s), side-by-side Original/Recovered playback with separate
              Play/Pause controls, and a parallel audio chain with its own playback and WAV export.
            </p>
          </section>

          {/* All 5 Top-Bar Workspaces */}
          <section>
            <h3 className="text-base font-semibold text-slate-900 mb-3">
              Workspaces &amp; Controls (All Frequencies in Hz, Normalized Load R = 1 ohm)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Tab 1a: Modulation Lab Source & Tx */}
              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">
                  1. Modulation Lab — Source &amp; Transmitter (Tx)
                </h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Input Source:</strong> Sine, Triangle, Pulse train, Square wave,
                    Two-tone (f1, f2 [Hz], A1, A2 [V], duty [%], DC [V]), Audio file (&lt;= 30 s),
                    and Video file (&lt;= 30 s + built-in 3 s synthetic clip). Collapsible Analysis
                    settings toggle Auto mode (f_s &gt;= 8 f_c, Hann window) vs manual f_s, window,
                    and duration T (ms).
                  </li>
                  <li>
                    <strong>Linear Modulators (Ch 2):</strong> Conventional AM (index mu or k_a
                    [V^-1], over-modulation guard), Square-Law AM (+ BPF), Switching AM (+ BPF),
                    DSB-SC (optional carrier leakage dB), SSB-SC (Hilbert USB/LSB with phase/gain
                    error or ideal filter), and VSB (vestige f_v [Hz], raised-cosine/linear ramp,
                    symmetry check, optional carrier).
                  </li>
                  <li>
                    <strong>Angle Modulators (Ch 3):</strong> FM (k_f in Hz/V or rad/s/V via
                    1/(2*pi), constant-power check, zero-crossing density) and PM (k_p [rad/V],
                    FM/PM duality), plus Angle Lab Deck: Bessel J_n(beta) spectra, J_0 carrier-null
                    explorer, Carson vs 98% bandwidth, multitone FM/PM, NBFM/WBFM, and Armstrong
                    indirect FM multiplier/mixer chain.
                  </li>
                </ul>
              </div>

              {/* Tab 1b: Modulation Lab Channel, Rx & Displays */}
              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">
                  2. Modulation Lab — Channel, Receiver (Rx) &amp; Displays
                </h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Channel:</strong> Attenuation L (dB), calibrated AWGN (target SNR_pre
                    [dB] or one-sided N0 [dBm/Hz], optional Rx pre-BPF, reproducible seed), and LTI
                    filters (ideal wire, 1st-order RC LPF, two-path echo, channel BPF). Can be fed
                    directly from the Link Budget tool via <em>Feed SNR to Channel</em>.
                  </li>
                  <li>
                    <strong>Linear Demodulators (Ch 2):</strong> Diode + RC envelope detector (RC
                    [us] with 10/f_c and diagonal-clipping bounds), Coherent detector (LO phase
                    error [deg], frequency offset [Hz]), Squaring loop (2f_c, /2, 180 deg
                    ambiguity), and Costas I-Q loop.
                  </li>
                  <li>
                    <strong>Angle Demodulators (Ch 3):</strong> Hard Limiter + BPF (AM noise
                    stripping, 3f_c/5f_c rejection, input threshold), Slope Detector /
                    Discriminator (2 k_f |m|_max / B_T &lt; 1 check), PM Demodulator chain, and
                    Type-2 PLL FM demodulator (loop bandwidth [Hz], k_v [Hz/V], lock/capture).
                  </li>
                  <li>
                    <strong>Displays:</strong> Time-domain waveforms, single/two-sided spectra,
                    STFT Waterfall spectrogram (Hann window, dB colour bar, usable for every
                    scheme), Phasor / I-Q trajectory, and Measured vs Theory readouts.
                  </li>
                </ul>
              </div>

              {/* Tab 2: Transforms Lab */}
              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">
                  3. Transforms Lab (Chapter 1)
                </h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Fourier Series &amp; Gibbs:</strong> Partial-sum harmonics N, ~9%
                    overshoot verification, Parseval power.
                  </li>
                  <li>
                    <strong>FT Pairs, Properties &amp; Rayleigh:</strong> Scaling, modulation, time
                    shift, energy theorem.
                  </li>
                  <li>
                    <strong>Bandwidths &amp; LTI Channels:</strong> 3 dB, null-to-null, 99% power,
                    noise-equivalent B_N; RC LPF and two-path echo magnitude, phase, group delay,
                    and phase delay.
                  </li>
                  <li>
                    <strong>Hilbert, Gaussian &amp; PSD:</strong> Analytic signal, Bedrosian check,
                    complex envelope, Q-function histogram, and Wiener-Khinchin PSD.
                  </li>
                </ul>
              </div>

              {/* Tab 3: Tuner Lab */}
              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">
                  4. Tuner Lab (Superheterodyne, FDM &amp; Zero-IF SDR)
                </h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Superheterodyne Receiver:</strong> Antenna -&gt; RF preselector -&gt;
                    Mixer (f_LO = f_c + f_IF) -&gt; fixed IF filter (455 kHz AM / 10.7 MHz FM) -&gt;
                    detector. Displays image frequency f_im = f_c + 2 f_IF and proves only the RF
                    preselector can reject the image (reproducing A15).
                  </li>
                  <li>
                    <strong>FDM Band &amp; Zero-IF / SDR:</strong> Tune multiple stations by moving
                    f_LO; compare I/Q zero-IF image cancellation against DC offset, 1/f noise, and
                    I/Q amplitude/phase imbalance.
                  </li>
                </ul>
              </div>

              {/* Tab 4: Noise & Systems */}
              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">
                  5. Noise &amp; Systems Lab (Chapters 3–4, Step 3)
                </h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>SNR Explorer (S3-01):</strong> Measured vs theory SNR_pre, SNR_post,
                    SNR_ref, and Figure of Merit F across AM, DSB-SC, SSB, FM, and PM; SNR_pre
                    sweep curves and SSB +3 dB pre / equal post-detection proof.
                  </li>
                  <li>
                    <strong>FM Noise &amp; Threshold (S3-02):</strong> Zero-crossing jitter at
                    30/20/10/0 dB, measured PM flat vs FM parabolic (f^2) noise PSD (N12), threshold
                    knee near 10 dB across D = 1/2/5, click spikes, limiter-below-threshold warning,
                    and +6 dB per deviation-doubling vs Carson B_T growth.
                  </li>
                  <li>
                    <strong>Pre-/De-Emphasis (S3-03):</strong> 75 us (2.12 kHz) / 50 us (3.18 kHz)
                    presets, custom f_3dB, bypass toggle, before/after noise PSD, SNR improvement,
                    and N10 design calculator.
                  </li>
                  <li>
                    <strong>Link Budget &amp; Friis NF (S3-04):</strong> Editable P_t, G_t, G_r,
                    f, distance, cable/misc loss, FSPL, P_r (dBm/dBW), sensitivity &amp; margin,
                    kTB thermal noise, stage-reorderable Friis cascade (LNA-first vs mixer-first +
                    linear-vs-dB trap), presets (N2, N3, N7, AM Rx with 10 kHz assumed BW), and
                    <em> Feed SNR to Channel</em>.
                  </li>
                  <li>
                    <strong>Complete AM/FM Receiver Chain (S3-05) &amp; Scheme Comparison (S3-07):</strong>{' '}
                    6-stage signal/noise/SNR profile, side-by-side B_T/eta/F/complexity matrix,
                    Choose-a-Scheme helper, Shannon C = B log2(1 + SNR), and 6 loadable course
                    system presets.
                  </li>
                </ul>
              </div>

              {/* Tab 5: Theory Check */}
              <div className="p-4 border border-slate-200 rounded-md">
                <h4 className="font-semibold text-slate-900 mb-1.5">
                  6. Theory Check &amp; Course Calculators (S3-08)
                </h4>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                  <li>
                    <strong>Master Course Table (50 Vectors):</strong> Live browser execution of
                    exact course vectors F1–F11 (11), A1–A17 (17), B1–B10 (10), and N1–N12 (12)
                    showing Expected, Measured / Computed, Difference, Tolerance, and PASS/FAIL.
                  </li>
                  <li>
                    <strong>Extra Checks Section (16 Vectors):</strong> End-to-end simulation &amp;
                    integration checks X1–X5, Y1–Y5, and Z1–Z6 displayed separately.
                  </li>
                  <li>
                    <strong>Export &amp; Calculators:</strong> One-click <em>Export JSON</em> and
                    <em> Export CSV</em> downloads of all 66 results, plus interactive Chapter 1–4
                    Course Calculators.
                  </li>
                </ul>
              </div>
            </div>
          </section>

          {/* Complete WARN Notes Table */}
          <section>
            <h3 className="text-base font-semibold text-slate-900 mb-2">
              Course Ambiguities &amp; WARN Notes (All {COURSE_WARN_NOTES.length} Items, Steps 1–3)
            </h3>
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <table
                data-testid="help-warn-table"
                className="w-full text-left border-collapse text-xs"
              >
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
