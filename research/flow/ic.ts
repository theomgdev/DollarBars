/** Rank correlation of flow features with the move that follows, per market and period. */
import { load, markets, name, segments, spearman, mean, SPLIT } from './common';
import { flowFeatures, rollingSum } from './features';

const dirs = process.argv[2];
const H = [6, 24, 96];
const K = [1, 6, 24, 96];
type Row = Record<string, number[]>;
const res: Record<'train' | 'test', Row> = { train: {}, test: {} };
const betas: number[] = [];
for (const file of markets(dirs)) {
  for (const seg of segments(load(file))) {
    const f = flowFeatures(seg);
    betas.push(f.beta[f.beta.length - 1]);
    const feats: Record<string, Float64Array> = {};
    for (const k of K) {
      feats[`resid${k}`] = rollingSum(f.resid, k);
      feats[`imb${k}`] = rollingSum(f.imb, k);
      feats[`move${k}`] = rollingSum(f.z, k);
    }
    for (const period of ['train', 'test'] as const) {
      const idx: number[] = [];
      for (let i = 3000; i < seg.length - 100; i += 6) if ((seg[i].time < SPLIT) === (period === 'train')) idx.push(i);
      if (idx.length < 300) continue;
      for (const h of H) {
        const fwd = idx.map((i) => Math.log(seg[i + h].close / seg[i].close) / f.scale[i]);
        for (const [key, v] of Object.entries(feats)) {
          const ic = spearman(idx.map((i) => v[i]), fwd);
          ((res[period][`${key}|h${h}`] ??= [])).push(ic);
        }
      }
    }
  }
  process.stderr.write(name(file) + ' ');
}
console.log('\nmedian final beta', betas.sort((a, b) => a - b)[betas.length >> 1].toFixed(2));
console.log('feature|h  train IC (pos/n)   test IC (pos/n)');
for (const key of Object.keys(res.train)) {
  const f = (xs: number[]) => `${(mean(xs) * 100).toFixed(2)} (${xs.filter((x) => x > 0).length}/${xs.length})`;
  console.log(key.padEnd(14), f(res.train[key]).padEnd(16), f(res.test[key] ?? []));
}
