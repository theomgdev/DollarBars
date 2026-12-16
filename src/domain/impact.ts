import type { DollarBar } from './types';

/**
 * How the market answered a moment: a headline, an event someone noted, a burst of trading.
 * Dollar candles make the answer readable: when money rushes in, candles fill faster.
 */
export interface Impact {
  /** Percent move from the moment to the end of the horizon. */
  move: number;
  /** Largest move up and down within the horizon, in percent. */
  up: number;
  down: number;
  /** Dollars traded after the moment, divided by dollars traded in the same span before it. */
  flow: number;
  traded: number;
  /** How the move compares with this market's usual move over the same span (1 = ordinary). */
  size: number;
  verdict: 'moved' | 'stirred' | 'quiet' | 'pending';
}

function priceAt(bars: readonly DollarBar[], time: number): number | undefined {
  let found: DollarBar | undefined;
  for (const bar of bars) {
    if (bar.startTime > time) break;
    found = bar;
  }
  if (!found) return undefined;
  // Inside a candle, the close is the price at its end; open is the best guess at its start.
  return time >= found.startTime + found.durationMs ? found.close : found.open + (found.close - found.open) * Math.min(1, (time - found.startTime) / Math.max(1, found.durationMs));
}

export function tradedBetween(bars: readonly DollarBar[], from: number, to: number): number {
  let traded = 0;
  for (const bar of bars) {
    const end = bar.startTime + bar.durationMs;
    if (end <= from) continue;
    if (bar.startTime >= to) break;
    const overlap = Math.min(end, to) - Math.max(bar.startTime, from);
    traded += bar.durationMs > 0 ? bar.quoteVolume * Math.max(0, Math.min(1, overlap / bar.durationMs)) : bar.quoteVolume;
  }
  return traded;
}

/** The typical absolute percent move over `span`, from consecutive windows across the candles. */
export function usualMove(bars: readonly DollarBar[], span: number): number {
  if (bars.length < 3) return 0;
  const first = bars[0].startTime;
  const last = bars[bars.length - 1].startTime + bars[bars.length - 1].durationMs;
  const moves: number[] = [];
  for (let start = first; start + span <= last; start += span) {
    const a = priceAt(bars, start);
    const b = priceAt(bars, start + span);
    if (a && b) moves.push(Math.abs((b / a - 1) * 100));
  }
  if (!moves.length) return 0;
  moves.sort((x, y) => x - y);
  return moves[Math.floor(moves.length / 2)];
}

export function impactAt(bars: readonly DollarBar[], time: number, span = 60 * 60_000, usual?: number, now = Date.now()): Impact | undefined {
  if (!bars.length) return undefined;
  const first = bars[0].startTime;
  const end = bars[bars.length - 1].startTime + bars[bars.length - 1].durationMs;
  if (time < first || time > end + 60_000) return undefined;
  const start = priceAt(bars, time);
  if (!start) return undefined;
  const until = Math.min(time + span, end);
  let high = start;
  let low = start;
  for (const bar of bars) {
    if (bar.startTime + bar.durationMs < time) continue;
    if (bar.startTime > until) break;
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
  }
  const finish = priceAt(bars, until) ?? start;
  const after = tradedBetween(bars, time, until);
  const before = tradedBetween(bars, time - (until - time), time);
  const move = (finish / start - 1) * 100;
  const typical = usual ?? usualMove(bars, span);
  const size = typical > 0 ? Math.abs(move) / typical : 0;
  const flow = before > 0 ? after / before : after > 0 ? Infinity : 1;
  const complete = until - time >= span * 0.95 || now - time >= span;
  let verdict: Impact['verdict'];
  if (!complete) verdict = 'pending';
  else if (size >= 2.5 || (size >= 1.5 && flow >= 2)) verdict = 'moved';
  else if (size >= 1.5 || flow >= 1.8) verdict = 'stirred';
  else verdict = 'quiet';
  return { move, up: (high / start - 1) * 100, down: (low / start - 1) * 100, flow, traded: after, size, verdict };
}

export interface Burst {
  startTime: number;
  endTime: number;
  candles: number;
  /** Usual minutes per candle divided by the burst's minutes per candle. */
  speed: number;
  move: number;
  traded: number;
  minutes: number;
}

/**
 * Stretches where candles filled several times faster than usual: money rushing in.
 * Neighbouring fast candles join into one burst.
 */
export function flowBursts(bars: readonly DollarBar[], factor = 3, limit = 12): Burst[] {
  const closed = bars.filter((bar) => bar.isComplete);
  if (closed.length < 10) return [];
  const minutes = closed.map((bar) => Math.max(1, bar.minuteCount)).sort((a, b) => a - b);
  const usual = minutes[Math.floor(minutes.length / 2)];
  const fast = (bar: DollarBar) => Math.max(1, bar.minuteCount) * factor <= usual;
  const bursts: Burst[] = [];
  let index = 0;
  while (index < closed.length) {
    if (!fast(closed[index])) {
      index += 1;
      continue;
    }
    let end = index;
    while (end + 1 < closed.length && fast(closed[end + 1])) end += 1;
    const group = closed.slice(index, end + 1);
    const spent = group.reduce((sum, bar) => sum + Math.max(1, bar.minuteCount), 0);
    const first = group[0];
    const last = group[group.length - 1];
    bursts.push({
      startTime: first.startTime,
      endTime: last.startTime + last.durationMs,
      candles: group.length,
      speed: usual / (spent / group.length),
      move: (last.close / first.open - 1) * 100,
      traded: group.reduce((sum, bar) => sum + bar.quoteVolume, 0),
      minutes: spent,
    });
    index = end + 1;
  }
  // The strongest bursts: most money in the least time.
  return bursts.sort((a, b) => b.speed * b.candles - a.speed * a.candles).slice(0, limit).sort((a, b) => b.startTime - a.startTime);
}

/** Words that tie a headline to a market: its symbol and its name. */
export function marketWords(base: string, name: string): string[] {
  const words = new Set<string>();
  const clean = base.replace(/^(1000|10000|1M)/, '').toUpperCase();
  if (clean.length >= 2) words.add(clean);
  for (const part of name.split(/[\s/,.-]+/)) if (part.length >= 4 && !/^(inc|corp|token|coin|class|group|holdings|the)$/i.test(part)) words.add(part.toLowerCase());
  const aliases: Record<string, string[]> = { BTC: ['bitcoin'], ETH: ['ethereum', 'ether'], SOL: ['solana'], XRP: ['ripple'], DOGE: ['dogecoin'], BNB: ['binance'], ADA: ['cardano'] };
  for (const alias of aliases[clean] ?? []) words.add(alias);
  return [...words];
}

export function mentions(text: string, words: readonly string[]): boolean {
  for (const word of words) {
    if (word === word.toUpperCase()) {
      // Tickers match as whole words in capitals: "ETH" but not "method".
      if (new RegExp(`(^|[^A-Za-z0-9$])\\$?${word}([^A-Za-z0-9]|$)`).test(text)) return true;
    } else if (text.toLowerCase().includes(word)) return true;
  }
  return false;
}
