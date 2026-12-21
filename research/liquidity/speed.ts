/**
 * Cahit's third idea: does how fast a dollar candle filled tell how strong the money behind it was?
 * A candle that filled in a few minutes is a crowd acting at once; one that took hours is scattered,
 * doubtful money. Each candle's weight on the map is scaled by its speed against the recent norm
 * (running average of log fill time over ~200 candles, causal), plus a few related readings.
 * Everything else is the shipped default (patience 3 days, 20% used up on return).
 *
 *   npx vite-node research/liquidity/speed.ts -- <dir>[,<dir>] [variant,...]
 */
import type { LiquidityOptions } from '../../src/domain/liquidity';
import { line, load, markets, moneyClock, runningLog, score, type Bar } from './harness';

const BASE: LiquidityOptions = { halfLifeDays: 3, fade: 'patience', consume: 0.2 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Relative reading per candle: exp(a · (norm − log x)), clamped to 0.1–10. */
function relative(win: Bar[], get: (b: Bar) => number, a: number): number[] {
  const xs = win.map(get);
  const norm = runningLog(xs);
  return xs.map((x, i) => clamp(Math.exp(a * (norm[i] - Math.log(x))), 0.1, 10));
}
const weighted = (w: (win: Bar[]) => number[]) => (win: Bar[]): LiquidityOptions => {
  const ws = w(win);
  return { ...BASE, weightOf: (_b, i) => ws[i] };
};

const VARIANTS: Record<string, (win: Bar[]) => LiquidityOptions> = {
  base: () => BASE,
  'fast^0.5': weighted((win) => relative(win, (b) => b.minutes, 0.5)),
  'fast^1': weighted((win) => relative(win, (b) => b.minutes, 1)),
  'slow^0.5': weighted((win) => relative(win, (b) => b.minutes, -0.5)),
  'big trades^0.5': weighted((win) => relative(win, (b) => b.trades / b.quote, 0.5)),
  'effort/result^0.5': weighted((win) => {
    const speed = relative(win, (b) => b.minutes, 1);
    const tight = relative(win, (b) => b.high / b.low - 1, 1);
    return speed.map((s, i) => Math.sqrt(s * tight[i]));
  }),
  'buyer money x2': weighted((win) => win.map((b) => 0.5 + b.takerBuy / b.quote)),
  'one-sided flow': weighted((win) => win.map((b) => 1 + Math.abs((2 * b.takerBuy) / b.quote - 1))),
};

const CLOCKS: Record<string, (win: Bar[]) => number[]> = {
  'money clock': (win) => moneyClock(win, 1),
  'half money clock': (win) => moneyClock(win, 0.5),
};
for (const name of Object.keys(CLOCKS)) VARIANTS[name] = () => BASE;

const pick = (process.argv[3] ?? '').split(',').filter(Boolean);
const names = pick.length ? pick : Object.keys(VARIANTS);
const data = markets(process.argv[2] ?? '').map(load);
console.log(`markets ${data.length}`);
console.log('variant | gap all (1–2 / 2–4 / 4–8) | gap 2020–22 | gap 2023–26 | markets where gap>0');
for (const name of names) console.log(line(name, score(data, VARIANTS[name], CLOCKS[name])));
