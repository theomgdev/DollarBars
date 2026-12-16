/** The paper account, kept on this device, and the loop that fills its orders on live prices. */
import { useEffect, useMemo } from 'react';
import type { Instrument } from '../domain/types';
import { formatPrice } from '../domain/format';
import { quotes, quoteKey, watchQuotes } from '../data/priceHub';
import {
  cancelOrder, closePosition, moveOrder, newAccount, onPrice, placeOrder, type Account, type OrderDraft, type PaperFill, type PaperTrade, type Prices,
} from '../trade/paper';
import { createStore, persistentStore, useStore } from './store';

const KEY = 'dollarbars:paper:v1';

function sanitize(value: Account): Account {
  const base = newAccount();
  const v = { ...base, ...(value ?? {}) };
  return {
    ...v,
    start: Number.isFinite(v.start) && v.start > 0 ? v.start : base.start,
    cash: Number.isFinite(v.cash) ? v.cash : base.cash,
    positions: v.positions && typeof v.positions === 'object' ? v.positions : {},
    orders: Array.isArray(v.orders) ? v.orders : [],
    fills: Array.isArray(v.fills) ? v.fills : [],
    trades: Array.isArray(v.trades) ? v.trades.map((trade) => ({ ...trade, closedQty: trade.closedQty ?? 0, note: trade.note ?? '' })) : [],
  };
}

export const paper = persistentStore<Account>(KEY, newAccount(), sanitize);

// Another tab changed the account: take its version so two tabs don't overwrite each other.
window.addEventListener('storage', (event) => {
  if (event.key !== KEY || !event.newValue) return;
  try {
    paper.set(sanitize(JSON.parse(event.newValue)));
  } catch {
    // ignore a broken copy
  }
});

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

/** Fills resting orders whenever a watched price moves. Started once by the app. */
let started = false;
export function startPaperEngine(): void {
  if (started) return;
  started = true;
  const last: Record<string, number> = {};
  quotes.subscribe(() => {
    const account = paper.get();
    if (!account.orders.length) return;
    const keys = new Set(account.orders.map((order) => order.key));
    let current = account;
    const fills: PaperFill[] = [];
    for (const key of keys) {
      const price = quotes.get()[key]?.price;
      if (!price || last[key] === price) continue;
      last[key] = price;
      const outcome = onPrice(current, key, price);
      current = outcome.account;
      fills.push(...outcome.fills);
    }
    if (fills.length) {
      paper.set(current);
      announce(fills);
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
