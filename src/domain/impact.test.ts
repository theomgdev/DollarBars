import { describe, expect, it } from 'vitest';
import type { DollarBar } from './types';
import { flowBursts, impactAt, marketWords, mentions, tradedBetween, usualMove } from './impact';

const MIN = 60_000;

function bars(spec: Array<[minutes: number, close: number]>, start = 0): DollarBar[] {
  let time = start;
  let open = 100;
  return spec.map(([minutes, close], id) => {
    const bar: DollarBar = {
      id, bucket: id + 1, startTime: time, endTime: time + minutes * MIN - 1, open, close,
      high: Math.max(open, close), low: Math.min(open, close), baseVolume: 10, quoteVolume: 1000,
      minuteCount: minutes, durationMs: minutes * MIN, isComplete: true,
    };
    time += minutes * MIN;
    open = close;
    return bar;
  });
}

describe('impact', () => {
  const calm = Array.from({ length: 30 }, (_, i) => [10, 100 + (i % 2 ? 0.1 : -0.1)] as [number, number]);

  it('counts dollars by the share of each candle a span covers', () => {
    const list = bars([[10, 100], [10, 101]]);
    expect(tradedBetween(list, 5 * MIN, 15 * MIN)).toBeCloseTo(1000);
  });

  it('calls an ordinary stretch quiet and a sharp, busy one moved', () => {
    const list = bars([...calm, [1, 101], [1, 102], [1, 103], [1, 104], [10, 104], [10, 104], [10, 104], [10, 104], [10, 104], [10, 104]]);
    const usual = usualMove(list, 30 * MIN);
    const quiet = impactAt(list, 50 * MIN, 30 * MIN, usual, Infinity)!;
    expect(quiet.verdict).toBe('quiet');
    const news = impactAt(list, 300 * MIN, 30 * MIN, usual, Infinity)!;
    expect(news.move).toBeGreaterThan(3);
    expect(news.flow).toBeGreaterThan(1.5);
    expect(news.verdict).toBe('moved');
  });

  it('ranks a move against the market\'s own spread of moves when there are enough of them', () => {
    const list = bars(calm);
    const scale = { usual: 0.2, sorted: Array.from({ length: 40 }, (_, k) => k / 20) };
    const impact = impactAt(list, 50 * MIN, 30 * MIN, scale, Infinity)!;
    expect(impact.rank).toBeGreaterThanOrEqual(0);
    expect(impact.rank).toBeLessThan(0.95);
    const tiny = impactAt(list, 50 * MIN, 30 * MIN, { usual: 0.01, sorted: new Array(40).fill(0.0001) }, Infinity)!;
    expect(tiny.rank).toBe(1);
    expect(tiny.verdict).toBe('moved');
  });

  it('waits while the horizon has not passed', () => {
    const list = bars(calm);
    const last = list[list.length - 1];
    expect(impactAt(list, last.startTime, 60 * MIN, undefined, last.startTime + MIN)!.verdict).toBe('pending');
    expect(impactAt(list, -MIN)).toBeUndefined();
  });

  it('joins neighbouring fast candles into one burst', () => {
    const list = bars([...calm, [1, 101], [1, 103], ...calm]);
    const found = flowBursts(list);
    expect(found).toHaveLength(1);
    expect(found[0].candles).toBe(2);
    expect(found[0].speed).toBe(10);
    expect(found[0].move).toBeGreaterThan(2);
  });

  it('ties headlines to a market by ticker and name', () => {
    const words = marketWords('BTC', 'Bitcoin');
    expect(mentions('Bitcoin ETF flows jump', words)).toBe(true);
    expect(mentions('$BTC breaks out', words)).toBe(true);
    expect(mentions('A new method for BTCX', words)).toBe(false);
    expect(mentions('Apple earnings beat', marketWords('AAPL', 'Apple Inc.'))).toBe(true);
    // Names match whole words only, and common words don't tie a headline to a market.
    expect(mentions('Markets rally together', marketWords('ETH', 'Ethereum'))).toBe(false);
    expect(mentions('Ether slips', marketWords('ETH', 'Ethereum'))).toBe(true);
    expect(mentions('Bank of America lifts forecast', marketWords('BAC', 'Bank of America Corp'))).toBe(false);
    expect(mentions('Binance lists a new token', marketWords('BNB', 'BNB'))).toBe(false);
  });
});
