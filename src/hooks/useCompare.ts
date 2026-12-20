import { useEffect, useMemo, useState } from 'react';
import type { DollarBar, Instrument, MinuteCandle } from '../domain/types';
import type { ComputedIndicator, IndicatorDef, OutputDef } from '../domain/indicators';
import { changeOnClock, ownChange, stepCorrelation } from '../domain/compare';
import { loadHistory } from '../data/history';
import { requireProvider } from '../data/providers';
import { ProviderContext, type ProviderSettings } from '../data/providers/types';
import { pairLabel } from '../domain/format';

/** Colours for the compared markets; this market's own line uses the neutral one. */
export const COMPARE_COLORS = ['#4a90d9', '#d45d93', '#2fa38b'];
const OWN_COLOR = '#8c939c';
const REFRESH_MS = 60_000;

const keyOf = (instrument: Instrument) => `${instrument.provider}:${instrument.symbol}`;

interface Loaded {
  candles: MinuteCandle[];
  error?: string;
}

/**
 * Other markets' minutes over the same window, kept fresh once a minute. History is cached,
 * so a refresh only fetches the minutes that closed since.
 */
export function useCompareCandles(list: Instrument[], windowDays: number, settings: ProviderSettings) {
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const signature = list.map(keyOf).join(',');
  useEffect(() => {
    if (!list.length) {
      setLoaded({});
      return undefined;
    }
    const controller = new AbortController();
    const load = async () => {
      await Promise.all(list.map(async (instrument) => {
        const provider = requireProvider(instrument.provider);
        const now = Date.now();
        const days = Math.min(windowDays, provider.maxHistoryDays);
        try {
          const candles = await loadHistory(provider, new ProviderContext(settings, provider), instrument, now - days * 86_400_000, now, { signal: controller.signal });
          if (!controller.signal.aborted) setLoaded((state) => ({ ...state, [keyOf(instrument)]: { candles } }));
        } catch (error) {
          if (controller.signal.aborted) return;
          setLoaded((state) => ({ ...state, [keyOf(instrument)]: { candles: state[keyOf(instrument)]?.candles ?? [], error: error instanceof Error ? error.message : String(error) } }));
        }
      }));
    };
    // The next refresh is scheduled when this one ends, so a slow network never stacks loads.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      await load();
      if (!controller.signal.aborted) timer = setTimeout(loop, REFRESH_MS);
    };
    void loop();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [signature, windowDays, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  return loaded;
}

export interface CompareLayer {
  study?: ComputedIndicator;
  /** Markets still loading or that failed, for the chip row. */
  status: Record<string, 'loading' | 'ready' | 'error'>;
}

/**
 * A strip under the price: every market's change since the chart's first candle, read on this
 * market's dollar candles, with how closely each one moves with this market.
 */
export function useCompare(self: Instrument, compare: Instrument[] | undefined, windowDays: number, bars: DollarBar[], settings: ProviderSettings): CompareLayer {
  const list = useMemo(() => (compare ?? []).filter((item) => keyOf(item) !== keyOf(self)), [compare, self]);
  const loaded = useCompareCandles(list, windowDays, settings);

  // Correlation only moves when a candle closes, so the legend doesn't redraw every tick.
  const closedCount = bars.length && !bars.at(-1)!.isComplete ? bars.length - 1 : bars.length;

  const correlations = useMemo(() => {
    const own = ownChange(bars.slice(0, closedCount));
    return Object.fromEntries(list.map((instrument) => {
      const candles = loaded[keyOf(instrument)]?.candles;
      if (!candles?.length) return [keyOf(instrument), undefined];
      return [keyOf(instrument), stepCorrelation(own, changeOnClock(bars.slice(0, closedCount), candles))];
    }));
  }, [closedCount, loaded, list]); // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(() => {
    const status: CompareLayer['status'] = {};
    for (const instrument of list) {
      const entry = loaded[keyOf(instrument)];
      status[keyOf(instrument)] = !entry ? 'loading' : entry.candles.length ? 'ready' : 'error';
    }
    const ready = list.filter((instrument) => loaded[keyOf(instrument)]?.candles.length);
    if (!ready.length || !bars.length) return { status };

    const outputs: OutputDef[] = [
      { key: 'self', label: self.base, style: 'line', color: OWN_COLOR, width: 1 },
      ...ready.map((instrument) => ({
        key: keyOf(instrument),
        label: instrument.base,
        style: 'line' as const,
        color: COMPARE_COLORS[list.indexOf(instrument) % COMPARE_COLORS.length],
        width: 2 as const,
      })),
    ];
    const series: Record<string, number[]> = { self: ownChange(bars) };
    for (const instrument of ready) series[keyOf(instrument)] = changeOnClock(bars, loaded[keyOf(instrument)].candles);

    const label = ready.map((instrument) => {
      const r = correlations[keyOf(instrument)];
      return r === undefined ? pairLabel(instrument) : `${instrument.base} · in step ${r >= 0 ? '' : '−'}${Math.abs(r).toFixed(2)}`;
    }).join(' · ');

    const def: IndicatorDef = {
      id: `compare:${outputs.map((output) => output.key).join(',')}`,
      name: 'Compare',
      short: 'vs',
      group: 'Trend',
      placement: 'pane',
      blurb: 'Change since the first loaded candle, every market read at the close of this market\'s dollar candles.',
      params: [],
      outputs,
      levels: [0],
      format: 'percent',
      compute: () => series,
    };
    return {
      status,
      study: {
        instance: { uid: 'compare', type: def.id, params: {}, visible: true, colors: {} },
        def,
        label: `vs ${label}`,
        series,
      },
    };
  }, [list, loaded, bars, self.base, correlations]);
}
