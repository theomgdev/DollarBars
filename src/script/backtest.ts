/**
 * Portfolio simulation on dollar candles, after EasyFinLab's model: a strategy says what share of
 * equity it wants in each market (0.5 = half long, -0.3 = 30 % short, 1.5 = leveraged), and the
 * simulator trades the difference, paying fees and slippage on what changes hands.
 *
 * Several markets make candles at different moments, so time runs on an event clock: every candle
 * close in any market is a moment to decide, and every position is marked at its latest 1-minute
 * price. Decisions fill at the next minute's open by default, so a script can't trade at a price
 * it used to decide.
 */
import { Instance, type Definition, type Env, ScriptFailure, describeError } from './runtime';
import type { AssetInput, BacktestResult, Fill, InputValue, Metrics, ScriptBar, SeriesOutput, TradeRecord } from './types';

export interface BacktestSettings {
  execution: 'next' | 'close';
  feeBps: number;
  slippageBps: number;
  initialCapital: number;
  maxLeverage: number;
}

const DAY = 86_400_000;

/** Index of the last minute that started before `time`. */
function lastBefore(times: Float64Array, time: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < time) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

class Market {
  qty = 0;
  constructor(readonly asset: AssetInput) {}
  /** Latest price known at `time`. */
  mark(time: number): number {
    const at = lastBefore(this.asset.minuteTimes, time);
    // Before this market's first minute there is no price yet; using a later one would peek ahead.
    return at >= 0 ? this.asset.minuteCloses[at] : NaN;
  }
  /** Price a decision taken at `time` fills at. */
  fill(time: number, execution: 'next' | 'close'): number {
    if (execution === 'close') return this.mark(time);
    const before = lastBefore(this.asset.minuteTimes, time);
    if (before < 0) return NaN;
    const at = before + 1;
    if (at < this.asset.minuteTimes.length) return this.asset.minuteOpens[at];
    return this.mark(time);
  }
}

interface OpenTrade {
  side: 'long' | 'short';
  entryTime: number;
  entryBar: number;
  bought: number;
  boughtQty: number;
  sold: number;
  soldQty: number;
  fees: number;
  peak: number;
}

export interface BacktestRun {
  result: BacktestResult;
  outputs: SeriesOutput[];
}

export function backtest(def: Definition, assets: AssetInput[], inputs: Record<string, InputValue>, settings: BacktestSettings, env: Env): BacktestRun {
  if (!assets.length) throw new ScriptFailure({ message: 'No market data to test on.' });
  const instances = assets.map((asset) => new Instance(def, asset.bars, asset.symbol, inputs, { ...env, stack: [def.meta.name.toLowerCase()] }));
  const markets = assets.map((asset) => new Market(asset));
  const symbols = assets.map((asset) => asset.symbol);
  const onPortfolio = def.spec.onPortfolio;
  const portfolioState: Record<string, unknown> = {};
  const fee = Math.max(0, settings.feeBps) / 10_000;
  const slip = Math.max(0, settings.slippageBps) / 10_000;
  const capital = settings.initialCapital > 0 ? settings.initialCapital : 10_000;
  const maxLeverage = settings.maxLeverage > 0 ? settings.maxLeverage : 1;

  // The event clock: every closed candle of every market, oldest first.
  const events: Array<{ time: number; asset: number; index: number }> = [];
  assets.forEach((asset, a) => asset.bars.forEach((bar, index) => { if (!bar.live) events.push({ time: bar.time, asset: a, index }); }));
  events.sort((x, y) => x.time - y.time || x.asset - y.asset);
  if (!events.length) throw new ScriptFailure({ message: 'Not enough closed candles to test on.' });

  let cash = capital;
  const equityAt = (time: number) => cash + markets.reduce((sum, market) => sum + (market.qty ? market.qty * market.mark(time) : 0), 0);
  const raw: Record<string, number> = {};
  const targets: Record<string, number> = {};
  const latestBar: Record<string, ScriptBar> = {};
  const equity: BacktestResult['equity'] = [];
  const allocations: BacktestResult['allocations'] = [];
  const fills: Fill[] = [];
  const trades: TradeRecord[] = [];
  const open: Array<OpenTrade | undefined> = assets.map(() => undefined);
  let turnover = 0;
  let feesPaid = 0;
  let liquidated: number | undefined;
  let exposedTime = 0;
  let lastTime = events[0].time;
  const lastIndex = assets.map(() => 0);

  const weightOf = (a: number, time: number, eq: number) => (eq > 0 && markets[a].qty ? (markets[a].qty * markets[a].mark(time)) / eq : 0);

  const closeTrade = (a: number, time: number, isOpen = false) => {
    const trade = open[a];
    if (!trade) return;
    const exitQty = trade.side === 'long' ? trade.soldQty : trade.boughtQty;
    const entryQty = trade.side === 'long' ? trade.boughtQty : trade.soldQty;
    const entryValue = trade.side === 'long' ? trade.bought : trade.sold;
    const exitValue = trade.side === 'long' ? trade.sold : trade.bought;
    const entryPrice = entryQty ? entryValue / entryQty : NaN;
    let exitPrice = exitQty ? exitValue / exitQty : NaN;
    let pnl = trade.sold - trade.bought - trade.fees;
    if (isOpen) {
      // Still held: value the rest at the latest price.
      const markPrice = markets[a].mark(time);
      pnl += markets[a].qty * markPrice;
      exitPrice = markPrice;
    }
    trades.push({
      symbol: symbols[a], side: trade.side, entryTime: trade.entryTime, exitTime: time, entryPrice, exitPrice,
      size: trade.peak, pnl, returnPct: trade.peak ? (pnl / trade.peak) * 100 : 0, fees: trade.fees,
      candles: Math.max(0, lastIndex[a] - trade.entryBar), open: isOpen,
    });
    open[a] = undefined;
  };

  const trade = (a: number, dq: number, price: number, time: number, from: number, to: number) => {
    if (!dq || !Number.isFinite(price) || price <= 0) return;
    const market = markets[a];
    const fillPrice = price * (1 + Math.sign(dq) * slip);
    const notional = Math.abs(dq * fillPrice);
    const cost = notional * fee;
    // Split a flip (long to short) into a close and an open.
    const before = market.qty;
    const after = before + dq;
    if (before !== 0 && Math.sign(after) !== Math.sign(before)) {
      const closing = -before;
      const share = Math.abs(closing / dq);
      applyFill(a, closing, fillPrice, cost * share, time);
      closeTrade(a, time);
      if (after !== 0) applyFill(a, after, fillPrice, cost * (1 - share), time);
    } else {
      applyFill(a, dq, fillPrice, cost, time);
      if (after === 0) closeTrade(a, time);
    }
    cash -= dq * fillPrice + cost;
    feesPaid += cost;
    turnover += notional;
    fills.push({ symbol: symbols[a], time, price: fillPrice, qty: dq, fee: cost, from, to });
  };

  const applyFill = (a: number, dq: number, price: number, cost: number, time: number) => {
    const market = markets[a];
    if (!open[a] && dq !== 0) {
      open[a] = { side: dq > 0 ? 'long' : 'short', entryTime: time, entryBar: lastIndex[a], bought: 0, boughtQty: 0, sold: 0, soldQty: 0, fees: 0, peak: 0 };
    }
    const current = open[a]!;
    if (dq > 0) { current.bought += dq * price; current.boughtQty += dq; } else { current.sold += -dq * price; current.soldQty += -dq; }
    current.fees += cost;
    market.qty += dq;
    if (Math.abs(market.qty) < 1e-12) market.qty = 0;
    current.peak = Math.max(current.peak, Math.abs(market.qty * price));
  };

  for (let e = 0; e < events.length;) {
    const time = events[e].time;
    const group: Array<{ asset: number; index: number }> = [];
    while (e < events.length && events[e].time === time) { group.push(events[e]); e += 1; }

    if (markets.some((market) => market.qty !== 0)) exposedTime += time - lastTime;
    lastTime = time;

    let eq = equityAt(time);
    if (eq <= 0) {
      liquidated = time;
      markets.forEach((market, a) => { if (market.qty) trade(a, -market.qty, market.mark(time), time, weightOf(a, time, eq), 0); });
      equity.push({ time, value: Math.max(0, equityAt(time)) });
      break;
    }

    const updated: string[] = [];
    for (const { asset: a, index } of group) {
      lastIndex[a] = index;
      const instance = instances[a];
      instance.position = weightOf(a, time, eq);
      instance.equity = eq;
      const out = instance.runTo(index);
      latestBar[symbols[a]] = assets[a].bars[index];
      updated.push(symbols[a]);
      // NaN means "no opinion": keep the last target.
      if (Number.isFinite(out.weight)) raw[symbols[a]] = out.weight;
    }

    // Final weights for this moment.
    let wanted: Record<string, number> | undefined;
    if (onPortfolio) {
      const weights: Record<string, number> = {};
      symbols.forEach((symbol, a) => { weights[symbol] = weightOf(a, time, eq); });
      let answer: unknown;
      try {
        answer = onPortfolio({
          raw: { ...raw }, weights, equity: eq, time, updated, bars: { ...latestBar }, inputs: instances[0].inputs, state: portfolioState,
          log: (...values) => env.log(`[portfolio] ${values.map(String).join(' ')}`),
        });
      } catch (error) {
        throw new ScriptFailure({ ...describeError(error), message: `onPortfolio: ${describeError(error).message}` });
      }
      if (answer && typeof answer === 'object') {
        wanted = {};
        for (const symbol of symbols) {
          const value = (answer as Record<string, unknown>)[symbol];
          wanted[symbol] = typeof value === 'number' && Number.isFinite(value) ? value : 0;
        }
      }
    } else {
      wanted = {};
      for (const symbol of updated) if (symbol in raw) wanted[symbol] = raw[symbol];
      for (const symbol of symbols) if (!(symbol in wanted) && symbol in targets) wanted[symbol] = targets[symbol];
    }

    if (wanted) {
      Object.assign(targets, wanted);
      const gross = symbols.reduce((sum, symbol) => sum + Math.abs(targets[symbol] ?? 0), 0);
      const scale = gross > maxLeverage ? maxLeverage / gross : 1;
      const prices = markets.map((market) => market.fill(time, settings.execution));
      const eqExec = cash + markets.reduce((sum, market, a) => sum + (market.qty ? market.qty * (Number.isFinite(prices[a]) ? prices[a] : market.mark(time)) : 0), 0);
      symbols.forEach((symbol, a) => {
        if (!(symbol in targets)) return;
        const target = targets[symbol] * scale;
        const price = prices[a];
        if (!Number.isFinite(price) || price <= 0 || eqExec <= 0) return;
        const nowWeight = (markets[a].qty * price) / eqExec;
        const flat = target === 0 && markets[a].qty !== 0;
        const flip = Math.sign(target) !== Math.sign(nowWeight) && target !== 0;
        if (!flat && !flip && Math.abs(target - nowWeight) < 0.01) return;
        const dq = (target * eqExec) / price - markets[a].qty;
        trade(a, flat ? -markets[a].qty : dq, price, time, nowWeight, target);
      });
    }

    eq = equityAt(time);
    equity.push({ time, value: eq });
    const snapshot: Record<string, number> = {};
    symbols.forEach((symbol, a) => { snapshot[symbol] = weightOf(a, time, eq); });
    allocations.push({ time, weights: snapshot });
  }

  const endTime = equity.at(-1)?.time ?? events.at(-1)!.time;
  markets.forEach((_, a) => { if (open[a]) closeTrade(a, endTime, true); });

  // Buy and hold, equal weight, as the yardstick.
  const benchmark = buyAndHold(markets, equity.map((point) => point.time), capital, fee, slip);
  const marketFlow = assets.reduce((sum, asset) => sum + asset.bars.reduce((inner, bar) => inner + (bar.live ? 0 : bar.volume), 0), 0);
  const metrics = measure(equity, trades.filter((item) => !item.open), capital, feesPaid, turnover, exposedTime, marketFlow, trades.length);
  const benchmarkMetrics = measure(benchmark, [], capital, 0, capital, (endTime - events[0].time), marketFlow, 0);

  return {
    result: {
      equity,
      benchmark,
      drawdown: drawdowns(equity),
      allocations: thin(allocations, 1500),
      trades,
      fills,
      metrics,
      benchmarkMetrics,
      liquidated,
    },
    outputs: instances.map((instance) => instance.output()),
  };
}

function buyAndHold(markets: Market[], times: number[], capital: number, fee: number, slip: number) {
  if (!times.length) return [];
  const start = times[0];
  const share = capital / markets.length;
  // Each market's share is bought at its first known price; until then it waits as cash.
  const qty = markets.map(() => 0);
  return times.map((time) => ({
    time,
    value: markets.reduce((sum, market, a) => {
      if (!qty[a]) {
        const price = market.mark(Math.max(start, time)) * (1 + slip);
        if (price > 0) qty[a] = (share * (1 - fee)) / price;
        else return sum + share;
      }
      return sum + qty[a] * market.mark(time);
    }, 0),
  }));
}

function drawdowns(equity: Array<{ time: number; value: number }>) {
  let peak = -Infinity;
  return equity.map((point) => {
    peak = Math.max(peak, point.value);
    return { time: point.time, value: peak > 0 ? (point.value / peak - 1) * 100 : 0 };
  });
}

function thin<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  const step = items.length / max;
  const out: T[] = [];
  for (let k = 0; k < max; k += 1) out.push(items[Math.floor(k * step)]);
  out.push(items[items.length - 1]);
  return out;
}

export function measure(
  equity: Array<{ time: number; value: number }>, closed: TradeRecord[], capital: number, fees: number, turnover: number,
  exposedTime: number, marketFlow: number, tradeCount: number,
): Metrics {
  const final = equity.at(-1)?.value ?? capital;
  const start = equity[0]?.time ?? 0;
  const end = equity.at(-1)?.time ?? start;
  const days = Math.max(0, (end - start) / DAY);
  const totalReturn = final / capital - 1;
  const annualReturn = days >= 1 ? Math.sign(1 + totalReturn) * Math.abs(1 + totalReturn) ** (365 / days) - 1 : NaN;

  // Returns sampled once a day (or every 4 hours for short tests) for risk figures.
  const step = days >= 20 ? DAY : DAY / 6;
  const perYear = (365 * DAY) / step;
  const sampled: number[] = [];
  let k = 0;
  for (let t = start; t <= end; t += step) {
    while (k + 1 < equity.length && equity[k + 1].time <= t) k += 1;
    sampled.push(equity[k].value);
  }
  sampled.push(final);
  const returns: number[] = [];
  for (let i = 1; i < sampled.length; i += 1) if (sampled[i - 1] > 0) returns.push(sampled[i] / sampled[i - 1] - 1);
  const mean = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const sd = returns.length > 1 ? Math.sqrt(returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length - 1)) : 0;
  const downs = returns.filter((r) => r < 0);
  const dd = downs.length ? Math.sqrt(downs.reduce((a, b) => a + b * b, 0) / returns.length) : 0;

  let peak = -Infinity;
  let peakTime = start;
  let maxDrawdown = 0;
  let maxDrawdownDays = 0;
  for (const point of equity) {
    if (point.value >= peak) { peak = point.value; peakTime = point.time; }
    const draw = peak > 0 ? point.value / peak - 1 : 0;
    if (draw < maxDrawdown) maxDrawdown = draw;
    if (draw < 0) maxDrawdownDays = Math.max(maxDrawdownDays, (point.time - peakTime) / DAY);
  }

  const wins = closed.filter((trade) => trade.pnl > 0);
  const losses = closed.filter((trade) => trade.pnl <= 0);
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.pnl, 0);

  return {
    totalReturn: totalReturn * 100,
    annualReturn: annualReturn * 100,
    volatility: sd * Math.sqrt(perYear) * 100,
    sharpe: sd > 0 ? (mean / sd) * Math.sqrt(perYear) : 0,
    sortino: dd > 0 ? (mean / dd) * Math.sqrt(perYear) : 0,
    calmar: maxDrawdown < 0 && Number.isFinite(annualReturn) ? annualReturn / -maxDrawdown : 0,
    maxDrawdown: maxDrawdown * 100,
    maxDrawdownDays,
    trades: tradeCount,
    winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    avgTrade: closed.length ? closed.reduce((a, t) => a + t.returnPct, 0) / closed.length : 0,
    fees,
    turnover: turnover / capital,
    exposure: end > start ? Math.min(100, (exposedTime / (end - start)) * 100) : 0,
    days,
    returnPerBillion: marketFlow > 0 ? (totalReturn * 100) / (marketFlow / 1e9) : 0,
    finalEquity: final,
  };
}
