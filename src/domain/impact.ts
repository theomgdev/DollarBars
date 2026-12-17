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
  /** Share of this market's ordinary windows of the same length that moved less, 0 to 1. */
  rank?: number;
  verdict: 'moved' | 'stirred' | 'quiet' | 'pending';
}

/** Index of the last candle that started at or before `time`, or -1. */
function lastStartedBy(bars: readonly DollarBar[], time: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].startTime <= time) lo = mid + 1; else hi = mid;
  }
  return lo - 1;
}

function priceAt(bars: readonly DollarBar[], time: number): number | undefined {
  const at = lastStartedBy(bars, time);
  if (at < 0) return undefined;
  const found = bars[at];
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

/** Every absolute percent move over `span` in consecutive windows across the candles, smallest first. */
export function spanMoves(bars: readonly DollarBar[], span: number): number[] {
  if (bars.length < 3) return [];
  const first = bars[0].startTime;
  const last = bars[bars.length - 1].startTime + bars[bars.length - 1].durationMs;
  const moves: number[] = [];
  for (let start = first; start + span <= last; start += span) {
    const a = priceAt(bars, start);
    const b = priceAt(bars, start + span);
    if (a && b) moves.push(Math.abs((b / a - 1) * 100));
  }
  return moves.sort((x, y) => x - y);
}

/** How big moves over one span usually are for this market: the median, and the whole spread when there is enough of it. */
export interface MoveScale {
  usual: number;
  sorted: number[];
}

export function moveScale(bars: readonly DollarBar[], span: number): MoveScale {
  const sorted = spanMoves(bars, span);
  return { usual: sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0, sorted };
}

/** The typical absolute percent move over `span`, from consecutive windows across the candles. */
export function usualMove(bars: readonly DollarBar[], span: number): number {
  return moveScale(bars, span).usual;
}

/** Share of ordinary windows whose move was smaller than `move`, 0 to 1. */
function rankOf(sorted: number[], move: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < move) lo = mid + 1; else hi = mid;
  }
  return lo / sorted.length;
}

/** Fewer ordinary windows than this, and the verdict falls back to multiples of the usual move. */
const MIN_WINDOWS = 20;

export function impactAt(bars: readonly DollarBar[], time: number, span = 60 * 60_000, scale?: MoveScale | number, now = Date.now()): Impact | undefined {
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
  // Compare like with like: near the start of the loaded candles there is less "before" to measure,
  // so it is scaled up to the same length instead of making the flow look bigger than it was.
  const length = until - time;
  const from = Math.max(first, time - length);
  const covered = time - from;
  const before = covered > 0 && length > 0 ? tradedBetween(bars, from, time) * (length / covered) : 0;
  const move = (finish / start - 1) * 100;
  const measured = typeof scale === 'number' ? { usual: scale, sorted: [] } : scale ?? moveScale(bars, span);
  const size = measured.usual > 0 ? Math.abs(move) / measured.usual : 0;
  const rank = measured.sorted.length >= MIN_WINDOWS ? rankOf(measured.sorted, Math.abs(move)) : undefined;
  const flow = covered < length * 0.25 ? 1 : before > 0 ? after / before : after > 0 ? Infinity : 1;
  const complete = until - time >= span * 0.95 || now - time >= span;
  // Tuned on simulated fat-tailed markets so that a random moment reads "moved" about one time
  // in twenty and "stirred" about one in six: a verdict should mean the news stood out.
  let verdict: Impact['verdict'];
  const big = rank !== undefined ? rank >= 0.95 : size >= 3.5;
  const fair = rank !== undefined ? rank >= 0.85 : size >= 2.5;
  const some = rank !== undefined ? rank >= 0.8 : size >= 2.2;
  if (!complete) verdict = 'pending';
  else if (big || (fair && flow >= 2.5)) verdict = 'moved';
  else if (some || flow >= 2.2) verdict = 'stirred';
  else verdict = 'quiet';
  return { move, up: (high / start - 1) * 100, down: (low / start - 1) * 100, flow, traded: after, size, rank, verdict };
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
  for (const part of name.split(/[\s/,.-]+/)) if (part.length >= 4 && !GENERIC.test(part)) words.add(part.toLowerCase());
  const aliases: Record<string, string[]> = { BTC: ['bitcoin'], ETH: ['ethereum', 'ether'], SOL: ['solana'], XRP: ['ripple'], DOGE: ['dogecoin'], ADA: ['cardano'] };
  for (const alias of aliases[clean] ?? []) words.add(alias);
  return [...words];
}

/** Name parts too common to tie a headline to one market. */
const GENERIC = /^(inc|corp|corporation|company|token|coin|class|group|holdings|the|network|protocol|finance|financial|dollar|united|global|digital|trust|fund|world|bank|america|american|energy|international|technologies|technology|systems|limited|labs|chain|capital|ventures|first|national|general)$/i;

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function mentions(text: string, words: readonly string[]): boolean {
  for (const word of words) {
    if (!word) continue;
    if (word === word.toUpperCase()) {
      // Tickers match as whole words in capitals: "ETH" but not "method".
      if (new RegExp(`(^|[^A-Za-z0-9$])\\$?${escape(word)}([^A-Za-z0-9]|$)`).test(text)) return true;
    } else if (new RegExp(`(^|[^\\p{L}\\p{N}])${escape(word)}([^\\p{L}\\p{N}]|$)`, 'iu').test(text)) {
      // Names match as whole words too: "ether" but not "together".
      return true;
    }
  }
  return false;
}
