/**
 * Is a wick its own signal? A wick is price that was traded and turned away. For each dense row
 * that price reaches we read, money-weighted, how much of it was built by wicks rather than bodies,
 * and how much by wicks pointing at the price now (upper wicks for rows above, lower wicks for
 * rows below: the side that was rejected before). Rows split into thirds per market by each reading;
 * we compare how often price turned back at the top and bottom thirds.
 *
 *   npx vite-node research/liquidity/rejection.ts -- <dir>[,<dir>]
 */
import { liquidityGrid, type LiquidityOptions } from '../../src/domain/liquidity';
import { avg, load, markets, pct, touches, windows } from './harness';

const BASE: LiquidityOptions = { halfLifeDays: 3, fade: 'patience', consume: 0.2 };
interface Row { up: boolean; period: string; outcome: number; wick: number; facing: number }
const result: Record<string, { held: number; n: number }> = {};
const perMarket: Record<string, number[]> = {};

for (const file of markets(process.argv[2] ?? '')) {
  const rows: Row[] = [];
  for (const win of windows(load(file))) {
    const all = liquidityGrid(win, BASE);
    const range = liquidityGrid(win, { ...BASE, bodyShare: 0 });
    const wicks = liquidityGrid(win, { ...BASE, bodyShare: 0, wickShare: 1 });
    // Upper wicks alone: drop the lower wick so the wick money lands on the upper one.
    const upper = liquidityGrid(win.map((b) => ({ ...b, low: Math.min(b.open, b.close) })), { ...BASE, bodyShare: 0, wickShare: 1 });
    const lower = liquidityGrid(win.map((b) => ({ ...b, high: Math.max(b.open, b.close) })), { ...BASE, bodyShare: 0, wickShare: 1 });
    touches(win, all, (h) => {
      if (!h.dense) return;
      const k = h.t * all.rows + h.row;
      // Grids share rows only if their price frames match; all four use the same bars' extremes except
      // upper/lower, so read those at the same price.
      const at = (g: typeof all) => {
        const r = Math.floor(((h.level - g.low) / (g.high - g.low)) * g.rows);
        return r >= 0 && r < g.rows ? g.cells[h.t * g.rows + r] : 0;
      };
      const r0 = range.cells[k] || 1e-12;
      rows.push({ up: h.up, period: h.period, outcome: h.outcome, wick: wicks.cells[k] / r0, facing: (h.up ? at(upper) : at(lower)) / r0 });
    });
  }
  if (rows.length < 30) continue;
  for (const [name, get] of Object.entries({ 'wick-built': (r: Row) => r.wick, 'rejected toward price': (r: Row) => r.facing })) {
    const s = rows.map(get).sort((a, b) => a - b);
    const lo = s[Math.floor(s.length / 3)];
    const hi = s[Math.floor((2 * s.length) / 3)];
    const m: Record<string, { held: number; n: number }> = {};
    for (const r of rows) {
      const g = get(r);
      const side = g >= hi ? 'top' : g <= lo ? 'bottom' : '';
      if (!side) continue;
      for (const key of [`${name}|${side}|all`, `${name}|${side}|${r.period}`, `${name}|${side}|${r.up ? 'above' : 'below'}`]) {
        for (const into of [result, m]) { const t = (into[key] ??= { held: 0, n: 0 }); t.held += r.outcome; t.n += 1; }
      }
    }
    (perMarket[name] ??= []).push(m[`${name}|top|all`].held / m[`${name}|top|all`].n - m[`${name}|bottom|all`].held / m[`${name}|bottom|all`].n);
  }
}
const rate = (k: string) => result[k].held / result[k].n;
console.log('reading | top third held | bottom third held | gap all | 2020–22 | 2023–26 | above | below | markets gap>0');
for (const name of Object.keys(perMarket)) {
  const g = (s: string) => pct(rate(`${name}|top|${s}`) - rate(`${name}|bottom|${s}`));
  console.log(`${name} | ${(rate(`${name}|top|all`) * 100).toFixed(1)}% | ${(rate(`${name}|bottom|all`) * 100).toFixed(1)}% | ${g('all')} | ${g('train')} | ${g('test')} | ${g('above')} | ${g('below')} | ${perMarket[name].filter((x) => x > 0).length}/${perMarket[name].length} (avg ${pct(avg(perMarket[name]))})`);
}
