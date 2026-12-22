/**
 * Does the flow split a move into a part that lasts and a part that gives back?
 * move = flow-explained part (b·imb) + surprise (resid). Partial rank correlations with the move that follows,
 * each controlling for the other. Also the plain move for reference.
 */
import { load, markets, name, segments, ranks, pearson, mean, SPLIT } from './common';
import { flowFeatures, rollingSum } from './features';

const dirs = process.argv[2];
const H = (process.argv[3] ?? '6,24,96').split(',').map(Number);
const K = (process.argv[4] ?? '6,24,96').split(',').map(Number);
function partial(y: Float64Array, x: Float64Array, c: Float64Array): number {
  const rxy = pearson(x, y), rxc = pearson(x, c), ryc = pearson(y, c);
  return (rxy - rxc * ryc) / Math.sqrt((1 - rxc * rxc) * (1 - ryc * ryc));
}
const res: Record<string, number[]> = {};
for (const file of markets(dirs)) {
  for (const seg of segments(load(file))) {
    const f = flowFeatures(seg);
    const expl = f.z.map((z, i) => z - f.resid[i]);
    for (const k of K) {
      const R = rollingSum(f.resid, k), E = rollingSum(expl, k), M = rollingSum(f.z, k), I = rollingSum(f.imb, k);
      for (const period of ['train', 'test'] as const) {
        const idx: number[] = [];
        for (let i = 3000; i < seg.length - 100; i += 6) if ((seg[i].time < SPLIT) === (period === 'train')) idx.push(i);
        if (idx.length < 300) continue;
        const im = ranks(idx.map((i) => I[i])), r = ranks(idx.map((i) => R[i])), e = ranks(idx.map((i) => E[i])), m = ranks(idx.map((i) => M[i]));
        for (const h of H) {
          const y = ranks(idx.map((i) => Math.log(seg[i + h].close / seg[i].close)));
          const push = (key: string, v: number) => (res[`${key} k${k} h${h} ${period}`] ??= []).push(v);
          push('move', pearson(m, y));
          push('surprise|expl', partial(y, r, e));
          push('expl|surprise', partial(y, e, r));
          push('flow|move', partial(y, im, m));
        }
      }
    }
  }
  process.stderr.write(name(file) + ' ');
}
console.log();
for (const [key, xs] of Object.entries(res)) console.log(key.padEnd(34), (mean(xs) * 100).toFixed(2).padStart(6), `${xs.filter((x) => x > 0).length}/${xs.length}`);
