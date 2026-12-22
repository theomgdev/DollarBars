/**
 * Does one-sided flow say anything about how wild the next hours get, beyond what price and speed already say?
 * Per market: OLS of log(future high/low range over h candles) on causal predictors, fitted on 2020–22, scored on
 * 2023–26 (and the reverse). Base = recent range + fill speed + own move size. Plus = base + |imbalance| over k.
 * Reported: out-of-sample R² gain (x1000) and the sign of the |imbalance| coefficient.
 */
import { load, markets, name, segments, mean, SPLIT } from './common';
import { flowFeatures, rollingSum } from './features';

const dirs = process.argv[2];
const H = [6, 24, 96];
const K = Number(process.argv[3] ?? 6);

function ols(X: number[][], y: number[]): number[] {
  const p = X[0].length;
  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const b = new Array(p).fill(0);
  for (let n = 0; n < y.length; n += 1) for (let i = 0; i < p; i += 1) { b[i] += X[n][i] * y[n]; for (let j = 0; j < p; j += 1) A[i][j] += X[n][i] * X[n][j]; }
  for (let i = 0; i < p; i += 1) A[i][i] += 1e-9;
  // gaussian elimination
  for (let c = 0; c < p; c += 1) {
    let piv = c; for (let r = c + 1; r < p; r += 1) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]];
    for (let r = 0; r < p; r += 1) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < p; k += 1) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
  }
  return b.map((v, i) => v / A[i][i]);
}
const r2 = (X: number[][], y: number[], w: number[]) => {
  const m = mean(y); let ss = 0, se = 0;
  for (let n = 0; n < y.length; n += 1) { const pred = X[n].reduce((s, x, i) => s + x * w[i], 0); se += (y[n] - pred) ** 2; ss += (y[n] - m) ** 2; }
  return 1 - se / ss;
};

const gain: Record<string, number[]> = {}; const coefSign: Record<string, number[]> = {};
for (const file of markets(dirs)) {
  for (const seg of segments(load(file))) {
    const f = flowFeatures(seg);
    const absImb = rollingSum(f.imb.map(Math.abs), K), netImb = rollingSum(f.imb, K).map(Math.abs);
    const zK = rollingSum(f.z, K).map(Math.abs);
    const rng = seg.map((b, i) => Math.log(b.high / b.low) / f.scale[i]);
    const rng24 = rollingSum(Float64Array.from(rng), 24);
    let tm = Math.log(seg[0].minutes); const speed = new Float64Array(seg.length);
    for (let i = 0; i < seg.length; i += 1) { speed[i] = Math.log(seg[i].minutes) - tm; tm += (2 / 2001) * (Math.log(seg[i].minutes) - tm); }
    const speedK = rollingSum(speed, K);
    for (const h of H) {
      const rows: Record<'train' | 'test', { X: number[][]; Xp: number[][]; Xn: number[][]; y: number[] }> = { train: { X: [], Xp: [], Xn: [], y: [] }, test: { X: [], Xp: [], Xn: [], y: [] } };
      for (let i = 3000; i < seg.length - h - 1; i += 3) {
        let hi = -Infinity, lo = Infinity;
        for (let j = i + 1; j <= i + h; j += 1) { hi = Math.max(hi, seg[j].high); lo = Math.min(lo, seg[j].low); }
        const y = Math.log(Math.log(hi / lo) / f.scale[i] + 1e-6);
        const base = [1, Math.log(rng24[i] + 1e-6), speedK[i], zK[i]];
        const r = rows[seg[i].time < SPLIT ? 'train' : 'test'];
        r.X.push(base); r.Xp.push([...base, absImb[i]]); r.Xn.push([...base, netImb[i]]); r.y.push(y);
      }
      if (rows.train.y.length < 1000 || rows.test.y.length < 1000) continue;
      for (const [fitOn, scoreOn] of [['train', 'test'], ['test', 'train']] as const) {
        const a = rows[fitOn], s = rows[scoreOn];
        const w0 = ols(a.X, a.y), w1 = ols(a.Xp, a.y), w2 = ols(a.Xn, a.y);
        const g1 = r2(s.Xp, s.y, w1) - r2(s.X, s.y, w0), g2 = r2(s.Xn, s.y, w2) - r2(s.X, s.y, w0);
        (gain[`h${h} score ${scoreOn} |imb| per candle`] ??= []).push(g1);
        (gain[`h${h} score ${scoreOn} |net imb| over k`] ??= []).push(g2);
        (coefSign[`h${h} fit ${fitOn} |imb| per candle`] ??= []).push(w1[4]);
        (coefSign[`h${h} fit ${fitOn} |net imb| over k`] ??= []).push(w2[4]);
      }
    }
  }
  process.stderr.write(name(file) + ' ');
}
console.log(`\nK=${K}. Out-of-sample R² gain x1000 (markets >0)`);
for (const [k, xs] of Object.entries(gain)) console.log(k.padEnd(40), (mean(xs) * 1000).toFixed(2).padStart(7), `${xs.filter((x) => x > 0).length}/${xs.length}`);
console.log('coefficient (markets <0)');
for (const [k, xs] of Object.entries(coefSign)) console.log(k.padEnd(40), mean(xs).toFixed(3).padStart(7), `${xs.filter((x) => x < 0).length}/${xs.length}`);
