/**
 * Shared test for the liquidity research scripts (same test as fade.ts).
 *
 * In 90-day windows, every 24 candles after a 14-day warm-up, rows 1–8 X from the close (X = three
 * median candle ranges) are sorted into dense (a local peak at ≥60% of the column's densest row)
 * and light (≤20%). When price first reaches a row within 3 days, did it turn back by X before it
 * went through by X? Score = held-rate gap, dense minus light, averaged over 1–2, 2–4 and 4–8 X.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { liquidityGrid, rowPrice, type LiquidityBar, type LiquidityGrid, type LiquidityOptions } from '../../src/domain/liquidity';

export const DAY = 86_400_000;
export const SPLIT = Date.UTC(2023, 0, 1);

export interface Bar extends LiquidityBar {
  /** Minutes the candle took to fill. */
  minutes: number;
  quote: number;
  /** Quote volume bought by takers (aggressive buyers). */
  takerBuy: number;
  trades: number;
}

export function load(file: string): Bar[] {
  const lines = gunzipSync(readFileSync(file)).toString().split('\n');
  const out: Bar[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const p = lines[i].split(',');
    if (p.length < 10) continue;
    out.push({ time: +p[0] + 60_000, open: +p[1], high: +p[2], low: +p[3], close: +p[4], quote: +p[5], minutes: Math.max(+p[6], 1), takerBuy: +p[8], trades: Math.max(+p[9], 1) });
  }
  return out;
}

export function markets(arg: string): string[] {
  return arg.split(',').filter(Boolean).flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.dollar48f.csv.gz')).sort().map((f) => `${dir}/${f}`));
}

export function windows(bars: Bar[]): Bar[][] {
  const out: Bar[][] = [];
  let start = 0;
  while (start < bars.length) {
    let end = start;
    while (end < bars.length && bars[end].time - bars[start].time < 90 * DAY) end += 1;
    const win = bars.slice(start, end);
    start = end;
    if (win.length >= 500) out.push(win);
  }
  return out;
}

/** Causal running average of log(x) over about `span` candles, value before candle i. */
export function runningLog(xs: number[], span = 200): number[] {
  const a = 2 / (span + 1);
  const out: number[] = [];
  let m = Math.log(xs[0]);
  for (const x of xs) {
    out.push(m);
    m += a * (Math.log(x) - m);
  }
  return out;
}

export interface T { held: number; n: number }
export type Table = Record<string, T>;
export const BANDS = ['1–2x', '2–4x', '4–8x'] as const;

export function add(table: Table, key: string, v: number) {
  const t = (table[key] ??= { held: 0, n: 0 });
  t.held += v;
  t.n += 1;
}

export interface Touch { t: number; row: number; level: number; up: boolean; band: (typeof BANDS)[number]; period: 'train' | 'test'; dense: boolean; outcome: number; /** Hours from the touch until price had moved X away from the row, either way. */ hours: number }

/** Every dense/light touch in one window for a grid built from it. */
export function touches(win: Bar[], grid: LiquidityGrid, visit: (touch: Touch) => void) {
  const ranges = win.map((b) => b.high / b.low - 1).sort((a, b) => a - b);
  const x = 3 * ranges[Math.floor(ranges.length / 2)];
  const warm = win.findIndex((b) => b.time - win[0].time >= 14 * DAY);
  if (warm < 0) return;
  for (let t = warm; t < win.length - 1; t += 24) {
    const close = win[t].close;
    const base = t * grid.rows;
    let top = 0;
    for (let r = 0; r < grid.rows; r += 1) top = Math.max(top, grid.cells[base + r]);
    if (!top) continue;
    const period = win[t].time < SPLIT ? 'train' : 'test';
    for (let r = 0; r < grid.rows; r += 1) {
      const level = rowPrice(grid, r);
      const dist = Math.abs(level / close - 1);
      if (dist < x || dist > 8 * x) continue;
      const c = grid.cells[base + r];
      const v = c / top;
      const peak = c >= (r > 0 ? grid.cells[base + r - 1] : 0) && c >= (r < grid.rows - 1 ? grid.cells[base + r + 1] : 0);
      const dense = v >= 0.6 && peak;
      if (!dense && v > 0.2) continue;
      const up = level > close;
      let j = t + 1;
      const limit = win[t].time + 3 * DAY;
      while (j < win.length && win[j].time <= limit && !(up ? win[j].high >= level : win[j].low <= level)) j += 1;
      if (j >= win.length || win[j].time > limit) continue;
      const hold = up ? level * (1 - x) : level * (1 + x);
      const brk = up ? level * (1 + x) : level * (1 - x);
      const until = win[j].time + 3 * DAY;
      let outcome = -1;
      let hours = 0;
      for (let k = j; k < win.length && win[k].time <= until; k += 1) {
        const b = win[k];
        const held = up ? b.low <= hold : b.high >= hold;
        const broke = up ? b.high >= brk : b.low <= brk;
        hours = (b.time - win[j].time) / 3_600_000;
        if (held && broke) { outcome = 0.5; break; }
        if (held) { outcome = 1; break; }
        if (broke) { outcome = 0; break; }
      }
      if (outcome < 0) continue;
      const band = dist < 2 * x ? '1–2x' : dist < 4 * x ? '2–4x' : '4–8x';
      visit({ t, row: r, level, up, band, period, dense, outcome, hours });
    }
  }
}

export const rate = (t?: T) => (t && t.n ? t.held / t.n : NaN);
export const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}`;

/**
 * Money clock: time advances by the recent average fill time for every candle, so old money fades
 * with money traded since rather than with the wall clock. `mix` 1 is the pure money clock, 0.5 the
 * geometric middle of both clocks.
 */
export function moneyClock(win: Bar[], mix = 1): number[] {
  const a = 2 / 2001;
  let mean = win[0].minutes;
  let t = win[0].time;
  const out = [t];
  for (let i = 1; i < win.length; i += 1) {
    const real = (win[i].time - win[i - 1].time) / 60_000;
    const money = mean;
    mean += a * (win[i].minutes - mean);
    t += Math.pow(Math.max(real, 1e-6), 1 - mix) * Math.pow(money, mix) * 60_000;
    out.push(t);
  }
  return out;
}

/** Score one way of building the map: per window, `options(win)` gives the grid options. */
export function score(data: Bar[][], options: (win: Bar[]) => LiquidityOptions, clock?: (win: Bar[]) => number[], reshape?: (win: Bar[]) => Bar[]) {
  const table: Table = {};
  let wins = 0;
  for (const bars of data) {
    const own: Table = {};
    for (const win of windows(bars)) {
      const times = clock?.(win);
      const src = reshape ? reshape(win) : win;
      const grid = liquidityGrid(times ? src.map((b, i) => ({ ...b, time: times[i] })) : src, options(win));
      touches(win, grid, (h) => {
        const cls = h.dense ? 'dense' : 'light';
        add(own, `${h.period}|${h.band}|${cls}`, h.outcome);
        add(own, `all|${h.band}|${cls}`, h.outcome);
      });
    }
    for (const [key, t] of Object.entries(own)) {
      const into = (table[key] ??= { held: 0, n: 0 });
      into.held += t.held;
      into.n += t.n;
    }
    const g = BANDS.map((b) => rate(own[`all|${b}|dense`]) - rate(own[`all|${b}|light`])).filter(Number.isFinite);
    if (g.length && avg(g) > 0) wins += 1;
  }
  const gaps = (period: string) => BANDS.map((b) => rate(table[`${period}|${b}|dense`]) - rate(table[`${period}|${b}|light`]));
  const all = gaps('all');
  return { all: avg(all), bands: all, train: avg(gaps('train')), test: avg(gaps('test')), wins, markets: data.length };
}

export function line(name: string, s: ReturnType<typeof score>) {
  return `${name} | ${pct(s.all)} (${s.bands.map(pct).join(' / ')}) | ${pct(s.train)} | ${pct(s.test)} | ${s.wins}/${s.markets}`;
}
