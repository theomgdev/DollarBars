/**
 * Streaming technical analysis for scripts.
 *
 * Each function is called once per candle with today's value and keeps its own memory, so a
 * script can never read a candle that has not closed yet. Memory is found by call order: the
 * first `ta.ema(...)` in a script always gets the same state, the second the next one, and so on.
 * That is why ta functions belong on every candle, outside `if` blocks (like Pine Script).
 */
import type { ScriptBar } from './types';
import { FlowSplitter } from '../domain/orderFlow';

class Ring {
  private data: number[];
  private head = 0;
  size = 0;
  constructor(readonly capacity: number) {
    this.data = new Array<number>(Math.max(1, capacity)).fill(NaN);
  }
  push(value: number): number | undefined {
    const evicted = this.size === this.capacity ? this.data[this.head] : undefined;
    this.data[this.head] = value;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size += 1;
    return evicted;
  }
  /** 0 = newest. */
  ago(n: number): number {
    if (n < 0 || n >= this.size) return NaN;
    return this.data[(this.head - 1 - n + this.capacity * 2) % this.capacity];
  }
  get full(): boolean {
    return this.size === this.capacity;
  }
  values(): number[] {
    const out: number[] = [];
    for (let n = this.size - 1; n >= 0; n -= 1) out.push(this.ago(n));
    return out;
  }
}

const ok = Number.isFinite;
const len = (value: number, fallback = 14) => Math.max(1, Math.min(5000, Math.round(Number.isFinite(value) ? value : fallback)));

export interface TaHost {
  /** State for the next call site on this candle. */
  slot<T>(tag: string, make: () => T): T;
  bar(): ScriptBar;
  /** Index of the candle being evaluated. */
  index(): number;
}

/** Builds the `ta` object a script sees. */
export function createTa(host: TaHost) {
  const sma = (value: number, length: number): number => {
    const n = len(length);
    const s = host.slot('sma', () => ({ ring: new Ring(n), sum: 0, bad: 0 }));
    const out = s.ring.push(value);
    if (ok(value)) s.sum += value; else s.bad += 1;
    if (out !== undefined) { if (ok(out)) s.sum -= out; else s.bad -= 1; }
    return s.ring.full && s.bad === 0 ? s.sum / n : NaN;
  };

  const smooth = (value: number, length: number, alpha: number): number => {
    const n = len(length);
    const s = host.slot('ema', () => ({ seed: 0, count: 0, prev: NaN }));
    if (!ok(value)) return s.prev;
    if (s.count < n) {
      s.seed += value;
      s.count += 1;
      if (s.count === n) s.prev = s.seed / n;
      return s.prev;
    }
    s.prev += alpha * (value - s.prev);
    return s.prev;
  };
  const ema = (value: number, length: number) => smooth(value, length, 2 / (len(length) + 1));
  const rma = (value: number, length: number) => smooth(value, length, 1 / len(length));

  const wma = (value: number, length: number): number => {
    const n = len(length);
    const s = host.slot('wma', () => new Ring(n));
    s.push(value);
    if (!s.full) return NaN;
    let sum = 0;
    for (let k = 0; k < n; k += 1) sum += s.ago(k) * (n - k);
    return sum / ((n * (n + 1)) / 2);
  };

  const window = (value: number, length: number) => {
    const s = host.slot('window', () => new Ring(len(length)));
    s.push(value);
    return s;
  };

  const stdev = (value: number, length: number): number => {
    const s = window(value, length);
    if (!s.full) return NaN;
    const xs = s.values();
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  };

  const highest = (value: number, length: number): number => {
    const s = window(value, length);
    return s.full ? Math.max(...s.values()) : NaN;
  };
  const lowest = (value: number, length: number): number => {
    const s = window(value, length);
    return s.full ? Math.min(...s.values()) : NaN;
  };

  /** The value `n` candles ago (as seen by this call). */
  const prev = (value: number, n = 1): number => {
    const back = Math.max(0, Math.min(5000, Math.round(Number.isFinite(n) ? n : 1)));
    const s = host.slot('prev', () => new Ring(back + 1));
    s.push(value);
    return s.ago(back);
  };
  const change = (value: number, n = 1) => value - prev(value, n);
  const roc = (value: number, n = 1) => {
    const before = prev(value, n);
    return before ? ((value - before) / before) * 100 : NaN;
  };

  const tr = (): number => {
    const bar = host.bar();
    const before = prev(bar.close, 1);
    return ok(before) ? Math.max(bar.high - bar.low, Math.abs(bar.high - before), Math.abs(bar.low - before)) : bar.high - bar.low;
  };
  const atr = (length = 14) => rma(tr(), length);

  const rsi = (value: number, length = 14): number => {
    const d = change(value, 1);
    const up = rma(ok(d) ? Math.max(d, 0) : NaN, length);
    const down = rma(ok(d) ? Math.max(-d, 0) : NaN, length);
    if (!ok(up) || !ok(down)) return NaN;
    return down === 0 ? 100 : 100 - 100 / (1 + up / down);
  };

  const macd = (value: number, fast = 12, slow = 26, signal = 9) => {
    const line = ema(value, fast) - ema(value, slow);
    const sig = ema(line, signal);
    return { macd: line, signal: sig, hist: line - sig };
  };

  const bb = (value: number, length = 20, mult = 2) => {
    const basis = sma(value, length);
    const dev = stdev(value, length);
    return { upper: basis + mult * dev, basis, lower: basis - mult * dev };
  };

  const stoch = (length = 14, smoothK = 3, smoothD = 3) => {
    const bar = host.bar();
    const hi = highest(bar.high, length);
    const lo = lowest(bar.low, length);
    const raw = hi > lo ? ((bar.close - lo) / (hi - lo)) * 100 : NaN;
    const k = sma(raw, smoothK);
    return { k, d: sma(k, smoothD) };
  };

  const crossover = (a: number, b: number) => {
    const pa = prev(a, 1);
    const pb = prev(b, 1);
    return pa <= pb && a > b;
  };
  const crossunder = (a: number, b: number) => {
    const pa = prev(a, 1);
    const pb = prev(b, 1);
    return pa >= pb && a < b;
  };
  const cross = (a: number, b: number) => {
    const over = crossover(a, b);
    const under = crossunder(a, b);
    return over || under;
  };

  const rising = (value: number, n = 1) => {
    const s = window(value, len(n, 1) + 1);
    if (!s.full) return false;
    for (let k = 0; k < s.size - 1; k += 1) if (!(s.ago(k) > s.ago(k + 1))) return false;
    return true;
  };
  const falling = (value: number, n = 1) => {
    const s = window(value, len(n, 1) + 1);
    if (!s.full) return false;
    for (let k = 0; k < s.size - 1; k += 1) if (!(s.ago(k) < s.ago(k + 1))) return false;
    return true;
  };

  const cum = (value: number) => {
    const s = host.slot('cum', () => ({ sum: 0 }));
    if (ok(value)) s.sum += value;
    return s.sum;
  };

  /** Candles since `condition` was last true (NaN before it ever was). */
  const barssince = (condition: boolean) => {
    const s = host.slot('barssince', () => ({ last: -1 }));
    if (condition) s.last = host.index();
    return s.last < 0 ? NaN : host.index() - s.last;
  };

  /** `value` as it was the last time `condition` held. */
  const valuewhen = (condition: boolean, value: number) => {
    const s = host.slot('valuewhen', () => ({ v: NaN }));
    if (condition) s.v = value;
    return s.v;
  };

  const zscore = (value: number, length = 20) => {
    const mean = sma(value, length);
    const dev = stdev(value, length);
    return dev > 0 ? (value - mean) / dev : NaN;
  };

  const percentrank = (value: number, length = 100) => {
    const s = window(value, len(length) + 1);
    if (!s.full) return NaN;
    let below = 0;
    for (let k = 1; k < s.size; k += 1) if (s.ago(k) <= value) below += 1;
    return (below / (s.size - 1)) * 100;
  };

  const correlation = (a: number, b: number, length = 20) => {
    const n = len(length);
    const s = host.slot('correlation', () => ({ a: new Ring(n), b: new Ring(n) }));
    s.a.push(a);
    s.b.push(b);
    if (!s.a.full) return NaN;
    const xs = s.a.values();
    const ys = s.b.values();
    const mx = xs.reduce((p, c) => p + c, 0) / n;
    const my = ys.reduce((p, c) => p + c, 0) / n;
    let sxy = 0; let sxx = 0; let syy = 0;
    for (let k = 0; k < n; k += 1) {
      sxy += (xs[k] - mx) * (ys[k] - my);
      sxx += (xs[k] - mx) ** 2;
      syy += (ys[k] - my) ** 2;
    }
    return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
  };

  /** Least-squares line over the last `length` values: its value now and its slope per candle. */
  const linreg = (value: number, length = 20) => {
    const s = window(value, length);
    if (!s.full) return { value: NaN, slope: NaN };
    const ys = s.values();
    const n = ys.length;
    const mx = (n - 1) / 2;
    const my = ys.reduce((p, c) => p + c, 0) / n;
    let sxy = 0; let sxx = 0;
    ys.forEach((y, x) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; });
    const slope = sxx ? sxy / sxx : 0;
    return { value: my + slope * (n - 1 - mx), slope };
  };

  /** Rolling VWAP over the last `length` candles; every candle carries the same turnover. */
  const vwap = (length = 20) => {
    const bar = host.bar();
    const typical = (bar.high + bar.low + bar.close) / 3;
    const num = sma(typical * bar.volume, length);
    const den = sma(bar.volume, length);
    return den ? num / den : NaN;
  };

  /**
   * Tempo: how fast money is arriving. 1 = this candle filled as fast as the recent median,
   * 3 = three times faster. Only dollar candles can show this; time candles hide it in their size.
   */
  const tempo = (length = 50) => {
    const bar = host.bar();
    const s = window(bar.duration, length);
    if (s.size < Math.min(10, len(length))) return NaN;
    const sorted = s.values().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return bar.duration > 0 ? median / bar.duration : NaN;
  };

  /** Buyers minus sellers as a share of this candle: −1 all sold by takers … +1 all bought. NaN off Binance. */
  const delta = () => {
    const bar = host.bar();
    return Number.isFinite(bar.buy) && bar.volume > 0 ? (2 * bar.buy) / bar.volume - 1 : NaN;
  };

  /** Running total of money bought minus money sold by takers since the first candle (CVD). */
  const cvd = () => {
    const bar = host.bar();
    const s = host.slot('cvd', () => ({ total: NaN }));
    if (Number.isFinite(bar.buy)) s.total = (Number.isFinite(s.total) ? s.total : 0) + 2 * bar.buy - bar.volume;
    return s.total;
  };

  /**
   * The move over the last `length` candles split into the part takers paid for and the rest, in
   * percent: { paid, unpaid, move }. In tests the unpaid part was given back more often (see Backed move).
   */
  const backed = (length = 96) => {
    const bar = host.bar();
    const n = len(length, 96);
    const s = host.slot('backed', () => ({ splitter: new FlowSplitter(2000, 500, 200), paid: new Ring(n), move: new Ring(n), sp: 0, sm: 0 }));
    const part = s.splitter.push({ open: bar.open, close: bar.close, quoteVolume: bar.volume, buyQuoteVolume: Number.isFinite(bar.buy) ? bar.buy : undefined });
    if (!part) {
      s.paid = new Ring(n); s.move = new Ring(n); s.sp = 0; s.sm = 0;
      return { paid: NaN, unpaid: NaN, move: NaN };
    }
    const oldPaid = s.paid.push(part.paid);
    const oldMove = s.move.push(part.move);
    s.sp += part.paid - (oldPaid ?? 0);
    s.sm += part.move - (oldMove ?? 0);
    if (!s.move.full) return { paid: NaN, unpaid: NaN, move: NaN };
    return { paid: s.sp * 100, unpaid: (s.sm - s.sp) * 100, move: s.sm * 100 };
  };

  /** Hours of trading in this candle, a dollar candle's "clock". */
  const hours = () => host.bar().duration / 3_600_000;

  const hma = (value: number, length = 20) => {
    const n = len(length);
    const half = wma(value, Math.max(1, Math.round(n / 2)));
    const full = wma(value, n);
    return wma(2 * half - full, Math.max(1, Math.round(Math.sqrt(n))));
  };

  const pivothigh = (left = 5, right = 5) => {
    const bar = host.bar();
    const s = window(bar.high, left + right + 1);
    if (!s.full) return NaN;
    const center = s.ago(right);
    for (let k = 0; k < s.size; k += 1) if (k !== right && s.ago(k) >= center) return NaN;
    return center;
  };
  const pivotlow = (left = 5, right = 5) => {
    const bar = host.bar();
    const s = window(bar.low, left + right + 1);
    if (!s.full) return NaN;
    const center = s.ago(right);
    for (let k = 0; k < s.size; k += 1) if (k !== right && s.ago(k) <= center) return NaN;
    return center;
  };

  const nz = (value: number, fallback = 0) => (ok(value) ? value : fallback);

  return {
    sma, ema, rma, wma, hma, stdev, highest, lowest, prev, change, roc, tr, atr, rsi, macd, bb, stoch,
    crossover, crossunder, cross, rising, falling, cum, barssince, valuewhen, zscore, percentrank,
    correlation, linreg, vwap, tempo, hours, delta, cvd, backed, pivothigh, pivotlow, nz,
  };
}

export type Ta = ReturnType<typeof createTa>;
export const TA_FUNCTIONS = Object.keys(createTa({ slot: (_tag, make) => make(), bar: () => ({}) as ScriptBar, index: () => 0 }));
