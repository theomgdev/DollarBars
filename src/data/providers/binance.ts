import type { Instrument, MinuteCandle } from '../../domain/types';
import { MarketError } from '../http';
import { finite, MINUTE, reconnectingSocket, type Provider, type ProviderContext } from './types';

export const BINANCE_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
const SOCKET_HOSTS = ['wss://stream.binance.com:9443', 'wss://data-stream.binance.vision'];
const PAGE = 1_000;

/** Quote currencies DollarBars lists, longest first so FDUSD wins over USD-ish suffixes. */
export const BINANCE_QUOTES = ['FDUSD', 'USDT', 'USDC', 'TUSD', 'TRY', 'EUR', 'BRL', 'JPY', 'BTC', 'ETH', 'BNB'];

const NAMES: Record<string, string> = {
  BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', BNB: 'BNB', XRP: 'XRP', DOGE: 'Dogecoin', ADA: 'Cardano',
  LINK: 'Chainlink', AVAX: 'Avalanche', DOT: 'Polkadot', TRX: 'TRON', LTC: 'Litecoin', SHIB: 'Shiba Inu',
  PEPE: 'Pepe', SUI: 'Sui', TON: 'Toncoin', NEAR: 'NEAR', APT: 'Aptos', ARB: 'Arbitrum', OP: 'Optimism',
  UNI: 'Uniswap', AAVE: 'Aave', ATOM: 'Cosmos', BCH: 'Bitcoin Cash', ETC: 'Ethereum Classic', FIL: 'Filecoin',
};

export function assetName(base: string): string {
  return NAMES[base] ?? base;
}

export function splitSymbol(symbol: string, quotes = BINANCE_QUOTES): { base: string; quote: string } {
  const upper = symbol.toUpperCase();
  const quote = quotes.find((candidate) => upper.endsWith(candidate) && upper.length > candidate.length);
  return quote ? { base: upper.slice(0, -quote.length), quote } : { base: upper, quote: '' };
}

/** The host that answered last; a regional block on api.binance.com is remembered for the session. */
let preferredHost = BINANCE_HOSTS[0];
export function resetBinanceHost(): void {
  preferredHost = BINANCE_HOSTS[0];
}

async function getWithFallback<T>(ctx: ProviderContext, path: string, signal?: AbortSignal): Promise<T> {
  const order = [preferredHost, ...BINANCE_HOSTS.filter((host) => host !== preferredHost)];
  let firstError: unknown;
  for (const host of order) {
    try {
      const result = await ctx.get<T>(`${host}${path}`, { signal });
      preferredHost = host;
      return result;
    } catch (error) {
      if (!(error instanceof MarketError) || !['region', 'unreachable', 'server'].includes(error.kind)) throw error;
      firstError ??= error;
    }
  }
  throw firstError;
}

type Kline = [number, string, string, string, string, string, number, string, number, string, string, ...unknown[]];

export function parseKlines(payload: unknown): MinuteCandle[] {
  if (!Array.isArray(payload)) throw new MarketError('server', 'Binance sent candles in an unexpected format.');
  const candles: MinuteCandle[] = [];
  for (const row of payload as Kline[]) {
    const candle: MinuteCandle = {
      time: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      baseVolume: Number(row[5]),
      quoteVolume: Number(row[7]),
      trades: Number(row[8]),
    };
    const buy = Number(row[10]);
    if (Number.isFinite(buy) && buy >= 0) candle.buyQuoteVolume = Math.min(buy, candle.quoteVolume);
    if (finite(candle.time, candle.open, candle.high, candle.low, candle.close, candle.baseVolume, candle.quoteVolume)) candles.push(candle);
  }
  return candles;
}

function instrument(symbol: string, extra: Partial<Instrument> = {}): Instrument {
  const { base, quote } = splitSymbol(symbol);
  return { provider: 'binance', symbol: symbol.toUpperCase(), base, quote, name: assetName(base), assetClass: 'crypto', exchange: 'Binance', ...extra };
}

export const binance: Provider = {
  id: 'binance',
  label: 'Binance',
  blurb: 'Largest spot crypto venue. Native turnover, buyers and sellers apart, live stream.',
  assetClasses: ['crypto'],
  maxHistoryDays: 90,
  pageMinutes: () => PAGE,
  concurrency: 6,
  quoteVolume: 'native',
  flowSplit: true,
  live: 'stream',
  pollMs: 10_000,
  featured: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'BTCTRY', 'ETHTRY'].map((symbol) => instrument(symbol)),
  fromSymbol: (symbol) => instrument(symbol),

  async listInstruments(ctx, signal) {
    const rows = await getWithFallback<Array<{ symbol: string; openPrice: string; lastPrice: string; quoteVolume: string; closeTime: number }>>(
      ctx, '/api/v3/ticker/24hr?type=MINI', signal,
    );
    if (!Array.isArray(rows)) throw new MarketError('server', 'Binance sent its market list in an unexpected format.');
    const freshAfter = Date.now() - (2 * 24 * 60 * MINUTE);
    return rows
      .filter((row) => row.closeTime > freshAfter && Number(row.quoteVolume) > 0)
      .map((row) => {
        const open = Number(row.openPrice);
        const last = Number(row.lastPrice);
        return instrument(row.symbol, {
          lastPrice: last,
          change24h: open > 0 ? ((last - open) / open) * 100 : undefined,
          volume24h: Number(row.quoteVolume),
        });
      })
      .filter((item) => item.quote !== '');
  },

  async fetchRange(ctx, inst, from, to, signal) {
    const params = new URLSearchParams({
      symbol: inst.symbol,
      interval: '1m',
      startTime: String(from),
      endTime: String(to + MINUTE - 1),
      limit: String(PAGE),
    });
    const payload = await getWithFallback<unknown>(ctx, `/api/v3/klines?${params}`, signal);
    return parseKlines(payload).filter((candle) => candle.time >= from && candle.time <= to);
  },

  subscribe(_ctx, inst, handlers) {
    const stream = `${inst.symbol.toLowerCase()}@kline_1m`;
    // Start on the mirror when REST already found the main host blocked.
    const hosts = preferredHost === BINANCE_HOSTS[1] ? [...SOCKET_HOSTS].reverse() : SOCKET_HOSTS;
    return reconnectingSocket(hosts.map((host) => `${host}/ws/${stream}`), {
      onStatus: handlers.onStatus,
      onOpen: () => undefined,
      onMessage: (data) => {
        try {
          const message = JSON.parse(data) as { e?: string; k?: { t: number; o: string; h: string; l: string; c: string; v: string; q: string; n: number; x: boolean; Q?: string } };
          if (message.e !== 'kline' || !message.k) return;
          const k = message.k;
          const candle: MinuteCandle = {
            time: k.t, open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c),
            baseVolume: Number(k.v), quoteVolume: Number(k.q), trades: k.n,
          };
          const buy = Number(k.Q);
          if (k.Q !== undefined && Number.isFinite(buy) && buy >= 0) candle.buyQuoteVolume = Math.min(buy, candle.quoteVolume);
          if (finite(candle.time, candle.open, candle.close, candle.quoteVolume)) handlers.onMinute(candle, k.x);
        } catch {
          // A malformed frame is skipped; the next one carries the full minute state again.
        }
      },
    });
  },
};
