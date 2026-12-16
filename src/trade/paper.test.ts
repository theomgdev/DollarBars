import { describe, expect, it } from 'vitest';
import type { Instrument } from '../domain/types';
import { buyingPower, cancelOrder, closePosition, equity, newAccount, onPrice, placeOrder, rebalance, validate } from './paper';

const BTC: Instrument = { provider: 'binance', symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', name: 'Bitcoin', assetClass: 'crypto' };
const KEY = 'binance:BTCUSDT';
const free = () => ({ ...newAccount(10_000, 0), feeBps: 0, slippageBps: 0 });

describe('paper account', () => {
  it('buys at market and values the position', () => {
    const { account, fills } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1 }, 50_000, {}, 1);
    expect(fills).toHaveLength(1);
    expect(account.cash).toBeCloseTo(5_000);
    expect(account.positions[KEY].qty).toBeCloseTo(0.1);
    expect(equity(account, { [KEY]: 60_000 })).toBeCloseTo(11_000);
  });

  it('charges fees and slippage against the trader', () => {
    const start = { ...newAccount(10_000, 0), feeBps: 10, slippageBps: 10 };
    const { account } = placeOrder(start, { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1 }, 50_000, {}, 1);
    expect(account.positions[KEY].avg).toBeCloseTo(50_050);
    expect(account.cash).toBeCloseTo(10_000 - 5_005 - 5.005);
  });

  it('refuses more than the leverage allows and non-dollar markets', () => {
    expect(validate(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 1 }, 50_000, {})).toMatch(/room/);
    const lira = { ...BTC, symbol: 'BTCTRY', quote: 'TRY' };
    expect(validate(free(), { instrument: lira, key: 'binance:BTCTRY', side: 'buy', type: 'market', qty: 0.01 }, 2_000_000, {})).toMatch(/dollar/);
  });

  it('fills a limit when price reaches it, never worse than the limit', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'limit', qty: 0.1, price: 49_000 }, 50_000, {}, 1);
    expect(account.orders).toHaveLength(1);
    account = onPrice(account, KEY, 49_500, 2).account;
    expect(account.positions[KEY]).toBeUndefined();
    const outcome = onPrice(account, KEY, 48_000, 3);
    expect(outcome.fills[0].price).toBe(48_000);
    expect(outcome.account.orders).toHaveLength(0);
  });

  it('places take profit and stop loss once the entry fills; one cancels the other', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1, takeProfit: 55_000, stopLoss: 48_000 }, 50_000, {}, 1);
    expect(account.orders.map((order) => order.label).sort()).toEqual(['Stop loss', 'Take profit']);
    account = onPrice(account, KEY, 47_500, 2).account;
    expect(account.positions[KEY]).toBeUndefined();
    expect(account.orders).toHaveLength(0);
    const trade = account.trades[0];
    expect(trade.closed).toBe(2);
    expect(trade.realized).toBeCloseTo((47_500 - 50_000) * 0.1);
  });

  it('flips from long to short in one order and opens a new trade', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1 }, 50_000, {}, 1);
    account = placeOrder(account, { instrument: BTC, key: KEY, side: 'sell', type: 'market', qty: 0.15 }, 51_000, { [KEY]: 51_000 }, 2).account;
    expect(account.positions[KEY].qty).toBeCloseTo(-0.05);
    expect(account.trades).toHaveLength(2);
    expect(account.trades[0].realized).toBeCloseTo(100);
    expect(account.trades[1].side).toBe('short');
    account = closePosition(account, KEY, 50_000, 3).account;
    expect(account.trades[1].realized).toBeCloseTo(50);
    expect(account.cash).toBeCloseTo(10_150);
  });

  it('marks a trade opened soon after a loss', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1 }, 50_000, {}, 0);
    account = closePosition(account, KEY, 49_000, 60_000).account;
    account = placeOrder(account, { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1 }, 49_000, {}, 120_000).account;
    expect(account.trades[1].afterLoss).toBe(true);
  });

  it('rebalances toward a target weight and cancels exits when flat', () => {
    let { account } = rebalance(free(), BTC, KEY, 0.5, 50_000, {}, 'bot', 1);
    expect(account.positions[KEY].qty).toBeCloseTo(0.1);
    account = placeOrder(account, { instrument: BTC, key: KEY, side: 'sell', type: 'stop', qty: 0.1, price: 45_000, reduceOnly: true }, 50_000, { [KEY]: 50_000 }, 2).account;
    account = rebalance(account, BTC, KEY, 0, 50_000, { [KEY]: 50_000 }, 'bot', 3).account;
    expect(account.positions[KEY]).toBeUndefined();
    expect(account.orders).toHaveLength(0);
    expect(buyingPower(account, {})).toBeCloseTo(10_000);
    expect(cancelOrder(account, 'none').orders).toHaveLength(0);
  });
});
