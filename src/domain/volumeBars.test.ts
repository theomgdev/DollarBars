import { describe, expect, it } from 'vitest';
import { peakMinuteNotional, volumeBars, withLiveMinute } from './volumeBars';
import type { MinuteCandle } from './types';

const minute = (offset: number, quoteVolume: number, partial: Partial<MinuteCandle> = {}): MinuteCandle => ({
  time: offset * 60_000,
  open: 100 + offset,
  high: 102 + offset,
  low: 99 + offset,
  close: 101 + offset,
  baseVolume: quoteVolume / 100,
  quoteVolume,
  ...partial,
});

describe('volumeBars', () => {
  it('uses the historical peak source minute as an indivisible unit', () => {
    const source = [minute(0, 500), minute(1, 1_000), minute(2, 300)];
    expect(peakMinuteNotional(source)).toBe(1_000);
  });

  it('aggregates OHLC and volume without inventing an intra-minute split', () => {
    const source = [
      minute(0, 350, { open: 10, high: 13, low: 9, close: 12 }),
      minute(1, 650, { open: 12, high: 15, low: 11, close: 14 }),
    ];

    const bars = volumeBars(source, { threshold: 1_000 });
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({
      open: 10,
      high: 15,
      low: 9,
      close: 14,
      quoteVolume: 1_000,
      baseVolume: 10,
      minuteCount: 2,
      isComplete: true,
    });
  });

  it('contains a peak minute as one exact dollar bar', () => {
    const source = [minute(0, 1_000)];
    const [bar] = volumeBars(source, { threshold: 1_000 });
    expect(bar).toMatchObject({ minuteCount: 1, quoteVolume: 1_000, isComplete: true });
    expect(bar.open).toBe(source[0].open);
    expect(bar.close).toBe(source[0].close);
  });

  it('keeps the unfinished live bar instead of discarding its visible progress', () => {
    const bars = volumeBars([minute(0, 600), minute(1, 200)], { threshold: 1_000 });
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({ quoteVolume: 800, isComplete: false, minuteCount: 2 });
  });

  it('preserves zero-volume minutes in the current bar timeline', () => {
    const source = [
      minute(0, 0), minute(1, 0), minute(2, 0), minute(3, 1_000),
    ];
    const [bar] = volumeBars(source, { threshold: 1_000 });
    expect(bar).toMatchObject({ minuteCount: 4, startTime: 0, endTime: 180_000, quoteVolume: 1_000 });
  });

  it('conserves total quote and base volume across completed and forming bars', () => {
    const source = [minute(0, 600), minute(1, 700), minute(2, 200), minute(3, 500)];
    const bars = volumeBars(source, { threshold: 1_000 });
    expect(bars.reduce((sum, bar) => sum + bar.quoteVolume, 0)).toBe(2_000);
    expect(bars.reduce((sum, bar) => sum + bar.baseVolume, 0)).toBe(20);
  });

  it('closes a bar at a billion-scale threshold, where a fixed 1e-7 epsilon is below float resolution', () => {
    const threshold = 2_000_000_000;
    const source = [minute(0, threshold / 2), minute(1, threshold / 2)];
    const bars = volumeBars(source, { threshold });

    expect(bars).toHaveLength(1);
    expect(bars[0].isComplete).toBe(true);
    expect(bars[0].quoteVolume).toBe(threshold);
  });

  it('rejects unordered input instead of silently corrupting OHLC boundaries', () => {
    expect(() => volumeBars([minute(1, 1_000), minute(0, 1_000)], { threshold: 1_000 }))
      .toThrow('ordered from oldest to newest');
  });
});

describe('withLiveMinute', () => {
  const minute = (time: number, quoteVolume: number, close = 1) => ({ time, open: 1, high: Math.max(1, close), low: Math.min(1, close), close, baseVolume: quoteVolume, quoteVolume });

  it('fills the forming bar without closing it', () => {
    const closed = [minute(0, 40), minute(60_000, 40)];
    const bars = volumeBars(closed, { threshold: 100 });
    const live = withLiveMinute(bars, minute(120_000, 90, 2));
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ quoteVolume: 170, isComplete: false, isProvisional: true, close: 2, high: 2, minuteCount: 3 });
  });

  it('starts a new provisional bar after a complete one', () => {
    const bars = volumeBars([minute(0, 100)], { threshold: 100 });
    const live = withLiveMinute(bars, minute(60_000, 5));
    expect(live).toHaveLength(2);
    expect(live[1]).toMatchObject({ bucket: 2, isProvisional: true, quoteVolume: 5 });
  });

  it('ignores a live minute the bars already contain', () => {
    const bars = volumeBars([minute(0, 40)], { threshold: 100 });
    expect(withLiveMinute(bars, minute(0, 50))).toBe(bars);
  });
});
