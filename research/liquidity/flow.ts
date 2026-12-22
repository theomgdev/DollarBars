/**
 * Cahit's fourth idea for the map: use who was aggressive in each dollar candle.
 * - absorbed: candles where takers pushed one way and price did not follow (the passive side absorbed them)
 *   count more: weight 1 + max(0, surprise against the push), surprise in usual moves (see research/flow).
 * - surprise any way: weight (1 + |surprise|)^0.5.
 * - passive side: each candle is laid over the part of its range where the passive side waited: below when takers
 *   sold (bids absorbed them), above when takers bought; the range shrinks toward that side with the imbalance.
 * Everything else is the shipped default (patience 3 days, 20% used up on return).
 *
 *   npx vite-node research/liquidity/flow.ts -- <dir>[,<dir>] [variant,...]
 */
import type { LiquidityOptions } from '../../src/domain/liquidity';
import { flowFeatures } from '../flow/features';
import { line, load, markets, score, type Bar } from './harness';

const BASE: LiquidityOptions = { halfLifeDays: 3, fade: 'patience', consume: 0.2 };
const surprise = (win: Bar[]) => flowFeatures(win.map((b) => ({ ...b, buy: b.takerBuy })), 2000, 500);
const weighted = (w: (win: Bar[]) => number[]) => (win: Bar[]): LiquidityOptions => {
  const ws = w(win);
  return { ...BASE, weightOf: (_b, i) => ws[i] };
};

const VARIANTS: Record<string, (win: Bar[]) => LiquidityOptions> = {
  base: () => BASE,
  absorbed: weighted((win) => { const f = surprise(win); return win.map((_, i) => 1 + Math.max(0, -Math.sign(f.imb[i]) * f.resid[i])); }),
  'absorbed x2': weighted((win) => { const f = surprise(win); return win.map((_, i) => 1 + 2 * Math.max(0, -Math.sign(f.imb[i]) * f.resid[i])); }),
  'surprise any way': weighted((win) => { const f = surprise(win); return win.map((_, i) => Math.sqrt(1 + Math.abs(f.resid[i]))); }),
  'followed through': weighted((win) => { const f = surprise(win); return win.map((_, i) => 1 + Math.max(0, Math.sign(f.imb[i]) * f.resid[i])); }),
};

/** Passive-side placement changes the candles, not the weights. */
function passive(win: Bar[], k: number): Bar[] {
  return win.map((b) => {
    const imb = (2 * b.takerBuy) / b.quote - 1;
    const keep = Math.max(0.2, 1 - k * Math.abs(imb));
    const span = b.high - b.low;
    if (imb < 0) { const high = b.low + span * keep; return { ...b, high, open: Math.min(b.open, high), close: Math.min(b.close, high) }; }
    const low = b.high - span * keep;
    return { ...b, low, open: Math.max(b.open, low), close: Math.max(b.close, low) };
  });
}

const pick = (process.argv[3] ?? '').split(',').filter(Boolean);
const data = markets(process.argv[2] ?? '').map(load);
console.log(`markets ${data.length}`);
console.log('variant | gap all (1–2 / 2–4 / 4–8) | gap 2020–22 | gap 2023–26 | markets where gap>0');
const names = pick.length ? pick : [...Object.keys(VARIANTS), 'passive side x1', 'passive side x2'];
for (const name of names) {
  if (name.startsWith('passive side')) {
    const k = Number(name.split('x')[1]);
    // the map is built from shifted candles, but touches are judged on the real ones
    console.log(line(name, score(data, () => BASE, undefined, (win) => passive(win, k))));
  } else console.log(line(name, score(data, VARIANTS[name])));
}
