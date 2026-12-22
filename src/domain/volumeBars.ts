import type { DollarBar, MinuteCandle, VolumeBarOptions } from './types';

const EPSILON = 1e-7;

/**
 * Relative tolerance: a fixed epsilon is meaningless once notionals reach 1e9,
 * where float64 spacing already exceeds 1e-7. Scaling with the threshold keeps
 * the boundary check correct from cent-sized to billion-dollar units.
 */
function thresholdTolerance(threshold: number): number {
  return Math.max(EPSILON, threshold * 1e-9);
}

function assertChronological(candles: readonly MinuteCandle[]): void {
  for (let index = 1; index < candles.length; index += 1) {
    if (candles[index].time < candles[index - 1].time) {
      throw new Error('Minute candles must be ordered from oldest to newest.');
    }
  }
}

export function peakMinuteNotional(candles: readonly MinuteCandle[]): number {
  return candles.reduce((peak, candle) => Math.max(peak, candle.quoteVolume), 0);
}

export function volumeBars(
  candles: readonly MinuteCandle[],
  { threshold, includeIncomplete = true }: VolumeBarOptions,
): DollarBar[] {
  if (!Number.isFinite(threshold) || threshold <= 0) {
    throw new Error('Dollar-bar threshold must be a finite positive amount.');
  }
  if (candles.length === 0) return [];

  assertChronological(candles);

  const tolerance = thresholdTolerance(threshold);
  const bars: DollarBar[] = [];
  let active: Omit<DollarBar, 'id' | 'bucket' | 'durationMs' | 'isComplete'> | undefined;
  // Buyers/sellers split is kept only while every minute of the candle reported it.
  let buyKnown = true;

  const emit = (isComplete: boolean) => {
    if (!active) return;
    const { buyQuoteVolume, ...rest } = active;
    bars.push({
      ...rest,
      ...(buyKnown && buyQuoteVolume !== undefined ? { buyQuoteVolume } : {}),
      id: bars.length,
      bucket: bars.length + 1,
      durationMs: Math.max(0, active.endTime - active.startTime + 60_000),
      isComplete,
    });
    active = undefined;
  };

  for (const candle of candles) {
    if (!Number.isFinite(candle.quoteVolume) || candle.quoteVolume < 0) {
      throw new Error(`Invalid quote volume at ${new Date(candle.time).toISOString()}.`);
    }

    if (!active) {
      active = {
        startTime: candle.time,
        endTime: candle.time,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        baseVolume: candle.baseVolume,
        quoteVolume: candle.quoteVolume,
        buyQuoteVolume: candle.buyQuoteVolume ?? 0,
        minuteCount: 1,
      };
      buyKnown = candle.buyQuoteVolume !== undefined;
    } else {
      active.endTime = candle.time;
      active.high = Math.max(active.high, candle.high);
      active.low = Math.min(active.low, candle.low);
      active.close = candle.close;
      active.baseVolume += candle.baseVolume;
      active.quoteVolume += candle.quoteVolume;
      active.buyQuoteVolume = (active.buyQuoteVolume ?? 0) + (candle.buyQuoteVolume ?? 0);
      if (candle.buyQuoteVolume === undefined) buyKnown = false;
      active.minuteCount += 1;
    }

    // A source minute is atomic. We never invent intraminute OHLC trajectories.
    if (active.quoteVolume + tolerance >= threshold) emit(true);
  }

  if (active && includeIncomplete) emit(false);
  return bars;
}

/**
 * Folds the still-trading current minute into the forming bar without closing it.
 * The minute is provisional: it may grow until it closes, so it never decides a
 * bar boundary. If the bar is past its target, it shows as "closes when this
 * minute ends" instead of being split.
 */
export function withLiveMinute(bars: readonly DollarBar[], live: MinuteCandle | undefined): DollarBar[] {
  if (!live) return bars as DollarBar[];
  const last = bars.at(-1);
  if (last && last.endTime >= live.time) return bars as DollarBar[];
  if (last && !last.isComplete) {
    const merged: DollarBar = {
      ...last,
      endTime: live.time,
      high: Math.max(last.high, live.high),
      low: Math.min(last.low, live.low),
      close: live.close,
      baseVolume: last.baseVolume + live.baseVolume,
      quoteVolume: last.quoteVolume + live.quoteVolume,
      ...(last.buyQuoteVolume !== undefined && live.buyQuoteVolume !== undefined ? { buyQuoteVolume: last.buyQuoteVolume + live.buyQuoteVolume } : { buyQuoteVolume: undefined }),
      minuteCount: last.minuteCount + 1,
      durationMs: live.time - last.startTime + 60_000,
      isProvisional: true,
    };
    return [...bars.slice(0, -1), merged];
  }
  const id = bars.length;
  return [...bars, {
    id,
    bucket: id + 1,
    startTime: live.time,
    endTime: live.time,
    open: live.open,
    high: live.high,
    low: live.low,
    close: live.close,
    baseVolume: live.baseVolume,
    quoteVolume: live.quoteVolume,
    ...(live.buyQuoteVolume !== undefined ? { buyQuoteVolume: live.buyQuoteVolume } : {}),
    minuteCount: 1,
    durationMs: 60_000,
    isComplete: false,
    isProvisional: true,
  }];
}
