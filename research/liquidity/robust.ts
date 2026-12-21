/**
 * Are the default settings a broad sweet spot or a lucky point? Scores a grid of memory (days) ×
 * share used up on return, patience fade, on the given markets.
 *
 *   npx vite-node research/liquidity/robust.ts -- <dir>[,<dir>] [memory:consume,...]
 */
import { line, load, markets, score } from './harness';

const MEMORY = [1, 2, 3, 5, 7, 14];
const CONSUME = [0, 0.1, 0.2, 0.3, 0.5];
const pick = (process.argv[3] ?? '').split(',').filter(Boolean);
const combos = pick.length ? pick.map((c) => c.split(':').map(Number)) : MEMORY.flatMap((m) => CONSUME.map((c) => [m, c]));
const data = markets(process.argv[2] ?? '').map(load);
for (const [memory, consume] of combos) {
  console.log(line(`patience ${memory}d consume ${consume}`, score(data, () => ({ halfLifeDays: memory, fade: 'patience', consume }))));
}
