/**
 * Cahit's fourth idea: where inside a candle does the money that later holds price sit, in the
 * body (where it opened and closed) or in the wicks (prices traded through and given back)?
 * Each variant lays a candle's money over its whole range, its body, its wicks, or the tips of its
 * wicks in different shares. Everything else is the shipped default (patience 3 days, 20% used).
 *
 *   npx vite-node research/liquidity/wicks.ts -- <dir>[,<dir>] ["variant,variant"]
 */
import type { LiquidityOptions } from '../../src/domain/liquidity';
import { line, load, markets, score } from './harness';

const BASE: LiquidityOptions = { halfLifeDays: 3, fade: 'patience', consume: 0.2 };
const VARIANTS: Record<string, LiquidityOptions> = {
  'range 50 + body 50 (default)': { ...BASE, bodyShare: 0.5 },
  'range only': { ...BASE, bodyShare: 0 },
  'body only': { ...BASE, bodyShare: 1 },
  'wicks only': { ...BASE, bodyShare: 0, wickShare: 1 },
  'wick tips only': { ...BASE, bodyShare: 0, tipShare: 1 },
  'body 75 + range 25': { ...BASE, bodyShare: 0.75 },
  'body 25 + range 75': { ...BASE, bodyShare: 0.25 },
  'body 50 + wicks 50': { ...BASE, bodyShare: 0.5, wickShare: 0.5 },
  'range 50 + wicks 50': { ...BASE, bodyShare: 0, wickShare: 0.5 },
  'body 40 + range 40 + tips 20': { ...BASE, bodyShare: 0.4, tipShare: 0.2 },
};
const pick = (process.argv[3] ?? '').split(',').filter(Boolean);
const names = pick.length ? pick : Object.keys(VARIANTS);
const data = markets(process.argv[2] ?? '').map(load);
for (const name of names) console.log(line(name, score(data, () => VARIANTS[name])));
