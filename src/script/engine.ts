/** One request in, one response out. Pure, so tests can call it without a worker. */
import { backtest } from './backtest';
import { compile, describeError, makeEnv, runSeries, ScriptFailure } from './runtime';
import type { RunRequest, RunResponse } from './types';

export function execute(request: RunRequest): RunResponse {
  const started = Date.now();
  const logs: string[] = [];
  const log = (line: string) => { if (logs.length < 500) logs.push(line); else if (logs.length === 500) logs.push('… more log lines were cut.'); };
  try {
    const def = compile(request.source);
    const meta = def.meta;
    if (request.mode === 'inspect') return { id: request.id, meta, logs, elapsed: Date.now() - started };
    // Candles are shared by every part of a run, so a script can't change them for the next one.
    for (const asset of request.assets) {
      for (const bar of asset.bars) Object.freeze(bar);
      Object.freeze(asset.bars);
    }
    const env = makeEnv(request.library, log, request.budget ?? 8_000);
    if (request.mode === 'indicator' || meta.kind === 'indicator') {
      if (request.mode === 'backtest') throw new ScriptFailure({ message: 'This script is an indicator. Strategies are tested; declare it with strategy({ … }) and return a target weight from onBar.' });
      const outputs = request.assets.map((asset) => runSeries(def, asset.bars, asset.symbol, request.inputs, env, request.equity));
      return { id: request.id, meta, outputs, logs, elapsed: Date.now() - started };
    }
    const settings = {
      execution: request.settings?.execution ?? meta.execution,
      feeBps: request.settings?.feeBps ?? meta.feeBps,
      slippageBps: request.settings?.slippageBps ?? meta.slippageBps,
      initialCapital: request.settings?.initialCapital ?? meta.initialCapital,
      maxLeverage: request.settings?.maxLeverage ?? meta.maxLeverage,
    };
    const run = backtest(def, request.assets, request.inputs, settings, env);
    return { id: request.id, meta, outputs: run.outputs, backtest: run.result, logs, elapsed: Date.now() - started };
  } catch (error) {
    return { id: request.id, logs, error: describeError(error), elapsed: Date.now() - started };
  }
}
