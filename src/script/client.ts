/** Runs scripts in a Web Worker; a run that hangs is stopped by replacing the worker. */
import type { DollarBar, MinuteCandle } from '../domain/types';
import type { AssetInput, RunRequest, RunResponse, ScriptBar } from './types';
// Inline: the worker starts from a blob, so it runs under the page's content security policy.
import ScriptWorkerScript from './worker?worker&inline';

const MINUTE = 60_000;

class ScriptWorker {
  private worker?: Worker;
  private queue: Promise<unknown> = Promise.resolve();
  private next = 1;

  private spawn(): Worker {
    this.worker ??= new ScriptWorkerScript();
    return this.worker;
  }

  /** Runs after the previous request of this worker; at most `timeoutMs` of wall time. */
  run(request: Omit<RunRequest, 'id'>, timeoutMs = 12_000): Promise<RunResponse> {
    const job = this.queue.then(() => new Promise<RunResponse>((resolve) => {
      const id = this.next++;
      const worker = this.spawn();
      // Every listener is removed when the run ends: a listener left behind would keep this run's
      // candles alive for as long as the worker lives.
      const finish = (response: RunResponse, kill: boolean) => {
        clearTimeout(timer);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        if (kill) {
          worker.terminate();
          if (this.worker === worker) this.worker = undefined;
        }
        resolve(response);
      };
      const timer = setTimeout(() => {
        finish({ id, logs: [], elapsed: timeoutMs, error: { message: `The script didn't finish in ${Math.round(timeoutMs / 1000)} s and was stopped. Look for a loop that never ends.` } }, true);
      }, timeoutMs);
      const onMessage = (event: MessageEvent<RunResponse>) => {
        if (event.data.id !== id) return;
        finish(event.data, false);
      };
      const onError = (event: ErrorEvent) => {
        event.preventDefault();
        finish({ id, logs: [], elapsed: 0, error: { message: event.message || 'The script worker failed to start.' } }, true);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({ ...request, id, budget: Math.max(1_000, timeoutMs - 1_000) });
    }));
    this.queue = job.catch(() => undefined);
    return job;
  }
}

/** Chart studies and backtests get their own worker, so a long test never stalls a chart. */
export const studyWorker = new ScriptWorker();
export const testWorker = new ScriptWorker();

export function toScriptBars(bars: readonly DollarBar[]): ScriptBar[] {
  return bars.map((bar, index) => ({
    index,
    time: bar.endTime + MINUTE,
    startTime: bar.startTime,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.quoteVolume,
    baseVolume: bar.baseVolume,
    buy: bar.buyQuoteVolume ?? NaN,
    sell: bar.buyQuoteVolume === undefined ? NaN : bar.quoteVolume - bar.buyQuoteVolume,
    duration: bar.durationMs,
    minutes: bar.minuteCount,
    live: !bar.isComplete || Boolean(bar.isProvisional),
  }));
}

export function toAsset(symbol: string, bars: readonly DollarBar[], candles: readonly MinuteCandle[]): AssetInput {
  const n = candles.length;
  const minuteTimes = new Float64Array(n);
  const minuteOpens = new Float64Array(n);
  const minuteCloses = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    minuteTimes[i] = candles[i].time;
    minuteOpens[i] = candles[i].open;
    minuteCloses[i] = candles[i].close;
  }
  return { symbol, bars: toScriptBars(bars), minuteTimes, minuteOpens, minuteCloses };
}
