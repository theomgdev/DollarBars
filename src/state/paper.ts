/** The paper account, kept on this device, and the loop that fills its orders on live prices. */
import { useEffect, useMemo } from 'react';
import type { Instrument } from '../domain/types';
import { formatPrice } from '../domain/format';
import { quotes, quoteKey, watchQuotes } from '../data/priceHub';
import {
  cancelOrder, closePosition, liquidate, moveOrder, newAccount, onPrice, onRange, placeOrder, type Account, type OrderDraft, type PaperFill, type PaperTrade, type Prices,
} from '../trade/paper';
import { isLeader } from './leader';
import { createStore, persistentStore, useStore } from './store';

const KEY = 'dollarbars:paper:v1';

function sanitize(value: Account): Account {
  const base = newAccount();
  const v = { ...base, ...(value ?? {}) };
  const between = (x: unknown, min: number, max: number, fallback: number) => (typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : fallback);
  const positions: Account['positions'] = {};
  if (v.positions && typeof v.positions === 'object') {
    for (const [key, position] of Object.entries(v.positions)) {
      if (position && position.instrument && Number.isFinite(position.qty) && position.qty !== 0 && position.avg > 0) positions[key] = { ...position, key };
    }
  }
  return {
    ...v,
    start: Number.isFinite(v.start) && v.start > 0 ? v.start : base.start,
    cash: Number.isFinite(v.cash) ? v.cash : base.cash,
    feeBps: between(v.feeBps, 0, 1000, base.feeBps),
    slippageBps: between(v.slippageBps, 0, 1000, base.slippageBps),
    leverage: between(v.leverage, 0.1, 20, base.leverage),
    positions,
    orders: Array.isArray(v.orders) ? v.orders.filter((order) => order && order.instrument && typeof order.key === 'string' && (order.side === 'buy' || order.side === 'sell') && order.qty > 0 && (order.type === 'market' || order.price! > 0)) : [],
    fills: Array.isArray(v.fills) ? v.fills.filter(Boolean) : [],
    trades: Array.isArray(v.trades) ? v.trades.filter(Boolean).map((trade) => ({ ...trade, closedQty: trade.closedQty ?? 0, note: trade.note ?? '' })) : [],
  };
}

export const paper = persistentStore<Account>(KEY, newAccount(), sanitize, { sync: true });


/* ── short notices (fills, refusals) ── */
export interface Toast { id: number; text: string; tone: 'good' | 'bad' | 'plain' }
export const toasts = createStore<Toast[]>([]);
let toastId = 0;
export function notify(text: string, tone: Toast['tone'] = 'plain'): void {
  toastId += 1;
  const id = toastId;
  toasts.set((list) => [...list.slice(-3), { id, text, tone }]);
  setTimeout(() => toasts.set((list) => list.filter((item) => item.id !== id)), 5_000);
}

function describeFill(fill: PaperFill): string {
  const verb = fill.side === 'buy' ? 'Bought' : 'Sold';
  const qty = fill.qty.toLocaleString('en-US', { maximumSignificantDigits: 6 });
  const result = fill.realized ? `, ${fill.realized >= 0 ? '+' : '−'}$${Math.abs(fill.realized).toFixed(2)}` : '';
  return `${verb} ${qty} ${fill.symbol} at ${formatPrice(fill.price)}${result} (paper)`;
}

function announce(fills: PaperFill[]) {
  for (const fill of fills) notify(describeFill(fill), fill.realized > 0 ? 'good' : fill.realized < 0 ? 'bad' : 'plain');
}

export function currentPrices(): Prices {
  const out: Prices = {};
  for (const [key, quote] of Object.entries(quotes.get())) out[key] = quote.price;
  return out;
}

export function submitOrder(draft: OrderDraft): string | undefined {
  const prices = currentPrices();
  const price = prices[draft.key];
  const outcome = placeOrder(paper.get(), draft, price, prices);
  if (outcome.error) return outcome.error;
  paper.set(outcome.account);
  if (outcome.fills.length) announce(outcome.fills);
  else notify(`${draft.type === 'limit' ? 'Limit' : 'Stop'} order placed: ${draft.side} ${draft.instrument.base} at ${formatPrice(draft.price ?? 0)}`);
  return undefined;
}

export function closeAt(key: string): void {
  const price = currentPrices()[key];
  if (!price) {
    notify('No live price for this market yet, so it can\'t be closed.', 'bad');
    return;
  }
  const outcome = closePosition(paper.get(), key, price);
  paper.set(outcome.account);
  announce(outcome.fills);
}

export function cancel(orderId: string): void {
  paper.set(cancelOrder(paper.get(), orderId));
}

export function move(orderId: string, price: number): void {
  paper.set(moveOrder(paper.get(), orderId, price));
}

export function resetAccount(start: number): void {
  const current = paper.get();
  paper.set({ ...newAccount(start), feeBps: current.feeBps, slippageBps: current.slippageBps, leverage: current.leverage });
}

export function updateTrade(id: string, patch: Partial<PaperTrade>): void {
  paper.set((account) => ({ ...account, trades: account.trades.map((trade) => (trade.id === id ? { ...trade, ...patch } : trade)) }));
}

/* ── the range of the forming minute, from charts ── */
const extremes: Record<string, { time: number; low: number; high: number }> = {};

/**
 * Charts report the forming 1-minute candle. A new low or high since the last report is a
 * price that traded just now, even if no quote showed it, so resting orders are checked against it.
 */
export function touchRange(key: string, minute: { time: number; low: number; high: number }): void {
  const previous = extremes[key];
  extremes[key] = { time: minute.time, low: minute.low, high: minute.high };
  // The first report only sets the baseline: its range may come from before an order was placed.
  if (!previous || !isLeader()) return;
  const fresh = previous.time !== minute.time;
  const low = fresh ? minute.low : minute.low < previous.low ? minute.low : undefined;
  const high = fresh ? minute.high : minute.high > previous.high ? minute.high : undefined;
  if (low === undefined && high === undefined) return;
  const account = paper.get();
  if (!account.orders.some((order) => order.key === key)) return;
  const outcome = onRange(account, key, low ?? high!, high ?? low!, Date.now(), currentPrices());
  if (outcome.fills.length || outcome.dropped) {
    paper.set(outcome.account);
    announce(outcome.fills);
    for (const text of outcome.dropped ?? []) notify(text, 'bad');
  }
}

/** Fills resting orders whenever a watched price moves. Started once by the app. */
let started = false;
export function startPaperEngine(): void {
  if (started) return;
  started = true;
  const last: Record<string, number> = {};
  quotes.subscribe(() => {
    // Only one tab fills orders; the others see the result through shared storage.
    if (!isLeader()) return;
    const account = paper.get();
    if (!account.orders.length && !Object.keys(account.positions).length) return;
    const prices = currentPrices();
    const keys = new Set(account.orders.map((order) => order.key));
    let current = account;
    const fills: PaperFill[] = [];
    const dropped: string[] = [];
    let moved = false;
    for (const key of keys) {
      const price = prices[key];
      if (!price || last[key] === price) continue;
      last[key] = price;
      moved = true;
      const outcome = onPrice(current, key, price, Date.now(), prices);
      current = outcome.account;
      fills.push(...outcome.fills);
      if (outcome.dropped) dropped.push(...outcome.dropped);
    }
    const wiped = liquidate(current, prices);
    if (wiped.fills.length) {
      current = wiped.account;
      fills.push(...wiped.fills);
      notify('Your paper account ran out of margin, so every position was closed and open orders were cancelled.', 'bad');
    }
    if (fills.length || dropped.length || (moved && current !== account)) {
      paper.set(current);
      announce(fills.filter((fill) => fill.source !== 'liquidation'));
      for (const text of dropped) notify(text, 'bad');
    }
  });
}

/** Keeps live prices flowing for every market with a position or an order. */
export function usePaperFeed(): void {
  const account = useStore(paper);
  const instruments = useMemo(() => {
    const map = new Map<string, Instrument>();
    for (const position of Object.values(account.positions)) map.set(position.key, position.instrument);
    for (const order of account.orders) map.set(order.key, order.instrument);
    return [...map.values()];
  }, [account.positions, account.orders]);
  const signature = instruments.map(quoteKey).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => watchQuotes(instruments), [signature]);
}
