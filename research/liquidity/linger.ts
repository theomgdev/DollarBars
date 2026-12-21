/**
 * The map's help says light gaps are prices the market moves through quickly. Is that true going
 * forward? For every touch of a dense or light row (same test as harness.ts), how many hours until
 * price had moved X away from it, either way, and how many hours to go through it when it did go
 * through? Compared within each distance band, so distance can't explain the gap.
 *
 *   npx vite-node research/liquidity/linger.ts -- <dir>[,<dir>]
 */
import { liquidityGrid, type LiquidityOptions } from '../../src/domain/liquidity';
import { avg, load, markets, touches, windows } from './harness';

const BASE: LiquidityOptions = { halfLifeDays: 3, fade: 'patience', consume: 0.2 };
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const pool: Record<string, number[]> = {};
const ratios: Record<string, number[]> = {};
for (const file of markets(process.argv[2] ?? '')) {
  const own: Record<string, number[]> = {};
  for (const win of windows(load(file))) {
    const grid = liquidityGrid(win, BASE);
    // Volatility control: hours price would need to move X at the last three days' pace.
    const ranges = win.map((b) => b.high / b.low - 1).sort((a, b) => a - b);
    const x = Math.log(1 + 3 * ranges[Math.floor(ranges.length / 2)]);
    const sq = [0];
    for (let i = 1; i < win.length; i += 1) sq.push(sq[i - 1] + Math.log(win[i].close / win[i - 1].close) ** 2);
    const expected = (t: number) => {
      let i = t;
      while (i > 0 && win[t].time - win[i - 1].time <= 3 * 24 * 3_600_000) i -= 1;
      const hours = (win[t].time - win[i].time) / 3_600_000;
      const perHour = hours > 0 ? (sq[t] - sq[i]) / hours : 0;
      return perHour > 0 ? (x * x) / perHour : NaN;
    };
    touches(win, grid, (h) => {
      const cls = h.dense ? 'dense' : 'light';
      const e = expected(h.t);
      if (!Number.isFinite(e)) return;
      if (process.env.NORM) h.hours /= e;
      for (const what of ['leave', ...(h.outcome === 0 ? ['through'] : [])]) {
        for (const key of [`${what}|${h.band}|${cls}`, `${what}|${h.period}|${cls}`, `${what}|all|${cls}`]) {
          (own[key] ??= []).push(h.hours);
          (pool[key] ??= []).push(h.hours);
        }
      }
    });
  }
  for (const what of ['leave', 'through']) {
    const d = median(own[`${what}|all|dense`] ?? []);
    const l = median(own[`${what}|all|light`] ?? []);
    if (Number.isFinite(d) && Number.isFinite(l) && l > 0) (ratios[what] ??= []).push(d / l);
  }
}
console.log('median hours | dense | light | dense ÷ light | 1–2 X | 2–4 X | 4–8 X | 2020–22 | 2023–26 | markets dense slower');
for (const what of ['leave', 'through']) {
  const r = (k: string) => median(pool[`${what}|${k}|dense`]) / median(pool[`${what}|${k}|light`]);
  const f = (v: number) => v.toFixed(2);
  console.log(`${what} | ${median(pool[`${what}|all|dense`]).toFixed(1)} | ${median(pool[`${what}|all|light`]).toFixed(1)} | ${f(r('all'))} | ${f(r('1–2x'))} | ${f(r('2–4x'))} | ${f(r('4–8x'))} | ${f(r('train'))} | ${f(r('test'))} | ${ratios[what].filter((x) => x > 1).length}/${ratios[what].length} (avg ratio ${f(avg(ratios[what]))})`);
}
