/**
 * Single-market study: which sizing method grows wealth fastest out of sample, net of costs.
 * Run: npx vite-node research/allocation/single.ts -- <dataDir> [cost] [kind]
 */
import { GrowthEngine, type GrowthOptions, type PriceBar } from '../../src/domain/allocation';
import { coarsen, loadSeries, symbols, type Series } from './data';
import { hindsightBest, simulate, stats, type Stats, type Window } from './metrics';

const dir = process.argv[2] ?? '/home/claude/data';
const COST = Number(process.argv[3] ?? 0.001);
const KIND = (process.argv[4] ?? 'dollar') as 'dollar' | 'time';
const MODE = process.argv[5] ?? 'main';

export const TRAIN: Window = { from: Date.UTC(2020, 2, 1), to: Date.UTC(2023, 0, 1), name: 'train 2020-03..2022' };
export const TEST: Window = { from: Date.UTC(2023, 0, 1), to: Date.UTC(2026, 11, 1), name: 'test 2023..2026-11' };

type Method = (bars: PriceBar[], bpd: number) => Float64Array;

const ema = (a: number) => (prev: number, x: number) => (Number.isFinite(prev) ? prev + a * (x - prev) : x);

const methods: Record<string, Method> = {
  'Buy & hold': (bars) => new Float64Array(bars.length).fill(1),
  'Vol target 60%': (bars, bpd) => {
    const out = new Float64Array(bars.length);
    const a = 1 - Math.pow(0.5, 1 / (2 * bpd));
    const target = 0.6 / Math.sqrt(365 * bpd);
    let v = NaN;
    let held = 0;
    for (let t = 1; t < bars.length; t += 1) {
      const r = Math.log(bars[t].close / bars[t - 1].close);
      v = ema(a)(v, r * r);
      const f = Math.min(1, target / Math.sqrt(Math.max(v, 1e-12)));
      if (Math.abs(f - held) > 0.05) held = f;
      out[t] = t > 2 * bpd ? held : 0;
    }
    return out;
  },
  'Plug-in Kelly 30d': (bars, bpd) => {
    const out = new Float64Array(bars.length);
    const a = 1 - Math.pow(0.5, 1 / (30 * bpd));
    const av = 1 - Math.pow(0.5, 1 / (2 * bpd));
    let m = NaN;
    let v = NaN;
    let held = 0;
    for (let t = 1; t < bars.length; t += 1) {
      const R = bars[t].close / bars[t - 1].close - 1;
      const r = Math.log(1 + R);
      m = ema(a)(m, R);
      v = ema(av)(v, r * r);
      const f = Math.max(0, Math.min(1, m / Math.max(v, 1e-12)));
      if (Math.abs(f - held) > 0.05) held = f;
      out[t] = t > 30 * bpd ? held : 0;
    }
    return out;
  },
  'Trend 16d on/off': (bars, bpd) => {
    const out = new Float64Array(bars.length);
    const a = 2 / (16 * bpd + 1);
    let e = NaN;
    for (let t = 0; t < bars.length; t += 1) {
      e = ema(a)(e, Math.log(bars[t].close));
      out[t] = t > 16 * bpd && Math.log(bars[t].close) > e ? 1 : 0;
    }
    return out;
  },
};

function compass(opts: Partial<GrowthOptions>, use: 'held' | 'fraction' = 'held'): Method {
  return (bars, bpd) => {
    const engine = new GrowthEngine({ barsPerDay: bpd, cost: COST, ...opts });
    const out = new Float64Array(bars.length);
    bars.forEach((bar, t) => {
      const p = engine.push(bar);
      out[t] = p ? p[use] : 0;
    });
    return out;
  };
}

if (MODE === 'main') {
  methods['Compass (fixed only = universal CRP)'] = compass({ families: ['fixed'] });
  methods['Compass (trend only)'] = compass({ families: ['trend'] });
  methods['Compass (calm only)'] = compass({ families: ['calm'] });
  methods['Compass (fixed+calm)'] = compass({ families: ['fixed', 'calm'] });
  methods['Compass (fixed+trend)'] = compass({ families: ['fixed', 'trend'] });
  methods['Compass (all rules)'] = compass({ families: ['fixed', 'trend', 'kelly', 'calm'] });
  methods['Compass (all, no band)'] = compass({ families: ['fixed', 'trend', 'kelly', 'calm'] }, 'fraction');
}
const fixedShare = (share: number): Method => (bars) => {
  // A constant share, rebalanced only when it drifts more than 5 points away.
  const out = new Float64Array(bars.length);
  let held = share;
  for (let t = 0; t < bars.length; t += 1) {
    if (t > 0) {
      const R = bars[t].close / bars[t - 1].close - 1;
      held = (held * (1 + R)) / (1 + held * R);
    }
    if (Math.abs(held - share) > 0.05) held = share;
    out[t] = held;
  }
  return out;
};
if (MODE === 'core') {
  methods['Hold 50%, 5% band'] = fixedShare(0.5);
  methods['Hold 30%, 5% band'] = fixedShare(0.3);
  methods['Hold 70%, 5% band'] = fixedShare(0.7);
  methods['Compass (fixed, default)'] = compass({ families: ['fixed'] });
  methods['Compass (fixed, learned prior)'] = compass({ families: ['fixed'], fixedShape: [0.385, 0.016, 0.016, 0.02, 0.012, 0.031, 0.023, 0.019, 0.022, 0.023, 0.432] });
  methods['Compass (fixed+trend, mem180 eta1 band.1)'] = compass({ families: ['fixed', 'trend'], memoryDays: 180, eta: 1, band: 0.1, ruleBand: 0.1 });
}
if (MODE === 'window') {
  // What the chart shows: the engine only ever sees the last LOOKBACK days, recomputed every 3 days.
  const windowed = (lookbackDays: number, opts: Partial<GrowthOptions>): Method => (bars, bpd) => {
    const out = new Float64Array(bars.length);
    const DAYMS = 86_400_000;
    const step = 3 * DAYMS;
    let blockStart = bars[0].time;
    let i = 0;
    while (i < bars.length) {
      const blockEnd = blockStart + step;
      let j = i;
      while (j < bars.length && bars[j].time < blockEnd) j += 1;
      let k = i;
      while (k > 0 && bars[k - 1].time >= blockStart - lookbackDays * DAYMS) k -= 1;
      const engine = new GrowthEngine({ barsPerDay: bpd, cost: COST, ...opts });
      for (let t = k; t < j; t += 1) {
        const p = engine.push(bars[t]);
        if (t >= i) out[t] = p ? p.held : 0;
      }
      i = j;
      blockStart = blockEnd;
    }
    return out;
  };
  methods['Compass, continuous memory'] = compass({ families: ['fixed'] });
  methods['Compass, chart sees 90 days'] = windowed(90, { families: ['fixed'] });
  methods['Compass, chart sees 30 days'] = windowed(30, { families: ['fixed'] });
  methods['Compass, chart sees 7 days'] = windowed(7, { families: ['fixed'] });
}
if (MODE === 'grid') {
  const fams = (process.env.FAMS ?? 'fixed').split('+') as GrowthOptions['families'];
  for (const memoryDays of [30, 90, 180, 365]) for (const eta of [0.5, 1, 2]) for (const band of [0.02, 0.05, 0.1]) {
    methods[`${fams!.join('+')} mem${memoryDays} eta${eta} band${band}`] = compass({ memoryDays, eta, band, ruleBand: band, families: fams });
  }
}

function seriesFor(sym: string): Series[] {
  const s = loadSeries(dir, sym, KIND);
  return s;
}

interface Row { method: string; symbol: string; window: string; s: Stats; regret: number }
const rows: Row[] = [];
const all = symbols(dir);
for (const sym of all) {
  for (const series of seriesFor(sym)) {
    const bars = KIND === 'time' ? coarsen(series.bars, 1) : series.bars;
    const bpd = KIND === 'time' ? 48 : 48;
    const oracle = { [TRAIN.name]: hindsightBest(bars, TRAIN, COST), [TEST.name]: hindsightBest(bars, TEST, COST) };
    for (const [name, method] of Object.entries(methods)) {
      const f = method(bars, bpd);
      const { logG, turn } = simulate(bars, f, COST);
      for (const w of [TRAIN, TEST]) {
        const s = stats(bars, f, logG, turn, w);
        if (s.years < 0.5) continue;
        rows.push({ method: name, symbol: series.symbol, window: w.name, s, regret: oracle[w.name].growth - s.growth });
      }
    }
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

for (const w of [TRAIN, TEST]) {
  console.log(`\n## ${w.name}  (${KIND} bars, cost ${COST * 1e4} bp per unit traded)`);
  console.log('| Method | Mean log growth/yr | Median | Mean regret vs best fixed | Median max DD | Median Sharpe | Mean PSR | Turnover/yr | Exposure | Beats B&H |');
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  const bh = new Map(rows.filter((r) => r.method === 'Buy & hold' && r.window === w.name).map((r) => [r.symbol, r.s.growth]));
  for (const name of Object.keys(methods)) {
    const rs = rows.filter((r) => r.method === name && r.window === w.name);
    if (!rs.length) continue;
    const beats = rs.filter((r) => r.s.growth > (bh.get(r.symbol) ?? Infinity)).length;
    console.log(`| ${name} | ${mean(rs.map((r) => r.s.growth)).toFixed(3)} | ${median(rs.map((r) => r.s.growth)).toFixed(3)} | ${mean(rs.map((r) => r.regret)).toFixed(3)} | ${pct(median(rs.map((r) => r.s.maxDD)))} | ${median(rs.map((r) => r.s.sharpe)).toFixed(2)} | ${mean(rs.map((r) => r.s.psr)).toFixed(2)} | ${mean(rs.map((r) => r.s.turnover)).toFixed(1)} | ${pct(mean(rs.map((r) => r.s.exposure)))} | ${beats}/${rs.length} |`);
  }
}

if (process.env.DUMP) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(process.env.DUMP, JSON.stringify(rows.map((r) => ({ method: r.method, symbol: r.symbol, window: r.window, regret: r.regret, ...r.s, dailyReturns: undefined }))));
}
