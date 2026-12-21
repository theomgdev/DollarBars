/**
 * Liquidity map: where money has been changing hands, carried forward in time.
 *
 * A dollar candle is a fixed slice of money. Whatever price range it traded through is where
 * buyers and sellers met for that slice. Each candle is laid across its range (half over the
 * whole high–low, half over the body, where most of it usually changes hands) and projected
 * forward like a ray. Older rays fade with a half-life in real time, so a level that keeps
 * drawing money stays dark and a level the market has left behind slowly clears.
 *
 * The result is a price × time grid: column i is what was known once candle i closed.
 */

export interface LiquidityBar {
  open: number;
  high: number;
  low: number;
  close: number;
  /** End of the candle, ms. */
  time: number;
}

/**
 * How old money fades.
 * - halflife: a fixed share is lost every day (classic exponential decay).
 * - patience: people let go the way human memory and willpower fade, quickly at first and then
 *   ever more slowly (a power law, built as a blend of many half-lives from hours to months):
 *   most holders give up within days, a stubborn few wait for weeks.
 */
export type LiquidityFade = 'halflife' | 'patience';

export interface LiquidityOptions {
  /** halflife: days for a candle's weight to halve. patience: days until it has roughly halved. */
  halfLifeDays: number;
  fade?: LiquidityFade;
  /**
   * 0–1: how much of the money waiting at a price leaves when price trades back through it
   * (people holding a losing position from there get out at break-even). 0 keeps it.
   */
  consume?: number;
  /** Weight of each candle (default 1, every dollar candle is the same money). */
  weightOf?: (bar: LiquidityBar, index: number) => number;
  /** Price rows in the grid. */
  rows?: number;
  /** Share of each candle laid over its body rather than its whole range. */
  bodyShare?: number;
  /** Share laid over the wicks only (the prices traded through and given back), split by wick length. */
  wickShare?: number;
  /** Share laid at the tips of the wicks (their outer third), where price was turned away. */
  tipShare?: number;
}

export interface LiquidityGrid {
  /** Bottom edge of row 0 and top edge of the last row (linear in price). */
  low: number;
  high: number;
  rows: number;
  columns: number;
  /** rows × columns, column-major: value(col, row) = cells[col * rows + row]. */
  cells: Float32Array;
  /** A high quantile of all cells, for colour scaling. */
  scale: number;
}

const DAY = 86_400_000;

/**
 * Decay as a blend of exponential layers. A single layer is the classic half-life. "Patience" mixes
 * time scales from a tenth of the setting to thirty times it, weighted like 1/τ, which makes the
 * blend fade like 1/(1 + t/T): the power law found in human forgetting and delay discounting.
 * The blend is scaled so its weight has halved after about `halfLifeMs`.
 */
export function fadeLayers(fade: LiquidityFade, halfLifeMs: number): Array<{ tau: number; weight: number }> {
  if (fade === 'halflife') return [{ tau: halfLifeMs / Math.LN2, weight: 1 }];
  const ratios = [0.1, 0.3, 1, 3, 10, 30];
  const raw = ratios.map((ratio) => ({ ratio, weight: 1 / Math.sqrt(ratio) }));
  const total = raw.reduce((sum, item) => sum + item.weight, 0);
  const shape = raw.map((item) => ({ ratio: item.ratio, weight: item.weight / total }));
  // Find the unit time at which the blend is worth one half, then scale it to the setting.
  const value = (t: number) => shape.reduce((sum, item) => sum + item.weight * Math.exp(-t / item.ratio), 0);
  let lo = 0;
  let hi = 100;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (value(mid) > 0.5) lo = mid;
    else hi = mid;
  }
  const unit = halfLifeMs / lo;
  return shape.map((item) => ({ tau: item.ratio * unit, weight: item.weight }));
}

/** Adds `weight` spread evenly over [from, to] (prices) into one column. */
function spread(column: Float32Array, low: number, step: number, from: number, to: number, weight: number): void {
  const rows = column.length;
  const a = (from - low) / step;
  const b = (to - low) / step;
  if (b - a < 1e-9) {
    const row = Math.min(rows - 1, Math.max(0, Math.floor(a)));
    column[row] += weight;
    return;
  }
  const first = Math.max(0, Math.floor(a));
  const last = Math.min(rows - 1, Math.floor(b));
  const perRow = weight / (b - a);
  for (let row = first; row <= last; row += 1) {
    const overlap = Math.min(b, row + 1) - Math.max(a, row);
    if (overlap > 0) column[row] += overlap * perRow;
  }
}

export function liquidityGrid(bars: readonly LiquidityBar[], options: LiquidityOptions): LiquidityGrid {
  const rows = Math.max(16, Math.min(400, Math.round(options.rows ?? 160)));
  const bodyShare = Math.min(1, Math.max(0, options.bodyShare ?? 0.5));
  const wickShare = Math.min(1 - bodyShare, Math.max(0, options.wickShare ?? 0));
  const tipShare = Math.min(1 - bodyShare - wickShare, Math.max(0, options.tipShare ?? 0));
  const rangeShare = 1 - bodyShare - wickShare - tipShare;
  const n = bars.length;
  let low = Infinity;
  let high = -Infinity;
  for (const bar of bars) {
    if (bar.low < low) low = bar.low;
    if (bar.high > high) high = bar.high;
  }
  if (!n || !Number.isFinite(low) || !Number.isFinite(high)) {
    return { low: 0, high: 1, rows, columns: 0, cells: new Float32Array(0), scale: 1 };
  }
  if (high <= low) high = low * 1.001 + 1e-9;
  // A little room so the extremes aren't cut in half.
  const pad = (high - low) * 0.01;
  low -= pad;
  high += pad;
  const step = (high - low) / rows;
  const cells = new Float32Array(rows * n);
  const layers = fadeLayers(options.fade ?? 'halflife', Math.max(0.01, options.halfLifeDays) * DAY);
  const state = layers.map(() => new Float32Array(rows));
  const consume = Math.min(1, Math.max(0, options.consume ?? 0));
  const add = new Float32Array(rows);
  const touched = new Float32Array(rows);
  let last = bars[0].time;
  for (let i = 0; i < n; i += 1) {
    const bar = bars[i];
    const elapsed = Math.max(0, bar.time - last);
    last = Math.max(last, bar.time);
    const weight = options.weightOf ? options.weightOf(bar, i) : 1;
    add.fill(0);
    if (weight > 0) {
      const top = Math.max(bar.open, bar.close);
      const bottom = Math.min(bar.open, bar.close);
      if (rangeShare > 0) spread(add, low, step, bar.low, bar.high, rangeShare * weight);
      if (bodyShare > 0) spread(add, low, step, bottom, top, bodyShare * weight);
      const upper = bar.high - top;
      const lower = bottom - bar.low;
      const wicks = upper + lower;
      for (const [share, from] of [[wickShare, 0], [tipShare, 2 / 3]] as const) {
        if (share <= 0) continue;
        // No wicks: the money stays on the range.
        if (wicks <= 0) { spread(add, low, step, bar.low, bar.high, share * weight); continue; }
        if (upper > 0) spread(add, low, step, top + upper * from, bar.high, (share * weight * upper) / wicks);
        if (lower > 0) spread(add, low, step, bar.low, bottom - lower * from, (share * weight * lower) / wicks);
      }
    }
    if (consume > 0) {
      touched.fill(0);
      spread(touched, low, step, bar.low, bar.high, Math.max(1e-9, (bar.high - bar.low) / step));
    }
    for (let k = 0; k < layers.length; k += 1) {
      const layer = state[k];
      const fade = elapsed > 0 ? Math.exp(-elapsed / layers[k].tau) : 1;
      const share = layers[k].weight;
      for (let r = 0; r < rows; r += 1) {
        let v = layer[r] * fade;
        // Price came back through this row: some of those waiting there leave.
        if (consume > 0 && touched[r] > 0) v *= 1 - consume * Math.min(1, touched[r]);
        layer[r] = v + add[r] * share;
      }
    }
    const base = i * rows;
    for (let r = 0; r < rows; r += 1) {
      let sum = 0;
      for (let k = 0; k < layers.length; k += 1) sum += state[k][r];
      cells[base + r] = sum;
    }
  }
  return { low, high, rows, columns: n, cells, scale: quantile(cells, 0.985) || 1 };
}

/** Approximate quantile of the non-zero values (sampled, so it stays quick on long histories). */
function quantile(values: Float32Array, q: number): number {
  const stride = Math.max(1, Math.floor(values.length / 40_000));
  const sample: number[] = [];
  for (let i = 0; i < values.length; i += stride) if (values[i] > 0) sample.push(values[i]);
  if (!sample.length) return 0;
  sample.sort((a, b) => a - b);
  return sample[Math.min(sample.length - 1, Math.floor(q * sample.length))];
}

/** Middle price of a row. */
export function rowPrice(grid: LiquidityGrid, row: number): number {
  return grid.low + ((row + 0.5) * (grid.high - grid.low)) / grid.rows;
}

export function rowAt(grid: LiquidityGrid, price: number): number {
  return Math.floor(((price - grid.low) / (grid.high - grid.low)) * grid.rows);
}

export interface LiquidityLevels {
  /** Price where the most money sits. */
  densest: number[];
  /** Nearest dense band above / below the close (NaN when there is none). */
  above: number[];
  below: number[];
  /** How much money sits at the close, against the densest row now (0–100). */
  here: number[];
}

/**
 * Per column: the densest price, and the nearest "wall" above and below the close: a local peak
 * of the profile at least `strength` of the column's densest row.
 */
export function liquidityLevels(grid: LiquidityGrid, closes: readonly number[], strength = 0.5): LiquidityLevels {
  const n = grid.columns;
  const densest = new Array<number>(n).fill(NaN);
  const above = new Array<number>(n).fill(NaN);
  const below = new Array<number>(n).fill(NaN);
  const here = new Array<number>(n).fill(NaN);
  const { rows, cells } = grid;
  for (let c = 0; c < n; c += 1) {
    const base = c * rows;
    let top = 0;
    let topRow = -1;
    for (let r = 0; r < rows; r += 1) if (cells[base + r] > top) { top = cells[base + r]; topRow = r; }
    if (topRow < 0) continue;
    densest[c] = rowPrice(grid, topRow);
    const at = Math.min(rows - 1, Math.max(0, rowAt(grid, closes[c])));
    here[c] = (cells[base + at] / top) * 100;
    const peak = (r: number) => {
      const v = cells[base + r];
      return v >= strength * top && v >= (r > 0 ? cells[base + r - 1] : 0) && v >= (r < rows - 1 ? cells[base + r + 1] : 0);
    };
    for (let r = at + 1; r < rows; r += 1) if (peak(r)) { above[c] = rowPrice(grid, r); break; }
    for (let r = at - 1; r >= 0; r -= 1) if (peak(r)) { below[c] = rowPrice(grid, r); break; }
  }
  return { densest, above, below, here };
}
