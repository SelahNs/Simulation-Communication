/**
 * Assumption-violation and theory WARN banner (text + icon, never hue-only).
 */

import { AlertOctagon, AlertTriangle, Info } from 'lucide-react';
import type { WarningItem } from '../dsp/types';

interface WarnBannerProps {
  warnings: WarningItem[];
}

export function WarnBanner({ warnings }: WarnBannerProps) {
  if (warnings.length === 0) return null;

  return (
    <section
      aria-label="Simulation assumption warnings"
      className="space-y-2"
    >
      {warnings.map((w) => {
        const style =
          w.severity === 'error'
            ? {
                wrap: 'bg-red-50 border-red-300 text-red-950',
                label: 'ERROR',
                labelColor: 'text-red-800',
                Icon: AlertOctagon,
              }
            : w.severity === 'warning'
              ? {
                  wrap: 'bg-amber-50 border-amber-300 text-amber-950',
                  label: 'WARN',
                  labelColor: 'text-amber-800',
                  Icon: AlertTriangle,
                }
              : {
                  wrap: 'bg-slate-100 border-slate-300 text-slate-900',
                  label: 'NOTE',
                  labelColor: 'text-slate-700',
                  Icon: Info,
                };

        const Icon = style.Icon;
        return (
          <div
            key={w.id}
            role={w.severity === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-3 px-4 py-2.5 border rounded-md text-xs ${style.wrap}`}
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${style.labelColor}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className={`font-mono font-semibold ${style.labelColor}`}>
                  [{style.label}: {w.code}]
                </span>
                <span className="font-semibold">{w.title}</span>
              </div>
              <p className="mt-0.5 opacity-90">{w.detail}</p>
            </div>
          </div>
        );
      })}
    </section>
  );
}
