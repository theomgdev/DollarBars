import { describe, expect, it } from 'vitest';
import { backedMove, buyShare, delta, FlowSplitter, hasFlowSplit, imbalance } from './orderFlow';
import { volumeBars, withLiveMinute } from './volumeBars';
import type { DollarBar, MinuteCandle } from './types';

const minute = (time: number, quote: number, buy?: number): MinuteCandle => ({
  time, open: 1, high: 1, low: 1, close: 1, baseVolume: quote, quoteVolume: quote, ...(buy === undefined ? {} : { buyQuoteVolume: buy }),
});

function bar(i: number, open: number, close: number, bought: number | undefined): DollarBar {
  return {
    id: i, bucket: i + 1, startTime: i * 60_000, endTime: i * 60_000, open, high: Math.max(open, close), low: Math.min(open, close), close,
    baseVolume: 100, quoteVolume: 100, ...(bought === undefined ? {} : { buyQuoteVolume: bought }), minuteCount: 1, durationMs: 60_000, isComplete: true,
  };
}

/** A market where price moves with flow (b = 1 usual move per unit of imbalance) plus noise. */
function market(n: number, seed = 7) {
  let s = seed;
  const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const bars: DollarBar[] = [];
  let price = 100;
  for (let i = 0; i < n; i += 1) {
    const imb = rand() * 1.6 - 0.8;
    const move = 0.002 * imb + 0.002 * (rand() - 0.5);
    const next = price * Math.exp(move);
    bars.push(bar(i, price, next, 50 * (1 + imb)));
    price = next;
  }
  return bars;
}

describe('buyers and sellers in dollar candles', () => {
  it('reads shares, imbalance and delta, and says when the split is missing', () => {
    expect(buyShare(bar(0, 1, 1, 60))).toBeCloseTo(0.6);
    expect(imbalance(bar(0, 1, 1, 60))).toBeCloseTo(0.2);
    expect(delta(bar(0, 1, 1, 60))).toBeCloseTo(20);
    expect(buyShare(bar(0, 1, 1, undefined))).toBeUndefined();
    expect(imbalance(bar(0, 1, 1, undefined))).toBeNaN();
    expect(hasFlowSplit([bar(0, 1, 1, undefined)])).toBe(false);
    expect(hasFlowSplit([bar(0, 1, 1, 10)])).toBe(true);
  });

  it('sums the split into dollar candles only when every minute reported it', () => {
    const bars = volumeBars([minute(0, 50, 30), minute(60_000, 50, 10), minute(120_000, 50, 25), minute(180_000, 50)], { threshold: 100 });
    expect(bars[0].buyQuoteVolume).toBe(40);
    expect(bars[1].buyQuoteVolume).toBeUndefined();
    const live = withLiveMinute(volumeBars([minute(0, 40, 30)], { threshold: 100 }), minute(60_000, 20, 5));
    expect(live.at(-1)!.buyQuoteVolume).toBe(35);
    expect(withLiveMinute(volumeBars([minute(0, 40, 30)], { threshold: 100 }), minute(60_000, 20)).at(-1)!.buyQuoteVolume).toBeUndefined();
  });

  it('learns how much a push moves price, causally', () => {
    const bars = market(3000);
    const splitter = new FlowSplitter();
    let parts = 0;
    for (const item of bars) if (splitter.push(item)) parts += 1;
    expect(parts).toBe(3000 - 200);
    // Usual move ≈ mean |0.002·imb + noise| ≈ 0.0009, so the slope is about 0.002 / 0.0009 ≈ 2 usual moves.
    expect(splitter.slope).toBeGreaterThan(1.2);
    expect(splitter.slope).toBeLessThan(3.5);
  });

  it('splits a move into paid and unpaid parts that add up to the move', () => {
    const bars = market(1500);
    const out = backedMove(bars, 50);
    const i = 1400;
    expect(out.paid[i] + out.unpaid[i]).toBeCloseTo(out.move[i], 9);
    const total = Math.log(bars[i].close / bars[i - 49].open) * 100;
    expect(out.move[i]).toBeCloseTo(total, 6);
    // Flow drives this market, so the paid part follows the move closely.
    let agree = 0;
    for (let k = 600; k < 1500; k += 1) if (Math.sign(out.paid[k]) === Math.sign(out.move[k])) agree += 1;
    expect(agree / 900).toBeGreaterThan(0.75);
    expect(backedMove(bars.map((b) => ({ ...b, buyQuoteVolume: undefined })), 50).paid.every((v) => Number.isNaN(v))).toBe(true);
  });
});
