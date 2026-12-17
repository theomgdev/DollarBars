import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Instrument, MinuteCandle } from '../domain/types';
import { MarketError } from './http';
import { clearHistoryCache, loadHistory, mergeCandles, missingSegments, pages } from './history';
import { MINUTE, ProviderContext, type Provider } from './providers/types';

const T0 = Date.UTC(2026, 0, 5, 0, 0);
const candle = (time: number): MinuteCandle => ({ time, open: 1, high: 1, low: 1, close: 1, baseVolume: 1, quoteVolume: 1 });
const instrument: Instrument = { provider: 'binance', symbol: 'TESTUSDT', base: 'TEST', quote: 'USDT', name: 'Test', assetClass: 'crypto' };

function fakeProvider(fetchRange: Provider['fetchRange']): Provider {
  return {
    id: 'binance', label: 'Fake', blurb: '', assetClasses: ['crypto'], maxHistoryDays: 90, pageMinutes: () => 10, concurrency: 3,
    quoteVolume: 'native', live: 'poll', pollMs: 10_000, featured: [], fromSymbol: () => instrument, fetchRange,
  };
}
const range = (from: number, to: number) => {
  const out: MinuteCandle[] = [];
  for (let t = from; t <= to; t += MINUTE) out.push(candle(t));
  return out;
};

beforeEach(() => clearHistoryCache());

describe('history paging', () => {
  it('finds only the uncovered head and tail', () => {
    expect(missingSegments(undefined, T0, T0 + 9 * MINUTE)).toEqual([{ from: T0, to: T0 + 9 * MINUTE }]);
    const entry = { coveredFrom: T0 + 5 * MINUTE, coveredTo: T0 + 9 * MINUTE };
    expect(missingSegments(entry, T0, T0 + 12 * MINUTE)).toEqual([
      { from: T0, to: T0 + 4 * MINUTE },
      { from: T0 + 10 * MINUTE, to: T0 + 12 * MINUTE },
    ]);
    expect(missingSegments(entry, T0 + 6 * MINUTE, T0 + 8 * MINUTE)).toEqual([]);
    // A later window apart from the cache also loads the minutes in between.
    expect(missingSegments(entry, T0 + 15 * MINUTE, T0 + 20 * MINUTE)).toEqual([{ from: T0 + 10 * MINUTE, to: T0 + 20 * MINUTE }]);
  });

  it('splits segments into inclusive pages without overlap', () => {
    const result = pages([{ from: T0, to: T0 + 24 * MINUTE }], 10);
    expect(result).toEqual([
      { from: T0, to: T0 + 9 * MINUTE },
      { from: T0 + 10 * MINUTE, to: T0 + 19 * MINUTE },
      { from: T0 + 20 * MINUTE, to: T0 + 24 * MINUTE },
    ]);
  });

  it('merges and de-duplicates candles by time', () => {
    const merged = mergeCandles([candle(T0 + MINUTE), candle(T0)], [{ ...candle(T0 + MINUTE), close: 2 }]);
    expect(merged.map((item) => item.time)).toEqual([T0, T0 + MINUTE]);
    expect(merged[1].close).toBe(2);
  });
});

describe('loadHistory', () => {
  const now = T0 + 60 * MINUTE + 30_000;

  it('stops at the last closed minute and reports progress', async () => {
    const fetchRange = vi.fn(async (_ctx, _inst, from: number, to: number) => range(from, to));
    const provider = fakeProvider(fetchRange);
    const progress: number[] = [];
    const candles = await loadHistory(provider, new ProviderContext({ proxyTemplate: '', twelveDataKey: '' }, provider), instrument, T0, now, {
      now, onProgress: (item) => progress.push(item.donePages),
    });
    expect(candles.at(-1)?.time).toBe(T0 + 59 * MINUTE);
    expect(candles).toHaveLength(60);
    expect(fetchRange).toHaveBeenCalledTimes(6);
    expect(progress.at(-1)).toBe(6);
  });

  it('only downloads what the cache is missing', async () => {
    const fetchRange = vi.fn(async (_ctx, _inst, from: number, to: number) => range(from, to));
    const provider = fakeProvider(fetchRange);
    const ctx = new ProviderContext({ proxyTemplate: '', twelveDataKey: '' }, provider);
    await loadHistory(provider, ctx, instrument, T0 + 30 * MINUTE, now, { now });
    fetchRange.mockClear();
    const candles = await loadHistory(provider, ctx, instrument, T0, now, { now });
    expect(candles).toHaveLength(60);
    expect(fetchRange).toHaveBeenCalledTimes(3);
    expect(Math.max(...fetchRange.mock.calls.map((call) => call[3] as number))).toBe(T0 + 29 * MINUTE);
  });

  it('passes on errors that are not rate limits', async () => {
    const provider = fakeProvider(async () => { throw new MarketError('symbol', 'nope'); });
    const ctx = new ProviderContext({ proxyTemplate: '', twelveDataKey: '' }, provider);
    await expect(loadHistory(provider, ctx, instrument, T0, now, { now })).rejects.toMatchObject({ kind: 'symbol' });
  });
});
