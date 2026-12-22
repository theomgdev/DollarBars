import type { MinuteCandle } from './types';

const MIN = 60_000;
const HOUR = 60 * MIN;

export type FlowSignal = 'running' | 'selling' | 'absorbing' | 'heating' | 'asleep' | 'closed' | 'normal';

/**
 * Where money is moving right now, read from closed 1-minute turnover. The same idea as a dollar
 * candle filling faster than usual, but comparable across markets of any size.
 */
export interface FlowRead {
  /** Dollars traded per hour, oldest first, ending with the most recent hour. */
  hourly: number[];
  /** Median dollars in an hour with trading (the market's normal hour). */
  usualHour: number;
  /** Last hour's dollars against a normal hour. */
  pace: number;
  /** Last 15 minutes, scaled to an hour, against a normal hour: is it speeding up? */
  pace15: number;
  move1h: number;
  move24h: number;
  /** Median absolute move over an hour, in percent. */
  usualMove: number;
  traded24h: number;
  last: number;
  lastTime: number;
  signal: FlowSignal;
  /** Share of the last hour's / day's money bought by takers, 0–1, when the venue reports it. */
  bought1h?: number;
  bought24h?: number;
  /** For 'absorbing': which side kept pushing while price stood still (the other side soaked it up). */
  pushing?: 'buyers' | 'sellers';
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function closeAt(candles: readonly MinuteCandle[], time: number): number | undefined {
  // Last close at or before `time` (candles are sorted by time).
  let lo = 0;
  let hi = candles.length - 1;
  let found: MinuteCandle | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= time) {
      found = candles[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found?.close;
}

export const SIGNAL_TEXT: Record<FlowSignal, { label: string; hint: string }> = {
  running: { label: 'Running up', hint: 'Heavy buying flow and a move well beyond the usual hour.' },
  selling: { label: 'Selling off', hint: 'Heavy flow and a drop well beyond the usual hour.' },
  absorbing: { label: 'Absorbing', hint: 'Lots of money changing hands while the price barely moves: someone is soaking up the other side.' },
  heating: { label: 'Heating up', hint: 'The last 15 minutes run far faster than a normal hour.' },
  asleep: { label: 'Asleep', hint: 'Far less money than a normal hour.' },
  closed: { label: 'Closed', hint: 'No trades in the last 20 minutes.' },
  normal: { label: 'Normal', hint: 'Flow and move within the usual range.' },
};

/** The screener's label, naming the side being absorbed when the venue reports buyers and sellers apart. */
export function signalText(read: Pick<FlowRead, 'signal' | 'pushing'>): { label: string; hint: string } {
  if (read.signal === 'absorbing' && read.pushing === 'buyers') {
    return { label: 'Buyers absorbed', hint: 'Takers bought clearly more than they sold in the last hour, heavy trading, yet the price barely moved: resting sell orders are soaking up the buying.' };
  }
  if (read.signal === 'absorbing' && read.pushing === 'sellers') {
    return { label: 'Sellers absorbed', hint: 'Takers sold clearly more than they bought in the last hour, heavy trading, yet the price barely moved: resting buy orders are soaking up the selling.' };
  }
  return SIGNAL_TEXT[read.signal];
}

export function readFlow(candles: readonly MinuteCandle[], now = Date.now(), hours = 48): FlowRead | undefined {
  if (candles.length < 30) return undefined;
  const lastCandle = candles[candles.length - 1];
  const end = Math.floor(Math.min(now, lastCandle.time + MIN) / MIN) * MIN;
  const start = end - hours * HOUR;
  const hourly = new Array<number>(hours).fill(0);
  let last15 = 0;
  let traded24h = 0;
  let buy1h = 0;
  let known1h = 0;
  let buy24h = 0;
  let known24h = 0;
  for (const candle of candles) {
    if (candle.time < start || candle.time >= end) continue;
    const slot = Math.floor((candle.time - start) / HOUR);
    hourly[slot] += candle.quoteVolume;
    if (candle.time >= end - 15 * MIN) last15 += candle.quoteVolume;
    if (candle.time >= end - 24 * HOUR) traded24h += candle.quoteVolume;
    if (candle.buyQuoteVolume !== undefined) {
      if (candle.time >= end - HOUR) { buy1h += candle.buyQuoteVolume; known1h += candle.quoteVolume; }
      if (candle.time >= end - 24 * HOUR) { buy24h += candle.buyQuoteVolume; known24h += candle.quoteVolume; }
    }
  }
  const bought1h = known1h > 0 && known1h >= 0.9 * hourly[hourly.length - 1] ? buy1h / known1h : undefined;
  const bought24h = known24h > 0 && known24h >= 0.9 * traded24h ? buy24h / known24h : undefined;
  const before = hourly.slice(0, -1).filter((value) => value > 0);
  const usualHour = median(before);
  const lastHour = hourly[hourly.length - 1];
  const pace = usualHour > 0 ? lastHour / usualHour : 0;
  const pace15 = usualHour > 0 ? (last15 * 4) / usualHour : 0;

  const moves: number[] = [];
  for (let t = start + HOUR; t <= end; t += HOUR) {
    const a = closeAt(candles, t - HOUR - MIN);
    const b = closeAt(candles, t - MIN);
    if (a && b && a !== b) moves.push(Math.abs((b / a - 1) * 100));
  }
  const usualMove = median(moves);
  const last = lastCandle.close;
  const hourAgo = closeAt(candles, end - HOUR - MIN) ?? candles[0].open;
  const dayAgo = closeAt(candles, end - 24 * HOUR - MIN) ?? candles[0].open;
  const move1h = (last / hourAgo - 1) * 100;
  const move24h = (last / dayAgo - 1) * 100;

  let signal: FlowSignal = 'normal';
  if (now - lastCandle.time > 20 * MIN) signal = 'closed';
  else if (pace >= 2 && usualMove > 0 && Math.abs(move1h) >= 1.5 * usualMove) signal = move1h > 0 ? 'running' : 'selling';
  else if (pace >= 2 && Math.abs(move1h) < 0.6 * usualMove) signal = 'absorbing';
  else if (pace15 >= 2.5) signal = 'heating';
  else if (pace <= 0.4) signal = 'asleep';

  // Who was being absorbed: the side that bought or sold clearly more while price stood still.
  const pushing = signal === 'absorbing' && bought1h !== undefined && Math.abs(bought1h - 0.5) >= 0.04
    ? (bought1h > 0.5 ? 'buyers' : 'sellers') : undefined;
  return { hourly, usualHour, pace, pace15, move1h, move24h, usualMove, traded24h, last, lastTime: lastCandle.time, signal, bought1h, bought24h, pushing };
}
