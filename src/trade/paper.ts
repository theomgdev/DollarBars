/**
 * Paper trading: a pretend account that fills orders on live prices.
 * Everything here is pure (account in, account out) so it can be tested without a browser.
 */
import type { Instrument } from '../domain/types';

export type Side = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop';
export type Mood = 'calm' | 'confident' | 'fomo' | 'fear' | 'revenge' | 'bored';

export const MOODS: Array<{ id: Mood; label: string }> = [
  { id: 'calm', label: 'Calm' },
  { id: 'confident', label: 'Confident' },
  { id: 'fomo', label: 'Fear of missing out' },
  { id: 'fear', label: 'Nervous' },
  { id: 'revenge', label: 'Winning it back' },
  { id: 'bored', label: 'Bored' },
];

export interface PaperOrder {
  id: string;
  key: string;
  instrument: Instrument;
  side: Side;
  type: OrderType;
  qty: number;
  /** Limit or stop price. */
  price?: number;
  /** Brackets placed once this order fills. */
  takeProfit?: number;
  stopLoss?: number;
  /** Only shrinks a position (brackets and closes). */
  reduceOnly?: boolean;
  /** Orders with the same group cancel each other when one fills. */
  oco?: string;
  created: number;
  /** Who placed it: you, or a strategy running on paper. */
  source: string;
  note?: string;
  mood?: Mood;
  /** Label for brackets, e.g. "Take profit". */
  label?: string;
  /** Brackets: the trade they protect. They go when that trade ends or flips. */
  tradeId?: string;
}

export interface Position {
  key: string;
  instrument: Instrument;
  /** Positive long, negative short, in base units. */
  qty: number;
  avg: number;
  opened: number;
  /** Id of the journal trade this position belongs to. */
  tradeId: string;
}

export interface PaperFill {
  id: string;
  orderId: string;
  key: string;
  symbol: string;
  side: Side;
  qty: number;
  price: number;
  fee: number;
  time: number;
  /** Profit or loss realised by this fill. */
  realized: number;
  source: string;
}

/** One round trip, from flat to flat. The journal is built from these. */
export interface PaperTrade {
  id: string;
  key: string;
  symbol: string;
  side: 'long' | 'short';
  opened: number;
  closed?: number;
  /** Largest size held, in base units. */
  maxQty: number;
  entryAvg: number;
  exitAvg?: number;
  /** Units closed so far. */
  closedQty: number;
  realized: number;
  fees: number;
  source: string;
  note: string;
  mood?: Mood;
  /** Set when the trade was opened within 10 minutes of a losing trade closing. */
  afterLoss?: boolean;
  /** How the person rated the trade afterwards: did they follow their plan? */
  followedPlan?: boolean;
  lesson?: string;
}

export interface Account {
  start: number;
  cash: number;
  feeBps: number;
  slippageBps: number;
  leverage: number;
  positions: Record<string, Position>;
  orders: PaperOrder[];
  fills: PaperFill[];
  trades: PaperTrade[];
  created: number;
}

export const DOLLAR_QUOTES = new Set(['USD', 'USDT', 'USDC', 'FDUSD', 'TUSD', 'BUSD', 'DAI', 'USDE', 'USDP', 'PYUSD']);

export function tradable(instrument: Pick<Instrument, 'quote'>): boolean {
  return DOLLAR_QUOTES.has(instrument.quote.toUpperCase());
}

export function newAccount(start = 10_000, now = Date.now()): Account {
  return { start, cash: start, feeBps: 10, slippageBps: 2, leverage: 1, positions: {}, orders: [], fills: [], trades: [], created: now };
}

let counter = 0;
export function paperId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export type Prices = Record<string, number>;

export function positionValue(position: Position, prices: Prices): number {
  const price = prices[position.key] ?? position.avg;
  return position.qty * price;
}

export function equity(account: Account, prices: Prices): number {
  return account.cash + Object.values(account.positions).reduce((sum, position) => sum + positionValue(position, prices), 0);
}

export function openPnl(position: Position, prices: Prices): number {
  const price = prices[position.key] ?? position.avg;
  return (price - position.avg) * position.qty;
}

export function grossExposure(account: Account, prices: Prices): number {
  return Object.values(account.positions).reduce((sum, position) => sum + Math.abs(positionValue(position, prices)), 0);
}

/** Money still available to open positions, given the leverage limit. */
export function buyingPower(account: Account, prices: Prices): number {
  return Math.max(0, equity(account, prices) * account.leverage - grossExposure(account, prices));
}

export interface OrderDraft {
  instrument: Instrument;
  key: string;
  side: Side;
  type: OrderType;
  qty: number;
  price?: number;
  takeProfit?: number;
  stopLoss?: number;
  reduceOnly?: boolean;
  source?: string;
  note?: string;
  mood?: Mood;
  label?: string;
  oco?: string;
}

export interface Outcome {
  account: Account;
  error?: string;
  /** Fills made by this change, newest last. */
  fills: PaperFill[];
  /** Orders that were dropped instead of filled, with the reason. */
  dropped?: string[];
}

function signed(side: Side, qty: number): number {
  return side === 'buy' ? qty : -qty;
}

/** Checks an order against the rules before it goes on the book. */
export function validate(account: Account, draft: OrderDraft, price: number, prices: Prices): string | undefined {
  if (!tradable(draft.instrument)) return `Paper trading uses a dollar account, and ${draft.instrument.symbol} is priced in ${draft.instrument.quote || 'an unknown currency'}.`;
  if (!(draft.qty > 0) || !Number.isFinite(draft.qty)) return 'Enter an amount above zero.';
  if (!(price > 0)) return 'There is no live price for this market yet.';
  if (draft.type !== 'market' && !(draft.price && draft.price > 0)) return `Enter a ${draft.type} price.`;
  const ref = draft.type === 'market' ? price : draft.price!;
  if (draft.type === 'limit' && draft.side === 'buy' && draft.price! > price * 1.0000001) return 'A buy limit above the market would fill at once. Use a market order, or a stop to buy on a rise.';
  if (draft.type === 'limit' && draft.side === 'sell' && draft.price! < price * 0.9999999) return 'A sell limit below the market would fill at once. Use a market order, or a stop to sell on a fall.';
  if (draft.type === 'stop' && draft.side === 'buy' && draft.price! < price) return 'A buy stop has to sit above the market; it buys when price rises to it.';
  if (draft.type === 'stop' && draft.side === 'sell' && draft.price! > price) return 'A sell stop has to sit below the market; it sells when price falls to it.';
  const long = draft.side === 'buy';
  if (draft.takeProfit !== undefined && (long ? draft.takeProfit <= ref : draft.takeProfit >= ref)) return `Take profit has to be ${long ? 'above' : 'below'} the entry price.`;
  if (draft.stopLoss !== undefined && (long ? draft.stopLoss >= ref : draft.stopLoss <= ref)) return `Stop loss has to be ${long ? 'below' : 'above'} the entry price.`;
  if (draft.reduceOnly) {
    const position = account.positions[draft.key];
    if (!position || Math.sign(position.qty) === Math.sign(signed(draft.side, 1))) return 'There is no position here for this order to reduce.';
    return undefined;
  }
  // Exposure after the order, counting what it would close first.
  const position = account.positions[draft.key];
  const current = position?.qty ?? 0;
  const after = current + signed(draft.side, draft.qty);
  const others = grossExposure(account, prices) - Math.abs(current * price);
  const wanted = others + Math.abs(after * ref);
  const limit = equity(account, prices) * account.leverage;
  if (Math.abs(after) > Math.abs(current) && wanted > limit * 1.0001) {
    const room = Math.max(0, limit - others);
    return `That needs ${fmtMoney(wanted - others)} and you have room for ${fmtMoney(room)} at ${account.leverage}× leverage.`;
  }
  return undefined;
}

function fmtMoney(value: number): string {
  return `$${value.toLocaleString('en-US', { maximumFractionDigits: value >= 100 ? 0 : 2 })}`;
}

/** Puts an order on the book; a market order fills at once. */
export function placeOrder(account: Account, draft: OrderDraft, price: number, prices: Prices, now = Date.now()): Outcome {
  const error = validate(account, draft, price, prices);
  if (error) return { account, error, fills: [] };
  const order: PaperOrder = {
    id: paperId('ord'), key: draft.key, instrument: draft.instrument, side: draft.side, type: draft.type, qty: draft.qty, price: draft.price,
    takeProfit: draft.takeProfit, stopLoss: draft.stopLoss, reduceOnly: draft.reduceOnly, oco: draft.oco, created: now,
    source: draft.source ?? 'manual', note: draft.note, mood: draft.mood, label: draft.label,
  };
  if (order.type === 'market') return fillOrder(account, order, price, now);
  return { account: { ...account, orders: [...account.orders, order] }, fills: [] };
}

export function cancelOrder(account: Account, orderId: string): Account {
  return { ...account, orders: account.orders.filter((order) => order.id !== orderId) };
}

export function moveOrder(account: Account, orderId: string, price: number): Account {
  if (!(price > 0) || !Number.isFinite(price)) return account;
  return { ...account, orders: account.orders.map((order) => (order.id === orderId ? { ...order, price } : order)) };
}

/** Keeps every open trade and the newest closed ones. */
function trimTrades(trades: PaperTrade[], limit = 1000): PaperTrade[] {
  if (trades.length <= limit) return trades;
  let extra = trades.length - limit;
  return trades.filter((trade) => {
    if (extra > 0 && trade.closed !== undefined) {
      extra -= 1;
      return false;
    }
    return true;
  });
}

/** Share of exposure the account must keep as equity before positions are closed for it. */
export const MAINTENANCE = 0.005;

/** Closes every position when equity no longer covers them, like a broker's margin call. */
export function liquidate(account: Account, prices: Prices, now = Date.now()): Outcome {
  const gross = grossExposure(account, prices);
  if (!(gross > 0) || equity(account, prices) > gross * MAINTENANCE) return { account, fills: [] };
  let current = account;
  const fills: PaperFill[] = [];
  for (const position of Object.values(account.positions)) {
    const outcome = closePosition(current, position.key, prices[position.key] ?? position.avg, now, 'liquidation');
    current = outcome.account;
    fills.push(...outcome.fills);
  }
  // Nothing should rest on an account that was just wiped out.
  return { account: { ...current, orders: [] }, fills };
}

/** Closes the whole position at market. */
export function closePosition(account: Account, key: string, price: number, now = Date.now(), source = 'manual'): Outcome {
  const position = account.positions[key];
  if (!position) return { account, fills: [] };
  const order: PaperOrder = {
    id: paperId('ord'), key, instrument: position.instrument, side: position.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(position.qty),
    reduceOnly: true, created: now, source,
  };
  return fillOrder(account, order, price, now);
}

/**
 * Executes an order at `market` (slippage applied against the trader). With `prices`, an order
 * that would grow the position past the leverage limit is dropped instead of filled.
 */
export function fillOrder(account: Account, order: PaperOrder, market: number, now = Date.now(), prices?: Prices): Outcome {
  const slip = account.slippageBps / 10_000;
  let price = order.side === 'buy' ? market * (1 + slip) : market * (1 - slip);
  // A resting limit fills at its own price: it waits in the book, so it neither pays slippage nor gains from a gap.
  if (order.type === 'limit' && order.price) price = order.price;
  const position = account.positions[order.key];
  let qty = order.qty;
  if (order.reduceOnly) {
    if (!position || Math.sign(position.qty) === Math.sign(signed(order.side, 1))) {
      return { account: { ...account, orders: account.orders.filter((item) => item.id !== order.id) }, fills: [] };
    }
    qty = Math.min(qty, Math.abs(position.qty));
  }
  const delta = signed(order.side, qty);
  if (prices && !order.reduceOnly) {
    const marks = { ...prices, [order.key]: market };
    const held = position?.qty ?? 0;
    const grows = Math.abs(held + delta) > Math.abs(held);
    const others = grossExposure(account, marks) - Math.abs(held * market);
    const limit = equity(account, marks) * account.leverage;
    if (grows && others + Math.abs((held + delta) * price) > limit * 1.0001) {
      const what = order.label ?? `${order.type === 'market' ? 'Market' : order.type === 'limit' ? 'Limit' : 'Stop'} ${order.side}`;
      return {
        account: { ...account, orders: account.orders.filter((item) => item.id !== order.id) },
        fills: [],
        dropped: [`${what} ${order.instrument.symbol} was cancelled: when price reached it, the account no longer had room for it at ${account.leverage}× leverage.`],
      };
    }
  }
  const fee = Math.abs(delta * price) * (account.feeBps / 10_000);
  const before = position?.qty ?? 0;
  const after = before + delta;
  const closing = before !== 0 && Math.sign(delta) !== Math.sign(before) ? Math.min(Math.abs(delta), Math.abs(before)) : 0;
  const realized = closing ? (price - position!.avg) * closing * Math.sign(before) : 0;

  const positions = { ...account.positions };
  let trades = [...account.trades];
  const lastClosed = [...trades].reverse().find((trade) => trade.closed !== undefined);

  const openTrade = (qtyNow: number, time: number): PaperTrade => ({
    id: paperId('trd'), key: order.key, symbol: order.instrument.symbol, side: qtyNow > 0 ? 'long' : 'short', opened: time,
    maxQty: Math.abs(qtyNow), entryAvg: price, closedQty: 0, realized: 0, fees: 0, source: order.source, note: order.note ?? '', mood: order.mood,
    afterLoss: Boolean(lastClosed && lastClosed.realized < 0 && lastClosed.closed !== undefined && time - lastClosed.closed < 10 * 60_000),
  });
  const updateTrade = (id: string, patch: (trade: PaperTrade) => PaperTrade) => {
    trades = trades.map((trade) => (trade.id === id ? patch(trade) : trade));
  };

  // Fee split between the part that closes and the part that opens.
  const closingFee = closing ? fee * (closing / Math.abs(delta)) : 0;
  if (position && closing) {
    updateTrade(position.tradeId, (trade) => {
      const exitAvg = ((trade.exitAvg ?? 0) * trade.closedQty + price * closing) / (trade.closedQty + closing);
      const done = Math.abs(after) < 1e-12 || Math.sign(after) !== Math.sign(before);
      return { ...trade, realized: trade.realized + realized, fees: trade.fees + closingFee, exitAvg, closedQty: trade.closedQty + closing, closed: done ? now : undefined };
    });
  }

  if (Math.abs(after) < 1e-12) {
    delete positions[order.key];
  } else if (before === 0 || Math.sign(after) !== Math.sign(before)) {
    // New position, or a flip: the remainder opens a fresh trade at this price.
    const trade = openTrade(after, now);
    trade.fees = fee - closingFee;
    trades = [...trades, trade];
    positions[order.key] = { key: order.key, instrument: order.instrument, qty: after, avg: price, opened: now, tradeId: trade.id };
  } else if (Math.abs(after) > Math.abs(before)) {
    const avg = (position!.avg * Math.abs(before) + price * Math.abs(delta)) / Math.abs(after);
    positions[order.key] = { ...position!, qty: after, avg };
    updateTrade(position!.tradeId, (trade) => ({ ...trade, maxQty: Math.max(trade.maxQty, Math.abs(after)), entryAvg: avg, fees: trade.fees + fee }));
  } else {
    positions[order.key] = { ...position!, qty: after };
  }

  const fill: PaperFill = {
    id: paperId('fil'), orderId: order.id, key: order.key, symbol: order.instrument.symbol, side: order.side, qty, price, fee, time: now, realized, source: order.source,
  };

  let orders = account.orders.filter((item) => item.id !== order.id && !(order.oco && item.oco === order.oco));
  const nextPosition = positions[order.key];
  // A position that ended or flipped is a new trade: brackets of the old one go.
  if (!nextPosition || nextPosition.tradeId !== position?.tradeId) orders = orders.filter((item) => !(item.key === order.key && item.reduceOnly));
  // Brackets go on once the entry fills, sized to the part that opened (not the part that closed).
  const opened = !nextPosition ? 0 : Math.sign(after) !== Math.sign(before) ? Math.abs(after) : Math.max(0, Math.abs(after) - Math.abs(before));
  const group = paperId('oco');
  const exit: Side = order.side === 'buy' ? 'sell' : 'buy';
  if (!order.reduceOnly && opened > 0 && order.takeProfit) {
    orders.push({ id: paperId('ord'), key: order.key, instrument: order.instrument, side: exit, type: 'limit', qty: opened, price: order.takeProfit, reduceOnly: true, oco: order.stopLoss ? group : undefined, created: now, source: order.source, label: 'Take profit', tradeId: nextPosition!.tradeId });
  }
  if (!order.reduceOnly && opened > 0 && order.stopLoss) {
    orders.push({ id: paperId('ord'), key: order.key, instrument: order.instrument, side: exit, type: 'stop', qty: opened, price: order.stopLoss, reduceOnly: true, oco: order.takeProfit ? group : undefined, created: now, source: order.source, label: 'Stop loss', tradeId: nextPosition!.tradeId });
  }

  const cash = account.cash - delta * price - fee;
  const fills = [...account.fills, fill].slice(-2000);
  return { account: { ...account, cash, positions, orders, fills, trades: trimTrades(trades) }, fills: [fill] };
}

/** Fills any resting order that the new price reaches. */
export function onPrice(account: Account, key: string, price: number, now = Date.now(), prices?: Prices): Outcome {
  if (!(price > 0)) return { account, fills: [] };
  let current = account;
  const fills: PaperFill[] = [];
  const dropped: string[] = [];
  // One fill can cancel its OCO partner, so each order is looked up again before it fills.
  const due = account.orders.filter((order) => order.key === key && order.price !== undefined && reached(order, price));
  for (const order of due) {
    if (!current.orders.some((item) => item.id === order.id)) continue;
    const outcome = fillOrder(current, order, price, now, prices);
    current = outcome.account;
    fills.push(...outcome.fills);
    if (outcome.dropped) dropped.push(...outcome.dropped);
  }
  return { account: current, fills, dropped: dropped.length ? dropped : undefined };
}

/**
 * Fills resting orders that a minute's new low or high passed through, at their own levels.
 * Prices between two quotes can touch an order the quotes never showed. When both a stop and
 * a limit were touched in the same stretch, the stop is filled first, the cautious reading.
 */
export function onRange(account: Account, key: string, low: number, high: number, now = Date.now(), prices?: Prices): Outcome {
  if (!(low > 0) || !(high >= low)) return { account, fills: [] };
  const due = account.orders
    .filter((order) => order.key === key && order.price !== undefined && (reached(order, low) || reached(order, high)))
    .sort((a, b) => (a.type === b.type ? 0 : a.type === 'stop' ? -1 : 1));
  let current = account;
  const fills: PaperFill[] = [];
  const dropped: string[] = [];
  for (const order of due) {
    if (!current.orders.some((item) => item.id === order.id)) continue;
    const outcome = fillOrder(current, order, order.price!, now, prices);
    current = outcome.account;
    fills.push(...outcome.fills);
    if (outcome.dropped) dropped.push(...outcome.dropped);
  }
  return { account: current, fills, dropped: dropped.length ? dropped : undefined };
}

function reached(order: PaperOrder, price: number): boolean {
  const level = order.price!;
  if (order.type === 'limit') return order.side === 'buy' ? price <= level : price >= level;
  if (order.type === 'stop') return order.side === 'buy' ? price >= level : price <= level;
  return false;
}

/** Moves a position toward a target share of equity (strategies running on paper). */
export function rebalance(account: Account, instrument: Instrument, key: string, target: number, price: number, prices: Prices, source: string, now = Date.now()): Outcome {
  const marks = { ...prices, [key]: price };
  const eq = equity(account, marks);
  const position = account.positions[key];
  const current = position?.qty ?? 0;
  if (!(eq > 0)) return current ? closePosition(account, key, price, now, source) : { account, fills: [] };
  // The target is capped by leverage and by what other markets already use.
  const others = grossExposure(account, marks) - Math.abs(current * price);
  const room = Math.max(0, eq * account.leverage - others) / eq;
  const capped = Math.max(-room, Math.min(room, Math.max(-account.leverage, Math.min(account.leverage, target))));
  const wantedQty = (capped * eq) / price;
  const delta = wantedQty - current;
  if (capped === 0 && current !== 0) return closePosition(account, key, price, now, source);
  if (Math.abs(delta * price) < Math.max(1, eq * 0.01)) return { account, fills: [] };
  const order: PaperOrder = { id: paperId('ord'), key, instrument, side: delta > 0 ? 'buy' : 'sell', type: 'market', qty: Math.abs(delta), created: now, source };
  return fillOrder(account, order, price, now);
}
