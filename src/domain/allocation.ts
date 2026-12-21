/**
 * Growth Compass: how much of your money to hold in a market for the best long-run growth.
 *
 * The long-run growth of a strategy that keeps a fraction f of its equity in a market is the
 * average of log(1 + f·R) over the market's returns R. The f that maximises it is the Kelly
 * fraction. Its textbook form, f = μ/σ², is right but useless as it stands: the drift μ cannot be
 * estimated well from a few months of prices, and betting a wrong f is costly (twice the true
 * Kelly fraction grows at zero, more than that loses).
 *
 * So Growth Compass never trusts one estimate. It runs a field of sizing rules side by side,
 * each holding its own fraction on the same candles and paying the same costs. The shipped field
 * is the fixed fractions 0%, 10% … 100% (constant-rebalanced portfolios). Trend followers, calm
 * (volatility-managed) holdings and plug-in Kelly bets are here too, as `families`, because the
 * study in research/allocation compared them: they lost out of sample once costs were paid.
 * Every rule keeps its log-wealth net of costs, with old candles slowly forgotten. The fraction
 * shown is the average of the rules' fractions, weighted by exp(log-wealth): Cover's universal
 * portfolio over a field of rules. Played this way, its wealth equals the prior-weighted average
 * of the rules' wealths, so in hindsight it trails the best rule by at most log(1/prior) — the
 * guarantee behind "universal" portfolios — and it never needs to know μ.
 *
 * Why this suits dollar candles: on a time clock a quiet night and a crash each count as one
 * step, so a rule's score is dominated by a few violent candles. On a dollar clock each candle
 * holds the same money, returns are closer to identically distributed, and the rules are scored
 * on comparable steps. Horizons are given in days and converted with the chart's own candles per
 * day, so the reading barely moves when you change the candle size.
 *
 * Everything here is causal: the fraction for candle t uses candles up to and including t, and
 * is meant to be held over candle t + 1.
 */

export interface PriceBar {
  /** Close time, ms. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface GrowthOptions {
  /** Candles per day on this chart. Horizons below are in days. */
  barsPerDay: number;
  /** Most of your equity to place, 1 = 100% (no leverage). */
  maxFraction?: number;
  /** Cost per unit of equity traded, 0.001 = 0.1% (fee plus slippage). */
  cost?: number;
  /** Days over which a rule's past wealth fades to half its weight. */
  memoryDays?: number;
  /** Learning rate of the mixture: 1 = Bayes. Below 1 is more cautious. */
  eta?: number;
  /** Fraction change smaller than this is not traded (no-trade band). */
  band?: number;
  /** Which rule families to include (for research comparisons). */
  families?: Array<'fixed' | 'trend' | 'kelly' | 'calm'>;
  /** A rule only trades when its target moves more than this (keeps rules from paying for noise). */
  ruleBand?: number;
  /** Extra prior weight on the fixed fractions (1 = all rules equal). */
  fixedPrior?: number;
  /** Prior weights of the 11 fixed fractions 0%..100% (research option; default flat). */
  fixedShape?: number[];
}

export interface GrowthPoint {
  /** Recommended fraction of equity after this candle, held to the next one. */
  fraction: number;
  /** Fraction after the no-trade band: what a cost-aware account would actually hold. */
  held: number;
  /** Disagreement among the rules (weighted standard deviation of their fractions). */
  spread: number;
  /** The fixed fraction that grew most over the memory window, in hindsight. */
  bestFixed: number;
  /** The leading rule's share of the weight, 0..1. */
  confidence: number;
  /** Name of the leading rule. */
  leader: string;
  /** Volatility per candle (standard deviation of log returns). */
  vol: number;
  /** Trend strength in noise units, about -2..2. */
  trend: number;
  /** Expected log growth per day of the recommended fraction, as the rules' wealth implies. */
  edgePerDay: number;
}

export interface Rule {
  name: string;
  family: 'fixed' | 'trend' | 'kelly' | 'calm';
  /** Target fraction given the engine's current features. */
  target: (s: Features) => number;
}

export interface Features {
  /** Variance per candle of log returns (blended close-to-close and range estimate). */
  v: number;
  /** Long-run variance per candle. */
  vLong: number;
  /** Price distance above its EMA, in noise units, per horizon. */
  z: number[];
  /** Drift per candle (arithmetic) per horizon. */
  drift: number[];
}

const LN2 = Math.LN2;
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const decay = (halfLifeBars: number) => Math.pow(0.5, 1 / Math.max(1, halfLifeBars));

/** Trend horizons in days. */
export const TREND_DAYS = [1, 4, 16, 64];

export function defaultRules(maxFraction = 1, families: GrowthOptions['families'] = ['fixed', 'trend', 'kelly']): Rule[] {
  const rules: Rule[] = [];
  const fam = new Set(families);
  if (fam.has('fixed')) {
    for (let k = 0; k <= 10; k += 1) {
      const f = (k / 10) * maxFraction;
      rules.push({ name: `Hold ${Math.round(f * 100)}%`, family: 'fixed', target: () => f });
    }
  }
  if (fam.has('trend')) {
    TREND_DAYS.forEach((days, h) => {
      if (days < 4) return;
      for (const gain of [0.5, 1, 2]) {
        rules.push({
          name: `Trend ${days}d ×${gain}`,
          family: 'trend',
          target: (s) => clamp(gain * Math.tanh(s.z[h]) * maxFraction, 0, maxFraction),
        });
      }
      // Trend sized by inverse volatility: calm uptrends get more, wild ones less.
      rules.push({
        name: `Calm trend ${days}d`,
        family: 'trend',
        target: (s) => clamp(Math.tanh(s.z[h]) * Math.sqrt(s.vLong / Math.max(s.v, 1e-12)) * maxFraction, 0, maxFraction),
      });
    });
  }
  if (fam.has('calm')) {
    // Volatility-managed holdings (Moreira & Muir): a fixed fraction scaled by long-run over current variance.
    for (const base of [0.25, 0.5, 0.75, 1]) {
      rules.push({
        name: `Calm ${Math.round(base * 100)}%`,
        family: 'calm',
        target: (s) => clamp((base * s.vLong) / Math.max(s.v, 1e-12), 0, maxFraction) * (maxFraction > 0 ? 1 : 0),
      });
    }
  }
  if (fam.has('kelly')) {
    TREND_DAYS.forEach((days, h) => {
      if (days < 4) return;
      for (const kappa of [0.25, 0.5]) {
        rules.push({
          name: `Kelly ${days}d ×${kappa}`,
          family: 'kelly',
          target: (s) => clamp((kappa * s.drift[h]) / Math.max(s.v, 1e-12), 0, maxFraction),
        });
      }
    });
  }
  return rules;
}

/**
 * Streaming engine: feed candles oldest first with `push`; it returns the reading after each.
 * Kept as a class so the backtest harness, the chart and scripts share exactly one implementation.
 */
export class GrowthEngine {
  readonly rules: Rule[];
  private readonly cost: number;
  private readonly rho: number;
  private readonly eta: number;
  private readonly band: number;
  private readonly ruleBand: number;
  private readonly maxFraction: number;
  private readonly logPrior: number[];
  private readonly score: Float64Array;
  private readonly fixedScore: Float64Array;
  private readonly held: Float64Array;
  private prevClose = NaN;
  private v = NaN;
  private vLong = NaN;
  private readonly aV: number;
  private readonly aLong: number;
  private readonly emaLog: number[];
  private readonly aTrend: number[];
  private readonly trendDays: number[];
  private readonly drift: number[];
  private count = 0;
  private heldFraction = 0;
  private lastFraction = 0;
  private readonly warmup: number;
  private readonly barsPerDay: number;
  /** Discounted sum of log growth of the mixture itself, and its weight sum, for edgePerDay. */
  private mixLog = 0;
  private mixW = 0;

  constructor(options: GrowthOptions, rules?: Rule[]) {
    const bpd = Math.max(0.05, options.barsPerDay);
    this.barsPerDay = bpd;
    this.maxFraction = options.maxFraction ?? 1;
    this.rules = rules ?? defaultRules(this.maxFraction, options.families);
    this.cost = options.cost ?? 0.001;
    this.rho = decay((options.memoryDays ?? 90) * bpd);
    this.eta = options.eta ?? 1;
    this.band = options.band ?? 0.05;
    this.ruleBand = options.ruleBand ?? 0.05;
    const n = this.rules.length;
    const fp = options.fixedPrior ?? 1;
    let fixedIndex = 0;
    const raw = this.rules.map((rule) => (rule.family === 'fixed' ? fp * (options.fixedShape?.[fixedIndex++] ?? 1) : 1));
    const total = raw.reduce((a, b) => a + b, 0);
    this.logPrior = raw.map((x) => Math.log(x / total));
    this.score = new Float64Array(n);
    this.fixedScore = new Float64Array(11);
    this.held = new Float64Array(n);
    this.aV = 1 - decay(2 * bpd);
    this.aLong = 1 - decay(60 * bpd);
    this.trendDays = TREND_DAYS;
    this.aTrend = TREND_DAYS.map((d) => 2 / (d * bpd + 1));
    this.emaLog = TREND_DAYS.map(() => NaN);
    this.drift = TREND_DAYS.map(() => 0);
    this.warmup = Math.max(10, Math.min(100, Math.round(2 * bpd)));
  }

  /** The fraction actually held after the band (what an account following it would hold). */
  get position(): number {
    return this.heldFraction;
  }

  push(bar: PriceBar): GrowthPoint | undefined {
    const { close, high, low } = bar;
    if (!(close > 0)) return undefined;
    const first = !Number.isFinite(this.prevClose);
    const R = first ? 0 : close / this.prevClose - 1;
    const r = first ? 0 : Math.log(close / this.prevClose);
    this.prevClose = close;

    // ── score every rule on this candle with the fraction it held into it ──
    if (!first && this.count >= this.warmup) {
      let mixGrowth = 0;
      const f0 = this.lastFraction;
      mixGrowth = Math.log(Math.max(1e-12, 1 + f0 * R));
      for (let i = 0; i < this.rules.length; i += 1) {
        const f = this.held[i];
        this.score[i] = this.rho * this.score[i] + Math.log(Math.max(1e-12, 1 + f * R));
        // Weight drifts with the price; rebalancing back is paid when the rule trades next.
        this.held[i] = (f * (1 + R)) / (1 + f * R);
      }
      for (let k = 0; k <= 10; k += 1) {
        const f = (k / 10) * this.maxFraction;
        this.fixedScore[k] = this.rho * this.fixedScore[k] + Math.log(Math.max(1e-12, 1 + f * R));
      }
      this.mixLog = this.rho * this.mixLog + mixGrowth;
      this.mixW = this.rho * this.mixW + 1;
      // The held position drifts too.
      this.heldFraction = (this.heldFraction * (1 + R)) / (1 + this.heldFraction * R);
    }

    // ── features ──
    const range = high > 0 && low > 0 && high >= low ? Math.log(high / low) : 0;
    const park = (range * range) / (4 * LN2);
    const q = first ? park : 0.5 * r * r + 0.5 * park;
    if (!Number.isFinite(this.v)) {
      this.v = Math.max(q, 1e-10);
      this.vLong = this.v;
    } else {
      this.v += this.aV * (q - this.v);
      this.vLong += this.aLong * (q - this.vLong);
    }
    const lc = Math.log(close);
    const z: number[] = [];
    for (let h = 0; h < this.trendDays.length; h += 1) {
      if (!Number.isFinite(this.emaLog[h])) this.emaLog[h] = lc;
      else this.emaLog[h] += this.aTrend[h] * (lc - this.emaLog[h]);
      const n = this.trendDays[h] * this.barsPerDay;
      // Under a random walk, price minus its EMA has variance ≈ v·n/2.
      z.push((lc - this.emaLog[h]) / Math.sqrt(Math.max(this.v, 1e-12) * Math.max(1, n / 2)));
      if (!first) this.drift[h] += this.aTrend[h] * (R - this.drift[h]);
    }
    this.count += 1;
    if (this.count < this.warmup) return undefined;

    // ── each rule picks its target; the mixture averages them by exp(η·log-wealth) ──
    const features: Features = { v: this.v, vLong: this.vLong, z, drift: this.drift };
    let top = -Infinity;
    const logits = new Float64Array(this.rules.length);
    for (let i = 0; i < this.rules.length; i += 1) {
      logits[i] = this.logPrior[i] + this.eta * this.score[i];
      if (logits[i] > top) top = logits[i];
    }
    let wSum = 0;
    let fSum = 0;
    let f2Sum = 0;
    let lead = 0;
    let leadW = 0;
    const targets = new Float64Array(this.rules.length);
    for (let i = 0; i < this.rules.length; i += 1) {
      const t = this.rules[i].target(features);
      const want = Number.isFinite(t) ? clamp(t, 0, this.maxFraction) : 0;
      // Every rule holds inside its band, as a cost-aware account would.
      targets[i] = Math.abs(want - this.held[i]) > this.ruleBand || want === 0 ? want : this.held[i];
      const w = Math.exp(logits[i] - top);
      wSum += w;
      fSum += w * targets[i];
      f2Sum += w * targets[i] * targets[i];
      if (w > leadW) {
        leadW = w;
        lead = i;
      }
    }
    const fraction = fSum / wSum;
    const spread = Math.sqrt(Math.max(0, f2Sum / wSum - fraction * fraction));

    // Rules pay to move from their drifted weight to their new target.
    for (let i = 0; i < this.rules.length; i += 1) {
      const turnover = Math.abs(targets[i] - this.held[i]);
      this.score[i] += Math.log(Math.max(1e-12, 1 - this.cost * turnover));
      this.held[i] = targets[i];
    }

    // No-trade band around the held position.
    if (Math.abs(fraction - this.heldFraction) > this.band || (fraction === 0 && this.heldFraction !== 0 && this.heldFraction < this.band)) {
      this.heldFraction = fraction;
    }
    this.lastFraction = fraction;

    let bestK = 0;
    for (let k = 1; k <= 10; k += 1) if (this.fixedScore[k] > this.fixedScore[bestK]) bestK = k;

    return {
      fraction,
      held: this.heldFraction,
      spread,
      bestFixed: (bestK / 10) * this.maxFraction,
      confidence: leadW / wSum,
      leader: this.rules[lead].name,
      vol: Math.sqrt(this.v),
      trend: z[2] ?? z[0],
      edgePerDay: this.mixW > 0 ? (this.mixLog / this.mixW) * this.barsPerDay : 0,
    };
  }
}

/** Candles per day of a series, from its first and last close times. */
export function barsPerDay(bars: readonly PriceBar[]): number {
  if (bars.length < 2) return 24;
  const span = bars[bars.length - 1].time - bars[0].time;
  return span > 0 ? ((bars.length - 1) * 86_400_000) / span : 24;
}

/** Runs the engine over a whole series. Undefined entries are the warm-up. */
export function growthCompass(bars: readonly PriceBar[], options: Partial<GrowthOptions> = {}): Array<GrowthPoint | undefined> {
  const engine = new GrowthEngine({ barsPerDay: options.barsPerDay ?? barsPerDay(bars), ...options });
  return bars.map((bar) => engine.push(bar));
}

// ── several markets ────────────────────────────────────────────────────

export interface PortfolioOptions {
  /** Largest weight in one market. */
  cap?: number;
  /** Most of the equity to place in total. */
  maxGross?: number;
  /** Pull of every pairwise correlation toward their average, 0..1. */
  shrink?: number;
}

/** Projects w onto {0 ≤ w_i ≤ cap, Σ w ≤ total}. */
export function projectCapped(w: number[], cap: number, total: number): number[] {
  const x = w.map((v) => clamp(v, 0, cap));
  const sum = x.reduce((a, b) => a + b, 0);
  if (sum <= total) return x;
  // Find τ with Σ clamp(w_i − τ, 0, cap) = total by bisection.
  let lo = 0;
  let hi = Math.max(...w);
  for (let it = 0; it < 60; it += 1) {
    const tau = (lo + hi) / 2;
    const s = w.reduce((a, v) => a + clamp(v - tau, 0, cap), 0);
    if (s > total) lo = tau; else hi = tau;
  }
  return w.map((v) => clamp(v - hi, 0, cap));
}

/**
 * Long-only Kelly portfolio: maximise μᵀw − ½ wᵀΣw subject to 0 ≤ w ≤ cap, Σw ≤ maxGross.
 * μ is per candle (arithmetic), Σ the covariance per candle. Projected gradient with a step from
 * the largest diagonal bound (Gershgorin), so it converges without tuning.
 */
export function kellyWeights(mu: number[], cov: number[][], options: PortfolioOptions = {}): number[] {
  const n = mu.length;
  if (!n) return [];
  const cap = options.cap ?? 1;
  const total = options.maxGross ?? 1;
  let L = 0;
  for (let i = 0; i < n; i += 1) {
    let row = 0;
    for (let j = 0; j < n; j += 1) row += Math.abs(cov[i][j]);
    L = Math.max(L, row);
  }
  if (!(L > 0)) return new Array(n).fill(0);
  const step = 1 / L;
  let w = new Array(n).fill(0);
  for (let it = 0; it < 300; it += 1) {
    const grad = mu.map((m, i) => m - cov[i].reduce((a, c, j) => a + c * w[j], 0));
    const next = projectCapped(w.map((v, i) => v + step * grad[i]), cap, total);
    let moved = 0;
    for (let i = 0; i < n; i += 1) moved = Math.max(moved, Math.abs(next[i] - w[i]));
    w = next;
    if (moved < 1e-7) break;
  }
  return w;
}

/** Correlations pulled toward their average: a constant-correlation shrinkage target. */
export function shrinkCovariance(cov: number[][], shrink: number): number[][] {
  const n = cov.length;
  const sd = cov.map((row, i) => Math.sqrt(Math.max(row[i], 1e-18)));
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
    sum += cov[i][j] / (sd[i] * sd[j]);
    count += 1;
  }
  const avg = count ? sum / count : 0;
  return cov.map((row, i) => row.map((c, j) => (i === j ? c : (1 - shrink) * c + shrink * avg * sd[i] * sd[j])));
}

// ── Growth Compass for a basket ────────────────────────────────────────

export interface BasketInput {
  /** Price of each market at each tick of the shared clock (NaN = no price yet). */
  prices: number[][];
  /** Each market's own Growth Compass fraction at each tick (NaN = still warming up). */
  own: number[][];
  barsPerDay: number;
  cost?: number;
  memoryDays?: number;
  eta?: number;
  /** A market's weight is only traded when it is off by more than this. */
  band?: number;
}

export interface BasketPoint {
  /** Weight per market, fraction of equity; the rest is cash. */
  weights: number[];
  cash: number;
  /** Name of the recipe with the most weight, and its share of the weight. */
  leader: string;
  confidence: number;
}

/**
 * Universal mixture over basket recipes, each rebalanced and scored by its log-wealth net of
 * costs on the shared clock: cash; the equal basket and the calm (inverse-volatility) basket at
 * 25%, 50%, 75% and 100%; each market alone at 50% and 100%; and each market at its own Growth
 * Compass fraction. The weights shown are the recipes' weights averaged by exp(η·log-wealth).
 * In hindsight it trails the best recipe by at most log(number of recipes), so it is never far
 * behind the equal basket, the calmest basket or the strongest single market of the window.
 */
export function basketCompass(input: BasketInput): Array<BasketPoint | undefined> {
  const { prices, own } = input;
  const m = prices.length;
  const T = m ? prices[0].length : 0;
  const bpd = Math.max(0.05, input.barsPerDay);
  const cost = input.cost ?? 0.001;
  const eta = input.eta ?? 1;
  const band = input.band ?? 0.02;
  const rho = decay((input.memoryDays ?? 90) * bpd);
  const aVol = 1 - decay(7 * bpd);
  const warm = Math.max(10, Math.min(100, Math.round(2 * bpd)));

  type Recipe = { name: string; weights: (live: boolean[], vol: number[], t: number) => number[] };
  const recipes: Recipe[] = [{ name: 'Cash', weights: () => new Array(m).fill(0) }];
  for (const s of [0.25, 0.5, 0.75, 1]) {
    recipes.push({ name: `Equal basket ${s * 100}%`, weights: (live) => {
      const n = live.filter(Boolean).length;
      return live.map((on) => (on && n ? s / n : 0));
    } });
    recipes.push({ name: `Calm basket ${s * 100}%`, weights: (live, vol) => {
      const inv = live.map((on, i) => (on && vol[i] > 0 ? 1 / vol[i] : 0));
      const z = inv.reduce((a, b) => a + b, 0);
      return inv.map((x) => (z ? (s * x) / z : 0));
    } });
  }
  for (let i = 0; i < m; i += 1) {
    for (const s of [0.5, 1]) recipes.push({ name: `#${i} ${s * 100}%`, weights: (live) => live.map((on, j) => (on && j === i ? s : 0)) });
    recipes.push({ name: `#${i} own compass`, weights: (live, _v, t) => live.map((on, j) => (on && j === i && Number.isFinite(own[i][t]) ? own[i][t] : 0)) });
  }
  const K = recipes.length;
  const score = new Float64Array(K);
  const held: number[][] = recipes.map(() => new Array(m).fill(0));
  const vol = new Array(m).fill(NaN);
  const seen = new Array(m).fill(0);
  let position = new Array(m).fill(0);
  const out: Array<BasketPoint | undefined> = [];
  const R = new Array(m).fill(0);

  for (let t = 0; t < T; t += 1) {
    for (let i = 0; i < m; i += 1) {
      const a = prices[i][t - 1];
      const b = prices[i][t];
      R[i] = t > 0 && a > 0 && b > 0 ? b / a - 1 : 0;
      if (t > 0 && a > 0 && b > 0) {
        seen[i] += 1;
        const r2 = Math.log(b / a) ** 2;
        vol[i] = Number.isFinite(vol[i]) ? vol[i] + aVol * (Math.sqrt(r2) - vol[i]) : Math.sqrt(r2);
      }
    }
    // Score each recipe on this step with the weights it held into it, then let them drift.
    for (let k = 0; k < K; k += 1) {
      const w = held[k];
      let g = 0;
      for (let i = 0; i < m; i += 1) g += w[i] * R[i];
      score[k] = rho * score[k] + Math.log(Math.max(1e-12, 1 + g));
      for (let i = 0; i < m; i += 1) w[i] = (w[i] * (1 + R[i])) / (1 + g);
    }
    {
      let g = 0;
      for (let i = 0; i < m; i += 1) g += position[i] * R[i];
      position = position.map((w, i) => (w * (1 + R[i])) / (1 + g));
    }
    const live = prices.map((p, i) => p[t] > 0 && seen[i] >= warm);
    if (!live.some(Boolean)) {
      out.push(undefined);
      continue;
    }
    let top = -Infinity;
    for (let k = 0; k < K; k += 1) top = Math.max(top, eta * score[k]);
    const mix = new Array(m).fill(0);
    let z = 0;
    let lead = 0;
    let leadP = 0;
    for (let k = 0; k < K; k += 1) {
      const target = recipes[k].weights(live, vol, t);
      let turnover = 0;
      for (let i = 0; i < m; i += 1) {
        // Recipes keep a 2% band too, so they don't pay for every wiggle.
        if (Math.abs(target[i] - held[k][i]) > band || target[i] === 0) {
          turnover += Math.abs(target[i] - held[k][i]);
          held[k][i] = target[i];
        }
      }
      if (turnover) score[k] += Math.log(Math.max(1e-12, 1 - cost * turnover));
      const p = Math.exp(eta * score[k] - top);
      z += p;
      if (p > leadP) {
        leadP = p;
        lead = k;
      }
      for (let i = 0; i < m; i += 1) mix[i] += p * held[k][i];
    }
    for (let i = 0; i < m; i += 1) {
      const want = live[i] ? mix[i] / z : 0;
      if (Math.abs(want - position[i]) > band || want === 0 || !live[i]) position[i] = want;
    }
    const total = position.reduce((a, b) => a + b, 0);
    out.push({ weights: [...position], cash: Math.max(0, 1 - total), leader: recipes[lead].name, confidence: leadP / z });
  }
  return out;
}

// ── Tempo Compass: sizing that learns how the money clock's speed should tilt the holding ──

export interface TempoBar extends PriceBar {
  /** Minutes the dollar candle took to fill. */
  minutes: number;
}

export interface TempoOptions {
  barsPerDay: number;
  maxFraction?: number;
  /** Starting tilt per unit of tempo (learned on 2020–22 Binance data: 0.45). */
  prior?: number;
  /** Cost per unit traded; sets the no-trade band. */
  cost?: number;
  /** Days of candles to see before leaning away from 50% (tempo needs a usual pace to compare with). */
  minDays?: number;
}

export interface TempoPoint {
  /** Target share, before the no-trade band. */
  fraction: number;
  /** Share an account following it holds after the band. */
  held: number;
  /** How fast candles are filling now, in standard deviations from usual (smoothed over a day). */
  tempo: number;
  /** What the engine has learned so far: share added per unit of tempo. */
  tilt: number;
  /** False while it has seen too little history to lean, and holds 50%. */
  leaning: boolean;
}

/**
 * Tempo Compass. On a dollar chart every candle holds the same money, so how long a candle takes
 * to fill is the market's heartbeat. The engine starts from 50% (the share that collects the most
 * rebalancing premium when nothing is known) and learns online, by Online Newton Step on log
 * wealth, how far to lean in when candles fill faster than usual and lean out when they slow.
 * Tempo is smoothed over a day and so is the target, so it never flips on one candle, and trades
 * go through the growth-optimal no-trade band for the cost (Gerhold, Muhle-Karbe, Schachermayer).
 *
 * In the round-2 study it was the only engine of twelve that beat a rebalanced 50% on 22 markets
 * it had never seen, over 2020–26 and over 2023–26 alone. See research/allocation.
 */
export class TempoCompass {
  private readonly maxFraction: number;
  private readonly cost: number;
  private readonly aZ: number;
  private readonly aDay: number;
  private zMean = NaN;
  private zVar = 0;
  private smoothTempo = 0;
  private theta: number;
  private A = 1;
  private prevClose = NaN;
  private prevX = 0;
  private prevB = 0.5;
  private target = 0.5;
  private held = 0;
  private count = 0;
  private readonly warmup: number;
  private firstTime = NaN;
  private readonly minMs: number;

  constructor(options: TempoOptions) {
    const bpd = Math.max(0.05, options.barsPerDay);
    this.maxFraction = options.maxFraction ?? 1;
    this.cost = options.cost ?? 0.001;
    this.theta = options.prior ?? 0.45;
    this.aZ = 1 - decay(10 * bpd);
    this.aDay = 2 / (bpd + 1);
    this.warmup = Math.max(10, Math.min(100, Math.round(2 * bpd)));
    this.minMs = (options.minDays ?? 20) * 86_400_000;
  }

  private band(b: number): number {
    return Math.max(0.01, Math.cbrt(0.75 * b * b * (1 - b) * (1 - b)) * Math.cbrt(this.cost));
  }

  push(bar: TempoBar): TempoPoint | undefined {
    if (!(bar.close > 0)) return undefined;
    const first = !Number.isFinite(this.prevClose);
    if (first) this.firstTime = bar.time;
    const R = first ? 0 : bar.close / this.prevClose - 1;
    this.prevClose = bar.close;
    if (!first) {
      // Learn from the return the last target earned (unless it was pinned at a bound).
      const raw = 0.5 + this.theta * this.prevX;
      if (raw > 0 && raw < 1 && this.count >= this.warmup) {
        const g = (-R * this.prevX) / (1 + this.prevB * R);
        this.A += g * g;
        this.theta = clamp(this.theta - g / this.A, -2, 2);
      }
      this.held = (this.held * (1 + R)) / (1 + this.held * R);
    }
    const speed = -Math.log(Math.max(1, bar.minutes));
    if (!Number.isFinite(this.zMean)) this.zMean = speed;
    else {
      const d = speed - this.zMean;
      this.zMean += this.aZ * d;
      this.zVar = (1 - this.aZ) * (this.zVar + this.aZ * d * d);
    }
    const z = this.zVar > 0 ? clamp((speed - this.zMean) / Math.sqrt(this.zVar), -3, 3) : 0;
    this.smoothTempo += this.aDay * (z - this.smoothTempo);
    this.count += 1;
    if (this.count < this.warmup) return undefined;
    const x = this.smoothTempo / 3;
    const leaning = bar.time - this.firstTime >= this.minMs;
    const b = leaning ? clamp(0.5 + this.theta * x, 0, 1) : 0.5;
    this.prevX = x;
    this.prevB = b;
    this.target += this.aDay * (b - this.target);
    const want = this.target * this.maxFraction;
    const band = this.band(this.target) * this.maxFraction;
    if (Math.abs(want - this.held) > band) {
      const edge = want + Math.sign(this.held - want) * band;
      this.held = Math.abs(want - this.held) > 3 * band ? want : edge;
    }
    return { fraction: want, held: this.held, tempo: this.smoothTempo, tilt: this.theta, leaning };
  }
}
