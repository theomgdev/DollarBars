import type { DollarBar } from './types';
import { GrowthEngine, TempoCompass } from './allocation';
import { liquidityGrid, liquidityLevels, type LiquidityGrid } from './liquidity';
import { backedMove, delta, imbalance } from './orderFlow';

/**
 * Technical indicators, computed bar by bar on the dollar candles.
 *
 * Every "length" counts candles, and on this chart a candle is a fixed amount of money traded,
 * not a fixed stretch of clock time. So RSI 14 means "the last 14 equal slices of turnover".
 *
 * A series is a plain number array aligned with the bars; NaN marks "not enough candles yet".
 */
export type Values = number[];

export type IndicatorGroup = 'Allocation' | 'Liquidity' | 'Buyers and sellers' | 'Moving averages' | 'Bands and channels' | 'Trend' | 'Momentum' | 'Volatility and volume';
export const INDICATOR_GROUPS: IndicatorGroup[] = ['Allocation', 'Liquidity', 'Buyers and sellers', 'Moving averages', 'Bands and channels', 'Trend', 'Momentum', 'Volatility and volume'];

export interface ParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  /** A pick from named options instead of a number: the value is the option's index. */
  choices?: string[];
}

export interface OutputDef {
  key: string;
  label: string;
  /** line: a joined line. dots: markers only (Parabolic SAR). histogram: bars from zero, coloured by sign. */
  style: 'line' | 'dots' | 'histogram';
  color: string;
  width?: 1 | 2 | 3;
  /** What this line or mark is, in plain words; shown on hover and in the settings. */
  hint?: string;
  /** Off until the user turns it on, so the chart shows only what most people act on. */
  extra?: boolean;
}

/** share: a part of the whole, 0–100, shown as "45%" without a sign. */
export type ValueFormat = 'price' | 'fixed' | 'compact' | 'percent' | 'share';

export interface IndicatorDef {
  id: string;
  name: string;
  /** Shown on the chart legend before the parameters, e.g. "RSI". */
  short: string;
  group: IndicatorGroup;
  /** price: drawn over the candles. pane: gets its own strip under the price. */
  placement: 'price' | 'pane';
  blurb: string;
  /** Shown when the indicator reads differently on dollar candles than on time candles. */
  note?: string;
  /** "How to read it": short plain lines shown in the settings. */
  howTo?: string[];
  /** Leave the parameters out of the label while they are the defaults (they mean little at a glance). */
  quietParams?: boolean;
  params: ParamDef[];
  outputs: OutputDef[];
  levels?: number[];
  /** Fixed vertical range for bounded oscillators. */
  range?: [number, number];
  format: ValueFormat;
  compute: (bars: DollarBar[], params: Record<string, number>) => Record<string, Values>;
  /** Needs the buyers/sellers split, which only some venues report (Binance today). */
  needsFlow?: boolean;
  /** A price × time shading drawn behind the candles (the liquidity map). */
  heat?: (bars: DollarBar[], params: Record<string, number>) => HeatShade;
}

export interface HeatShade {
  grid: LiquidityGrid;
  /** 0–1: how dark the densest cells get. */
  strength: number;
  /** Draw the money at each price as bars along the right edge, for the last visible candle. */
  profile?: boolean;
}

export interface IndicatorInstance {
  uid: string;
  type: string;
  params: Record<string, number>;
  visible: boolean;
  colors: Record<string, string>;
  /** Extra outputs the user turned on (see OutputDef.extra). */
  shown?: Record<string, boolean>;
}

/** Whether an output is drawn: main outputs always, extras only once turned on. */
export function outputShown(def: IndicatorDef, instance: IndicatorInstance, key: string): boolean {
  const output = def.outputs.find((item) => item.key === key);
  if (!output) return false;
  return !output.extra || instance.shown?.[key] === true;
}

export interface ComputedIndicator {
  instance: IndicatorInstance;
  def: IndicatorDef;
  label: string;
  series: Record<string, Values>;
  heat?: HeatShade;
}

/** Line colours chosen to read on both the dark and the light theme. */
export const INDICATOR_COLORS = ['#d9a21b', '#4a90d9', '#b06ad0', '#e2694f', '#2fa38b', '#8c939c', '#d45d93', '#7a9a2e'];
const [MUSTARD, BLUE, VIOLET, CORAL, TEAL, SLATE, PINK] = INDICATOR_COLORS;

// ── building blocks ────────────────────────────────────────────────────

const nan = (length: number): Values => new Array<number>(length).fill(NaN);
const closes = (bars: DollarBar[]) => bars.map((bar) => bar.close);
const typical = (bars: DollarBar[]) => bars.map((bar) => (bar.high + bar.low + bar.close) / 3);

/** Simple moving average; a window that holds any NaN gives NaN. */
export function sma(values: Values, length: number): Values {
  const out = nan(values.length);
  let sum = 0;
  let bad = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (Number.isFinite(v)) sum += v; else bad += 1;
    if (i >= length) {
      const old = values[i - length];
      if (Number.isFinite(old)) sum -= old; else bad -= 1;
    }
    if (i >= length - 1 && bad === 0) out[i] = sum / length;
  }
  return out;
}

/** Exponential average with weight `alpha`, seeded by the simple average of the first `length` values. */
function smoothed(values: Values, length: number, alpha: number): Values {
  const out = nan(values.length);
  let start = 0;
  while (start < values.length && !Number.isFinite(values[start])) start += 1;
  if (start + length > values.length) return out;
  let seed = 0;
  for (let i = start; i < start + length; i += 1) seed += values[i];
  let prev = seed / length;
  out[start + length - 1] = prev;
  for (let i = start + length; i < values.length; i += 1) {
    const v = values[i];
    prev = Number.isFinite(v) ? prev + alpha * (v - prev) : prev;
    out[i] = prev;
  }
  return out;
}

export const ema = (values: Values, length: number) => smoothed(values, length, 2 / (length + 1));
/** Wilder's smoothing, used by RSI, ATR and ADX. */
export const rma = (values: Values, length: number) => smoothed(values, length, 1 / length);

export function wma(values: Values, length: number): Values {
  const out = nan(values.length);
  const weight = (length * (length + 1)) / 2;
  for (let i = length - 1; i < values.length; i += 1) {
    let sum = 0;
    for (let k = 0; k < length; k += 1) sum += values[i - k] * (length - k);
    out[i] = sum / weight;
  }
  return out;
}

function rolling(values: Values, length: number, pick: (a: number, b: number) => number): Values {
  const out = nan(values.length);
  for (let i = length - 1; i < values.length; i += 1) {
    let best = values[i];
    for (let k = 1; k < length; k += 1) best = pick(best, values[i - k]);
    out[i] = best;
  }
  return out;
}
export const highest = (values: Values, length: number) => rolling(values, length, Math.max);
export const lowest = (values: Values, length: number) => rolling(values, length, Math.min);

export function stdev(values: Values, length: number): Values {
  const mean = sma(values, length);
  return mean.map((m, i) => {
    if (!Number.isFinite(m)) return NaN;
    let sum = 0;
    for (let k = 0; k < length; k += 1) sum += (values[i - k] - m) ** 2;
    return Math.sqrt(sum / length);
  });
}

export function trueRange(bars: DollarBar[]): Values {
  return bars.map((bar, i) => {
    if (i === 0) return bar.high - bar.low;
    const prev = bars[i - 1].close;
    return Math.max(bar.high - bar.low, Math.abs(bar.high - prev), Math.abs(bar.low - prev));
  });
}

export const atr = (bars: DollarBar[], length: number) => rma(trueRange(bars), length);

export function rsi(values: Values, length: number): Values {
  const gains = nan(values.length);
  const losses = nan(values.length);
  for (let i = 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    gains[i] = Math.max(0, change);
    losses[i] = Math.max(0, -change);
  }
  const up = rma(gains, length);
  const down = rma(losses, length);
  return up.map((u, i) => {
    const d = down[i];
    if (!Number.isFinite(u) || !Number.isFinite(d)) return NaN;
    if (d === 0) return u === 0 ? 50 : 100;
    return 100 - 100 / (1 + u / d);
  });
}

function stochastic(high: Values, low: Values, close: Values, length: number): Values {
  const hh = highest(high, length);
  const ll = lowest(low, length);
  return close.map((c, i) => {
    const span = hh[i] - ll[i];
    if (!Number.isFinite(span)) return NaN;
    return span === 0 ? 50 : (100 * (c - ll[i])) / span;
  });
}

const p = (key: string, label: string, def: number, min: number, max: number, step = 1): ParamDef => ({ key, label, default: def, min, max, step });
const choice = (key: string, label: string, choices: string[], def = 0): ParamDef => ({ key, label, default: def, min: 0, max: choices.length - 1, step: 1, choices });
const line = (key: string, label: string, color: string, width: 1 | 2 | 3 = 2): OutputDef => ({ key, label, style: 'line', color, width });

// ── the catalogue ──────────────────────────────────────────────────────

/** The map is needed twice per run (lines and shading); keep the last one. */
let liquidityCache: { bars: DollarBar[]; length: number; last?: DollarBar; key: string; grid: LiquidityGrid } | undefined;
function liquidityFor(bars: DollarBar[], params: Record<string, number>): LiquidityGrid {
  const last = bars[bars.length - 1];
  const fade = params.fade === 1 ? 'halflife' : 'patience';
  const key = `${fade}:${params.memory}:${params.consume}`;
  const hit = liquidityCache;
  if (hit && hit.bars === bars && hit.length === bars.length && hit.last === last && hit.key === key) return hit.grid;
  const grid = liquidityGrid(
    bars.map((bar) => ({ open: bar.open, high: bar.high, low: bar.low, close: bar.close, time: bar.endTime })),
    { halfLifeDays: params.memory, fade, consume: params.consume / 100 },
  );
  liquidityCache = { bars, length: bars.length, last, key, grid };
  return grid;
}

const FLOW_NOTE = 'Needs a venue that reports buyers and sellers apart (Binance today); on other sources it stays empty. A taker who buys lifts the ask, one who sells hits the bid; the other side of every trade was a resting order.';

const VOLUME_NOTE = 'Each dollar candle holds about the same money, so volume barely changes from candle to candle and this mostly follows price.';

export const INDICATORS: IndicatorDef[] = [
  {
    id: 'compass', name: 'Growth Compass', short: 'Compass', group: 'Allocation', placement: 'pane', format: 'share', quietParams: true,
    blurb: 'How much of your money to hold in this market, from 0% (all cash) to 100%. It starts at 50% and leans in when dollar candles fill faster than usual, out when they fill slower.',
    note: 'Reads the money clock: how fast each dollar candle fills. It holds 50% until it has 20 days of candles, so load 30 or 90 days. Tested out of sample on 65 Binance markets: ahead of a fixed 50% in 2023–26 on all three test sets, behind it in 2020–22 on the newest set. A research tool, not financial advice.',
    howTo: [
      'The line is the share to hold now. The dotted middle is 50%, the starting point.',
      'Above 50%: money is arriving faster than usual, so it holds more. Below 50%: slower, so it holds less.',
      'Watch the direction and how far it is from 50%, not small wiggles: it only trades when the gap is worth the cost.',
      'It does not call tops or bottoms and cannot see the future. Its edge in tests was small and showed over years, not days.',
      'Extra lines (target, universal, best fixed) are off; turn them on below if you want to compare.',
    ],
    params: [
      p('max', 'Most to hold %', 100, 10, 100, 5),
      p('memory', 'Universal memory (days)', 90, 7, 365),
      p('cost', 'Cost per trade (bp)', 10, 0, 100),
    ],
    outputs: [
      { ...line('allocation', 'Hold', TEAL, 2), hint: 'Share of your money to hold in this market now' },
      { ...line('target', 'Target', TEAL, 1), hint: 'Where it would like to be; Hold follows it only when the gap is worth a trade', extra: true },
      { ...line('universal', 'Universal', SLATE, 1), hint: 'A second opinion: the share that grew most over the memory window', extra: true },
      { key: 'best', label: 'Best fixed', style: 'dots', color: MUSTARD, hint: 'With hindsight, the single fixed share that would have grown most so far', extra: true },
    ],
    levels: [0, 50, 100], range: [0, 100],
    compute: (bars, { max, memory, cost }) => {
      const n = bars.length;
      const allocation = nan(n);
      const target = nan(n);
      const universal = nan(n);
      const best = nan(n);
      if (n < 2) return { allocation, target, universal, best };
      // Candles per day sets the horizons' scale (it says nothing about direction).
      const span = bars[n - 1].endTime - bars[0].startTime;
      const perDay = span > 0 ? (n * 86_400_000) / span : 24;
      const tempo = new TempoCompass({ barsPerDay: perDay, maxFraction: max / 100, cost: cost / 10_000 });
      const engine = new GrowthEngine({ barsPerDay: perDay, maxFraction: max / 100, memoryDays: memory, cost: cost / 10_000, families: ['fixed'] });
      for (let i = 0; i < n; i += 1) {
        const bar = bars[i];
        const price = { time: bar.endTime, open: bar.open, high: bar.high, low: bar.low, close: bar.close };
        const lean = tempo.push({ ...price, minutes: Math.max(1, bar.minuteCount) });
        const point = engine.push(price);
        if (lean) {
          allocation[i] = lean.held * 100;
          target[i] = lean.fraction * 100;
        }
        if (point) {
          universal[i] = point.fraction * 100;
          best[i] = point.bestFixed * 100;
        }
      }
      return { allocation, target, universal, best };
    },
  },
  {
    id: 'liquidity', name: 'Liquidity Map', short: 'Liquidity', group: 'Liquidity', placement: 'price', format: 'price', quietParams: true,
    blurb: 'Shades the chart where money has changed hands. Every dollar candle is the same amount of money, so each one is laid over the prices it traded through and carried forward in time; where they pile up the background darkens.',
    note: 'Drawn from dollar candles alone, not from an order book. Old money fades the way people let go of a position: most within days, a patient few for weeks; and when price trades back through a level, part of the money waiting there leaves, like holders getting out at break-even.',
    howTo: [
      'Dark bands: prices where a lot of money traded and is still waiting. Light gaps: prices with little money behind them.',
      'Price slows down in dark bands and slides through light gaps: in tests on 65 Binance markets it took about 2–3 times longer to get through a dark band than a light gap, allowing for how fast the market was moving. This held on every market, in all three test sets.',
      'The shading to the right of the last candle is today’s map, carried forward. The bars on the right edge show the same money price by price, for the last candle on screen: scroll back and they show the map as it was then.',
      'When price returns to a band, the band thins: some of the people waiting there have now traded. A band that survives several visits is a strong one.',
      'Price also turned back at a dark band a little more often than at a light one (about 1–6 points more, most when far), but on the newest test set this faded in 2023–26: lean on the speed, not on bounces.',
      'It is a map of where money met, not a signal: dark does not mean buy or sell.',
      'Fading: Patience (default) mimics how people give up over time; Half-life is the classic steady decay.',
    ],
    params: [
      choice('fade', 'Fading', ['Patience', 'Half-life']),
      p('memory', 'Memory (days)', 3, 1, 90),
      p('consume', 'Used up on return %', 20, 0, 100, 5),
      p('strength', 'Darkness %', 60, 10, 100, 5),
      choice('profile', 'Bars on the right edge', ['On', 'Off']),
    ],
    outputs: [
      { ...line('above', 'Band above', CORAL, 1), hint: 'Nearest dark band above the close', extra: true },
      { ...line('below', 'Band below', TEAL, 1), hint: 'Nearest dark band below the close', extra: true },
      { ...line('densest', 'Densest', SLATE, 1), hint: 'The price where the most money sits right now', extra: true },
    ],
    compute: (bars, params) => {
      const grid = liquidityFor(bars, params);
      const levels = liquidityLevels(grid, bars.map((bar) => bar.close));
      return { above: levels.above, below: levels.below, densest: levels.densest };
    },
    heat: (bars, params) => ({ grid: liquidityFor(bars, params), strength: params.strength / 100, profile: params.profile !== 1 }),
  },
  {
    id: 'delta', name: 'Buyers vs sellers', short: 'Buyers', group: 'Buyers and sellers', placement: 'pane', format: 'percent', needsFlow: true,
    blurb: 'Who pushed each dollar candle: the money takers bought minus the money they sold, as a share of the candle. Every dollar candle is the same money, so this is the part of volume that still tells candles apart.',
    note: FLOW_NOTE,
    howTo: [
      'Bars above zero: takers bought more than they sold in that candle; below zero: they sold more. +20% means 60% bought and 40% sold.',
      'The line is the average over the length, so a lasting tilt stands out from single loud candles.',
      'A move with flow on its side is easier to trust than one without; Backed move puts a number on that.',
      'Tested on 65 Binance markets: on its own it says little about where price goes next. Use it to understand a move, not to call one.',
    ],
    params: [p('length', 'Average length', 20, 2, 500)],
    outputs: [
      { key: 'delta', label: 'Buyers − sellers', style: 'histogram', color: SLATE, hint: 'This candle: money bought by takers minus money sold, as a share of the candle' },
      { ...line('average', 'Average', MUSTARD, 2), hint: 'Average of the bars over the length' },
    ],
    levels: [0],
    compute: (bars, { length }) => {
      const share = bars.map((bar) => imbalance(bar) * 100);
      return { delta: share, average: ema(share, length) };
    },
  },
  {
    id: 'cvd', name: 'Cumulative delta', short: 'CVD', group: 'Buyers and sellers', placement: 'pane', format: 'compact', needsFlow: true,
    blurb: 'A running total of money bought by takers minus money sold, from the first candle on screen. It climbs while buyers push and falls while sellers do.',
    note: FLOW_NOTE,
    howTo: [
      'Read its slope, not its level: the level depends on where the chart starts.',
      'Price and CVD going the same way: the move is being paid for. Price rising while CVD falls: the rise is coming from thin offers, not from eager buyers.',
      'It replaces on-balance volume on this chart: on dollar candles OBV only counts up and down candles, while CVD counts the real money on each side.',
    ],
    params: [],
    outputs: [line('value', 'CVD', BLUE)],
    levels: [0],
    compute: (bars) => {
      let total = 0;
      let started = false;
      return {
        value: bars.map((bar) => {
          const d = delta(bar);
          if (!Number.isFinite(d)) return started ? total : NaN;
          started = true;
          total += d;
          return total;
        }),
      };
    },
  },
  {
    id: 'backed', name: 'Backed move', short: 'Backed', group: 'Buyers and sellers', placement: 'pane', format: 'percent', needsFlow: true,
    blurb: 'Splits the move over the last candles into the part takers paid for and the part they did not. Paid: the push of buyers or sellers explains it. Not paid: price went there with little flow behind it, or against it.',
    note: `${FLOW_NOTE} It learns from this market's own candles what a given push usually moves the price, so it needs a few hundred candles first.`,
    howTo: [
      'Paid by flow (teal): what the takers’ buying and selling account for, in percent.',
      'Not paid (coral): the rest of the move. A rise with a big unpaid part came from offers stepping away, not from buyers; a fall with a big unpaid part came from bids stepping away.',
      'In tests on 65 Binance markets (2020–26), moves tended to be partly given back over the next half day, and the unpaid part was given back more than the paid part, on almost every market and in both halves of the period.',
      'On its own, on top of the move, the split improved a plain forecast only a little. It helps most at the extremes: buying unusually large falls that sellers did not pay for beat the same rule on the whole fall, in both halves of 2020–26, on two fresh sets of 22 markets each (example strategy: Unpaid move fade).',
      'It reads how solid a move is. It is not a promise: test anything built on it with your own costs.',
    ],
    params: [p('length', 'Length (candles)', 96, 6, 1000)],
    outputs: [
      { ...line('paid', 'Paid by flow', TEAL, 2), hint: 'Part of the move the takers’ buying and selling explain, in percent' },
      { ...line('unpaid', 'Not paid', CORAL, 2), hint: 'Part of the move with no flow behind it, in percent: given back more often in tests' },
      { ...line('move', 'Whole move', SLATE, 1), hint: 'The whole move over the length, in percent (paid + not paid)', extra: true },
    ],
    levels: [0],
    compute: (bars, { length }) => {
      const split = backedMove(bars, Math.round(length));
      return { paid: split.paid, unpaid: split.unpaid, move: split.move };
    },
  },
  {
    id: 'sma', name: 'Simple moving average', short: 'SMA', group: 'Moving averages', placement: 'price', format: 'price',
    blurb: 'Plain average of the last N closes.',
    params: [p('length', 'Length', 20, 2, 500)],
    outputs: [line('value', 'SMA', BLUE)],
    compute: (bars, { length }) => ({ value: sma(closes(bars), length) }),
  },
  {
    id: 'ema', name: 'Exponential moving average', short: 'EMA', group: 'Moving averages', placement: 'price', format: 'price',
    blurb: 'Average that weighs recent closes more, so it turns sooner than the SMA.',
    params: [p('length', 'Length', 21, 2, 500)],
    outputs: [line('value', 'EMA', MUSTARD)],
    compute: (bars, { length }) => ({ value: ema(closes(bars), length) }),
  },
  {
    id: 'wma', name: 'Weighted moving average', short: 'WMA', group: 'Moving averages', placement: 'price', format: 'price',
    blurb: 'Linearly weighted average: the newest close counts N times, the oldest once.',
    params: [p('length', 'Length', 20, 2, 500)],
    outputs: [line('value', 'WMA', TEAL)],
    compute: (bars, { length }) => ({ value: wma(closes(bars), length) }),
  },
  {
    id: 'hma', name: 'Hull moving average', short: 'HMA', group: 'Moving averages', placement: 'price', format: 'price',
    blurb: 'Fast, smooth average with very little lag.',
    params: [p('length', 'Length', 21, 4, 500)],
    outputs: [line('value', 'HMA', VIOLET)],
    compute: (bars, { length }) => {
      const c = closes(bars);
      const half = wma(c, Math.max(1, Math.round(length / 2)));
      const full = wma(c, length);
      return { value: wma(half.map((h, i) => 2 * h - full[i]), Math.max(1, Math.round(Math.sqrt(length)))) };
    },
  },
  {
    id: 'vwap', name: 'Rolling VWAP', short: 'VWAP', group: 'Moving averages', placement: 'price', format: 'price',
    blurb: 'Average price paid over the last N candles: money traded divided by quantity traded.',
    params: [p('length', 'Length', 50, 2, 1000)],
    outputs: [line('value', 'VWAP', CORAL)],
    compute: (bars, { length }) => {
      const quote = sma(bars.map((bar) => bar.quoteVolume), length);
      const base = sma(bars.map((bar) => bar.baseVolume), length);
      return { value: quote.map((q, i) => (base[i] > 0 ? q / base[i] : NaN)) };
    },
  },
  {
    id: 'bb', name: 'Bollinger Bands', short: 'BB', group: 'Bands and channels', placement: 'price', format: 'price',
    blurb: 'Moving average with bands a set number of standard deviations above and below.',
    params: [p('length', 'Length', 20, 2, 500), p('mult', 'Deviations', 2, 0.5, 5, 0.1)],
    outputs: [line('upper', 'Upper', BLUE, 1), line('basis', 'Basis', SLATE, 1), line('lower', 'Lower', BLUE, 1)],
    compute: (bars, { length, mult }) => {
      const c = closes(bars);
      const basis = sma(c, length);
      const dev = stdev(c, length);
      return { upper: basis.map((b, i) => b + mult * dev[i]), basis, lower: basis.map((b, i) => b - mult * dev[i]) };
    },
  },
  {
    id: 'kc', name: 'Keltner Channels', short: 'KC', group: 'Bands and channels', placement: 'price', format: 'price',
    blurb: 'EMA with bands set by the average true range.',
    params: [p('length', 'Length', 20, 2, 500), p('atr', 'ATR length', 10, 1, 200), p('mult', 'Multiplier', 2, 0.5, 6, 0.1)],
    outputs: [line('upper', 'Upper', TEAL, 1), line('basis', 'Basis', SLATE, 1), line('lower', 'Lower', TEAL, 1)],
    compute: (bars, { length, atr: atrLength, mult }) => {
      const basis = ema(closes(bars), length);
      const range = atr(bars, atrLength);
      return { upper: basis.map((b, i) => b + mult * range[i]), basis, lower: basis.map((b, i) => b - mult * range[i]) };
    },
  },
  {
    id: 'dc', name: 'Donchian Channels', short: 'DC', group: 'Bands and channels', placement: 'price', format: 'price',
    blurb: 'Highest high and lowest low of the last N candles.',
    params: [p('length', 'Length', 20, 2, 500)],
    outputs: [line('upper', 'Upper', VIOLET, 1), line('middle', 'Middle', SLATE, 1), line('lower', 'Lower', VIOLET, 1)],
    compute: (bars, { length }) => {
      const upper = highest(bars.map((bar) => bar.high), length);
      const lower = lowest(bars.map((bar) => bar.low), length);
      return { upper, middle: upper.map((u, i) => (u + lower[i]) / 2), lower };
    },
  },
  {
    id: 'psar', name: 'Parabolic SAR', short: 'SAR', group: 'Trend', placement: 'price', format: 'price',
    blurb: 'Trailing stop dots that flip side when the trend turns.',
    params: [p('start', 'Start', 0.02, 0.001, 0.2, 0.001), p('step', 'Step', 0.02, 0.001, 0.2, 0.001), p('max', 'Maximum', 0.2, 0.01, 1, 0.01)],
    outputs: [{ key: 'value', label: 'SAR', style: 'dots', color: PINK }],
    compute: (bars, { start, step, max }) => ({ value: parabolicSar(bars, start, step, max) }),
  },
  {
    id: 'supertrend', name: 'SuperTrend', short: 'ST', group: 'Trend', placement: 'price', format: 'price',
    blurb: 'ATR trailing line: under price in an uptrend, over it in a downtrend.',
    params: [p('atr', 'ATR length', 10, 1, 200), p('mult', 'Multiplier', 3, 0.5, 10, 0.1)],
    outputs: [line('up', 'Uptrend', '#3fae7a'), line('down', 'Downtrend', CORAL)],
    compute: (bars, { atr: atrLength, mult }) => superTrend(bars, atrLength, mult),
  },
  {
    id: 'ichimoku', name: 'Ichimoku Cloud', short: 'Ichimoku', group: 'Trend', placement: 'price', format: 'price',
    blurb: 'Conversion and base lines, plus the two leading spans that form the cloud.',
    note: 'The leading spans are drawn where they apply, so the newest stretch of the cloud that would sit past the last candle is not shown.',
    params: [p('conversion', 'Conversion', 9, 1, 200), p('base', 'Base', 26, 1, 300), p('spanB', 'Span B', 52, 1, 500), p('shift', 'Shift', 26, 1, 300)],
    outputs: [line('conversion', 'Conversion', BLUE, 1), line('base', 'Base', CORAL, 1), line('spanA', 'Span A', '#3fae7a', 1), line('spanB', 'Span B', '#c9604c', 1)],
    compute: (bars, { conversion, base, spanB, shift }) => {
      const high = bars.map((bar) => bar.high);
      const low = bars.map((bar) => bar.low);
      const conv = midline(high, low, conversion);
      const baseLine = midline(high, low, base);
      const a = conv.map((c, i) => (c + baseLine[i]) / 2);
      const b = midline(high, low, spanB);
      const lag = Math.max(0, shift - 1);
      const shifted = (values: Values) => values.map((_, i) => (i - lag >= 0 ? values[i - lag] : NaN));
      return { conversion: conv, base: baseLine, spanA: shifted(a), spanB: shifted(b) };
    },
  },
  {
    id: 'rsi', name: 'Relative Strength Index', short: 'RSI', group: 'Momentum', placement: 'pane', format: 'fixed',
    blurb: 'Speed of recent gains against losses, 0 to 100. Above 70 is stretched up, under 30 stretched down.',
    params: [p('length', 'Length', 14, 2, 200)],
    outputs: [line('value', 'RSI', VIOLET)],
    levels: [30, 50, 70], range: [0, 100],
    compute: (bars, { length }) => ({ value: rsi(closes(bars), length) }),
  },
  {
    id: 'macd', name: 'MACD', short: 'MACD', group: 'Momentum', placement: 'pane', format: 'price',
    blurb: 'Gap between a fast and a slow EMA, its signal line, and the difference as bars.',
    params: [p('fast', 'Fast', 12, 2, 200), p('slow', 'Slow', 26, 2, 400), p('signal', 'Signal', 9, 1, 200)],
    outputs: [{ key: 'hist', label: 'Histogram', style: 'histogram', color: SLATE }, line('macd', 'MACD', BLUE), line('signal', 'Signal', CORAL)],
    levels: [0],
    compute: (bars, { fast, slow, signal }) => {
      const c = closes(bars);
      const fastLine = ema(c, fast);
      const slowLine = ema(c, slow);
      const macd = fastLine.map((f, i) => f - slowLine[i]);
      const signalLine = ema(macd, signal);
      return { macd, signal: signalLine, hist: macd.map((m, i) => m - signalLine[i]) };
    },
  },
  {
    id: 'stoch', name: 'Stochastic', short: 'Stoch', group: 'Momentum', placement: 'pane', format: 'fixed',
    blurb: 'Where the close sits in the recent high–low range, 0 to 100.',
    params: [p('k', '%K length', 14, 1, 200), p('smooth', '%K smoothing', 3, 1, 50), p('d', '%D length', 3, 1, 50)],
    outputs: [line('k', '%K', BLUE), line('d', '%D', CORAL, 1)],
    levels: [20, 80], range: [0, 100],
    compute: (bars, { k, smooth, d }) => {
      const kLine = sma(stochastic(bars.map((bar) => bar.high), bars.map((bar) => bar.low), closes(bars), k), smooth);
      return { k: kLine, d: sma(kLine, d) };
    },
  },
  {
    id: 'stochrsi', name: 'Stochastic RSI', short: 'Stoch RSI', group: 'Momentum', placement: 'pane', format: 'fixed',
    blurb: 'Stochastic applied to RSI: a quicker, twitchier overbought and oversold gauge.',
    params: [p('rsi', 'RSI length', 14, 2, 200), p('stoch', 'Stochastic length', 14, 2, 200), p('k', '%K smoothing', 3, 1, 50), p('d', '%D smoothing', 3, 1, 50)],
    outputs: [line('k', '%K', BLUE), line('d', '%D', CORAL, 1)],
    levels: [20, 80], range: [0, 100],
    compute: (bars, { rsi: rsiLength, stoch, k, d }) => {
      const r = rsi(closes(bars), rsiLength);
      const kLine = sma(stochastic(r, r, r, stoch), k);
      return { k: kLine, d: sma(kLine, d) };
    },
  },
  {
    id: 'cci', name: 'Commodity Channel Index', short: 'CCI', group: 'Momentum', placement: 'pane', format: 'fixed',
    blurb: 'How far the typical price is from its average, in units of mean deviation.',
    params: [p('length', 'Length', 20, 2, 300)],
    outputs: [line('value', 'CCI', TEAL)],
    levels: [-100, 0, 100],
    compute: (bars, { length }) => {
      const tp = typical(bars);
      const mean = sma(tp, length);
      return {
        value: mean.map((m, i) => {
          if (!Number.isFinite(m)) return NaN;
          let dev = 0;
          for (let k = 0; k < length; k += 1) dev += Math.abs(tp[i - k] - m);
          dev /= length;
          return dev === 0 ? 0 : (tp[i] - m) / (0.015 * dev);
        }),
      };
    },
  },
  {
    id: 'willr', name: 'Williams %R', short: '%R', group: 'Momentum', placement: 'pane', format: 'fixed',
    blurb: 'Close against the recent high–low range, from 0 (top) to −100 (bottom).',
    params: [p('length', 'Length', 14, 2, 300)],
    outputs: [line('value', '%R', PINK)],
    levels: [-80, -20], range: [-100, 0],
    compute: (bars, { length }) => ({
      value: stochastic(bars.map((bar) => bar.high), bars.map((bar) => bar.low), closes(bars), length).map((v) => v - 100),
    }),
  },
  {
    id: 'roc', name: 'Rate of change', short: 'ROC', group: 'Momentum', placement: 'pane', format: 'fixed',
    blurb: 'Percent change of the close over the last N candles.',
    params: [p('length', 'Length', 12, 1, 500)],
    outputs: [line('value', 'ROC %', MUSTARD)],
    levels: [0],
    compute: (bars, { length }) => {
      const c = closes(bars);
      return { value: c.map((v, i) => (i >= length && c[i - length] ? (100 * (v - c[i - length])) / c[i - length] : NaN)) };
    },
  },
  {
    id: 'adx', name: 'ADX and DMI', short: 'ADX', group: 'Trend', placement: 'pane', format: 'fixed',
    blurb: 'ADX measures how strong the trend is (over 25 is trending); +DI and −DI show which side leads.',
    params: [p('length', 'DI length', 14, 2, 200), p('smoothing', 'ADX smoothing', 14, 2, 200)],
    outputs: [line('adx', 'ADX', MUSTARD), line('plus', '+DI', '#3fae7a', 1), line('minus', '−DI', CORAL, 1)],
    levels: [25],
    compute: (bars, { length, smoothing }) => adx(bars, length, smoothing),
  },
  {
    id: 'aroon', name: 'Aroon', short: 'Aroon', group: 'Trend', placement: 'pane', format: 'fixed',
    blurb: 'How many candles ago the recent high and low were, scaled 0 to 100.',
    params: [p('length', 'Length', 25, 2, 300)],
    outputs: [line('up', 'Up', '#3fae7a'), line('down', 'Down', CORAL)],
    levels: [30, 70], range: [0, 100],
    compute: (bars, { length }) => aroon(bars, length),
  },
  {
    id: 'atr', name: 'Average true range', short: 'ATR', group: 'Volatility and volume', placement: 'pane', format: 'price',
    blurb: 'Typical size of a candle’s range, in price.',
    note: 'On dollar candles this tells you how far price moves per slice of money traded.',
    params: [p('length', 'Length', 14, 1, 300)],
    outputs: [line('value', 'ATR', SLATE)],
    compute: (bars, { length }) => ({ value: atr(bars, length) }),
  },
  {
    id: 'mfi', name: 'Money Flow Index', short: 'MFI', group: 'Volatility and volume', placement: 'pane', format: 'fixed',
    blurb: 'RSI weighted by money traded, 0 to 100.',
    note: VOLUME_NOTE,
    params: [p('length', 'Length', 14, 2, 200)],
    outputs: [line('value', 'MFI', TEAL)],
    levels: [20, 80], range: [0, 100],
    compute: (bars, { length }) => {
      const tp = typical(bars);
      const pos = nan(bars.length);
      const neg = nan(bars.length);
      for (let i = 1; i < bars.length; i += 1) {
        const flow = tp[i] * bars[i].baseVolume;
        pos[i] = tp[i] > tp[i - 1] ? flow : 0;
        neg[i] = tp[i] < tp[i - 1] ? flow : 0;
      }
      const up = sma(pos, length);
      const down = sma(neg, length);
      return { value: up.map((u, i) => (!Number.isFinite(u) ? NaN : down[i] === 0 ? 100 : 100 - 100 / (1 + u / down[i]))) };
    },
  },
  {
    id: 'obv', name: 'On-balance volume', short: 'OBV', group: 'Volatility and volume', placement: 'pane', format: 'compact',
    blurb: 'Running total of volume, added on up candles and taken away on down candles.',
    note: `${VOLUME_NOTE} On Binance, Cumulative delta counts the real money bought and sold instead.`,
    params: [],
    outputs: [line('value', 'OBV', BLUE)],
    compute: (bars) => {
      let total = 0;
      return {
        value: bars.map((bar, i) => {
          if (i > 0) total += bar.close > bars[i - 1].close ? bar.baseVolume : bar.close < bars[i - 1].close ? -bar.baseVolume : 0;
          return total;
        }),
      };
    },
  },
];

function midline(high: Values, low: Values, length: number): Values {
  const hh = highest(high, length);
  const ll = lowest(low, length);
  return hh.map((h, i) => (h + ll[i]) / 2);
}

export function parabolicSar(bars: DollarBar[], start: number, step: number, max: number): Values {
  const out = nan(bars.length);
  if (bars.length < 2) return out;
  let rising = bars[1].close >= bars[0].close;
  let sar = rising ? bars[0].low : bars[0].high;
  let extreme = rising ? bars[0].high : bars[0].low;
  let af = start;
  for (let i = 1; i < bars.length; i += 1) {
    const bar = bars[i];
    sar += af * (extreme - sar);
    if (rising) {
      sar = Math.min(sar, bars[i - 1].low, bars[Math.max(0, i - 2)].low);
      if (bar.low < sar) {
        rising = false;
        sar = extreme;
        extreme = bar.low;
        af = start;
      } else if (bar.high > extreme) {
        extreme = bar.high;
        af = Math.min(max, af + step);
      }
    } else {
      sar = Math.max(sar, bars[i - 1].high, bars[Math.max(0, i - 2)].high);
      if (bar.high > sar) {
        rising = true;
        sar = extreme;
        extreme = bar.high;
        af = start;
      } else if (bar.low < extreme) {
        extreme = bar.low;
        af = Math.min(max, af + step);
      }
    }
    out[i] = sar;
  }
  return out;
}

export function superTrend(bars: DollarBar[], atrLength: number, mult: number): { up: Values; down: Values } {
  const range = atr(bars, atrLength);
  const up = nan(bars.length);
  const down = nan(bars.length);
  let lowerBand = NaN;
  let upperBand = NaN;
  let trendUp = true;
  for (let i = 0; i < bars.length; i += 1) {
    if (!Number.isFinite(range[i])) continue;
    const bar = bars[i];
    const mid = (bar.high + bar.low) / 2;
    const prevClose = i > 0 ? bars[i - 1].close : bar.close;
    let lower = mid - mult * range[i];
    let upper = mid + mult * range[i];
    if (Number.isFinite(lowerBand) && prevClose > lowerBand) lower = Math.max(lower, lowerBand);
    if (Number.isFinite(upperBand) && prevClose < upperBand) upper = Math.min(upper, upperBand);
    if (Number.isFinite(lowerBand)) {
      if (trendUp && bar.close < lower) trendUp = false;
      else if (!trendUp && bar.close > upper) trendUp = true;
    }
    lowerBand = lower;
    upperBand = upper;
    if (trendUp) up[i] = lower; else down[i] = upper;
  }
  return { up, down };
}

export function adx(bars: DollarBar[], length: number, smoothing: number): { adx: Values; plus: Values; minus: Values } {
  const plusDm = nan(bars.length);
  const minusDm = nan(bars.length);
  for (let i = 1; i < bars.length; i += 1) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }
  const tr = trueRange(bars);
  tr[0] = NaN;
  const trS = rma(tr, length);
  const plusS = rma(plusDm, length);
  const minusS = rma(minusDm, length);
  const plus = plusS.map((v, i) => (trS[i] ? (100 * v) / trS[i] : NaN));
  const minus = minusS.map((v, i) => (trS[i] ? (100 * v) / trS[i] : NaN));
  const dx = plus.map((pl, i) => {
    const sum = pl + minus[i];
    if (!Number.isFinite(sum)) return NaN;
    return sum === 0 ? 0 : (100 * Math.abs(pl - minus[i])) / sum;
  });
  return { adx: rma(dx, smoothing), plus, minus };
}

export function aroon(bars: DollarBar[], length: number): { up: Values; down: Values } {
  const up = nan(bars.length);
  const down = nan(bars.length);
  for (let i = length; i < bars.length; i += 1) {
    let hi = i;
    let lo = i;
    for (let k = i - length; k <= i; k += 1) {
      if (bars[k].high >= bars[hi].high) hi = k;
      if (bars[k].low <= bars[lo].low) lo = k;
    }
    up[i] = (100 * (length - (i - hi))) / length;
    down[i] = (100 * (length - (i - lo))) / length;
  }
  return { up, down };
}

// ── instances ──────────────────────────────────────────────────────────

const BY_ID = new Map(INDICATORS.map((def) => [def.id, def]));
export const indicatorDef = (id: string) => BY_ID.get(id);

const HEX = /^#[0-9a-f]{6}$/i;

function clampParam(def: ParamDef, value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : def.default;
  const clamped = Math.min(def.max, Math.max(def.min, n));
  // Keep to the step's precision so 0.1 + 0.2 never shows up as 0.30000000000000004.
  const decimals = (String(def.step).split('.')[1] ?? '').length;
  return Number(clamped.toFixed(decimals));
}

export function normalizeParams(def: IndicatorDef, params: Record<string, unknown> = {}): Record<string, number> {
  return Object.fromEntries(def.params.map((param) => [param.key, clampParam(param, params[param.key])]));
}

let counter = 0;
const newUid = () => `${Date.now().toString(36)}${(counter += 1).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A fresh instance with default settings; its first colour avoids ones already on the chart. */
export function createIndicator(type: string, existing: IndicatorInstance[] = []): IndicatorInstance {
  const def = BY_ID.get(type);
  if (!def) throw new Error(`Unknown indicator ${type}`);
  const colors = Object.fromEntries(def.outputs.map((output) => [output.key, output.color]));
  // Lines over the price share one pane, so a second EMA or band set must not look like the first.
  // Oscillators get a pane each and keep their usual colours.
  if (def.placement === 'price') {
    const used = new Set(existing
      .filter((item) => item.visible && indicatorDef(item.type)?.placement === 'price')
      .flatMap((item) => Object.values(item.colors)));
    const first = def.outputs.find((output) => output.style !== 'histogram');
    const free = INDICATOR_COLORS.find((color) => !used.has(color));
    if (first && used.has(first.color) && free) {
      for (const output of def.outputs) if (output.color === first.color) colors[output.key] = free;
    }
  }
  return { uid: newUid(), type, params: normalizeParams(def), visible: true, colors };
}

/** Cleans what came back from storage: unknown types dropped, parameters clamped, colours checked. */
export function sanitizeIndicators(raw: unknown): IndicatorInstance[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { uid, type, params, visible, colors, shown } = item as Partial<IndicatorInstance>;
    const def = typeof type === 'string' ? BY_ID.get(type) : undefined;
    if (!def || typeof uid !== 'string' || seen.has(uid)) return [];
    seen.add(uid);
    const cleanColors = Object.fromEntries(def.outputs.map((output) => {
      const color = colors && typeof colors === 'object' ? (colors as Record<string, unknown>)[output.key] : undefined;
      return [output.key, typeof color === 'string' && HEX.test(color) ? color : output.color];
    }));
    const cleanShown = Object.fromEntries(def.outputs
      .filter((output) => output.extra && shown && typeof shown === 'object' && (shown as Record<string, unknown>)[output.key] === true)
      .map((output) => [output.key, true]));
    const clean: IndicatorInstance = { uid, type: def.id, params: normalizeParams(def, params as Record<string, unknown>), visible: visible !== false, colors: cleanColors };
    if (Object.keys(cleanShown).length) clean.shown = cleanShown;
    return [clean];
  });
}

export const DEFAULT_INDICATORS: IndicatorInstance[] = [
  { uid: 'default-ema', type: 'ema', params: { length: 21 }, visible: true, colors: { value: MUSTARD } },
  { uid: 'default-rsi', type: 'rsi', params: { length: 14 }, visible: true, colors: { value: VIOLET } },
];

const trim = (value: number) => String(Number(value.toFixed(4)));

export function indicatorLabel(def: IndicatorDef, params: Record<string, number>): string {
  if (def.quietParams && def.params.every((param) => (params[param.key] ?? param.default) === param.default)) return def.short;
  const values = def.params.map((param) => trim(params[param.key] ?? param.default));
  return values.length ? `${def.short} ${values.join(' ')}` : def.short;
}

/** Computes every visible indicator over the bars, in the order the person arranged them. */
export function computeIndicators(bars: DollarBar[], instances: IndicatorInstance[]): ComputedIndicator[] {
  return instances.flatMap((instance) => {
    const def = BY_ID.get(instance.type);
    if (!def || !instance.visible) return [];
    const params = normalizeParams(def, instance.params);
    const computed: ComputedIndicator = { instance, def, label: indicatorLabel(def, params), series: def.compute(bars, params) };
    if (def.heat) computed.heat = def.heat(bars, params);
    return [computed];
  });
}
