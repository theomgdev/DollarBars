/**
 * Scripts that ship with the app. They can't be changed in place; editing one makes a copy.
 * Each one shows an idea that only works because every candle holds the same amount of money.
 */
export interface ExampleScript {
  id: string;
  name: string;
  kind: 'indicator' | 'strategy';
  blurb: string;
  source: string;
}

export const STARTER_INDICATOR = `// An indicator runs once per candle, oldest first, and returns what to draw.
// Every candle here holds the same amount of money traded, so "length 20"
// means the last 20 equal slices of turnover, not 20 hours.
indicator({
  name: 'My indicator',
  overlay: false,            // true draws over the candles, false gets its own strip
  inputs: { length: 20 },    // shown as settings; read them from ctx.inputs
  levels: [0],
  onBar({ bar, ta, inputs }) {
    const fair = ta.ema(bar.close, inputs.length);
    // Return a number, or an object with one line per key.
    return { distance: (bar.close / fair - 1) * 100 };
  },
});
`;

export const STARTER_STRATEGY = `// A strategy returns how much of your equity it wants in the market
// after each candle closes: 1 = all in long, 0 = flat, -0.5 = half short.
// Return nothing (undefined) to keep what you hold.
// Orders fill at the next minute's open, so it can't trade on a price it just saw.
strategy({
  name: 'My strategy',
  inputs: { fast: 20, slow: 60 },
  fee: 10,          // basis points per trade (0.10 %)
  slippage: 2,      // basis points
  onBar({ bar, ta, inputs, plot }) {
    const fast = ta.ema(bar.close, inputs.fast);
    const slow = ta.ema(bar.close, inputs.slow);
    plot('fast', fast, { color: '#d9a21b' });
    plot('slow', slow, { color: '#4a90d9' });
    if (!Number.isFinite(slow)) return;   // still warming up
    return fast > slow ? 1 : 0;
  },
});
`;

export const EXAMPLES: ExampleScript[] = [
  {
    id: 'ex:tempo',
    name: 'Tempo',
    kind: 'indicator',
    blurb: 'How fast money is arriving compared with normal. Spikes mark the moments the crowd rushed in.',
    source: `// Tempo: a dollar candle fills faster when money rushes in.
// 1 = the usual pace, 3 = three times faster than the recent median.
indicator({
  name: 'Tempo',
  inputs: { lookback: 100, rush: 2.5 },
  levels: [1],
  plots: { tempo: { style: 'histogram', label: 'Tempo' } },
  onBar({ ta, inputs, mark, alert, bar }) {
    const tempo = ta.tempo(inputs.lookback);
    if (tempo > inputs.rush && ta.prev(tempo, 1) <= inputs.rush) {
      mark('rush', { color: '#e2694f' });
      alert('Money is arriving ' + tempo.toFixed(1) + '× faster than usual at ' + bar.close);
    }
    return { tempo };
  },
});
`,
  },
  {
    id: 'ex:effort',
    name: 'Effort vs result',
    kind: 'indicator',
    blurb: 'Every candle is the same effort (money). A small move for that effort means someone is absorbing the orders; on Binance it says whose.',
    source: `// Effort vs result, after Wyckoff. On dollar candles the effort is fixed,
// so the result alone tells the story: how far did that much money move the price?
// Low result (below 0.4) = absorption, a big player taking the other side.
// High result (above 2) = the path of least resistance.
// On Binance it also knows who pushed (bar.buy, bar.sell) and names the side that was absorbed.
// Tested on 65 markets: absorption marks did not point the next move either way, so read them as
// "who is meeting resistance", not as buy or sell.
indicator({
  name: 'Effort vs result',
  inputs: { length: 50, absorb: 0.4, ease: 2 },
  levels: [1],
  plots: { result: { style: 'histogram', label: 'Result' }, trend: { color: '#d9a21b', label: 'Average' } },
  onBar({ bar, ta, inputs, mark }) {
    const move = Math.abs(bar.close - bar.open);
    const typical = ta.sma(move, inputs.length);
    const result = typical > 0 ? move / typical : NaN;
    const trend = ta.ema(result, 10);
    const flow = ta.delta();   // buyers minus sellers, -1..1 (NaN off Binance)
    if (result < inputs.absorb && Number.isFinite(flow) && Math.abs(flow) > 0.15) {
      // Takers pushed hard one way and price barely moved: resting orders on the other side soaked it up.
      if (flow < 0) mark('sellers absorbed', { color: '#2fa38b', position: 'belowBar', shape: 'circle' });
      else mark('buyers absorbed', { color: '#e2694f', position: 'aboveBar', shape: 'circle' });
    } else if (result < inputs.absorb && !Number.isFinite(flow) && ta.tempo(inputs.length) > 1.5) {
      mark('absorb', { color: '#4a90d9', position: 'belowBar', shape: 'circle' });
    }
    return { result, trend };
  },
});
`,
  },
  {
    id: 'ex:crowd',
    name: 'Crowd mood',
    kind: 'indicator',
    blurb: 'Fear and greed from how far and how fast price moved: −100 is panic selling, +100 is euphoria.',
    source: `// Crowd mood: stretch (how far from fair value) times urgency (tempo).
// People sell fastest when they are scared and buy fastest when they fear missing out.
indicator({
  name: 'Crowd mood',
  inputs: { length: 40 },
  range: [-100, 100],
  levels: [-60, 0, 60],
  plots: { mood: { color: '#b06ad0', width: 2, label: 'Mood' } },
  onBar({ bar, ta, inputs }) {
    const stretch = ta.zscore(bar.close, inputs.length);          // standard deviations from the mean
    const urgency = Math.min(3, ta.nz(ta.tempo(inputs.length * 2), 1));
    const raw = stretch * Math.sqrt(urgency) * 30;
    return { mood: Math.max(-100, Math.min(100, ta.ema(raw, 3))) };
  },
});
`,
  },
  {
    id: 'ex:filtered-rsi',
    name: 'RSI with tempo filter',
    kind: 'indicator',
    blurb: 'Builds on two other studies with use(): the RSI built-in and the Tempo script.',
    source: `// Scripts are building blocks: use() runs another script or a built-in
// indicator on the same candles and hands back its latest values.
indicator({
  name: 'RSI with tempo filter',
  inputs: { length: 14 },
  range: [0, 100],
  levels: [30, 50, 70],
  onBar({ use, inputs, mark }) {
    const rsi = use('rsi', { length: inputs.length }).value;   // built-in RSI
    const tempo = use('Tempo').tempo;                           // the Tempo script
    // Oversold only counts when the selling was urgent.
    if (rsi < 30 && tempo > 2) mark('capitulation', { color: '#2fa38b', position: 'belowBar' });
    return { rsi };
  },
});
`,
  },
  {
    id: 'ex:trend',
    name: 'Trend rider',
    kind: 'strategy',
    blurb: 'Long while the fast average is above the slow one. Plain, and a good yardstick.',
    source: STARTER_STRATEGY.replace("name: 'My strategy'", "name: 'Trend rider'"),
  },
  {
    id: 'ex:panic',
    name: 'Buy the panic',
    kind: 'strategy',
    blurb: 'Buys when price is stretched down and money is rushing out, sells into the bounce.',
    source: `// Buy the panic: the best entries often come when everyone sells at once.
// Enter when price is far below its mean AND candles are filling fast (urgent selling).
// Leave when the mood recovers or after a fixed number of candles.
strategy({
  name: 'Buy the panic',
  inputs: { length: 40, stretch: -2, rush: 1.8, hold: 30 },
  onBar({ bar, ta, inputs, state, position, mark }) {
    const z = ta.zscore(bar.close, inputs.length);
    const tempo = ta.tempo(inputs.length * 2);
    if (position === 0 && z < inputs.stretch && tempo > inputs.rush) {
      state.entered = bar.index;
      mark('panic', { color: '#2fa38b', position: 'belowBar' });
      return 1;
    }
    if (position > 0 && (z > 0.5 || bar.index - state.entered >= inputs.hold)) return 0;
  },
});
`,
  },
  {
    id: 'ex:breakout',
    name: 'Breakout with flow',
    kind: 'strategy',
    blurb: 'Takes channel breakouts only when money is arriving faster than usual, and flips short on breakdowns.',
    source: `// A breakout without money behind it is often a trap.
// Long above the channel, short below it, but only when tempo confirms.
strategy({
  name: 'Breakout with flow',
  inputs: { channel: 40, confirm: 1.3, allowShort: true },
  onBar({ bar, ta, inputs, plot }) {
    const upper = ta.prev(ta.highest(bar.high, inputs.channel), 1);
    const lower = ta.prev(ta.lowest(bar.low, inputs.channel), 1);
    plot('upper', upper, { color: '#2fa38b' });
    plot('lower', lower, { color: '#e2694f' });
    const tempo = ta.tempo(100);
    if (bar.close > upper && tempo > inputs.confirm) return 1;
    if (bar.close < lower && tempo > inputs.confirm) return inputs.allowShort ? -1 : 0;
  },
});
`,
  },
  {
    id: 'ex:ensemble',
    name: 'Ensemble',
    kind: 'strategy',
    blurb: 'Asks two other strategies with use() and holds the average of what they want.',
    source: `// Strategies can be parts of a bigger strategy. use() runs each one on the
// same candles; .weight is the position it wants right now.
strategy({
  name: 'Ensemble',
  onBar({ use }) {
    const trend = use('Trend rider').weight;
    const panic = use('Buy the panic').weight;
    // .weight is the position each part holds now (0 when it is out).
    const votes = [trend, panic].filter(Number.isFinite);
    if (!votes.length) return;
    return votes.reduce((a, b) => a + b, 0) / votes.length;
  },
});
`,
  },
  {
    id: 'ex:compass',
    name: 'Ride the compass',
    kind: 'strategy',
    blurb: 'Holds the share of equity Growth Compass reads after each candle: the built-in allocation, as a strategy you can test or run as a bot.',
    source: `// Growth Compass is a built-in indicator, so any script can call it with use().
// .allocation is the share to hold (0–100) after its no-trade band, leaning with how fast
// dollar candles fill; .target is before the band; .universal the share that grew most lately;
// .best the fixed share that grew most over its memory.
strategy({
  name: 'Ride the compass',
  inputs: { cost: 10 },
  onBar({ use, inputs }) {
    const compass = use('Growth Compass', { cost: inputs.cost });
    if (Number.isFinite(compass.allocation)) return compass.allocation / 100;
  },
});
`,
  },
  {
    id: 'ex:compass-basket',
    name: 'Compass basket',
    kind: 'strategy',
    blurb: 'Several markets: each gets an equal slot, filled to the share its own Growth Compass reads; the rest stays in cash.',
    source: `// Each market makes its own dollar candles and reads its own Growth Compass in onTicker.
// onPortfolio gives every market an equal slot and fills it to that market's reading.
// In the 2023–2026 test it had the smallest drawdown of the baskets tried.
// For the full mixing engine, open the Growth Compass panel (G).
strategy({
  name: 'Compass basket',
  universe: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
  onTicker({ use }) {
    return use('Growth Compass').allocation / 100;
  },
  onPortfolio({ raw }) {
    const markets = Object.keys(raw);
    const weights = {};
    for (const symbol of markets) weights[symbol] = raw[symbol] / 4;
    return weights;
  },
});
`,
  },
  {
    id: 'ex:rotation',
    name: 'Momentum rotation',
    kind: 'strategy',
    blurb: 'Several markets at once: scores each by momentum and holds the two strongest, or cash.',
    source: `// Several markets: list them in universe. onTicker runs for each market's own
// candles and returns a score; onPortfolio sees every score and decides the weights.
// Each market makes its candles at its own pace, so decisions happen whenever
// any of them closes a candle.
strategy({
  name: 'Momentum rotation',
  universe: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
  inputs: { lookback: 60, hold: 2 },
  onTicker({ bar, ta, inputs }) {
    return ta.roc(bar.close, inputs.lookback);   // % change over the lookback
  },
  onPortfolio({ raw, inputs }) {
    const ranked = Object.entries(raw).filter(([, score]) => score > 0).sort((a, b) => b[1] - a[1]).slice(0, inputs.hold);
    const weights = {};
    for (const [symbol] of ranked) weights[symbol] = 1 / inputs.hold;
    return weights;   // markets left out are sold
  },
});
`,
  },
  {
    id: 'ex:unpaid',
    name: 'Unpaid move fade',
    kind: 'strategy',
    blurb: 'Buys unusually large falls that sellers did not pay for. Needs Binance (buyers and sellers apart). Beat the same rule on the whole fall on 44 fresh markets; costs matter.',
    source: `// A move has two parts: what takers' buying and selling paid for, and the rest (ta.backed).
// On 65 Binance markets the unpaid part was given back more than the paid part over the next
// half day, on almost every market. This rule (z below -1.5, out above 0, 12 bp a side, about a
// quarter of the time in the market) was written down before it was run on two fresh sets of 22
// markets: it beat the same rule on the whole move in 2020–22 and in 2023–26 on both, and beat
// holding the market for the same share of time (about +0.09 to +0.15 log growth a year).
// It won on 12–17 of 22 markets, not all: test it here, with your costs, before trusting it.
strategy({
  name: 'Unpaid move fade',
  inputs: { length: 96, entry: 1.5, exit: 0 },
  fee: 10,
  slippage: 2,
  onBar({ ta, inputs, plot }) {
    const move = ta.backed(inputs.length);           // { paid, unpaid, move } in percent
    const z = ta.zscore(move.unpaid, 500);           // how unusual the unpaid part is here
    plot('unpaid', z, { color: '#e2694f', label: 'Unpaid (z)' });
    if (!Number.isFinite(z)) return 0;               // no split on this venue, or warming up
    if (z < -inputs.entry) return 1;                 // price fell further than sellers paid for
    if (z > inputs.exit) return 0;                   // given back: step out
  },
});
`,
  },
];

/** "name: '…'" from a script's source, for lists, without running it. */
export function scriptName(source: string): string {
  const match = /name\s*:\s*(['"`])((?:(?!\1).){1,80})\1/.exec(source);
  return match ? match[2] : 'Untitled script';
}

export function scriptKind(source: string): 'indicator' | 'strategy' {
  return /\bstrategy\s*\(/.test(source) ? 'strategy' : 'indicator';
}
