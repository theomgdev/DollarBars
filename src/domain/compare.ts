import type { DollarBar, MinuteCandle } from './types';

type Values = number[];

/** The close of the last minute that opened at or before `time`, or NaN before the first one. */
export function closeAt(candles: readonly MinuteCandle[], time: number): number {
  if (!candles.length || candles[0].time > time) return NaN;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (candles[mid].time <= time) lo = mid; else hi = mid - 1;
  }
  return candles[lo].close;
}

/** The open of the first minute at or after `time`, so both markets start from the same moment. */
function openFrom(candles: readonly MinuteCandle[], time: number): number {
  for (const candle of candles) if (candle.time >= time) return candle.open;
  return NaN;
}

/** This market's change since the chart's first candle, one value per candle. */
export function ownChange(bars: readonly DollarBar[]): Values {
  if (!bars.length) return [];
  const base = bars[0].open;
  return bars.map((bar) => (bar.close / base - 1) * 100);
}

/**
 * Another market's change since the chart's first candle, read at the close of each of this
 * market's dollar candles. Both lines then share one axis: this market's money clock.
 */
export function changeOnClock(bars: readonly DollarBar[], candles: readonly MinuteCandle[]): Values {
  if (!bars.length) return [];
  const base = openFrom(candles, bars[0].startTime);
  return bars.map((bar) => {
    const price = closeAt(candles, bar.endTime);
    return Number.isFinite(base) && Number.isFinite(price) ? (price / base - 1) * 100 : NaN;
  });
}

/**
 * How closely two change lines move together, candle to candle (Pearson correlation of their
 * steps). Undefined with too few shared steps to say.
 */
export function stepCorrelation(a: Values, b: Values, minSteps = 20): number | undefined {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 1; i < Math.min(a.length, b.length); i += 1) {
    const dx = (1 + a[i] / 100) / (1 + a[i - 1] / 100) - 1;
    const dy = (1 + b[i] / 100) / (1 + b[i - 1] / 100) - 1;
    if (Number.isFinite(dx) && Number.isFinite(dy)) {
      xs.push(dx);
      ys.push(dy);
    }
  }
  if (xs.length < minSteps) return undefined;
  const mean = (list: number[]) => list.reduce((sum, v) => sum + v, 0) / list.length;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return undefined;
  return sxy / Math.sqrt(sxx * syy);
}
