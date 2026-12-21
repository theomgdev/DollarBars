/**
 * Which way of fading old money makes the map's dark bands most telling?
 *
 * Same test as levels.ts (dense vs light rows at matched distance; does price turn back first when
 * it reaches the row?), run for several fade rules. Score = the held-rate gap, dense minus light,
 * averaged over the three distance bands, so near and far count the same.
 *
 *   npx vite-node research/liquidity/fade.ts -- <dir>[,<dir>] [variant,...]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { liquidityGrid, rowPrice, type LiquidityBar, type LiquidityOptions } from '../../src/domain/liquidity';

const DAY = 86_400_000;
const SPLIT = Date.UTC(2023, 0, 1);
const dirs = (process.argv[2] ?? '').split(',').filter(Boolean);

const VARIANTS: Record<string, LiquidityOptions> = {
  'halflife 7d': { halfLifeDays: 7 },
  'halflife 30d': { halfLifeDays: 30 },
  'patience 3d': { halfLifeDays: 3, fade: 'patience' },
  'patience 7d': { halfLifeDays: 7, fade: 'patience' },
  'halflife 7d + consume .5': { halfLifeDays: 7, consume: 0.5 },
  'patience 7d + consume .5': { halfLifeDays: 7, fade: 'patience', consume: 0.5 },
  'patience 7d + consume .2': { halfLifeDays: 7, fade: 'patience', consume: 0.2 },
  'patience 7d + consume 1': { halfLifeDays: 7, fade: 'patience', consume: 1 },
  'halflife 7d + consume .2': { halfLifeDays: 7, consume: 0.2 },
  'patience 3d + consume .2': { halfLifeDays: 3, fade: 'patience', consume: 0.2 },
  'patience 7d + consume .1': { halfLifeDays: 7, fade: 'patience', consume: 0.1 },
  'patience 7d + consume .3': { halfLifeDays: 7, fade: 'patience', consume: 0.3 },
  'patience 14d + consume .2': { halfLifeDays: 14, fade: 'patience', consume: 0.2 },
};
const pick = (process.argv[3] ?? '').split(',').filter(Boolean);
const names = pick.length ? pick : Object.keys(VARIANTS);

function load(file: string): LiquidityBar[] {
  const lines = gunzipSync(readFileSync(file)).toString().split('\n');
  const out: LiquidityBar[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const p = lines[i].split(',');
    if (p.length < 5) continue;
    out.push({ time: +p[0] + 60_000, open: +p[1], high: +p[2], low: +p[3], close: +p[4] });
  }
  return out;
}

type Band = '1–2x' | '2–4x' | '4–8x';
const BANDS: Band[] = ['1–2x', '2–4x', '4–8x'];
interface T { held: number; n: number }
type Table = Record<string, T>; // `${period}|${band}|${cls}`

function tally(table: Table, key: string, outcome: number) {
  const t = (table[key] ??= { held: 0, n: 0 });
  t.held += outcome;
  t.n += 1;
}

function run(bars: LiquidityBar[], options: LiquidityOptions, table: Table) {
  let start = 0;
  while (start < bars.length) {
    let end = start;
    while (end < bars.length && bars[end].time - bars[start].time < 90 * DAY) end += 1;
    const win = bars.slice(start, end);
    start = end;
    if (win.length < 500) continue;
    const grid = liquidityGrid(win, options);
    const ranges = win.map((b) => b.high / b.low - 1).sort((a, b) => a - b);
    const x = 3 * ranges[Math.floor(ranges.length / 2)];
    const warm = win.findIndex((b) => b.time - win[0].time >= 14 * DAY);
    if (warm < 0) continue;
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
        const v = grid.cells[base + r] / top;
        const peak = grid.cells[base + r] >= (r > 0 ? grid.cells[base + r - 1] : 0) && grid.cells[base + r] >= (r < grid.rows - 1 ? grid.cells[base + r + 1] : 0);
        const cls = v >= 0.6 && peak ? 'dense' : v <= 0.2 ? 'light' : 'mid';
        if (cls === 'mid') continue;
        const up = level > close;
        let j = t + 1;
        const limit = win[t].time + 3 * DAY;
        while (j < win.length && win[j].time <= limit && !(up ? win[j].high >= level : win[j].low <= level)) j += 1;
        if (j >= win.length || win[j].time > limit) continue;
        const hold = up ? level * (1 - x) : level * (1 + x);
        const brk = up ? level * (1 + x) : level * (1 - x);
        const until = win[j].time + 3 * DAY;
        let outcome = -1;
        for (let k = j; k < win.length && win[k].time <= until; k += 1) {
          const b = win[k];
          const held = up ? b.low <= hold : b.high >= hold;
          const broke = up ? b.high >= brk : b.low <= brk;
          if (held && broke) { outcome = 0.5; break; }
          if (held) { outcome = 1; break; }
          if (broke) { outcome = 0; break; }
        }
        if (outcome < 0) continue;
        const band: Band = dist < 2 * x ? '1–2x' : dist < 4 * x ? '2–4x' : '4–8x';
        tally(table, `${period}|${band}|${cls}`, outcome);
        tally(table, `all|${band}|${cls}`, outcome);
      }
    }
  }
}

const rate = (t?: T) => (t && t.n ? t.held / t.n : NaN);
const files = dirs.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.dollar48f.csv.gz')).sort().map((f) => `${dir}/${f}`));
const data = files.map(load);
console.log(`markets ${files.length}`);
console.log('variant | gap all (1–2 / 2–4 / 4–8) | gap 2020–22 | gap 2023–26 | markets where gap>0');
for (const name of names) {
  const table: Table = {};
  let wins = 0;
  for (const bars of data) {
    const own: Table = {};
    run(bars, VARIANTS[name], own);
    for (const [key, t] of Object.entries(own)) {
      const into = (table[key] ??= { held: 0, n: 0 });
      into.held += t.held;
      into.n += t.n;
    }
    const g = BANDS.map((b) => rate(own[`all|${b}|dense`]) - rate(own[`all|${b}|light`])).filter(Number.isFinite);
    if (g.length && g.reduce((a, b) => a + b, 0) / g.length > 0) wins += 1;
  }
  const gaps = (period: string) => BANDS.map((b) => rate(table[`${period}|${b}|dense`]) - rate(table[`${period}|${b}|light`]));
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}`;
  const all = gaps('all');
  console.log(`${name} | ${pct(avg(all))} (${all.map(pct).join(' / ')}) | ${pct(avg(gaps('train')))} | ${pct(avg(gaps('test')))} | ${wins}/${data.length}`);
}
