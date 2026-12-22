/**
 * Absorption events (Cahit's idea): takers pushed hard one way but the price did not follow.
 * sellAbsorb: selling imbalance far below normal (z < -T) while the candle closed flat or up.
 * buyAbsorb: buying imbalance far above normal while the candle closed flat or down.
 * Outcome: the following move (in usual-move units) minus the average following move of candles with a similar own
 * move (same decile of z within the market and period), so plain price reversal is taken out.
 */
import { load, markets, name, segments, mean, SPLIT } from './common';
import { flowFeatures, rollingSum } from './features';

const dirs = process.argv[2];
const K = Number(process.argv[3] ?? 1);
const T = Number(process.argv[4] ?? 1.5);
const H = [6, 24, 96];
type Acc = { sum: number; n: number; hit: number };
const pooled: Record<string, number[]> = {};
const counts: Record<string, number> = {};
for (const file of markets(dirs)) {
  for (const seg of segments(load(file))) {
    const f = flowFeatures(seg);
    const imbK = rollingSum(f.imb, K), zK = rollingSum(f.z, K);
    // causal z-score of imbalance
    const iz = new Float64Array(seg.length);
    let m = 0, v = 0.05; const a = 2 / 2001;
    for (let i = 0; i < seg.length; i += 1) { iz[i] = (imbK[i] - m) / Math.sqrt(v); const d = imbK[i] - m; m += a * d; v = (1 - a) * (v + a * d * d); }
    for (const period of ['train', 'test'] as const) {
      const idx: number[] = [];
      for (let i = 3000; i < seg.length - 100; i += 1) if ((seg[i].time < SPLIT) === (period === 'train')) idx.push(i);
      if (idx.length < 2000) continue;
      const sorted = idx.map((i) => zK[i]).sort((x, y) => x - y);
      const cuts = Array.from({ length: 9 }, (_, q) => sorted[Math.floor(((q + 1) / 10) * sorted.length)]);
      const dec = (x: number) => cuts.findIndex((c) => x < c) === -1 ? 9 : cuts.findIndex((c) => x < c);
      for (const h of H) {
        const fwd = (i: number) => Math.log(seg[i + h].close / seg[i].close) / f.scale[i];
        const base = new Array(10).fill(0).map(() => ({ s: 0, n: 0 }));
        for (const i of idx) { const d = dec(zK[i]); base[d].s += fwd(i); base[d].n += 1; }
        const acc: Record<string, Acc> = { sellAbsorb: { sum: 0, n: 0, hit: 0 }, buyAbsorb: { sum: 0, n: 0, hit: 0 }, sellPush: { sum: 0, n: 0, hit: 0 }, buyPush: { sum: 0, n: 0, hit: 0 } };
        let last = -1e9;
        for (const i of idx) {
          let key = '';
          if (iz[i] < -T) key = zK[i] > 0 ? 'sellAbsorb' : 'sellPush';
          else if (iz[i] > T) key = zK[i] < 0 ? 'buyAbsorb' : 'buyPush';
          if (!key || i - last < K) continue;
          last = i;
          const d = dec(zK[i]);
          const ex = fwd(i) - base[d].s / base[d].n;
          const sign = key.startsWith('sell') ? 1 : -1; // absorbed sellers -> expect up; absorbed buyers -> expect down
          acc[key].sum += sign * ex; acc[key].n += 1; acc[key].hit += sign * ex > 0 ? 1 : 0;
        }
        for (const [key, x] of Object.entries(acc)) {
          if (x.n < 20) continue;
          (pooled[`${key} h${h} ${period}`] ??= []).push(x.sum / x.n);
          counts[`${key} h${h} ${period}`] = (counts[`${key} h${h} ${period}`] ?? 0) + x.n;
        }
      }
    }
  }
  process.stderr.write(name(file) + ' ');
}
console.log(`\nK=${K} T=${T}  (value: excess move in the expected direction, x100 usual moves; markets >0; events)`);
for (const key of Object.keys(pooled).sort()) { const xs = pooled[key]; console.log(key.padEnd(24), (mean(xs) * 100).toFixed(1).padStart(6), `${xs.filter((x) => x > 0).length}/${xs.length}`.padStart(6), counts[key]); }
