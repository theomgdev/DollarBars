export type MarketProvider = 'binance' | 'binance-vision';

export interface Instrument {
  id: string;
  symbol: string;
  displaySymbol: string;
  name: string;
  quoteAsset: string;
  category: 'Major' | 'Layer 1' | 'DeFi' | 'Meme' | 'USD Stable';
  provider: MarketProvider;
}

export interface MinuteCandle {
  /** Milliseconds since Unix epoch — the opening instant of this source minute. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Traded base-asset quantity. */
  baseVolume: number;
  /** Executed quote notional. BTCUSDT therefore represents USDT. */
  quoteVolume: number;
  /** Number of constituent trades when the venue provides it. */
  trades?: number;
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
  minuteCount: number;
  durationMs: number;
  isComplete: boolean;
}

export interface VolumeBarOptions {
  /** Target dollar/quote volume for one final bar. Must be positive. */
  threshold: number;
  /** Preserve a partially formed final bar for live charting. */
  includeIncomplete?: boolean;
}

export interface HistoryProgress {
  loadedCandles: number;
  receivedPages: number;
  requestedPages: number;
  oldestLoadedAt?: number;
}

export const FEATURED_INSTRUMENTS: Instrument[] = [
  { id: 'btcusdt', symbol: 'BTCUSDT', displaySymbol: 'BTC / USDT', name: 'Bitcoin', quoteAsset: 'USDT', category: 'Major', provider: 'binance' },
  { id: 'ethusdt', symbol: 'ETHUSDT', displaySymbol: 'ETH / USDT', name: 'Ethereum', quoteAsset: 'USDT', category: 'Layer 1', provider: 'binance' },
  { id: 'solusdt', symbol: 'SOLUSDT', displaySymbol: 'SOL / USDT', name: 'Solana', quoteAsset: 'USDT', category: 'Layer 1', provider: 'binance' },
  { id: 'bnbusdt', symbol: 'BNBUSDT', displaySymbol: 'BNB / USDT', name: 'BNB', quoteAsset: 'USDT', category: 'Layer 1', provider: 'binance' },
  { id: 'xrpusdt', symbol: 'XRPUSDT', displaySymbol: 'XRP / USDT', name: 'XRP', quoteAsset: 'USDT', category: 'Major', provider: 'binance' },
  { id: 'dogeusdt', symbol: 'DOGEUSDT', displaySymbol: 'DOGE / USDT', name: 'Dogecoin', quoteAsset: 'USDT', category: 'Meme', provider: 'binance' },
  { id: 'adausdt', symbol: 'ADAUSDT', displaySymbol: 'ADA / USDT', name: 'Cardano', quoteAsset: 'USDT', category: 'Layer 1', provider: 'binance' },
  { id: 'linkusdt', symbol: 'LINKUSDT', displaySymbol: 'LINK / USDT', name: 'Chainlink', quoteAsset: 'USDT', category: 'DeFi', provider: 'binance' },
];
