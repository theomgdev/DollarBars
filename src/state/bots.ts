/**
 * Strategies trading the paper account live: when a dollar candle closes on a chart of the
 * bot's market, the strategy runs over the closed candles and the account moves to its target.
 */
import type { Instrument } from '../domain/types';
import { quoteKey } from '../data/priceHub';
import { studyWorker, toScriptBars } from '../script/client';
import type { InputValue } from '../script/types';
import { rebalance } from '../trade/paper';
import { equity as accountEquity } from '../trade/paper';
import { isLeader, whenLeader } from './leader';
import { currentPrices, notify, paper } from './paper';
import { findScript, libraryOf } from './scripts';
import { persistentStore } from './store';
import { runtimes } from './workspace';

export interface Bot {
  id: string;
  scriptId: string;
  name: string;
  instrument: Instrument;
  key: string;
  inputs: Record<string, InputValue>;
  started: number;
  /** End of the last candle acted on. */
  lastBarEnd?: number;
  /** Last target weight the strategy asked for. */
  weight?: number;
  status: string;
}

export const bots = persistentStore<{ list: Bot[] }>('dollarbars:bots:v1', { list: [] }, (value) => ({ list: Array.isArray(value.list) ? value.list.filter((bot) => bot && typeof bot.id === 'string' && bot.instrument && typeof bot.key === 'string') : [] }), { sync: true });

function patchBot(id: string, patch: Partial<Bot>) {
  bots.set((state) => ({ list: state.list.map((bot) => (bot.id === id ? { ...bot, ...patch } : bot)) }));
}

/** The bot already trading a market, if any: two bots on one market would undo each other's orders. */
export function botOn(key: string): Bot | undefined {
  return bots.get().list.find((bot) => bot.key === key);
}

export function startBot(scriptId: string, name: string, instrument: Instrument, inputs: Record<string, InputValue>): void {
  const key = quoteKey(instrument);
  const id = `bot-${Date.now().toString(36)}`;
  // It acts on the next candle that closes, not on one that closed before it started.
  const runtime = Object.values(runtimes.get()).find((item) => quoteKey(item.instrument) === key && item.phase === 'ready');
  const lastBarEnd = runtime?.bars.filter((bar) => bar.isComplete && !bar.isProvisional).at(-1)?.endTime;
  bots.set((state) => ({
    list: [...state.list.filter((bot) => bot.key !== key), { id, scriptId, name, instrument, key, inputs, started: Date.now(), lastBarEnd, status: 'Waiting for the next candle to close' }],
  }));
  queueCheck();
}

export function stopBot(id: string): void {
  bots.set((state) => ({ list: state.list.filter((bot) => bot.id !== id) }));
}

export function stopAllBots(): void {
  bots.set({ list: [] });
}

const busy = new Set<string>();

async function step(bot: Bot): Promise<void> {
  // Only the leading tab trades, so two open tabs don't place every order twice.
  if (!isLeader()) return;
  const runtime = Object.values(runtimes.get()).find((item) => quoteKey(item.instrument) === bot.key && item.phase === 'ready');
  if (!runtime) {
    if (bot.status !== 'Paused: open this market on a chart to keep it trading') patchBot(bot.id, { status: 'Paused: open this market on a chart to keep it trading' });
    return;
  }
  const closed = runtime.bars.filter((bar) => bar.isComplete && !bar.isProvisional);
  const last = closed.at(-1);
  if (!last || (bot.lastBarEnd !== undefined && last.endTime <= bot.lastBarEnd)) return;
  const script = findScript(bot.scriptId);
  if (!script) {
    patchBot(bot.id, { status: 'Stopped: the script was deleted' });
    return;
  }
  busy.add(bot.id);
  try {
    const empty = new Float64Array(0);
    const response = await studyWorker.run({
      source: script.source, library: libraryOf(), inputs: bot.inputs, mode: 'indicator', equity: accountEquity(paper.get(), currentPrices()),
      assets: [{ symbol: runtime.instrument.symbol, bars: toScriptBars(closed), minuteTimes: empty, minuteOpens: empty, minuteCloses: empty }],
    }, 8_000);
    if (!bots.get().list.some((item) => item.id === bot.id)) return;
    if (response.error) {
      patchBot(bot.id, { status: `Error: ${response.error.message}`, lastBarEnd: last.endTime });
      return;
    }
    const weights = response.outputs?.[0]?.weights ?? [];
    const target = weights.at(-1);
    if (target === undefined || !Number.isFinite(target)) {
      patchBot(bot.id, { status: 'Holding', lastBarEnd: last.endTime });
      return;
    }
    const prices = currentPrices();
    const price = prices[bot.key] ?? runtime.lastPrice;
    if (!price) return;
    const outcome = rebalance(paper.get(), runtime.instrument, bot.key, target, price, prices, `bot:${bot.scriptId}`);
    paper.set(outcome.account);
    for (const fill of outcome.fills) notify(`${bot.name} ${fill.side === 'buy' ? 'bought' : 'sold'} ${fill.qty.toLocaleString('en-US', { maximumSignificantDigits: 5 })} ${fill.symbol} (paper)`);
    patchBot(bot.id, { weight: target, lastBarEnd: last.endTime, status: `Wants ${Math.round(target * 100)}% of equity` });
  } finally {
    busy.delete(bot.id);
  }
}

let queued = false;
function queueCheck() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    for (const bot of bots.get().list) if (!busy.has(bot.id)) void step(bot);
  }, 400);
}

let started = false;
export function startBotEngine(): void {
  if (started) return;
  started = true;
  runtimes.subscribe(() => {
    if (bots.get().list.length) queueCheck();
  });
  whenLeader(() => {
    if (bots.get().list.length) queueCheck();
  });
}
