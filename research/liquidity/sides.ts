/**
 * Cahit's second idea: do the people who won or lost at a price behave differently when price
 * comes back? Each dark row is split by which candles built it: up candles (buyers pushed price up
 * there) or down candles (sellers did). We compare how often price turned back at rows built mostly
 * by up candles (≥60%) against rows built mostly by down candles (≥60%), for rows above and below
 * the price. Same touch test and map settings as the shipped default.
 *
 *   npx vite-node research/liquidity/sides.ts -- <dir>[,<dir>]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { liquidityGrid, rowPrice, type LiquidityBar, type LiquidityOptions } from '../../src/domain/liquidity';

const DAY = 86_400_000;
const SPLIT = Date.UTC(2023, 0, 1);
const dirs = (process.argv[2] ?? '').split(',').filter(Boolean);
const BASE: LiquidityOptions = { halfLifeDays: 3, fade: 'patience', consume: 0.2 };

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

interface T { held: number; n: number }
const table: Record<string, T> = {};
const add = (key: string, v: number) => { const t = (table[key] ??= { held: 0, n: 0 }); t.held += v; t.n += 1; };

for (const dir of dirs) for (const f of readdirSync(dir).filter((x) => x.endsWith('.dollar48f.csv.gz'))) {
  const bars = load(`${dir}/${f}`);
  let start = 0;
  while (start < bars.length) {
    let end = start;
    while (end < bars.length && bars[end].time - bars[start].time < 90 * DAY) end += 1;
    const win = bars.slice(start, end);
    start = end;
    if (win.length < 500) continue;
    const all = liquidityGrid(win, BASE);
    const ups = liquidityGrid(win, { ...BASE, weightOf: (b) => (b.close >= b.open ? 1 : 0) });
    const ranges = win.map((b) => b.high / b.low - 1).sort((a, b) => a - b);
    const x = 3 * ranges[Math.floor(ranges.length / 2)];
    const warm = win.findIndex((b) => b.time - win[0].time >= 14 * DAY);
    if (warm < 0) continue;
    for (let t = warm; t < win.length - 1; t += 24) {
      const close = win[t].close;
      const base = t * all.rows;
      let top = 0;
      for (let r = 0; r < all.rows; r += 1) top = Math.max(top, all.cells[base + r]);
      if (!top) continue;
      for (let r = 0; r < all.rows; r += 1) {
        const v = all.cells[base + r];
        const peak = v >= (r > 0 ? all.cells[base + r - 1] : 0) && v >= (r < all.rows - 1 ? all.cells[base + r + 1] : 0);
        if (v < 0.6 * top || !peak) continue;
        const level = rowPrice(all, r);
        const dist = Math.abs(level / close - 1);
        if (dist < x || dist > 8 * x) continue;
        const upShare = ups.cells[base + r] / v;
        const side = upShare >= 0.6 ? 'up-built' : upShare <= 0.4 ? 'down-built' : 'mixed';
        if (side === 'mixed') continue;
        const above = level > close;
        let j = t + 1;
        const limit = win[t].time + 3 * DAY;
        while (j < win.length && win[j].time <= limit && !(above ? win[j].high >= level : win[j].low <= level)) j += 1;
        if (j >= win.length || win[j].time > limit) continue;
        const hold = above ? level * (1 - x) : level * (1 + x);
        const brk = above ? level * (1 + x) : level * (1 - x);
        let outcome = -1;
        for (let k = j; k < win.length && win[k].time <= win[j].time + 3 * DAY; k += 1) {
          const b = win[k];
          const h = above ? b.low <= hold : b.high >= hold;
          const br = above ? b.high >= brk : b.low <= brk;
          if (h && br) { outcome = 0.5; break; }
          if (h) { outcome = 1; break; }
          if (br) { outcome = 0; break; }
        }
        if (outcome < 0) continue;
        const period = win[t].time < SPLIT ? '2020–22' : '2023–26';
        add(`${period} ${above ? 'above' : 'below'} ${side}`, outcome);
      }
    }
  }
}
for (const key of Object.keys(table).sort()) {
  const t = table[key];
  console.log(`${key}: held ${(100 * t.held / t.n).toFixed(1)}% (${t.n})`);
}
