/**
 * Do buyers and sellers swap roles at a price? Revisits sides.ts with what each candle really holds:
 * the share of its money bought by aggressive buyers (taker buy volume), not just its colour, and
 * how fast it filled. For every dense row that price reaches we read, money-weighted, who built it
 * and how fast. "Trapped" rows are ones whose builders now sit at a loss: built by aggressive buyers
 * above the price, or by aggressive sellers below it. Rows split into thirds per market by each
 * reading; we compare how often price turned back at the top and bottom thirds.
 *
 *   npx vite-node research/liquidity/roles.ts -- <dir>[,<dir>]
 */
import { liquidityGrid, type LiquidityOptions } from '../../src/domain/liquidity';
import { avg, load, markets, pct, runningLog, touches, windows, type Bar } from './harness';

const BASE: LiquidityOptions = { halfLifeDays: 3, fade: 'patience', consume: 0.2 };
interface Row { up: boolean; band: string; period: string; outcome: number; buy: number; speed: number }

const result: Record<string, { held: number; n: number }> = {};
const add = (k: string, v: number) => { const t = (result[k] ??= { held: 0, n: 0 }); t.held += v; t.n += 1; };
const perMarket: Record<string, number[]> = {};

for (const file of markets(process.argv[2] ?? '')) {
  const rows: Row[] = [];
  for (const win of windows(load(file))) {
    const all = liquidityGrid(win, BASE);
    const buy = liquidityGrid(win, { ...BASE, weightOf: (_b, i) => win[i].takerBuy / win[i].quote });
    const norm = runningLog(win.map((b: Bar) => b.minutes));
    const speed = win.map((b, i) => Math.min(10, Math.max(0.1, Math.exp(norm[i] - Math.log(b.minutes)))));
    const fast = liquidityGrid(win, { ...BASE, weightOf: (_b, i) => speed[i] });
    touches(win, all, (h) => {
      if (!h.dense) return;
      const k = h.t * all.rows + h.row;
      const v = all.cells[k];
      rows.push({ up: h.up, band: h.band, period: h.period, outcome: h.outcome, buy: buy.cells[k] / v, speed: fast.cells[k] / v });
    });
  }
  if (rows.length < 30) continue;
  const third = (get: (r: Row) => number) => {
    const s = rows.map(get).sort((a, b) => a - b);
    return [s[Math.floor(s.length / 3)], s[Math.floor((2 * s.length) / 3)]];
  };
  // Trap score: positive when the builders now sit at a loss.
  const trap = (r: Row) => (r.up ? r.buy - 0.5 : 0.5 - r.buy);
  const reads: Record<string, (r: Row) => number> = { trapped: trap, fast: (r) => r.speed, buyers: (r) => r.buy };
  for (const [name, get] of Object.entries(reads)) {
    const [lo, hi] = third(get);
    const m: Record<string, { held: number; n: number }> = {};
    for (const r of rows) {
      const g = get(r);
      const side = g >= hi ? 'top' : g <= lo ? 'bottom' : '';
      if (!side) continue;
      const where = r.up ? 'above' : 'below';
      for (const key of [`${name}|${side}|all`, `${name}|${side}|${r.period}`, `${name}|${side}|${where}`]) {
        add(key, r.outcome);
        const t = (m[key] ??= { held: 0, n: 0 }); t.held += r.outcome; t.n += 1;
      }
    }
    const gap = m[`${name}|top|all`].held / m[`${name}|top|all`].n - m[`${name}|bottom|all`].held / m[`${name}|bottom|all`].n;
    (perMarket[name] ??= []).push(gap);
  }
}

const rate = (k: string) => result[k].held / result[k].n;
console.log('reading | top third held | bottom third held | gap all | gap 2020–22 | gap 2023–26 | above | below | markets gap>0');
for (const name of Object.keys(perMarket)) {
  const g = (s: string) => pct(rate(`${name}|top|${s}`) - rate(`${name}|bottom|${s}`));
  const pos = perMarket[name].filter((x) => x > 0).length;
  console.log(`${name} | ${(rate(`${name}|top|all`) * 100).toFixed(1)}% | ${(rate(`${name}|bottom|all`) * 100).toFixed(1)}% | ${g('all')} | ${g('train')} | ${g('test')} | ${g('above')} | ${g('below')} | ${pos}/${perMarket[name].length} (avg ${pct(avg(perMarket[name]))})`);
}
