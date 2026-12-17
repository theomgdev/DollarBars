import { describe, expect, it } from 'vitest';
import { changeOnClock, closeAt, ownChange, stepCorrelation } from './compare';
import type { DollarBar, MinuteCandle } from './types';

const M = 60_000;
const candle = (i: number, close: number, open = close): MinuteCandle => ({ time: i * M, open, high: close, low: close, close, baseVolume: 1, quoteVolume: close });
const bar = (i: number, start: number, end: number, open: number, close: number): DollarBar => ({
  id: i, bucket: i, startTime: start * M, endTime: end * M, open, high: Math.max(open, close), low: Math.min(open, close), close,
  baseVolume: 1, quoteVolume: 1, minuteCount: end - start + 1, durationMs: (end - start + 1) * M, isComplete: true,
});

describe('compare', () => {
  it('reads the close at a moment', () => {
    const list = [candle(0, 10), candle(1, 11), candle(5, 12)];
    expect(closeAt(list, -1)).toBeNaN();
    expect(closeAt(list, 1 * M)).toBe(11);
    expect(closeAt(list, 4 * M)).toBe(11);
    expect(closeAt(list, 9 * M)).toBe(12);
  });

  it('puts the other market on this market\'s candle clock', () => {
    const bars = [bar(0, 0, 1, 100, 101), bar(1, 2, 6, 101, 110)];
    const other = [candle(0, 50, 50), candle(1, 51), candle(6, 55)];
    const own = ownChange(bars);
    expect(own[0]).toBeCloseTo(1);
    expect(own[1]).toBeCloseTo(10);
    const line = changeOnClock(bars, other);
    expect(line[0]).toBeCloseTo(2);
    expect(line[1]).toBeCloseTo(10);
  });

  it('measures how two lines move together', () => {
    const a: number[] = [];
    const b: number[] = [];
    const c: number[] = [];
    let x = 0;
    for (let i = 0; i < 60; i += 1) {
      x += Math.sin(i * 1.7) * 0.5;
      a.push(x);
      b.push(x * 2);
      c.push(-x);
    }
    expect(stepCorrelation(a, b)).toBeGreaterThan(0.95);
    expect(stepCorrelation(a, c)).toBeLessThan(-0.95);
    expect(stepCorrelation(a.slice(0, 5), b.slice(0, 5))).toBeUndefined();
  });
});
