import type { Instrument, MinuteCandle } from '../../domain/types';
import { MarketError } from '../http';
import { assetName, splitSymbol } from './binance';
import { estimateTurnover, finite, MINUTE, type Provider } from './types';

/* ------------------------------------------------------------------ Bybit */

const BYBIT = 'https://api.bybit.com';
const BYBIT_QUOTES = ['USDT', 'USDC', 'USDE', 'EUR', 'BRL', 'TRY', 'BTC', 'ETH'];

interface BybitEnvelope<T> { retCode: number; retMsg: string; result: T }

function bybitInstrument(symbol: string, extra: Partial<Instrument> = {}): Instrument {
  const { base, quote } = splitSymbol(symbol, BYBIT_QUOTES);
  return { provider: 'bybit', symbol: symbol.toUpperCase(), base, quote, name: assetName(base), assetClass: 'crypto', exchange: 'Bybit', ...extra };
}

function bybitResult<T>(envelope: BybitEnvelope<T>): T {
  if (!envelope || typeof envelope !== 'object') throw new MarketError('server', 'Bybit sent an unexpected response.');
  if (envelope.retCode === 10001 || envelope.retCode === 10002) throw new MarketError('symbol', 'Bybit rejected the request.', envelope.retMsg);
  if (envelope.retCode === 10006) throw new MarketError('rate', 'Bybit is limiting how fast DollarBars can ask for data.');
  if (envelope.retCode !== 0) throw new MarketError('server', `Bybit returned an error: ${envelope.retMsg}`);
  return envelope.result;
}

export const bybit: Provider = {
  id: 'bybit',
  label: 'Bybit',
  blurb: 'Spot crypto with native turnover. Refreshes every 10 s.',
  assetClasses: ['crypto'],
  maxHistoryDays: 90,
  pageMinutes: () => 1_000,
  concurrency: 4,
  quoteVolume: 'native',
  live: 'poll',
  pollMs: 10_000,
  featured: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'TONUSDT'].map((symbol) => bybitInstrument(symbol)),
  fromSymbol: (symbol) => bybitInstrument(symbol),

  async listInstruments(ctx, signal) {
    const envelope = await ctx.get<BybitEnvelope<{ list: Array<{ symbol: string; lastPrice: string; price24hPcnt: string; turnover24h: string }> }>>(
      `${BYBIT}/v5/market/tickers?category=spot`, { signal },
    );
    return bybitResult(envelope).list
      .map((row) => bybitInstrument(row.symbol, {
        lastPrice: Number(row.lastPrice),
        change24h: Number(row.price24hPcnt) * 100,
        volume24h: Number(row.turnover24h),
      }))
      .filter((item) => item.quote !== '' && (item.volume24h ?? 0) > 0);
  },

  async fetchRange(ctx, inst, from, to, signal) {
    const params = new URLSearchParams({ category: 'spot', symbol: inst.symbol, interval: '1', start: String(from), end: String(to), limit: '1000' });
    const envelope = await ctx.get<BybitEnvelope<{ list: string[][] }>>(`${BYBIT}/v5/market/kline?${params}`, { signal });
    const rows = bybitResult(envelope).list ?? [];
    return rows
      .map((row): MinuteCandle => ({
        time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]),
        baseVolume: Number(row[5]), quoteVolume: Number(row[6]),
      }))
      .filter((candle) => finite(candle.time, candle.open, candle.close, candle.quoteVolume) && candle.time >= from && candle.time <= to)
      .sort((a, b) => a.time - b.time);
  },
};

/* -------------------------------------------------------------------- OKX */

const OKX = 'https://www.okx.com';
interface OkxEnvelope<T> { code: string; msg: string; data: T }

function okxInstrument(symbol: string, extra: Partial<Instrument> = {}): Instrument {
  const [base = symbol, quote = ''] = symbol.toUpperCase().split('-');
  return { provider: 'okx', symbol: symbol.toUpperCase(), base, quote, name: assetName(base), assetClass: 'crypto', exchange: 'OKX', ...extra };
}

function okxData<T>(envelope: OkxEnvelope<T>): T {
  if (!envelope || typeof envelope !== 'object') throw new MarketError('server', 'OKX sent an unexpected response.');
  if (envelope.code === '51001' || envelope.code === '51000') throw new MarketError('symbol', 'OKX does not list this instrument.', envelope.msg);
  if (envelope.code === '50011') throw new MarketError('rate', 'OKX is limiting how fast DollarBars can ask for data.');
  if (envelope.code !== '0') throw new MarketError('server', `OKX returned an error: ${envelope.msg}`);
  return envelope.data;
}

export const okx: Provider = {
  id: 'okx',
  label: 'OKX',
  blurb: 'Spot crypto with native turnover. Slower history (100 min per request).',
  assetClasses: ['crypto'],
  maxHistoryDays: 30,
  pageMinutes: () => 100,
  concurrency: 4,
  quoteVolume: 'native',
  live: 'poll',
  pollMs: 10_000,
  featured: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'XRP-USDT', 'DOGE-USDT', 'OKB-USDT'].map((symbol) => okxInstrument(symbol)),
  fromSymbol: (symbol) => okxInstrument(symbol),

  async listInstruments(ctx, signal) {
    const envelope = await ctx.get<OkxEnvelope<Array<{ instId: string; last: string; open24h: string; volCcy24h: string }>>>(
      `${OKX}/api/v5/market/tickers?instType=SPOT`, { signal },
    );
    return okxData(envelope).map((row) => {
      const open = Number(row.open24h);
      const last = Number(row.last);
      return okxInstrument(row.instId, { lastPrice: last, change24h: open > 0 ? ((last - open) / open) * 100 : undefined, volume24h: Number(row.volCcy24h) });
    }).filter((item) => (item.volume24h ?? 0) > 0);
  },

  async fetchRange(ctx, inst, from, to, signal) {
    // /market/candles holds the most recent ~1,440 minutes incl. the live one; older needs /history-candles.
    const recent = from > Date.now() - (1_400 * MINUTE);
    const endpoint = recent ? 'candles' : 'history-candles';
    const params = new URLSearchParams({ instId: inst.symbol, bar: '1m', after: String(to + MINUTE), before: String(from - 1), limit: '100' });
    const envelope = await ctx.get<OkxEnvelope<string[][]>>(`${OKX}/api/v5/market/${endpoint}?${params}`, { signal });
    return okxData(envelope)
      .map((row): MinuteCandle => ({
        time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]),
        baseVolume: Number(row[5]), quoteVolume: Number(row[7] ?? row[6]),
      }))
      .filter((candle) => finite(candle.time, candle.open, candle.close, candle.quoteVolume) && candle.time >= from && candle.time <= to)
      .sort((a, b) => a.time - b.time);
  },
};

/* --------------------------------------------------------------- Coinbase */

const COINBASE = 'https://api.exchange.coinbase.com';

function coinbaseInstrument(symbol: string, extra: Partial<Instrument> = {}): Instrument {
  const [base = symbol, quote = ''] = symbol.toUpperCase().split('-');
  return { provider: 'coinbase', symbol: symbol.toUpperCase(), base, quote, name: assetName(base), assetClass: 'crypto', exchange: 'Coinbase', ...extra };
}

export const coinbase: Provider = {
  id: 'coinbase',
  label: 'Coinbase',
  blurb: 'US-regulated spot crypto in USD. Turnover estimated from size × price.',
  assetClasses: ['crypto'],
  maxHistoryDays: 30,
  pageMinutes: () => 300,
  concurrency: 3,
  quoteVolume: 'estimated',
  live: 'poll',
  pollMs: 10_000,
  featured: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'DOGE-USD', 'BTC-EUR'].map((symbol) => coinbaseInstrument(symbol)),
  fromSymbol: (symbol) => coinbaseInstrument(symbol),

  async listInstruments(ctx, signal) {
    const rows = await ctx.get<Array<{ id: string; status: string; trading_disabled: boolean }>>(`${COINBASE}/products`, { signal });
    if (!Array.isArray(rows)) throw new MarketError('server', 'Coinbase sent its market list in an unexpected format.');
    return rows.filter((row) => row.status === 'online' && !row.trading_disabled).map((row) => coinbaseInstrument(row.id));
  },

  async fetchRange(ctx, inst, from, to, signal) {
    const params = new URLSearchParams({ granularity: '60', start: new Date(from).toISOString(), end: new Date(to).toISOString() });
    const rows = await ctx.get<number[][]>(`${COINBASE}/products/${encodeURIComponent(inst.symbol)}/candles?${params}`, { signal });
    if (!Array.isArray(rows)) throw new MarketError('server', 'Coinbase sent candles in an unexpected format.');
    return rows
      .map((row): MinuteCandle => {
        const [seconds, low, high, open, close, volume] = row.map(Number);
        return { time: seconds * 1000, open, high, low, close, baseVolume: volume, quoteVolume: estimateTurnover(volume, high, low, close), estimated: true };
      })
      .filter((candle) => finite(candle.time, candle.open, candle.close, candle.quoteVolume) && candle.time >= from && candle.time <= to)
      .sort((a, b) => a.time - b.time);
  },
};
