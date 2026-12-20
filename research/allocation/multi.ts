/**
 * Several-market study: near-growth-optimal weights across a basket, out of sample, net of costs.
 * The clock is BTCUSDT's own dollar candles (as on a BTC chart); other markets are read at the close
 * of each of those candles, like the app's Compare feature.
 * Run: npx vite-node research/allocation/multi.ts -- <dataDir> [cost]
 */
import { GrowthEngine, basketCompass, kellyWeights, shrinkCovariance, type GrowthOptions, type PriceBar } from '../../src/domain/allocation';
import { loadSeries, symbols } from './data';
import { normCdf, psr, expectedMaxSharpe } from './metrics';

const dir = process.argv[2] ?? '/home/claude/data';
const COST = Number(process.argv[3] ?? 0.001);
const DAY = 86_400_000;
const TRAIN = { from: Date.UTC(2020, 2, 1), to: Date.UTC(2023, 0, 1), name: 'train 2020-03..2022' };
const TEST = { from: Date.UTC(2023, 0, 1), to: Date.UTC(2026, 11, 1), name: 'test 2023..2026-11' };
const ENGINE: Partial<GrowthOptions> = JSON.parse(process.env.ENGINE ?? '{"families":["fixed"]}');

interface Asset { symbol: string; bars: PriceBar[]; f: Float64Array; first: number; last: number }

const assets: Asset[] = [];
const BASKET = process.env.BASKET ? process.env.BASKET.split(',') : symbols(dir);
for (const sym of BASKET) {
  for (const s of loadSeries(dir, sym, 'dollar')) {
    const engine = new GrowthEngine({ barsPerDay: 48, cost: COST, ...ENGINE });
    const f = new Float64Array(s.bars.length);
    s.bars.forEach((bar, t) => {
      const p = engine.push(bar);
      f[t] = p ? p.held : NaN;
    });
    assets.push({ symbol: s.symbol, bars: s.bars, f, first: s.bars[0].time, last: s.bars[s.bars.length - 1].time });
  }
}
const clock = assets[0].bars.map((b) => b.time);
const T = clock.length;
const N = assets.length;
// Price and own-fraction of each market at each clock tick (last known at or before the tick).
const price: Float64Array[] = assets.map(() => new Float64Array(T).fill(NaN));
const frac: Float64Array[] = assets.map(() => new Float64Array(T).fill(NaN));
assets.forEach((a, i) => {
  let k = -1;
  for (let t = 0; t < T; t += 1) {
    while (k + 1 < a.bars.length && a.bars[k + 1].time <= clock[t]) k += 1;
    if (k >= 0 && clock[t] - a.bars[k].time <= DAY && clock[t] - a.first >= 30 * DAY) {
      price[i][t] = a.bars[k].close;
      frac[i][t] = a.f[k];
    }
  }
});

type Weights = Float64Array;
// The shipped basket engine, run once over the whole clock (it is causal), for a like-for-like check.
const shipped = basketCompass({ prices: price.map((a) => Array.from(a)), own: frac.map((a) => Array.from(a)), barsPerDay: 48, cost: COST });
type Policy = (t: number, active: number[], cov: number[][], vol: number[]) => Weights;

// Running EWMA covariance of clock returns (half-life 7 days), updated before each decision.
const aCov = 1 - Math.pow(0.5, 1 / (7 * 48));
const cov: number[][] = Array.from({ length: N }, () => new Array(N).fill(0));
const covN = new Float64Array(N);

const policies: Record<string, Policy> = {
  'Chart market hold': (t, active) => {
    const w = new Float64Array(N);
    if (active.includes(0)) w[0] = 1;
    return w;
  },
  'Equal weight (1/N)': (t, active) => {
    const w = new Float64Array(N);
    for (const i of active) w[i] = 1 / active.length;
    return w;
  },
  'Inverse volatility': (t, active, c, vol) => {
    const w = new Float64Array(N);
    const inv = active.map((i) => 1 / vol[i]);
    const s = inv.reduce((a, b) => a + b, 0);
    active.forEach((i, k) => (w[i] = inv[k] / s));
    return w;
  },
  'Compass per market ÷ N': (t, active) => {
    const w = new Float64Array(N);
    for (const i of active) w[i] = (Number.isFinite(frac[i][t]) ? frac[i][t] : 0) / active.length;
    return w;
  },
  'Compass + Kelly QP (shrunk cov, cap 50%)': (t, active, c) => {
    const w = new Float64Array(N);
    const mu = active.map((i) => (Number.isFinite(frac[i][t]) ? frac[i][t] : 0) * c[i][i]);
    const sub = shrinkCovariance(active.map((i) => active.map((j) => c[i][j])), 0.3);
    const x = kellyWeights(mu, sub, { cap: 0.5, maxGross: 1 });
    active.forEach((i, k) => (w[i] = x[k]));
    return w;
  },
  'Compass + Kelly QP (strong shrink 0.8, cap 25%)': (t, active, c) => {
    const w = new Float64Array(N);
    const mu = active.map((i) => (Number.isFinite(frac[i][t]) ? frac[i][t] : 0) * c[i][i]);
    const sub = shrinkCovariance(active.map((i) => active.map((j) => c[i][j])), 0.8);
    const x = kellyWeights(mu, sub, { cap: 0.25, maxGross: 1 });
    active.forEach((i, k) => (w[i] = x[k]));
    return w;
  },
};

// Universal mixtures: each expert holds a fixed recipe of weights, rebalanced; the policy plays the
// average of the experts' weights by exp(log-wealth), forgetting old candles (half-life 90 days).
type Expert = (t: number, active: number[], c: number[][], vol: number[]) => Weights;
const one = (i: number, s: number): Expert => (t, active) => {
  const w = new Float64Array(N);
  if (active.includes(i)) w[i] = s;
  return w;
};
const scaled = (name: string, s: number): Expert => (t, active, c, vol) => policies[name](t, active, c, vol).map((x) => x * s) as Weights;
const ownCompass = (i: number): Expert => (t, active) => {
  const w = new Float64Array(N);
  if (active.includes(i) && Number.isFinite(frac[i][t])) w[i] = frac[i][t];
  return w;
};
const mixers: Array<{ step: (R: Float64Array) => void }> = [];
function mixture(experts: Expert[], memoryDays = 90, eta = 1): Policy {
  const score = new Float64Array(experts.length);
  const rho = Math.pow(0.5, 1 / (memoryDays * 48));
  let last: Weights[] = [];
  mixers.push({
    step: (R) => last.forEach((e, k) => {
      let g = 0;
      for (let i = 0; i < N; i += 1) if (e[i]) g += e[i] * (Number.isFinite(R[i]) ? R[i] : 0);
      score[k] = rho * score[k] + Math.log(Math.max(1e-12, 1 + g));
    }),
  });
  return (t, active, c, vol) => {
    last = experts.map((e) => e(t, active, c, vol));
    let top = -Infinity;
    for (const x of score) top = Math.max(top, eta * x);
    const w = new Float64Array(N);
    let z = 0;
    last.forEach((e, k) => {
      const p = Math.exp(eta * score[k] - top);
      z += p;
      for (let i = 0; i < N; i += 1) w[i] += p * e[i];
    });
    for (let i = 0; i < N; i += 1) w[i] /= z;
    return w;
  };
}
const SCALES = [0, 0.25, 0.5, 0.75, 1];
const basketExperts: Expert[] = [];
for (const b of ['Equal weight (1/N)', 'Inverse volatility']) for (const s of SCALES) basketExperts.push(scaled(b, s));
const marketExperts: Expert[] = [];
for (let i = 0; i < N; i += 1) for (const s of [0.5, 1]) marketExperts.push(one(i, s));
const compassExperts: Expert[] = [];
for (let i = 0; i < N; i += 1) compassExperts.push(ownCompass(i));
policies['Shipped basketCompass'] = (t) => Float64Array.from(shipped[t]?.weights ?? new Array(N).fill(0));
policies['Mixture: baskets'] = mixture(basketExperts);
policies['Mixture: baskets + single markets'] = mixture([...basketExperts, ...marketExperts]);
policies['Mixture: baskets + markets + own Compass'] = mixture([...basketExperts, ...marketExperts, ...compassExperts]);
policies['Mixture: baskets + own Compass'] = mixture([...basketExperts, ...compassExperts]);
policies['Mixture: baskets + markets (mem 180)'] = mixture([...basketExperts, ...marketExperts], 180);
policies['Mixture: baskets + markets + own Compass (eta .5)'] = mixture([...basketExperts, ...marketExperts, ...compassExperts], 90, 0.5);
if (process.env.JSON_OUT) process.on('exit', () => {});
const mixUpdate = (R: Float64Array) => mixers.forEach((m) => m.step(R));

// ── run every policy on the same clock ──
const names = Object.keys(policies);
const held = names.map(() => new Float64Array(N));
const logG = names.map(() => new Float64Array(T));
const turn = names.map(() => new Float64Array(T));
const R = new Float64Array(N);
for (let t = 1; t < T; t += 1) {
  for (let i = 0; i < N; i += 1) R[i] = price[i][t] / price[i][t - 1] - 1;
  // Earn this step with last step's weights; a market that vanished keeps its last price (no return).
  names.forEach((_, p) => {
    const w = held[p];
    let g = 0;
    for (let i = 0; i < N; i += 1) if (w[i] && Number.isFinite(R[i])) g += w[i] * R[i];
    logG[p][t] += Math.log(Math.max(1e-12, 1 + g));
    for (let i = 0; i < N; i += 1) if (w[i]) w[i] = (w[i] * (1 + (Number.isFinite(R[i]) ? R[i] : 0))) / (1 + g);
  });
  mixUpdate(R);
  for (let i = 0; i < N; i += 1) {
    if (!Number.isFinite(R[i])) continue;
    covN[i] += 1;
    for (let j = 0; j <= i; j += 1) {
      if (!Number.isFinite(R[j])) continue;
      cov[i][j] += aCov * (R[i] * R[j] - cov[i][j]);
      cov[j][i] = cov[i][j];
    }
  }
  const active: number[] = [];
  for (let i = 0; i < N; i += 1) if (Number.isFinite(price[i][t]) && covN[i] > 7 * 48) active.push(i);
  if (!active.length) continue;
  const vol = cov.map((row, i) => Math.sqrt(Math.max(row[i], 1e-12)));
  names.forEach((name, p) => {
    const target = policies[name](t, active, cov, vol);
    const w = held[p];
    let traded = 0;
    for (let i = 0; i < N; i += 1) {
      const tgt = active.includes(i) ? target[i] : 0;
      // Banded execution: only move a market when its weight is off by more than 2% of equity,
      // or when it has left the tradable set.
      if (Math.abs(tgt - w[i]) > 0.02 || (!active.includes(i) && w[i] !== 0) || (tgt === 0 && w[i] !== 0 && Math.abs(w[i]) < 0.02)) {
        traded += Math.abs(tgt - w[i]);
        w[i] = tgt;
      }
    }
    if (traded) {
      logG[p][t] += Math.log(Math.max(1e-12, 1 - COST * traded));
      turn[p][t] = traded;
    }
  });
}

const sharpes: number[] = [];
for (const win of [TRAIN, TEST]) {
  console.log(`\n## ${win.name} (basket of ${N} market histories on the BTC dollar clock, cost ${COST * 1e4} bp)`);
  console.log('| Method | Log growth/yr | CAGR | Max DD | Sharpe | PSR | Turnover/yr | Avg gross |');
  console.log('|---|---|---|---|---|---|---|---|');
  names.forEach((name, p) => {
    let L = 0;
    let peak = 0;
    let dd = 0;
    let to = 0;
    const daily: number[] = [];
    let day = -1;
    let dl = 0;
    let t0 = -1;
    let t1 = -1;
    for (let t = 1; t < T; t += 1) {
      if (clock[t] < win.from || clock[t] >= win.to) continue;
      if (t0 < 0) t0 = t;
      t1 = t;
      L += logG[p][t];
      peak = Math.max(peak, L);
      dd = Math.max(dd, 1 - Math.exp(L - peak));
      to += turn[p][t];
      const d = Math.floor(clock[t] / DAY);
      if (d !== day) {
        if (day >= 0) daily.push(Math.exp(dl) - 1);
        dl = 0;
        day = d;
      }
      dl += logG[p][t];
    }
    const years = (clock[t1] - clock[t0]) / DAY / 365.25;
    const m = daily.reduce((a, b) => a + b, 0) / daily.length;
    const sd = Math.sqrt(daily.reduce((a, b) => a + (b - m) ** 2, 0) / daily.length);
    const sr = (m / sd) * Math.sqrt(365.25);
    if (win === TEST) sharpes.push(m / sd);
    console.log(`| ${name} | ${(L / years).toFixed(3)} | ${((Math.exp(L / years) - 1) * 100).toFixed(1)}% | ${(dd * 100).toFixed(1)}% | ${sr.toFixed(2)} | ${psr(daily).toFixed(2)} | ${(to / years).toFixed(1)} | – |`);
  });
}
const v = sharpes.reduce((a, b) => a + b * b, 0) / sharpes.length - (sharpes.reduce((a, b) => a + b, 0) / sharpes.length) ** 2;
console.log(`\nDSR benchmark Sharpe (daily) for ${sharpes.length} trials: ${expectedMaxSharpe(sharpes.length, v).toFixed(4)}; normCdf check ${normCdf(0).toFixed(2)}`);
