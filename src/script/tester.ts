/** Gathers candles for a strategy's markets and runs the test in the worker. */
import { peakMinuteNotional, volumeBars } from '../domain/volumeBars';
import type { DollarBar, MinuteCandle } from '../domain/types';
import { loadHistory } from '../data/history';
import { currentProviderSettings } from '../data/priceHub';
import { requireProvider } from '../data/providers';
import { ProviderContext } from '../data/providers/types';
import { findScript, libraryOf, scripts, testRun } from '../state/scripts';
import { runtimes, workspace, activePaneView } from '../state/workspace';
import { testWorker, toAsset } from './client';
import type { AssetInput } from './types';

const DAY = 86_400_000;
let generation = 0;

export async function runStrategyTest(scriptId: string): Promise<void> {
  const run = ++generation;
  const script = findScript(scriptId);
  if (!script) return;
  scripts.patch({ strategyId: scriptId });
  const ws = workspace.get();
  const view = activePaneView(ws);
  const runtime = runtimes.get()[view.id];
  if (!runtime || runtime.phase !== 'ready' || !runtime.bars.length) {
    testRun.set({ status: 'error', scriptId, logs: [], error: { message: 'The chart has no candles yet. Wait for it to load, then run the test again.' } });
    return;
  }
  testRun.set({ status: 'running', scriptId, logs: [], message: 'Reading the strategy…' });
  const library = libraryOf();
  const inputs = scripts.get().strategyInputs[scriptId] ?? {};
  const inspect = await testWorker.run({ source: script.source, library, inputs, assets: [], mode: 'inspect' }, 5_000);
  if (run !== generation) return;
  if (inspect.error || !inspect.meta) {
    testRun.set({ status: 'error', scriptId, logs: inspect.logs, error: inspect.error ?? { message: 'The strategy could not be read.' } });
    return;
  }
  const meta = inspect.meta;
  if (meta.kind !== 'strategy') {
    testRun.set({ status: 'error', scriptId, meta, logs: [], error: { message: `${meta.name} is an indicator. Add it to the chart instead, or write a strategy({ … }) that returns a target weight.` } });
    return;
  }

  const provider = runtime.provider;
  const closed = (bars: DollarBar[]) => bars.filter((bar) => bar.isComplete && !bar.isProvisional);
  const own = { symbol: runtime.instrument.symbol, bars: closed(runtime.bars), candles: runtime.candles };
  const markets: Array<{ symbol: string; bars: DollarBar[]; candles: readonly MinuteCandle[] }> = [];
  const universe = meta.universe.length ? meta.universe : [runtime.instrument.symbol];

  for (const [k, symbol] of universe.entries()) {
    if (symbol === own.symbol) {
      markets.push(own);
      continue;
    }
    testRun.set({ status: 'loading', scriptId, meta, logs: [], message: `Loading ${symbol} (${k + 1} of ${universe.length})…` });
    try {
      const instrument = provider.fromSymbol(symbol);
      const ctx = new ProviderContext(currentProviderSettings(), requireProvider(provider.id));
      const now = Date.now();
      const candles = await loadHistory(provider, ctx, instrument, now - runtime.windowDays * DAY, now);
      if (run !== generation) return;
      const threshold = peakMinuteNotional(candles) * runtime.multiplier;
      markets.push({ symbol, bars: threshold > 0 ? volumeBars(candles, { threshold }) : [], candles });
    } catch (error) {
      if (run !== generation) return;
      testRun.set({ status: 'error', scriptId, meta, logs: [], error: { message: `Couldn't load ${symbol} from ${provider.label}: ${error instanceof Error ? error.message : String(error)}` } });
      return;
    }
  }

  testRun.set({ status: 'running', scriptId, meta, logs: [], message: 'Testing…' });
  const assets: AssetInput[] = markets.map((market) => toAsset(market.symbol, market.bars, market.candles));
  const settings = { ...scripts.get().testSettings[scriptId] };
  const response = await testWorker.run({ source: script.source, library, inputs, assets, mode: 'backtest', settings }, 30_000);
  if (run !== generation) return;
  if (response.error || !response.backtest) {
    testRun.set({ status: 'error', scriptId, meta, logs: response.logs, error: response.error ?? { message: 'The test returned nothing.' } });
    return;
  }
  testRun.set({
    status: 'done', scriptId, meta, logs: response.logs, result: response.backtest, outputs: response.outputs, elapsed: response.elapsed,
    provider: provider.id, threshold: runtime.threshold, windowDays: runtime.windowDays, finishedAt: Date.now(),
    label: universe.join(', '),
  });
}
