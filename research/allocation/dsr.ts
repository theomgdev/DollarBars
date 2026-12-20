/**
 * Overfitting checks for the single-market pick: the deflated Sharpe ratio of the shipped default
 * against every configuration tried, and how well training rank predicted test rank.
 */
import { GrowthEngine, type GrowthOptions } from '../../src/domain/allocation';
import { loadSeries, symbols } from './data';
import { expectedMaxSharpe, psr, simulate } from './metrics';
const dir = process.argv[2] ?? '/home/claude/data';
const TRIALS_TOTAL = Number(process.argv[3] ?? 90);
const DAY = 86_400_000;
const W = { train: [Date.UTC(2020, 2, 1), Date.UTC(2023, 0, 1)], test: [Date.UTC(2023, 0, 1), Date.UTC(2026, 11, 1)] } as const;
const configs: Array<{ name: string; o: Partial<GrowthOptions> }> = [];
for (const memoryDays of [30, 90, 180, 365]) for (const eta of [0.5, 1, 2]) for (const band of [0.02, 0.05, 0.1]) configs.push({ name: `mem${memoryDays} eta${eta} band${band}`, o: { memoryDays, eta, band, ruleBand: band, families: ['fixed'] } });
const series = symbols(dir).flatMap((s) => loadSeries(dir, s, 'dollar'));
// Pooled book: equal capital in every market's sleeve each day (sleeves that exist that day).
function pooled(o: Partial<GrowthOptions>, win: readonly [number, number]) {
  const byDay = new Map<number, number[]>();
  for (const s of series) {
    const e = new GrowthEngine({ barsPerDay: 48, cost: 0.001, ...o });
    const f = Float64Array.from(s.bars, (b) => e.push(b)?.held ?? 0);
    const { logG } = simulate(s.bars, f, 0.001);
    let day = -1; let acc = 0;
    s.bars.forEach((b, t) => {
      if (b.time < win[0] || b.time >= win[1]) return;
      const d = Math.floor(b.time / DAY);
      if (d !== day) { if (day >= 0) (byDay.get(day) ?? byDay.set(day, []).get(day)!).push(Math.exp(acc) - 1); day = d; acc = 0; }
      acc += logG[t];
    });
  }
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([, xs]) => xs.reduce((a, b) => a + b, 0) / xs.length);
}
const sr = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); return m / sd; };
const train: number[] = []; const test: number[] = []; let chosen: number[] = [];
for (const c of configs) {
  const a = pooled(c.o, W.train); const b = pooled(c.o, W.test);
  train.push(sr(a)); test.push(sr(b));
  if (c.name === 'mem90 eta1 band0.05') chosen = b;
}
const rank = (xs: number[]) => { const idx = xs.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0]); const r = new Array(xs.length); idx.forEach(([, i], k) => (r[i] = k)); return r; };
const rt = rank(train); const rs = rank(test); const n = rt.length;
const spearman = 1 - (6 * rt.reduce((a, x, i) => a + (x - rs[i]) ** 2, 0)) / (n * (n * n - 1));
const mean = test.reduce((a, b) => a + b, 0) / n; const V = test.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
const sr0 = expectedMaxSharpe(TRIALS_TOTAL, Math.max(V, 1e-8));
const bestTrainIdx = train.indexOf(Math.max(...train));
console.log(JSON.stringify({ chosenTestSharpeAnnual: sr(chosen) * Math.sqrt(365.25), psr0: psr(chosen), sr0Annual: sr0 * Math.sqrt(365.25), dsr: psr(chosen, sr0), spearmanTrainTest: spearman, bestOnTrain: configs[bestTrainIdx].name, itsTestRankFromTop: n - rs[bestTrainIdx], configs: n, trialsCounted: TRIALS_TOTAL }, null, 1));
