/**
 * Do the liquidity map's dark bands hold price better than its light ones?
 *
 * Mirrors the chart: 90-day windows of dollar bars, one grid per window (160 rows, linear in price).
 * Every 24 bars after a 14-day warm-up, each row within reach of the close is labelled by how dark
 * it is in that column (dense = a local peak at ≥60% of the column's densest row, light = ≤20%).
 * We then wait up to 3 days for price to reach the row, and from the touch ask which comes first:
 * a pull back of X against the approach (the level held) or a push of X through it (it broke).
 * X = 3 median bar ranges of that window. Nothing is fitted.
 *
 *   npx vite-node research/liquidity/levels.ts -- <dir>[,<dir>...] [halfLifeDays]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { liquidityGrid, rowPrice, type LiquidityBar } from '../../src/domain/liquidity';

const DAY = 86_400_000;
const dirs = (process.argv[2] ?? '').split(',').filter(Boolean);
const halfLives = (process.argv[3] ?? '2,7,30').split(',').map(Number);
const SPLIT = Date.UTC(2023, 0, 1);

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

type Cls = 'dense' | 'mid' | 'light';
interface Tally { held: number; broke: number; bars: number; exits: number }
const z = (): Tally => ({ held: 0, broke: 0, bars: 0, exits: 0 });
const blank = (): Record<Cls, Tally> => ({ dense: z(), mid: z(), light: z() });

const near: Record<string, Record<Cls, Tally>> = {};
function run(bars: LiquidityBar[], halfLife: number, train: Record<Cls, Tally>, test: Record<Cls, Tally>, perMarket: Record<Cls, Tally>) {
  const windowMs = 90 * DAY;
  let start = 0;
  while (start < bars.length) {
    let end = start;
    while (end < bars.length && bars[end].time - bars[start].time < windowMs) end += 1;
    const win = bars.slice(start, end);
    start = end;
    if (win.length < 500) continue;
    const grid = liquidityGrid(win, { halfLifeDays: halfLife });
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
      const bucket = win[t].time < SPLIT ? train : test;
      for (let r = 0; r < grid.rows; r += 1) {
        const level = rowPrice(grid, r);
        const dist = Math.abs(level / close - 1);
        if (dist < x || dist > 8 * x) continue;
        const v = grid.cells[base + r] / top;
        const peak = grid.cells[base + r] >= (r > 0 ? grid.cells[base + r - 1] : 0) && grid.cells[base + r] >= (r < grid.rows - 1 ? grid.cells[base + r + 1] : 0);
        const cls: Cls = v >= 0.6 && peak ? 'dense' : v <= 0.2 ? 'light' : 'mid';
        const up = level > close;
        // First touch within 3 days.
        let j = t + 1;
        const limit = win[t].time + 3 * DAY;
        while (j < win.length && win[j].time <= limit && !(up ? win[j].high >= level : win[j].low <= level)) j += 1;
        if (j >= win.length || win[j].time > limit) continue;
        const hold = up ? level * (1 - x) : level * (1 + x);
        const brk = up ? level * (1 + x) : level * (1 - x);
        const until = win[j].time + 3 * DAY;
        let outcome = 0;
        let took = 0;
        for (let k = j; k < win.length && win[k].time <= until; k += 1) {
          const b = win[k];
          const held = up ? b.low <= hold : b.high >= hold;
          const broke = up ? b.high >= brk : b.low <= brk;
          took = k - j + 1;
          if (held && broke) { outcome = 0.5; break; }
          if (held) { outcome = 1; break; }
          if (broke) { outcome = -1; break; }
        }
        if (outcome === 0) continue;
        const add = (tally: Record<Cls, Tally>) => {
          tally[cls].bars += took;
          tally[cls].exits += 1;
          if (outcome === 0.5) { tally[cls].held += 0.5; tally[cls].broke += 0.5; }
          else if (outcome === 1) tally[cls].held += 1;
          else tally[cls].broke += 1;
        };
        add(bucket);
        add(perMarket);
        const band = dist < 2 * x ? '1–2x' : dist < 4 * x ? '2–4x' : '4–8x';
        add((near[`${halfLife}:${win[t].time < SPLIT ? 'train' : 'test'}:${band}`] ??= blank()));
      }
    }
  }
}

const rate = (t: Tally) => t.held / Math.max(1, t.held + t.broke);
const fmt = (t: Tally) => `${(rate(t) * 100).toFixed(1)}% held, ${(t.bars / Math.max(1, t.exits)).toFixed(1)} bars to leave (${t.exits})`;

for (const hl of halfLives) {
  const train = blank();
  const test = blank();
  let wins = 0;
  let slow = 0;
  let markets = 0;
  for (const dir of dirs) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.dollar48f.csv.gz')).sort()) {
      const per = blank();
      run(load(`${dir}/${f}`), hl, train, test, per);
      markets += 1;
      if (rate(per.dense) > rate(per.light)) wins += 1;
      if (per.dense.bars / Math.max(1, per.dense.exits) > per.light.bars / Math.max(1, per.light.exits)) slow += 1;
    }
  }
  console.log(`half-life ${hl}d · markets ${markets} · dense held more than light in ${wins}/${markets}, price lingered longer in dense than light in ${slow}/${markets}`);
  console.log(`  2020–22  dense ${fmt(train.dense)}  mid ${fmt(train.mid)}  light ${fmt(train.light)}`);
  console.log(`  2023–26  dense ${fmt(test.dense)}  mid ${fmt(test.mid)}  light ${fmt(test.light)}`);
  for (const period of ['train', 'test']) for (const band of ['1–2x', '2–4x', '4–8x']) {
    const t = near[`${hl}:${period}:${band}`];
    if (t) console.log(`    ${period} ${band}: dense ${fmt(t.dense)} | light ${fmt(t.light)}`);
  }
}
