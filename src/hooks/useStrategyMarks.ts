import { useMemo } from 'react';
import type { Instrument } from '../domain/types';
import type { ChartMarker } from '../components/chartTypes';
import type { ChartPalette } from '../components/theme';
import { scripts, testRun } from '../state/scripts';
import { useStore } from '../state/store';

/** The tested strategy's fills on the chart of the market they happened in. */
export function useStrategyMarks(instrument: Instrument, palette: ChartPalette): ChartMarker[] {
  const run = useStore(testRun);
  const show = useStore(scripts, (state) => state.showTrades);
  return useMemo(() => {
    if (!show || run.status !== 'done' || !run.result || run.provider !== instrument.provider) return [];
    const fills = run.result.fills.filter((fill) => fill.symbol === instrument.symbol).slice(-600);
    return fills.map((fill, k) => {
      const buy = fill.qty > 0;
      const text = fill.to === 0 ? 'exit' : `${fill.to > 0 ? 'long' : 'short'} ${Math.abs(fill.to) >= 0.995 && Math.abs(fill.to) <= 1.005 ? '' : `${Math.round(Math.abs(fill.to) * 100)}%`}`.trim();
      return {
        id: `fill:${k}:${fill.time}`,
        time: fill.time,
        position: buy ? 'belowBar' : 'aboveBar',
        shape: buy ? 'arrowUp' : 'arrowDown',
        color: buy ? palette.up : palette.down,
        text,
      } satisfies ChartMarker;
    });
  }, [run, show, instrument.provider, instrument.symbol, palette.up, palette.down]);
}
