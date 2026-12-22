/** Shapes shared by the script worker and the app. */

export interface ScriptBar {
  /** Position in the series, 0 = oldest loaded candle. */
  index: number;
  /** When the candle closed (ms). */
  time: number;
  startTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Turnover in the quote currency. On a dollar chart this is about the same for every candle. */
  volume: number;
  /** Base units traded (shares, coins). */
  baseVolume: number;
  /** Money bought by takers (lifting the ask). NaN when the venue does not report it (only Binance does today). */
  buy: number;
  /** Money sold by takers (hitting the bid): volume − buy. NaN when unknown. */
  sell: number;
  /** How long the candle took to fill, in ms. Short = money arrived fast. */
  duration: number;
  /** 1-minute candles inside. */
  minutes: number;
  /** Still forming (live). */
  live: boolean;
}

export type InputValue = number | boolean | string;

export interface InputSpec {
  default: InputValue;
  label?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

export interface PlotSpec {
  key: string;
  label: string;
  color?: string;
  style?: 'line' | 'histogram' | 'dots';
  width?: 1 | 2 | 3;
}

export interface ScriptMeta {
  kind: 'indicator' | 'strategy';
  name: string;
  description?: string;
  /** price: drawn over the candles; pane: its own strip. */
  placement: 'price' | 'pane';
  inputs: Record<string, InputSpec>;
  plots: PlotSpec[];
  levels?: number[];
  range?: [number, number];
  /** Strategies: markets to trade together. Empty = the chart's market. */
  universe: string[];
  /** Strategies: default execution and costs. */
  execution: 'next' | 'close';
  feeBps: number;
  slippageBps: number;
  initialCapital: number;
  maxLeverage: number;
}

export interface ScriptMarker {
  index: number;
  time: number;
  text?: string;
  color?: string;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
}

export interface ScriptAlert {
  index: number;
  time: number;
  /** Start of the candle; stays the same while a live candle grows, so it names the alert. */
  startTime?: number;
  message: string;
}

/** What one script produces on one market's candles. */
export interface SeriesOutput {
  symbol: string;
  plots: PlotSpec[];
  series: Record<string, number[]>;
  markers: ScriptMarker[];
  alerts: ScriptAlert[];
  /** Strategies: target weight after each candle (NaN = hold). */
  weights?: number[];
}

export interface ScriptError {
  message: string;
  line?: number;
  column?: number;
  /** Candle being evaluated when it failed. */
  index?: number;
}

export interface TradeRecord {
  symbol: string;
  side: 'long' | 'short';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  /** Peak size held, in quote currency. */
  size: number;
  pnl: number;
  returnPct: number;
  fees: number;
  candles: number;
  open: boolean;
}

export interface Fill {
  symbol: string;
  time: number;
  price: number;
  qty: number;
  fee: number;
  /** Weight before and after. */
  from: number;
  to: number;
}

export interface Metrics {
  totalReturn: number;
  annualReturn: number;
  volatility: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  maxDrawdown: number;
  maxDrawdownDays: number;
  trades: number;
  winRate: number;
  profitFactor: number;
  avgTrade: number;
  fees: number;
  turnover: number;
  exposure: number;
  days: number;
  /** Strategy return per $1B of market turnover processed: how much of the market's flow it captured. */
  returnPerBillion: number;
  finalEquity: number;
}

export interface BacktestResult {
  equity: Array<{ time: number; value: number }>;
  benchmark: Array<{ time: number; value: number }>;
  drawdown: Array<{ time: number; value: number }>;
  allocations: Array<{ time: number; weights: Record<string, number> }>;
  trades: TradeRecord[];
  fills: Fill[];
  metrics: Metrics;
  benchmarkMetrics: Metrics;
  liquidated?: number;
}

export interface AssetInput {
  symbol: string;
  bars: ScriptBar[];
  /** 1-minute opens and closes for fills between candles. */
  minuteTimes: Float64Array;
  minuteOpens: Float64Array;
  minuteCloses: Float64Array;
}

export interface RunRequest {
  id: number;
  source: string;
  /** Other scripts by name, for use(). */
  library: Record<string, string>;
  inputs: Record<string, InputValue>;
  assets: AssetInput[];
  mode: 'indicator' | 'backtest' | 'inspect';
  settings?: Partial<Pick<ScriptMeta, 'execution' | 'feeBps' | 'slippageBps' | 'initialCapital' | 'maxLeverage'>>;
  /** Milliseconds before the run is stopped. */
  budget?: number;
  /** Account equity a strategy sees outside a backtest (paper bots). */
  equity?: number;
}

export interface RunResponse {
  id: number;
  meta?: ScriptMeta;
  outputs?: SeriesOutput[];
  backtest?: BacktestResult;
  logs: string[];
  error?: ScriptError;
  elapsed: number;
}
