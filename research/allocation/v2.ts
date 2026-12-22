/**
 * Round 2: creative, adaptive sizing engines against the shipped Growth Compass and a fixed 50%.
 * Engines and their settings were written down before the test years were read (see README, round 2).
 * Every engine is executed the same way: it names a target share, and the account trades to it only
 * when the held share leaves the growth-optimal no-trade band for a 0.1% cost (Gerhold et al.).
 * Run: npx vite-node research/allocation/v2.ts -- <dataDir> [cost]
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { GrowthEngine, TempoCompass } from '../../src/domain/allocation';
import { psr, expectedMaxSharpe } from './metrics';

const dir = process.argv[2] ?? '/home/claude/data2';
const OUT = process.argv[4] ?? '/home/claude/research/v2_results.json';
const COST = Number(process.argv[3] ?? 0.001);
const DAY = 86_400_000;
const BPD = 48;
const TRAIN = { from: Date.UTC(2020, 2, 1), to: Date.UTC(2023, 0, 1), name: 'train' };
const TEST = { from: Date.UTC(2023, 0, 1), to: Date.UTC(2026, 11, 1), name: 'test' };
const FULL = { from: Date.UTC(2020, 2, 1), to: Date.UTC(2026, 11, 1), name: 'full' };

interface Bar { time: number; open: number; high: number; low: number; close: number; qv: number; minutes: number; tbq: number; trades: number }

function load(sym: string): Bar[][] {
  const text = gunzipSync(readFileSync(`${dir}/${sym}.dollar48f.csv.gz`)).toString().split('\n');
  const bars: Bar[] = [];
  for (let i = 1; i < text.length; i += 1) {
    const p = text[i].split(',');
    if (p.length < 10) continue;
    bars.push({ time: +p[0] + 60_000, open: +p[1], high: +p[2], low: +p[3], close: +p[4], qv: +p[5], minutes: +p[6], tbq: +p[8], trades: +p[9] });
  }
  const out: Bar[][] = [];
  let s = 0;
  for (let i = 1; i <= bars.length; i += 1) {
    if (i === bars.length || bars[i].time - bars[i - 1].time > 3 * DAY) {
      if (i - s > 500) out.push(bars.slice(s, i));
      s = i;
    }
  }
  return out;
}

// ── causal features ───────────────────────────────────────────────────

class EW {
  m = NaN;
  v = NaN;
  constructor(readonly a: number) {}
  push(x: number) {
    if (!Number.isFinite(x)) return;
    if (!Number.isFinite(this.m)) { this.m = x; this.v = 0; return; }
    const d = x - this.m;
    this.m += this.a * d;
    this.v = (1 - this.a) * (this.v + this.a * d * d);
  }
  z(x: number) { return this.v > 0 ? (x - this.m) / Math.sqrt(this.v) : 0; }
}
const clip = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const a500 = 1 - Math.pow(0.5, 1 / 500);

export interface Features {
  R: Float64Array; // simple return over bar t (from t-1)
  flow: Float64Array; // signed VPIN: EW(50) of taker imbalance, z-scored
  diverge: Float64Array; // CVD minus price over 50 bars, z
  tempo: Float64Array; // fill speed z (positive = faster than usual)
  whale: Float64Array; // log average trade size z
  sweep: Float64Array; // +1 swept lows and closed back above, -1 swept highs and closed back below
  absorb: Float64Array; // effort without result, signed by the flow
  trend: Float64Array; // price above its 16-day EMA in noise units
}

function features(bars: Bar[]): Features {
  const n = bars.length;
  const f: Features = {
    R: new Float64Array(n), flow: new Float64Array(n), diverge: new Float64Array(n), tempo: new Float64Array(n),
    whale: new Float64Array(n), sweep: new Float64Array(n), absorb: new Float64Array(n), trend: new Float64Array(n),
  };
  const a50 = 2 / 51;
  let vpin = 0;
  const zFlow = new EW(a500);
  const zDiv = new EW(a500);
  const zTempo = new EW(a500);
  const zWhale = new EW(a500);
  const zMove = new EW(a500);
  let cvd = 0;
  let px = 0;
  const imb: number[] = [];
  const ret: number[] = [];
  let vol = NaN;
  let ema = NaN;
  const aT = 2 / (16 * BPD + 1);
  const hi: number[] = [];
  const lo: number[] = [];
  for (let t = 0; t < n; t += 1) {
    const b = bars[t];
    const r = t ? Math.log(b.close / bars[t - 1].close) : 0;
    f.R[t] = t ? b.close / bars[t - 1].close - 1 : 0;
    vol = Number.isFinite(vol) ? vol + a500 * (r * r - vol) : Math.max(r * r, 1e-8);
    const I = b.qv > 0 ? clip((2 * b.tbq) / b.qv - 1, -1, 1) : 0;
    vpin += a50 * (I - vpin);
    zFlow.push(vpin);
    f.flow[t] = clip(zFlow.z(vpin), -3, 3);
    // 50-bar windows of imbalance and return, normalised, for the divergence.
    imb.push(I);
    ret.push(r);
    cvd += I;
    px += r;
    if (imb.length > 50) { cvd -= imb.shift()!; px -= ret.shift()!; }
    const div = cvd / Math.sqrt(50) - px / Math.sqrt(50 * Math.max(vol, 1e-10));
    zDiv.push(div);
    f.diverge[t] = clip(zDiv.z(div), -3, 3);
    const speed = -Math.log(Math.max(1, b.minutes));
    zTempo.push(speed);
    f.tempo[t] = clip(zTempo.z(speed), -3, 3);
    const size = Math.log(b.trades > 0 ? b.qv / b.trades : 1);
    zWhale.push(size);
    f.whale[t] = clip(zWhale.z(size), -3, 3);
    const move = Math.abs(r) / Math.sqrt(Math.max(vol, 1e-10));
    zMove.push(move);
    // Absorption: candle filled fast but price barely moved; the side that pushed is being absorbed.
    const effort = f.tempo[t] - clip(zMove.z(move), -3, 3);
    f.absorb[t] = effort > 1.5 ? -Math.sign(I) : 0;
    // Sweep against the last 50 candles' extremes (before this one).
    if (hi.length >= 50) {
      const H = Math.max(...hi);
      const L = Math.min(...lo);
      if (b.high > H && b.close < H) f.sweep[t] = -1;
      else if (b.low < L && b.close > L) f.sweep[t] = 1;
    }
    hi.push(b.high);
    lo.push(b.low);
    if (hi.length > 50) { hi.shift(); lo.shift(); }
    const lc = Math.log(b.close);
    ema = Number.isFinite(ema) ? ema + aT * (lc - ema) : lc;
    f.trend[t] = clip((lc - ema) / Math.sqrt(Math.max(vol, 1e-10) * 8 * BPD), -3, 3);
  }
  return f;
}

// ── building blocks ───────────────────────────────────────────────────

const GRID = Array.from({ length: 21 }, (_, k) => k / 20);
const rhoOf = (days: number) => (Number.isFinite(days) ? Math.pow(0.5, 1 / (days * BPD)) : 1);

/** Universal portfolio over fixed shares (Dirichlet-½ prior), with forgetting. */
class UP {
  score = new Float64Array(GRID.length);
  prior: Float64Array;
  constructor(readonly rho: number) {
    // Dirichlet(½,½) density on the grid, as Cover & Ordentlich use.
    this.prior = Float64Array.from(GRID, (b) => -0.5 * Math.log(Math.max(1e-3, b) * Math.max(1e-3, 1 - b)));
  }
  update(R: number) {
    for (let k = 0; k < GRID.length; k += 1) this.score[k] = this.rho * this.score[k] + Math.log(Math.max(1e-12, 1 + GRID[k] * R));
  }
  target() {
    let top = -Infinity;
    for (let k = 0; k < GRID.length; k += 1) top = Math.max(top, this.score[k] + this.prior[k]);
    let z = 0;
    let s = 0;
    for (let k = 0; k < GRID.length; k += 1) {
      const w = Math.exp(this.score[k] + this.prior[k] - top);
      z += w;
      s += w * GRID[k];
    }
    return s / z;
  }
}

/** Fixed-Share over experts that each name a share: tracks the best expert and can switch. */
class FixedShare {
  logw: Float64Array;
  constructor(readonly prior: number[], readonly alpha: number) {
    this.logw = Float64Array.from(prior, (p) => Math.log(p));
  }
  update(shares: number[], R: number) {
    let top = -Infinity;
    for (let i = 0; i < shares.length; i += 1) {
      this.logw[i] += Math.log(Math.max(1e-12, 1 + shares[i] * R));
      top = Math.max(top, this.logw[i]);
    }
    let z = 0;
    for (let i = 0; i < shares.length; i += 1) z += Math.exp(this.logw[i] - top);
    for (let i = 0; i < shares.length; i += 1) {
      const w = Math.exp(this.logw[i] - top) / z;
      this.logw[i] = Math.log((1 - this.alpha) * w + this.alpha * this.prior[i]);
    }
  }
  weights() {
    let top = -Infinity;
    for (const x of this.logw) top = Math.max(top, x);
    const w = Array.from(this.logw, (x) => Math.exp(x - top));
    const z = w.reduce((a, b) => a + b, 0);
    return w.map((x) => x / z);
  }
  /** Wealth factor of the mixture over this step (for a second-level mixture). */
  mixShare(shares: number[]) {
    return this.weights().reduce((a, w, i) => a + w * shares[i], 0);
  }
}

/** Causal tercile state of a series, with cut-offs from everything seen so far (sampled). */
function tercileStates(x: Float64Array, warm = 2000): Int8Array {
  const out = new Int8Array(x.length).fill(1);
  const seen: number[] = [];
  let lo = 0;
  let hi = 0;
  for (let t = 0; t < x.length; t += 1) {
    if (t >= warm) out[t] = x[t] < lo ? 0 : x[t] > hi ? 2 : 1;
    if (t % 4 === 0) seen.push(x[t]);
    if (t % 500 === 0 && seen.length > 50) {
      const s = [...seen].sort((a, b) => a - b);
      lo = s[Math.floor(s.length / 3)];
      hi = s[Math.floor((2 * s.length) / 3)];
    }
  }
  return out;
}

// ── engines: each returns a target share per bar, decided at the close of bar t ──

type Engine = (bars: Bar[], f: Features) => Float64Array;

const fixed = (b: number): Engine => (bars) => new Float64Array(bars.length).fill(b);

const compass: Engine = (bars) => {
  const e = new GrowthEngine({ barsPerDay: BPD, cost: COST, families: ['fixed'] });
  return Float64Array.from(bars, (b) => e.push(b)?.fraction ?? 0.5);
};

/** E1: Fixed-Share over universal portfolios of several memories plus fixed shares, anchored on 50%. */
function anchoredMixture(gate?: (t: number) => boolean): Engine {
  return (bars, f) => {
    const memories = [7, 30, 90, 365, Infinity];
    const ups = memories.map((d) => new UP(rhoOf(d)));
    const fixedShares = [0.25, 0.5, 0.75];
    const nExp = ups.length + fixedShares.length;
    const prior = new Array(nExp).fill(0.5 / (nExp - 1));
    prior[ups.length + 1] = 0.5; // fixed 50%
    const alphas = [1e-4, 1e-3, 1e-2];
    const fs = alphas.map((a) => new FixedShare(prior, a));
    const top = new FixedShare(alphas.map(() => 1 / alphas.length), 0);
    const out = new Float64Array(bars.length);
    let shares = [...ups.map((u) => u.target()), ...fixedShares];
    for (let t = 0; t < bars.length; t += 1) {
      const R = f.R[t];
      if (t) {
        const level = fs.map((m) => m.mixShare(shares));
        top.update(level, R);
        fs.forEach((m) => m.update(shares, R));
        ups.forEach((u) => u.update(R));
      }
      shares = [...ups.map((u) => u.target()), ...fixedShares];
      const level = fs.map((m) => m.mixShare(shares));
      const w = top.weights();
      const b = level.reduce((a, x, i) => a + w[i] * x, 0);
      out[t] = gate && !gate(t) ? 0.5 : b;
    }
    return out;
  };
}

/** E2/E3: Cover–Ordentlich side information: one universal portfolio per state. */
function stateUP(pick: (f: Features) => Float64Array): Engine {
  return (bars, f) => {
    const states = tercileStates(pick(f));
    const ups = [0, 1, 2].map(() => new UP(rhoOf(365)));
    const out = new Float64Array(bars.length);
    for (let t = 0; t < bars.length; t += 1) {
      if (t) ups[states[t - 1]].update(f.R[t]); // the state known when the share for bar t was set
      out[t] = ups[states[t]].target();
    }
    return out;
  };
}

/** E4: Online Newton Step on a linear policy around 50%, maximising log growth from all flow features. */
const onsPolicy: Engine = (bars, f) => onsMasked(bars, f, [1, 1, 1, 1, 1, 1, 1]);
function onsMasked(bars: Bar[], f: Features, mask: number[]): Float64Array {
  const d = 7;
  const theta = new Float64Array(d);
  // A⁻¹ kept directly with Sherman–Morrison; A₀ = I.
  const Ainv: number[][] = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => (i === j ? 1 : 0)));
  const out = new Float64Array(bars.length);
  const x = (t: number) => [f.flow[t], f.diverge[t], f.trend[t], f.tempo[t], f.whale[t], f.sweep[t] * 3, f.absorb[t] * 3].map((v, i) => (v / 3) * mask[i]);
  let prevX: number[] = new Array(d).fill(0);
  let prevB = 0.5;
  for (let t = 0; t < bars.length; t += 1) {
    if (t) {
      const R = f.R[t];
      const unclipped = 0.5 + prevX.reduce((a, v, i) => a + v * theta[i], 0);
      if (unclipped > 0 && unclipped < 1) {
        const g = prevX.map((v) => (-R * v) / (1 + prevB * R));
        const Ag = Ainv.map((row) => row.reduce((a, c, j) => a + c * g[j], 0));
        const gAg = g.reduce((a, v, i) => a + v * Ag[i], 0);
        for (let i = 0; i < d; i += 1) for (let j = 0; j < d; j += 1) Ainv[i][j] -= (Ag[i] * Ag[j]) / (1 + gAg);
        const step = Ainv.map((row) => row.reduce((a, c, j) => a + c * g[j], 0));
        for (let i = 0; i < d; i += 1) theta[i] = clip(theta[i] - step[i], -2, 2);
      }
    }
    prevX = x(t);
    prevB = clip(0.5 + prevX.reduce((a, v, i) => a + v * theta[i], 0), 0, 1);
    out[t] = prevB;
  }
  (globalThis as { lastTheta?: number[] }).lastTheta = Array.from(theta);
  return out;
}

/** E7: Bayes/Fixed-Share over interpretable "smart money" tilt experts: 50% ± 25% by one feature each. */
const tiltExperts: Engine = (bars, f) => {
  const feats: Array<(t: number) => number> = [
    (t) => Math.sign(f.flow[t]), (t) => Math.sign(f.diverge[t]), (t) => Math.sign(f.trend[t]),
    (t) => -Math.sign(f.tempo[t]), (t) => Math.sign(f.whale[t]) * Math.sign(f.flow[t]), (t) => f.sweep[t], (t) => f.absorb[t],
  ];
  const n = 1 + 2 * feats.length;
  const prior = new Array(n).fill(0.5 / (n - 1));
  prior[0] = 0.5;
  const fs = new FixedShare(prior, 1e-3);
  const out = new Float64Array(bars.length);
  const sharesAt = (t: number) => [0.5, ...feats.flatMap((g) => [clip(0.5 + 0.25 * g(t), 0, 1), clip(0.5 - 0.25 * g(t), 0, 1)])];
  let shares = sharesAt(0);
  for (let t = 0; t < bars.length; t += 1) {
    if (t) fs.update(shares, f.R[t]);
    shares = sharesAt(t);
    out[t] = fs.mixShare(shares);
  }
  return out;
};

/** X1: Crash guard. Hold 50% for the rebalancing premium; step down only when the 7-day and 90-day
 * universal portfolios both say the market is bleeding (both below 30%), and come back as they recover. */
const crashGuard: Engine = (bars, f) => {
  const fast = new UP(rhoOf(7));
  const slow = new UP(rhoOf(90));
  const out = new Float64Array(bars.length);
  for (let t = 0; t < bars.length; t += 1) {
    if (t) { fast.update(f.R[t]); slow.update(f.R[t]); }
    const a = fast.target();
    const b = slow.target();
    const g = Math.min(a, b);
    out[t] = g >= 0.3 ? 0.5 : (0.5 * g) / 0.3;
  }
  return out;
};

/** E6-style: the anchored mixture, but only when flow says the market is not random (|flow| or |diverge| > 1.5). */
const gatedMixture = (f0: { f?: Features }) => anchoredMixture((t) => !!f0.f && (Math.abs(f0.f.flow[t]) > 1.5 || Math.abs(f0.f.diverge[t]) > 1.5));

// ── execution and scoring ─────────────────────────────────────────────

const bandAt = (b: number) => Math.max(0.01, Math.cbrt(0.75 * b * b * (1 - b) * (1 - b)) * Math.cbrt(COST));

function run(bars: Bar[], target: Float64Array) {
  const n = bars.length;
  const logG = new Float64Array(n);
  const held = new Float64Array(n);
  let h = 0;
  for (let t = 0; t < n; t += 1) {
    if (t) {
      const R = bars[t].close / bars[t - 1].close - 1;
      logG[t] += Math.log(Math.max(1e-12, 1 + h * R));
      h = (h * (1 + R)) / (1 + h * R);
    }
    const tg = clip(Number.isFinite(target[t]) ? target[t] : 0, 0, 1);
    if (Math.abs(tg - h) > bandAt(tg)) {
      // Trade to the near edge of the band, as the growth-optimal policy does.
      const edge = tg + Math.sign(h - tg) * bandAt(tg);
      const to = Math.abs(tg - h) > 3 * bandAt(tg) ? tg : edge;
      logG[t] += Math.log(1 - COST * Math.abs(to - h));
      h = to;
    }
    held[t] = h;
  }
  return { logG, held };
}

function windowStats(bars: Bar[], logG: Float64Array, held: Float64Array, w: { from: number; to: number }) {
  let L = 0;
  let peak = 0;
  let dd = 0;
  let ex = 0;
  let cnt = 0;
  let t0 = -1;
  let t1 = -1;
  const daily: number[] = [];
  let day = -1;
  let dl = 0;
  for (let t = 1; t < bars.length; t += 1) {
    if (bars[t].time < w.from || bars[t].time >= w.to) continue;
    if (t0 < 0) t0 = t;
    t1 = t;
    L += logG[t];
    peak = Math.max(peak, L);
    dd = Math.max(dd, 1 - Math.exp(L - peak));
    ex += held[t - 1];
    cnt += 1;
    const d = Math.floor(bars[t].time / DAY);
    if (d !== day) { if (day >= 0) daily.push(Math.exp(dl) - 1); dl = 0; day = d; }
    dl += logG[t];
  }
  if (t0 < 0 || cnt < 1000) return undefined;
  const years = (bars[t1].time - bars[t0].time) / DAY / 365.25;
  return { growth: L / years, dd, exposure: ex / cnt, daily, years };
}

function smooth(x: Float64Array, days: number): Float64Array {
  const a = 2 / (days * BPD + 1);
  const out = new Float64Array(x.length);
  let m = 0;
  for (let t = 0; t < x.length; t += 1) { m += a * (x[t] - m); out[t] = m; }
  return out;
}

/** Post-hoc repairs (written after seeing E3/E4 fail; counted as extra trials): states and features
 * smoothed over a day so the policy can't flip every candle. */
const onsSmoothMasked = (mask: number[]): Engine => (bars, f) => {
  const g: Features = { ...f, flow: smooth(f.flow, 1), diverge: smooth(f.diverge, 1), trend: f.trend, tempo: smooth(f.tempo, 1), whale: smooth(f.whale, 1), sweep: smooth(f.sweep, 1), absorb: smooth(f.absorb, 1) };
  return smooth(onsMasked(bars, g, mask), 1);
};
const onsSmooth = onsSmoothMasked([1, 1, 1, 1, 1, 1, 1]);

const shared: { f?: Features } = {};
const ABLATION = process.env.ABLATION === '1';
const THETA = process.env.THETA === '1';
const FRESH = process.env.FRESH === '1';
const SHIP = process.env.SHIP === '1';
const FLOW = process.env.FLOW === '1';
const tempoShipped = (prior: number, lookbackDays = Infinity): Engine => (bars) => {
  const out = new Float64Array(bars.length).fill(0.5);
  const runFrom = (k: number, i: number, j: number) => {
    const e = new TempoCompass({ barsPerDay: BPD, cost: COST, prior });
    for (let t = k; t < j; t += 1) {
      const p = e.push({ ...bars[t], minutes: bars[t].minutes });
      if (t >= i) out[t] = p ? p.fraction : 0.5;
    }
  };
  if (!Number.isFinite(lookbackDays)) { runFrom(0, 0, bars.length); return out; }
  // What the chart sees: only the last N days, recomputed every 3 days.
  let i = 0;
  while (i < bars.length) {
    const end = bars[i].time + 3 * DAY;
    let j = i;
    while (j < bars.length && bars[j].time < end) j += 1;
    let k = i;
    while (k > 0 && bars[k - 1].time >= bars[i].time - lookbackDays * DAY) k -= 1;
    runFrom(k, i, j);
    i = j;
  }
  return out;
};
const engines: Record<string, Engine> = FLOW ? {
  // Round 3 (Dec 22): does buy/sell flow add to tempo? Divergence = taker flow minus price over 50 candles.
  'Fixed 50%': fixed(0.5),
  'Tempo Compass (shipped)': tempoShipped(0.45),
  'E4s tempo only': onsSmoothMasked([0, 0, 0, 1, 0, 0, 0]),
  'E4s tempo + divergence': onsSmoothMasked([0, 1, 0, 1, 0, 0, 0]),
  'E4s tempo + flow + divergence': onsSmoothMasked([1, 1, 0, 1, 0, 0, 0]),
} : SHIP ? {
  'Fixed 50%': fixed(0.5),
  'Growth Compass (shipped)': compass,
  'Tempo Compass, no prior': tempoShipped(0),
  'Tempo Compass, prior 0.45': tempoShipped(0.45),
  'Tempo Compass, chart sees 90 days': tempoShipped(0.45, 90),
  'Tempo Compass, chart sees 30 days': tempoShipped(0.45, 30),
  'Tempo Compass, chart sees 7 days': tempoShipped(0.45, 7),
} : FRESH ? {
  'Buy & hold': fixed(1),
  'Fixed 50%': fixed(0.5),
  'Growth Compass (shipped)': compass,
  'E1 Anchored timescale mixture': anchoredMixture(),
  'X1 Crash guard': crashGuard,
  'E4s all features': onsSmooth,
  'E4s tempo only': onsSmoothMasked([0, 0, 0, 1, 0, 0, 0]),
  'E4s liquidity only (flow, CVD divergence, whale, sweep, absorption)': onsSmoothMasked([1, 1, 0, 0, 1, 1, 1]),
  'E4s without trend': onsSmoothMasked([1, 1, 0, 1, 1, 1, 1]),
} : ABLATION ? {
  'Fixed 50%': fixed(0.5),
  'E4s all features': onsSmooth,
  'E4s liquidity only (flow, CVD divergence, whale, sweep, absorption)': onsSmoothMasked([1, 1, 0, 0, 1, 1, 1]),
  'E4s without trend': onsSmoothMasked([1, 1, 0, 1, 1, 1, 1]),
  'E4s trend only': onsSmoothMasked([0, 0, 1, 0, 0, 0, 0]),
  'E4s flow + divergence only': onsSmoothMasked([1, 1, 0, 0, 0, 0, 0]),
  'E4s sweep + absorption only': onsSmoothMasked([0, 0, 0, 0, 0, 1, 1]),
  'E4s whale only': onsSmoothMasked([0, 0, 0, 0, 1, 0, 0]),
  'E4s tempo only': onsSmoothMasked([0, 0, 0, 1, 0, 0, 0]),
} : {
  'Buy & hold': fixed(1),
  'Fixed 50%': fixed(0.5),
  'Growth Compass (shipped)': compass,
  'E1 Anchored timescale mixture': anchoredMixture(),
  'E2 Flow-state universal portfolio': stateUP((f) => f.flow),
  'E3 Tempo-state universal portfolio': stateUP((f) => f.tempo),
  'E4 ONS flow policy': onsPolicy,
  'E6 Flow-gated mixture': gatedMixture(shared),
  'E7 Smart-money tilt experts': tiltExperts,
  'X1 Crash guard': crashGuard,
  'E3h Tempo-state, smoothed (post-hoc)': stateUP((f) => smooth(f.tempo, 1)),
  'E4s ONS, smoothed (post-hoc)': onsSmooth,
};

interface Row { engine: string; symbol: string; window: string; growth: number; dd: number; exposure: number; daily: number[]; years: number }
const rows: Row[] = [];
if (THETA) {
  for (const sym of readdirSync(dir).filter((x) => x.endsWith('.dollar48f.csv.gz')).map((x) => x.replace('.dollar48f.csv.gz', '')).sort()) {
    for (const bars of load(sym)) {
      const f = features(bars);
      const cut = bars.findIndex((b) => b.time >= TRAIN.to);
      const part = cut > 0 ? bars.slice(0, cut) : bars;
      const g = features(part);
      onsSmoothMasked([0, 0, 0, 1, 0, 0, 0])(part, g);
      const th = (globalThis as { lastTheta?: number[] }).lastTheta![3];
      onsSmoothMasked([0, 0, 0, 1, 0, 0, 0])(bars, f);
      const thAll = (globalThis as { lastTheta?: number[] }).lastTheta![3];
      console.log(sym, 'theta(train end)', th.toFixed(3), 'theta(end)', thAll.toFixed(3));
    }
  }
  process.exit(0);
}
const syms = readdirSync(dir).filter((x) => x.endsWith('.dollar48f.csv.gz')).map((x) => x.replace('.dollar48f.csv.gz', '')).sort();
for (const sym of syms) {
  load(sym).forEach((bars, k) => {
    const f = features(bars);
    shared.f = f;
    for (const [name, engine] of Object.entries(engines)) {
      const target = engine(bars, f);
      const { logG, held } = run(bars, target);
      for (const w of [TRAIN, TEST, FULL]) {
        const s = windowStats(bars, logG, held, w);
        if (s) rows.push({ engine: name, symbol: k ? `${sym}#${k + 1}` : sym, window: w.name, ...s });
      }
    }
  });
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const sharpe = (xs: number[]) => { const m = mean(xs); const sd = Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); return sd > 0 ? m / sd : 0; };
const results: Record<string, unknown> = {};
for (const w of [TRAIN, TEST, FULL]) {
  console.log(`\n## ${w.name} (cost ${COST * 1e4} bp, every engine through the same no-trade band)`);
  console.log('| Engine | Mean log growth/yr | Median | vs fixed 50%: mean diff (t) | wins vs 50% | Median max DD | Avg share |');
  console.log('|---|---|---|---|---|---|---|');
  const base = new Map(rows.filter((r) => r.engine === 'Fixed 50%' && r.window === w.name).map((r) => [r.symbol, r.growth]));
  for (const name of Object.keys(engines)) {
    const rs = rows.filter((r) => r.engine === name && r.window === w.name);
    const diffs = rs.map((r) => r.growth - (base.get(r.symbol) ?? NaN)).filter(Number.isFinite);
    const md = mean(diffs);
    const sd = Math.sqrt(mean(diffs.map((x) => (x - md) ** 2)));
    const tstat = sd > 0 ? md / (sd / Math.sqrt(diffs.length)) : 0;
    const wins = diffs.filter((x) => x > 0).length;
    console.log(`| ${name} | ${mean(rs.map((r) => r.growth)).toFixed(3)} | ${median(rs.map((r) => r.growth)).toFixed(3)} | ${md.toFixed(3)} (${tstat.toFixed(1)}) | ${wins}/${diffs.length} | ${(median(rs.map((r) => r.dd)) * 100).toFixed(0)}% | ${(mean(rs.map((r) => r.exposure)) * 100).toFixed(0)}% |`);
    results[`${w.name}:${name}`] = { growth: mean(rs.map((r) => r.growth)), median: median(rs.map((r) => r.growth)), diff: md, t: tstat, wins, n: diffs.length };
  }
}
// Pooled equal-money book per engine (test) for PSR/DSR, counting every engine as a trial.
const pooled = (name: string) => {
  const byDay = new Map<number, number[]>();
  rows.filter((r) => r.engine === name && r.window === 'test').forEach((r) => r.daily.forEach((x, i) => (byDay.get(i) ?? byDay.set(i, []).get(i)!).push(x)));
  return [...byDay.values()].map((xs) => mean(xs));
};
const sane = Object.keys(engines).filter((n) => sharpe(pooled(n)) > -0.05);
const srs = sane.map((n) => sharpe(pooled(n)));
const V = mean(srs.map((s) => (s - mean(srs)) ** 2));
const sr0 = expectedMaxSharpe(Object.keys(engines).length + 90, Math.max(V, 1e-8));
console.log('\n## Pooled test book (equal money in every market)');
console.log('| Engine | Sharpe/yr | PSR | DSR |');
console.log('|---|---|---|---|');
for (const name of Object.keys(engines)) {
  const xs = pooled(name);
  console.log(`| ${name} | ${(sharpe(xs) * Math.sqrt(365.25)).toFixed(2)} | ${psr(xs).toFixed(2)} | ${psr(xs, sr0).toFixed(2)} |`);
}
writeFileSync(OUT, JSON.stringify(results, null, 1));
