import { describe, expect, it } from 'vitest';
import type { DollarBar } from './types';
import { anchoredVwap, distanceToSegment, measure, priceOnLine } from './drawings';

function bar(index: number, close: number, quote = 1_000, minutes = 10): DollarBar {
  const start = index * minutes * 60_000;
  return {
    id: index, bucket: index + 1, startTime: start, endTime: start + (minutes - 1) * 60_000,
    open: close, high: close + 1, low: close - 1, close,
    baseVolume: quote / close, quoteVolume: quote, minuteCount: minutes, durationMs: minutes * 60_000, isComplete: true,
  };
}

describe('drawings geometry', () => {
  it('measures distance to a segment and a ray', () => {
    expect(distanceToSegment(5, 5, 0, 0, 10, 0)).toBe(5);
    expect(distanceToSegment(20, 0, 0, 0, 10, 0)).toBe(10);
    expect(distanceToSegment(20, 0, 0, 0, 10, 0, true)).toBe(0);
  });

  it('extends a line through two points', () => {
    expect(priceOnLine(0, 100, 10, 110, 20)).toBe(120);
    expect(priceOnLine(5, 100, 5, 120, 9)).toBe(120);
  });
});

describe('measure', () => {
  it('counts candles, time and dollars between two moments', () => {
    const bars = [bar(0, 100), bar(1, 102), bar(2, 104), bar(3, 106)];
    const stats = measure(bars, { time: bars[1].startTime, price: 102 }, { time: bars[3].startTime + bars[3].durationMs, price: 106 });
    expect(stats.candles).toBe(3);
    expect(stats.traded).toBeCloseTo(3_000);
    expect(stats.percent).toBeCloseTo((4 / 102) * 100);
    expect(stats.durationMs).toBe(30 * 60_000);
  });

  it('counts half a candle for half its minutes', () => {
    const bars = [bar(0, 100), bar(1, 100)];
    const stats = measure(bars, { time: 5 * 60_000, price: 100 }, { time: 10 * 60_000, price: 100 });
    expect(stats.traded).toBeCloseTo(500);
  });
});

describe('anchoredVwap', () => {
  it('averages the price paid by every dollar since the anchor', () => {
    const bars = [bar(0, 100), bar(1, 200), bar(2, 100)];
    const values = anchoredVwap(bars, bars[1].startTime);
    expect(values[0]).toBeNaN();
    expect(values[1]).toBeCloseTo(200);
    // $1,000 at 200 and $1,000 at 100: 15 coins for $2,000.
    expect(values[2]).toBeCloseTo(2_000 / 15);
  });
});
