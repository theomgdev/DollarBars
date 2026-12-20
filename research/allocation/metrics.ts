/** Account simulation and statistics shared by the single- and multi-market studies. */
import type { PriceBar } from '../../src/domain/allocation';

const DAY = 86_400_000;
const YEAR_DAYS = 365.25;

export interface Window { from: number; to: number; name: string }

export interface Stats {
  years: number;
  growth: number; // annual log growth
  cagr: number;
  maxDD: number;
  vol: number; // annual, from daily equity
  sharpe: number; // annual, from daily equity
  psr: number; // probabilistic Sharpe ratio vs 0 (daily)
  turnover: number; // per year, in units of equity
  exposure: number; // average fraction held
  dailyReturns: number[];
}

/** Normal CDF (Abramowitz–Stegun). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
export function normInv(p: number): number {
  // Acklam's approximation.
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = p < 0.5 ? p : 1 - p;
  let x: number;
  if (q < 0.02425) {
    const r = Math.sqrt(-2 * Math.log(q));
    x = (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1);
  } else {
    const r = q - 0.5;
    const s = r * r;
    x = ((((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r) / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1);
    return p < 0.5 ? x : -x;
  }
  return p < 0.5 ? x : -x;
}

function moments(xs: number[]) {
  const n = xs.length;
  const m = xs.reduce((a, b) => a + b, 0) / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const x of xs) {
    const d = x - m;
    m2 += d * d;
    m3 += d * d * d;
    m4 += d * d * d * d;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  const sd = Math.sqrt(m2);
  return { n, mean: m, sd, skew: sd > 0 ? m3 / sd ** 3 : 0, kurt: sd > 0 ? m4 / sd ** 4 : 3 };
}

/** Bailey & López de Prado (2012): P(true Sharpe > sr0) given the observed (per-period) Sharpe. */
export function psr(xs: number[], sr0 = 0): number {
  const { n, mean, sd, skew, kurt } = moments(xs);
  if (!(sd > 0) || n < 10) return NaN;
  const sr = mean / sd;
  const den = Math.sqrt(Math.max(1e-12, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return normCdf(((sr - sr0) * Math.sqrt(n - 1)) / den);
}

/** Expected maximum Sharpe of N unskilled trials with variance V of Sharpe estimates (DSR's SR0). */
export function expectedMaxSharpe(trials: number, variance: number): number {
  const g = 0.5772156649;
  return Math.sqrt(variance) * ((1 - g) * normInv(1 - 1 / trials) + g * normInv(1 - 1 / (trials * Math.E)));
}

/**
 * Follows the fractions f[t] (held from close t to close t+1), paying `cost` per unit traded.
 * Returns per-bar log growth and turnover.
 */
export function simulate(bars: PriceBar[], f: ArrayLike<number>, cost: number) {
  const n = bars.length;
  const logG = new Float64Array(n); // growth earned over bar t (from t-1 to t)
  const turn = new Float64Array(n);
  let held = 0;
  for (let t = 0; t < n; t += 1) {
    if (t > 0) {
      const R = bars[t].close / bars[t - 1].close - 1;
      logG[t] += Math.log(Math.max(1e-12, 1 + held * R));
      held = (held * (1 + R)) / (1 + held * R);
    }
    const target = Number.isFinite(f[t]) ? f[t] : 0;
    const dw = Math.abs(target - held);
    if (dw > 1e-9) {
      turn[t] = dw;
      logG[t] += Math.log(Math.max(1e-12, 1 - cost * dw));
      held = target;
    }
  }
  return { logG, turn };
}

export function stats(bars: PriceBar[], f: ArrayLike<number>, logG: Float64Array, turn: Float64Array, w: Window): Stats {
  let i0 = bars.findIndex((b) => b.time >= w.from);
  if (i0 < 0) i0 = bars.length;
  let i1 = i0;
  while (i1 < bars.length && bars[i1].time < w.to) i1 += 1;
  if (i1 - i0 < 50) return { years: 0, growth: NaN, cagr: NaN, maxDD: NaN, vol: NaN, sharpe: NaN, psr: NaN, turnover: NaN, exposure: NaN, dailyReturns: [] };
  const years = (bars[i1 - 1].time - bars[i0].time) / DAY / YEAR_DAYS;
  let L = 0;
  let peak = 0;
  let maxDD = 0;
  let to = 0;
  let ex = 0;
  const daily: number[] = [];
  let dayLog = 0;
  let day = Math.floor(bars[i0].time / DAY);
  for (let t = i0 + 1; t < i1; t += 1) {
    L += logG[t];
    peak = Math.max(peak, L);
    maxDD = Math.max(maxDD, 1 - Math.exp(L - peak));
    to += turn[t];
    ex += Number.isFinite(f[t - 1]) ? f[t - 1] : 0;
    const d = Math.floor(bars[t].time / DAY);
    if (d !== day) {
      daily.push(Math.exp(dayLog) - 1);
      dayLog = 0;
      day = d;
    }
    dayLog += logG[t];
  }
  const growth = L / years;
  const m = daily.length > 2 ? moments(daily) : { mean: 0, sd: 0 };
  return {
    years,
    growth,
    cagr: Math.exp(growth) - 1,
    maxDD,
    vol: m.sd * Math.sqrt(YEAR_DAYS),
    sharpe: m.sd > 0 ? (m.mean / m.sd) * Math.sqrt(YEAR_DAYS) : 0,
    psr: psr(daily),
    turnover: to / years,
    exposure: ex / Math.max(1, i1 - i0 - 1),
    dailyReturns: daily,
  };
}

/** Best constant fraction in hindsight over a window (grid, with rebalancing costs). */
export function hindsightBest(bars: PriceBar[], w: Window, cost: number, maxFraction = 1) {
  let best = { f: 0, growth: 0 };
  for (let k = 0; k <= 20; k += 1) {
    const fr = (k / 20) * maxFraction;
    const f = new Float64Array(bars.length).fill(fr);
    const { logG, turn } = simulate(bars, f, cost);
    const s = stats(bars, f, logG, turn, w);
    if (k === 0 || s.growth > best.growth) best = { f: fr, growth: s.growth };
  }
  return best;
}
