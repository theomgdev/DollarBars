export type ProviderId = 'binance' | 'bybit' | 'okx' | 'coinbase' | 'yahoo' | 'twelvedata';

export type AssetClass = 'crypto' | 'stock' | 'etf' | 'index' | 'fx' | 'future' | 'fund' | 'other';

export interface Instrument {
  provider: ProviderId;
  /** The symbol exactly as the provider's API expects it (BTCUSDT, BTC-USDT, AAPL, ^GSPC …). */
  symbol: string;
  base: string;
  /** Currency the price and the turnover are quoted in (USDT, USD, TRY …). Empty when unknown yet. */
  quote: string;
  name: string;
  assetClass: AssetClass;
  exchange?: string;
  /** 24h turnover in quote currency, when the provider's listing includes it. */
  volume24h?: number;
  change24h?: number;
  lastPrice?: number;
}

export interface MinuteCandle {
  /** Milliseconds since Unix epoch — the opening instant of this source minute. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Traded base-asset quantity (shares for stocks). */
  baseVolume: number;
  /** Executed quote notional. For providers without native turnover it is estimated, see `estimated`. */
  quoteVolume: number;
  /** Number of constituent trades when the venue provides it. */
  trades?: number;
  /**
   * Quote notional bought by takers (aggressive buyers lifting the ask), when the venue reports it
   * (Binance). The rest of quoteVolume was sold by takers hitting the bid.
   */
  buyQuoteVolume?: number;
  /** True when quoteVolume was estimated as baseVolume × typical price. */
  estimated?: boolean;
}

export interface DollarBar {
  id: number;
  /** Ordinal equal-volume bucket, intentionally not a timestamp. */
  bucket: number;
  startTime: number;
  endTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  baseVolume: number;
  quoteVolume: number;
  /**
   * Of quoteVolume, the money takers bought (lifted the ask). Present only when every minute in the
   * candle reported it; quoteVolume − buyQuoteVolume is what takers sold.
   */
  buyQuoteVolume?: number;
  minuteCount: number;
  durationMs: number;
  isComplete: boolean;
  /** True when the bar includes the still-trading current minute (live, provisional). */
  isProvisional?: boolean;
}

export interface VolumeBarOptions {
  /** Target dollar/quote volume for one final bar. Must be positive. */
  threshold: number;
  /** Preserve a partially formed final bar for live charting. */
  includeIncomplete?: boolean;
}

export interface HistoryProgress {
  /** Pages finished so far for this load. */
  donePages: number;
  /** Pages this load needs in total (0 when everything came from cache). */
  totalPages: number;
  /** Source minutes received so far, cached ones included. */
  loadedCandles: number;
  /** Minutes this load expects at most (window length). */
  expectedCandles: number;
  startedAt: number;
}
