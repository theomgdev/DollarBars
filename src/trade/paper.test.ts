import { describe, expect, it } from 'vitest';
import type { Instrument } from '../domain/types';
import { buyingPower, cancelOrder, closePosition, equity, liquidate, moveOrder, newAccount, onPrice, onRange, placeOrder, rebalance, validate } from './paper';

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

  it('fills a resting limit at its own price when price reaches it', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'limit', qty: 0.1, price: 49_000 }, 50_000, {}, 1);
    expect(account.orders).toHaveLength(1);
    account = onPrice(account, KEY, 49_500, 2).account;
    expect(account.positions[KEY]).toBeUndefined();
    const outcome = onPrice(account, KEY, 48_000, 3);
    expect(outcome.fills[0].price).toBe(49_000);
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

const ETH: Instrument = { provider: 'binance', symbol: 'ETHUSDT', base: 'ETH', quote: 'USDT', name: 'Ethereum', assetClass: 'crypto' };
const EKEY = 'binance:ETHUSDT';

describe('paper account edge cases (QA)', () => {
  it('drops a resting order that no longer fits the leverage when it fills', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'limit', qty: 0.15, price: 49_000 }, 50_000, {}, 1);
    // Another market uses most of the account in the meantime.
    account = placeOrder(account, { instrument: ETH, key: EKEY, side: 'buy', type: 'market', qty: 3, price: undefined }, 3_000, { [KEY]: 50_000 }, 2).account;
    const outcome = onPrice(account, KEY, 48_900, 3, { [KEY]: 48_900, [EKEY]: 3_000 });
    expect(outcome.fills).toHaveLength(0);
    expect(outcome.dropped?.[0]).toMatch(/cancelled/);
    expect(outcome.account.orders).toHaveLength(0);
  });

  it('sizes brackets to the part that opened and drops them when the trade flips', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1, takeProfit: 60_000, stopLoss: 45_000 }, 50_000, {}, 1);
    expect(account.orders.map((order) => order.qty)).toEqual([0.1, 0.1]);
    // Selling 0.15 closes the long and opens a 0.05 short, with its own brackets only.
    account = placeOrder(account, { instrument: BTC, key: KEY, side: 'sell', type: 'market', qty: 0.15, takeProfit: 40_000, stopLoss: 55_000 }, 50_000, { [KEY]: 50_000 }, 2).account;
    expect(account.positions[KEY].qty).toBeCloseTo(-0.05);
    expect(account.orders).toHaveLength(2);
    expect(account.orders.every((order) => order.side === 'buy' && Math.abs(order.qty - 0.05) < 1e-12)).toBe(true);
    expect(account.orders.map((order) => order.price).sort()).toEqual([40_000, 55_000]);
  });

  it('a partial close with brackets typed in adds no brackets', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1 }, 50_000, {}, 1);
    account = placeOrder(account, { instrument: BTC, key: KEY, side: 'sell', type: 'market', qty: 0.05, takeProfit: 40_000, stopLoss: 60_000 }, 50_000, { [KEY]: 50_000 }, 2).account;
    expect(account.orders).toHaveLength(0);
  });

  it('liquidates when equity no longer covers the positions', () => {
    const levered = { ...free(), leverage: 5 };
    let { account } = placeOrder(levered, { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 1 }, 50_000, {}, 1);
    expect(liquidate(account, { [KEY]: 45_000 }).fills).toHaveLength(0);
    const outcome = liquidate(account, { [KEY]: 40_100 });
    expect(outcome.fills).toHaveLength(1);
    account = outcome.account;
    expect(account.positions[KEY]).toBeUndefined();
    expect(account.fills.at(-1)?.source).toBe('liquidation');
  });

  it('rebalance respects what other markets use and does nothing when broke', () => {
    let { account } = placeOrder(free(), { instrument: ETH, key: EKEY, side: 'buy', type: 'market', qty: 2 }, 3_000, {}, 1);
    account = rebalance(account, BTC, KEY, 1, 50_000, { [EKEY]: 3_000 }, 'bot', 2).account;
    expect(account.positions[KEY].qty * 50_000).toBeCloseTo(4_000);
    const broke = { ...free(), cash: -5 };
    expect(rebalance(broke, BTC, KEY, 1, 50_000, {}, 'bot', 3).fills).toHaveLength(0);
  });

  it('refuses to move an order to a price that is not a number', () => {
    const { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'limit', qty: 0.1, price: 49_000 }, 50_000, {}, 1);
    const id = account.orders[0].id;
    expect(moveOrder(account, id, Number.NaN).orders[0].price).toBe(49_000);
    expect(moveOrder(account, id, 48_000).orders[0].price).toBe(48_000);
  });
});

describe('strategies outside a backtest (QA)', () => {
  it('see the weight they hold as their position', async () => {
    const { execute } = await import('../script/engine');
    const bars = Array.from({ length: 10 }, (_, index) => ({ index, time: (index + 1) * 60_000, startTime: index * 60_000, open: 1, high: 1, low: 1, close: 1, volume: 1, baseVolume: 1, buy: NaN, sell: NaN, duration: 60_000, minutes: 1, live: false }));
    const response = execute({
      id: 1, mode: 'indicator', library: {}, inputs: {}, equity: 1234,
      source: `strategy({ name: 'Flat check', onBar({ position, equity, i, plot }) { plot('pos', position); plot('eq', equity); if (position === 0) return 1; if (i === 6) return 0; } })`,
      assets: [{ symbol: 'X', bars, minuteTimes: new Float64Array(0), minuteOpens: new Float64Array(0), minuteCloses: new Float64Array(0) }],
    });
    expect(response.error).toBeUndefined();
    const weights = response.outputs![0].weights!;
    expect(weights[0]).toBe(1);
    expect(Number.isNaN(weights[1])).toBe(true);
    expect(weights[6]).toBe(0);
    expect(weights[7]).toBe(1);
    expect(response.outputs![0].series.eq[3]).toBe(1234);
  });
});

describe('fills between quotes (QA)', () => {
  it('fills an order the minute low passed through, at its level', () => {
    const { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'limit', qty: 0.1, price: 49_000 }, 50_000, {}, 1);
    const outcome = onRange(account, KEY, 48_950, 50_100, 2);
    expect(outcome.fills).toHaveLength(1);
    expect(outcome.fills[0].price).toBe(49_000);
  });

  it('takes the stop first when one stretch touched both brackets', () => {
    let { account } = placeOrder(free(), { instrument: BTC, key: KEY, side: 'buy', type: 'market', qty: 0.1, takeProfit: 51_000, stopLoss: 49_000 }, 50_000, {}, 1);
    account = onRange(account, KEY, 48_900, 51_200, 2).account;
    expect(account.positions[KEY]).toBeUndefined();
    expect(account.orders).toHaveLength(0);
    expect(account.fills.at(-1)?.price).toBe(49_000);
  });
});
