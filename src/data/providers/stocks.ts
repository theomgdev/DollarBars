import type { AssetClass, Instrument, MinuteCandle } from '../../domain/types';
import { MarketError } from '../http';
import { estimateTurnover, finite, MINUTE, type Provider } from './types';

/** Details a provider only learns while loading candles (currency, full name). */
export const instrumentMeta = new Map<string, Partial<Instrument>>();
const metaKey = (inst: Pick<Instrument, 'provider' | 'symbol'>) => `${inst.provider}:${inst.symbol}`;
export function metaFor(inst: Pick<Instrument, 'provider' | 'symbol'>): Partial<Instrument> | undefined {
  return instrumentMeta.get(metaKey(inst));
}

/* ---------------------------------------------------------- Yahoo Finance */

const YAHOO_CHART = 'https://query1.finance.yahoo.com/v8/finance/chart';
const YAHOO_SEARCH = 'https://query2.finance.yahoo.com/v1/finance/search';
/** Yahoo serves 1-minute bars for the last 30 days only. */
const YAHOO_DEPTH = 29.5 * 24 * 60 * MINUTE;

const YAHOO_CLASS: Record<string, AssetClass> = {
  EQUITY: 'stock', ETF: 'etf', INDEX: 'index', CURRENCY: 'fx', FUTURE: 'future', CRYPTOCURRENCY: 'crypto', MUTUALFUND: 'fund',
};

function yahooInstrument(symbol: string, name = symbol, assetClass: AssetClass = 'stock', extra: Partial<Instrument> = {}): Instrument {
  return { provider: 'yahoo', symbol, base: symbol, quote: '', name, assetClass, exchange: 'Yahoo Finance', ...extra, ...metaFor({ provider: 'yahoo', symbol }) };
}

interface YahooChart {
  chart?: {
    result?: Array<{
      meta?: { currency?: string; longName?: string; shortName?: string; exchangeName?: string; instrumentType?: string };
      timestamp?: number[];
      indicators?: { quote?: Array<{ open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }> };
    }> | null;
    error?: { code?: string; description?: string } | null;
  };
}

export const yahoo: Provider = {
  id: 'yahoo',
  label: 'Yahoo Finance',
  blurb: 'Stocks, ETFs, indices, futures worldwide. Needs your CORS proxy. Last 30 days.',
  assetClasses: ['stock', 'etf', 'index', 'future', 'fund'],
  maxHistoryDays: 30,
  pageMinutes: () => 7 * 24 * 60,
  concurrency: 2,
  quoteVolume: 'estimated',
  live: 'poll',
  pollMs: 15_000,
  requires: 'proxy',
  delayNote: 'Many exchanges are delayed 15–20 minutes on Yahoo.',
  featured: [
    yahooInstrument('^GSPC', 'S&P 500', 'index'),
    yahooInstrument('^NDX', 'Nasdaq 100', 'index'),
    yahooInstrument('SPY', 'SPDR S&P 500 ETF', 'etf'),
    yahooInstrument('AAPL', 'Apple'),
    yahooInstrument('NVDA', 'NVIDIA'),
    yahooInstrument('XU100.IS', 'BIST 100', 'index'),
    yahooInstrument('THYAO.IS', 'Türk Hava Yolları'),
    yahooInstrument('GC=F', 'Gold futures', 'future'),
  ],
  fromSymbol: (symbol) => yahooInstrument(symbol.toUpperCase()),

  async searchInstruments(ctx, query, signal) {
    const params = new URLSearchParams({ q: query, quotesCount: '15', newsCount: '0', listsCount: '0' });
    const payload = await ctx.get<{ quotes?: Array<{ symbol: string; shortname?: string; longname?: string; quoteType?: string; exchDisp?: string }> }>(
      `${YAHOO_SEARCH}?${params}`, { signal },
    );
    return (payload.quotes ?? [])
      .filter((quote) => quote.symbol && quote.quoteType !== 'OPTION')
      .map((quote) => yahooInstrument(quote.symbol, quote.longname ?? quote.shortname ?? quote.symbol, YAHOO_CLASS[quote.quoteType ?? ''] ?? 'other', { exchange: quote.exchDisp }));
  },

  async fetchRange(ctx, inst, from, to, signal) {
    const earliest = Date.now() - YAHOO_DEPTH;
    if (to < earliest) return [];
    const start = Math.max(from, earliest);
    const params = new URLSearchParams({
      period1: String(Math.floor(start / 1000)),
      period2: String(Math.floor((to + MINUTE) / 1000)),
      interval: '1m',
      includePrePost: 'false',
      events: '',
    });
    let payload: YahooChart;
    try {
      payload = await ctx.get<YahooChart>(`${YAHOO_CHART}/${encodeURIComponent(inst.symbol)}?${params}`, { signal });
    } catch (error) {
      if (error instanceof MarketError && error.kind === 'symbol') throw new MarketError('symbol', `Yahoo Finance doesn't know ${inst.symbol}.`, error.detail);
      throw error;
    }
    const result = payload.chart?.result?.[0];
    if (!result) {
      const description = payload.chart?.error?.description ?? 'No chart data.';
      if (/no data|not found|delisted/i.test(description)) throw new MarketError('symbol', `Yahoo Finance has no data for ${inst.symbol}.`, description);
      throw new MarketError('server', 'Yahoo Finance returned no chart.', description);
    }
    if (result.meta) {
      instrumentMeta.set(metaKey(inst), {
        quote: result.meta.currency ?? '',
        name: result.meta.longName ?? result.meta.shortName ?? inst.name,
        exchange: result.meta.exchangeName ?? inst.exchange,
      });
    }
    const quote = result.indicators?.quote?.[0] ?? {};
    const times = result.timestamp ?? [];
    const candles: MinuteCandle[] = [];
    times.forEach((seconds, index) => {
      const open = quote.open?.[index];
      const high = quote.high?.[index];
      const low = quote.low?.[index];
      const close = quote.close?.[index];
      const volume = quote.volume?.[index] ?? 0;
      if (open == null || high == null || low == null || close == null) return;
      const time = Math.floor((seconds * 1000) / MINUTE) * MINUTE;
      if (time < from || time > to || !finite(open, high, low, close, volume)) return;
      candles.push({ time, open, high, low, close, baseVolume: volume, quoteVolume: estimateTurnover(volume, high, low, close), estimated: true });
    });
    return candles;
  },
};

/* ------------------------------------------------------------ Twelve Data */

const TWELVE = 'https://api.twelvedata.com';

const TWELVE_CLASS: Record<string, AssetClass> = {
  'Common Stock': 'stock', ETF: 'etf', Index: 'index', 'Physical Currency': 'fx', 'Digital Currency': 'crypto',
  'Mutual Fund': 'fund', REIT: 'stock', 'Depositary Receipt': 'stock', 'Preferred Stock': 'stock',
};

function twelveInstrument(symbol: string, name = symbol, assetClass: AssetClass = 'stock', extra: Partial<Instrument> = {}): Instrument {
  return { provider: 'twelvedata', symbol, base: symbol.split(':')[0], quote: '', name, assetClass, ...extra, ...metaFor({ provider: 'twelvedata', symbol }) };
}

function utcStamp(time: number): string {
  return new Date(time).toISOString().slice(0, 19).replace('T', ' ');
}

interface TwelveSeries {
  status?: string;
  code?: number;
  message?: string;
  meta?: { currency?: string; currency_quote?: string; exchange?: string; type?: string };
  values?: Array<{ datetime: string; open: string; high: string; low: string; close: string; volume?: string }>;
}

export const twelveData: Provider = {
  id: 'twelvedata',
  label: 'Twelve Data',
  blurb: 'US & global stocks, ETFs, indices. Free API key, 8 requests a minute.',
  assetClasses: ['stock', 'etf', 'index', 'fx'],
  maxHistoryDays: 30,
  // Stocks trade ~6.5h a day, so a week fits one 5,000-row page; 24h markets need shorter pages.
  pageMinutes: (inst) => (['stock', 'etf', 'index', 'fund'].includes(inst.assetClass) ? 7 * 24 * 60 : 3 * 24 * 60),
  concurrency: 1,
  quoteVolume: 'estimated',
  live: 'poll',
  pollMs: 60_000,
  requires: 'apiKey',
  delayNote: 'The free plan refreshes once a minute to save API credits.',
  featured: [
    twelveInstrument('AAPL', 'Apple'),
    twelveInstrument('MSFT', 'Microsoft'),
    twelveInstrument('NVDA', 'NVIDIA'),
    twelveInstrument('TSLA', 'Tesla'),
    twelveInstrument('SPY', 'SPDR S&P 500 ETF', 'etf'),
    twelveInstrument('QQQ', 'Invesco QQQ', 'etf'),
  ],
  fromSymbol: (symbol) => twelveInstrument(symbol.toUpperCase()),

  async searchInstruments(ctx, query, signal) {
    const params = new URLSearchParams({ symbol: query, outputsize: '20' });
    const payload = await ctx.get<{ data?: Array<{ symbol: string; instrument_name: string; exchange: string; instrument_type: string; currency: string }> }>(
      `${TWELVE}/symbol_search?${params}`, { signal },
    );
    return (payload.data ?? []).map((row) => twelveInstrument(`${row.symbol}:${row.exchange}`, row.instrument_name, TWELVE_CLASS[row.instrument_type] ?? 'other', {
      quote: row.currency, exchange: row.exchange,
    }));
  },

  async fetchRange(ctx, inst, from, to, signal) {
    const key = ctx.settings.twelveDataKey.trim();
    if (!key) throw new MarketError('config', 'Twelve Data needs a free API key. Add it in Settings.');
    const [symbol, exchange] = inst.symbol.split(':');
    const params = new URLSearchParams({
      symbol, interval: '1min', timezone: 'UTC', order: 'ASC', outputsize: '5000',
      start_date: utcStamp(from), end_date: utcStamp(to), apikey: key,
    });
    if (exchange) params.set('exchange', exchange);
    const payload = await ctx.get<TwelveSeries>(`${TWELVE}/time_series?${params}`, { signal });
    if (payload.status === 'error') {
      if (payload.code === 429) throw new MarketError('rate', 'Twelve Data allows 8 requests a minute on the free plan.', payload.message);
      if (payload.code === 401 || payload.code === 403) throw new MarketError('config', 'Twelve Data rejected the API key or this plan lacks the symbol.', payload.message);
      if (/no data is available/i.test(payload.message ?? '')) return [];
      throw new MarketError('symbol', `Twelve Data couldn't load ${inst.symbol}.`, payload.message);
    }
    if (payload.meta) {
      instrumentMeta.set(metaKey(inst), { quote: payload.meta.currency ?? payload.meta.currency_quote ?? '', exchange: payload.meta.exchange });
    }
    return (payload.values ?? []).map((row): MinuteCandle => {
      const open = Number(row.open);
      const high = Number(row.high);
      const low = Number(row.low);
      const close = Number(row.close);
      const volume = Number(row.volume ?? 0);
      return { time: Date.parse(`${row.datetime.replace(' ', 'T')}Z`), open, high, low, close, baseVolume: volume, quoteVolume: estimateTurnover(volume, high, low, close), estimated: true };
    }).filter((candle) => finite(candle.time, candle.open, candle.close, candle.quoteVolume) && candle.time >= from && candle.time <= to);
  },
};
