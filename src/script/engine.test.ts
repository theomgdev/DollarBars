import { describe, expect, it } from 'vitest';
import { execute } from './engine';
import { ema, rsi as rsiVector } from '../domain/indicators';
import type { AssetInput, ScriptBar } from './types';

const MIN = 60_000;

/** One candle per minute so fills and marks line up with candles. */
function asset(symbol: string, closes: number[]): AssetInput {
  const bars: ScriptBar[] = closes.map((close, index) => {
    const open = index ? closes[index - 1] : close;
    return {
      index, startTime: index * MIN, time: (index + 1) * MIN, open, high: Math.max(open, close) * 1.001, low: Math.min(open, close) * 0.999,
      close, volume: 1e6, baseVolume: 1e6 / close, buy: close >= open ? 6e5 : 4e5, sell: close >= open ? 4e5 : 6e5, duration: MIN, minutes: 1, live: false,
    };
  });
  return {
    symbol,
    bars,
    minuteTimes: Float64Array.from(bars.map((bar) => bar.startTime)),
    minuteOpens: Float64Array.from(bars.map((bar) => bar.open)),
    minuteCloses: Float64Array.from(bars.map((bar) => bar.close)),
  };
}

const wave = (n: number, base = 100, amp = 10, period = 40) => Array.from({ length: n }, (_, i) => base + amp * Math.sin((i / period) * Math.PI * 2) + i * 0.05);

const run = (source: string, assets: AssetInput[], mode: 'indicator' | 'backtest' = 'indicator', library: Record<string, string> = {}, settings = {}) =>
  execute({ id: 1, source, library, inputs: {}, assets, mode, settings });

describe('DollarScript indicators', () => {
  it('streaming ta matches the chart indicators', () => {
    const closes = wave(300);
    const out = run(`indicator({ name: 't', onBar({ bar, ta }) { return { e: ta.ema(bar.close, 21), r: ta.rsi(bar.close, 14) }; } })`, [asset('X', closes)]);
    expect(out.error).toBeUndefined();
    const e = ema(closes, 21);
    const r = rsiVector(closes, 14);
    for (const i of [50, 150, 299]) {
      expect(out.outputs![0].series.e[i]).toBeCloseTo(e[i], 8);
      expect(out.outputs![0].series.r[i]).toBeCloseTo(r[i], 6);
    }
  });

  it('calls built-in indicators and other scripts with use()', () => {
    const closes = wave(200);
    const library = { 'Fast line': `indicator({ name: 'Fast line', inputs: { length: 5 }, onBar({ bar, ta, inputs }) { return ta.sma(bar.close, inputs.length); } })` };
    const out = run(`indicator({ name: 'combo', onBar({ use }) {
      const fast = use('Fast line', { length: 10 }).value;
      const slow = use('ema', { length: 30 }).value;
      return { diff: fast - slow };
    } })`, [asset('X', closes)], 'indicator', library);
    expect(out.error).toBeUndefined();
    const s = out.outputs![0].series.diff;
    const sma10 = closes.slice(150 - 9, 151).reduce((a, b) => a + b, 0) / 10;
    expect(s[150]).toBeCloseTo(sma10 - ema(closes, 30)[150], 8);
  });

  it('reads buyers and sellers: bar.buy, ta.delta, ta.cvd and ta.backed', () => {
    const closes = wave(400);
    const out = run(`indicator({ name: 'f', onBar({ bar, ta }) { const b = ta.backed(50); return { d: ta.delta(), c: ta.cvd(), s: bar.buy + bar.sell, p: b.paid, u: b.unpaid, m: b.move }; } })`, [asset('X', closes)]);
    expect(out.error).toBeUndefined();
    const s = out.outputs![0].series;
    expect(s.s[10]).toBeCloseTo(1e6);
    expect(Math.abs(s.d[10])).toBeCloseTo(0.2);
    expect(s.c[1]).toBeCloseTo(s.d[0] * 1e6 + s.d[1] * 1e6);
    expect(s.p[300] + s.u[300]).toBeCloseTo(s.m[300], 9);
    expect(Number.isNaN(s.p[100])).toBe(true);
  });

  it('stops a script that calls itself', () => {
    const library = { Loop: `indicator({ name: 'Loop', onBar({ use }) { return use('Loop').value; } })` };
    const out = run(`indicator({ name: 'Loop', onBar({ use }) { return use('Loop').value; } })`, [asset('X', wave(10))], 'indicator', library);
    expect(out.error?.message).toMatch(/loop/);
  });

  it('reports the line of a runtime error', () => {
    const out = run(`indicator({ name: 'bad',\n  onBar({ bar }) {\n    return bar.nope.x;\n  } })`, [asset('X', wave(10))]);
    expect(out.error?.line).toBe(3);
    expect(out.error?.index).toBe(0);
  });

  it('cannot reach the network', () => {
    const out = run(`indicator({ name: 'n', onBar() { return typeof fetch === 'undefined' && typeof globalThis === 'undefined' ? 1 : 0; } })`, [asset('X', wave(3))]);
    expect(out.outputs![0].series.value[0]).toBe(1);
  });
});

describe('DollarScript strategies', () => {
  it('always long tracks the market minus costs, filling at the next open', () => {
    const closes = Array.from({ length: 101 }, (_, i) => 100 + i);
    const out = run(`strategy({ name: 'hold', fee: 0, slippage: 0, onBar() { return 1; } })`, [asset('X', closes)], 'backtest');
    expect(out.error).toBeUndefined();
    const bt = out.backtest!;
    // Decided after candle 0 closed (price 100), filled at candle 1's open (100), held to 200.
    expect(bt.fills[0].price).toBe(100);
    expect(bt.metrics.finalEquity).toBeCloseTo(10_000 * 200 / 100, 6);
    expect(bt.trades).toHaveLength(1);
    expect(bt.trades[0].open).toBe(true);
  });

  it('fills at the decision price only when asked to', () => {
    const closes = Array.from({ length: 50 }, (_, i) => 100 + i);
    const out = run(`strategy({ name: 'c', execution: 'close', fee: 0, slippage: 0, onBar({ i }) { return i === 10 ? 1 : i === 20 ? 0 : NaN; } })`, [asset('X', closes)], 'backtest');
    const bt = out.backtest!;
    expect(bt.fills[0].price).toBe(110);
    expect(bt.fills[1].price).toBe(120);
    expect(bt.trades[0].pnl).toBeCloseTo((10_000 / 110) * 10, 6);
    expect(bt.metrics.winRate).toBe(100);
  });

  it('charges fees on what changes hands', () => {
    const closes = Array.from({ length: 30 }, () => 100);
    const out = run(`strategy({ name: 'flip', fee: 10, slippage: 0, onBar({ i }) { return i % 2 ? 1 : -1; } })`, [asset('X', closes)], 'backtest');
    const bt = out.backtest!;
    expect(bt.metrics.fees).toBeGreaterThan(0);
    expect(bt.metrics.finalEquity).toBeLessThan(10_000);
    expect(bt.trades.every((trade) => trade.pnl <= 0)).toBe(true);
  });

  it('rotates between markets with onTicker and onPortfolio', () => {
    const up = Array.from({ length: 120 }, (_, i) => 100 + i);
    const down = Array.from({ length: 120 }, (_, i) => 200 - i);
    const source = `strategy({
      name: 'rotate', universe: ['UP', 'DOWN'], fee: 0, slippage: 0,
      onTicker({ ta, bar }) { return ta.roc(bar.close, 10); },
      onPortfolio({ raw }) {
        const best = Object.entries(raw).sort((a, b) => b[1] - a[1])[0];
        return best ? { [best[0]]: 1 } : {};
      },
    })`;
    const out = run(source, [asset('UP', up), asset('DOWN', down)], 'backtest');
    expect(out.error).toBeUndefined();
    const bt = out.backtest!;
    expect(bt.metrics.totalReturn).toBeGreaterThan(50);
    const last = bt.allocations.at(-1)!.weights;
    expect(last.UP).toBeGreaterThan(0.99);
    expect(last.DOWN).toBe(0);
    expect(bt.benchmarkMetrics.totalReturn).toBeLessThan(bt.metrics.totalReturn);
  });

  it('caps leverage', () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i);
    const out = run(`strategy({ name: 'lev', leverage: 2, fee: 0, slippage: 0, onBar() { return 5; } })`, [asset('X', closes)], 'backtest');
    const first = out.backtest!.allocations[1].weights.X;
    expect(first).toBeGreaterThan(1.9);
    expect(first).toBeLessThan(2.1);
  });

  it('refuses to backtest an indicator', () => {
    const out = run(`indicator({ name: 'i', onBar() { return 1; } })`, [asset('X', wave(5))], 'backtest');
    expect(out.error?.message).toMatch(/indicator/);
  });
});

import { EXAMPLES } from './examples';

describe('bundled examples', () => {
  const closes = Array.from({ length: 600 }, (_, i) => 100 * (1 + 0.1 * Math.sin(i / 30) + 0.03 * Math.sin(i / 7)));
  const durations = closes.map((_, i) => (i % 37 === 0 ? 10_000 : 60_000 + (i % 5) * 20_000));
  const markets = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'].map((symbol, k) => {
    const a = asset(symbol, closes.map((c, i) => c * (1 + k * 0.1) + Math.sin(i / (10 + k)) * k));
    a.bars.forEach((bar, i) => { bar.duration = durations[i]; });
    return a;
  });
  const library = Object.fromEntries(EXAMPLES.map((example) => [example.name, example.source]));
  for (const example of EXAMPLES) {
    it(`${example.name} runs`, () => {
      const assets = /universe/.test(example.source) ? markets : [markets[0]];
      const out = execute({ id: 1, source: example.source, library, inputs: {}, assets, mode: example.kind === 'strategy' ? 'backtest' : 'indicator' });
      expect(out.error).toBeUndefined();
      expect(out.meta?.name).toBe(example.name);
      if (example.kind === 'strategy') expect(out.backtest!.equity.length).toBeGreaterThan(100);
      else expect(Object.values(out.outputs![0].series).some((values) => values.some(Number.isFinite))).toBe(true);
    });
  }
});

describe('DollarScript hardening (QA)', () => {
  it('turns odd metadata into plain values the page can show', () => {
    const out = run(`indicator({ name: { x: 1 }, description: {}, inputs: { a: { default: 3, label: {}, options: 'abc' }, b: { default: {} }, c: 'text' },
      plots: { p: { label: [], color: 5, style: 'weird', width: 9 } }, levels: [1, 'x', NaN], onBar() { return 1; } })`, [asset('X', wave(20))]);
    expect(out.error).toBeUndefined();
    const meta = out.meta!;
    expect(meta.name).toBe('My indicator');
    expect(meta.description).toBeUndefined();
    expect(meta.inputs.a).toEqual({ default: 3, label: undefined, min: undefined, max: undefined, step: undefined, options: undefined });
    expect(meta.inputs.b).toBeUndefined();
    expect(meta.inputs.c.default).toBe('text');
    expect(meta.plots[0]).toEqual({ key: 'p', label: 'p', color: '5', style: undefined, width: undefined });
    expect(meta.levels).toEqual([1]);
  });

  it('names ta calls that change order between candles', () => {
    const out = run(`indicator({ name: 'x', onBar({ bar, ta, i }) { if (i % 2) return ta.ema(bar.close, 5); return ta.sma(bar.close, 5); } })`, [asset('X', wave(20))]);
    expect(out.error?.message).toContain('ta.ema() ran where ta.sma() ran before');
  });

  it('caps the number of plotted lines', () => {
    const out = run(`indicator({ name: 'x', onBar({ i }) { const o = {}; o['k' + i] = 1; return o; } })`, [asset('X', wave(200))]);
    expect(out.error?.message).toContain('more than 64 lines');
  });

  it('ta.prev(x, 0) is the value itself', () => {
    const out = run(`indicator({ name: 'x', onBar({ bar, ta }) { return { a: ta.prev(bar.close, 0) - bar.close }; } })`, [asset('X', wave(20))]);
    expect(out.outputs![0].series.a[10]).toBe(0);
  });

  it('a strategy used as a part reports the position it holds, not NaN', () => {
    const library = { Once: `strategy({ name: 'Once', onBar({ i }) { if (i === 5) return 1; if (i === 15) return 0; } })` };
    const out = run(`indicator({ name: 'x', onBar({ use }) { const part = use('Once'); return { w: part.weight, s: part.signal }; } })`, [asset('X', wave(30))], 'indicator', library);
    expect(out.error).toBeUndefined();
    const w = out.outputs![0].series.w;
    expect(w[4]).toBe(0);
    expect(w[5]).toBe(1);
    expect(w[10]).toBe(1);
    expect(w[15]).toBe(0);
    expect(Number.isNaN(out.outputs![0].series.s[10])).toBe(true);
  });

  it('a market with no history yet is not traded at a later price', () => {
    const a = asset('A', wave(100));
    const late = asset('B', wave(100, 50));
    // B only starts trading at minute 60.
    const cut = (arr: Float64Array) => arr.slice(60);
    const b = { ...late, bars: late.bars.slice(60).map((bar, index) => ({ ...bar, index })), minuteTimes: cut(late.minuteTimes), minuteOpens: cut(late.minuteOpens), minuteCloses: cut(late.minuteCloses) };
    const out = run(`strategy({ name: 'x', universe: ['A', 'B'], onTicker() { return 1; }, onPortfolio() { return { B: 1 }; } })`, [a, b], 'backtest');
    expect(out.error).toBeUndefined();
    const fills = out.backtest!.fills.filter((fill) => fill.symbol === 'B');
    expect(fills.length).toBeGreaterThan(0);
    expect(fills[0].time).toBeGreaterThanOrEqual(60 * MIN);
  });
});
