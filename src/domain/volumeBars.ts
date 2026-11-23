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

  const emit = (isComplete: boolean) => {
    if (!active) return;
    bars.push({
      ...active,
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
        minuteCount: 1,
      };
    } else {
      active.endTime = candle.time;
      active.high = Math.max(active.high, candle.high);
      active.low = Math.min(active.low, candle.low);
      active.close = candle.close;
      active.baseVolume += candle.baseVolume;
      active.quoteVolume += candle.quoteVolume;
      active.minuteCount += 1;
    }

    // A source minute is atomic. We never invent intraminute OHLC trajectories.
    if (active.quoteVolume + tolerance >= threshold) emit(true);
  }

  if (active && includeIncomplete) emit(false);
  return bars;
}

export function formatNotional(value: number, currency = 'USDT'): string {
  if (!Number.isFinite(value)) return '—';
  const absolute = Math.abs(value);
  const suffix = absolute >= 1_000_000_000 ? 'B' : absolute >= 1_000_000 ? 'M' : absolute >= 1_000 ? 'K' : '';
  const divisor = suffix === 'B' ? 1_000_000_000 : suffix === 'M' ? 1_000_000 : suffix === 'K' ? 1_000 : 1;
  const digits = absolute / divisor >= 100 ? 0 : absolute / divisor >= 10 ? 1 : 2;
  return `${currency === 'USDT' ? '$' : `${currency} `}${(value / divisor).toLocaleString(undefined, { maximumFractionDigits: digits })}${suffix}`;
}

export function formatDuration(durationMs: number): string {
  const totalMinutes = Math.max(0, Math.floor(durationMs / 60_000));
  if (totalMinutes < 60) return `${totalMinutes || 1}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}
