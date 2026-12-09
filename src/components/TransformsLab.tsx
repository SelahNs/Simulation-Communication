/**
 * Signals & Transforms Lab (Chapter 1 — Feature S1-04):
 * Interactive container switching across all five Chapter 1 sub-labs:
 * 1. Fourier Series & Gibbs (F1)
 * 2. Fourier Transform Pairs, Properties, Rayleigh Energy & Bandwidths (F2, F3)
 * 3. LTI Channels (RC LPF, Echo, Ideal Distortionless) with Mag/Phase/Group & Phase Delay (F4, F7)
 * 4. Hilbert Transform, Analytic Signal & Complex Envelope (F5)
 * 5. Random Processes, Gaussian Q-Function, Wiener-Khinchin PSD & B_N (F6, F7, F8)
 */

import { useState } from 'react';
import { FourierSeriesPanel } from './transforms/FourierSeriesPanel';
import { FourierTransformPanel } from './transforms/FourierTransformPanel';
import { HilbertEnvelopePanel } from './transforms/HilbertEnvelopePanel';
import { LtiChannelPanel } from './transforms/LtiChannelPanel';
import { RandomNoisePanel } from './transforms/RandomNoisePanel';

export type TransformsSubLab = 'fourier' | 'ft' | 'lti' | 'hilbert' | 'noise';

const SUB_LABS: Array<{ id: TransformsSubLab; label: string; tag: string }> = [
  { id: 'fourier', label: 'Fourier Series & Gibbs', tag: 'F1' },
  { id: 'ft', label: 'FT Pairs, Properties & Bandwidth', tag: 'F2 · F3' },
  { id: 'lti', label: 'LTI Channels & Delays', tag: 'F4 · F7' },
  { id: 'hilbert', label: 'Hilbert & Complex Envelope', tag: 'F5' },
  { id: 'noise', label: 'Gaussian, PSD & B_N', tag: 'F6 · F7 · F8' },
];

export function TransformsLab() {
  const [subLab, setSubLab] = useState<TransformsSubLab>('fourier');

  return (
    <div className="space-y-4">
      {/* Header + Sub-lab switcher */}
      <section className="bg-white border border-slate-200 rounded-lg px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              Signals &amp; Transforms Lab (Chapter 1 Foundations)
            </h1>
            <p className="text-xs text-slate-600">
              Verify Fourier series, Fourier transform pairs &amp; properties, LTI channel delays,
              Hilbert/analytic envelopes, and random-process PSDs against course theory (f in Hz,
              R = 1 ohm).
            </p>
          </div>
        </div>

        <nav
          aria-label="Chapter 1 sub-labs"
          className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5"
        >
          {SUB_LABS.map((item) => {
            const active = subLab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubLab(item.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  active
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`ml-1.5 font-mono text-[10px] ${
                    active ? 'text-blue-100' : 'text-slate-500'
                  }`}
                >
                  {item.tag}
                </span>
              </button>
            );
          })}
        </nav>
      </section>

      {subLab === 'fourier' && <FourierSeriesPanel />}
      {subLab === 'ft' && <FourierTransformPanel />}
      {subLab === 'lti' && <LtiChannelPanel />}
      {subLab === 'hilbert' && <HilbertEnvelopePanel />}
      {subLab === 'noise' && <RandomNoisePanel />}
    </div>
  );
}
