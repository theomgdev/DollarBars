/**
 * Shared loading and causal features for the buy/sell flow study.
 * Each dollar candle carries the money bought by takers (aggressive buyers); the rest was sold by takers.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

export const DAY = 86_400_000;
export const SPLIT = Date.UTC(2023, 0, 1);

export interface FBar { time: number; open: number; high: number; low: number; close: number; quote: number; buy: number; minutes: number; trades: number }

export function load(file: string): FBar[] {
  const lines = gunzipSync(readFileSync(file)).toString().split('\n');
  const out: FBar[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const p = lines[i].split(',');
    if (p.length < 10) continue;
    const quote = +p[5];
    const buy = Math.min(Math.max(+p[8], 0), quote);
    if (!(quote > 0) || !(+p[1] > 0) || !(+p[4] > 0)) continue;
    out.push({ time: +p[0] + 60_000, open: +p[1], high: +p[2], low: +p[3], close: +p[4], quote, buy, minutes: Math.max(+p[6], 1), trades: Math.max(+p[9], 1) });
  }
  return out;
}

export function markets(arg: string): string[] {
  return arg.split(',').filter(Boolean).flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.dollar48f.csv.gz')).sort().map((f) => `${dir}/${f}`));
}

export function name(file: string): string {
  return file.split('/').pop()!.replace('.dollar48f.csv.gz', '');
}

/** Splits at halts over 3 days so no return bridges a delisting gap. */
export function segments(bars: FBar[]): FBar[][] {
  const out: FBar[][] = [];
  let start = 0;
  for (let i = 1; i <= bars.length; i += 1) {
    if (i === bars.length || bars[i].time - bars[i - 1].time > 3 * DAY) {
      if (i - start > 2000) out.push(bars.slice(start, i));
      start = i;
    }
  }
  return out;
}

export function ranks(xs: Float64Array | number[]): Float64Array {
  const idx = Array.from(xs, (_, i) => i).sort((a, b) => xs[a] - xs[b]);
  const r = new Float64Array(xs.length);
  for (let k = 0; k < idx.length; k += 1) r[idx[k]] = k;
  return r;
}

export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i += 1) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i += 1) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

export function spearman(a: number[], b: number[]): number {
  return pearson(ranks(a), ranks(b));
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
export const tstat = (xs: number[]) => {
  const m = mean(xs);
  const v = xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1);
  return m / Math.sqrt(v / xs.length);
};
