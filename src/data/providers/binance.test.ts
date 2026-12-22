import { afterEach, describe, expect, it, vi } from 'vitest';
import { binance, parseKlines, resetBinanceHost, splitSymbol } from './binance';
import { ProviderContext } from './types';

afterEach(() => { vi.unstubAllGlobals(); resetBinanceHost(); });

const row = (t: number) => [t, '1.0', '2.0', '0.5', '1.5', '10', t + 59_999, '15', 3, '0', '0', '0'];

describe('binance', () => {
  it('splits symbols on the longest known quote', () => {
    expect(splitSymbol('BTCFDUSD')).toEqual({ base: 'BTC', quote: 'FDUSD' });
    expect(splitSymbol('ETHTRY')).toEqual({ base: 'ETH', quote: 'TRY' });
    expect(splitSymbol('ethbtc')).toEqual({ base: 'ETH', quote: 'BTC' });
  });

  it('reads quote turnover from the kline row', () => {
    const [candle] = parseKlines([row(60_000)]);
    expect(candle).toMatchObject({ time: 60_000, open: 1, high: 2, low: 0.5, close: 1.5, baseVolume: 10, quoteVolume: 15 });
  });

  it('keeps the money bought by takers (field 10) and caps it at the turnover', () => {
    const withBuy = [60_000, '1.0', '2.0', '0.5', '1.5', '10', 119_999, '15', 3, '6', '9', '0'];
    const odd = [120_000, '1.0', '2.0', '0.5', '1.5', '10', 179_999, '15', 3, '6', '99', '0'];
    const [a, b] = parseKlines([withBuy, odd]);
    expect(a.buyQuoteVolume).toBe(9);
    expect(b.buyQuoteVolume).toBe(15);
  });

  it('falls back to the market-data mirror when api.binance.com is blocked', async () => {
    const hosts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      hosts.push(new URL(url).host);
      return url.includes('api.binance.com')
        ? new Response('{"msg":"restricted"}', { status: 451 })
        : new Response(JSON.stringify([row(0)]), { status: 200 });
    }));
    const ctx = new ProviderContext({ proxyTemplate: '', twelveDataKey: '' }, binance);
    const candles = await binance.fetchRange(ctx, binance.featured[0], 0, 0);
    expect(candles).toHaveLength(1);
    expect(hosts).toEqual(['api.binance.com', 'data-api.binance.vision']);
    // The working host is remembered for the next request.
    await binance.fetchRange(ctx, binance.featured[0], 0, 0);
    expect(hosts.at(-1)).toBe('data-api.binance.vision');
    expect(hosts).toHaveLength(3);
  });
});
