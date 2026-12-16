import { useEffect, useMemo, type ReactNode } from 'react';
import type { DollarBar, Instrument } from '../domain/types';
import type { ChartPrimitive } from '../components/chartTypes';
import type { ChartPalette } from '../components/theme';
import { DrawingsLayer } from '../components/drawingsLayer';
import { DrawTools } from '../components/DrawTools';
import { quoteKey } from '../data/priceHub';

/** One drawing layer per chart, fed with the market's candles; the tools show on the active chart. */
export function useDrawings(instrument: Instrument, bars: DollarBar[], palette: ChartPalette, decimals: number, active: boolean): { primitives: ChartPrimitive[]; overlay: ReactNode } {
  const layer = useMemo(() => new DrawingsLayer(), []);
  const key = quoteKey(instrument);
  useEffect(() => layer.setContext(key, bars, palette, decimals), [layer, key, bars, palette, decimals]);
  const primitives = useMemo(() => [layer], [layer]);
  const overlay = active ? <DrawTools instrument={instrument} instrumentKey={key} layer={layer} /> : null;
  return { primitives, overlay };
}
