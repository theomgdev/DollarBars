import type { DollarBar, MinuteCandle } from './types';
import { GrowthEngine, basketCompass, type BasketPoint, type GrowthPoint } from './allocation';
import { peakMinuteNotional, volumeBars } from './volumeBars';
import { closeAt } from './compare';

export interface BasketMarket {
  key: string;
  /** Minute candles of the market over the chart's window. */
  candles: MinuteCandle[];
}

export interface MarketReading {
  key: string;
  /** The market's own Growth Compass on its own dollar candles (latest). */
  alone?: GrowthPoint;
  /** Change over the window, %. */
  move: number;
  bars: number;
}

export interface BasketReading {
  /** Shared clock: the chart market's dollar candle close times. */
  times: number[];
  /** Weight history per market, aligned with times (NaN during warm-up). */
  history: number[][];
  latest?: BasketPoint;
  markets: MarketReading[];
  barsPerDay: number;
}

export interface BasketSettings {
  /** The chart's candle size relative to each market's busiest minute. */
  multiplier: number;
  cost?: number;
  memoryDays?: number;
}

function perDay(bars: readonly DollarBar[]): number {
  if (bars.length < 2) return 24;
  const span = bars[bars.length - 1].endTime - bars[0].startTime;
  return span > 0 ? (bars.length * 86_400_000) / span : 24;
}

/**
 * Reads a basket on the chart market's dollar clock. Each market first gets its own Growth
 * Compass on its own dollar candles (same candle size rule as the chart: its busiest minute times
 * the chart's multiplier), then the basket engine mixes recipes on the shared clock.
 */
export function readBasket(clock: readonly DollarBar[], markets: BasketMarket[], settings: BasketSettings): BasketReading {
  const done = clock.filter((bar) => bar.isComplete);
  const times = done.map((bar) => bar.endTime);
  const bpd = perDay(done);
  const cost = settings.cost ?? 0.001;
  const memoryDays = settings.memoryDays ?? 90;
  const readings: MarketReading[] = [];
  const prices: number[][] = [];
  const own: number[][] = [];
  for (const market of markets) {
    const candles = market.candles;
    if (!candles.length) {
      readings.push({ key: market.key, move: NaN, bars: 0 });
      prices.push(times.map(() => NaN));
      own.push(times.map(() => NaN));
      continue;
    }
    const unit = peakMinuteNotional(candles);
    const bars = unit > 0 ? volumeBars(candles, { threshold: unit * Math.max(1, settings.multiplier), includeIncomplete: false }) : [];
    const engine = new GrowthEngine({ barsPerDay: perDay(bars), cost, memoryDays, families: ['fixed'] });
    const ownTimes: number[] = [];
    const ownValues: number[] = [];
    let alone: GrowthPoint | undefined;
    for (const bar of bars) {
      const point = engine.push({ time: bar.endTime, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
      ownTimes.push(bar.endTime);
      ownValues.push(point ? point.held : NaN);
      if (point) alone = point;
    }
    // Own reading at each clock tick: the last one that had closed by then.
    const series: number[] = [];
    let k = -1;
    for (const time of times) {
      while (k + 1 < ownTimes.length && ownTimes[k + 1] <= time) k += 1;
      series.push(k >= 0 ? ownValues[k] : NaN);
    }
    own.push(series);
    prices.push(times.map((time) => closeAt(candles, time)));
    const first = candles[0].open;
    readings.push({ key: market.key, alone, move: first > 0 ? (candles[candles.length - 1].close / first - 1) * 100 : NaN, bars: bars.length });
  }
  const points = basketCompass({ prices, own, barsPerDay: bpd, cost, memoryDays });
  const history = markets.map((_, i) => points.map((point) => (point ? point.weights[i] : NaN)));
  return { times, history, latest: points.at(-1), markets: readings, barsPerDay: bpd };
}
