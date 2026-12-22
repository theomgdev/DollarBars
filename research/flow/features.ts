import type { FBar } from './common';

/**
 * Causal per-candle flow features. Everything at index i uses candles 0..i only.
 * imb: (buy - sell) / total, from -1 (all sold by takers) to +1 (all bought).
 * z: candle move (log close/open) in units of the usual move.
 * resid: z minus the move the imbalance predicts (a + b·imb fitted on earlier candles): the "absorption" surprise.
 *   resid > 0: price did better than its flow (sellers were absorbed, or buyers got more than they paid for).
 */
export interface Flow { imb: Float64Array; z: Float64Array; resid: Float64Array; beta: Float64Array; scale: Float64Array }

export function flowFeatures(bars: FBar[], span = 2000, scaleSpan = 500): Flow {
  const n = bars.length;
  const imb = new Float64Array(n), z = new Float64Array(n), resid = new Float64Array(n), beta = new Float64Array(n), scale = new Float64Array(n);
  const a = 2 / (span + 1), as = 2 / (scaleSpan + 1);
  let s = Math.abs(Math.log(bars[0].close / bars[0].open)) || 1e-3;
  let mx = 0, my = 0, sxx = 1e-6, sxy = 0, warm = 0;
  for (let i = 0; i < n; i += 1) {
    const b = bars[i];
    const r = Math.log(b.close / b.open);
    const x = 2 * b.buy / b.quote - 1;
    const y = r / s;
    imb[i] = x; z[i] = y; scale[i] = s;
    const slope = sxy / sxx;
    beta[i] = slope;
    resid[i] = warm > 200 ? y - (my + slope * (x - mx)) : 0;
    // update after use
    const dx = x - mx;
    mx += a * dx;
    my += a * (y - my);
    sxx = (1 - a) * (sxx + a * dx * dx);
    sxy = (1 - a) * (sxy + a * dx * (y - my));
    s += as * (Math.abs(r) - s);
    if (s <= 0) s = 1e-6;
    warm += 1;
  }
  return { imb, z, resid, beta, scale };
}

export function rollingSum(xs: Float64Array, k: number): Float64Array {
  const out = new Float64Array(xs.length);
  let acc = 0;
  for (let i = 0; i < xs.length; i += 1) {
    acc += xs[i];
    if (i >= k) acc -= xs[i - k];
    out[i] = acc / Math.sqrt(Math.min(i + 1, k));
  }
  return out;
}
