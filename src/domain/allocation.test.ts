import { describe, expect, it } from 'vitest';
import { GrowthEngine, TempoCompass, basketCompass, growthCompass, kellyWeights, projectCapped, shrinkCovariance, type PriceBar } from './allocation';
import { INDICATORS } from './indicators';
import { readBasket } from './basket';
import type { DollarBar, MinuteCandle } from './types';

const HALF_HOUR = 1_800_000;

/** Deterministic log-normal walk with a given drift and volatility per candle. */
function walk(count: number, drift: number, vol: number, seed = 11, start = 100): PriceBar[] {
  let s = seed;
  let price = start;
  const gauss = () => {
    s = (s * 16807) % 2147483647;
    const u = s / 2147483647;
    s = (s * 16807) % 2147483647;
    const v = s / 2147483647;
    return Math.sqrt(-2 * Math.log(u || 1e-12)) * Math.cos(2 * Math.PI * v);
  };
  return Array.from({ length: count }, (_, i) => {
    const open = price;
    price *= Math.exp(drift + vol * gauss());
    const high = Math.max(open, price) * (1 + vol / 3);
    const low = Math.min(open, price) * (1 - vol / 3);
    return { time: (i + 1) * HALF_HOUR, open, high, low, close: price };
  });
}

describe('Growth Compass engine', () => {
  it('never looks ahead: a reading only depends on candles up to it', () => {
    const bars = walk(3000, 0.0002, 0.01);
    const full = growthCompass(bars, { barsPerDay: 48 });
    const altered = bars.slice(0, 2000).concat(walk(1000, -0.01, 0.05, 99, bars[1999].close));
    const other = growthCompass(altered, { barsPerDay: 48 });
    for (let i = 0; i < 2000; i += 1) expect(other[i]).toEqual(full[i]);
  });

  it('leans in on a steady climb and steps out of a steady fall', () => {
    const up = growthCompass(walk(48 * 120, 0.0015, 0.006), { barsPerDay: 48 }).at(-1)!;
    const down = growthCompass(walk(48 * 120, -0.0015, 0.006, 5), { barsPerDay: 48 }).at(-1)!;
    expect(up.fraction).toBeGreaterThan(0.8);
    expect(down.fraction).toBeLessThan(0.2);
    expect(up.bestFixed).toBe(1);
    expect(down.bestFixed).toBe(0);
  });

  it('keeps every reading between zero and the cap', () => {
    const points = growthCompass(walk(5000, 0.0005, 0.02, 3), { barsPerDay: 48, maxFraction: 0.6 });
    for (const point of points) {
      if (!point) continue;
      expect(point.fraction).toBeGreaterThanOrEqual(0);
      expect(point.fraction).toBeLessThanOrEqual(0.6 + 1e-12);
      expect(point.held).toBeLessThanOrEqual(0.6 + 1e-12);
      expect(point.spread).toBeGreaterThanOrEqual(0);
    }
  });

  it('is universal: without costs or forgetting it trails the best fixed share by at most log(11)', () => {
    for (const [drift, vol, seed] of [[0.0004, 0.02, 1], [-0.0003, 0.015, 2], [0.0001, 0.03, 3]] as const) {
      const bars = walk(4000, drift, vol, seed);
      const engine = new GrowthEngine({ barsPerDay: 48, cost: 0, band: 0, ruleBand: 0, memoryDays: 1e9, families: ['fixed'] });
      let f = 0;
      let mixed = 0;
      const fixed = new Array(11).fill(0);
      let started = false;
      for (let t = 0; t < bars.length; t += 1) {
        if (t > 0 && started) {
          const R = bars[t].close / bars[t - 1].close - 1;
          mixed += Math.log(1 + f * R);
          for (let k = 0; k <= 10; k += 1) fixed[k] += Math.log(1 + (k / 10) * R);
        }
        const point = engine.push(bars[t]);
        if (point) {
          f = point.fraction;
          started = true;
        }
      }
      expect(mixed).toBeGreaterThanOrEqual(Math.max(...fixed) - Math.log(11) - 1e-9);
    }
  });

  it('trades less with a wider band', () => {
    const bars = walk(6000, 0, 0.02, 8);
    const count = (band: number) => {
      const points = growthCompass(bars, { barsPerDay: 48, band });
      // Turnover: how far the held share moves beyond where the price alone carried it.
      let turnover = 0;
      for (let i = 1; i < points.length; i += 1) {
        if (!points[i] || !points[i - 1]) continue;
        const R = bars[i].close / bars[i - 1].close - 1;
        const was = points[i - 1]!.held;
        turnover += Math.abs(points[i]!.held - (was * (1 + R)) / (1 + was * R));
      }
      return turnover;
    };
    expect(count(0.1)).toBeLessThan(count(0.01));
  });
});

describe('Tempo Compass', () => {
  /** Minutes per candle: quick in rallies (money rushing in), slow in falls. */
  const tempoBars = (count: number, seed: number) => {
    let s = seed;
    let price = 100;
    return Array.from({ length: count }, (_, i) => {
      s = (s * 16807) % 2147483647;
      const fast = Math.floor(i / 300) % 2 === 0;
      const r = (fast ? 0.0015 : -0.0012) + ((s / 2147483647) - 0.5) * 0.01;
      const open = price;
      price *= Math.exp(r);
      return { time: (i + 1) * HALF_HOUR, open, high: Math.max(open, price), low: Math.min(open, price), close: price, minutes: fast ? 12 : 60 };
    });
  };

  it('holds 50% until it has seen 20 days, then learns to lean in when candles fill fast', () => {
    const bars = tempoBars(48 * 200, 3);
    const engine = new TempoCompass({ barsPerDay: 48 });
    const points = bars.map((bar) => engine.push(bar));
    const early = points.slice(0, 48 * 19).filter(Boolean);
    for (const p of early) expect(p!.fraction).toBeCloseTo(0.5, 6);
    const last = points.at(-1)!;
    expect(last.leaning).toBe(true);
    expect(last.tilt).toBeGreaterThan(0.45);
    // In a fast stretch it holds more than in a slow one.
    const fastAt = points[9250]!; // block 30 fills fast
    const slowAt = points[9550]!; // block 31 fills slowly
    expect(fastAt.tempo).toBeGreaterThan(slowAt.tempo);
    expect(fastAt.fraction).toBeGreaterThan(slowAt.fraction);
  });

  it('never looks ahead and stays within 0 and the cap', () => {
    const bars = tempoBars(48 * 60, 9);
    const run = (list: typeof bars) => {
      const e = new TempoCompass({ barsPerDay: 48, maxFraction: 0.8 });
      return list.map((bar) => e.push(bar));
    };
    const full = run(bars);
    const cut = run(bars.slice(0, 48 * 40));
    for (let i = 0; i < cut.length; i += 1) expect(cut[i]).toEqual(full[i]);
    for (const p of full) if (p) {
      expect(p.held).toBeGreaterThanOrEqual(0);
      expect(p.held).toBeLessThanOrEqual(0.8 + 1e-12);
    }
  });
});

describe('portfolio helpers', () => {
  it('projects onto the capped budget', () => {
    expect(projectCapped([0.2, 0.3], 1, 1)).toEqual([0.2, 0.3]);
    const p = projectCapped([0.9, 0.9, 0.9], 0.5, 1);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    for (const w of p) expect(w).toBeLessThanOrEqual(0.5);
    expect(projectCapped([-1, 2], 0.7, 1)).toEqual([0, 0.7]);
  });

  it('Kelly weights match μ/σ² for independent markets and respect the budget', () => {
    const w = kellyWeights([0.0002, 0.0001], [[0.001, 0], [0, 0.002]]);
    expect(w[0]).toBeCloseTo(0.2, 3);
    expect(w[1]).toBeCloseTo(0.05, 3);
    const all = kellyWeights([0.01, 0.01], [[0.001, 0], [0, 0.001]], { cap: 0.6 });
    expect(all[0] + all[1]).toBeLessThanOrEqual(1 + 1e-9);
    expect(all[0]).toBeLessThanOrEqual(0.6 + 1e-9);
  });

  it('shrinks correlations toward their average and keeps variances', () => {
    const c = shrinkCovariance([[1, 0.9, 0.1], [0.9, 1, 0.5], [0.1, 0.5, 1]], 1);
    expect(c[0][0]).toBe(1);
    expect(c[0][1]).toBeCloseTo(0.5, 9);
    expect(c[1][2]).toBeCloseTo(0.5, 9);
  });
});

describe('basket compass', () => {
  const series = (bars: PriceBar[]) => bars.map((bar) => bar.close);

  it('stays fully funded or less, never short, and favours the market that keeps rising', () => {
    const a = series(walk(48 * 150, 0.0012, 0.006, 21));
    const b = series(walk(48 * 150, -0.0008, 0.012, 22));
    const own = [a.map(() => 0.9), b.map(() => 0.1)];
    const points = basketCompass({ prices: [a, b], own, barsPerDay: 48 });
    for (const point of points) {
      if (!point) continue;
      for (const w of point.weights) expect(w).toBeGreaterThanOrEqual(0);
      expect(point.weights.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(1 + 1e-9);
    }
    const last = points.at(-1)!;
    expect(last.weights[0]).toBeGreaterThan(last.weights[1]);
    expect(last.weights[0]).toBeGreaterThan(0.5);
  });

  it('never looks ahead', () => {
    const a = series(walk(3000, 0.0003, 0.01, 31));
    const b = series(walk(3000, 0.0001, 0.02, 32));
    const own = [a.map(() => 0.5), b.map(() => 0.5)];
    const full = basketCompass({ prices: [a, b], own, barsPerDay: 48 });
    const cut = basketCompass({ prices: [a.slice(0, 1500), b.slice(0, 1500)], own: own.map((o) => o.slice(0, 1500)), barsPerDay: 48 });
    for (let i = 0; i < 1500; i += 1) expect(cut[i]).toEqual(full[i]);
  });

  it('reads a basket from minute candles on the chart market’s dollar clock', () => {
    const minutes = (drift: number, seed: number): MinuteCandle[] => walk(60 * 24 * 10, drift, 0.002, seed).map((bar, i) => ({
      time: i * 60_000, open: bar.open, high: bar.high, low: bar.low, close: bar.close, baseVolume: 10, quoteVolume: 10 * bar.close * (1 + (i % 7)),
    }));
    const own = minutes(0.00002, 41);
    const other = minutes(-0.00002, 42);
    const clock: DollarBar[] = [];
    for (let i = 0; i + 30 <= own.length; i += 30) {
      const slice = own.slice(i, i + 30);
      clock.push({
        id: clock.length, bucket: clock.length + 1, startTime: slice[0].time, endTime: slice[29].time,
        open: slice[0].open, high: Math.max(...slice.map((c) => c.high)), low: Math.min(...slice.map((c) => c.low)), close: slice[29].close,
        baseVolume: 300, quoteVolume: 1, minuteCount: 30, durationMs: 1_800_000, isComplete: true,
      });
    }
    const reading = readBasket(clock, [{ key: 'a', candles: own }, { key: 'b', candles: other }], { multiplier: 5 });
    expect(reading.times.length).toBe(clock.length);
    expect(reading.history).toHaveLength(2);
    expect(reading.markets[0].alone).toBeDefined();
    expect(reading.latest).toBeDefined();
    expect(reading.latest!.cash).toBeGreaterThanOrEqual(0);
  });
});

describe('Growth Compass indicator', () => {
  it('is registered, callable by name and stays in 0–100', () => {
    const def = INDICATORS.find((item) => item.id === 'compass')!;
    expect(def.name).toBe('Growth Compass');
    const bars: DollarBar[] = walk(2000, 0.0004, 0.01).map((bar, i) => ({
      id: i, bucket: i + 1, startTime: bar.time - HALF_HOUR, endTime: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close,
      baseVolume: 1, quoteVolume: 1, minuteCount: 30, durationMs: HALF_HOUR, isComplete: true,
    }));
    const out = def.compute(bars, { max: 100, memory: 90, cost: 10 });
    const values = out.allocation.filter(Number.isFinite);
    expect(values.length).toBeGreaterThan(1800);
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
    for (const v of out.universal.filter(Number.isFinite)) expect(v).toBeLessThanOrEqual(100);
  });
});

describe('Growth Compass on the chart', () => {
  it('draws only the hold line until extras are turned on', async () => {
    const { indicatorDef, createIndicator, outputShown, sanitizeIndicators } = await import('./indicators');
    const def = indicatorDef('compass')!;
    const item = createIndicator('compass');
    expect(def.outputs.filter((output) => outputShown(def, item, output.key)).map((output) => output.key)).toEqual(['allocation']);
    expect(def.outputs.every((output) => output.hint)).toBe(true);
    expect(def.howTo?.length).toBeGreaterThan(2);
    const withExtra = { ...item, shown: { universal: true } };
    expect(outputShown(def, withExtra, 'universal')).toBe(true);
    const [restored] = sanitizeIndicators([{ ...withExtra, shown: { universal: true, allocation: true, nope: true } }]);
    expect(restored.shown).toEqual({ universal: true });
    expect(sanitizeIndicators([item])[0].shown).toBeUndefined();
  });
});

describe('Growth Compass label', () => {
  it('shows settings only once they differ from the defaults', async () => {
    const { indicatorDef, indicatorLabel } = await import('./indicators');
    const def = indicatorDef('compass')!;
    expect(indicatorLabel(def, { max: 100, memory: 90, cost: 10 })).toBe('Compass');
    expect(indicatorLabel(def, { max: 50, memory: 90, cost: 10 })).toBe('Compass 50 90 10');
  });
});
