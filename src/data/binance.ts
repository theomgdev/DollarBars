import type { Instrument, MinuteCandle } from '../domain/types';

const PRIMARY_API = 'https://api.binance.com';
const FALLBACK_API = 'https://data-api.binance.vision';
const PAGE_SIZE = 1_000;
const MINUTE_MS = 60_000;

export class MarketDataError extends Error {
  constructor(message: string, readonly causes: unknown[] = []) {
    super(message);
    this.name = 'MarketDataError';
  }
}

export interface LoadMinuteHistoryOptions {
  /** Oldest point requested. Default: 30 days to protect first-use browser memory. */
  startAt?: number;
  /** Newest point requested. Defaults to current time. */
  endAt?: number;
  /** Signal to stop an ongoing paginated backfill. */
  signal?: AbortSignal;
  onProgress?: (progress: { loadedCandles: number; receivedPages: number; requestedPages: number; oldestLoadedAt?: number }) => void;
}

type BinanceKline = [
  number,
  string,
  string,
  string,
  string,
  string,
  number,
  string,
  number,
  string,
  string,
  string,
];

function parseKlines(payload: unknown): MinuteCandle[] {
  if (!Array.isArray(payload)) throw new Error('Venue returned a non-array kline response.');
  return (payload as BinanceKline[]).map((item) => ({
    time: item[0],
    open: Number(item[1]),
    high: Number(item[2]),
    low: Number(item[3]),
    close: Number(item[4]),
    baseVolume: Number(item[5]),
    quoteVolume: Number(item[7]),
    trades: Number(item[8]),
  })).filter((candle) => (
    Number.isFinite(candle.time)
    && Number.isFinite(candle.open)
    && Number.isFinite(candle.high)
    && Number.isFinite(candle.low)
    && Number.isFinite(candle.close)
    && Number.isFinite(candle.baseVolume)
    && Number.isFinite(candle.quoteVolume)
  ));
}

async function fetchPage(
  baseUrl: string,
  symbol: string,
  startTime: number,
  endTime: number,
  signal?: AbortSignal,
): Promise<MinuteCandle[]> {
  const url = new URL('/api/v3/klines', baseUrl);
  url.search = new URLSearchParams({
    symbol,
    interval: '1m',
    startTime: String(startTime),
    endTime: String(endTime),
    limit: String(PAGE_SIZE),
  }).toString();

  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${baseUrl}: HTTP ${response.status}`);
  return parseKlines(await response.json());
}

async function fetchPageWithFallback(
  symbol: string,
  startTime: number,
  endTime: number,
  signal?: AbortSignal,
): Promise<MinuteCandle[]> {
  const errors: unknown[] = [];
  for (const endpoint of [PRIMARY_API, FALLBACK_API]) {
    // Re-check before each host: a cancel during the previous attempt must not
    // buy the aborted load one more round-trip.
    if (signal?.aborted) throw new DOMException('History load cancelled.', 'AbortError');
    try {
      return await fetchPage(endpoint, symbol, startTime, endTime, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      errors.push(error);
    }
  }
  throw new MarketDataError('Binance and its public Vision mirror both rejected this page.', errors);
}

/**
 * Fetches chronological one-minute OHLCV pages. Binance returns native executed
 * quote turnover, so USDT pairs do not need a price×volume approximation.
 */
export async function loadMinuteHistory(
  instrument: Instrument,
  options: LoadMinuteHistoryOptions = {},
): Promise<MinuteCandle[]> {
  const endAt = options.endAt ?? Date.now();
  const startAt = options.startAt ?? endAt - (30 * 24 * 60 * MINUTE_MS);
  if (startAt > endAt) throw new Error('History start must not be after its end.');
  const candles: MinuteCandle[] = [];
  // Exchange candles open on exact minute boundaries. Aligning avoids losing one
  // candle on every page because a wall-clock request began mid-minute.
  let cursor = Math.floor(startAt / MINUTE_MS) * MINUTE_MS;
  const finalMinute = Math.floor(endAt / MINUTE_MS) * MINUTE_MS;
  let pages = 0;
  const requestedPages = Math.max(1, Math.ceil((finalMinute - cursor + MINUTE_MS) / (PAGE_SIZE * MINUTE_MS)));
  let consecutiveEmptyPages = 0;
  const MAX_CONSECUTIVE_EMPTY_PAGES = 3;

  while (cursor <= finalMinute) {
    if (options.signal?.aborted) throw new DOMException('History load cancelled.', 'AbortError');
    // endTime is inclusive. A 1,000-candle page is 1,000 whole source minutes.
    const pageEnd = Math.min(finalMinute + MINUTE_MS - 1, cursor + (PAGE_SIZE * MINUTE_MS) - 1);
    const page = await fetchPageWithFallback(instrument.symbol, cursor, pageEnd, options.signal);
    pages += 1;

    if (page.length === 0) {
      consecutiveEmptyPages += 1;
      if (consecutiveEmptyPages >= MAX_CONSECUTIVE_EMPTY_PAGES) break;
      cursor = pageEnd + 1;
      options.onProgress?.({
        loadedCandles: candles.length,
        receivedPages: pages,
        requestedPages,
        oldestLoadedAt: candles[0]?.time,
      });
      continue;
    }
    consecutiveEmptyPages = 0;
    candles.push(...page);
    const last = page.at(-1);
    if (!last || last.time < cursor) break;
    cursor = last.time + MINUTE_MS;

    options.onProgress?.({
      loadedCandles: candles.length,
      receivedPages: pages,
      requestedPages,
      oldestLoadedAt: candles[0]?.time,
    });
  }

  return dedupeChronological(candles);
}

export function dedupeChronological(candles: readonly MinuteCandle[]): MinuteCandle[] {
  const unique = new Map<number, MinuteCandle>();
  for (const candle of candles) unique.set(candle.time, candle);
  return [...unique.values()].sort((a, b) => a.time - b.time);
}

export async function listBinanceSymbols(signal?: AbortSignal): Promise<Instrument[]> {
  const url = new URL('/api/v3/exchangeInfo', PRIMARY_API);
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Unable to read Binance instrument universe (${response.status}).`);
  const data = await response.json() as { symbols?: Array<{ symbol: string; baseAsset: string; quoteAsset: string; status: string }> };

  return (data.symbols ?? [])
    .filter((symbol) => symbol.status === 'TRADING' && ['USDT', 'USDC', 'FDUSD'].includes(symbol.quoteAsset))
    .map((symbol) => ({
      id: symbol.symbol.toLowerCase(),
      symbol: symbol.symbol,
      displaySymbol: `${symbol.baseAsset} / ${symbol.quoteAsset}`,
      name: symbol.baseAsset,
      quoteAsset: symbol.quoteAsset,
      category: 'Major' as const,
      provider: 'binance' as const,
    }));
}
