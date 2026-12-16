import type { ISeriesPrimitive, Time } from 'lightweight-charts';
import type { DollarBar } from '../domain/types';

/** A marker pinned to the dollar candle that was trading at `time`. */
export interface ChartMarker {
  id: string;
  /** Milliseconds; mapped to the candle whose minutes include it. */
  time: number;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  color: string;
  text?: string;
  size?: number;
}

export interface ChartPriceLine {
  id: string;
  price: number;
  color: string;
  title: string;
  style?: 'solid' | 'dashed' | 'dotted';
  width?: 1 | 2;
  /** Can be dragged up and down; the new price goes to onPriceLineDrag. */
  draggable?: boolean;
  axisLabel?: boolean;
}

export type ChartPrimitive = ISeriesPrimitive<Time>;

/** Index of the candle that holds `time`, or -1 when it is outside the loaded candles. */
export function barIndexAt(bars: readonly DollarBar[], time: number): number {
  if (!bars.length || time < bars[0].startTime) return -1;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid].startTime <= time) lo = mid; else hi = mid - 1;
  }
  const bar = bars[lo];
  // The last candle also owns the minute that is trading now.
  if (lo === bars.length - 1 || time < bar.endTime + 60_000) return lo;
  return lo;
}

/**
 * A fractional position on the candle axis for `time`: 3.5 is halfway through candle 3's minutes.
 * Drawings are stored as times, so they stay on the same moment when the candle size changes.
 */
export function logicalAt(bars: readonly DollarBar[], time: number): number {
  if (!bars.length) return 0;
  const first = bars[0];
  const last = bars[bars.length - 1];
  if (time <= first.startTime) {
    const span = Math.max(60_000, first.durationMs);
    return (time - first.startTime) / span;
  }
  if (time >= last.startTime + last.durationMs) {
    const span = Math.max(60_000, last.durationMs);
    return bars.length - 1 + 1 + ((time - (last.startTime + last.durationMs)) / span);
  }
  const index = barIndexAt(bars, time);
  const bar = bars[index];
  const fraction = Math.min(1, Math.max(0, (time - bar.startTime) / Math.max(60_000, bar.durationMs)));
  return index + fraction - 0.5;
}

/** The inverse of logicalAt. */
export function timeAtLogical(bars: readonly DollarBar[], logical: number): number {
  if (!bars.length) return Date.now();
  const shifted = logical + 0.5;
  const index = Math.floor(shifted);
  if (index < 0) {
    const first = bars[0];
    return first.startTime + (shifted * Math.max(60_000, first.durationMs));
  }
  if (index >= bars.length) {
    const last = bars[bars.length - 1];
    return last.startTime + last.durationMs + ((shifted - bars.length) * Math.max(60_000, last.durationMs));
  }
  const bar = bars[index];
  return bar.startTime + ((shifted - index) * Math.max(60_000, bar.durationMs));
}
