/**
 * Window functions and coherent/noise gain factors for spectral analysis.
 */

import type { WindowMetrics, WindowType } from './types';

export function createWindow(type: WindowType, length: number): Float64Array {
  const w = new Float64Array(length);
  if (length <= 0) return w;
  if (length === 1) {
    w[0] = 1;
    return w;
  }

  const denom = length - 1;
  switch (type) {
    case 'rect':
      w.fill(1);
      break;
    case 'hann':
      for (let n = 0; n < length; n++) {
        w[n] = 0.5 * (1 - Math.cos((2 * Math.PI * n) / denom));
      }
      break;
    case 'hamming':
      for (let n = 0; n < length; n++) {
        w[n] = 0.54 - 0.46 * Math.cos((2 * Math.PI * n) / denom);
      }
      break;
    case 'blackman':
      for (let n = 0; n < length; n++) {
        const a = (2 * Math.PI * n) / denom;
        w[n] = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a);
      }
      break;
  }
  return w;
}

export function computeWindowMetrics(w: Float64Array): WindowMetrics {
  const n = w.length;
  if (n === 0) {
    return { coherentGain: 1, noisePowerGain: 1, enbwBins: 1 };
  }
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    sum += w[i];
    sumSq += w[i] * w[i];
  }
  const coherentGain = sum / n;
  const noisePowerGain = sumSq / n;
  const enbwBins = sum === 0 ? 1 : (n * sumSq) / (sum * sum);
  return { coherentGain, noisePowerGain, enbwBins };
}

export function applyWindow(samples: Float64Array, w: Float64Array): Float64Array {
  const n = Math.min(samples.length, w.length);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = samples[i] * w[i];
  }
  return out;
}
