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

export interface LiquidityOptions {
  /** Days for a candle's weight to halve. */
  halfLifeDays: number;
  /** Price rows in the grid. */
  rows?: number;
  /** Share of each candle laid over its body rather than its whole range. */
  bodyShare?: number;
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
  const halfLife = Math.max(0.01, options.halfLifeDays) * DAY;
  const current = new Float32Array(rows);
  let last = bars[0].time;
  for (let i = 0; i < n; i += 1) {
    const bar = bars[i];
    const fade = Math.pow(0.5, Math.max(0, bar.time - last) / halfLife);
    last = Math.max(last, bar.time);
    if (fade < 1) for (let r = 0; r < rows; r += 1) current[r] *= fade;
    spread(current, low, step, bar.low, bar.high, 1 - bodyShare);
    spread(current, low, step, Math.min(bar.open, bar.close), Math.max(bar.open, bar.close), bodyShare);
    cells.set(current, i * rows);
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
