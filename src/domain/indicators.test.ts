import { describe, expect, it } from 'vitest';
import type { DollarBar } from './types';
import {
  INDICATORS,
  computeIndicators,
  createIndicator,
  ema,
  indicatorLabel,
  parabolicSar,
  rsi,
  sanitizeIndicators,
  sma,
  wma,
  adx,
  superTrend,
} from './indicators';

function bar(i: number, close: number, spread = 1): DollarBar {
  const open = i === 0 ? close : close - 0.2;
  return {
    id: i, bucket: i + 1, startTime: i * 60_000, endTime: (i + 1) * 60_000,
    open, high: Math.max(open, close) + spread / 2, low: Math.min(open, close) - spread / 2, close,
    baseVolume: 1_000_000 / close, quoteVolume: 1_000_000, minuteCount: 1, durationMs: 60_000, isComplete: true,
  };
}

/** A deterministic wandering price. */
function walk(count: number): DollarBar[] {
  let price = 100;
  let seed = 7;
  return Array.from({ length: count }, (_, i) => {
    seed = (seed * 16807) % 2147483647;
    const step = (seed / 2147483647) - 0.5;
    price *= 1 + step * 0.02;
    // Takers lean the way the candle moved, with some noise: about 40–60% bought.
    return { ...bar(i, price, price * 0.004), buyQuoteVolume: 1_000_000 * (0.5 + step * 0.15 + Math.sin(i) * 0.03) };
  });
}

describe('moving averages', () => {
  it('SMA averages the window and waits for enough values', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([NaN, NaN, 2, 3, 4]);
  });

  it('EMA is seeded with the SMA, then weighs recent values more', () => {
    expect(ema([1, 2, 3, 4, 5], 3)).toEqual([NaN, NaN, 2, 3, 4]);
    const out = ema([2, 2, 2, 10], 3);
    expect(out[3]).toBeCloseTo(6);
  });

  it('EMA skips leading gaps, so it can smooth another indicator', () => {
    expect(ema([NaN, NaN, 1, 2, 3], 2)).toEqual([NaN, NaN, NaN, 1.5, 2.5]);
  });

  it('WMA weighs the newest value most', () => {
    expect(wma([1, 2, 3], 3)[2]).toBeCloseTo((1 + 4 + 9) / 6);
  });
});

describe('RSI', () => {
  it('matches the textbook Wilder example', () => {
    const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0, 46.03, 46.41, 46.22, 45.64];
    const out = rsi(closes, 14);
    expect(out.slice(0, 14).every(Number.isNaN)).toBe(true);
    expect(out[14]).toBeCloseTo(70.46, 0);
    expect(out[19]).toBeLessThan(out[14]);
  });

  it('is 100 when every candle closes higher and 50 when nothing moves', () => {
    expect(rsi([1, 2, 3, 4, 5, 6], 3).at(-1)).toBe(100);
    expect(rsi([5, 5, 5, 5, 5], 3).at(-1)).toBe(50);
  });
});

describe('trend indicators', () => {
  it('Parabolic SAR trails under a rising market', () => {
    const bars = Array.from({ length: 40 }, (_, i) => bar(i, 100 + i));
    const sar = parabolicSar(bars, 0.02, 0.02, 0.2);
    for (let i = 5; i < bars.length; i += 1) expect(sar[i]).toBeLessThan(bars[i].low);
  });

  it('SuperTrend flips to the downtrend line when price breaks down', () => {
    const bars = [...Array.from({ length: 30 }, (_, i) => bar(i, 100 + i)), ...Array.from({ length: 30 }, (_, i) => bar(30 + i, 129 - i * 3))];
    const { up, down } = superTrend(bars, 10, 3);
    expect(Number.isFinite(up[25])).toBe(true);
    expect(Number.isFinite(down[59])).toBe(true);
    expect(down[59]).toBeGreaterThan(bars[59].close);
  });

  it('ADX shows +DI leading in a steady climb', () => {
    const bars = Array.from({ length: 80 }, (_, i) => bar(i, 100 + i));
    const out = adx(bars, 14, 14);
    expect(out.plus[79]).toBeGreaterThan(out.minus[79]);
    expect(out.adx[79]).toBeGreaterThan(25);
  });
});

describe('buyers and sellers indicators', () => {
  it('stay empty on a venue without the split, and the split adds up', () => {
    const plain = walk(400).map(({ buyQuoteVolume: _drop, ...rest }) => rest);
    for (const id of ['delta', 'cvd', 'backed']) {
      const def = INDICATORS.find((item) => item.id === id)!;
      expect(def.needsFlow).toBe(true);
      const out = def.compute(plain, createIndicator(id).params);
      for (const values of Object.values(out)) expect(values.every(Number.isNaN)).toBe(true);
    }
    const bars = walk(400);
    const delta = INDICATORS.find((item) => item.id === 'delta')!.compute(bars, { length: 20 });
    expect(delta.delta[5]).toBeCloseTo(((2 * bars[5].buyQuoteVolume!) / 1_000_000 - 1) * 100, 9);
    const cvd = INDICATORS.find((item) => item.id === 'cvd')!.compute(bars, {}).value;
    expect(cvd[2]).toBeCloseTo(bars.slice(0, 3).reduce((sum, b) => sum + 2 * b.buyQuoteVolume! - b.quoteVolume, 0), 3);
  });
});

describe('the catalogue', () => {
  const bars = walk(400);

  it.each(INDICATORS.map((def) => [def.id, def] as const))('%s returns aligned, finite values with defaults', (_, def) => {
    const instance = createIndicator(def.id);
    const out = def.compute(bars, instance.params);
    expect(Object.keys(out).sort()).toEqual(def.outputs.map((output) => output.key).sort());
    for (const values of Object.values(out)) {
      expect(values).toHaveLength(bars.length);
      expect(values.some(Number.isFinite)).toBe(true);
      expect(values.every((v) => Number.isNaN(v) || Number.isFinite(v))).toBe(true);
    }
    if (def.range) {
      const [min, max] = def.range;
      for (const values of Object.values(out)) for (const v of values) if (Number.isFinite(v)) {
        expect(v).toBeGreaterThanOrEqual(min - 1e-9);
        expect(v).toBeLessThanOrEqual(max + 1e-9);
      }
    }
  });

  it('only computes the visible ones, in order', () => {
    const a = createIndicator('rsi');
    const b = { ...createIndicator('sma'), visible: false };
    const c = createIndicator('macd');
    expect(computeIndicators(bars, [a, b, c]).map((item) => item.def.id)).toEqual(['rsi', 'macd']);
  });

  it('labels carry the parameters', () => {
    const def = INDICATORS.find((item) => item.id === 'bb')!;
    expect(indicatorLabel(def, { length: 20, mult: 2.5 })).toBe('BB 20 2.5');
  });
});

describe('instances', () => {
  it('a second line of the same kind gets another colour', () => {
    const first = createIndicator('ema');
    const second = createIndicator('ema', [first]);
    expect(second.colors.value).not.toBe(first.colors.value);
  });

  it('stored settings are cleaned', () => {
    const cleaned = sanitizeIndicators([
      { uid: 'a', type: 'rsi', params: { length: 9999 }, visible: true, colors: { value: 'red' } },
      { uid: 'b', type: 'nope', params: {}, visible: true, colors: {} },
      { uid: 'a', type: 'ema', params: {}, visible: true, colors: {} },
      null,
      { uid: 'c', type: 'bb', params: { length: '5' }, colors: {} },
    ]);
    expect(cleaned.map((item) => item.uid)).toEqual(['a', 'c']);
    expect(cleaned[0].params.length).toBe(200);
    expect(cleaned[0].colors.value).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cleaned[1].params).toEqual({ length: 20, mult: 2 });
    expect(cleaned[1].visible).toBe(true);
    expect(sanitizeIndicators('junk')).toEqual([]);
  });
});

describe('colours', () => {
  it('a second band set moves both bands to one new colour', () => {
    const first = createIndicator('sma');
    const bands = createIndicator('bb', [first]);
    expect(bands.colors.upper).toBe(bands.colors.lower);
    expect(bands.colors.upper).not.toBe(first.colors.value);
  });

  it('oscillators keep their usual colours', () => {
    const macd = createIndicator('macd');
    const stoch = createIndicator('stoch', [macd]);
    expect(stoch.colors.k).toBe(INDICATORS.find((def) => def.id === 'stoch')!.outputs[0].color);
  });
});
