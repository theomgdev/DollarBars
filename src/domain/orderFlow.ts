import type { DollarBar } from './types';

/**
 * Buyers and sellers inside a dollar candle.
 *
 * Venues such as Binance report, for every minute, how much of the money was traded by takers who
 * bought (lifting the ask) and how much by takers who sold (hitting the bid). On a dollar chart every
 * candle holds the same money, so this split is the one part of "volume" that still changes from
 * candle to candle.
 *
 * Tested on 65 Binance markets (2020–26, research/flow): price moves partly give themselves back over
 * the following hours, and the part of a move that takers did not pay for was given back more than
 * the part they did. Given the move itself, though, knowing the split barely improved a forecast of
 * direction or of how wild the next hours get. It explains what happened; it is not a signal.
 */

/** Share of the candle's money bought by takers, 0–1, or undefined when the venue does not report it. */
export function buyShare(bar: Pick<DollarBar, 'quoteVolume' | 'buyQuoteVolume'>): number | undefined {
  if (bar.buyQuoteVolume === undefined || !(bar.quoteVolume > 0)) return undefined;
  return Math.min(1, Math.max(0, bar.buyQuoteVolume / bar.quoteVolume));
}

/** Buyers minus sellers as a share of the candle, −1 (all sold) … +1 (all bought); NaN when unknown. */
export function imbalance(bar: Pick<DollarBar, 'quoteVolume' | 'buyQuoteVolume'>): number {
  const share = buyShare(bar);
  return share === undefined ? NaN : 2 * share - 1;
}

/** Money bought minus money sold by takers, in the quote currency; NaN when unknown. */
export function delta(bar: Pick<DollarBar, 'quoteVolume' | 'buyQuoteVolume'>): number {
  return bar.buyQuoteVolume === undefined ? NaN : 2 * bar.buyQuoteVolume - bar.quoteVolume;
}

export interface FlowPart {
  /** Log move of the candle (close against open). */
  move: number;
  /** The part of the move the takers' imbalance accounts for, from this market's own recent candles. */
  paid: number;
  /** The rest: what price did beyond (or against) what its flow paid for. */
  unpaid: number;
  /** −1 … +1, see imbalance(). */
  imbalance: number;
}

/**
 * Splits each candle's move into the part its buyers/sellers imbalance accounts for and the rest.
 * Causal: the fit (move ≈ a + b·imbalance, in usual-move units, exponentially weighted) only uses
 * earlier candles. Until about 200 candles with the split have been seen it reports nothing.
 */
export class FlowSplitter {
  private readonly a: number;
  private readonly aScale: number;
  private scale = NaN;
  private mx = 0;
  private my = 0;
  private sxx = 1e-6;
  private sxy = 0;
  private seen = 0;

  constructor(readonly span = 2000, scaleSpan = 500, readonly warmup = 200) {
    this.a = 2 / (span + 1);
    this.aScale = 2 / (scaleSpan + 1);
  }

  /** The current slope: how many usual moves one full step of imbalance (−1 → +1 is two) is worth. */
  get slope(): number {
    return this.sxy / this.sxx;
  }

  push(bar: Pick<DollarBar, 'open' | 'close' | 'quoteVolume' | 'buyQuoteVolume'>): FlowPart | undefined {
    const x = imbalance(bar);
    if (!Number.isFinite(x) || !(bar.open > 0) || !(bar.close > 0)) return undefined;
    const move = Math.log(bar.close / bar.open);
    if (!Number.isFinite(this.scale)) this.scale = Math.max(Math.abs(move), 1e-6);
    const s = this.scale;
    const y = move / s;
    let out: FlowPart | undefined;
    if (this.seen >= this.warmup) {
      const expected = this.my + this.slope * (x - this.mx);
      const paid = expected * s;
      out = { move, paid, unpaid: move - paid, imbalance: x };
    }
    const dx = x - this.mx;
    this.mx += this.a * dx;
    this.my += this.a * (y - this.my);
    this.sxx = (1 - this.a) * (this.sxx + this.a * dx * dx);
    this.sxy = (1 - this.a) * (this.sxy + this.a * dx * (y - this.my));
    this.scale = Math.max(1e-9, s + this.aScale * (Math.abs(move) - s));
    this.seen += 1;
    return out;
  }
}

export interface BackedMove {
  /** Over the last `length` candles, in percent: the whole move, the part flow paid for, the rest. */
  move: number[];
  paid: number[];
  unpaid: number[];
}

/** Rolling sums of FlowSplitter's parts, in percent of price (log moves × 100). NaN until known. */
export function backedMove(bars: readonly DollarBar[], length: number): BackedMove {
  const n = bars.length;
  const move = new Array<number>(n).fill(NaN);
  const paid = new Array<number>(n).fill(NaN);
  const unpaid = new Array<number>(n).fill(NaN);
  // Short loads (big candles) learn from fewer candles.
  const span = Math.max(200, Math.min(2000, Math.floor(n / 2)));
  const splitter = new FlowSplitter(span, Math.min(500, Math.max(50, Math.floor(span / 4))), Math.min(200, Math.floor(span / 2)));
  const ring: FlowPart[] = [];
  let sm = 0;
  let sp = 0;
  for (let i = 0; i < n; i += 1) {
    const part = splitter.push(bars[i]);
    if (!part) {
      // A candle without the split (or before warm-up) breaks the window.
      ring.length = 0;
      sm = 0;
      sp = 0;
      continue;
    }
    ring.push(part);
    sm += part.move;
    sp += part.paid;
    if (ring.length > length) {
      const old = ring.shift()!;
      sm -= old.move;
      sp -= old.paid;
    }
    if (ring.length === length) {
      move[i] = sm * 100;
      paid[i] = sp * 100;
      unpaid[i] = (sm - sp) * 100;
    }
  }
  return { move, paid, unpaid };
}

/** Whether any candle in the list carries the buyers/sellers split. */
export function hasFlowSplit(bars: readonly Pick<DollarBar, 'buyQuoteVolume'>[]): boolean {
  for (let i = bars.length - 1; i >= 0 && i >= bars.length - 50; i -= 1) if (bars[i].buyQuoteVolume !== undefined) return true;
  return false;
}
