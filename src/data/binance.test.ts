import { describe, expect, it, vi } from 'vitest';
import { loadMinuteHistory } from './binance';
import type { Instrument } from '../domain/types';

const instrument: Instrument = {
  id: 'btcusdt', symbol: 'BTCUSDT', displaySymbol: 'BTC / USDT', name: 'Bitcoin', quoteAsset: 'USDT', category: 'Major', provider: 'binance',
};

const MINUTE = 60_000;
/** A real candle boundary — Binance opens every 1m candle on one. */
const ALIGNED_START = Math.floor(1_700_000_000_000 / MINUTE) * MINUTE;

const kline = (time: number) => [time, '100', '105', '95', '101', '10', time + 59_999, '1010', 12, '5', '505', '0'];

function stubPages(...pages: unknown[][]) {
  const fetchMock = vi.fn();
  for (const page of pages) fetchMock.mockResolvedValueOnce({ ok: true, json: async () => page });
  fetchMock.mockResolvedValue({ ok: true, json: async () => [] });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('loadMinuteHistory paging', () => {
  it('walks contiguous full pages when the window exceeds one page', async () => {
    const firstPage = Array.from({ length: 1_000 }, (_, index) => kline(ALIGNED_START + (index * MINUTE)));
    const secondStart = ALIGNED_START + (1_000 * MINUTE);
    const secondPage = Array.from({ length: 501 }, (_, index) => kline(secondStart + (index * MINUTE)));
    const fetchMock = stubPages(firstPage, secondPage);

    const candles = await loadMinuteHistory(instrument, {
      startAt: ALIGNED_START,
      endAt: ALIGNED_START + (1_500 * MINUTE),
    });

    expect(candles).toHaveLength(1_501);
    expect(candles[0].time).toBe(ALIGNED_START);
    expect(candles.at(-1)?.time).toBe(ALIGNED_START + (1_500 * MINUTE));

    const requestedStarts = fetchMock.mock.calls.map((call) => new URL(String(call[0])).searchParams.get('startTime'));
    expect(requestedStarts.slice(0, 2)).toEqual([String(ALIGNED_START), String(secondStart)]);
    vi.unstubAllGlobals();
  });

  it('aligns a mid-minute request down to the candle boundary', async () => {
    const fetchMock = stubPages([kline(ALIGNED_START)]);
    await loadMinuteHistory(instrument, { startAt: ALIGNED_START + 23_000, endAt: ALIGNED_START + 44_000 });

    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get('startTime')).toBe(String(ALIGNED_START));
    expect(url.searchParams.get('interval')).toBe('1m');
    vi.unstubAllGlobals();
  });

  it('does not abandon the window after a single empty page', async () => {
    const resumeStart = ALIGNED_START + (1_000 * MINUTE);
    const fetchMock = stubPages([], [kline(resumeStart)]);

    const candles = await loadMinuteHistory(instrument, {
      startAt: ALIGNED_START,
      endAt: ALIGNED_START + (1_200 * MINUTE),
    });

    expect(candles.map((candle) => candle.time)).toEqual([resumeStart]);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    vi.unstubAllGlobals();
  });

  it('falls back to the Vision mirror when the primary host rejects the page', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 451 })
      .mockResolvedValueOnce({ ok: true, json: async () => [kline(ALIGNED_START)] })
      .mockResolvedValue({ ok: true, json: async () => [] });
    vi.stubGlobal('fetch', fetchMock);

    const candles = await loadMinuteHistory(instrument, { startAt: ALIGNED_START, endAt: ALIGNED_START + MINUTE });

    expect(candles).toHaveLength(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('api.binance.com');
    expect(String(fetchMock.mock.calls[1][0])).toContain('data-api.binance.vision');
    vi.unstubAllGlobals();
  });

  it('rejects an inverted window instead of silently fetching nothing', async () => {
    await expect(loadMinuteHistory(instrument, { startAt: ALIGNED_START, endAt: ALIGNED_START - MINUTE }))
      .rejects.toThrow('must not be after');
  });
});
