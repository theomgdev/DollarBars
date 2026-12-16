import { useMemo, type ReactNode } from 'react';
import type { DollarBar, Instrument } from '../domain/types';
import type { ComputedIndicator } from '../domain/indicators';
import type { ChartMarker, ChartPriceLine, ChartPrimitive } from '../components/chartTypes';
import type { ChartPalette } from '../components/theme';

export interface ExtrasInput {
  paneId: string;
  instrument: Instrument;
  bars: DollarBar[];
  closedBars: DollarBar[];
  decimals: number;
  palette: ChartPalette;
  active: boolean;
}

export interface ChartExtras {
  studies: ComputedIndicator[];
  markers: ChartMarker[];
  priceLines: ChartPriceLine[];
  primitives: ChartPrimitive[];
  overlay: ReactNode;
  ownsStudy: (uid: string) => boolean;
  onStudyClick: (uid: string) => void;
  onPriceLineDrag: (id: string, price: number) => void;
}

/**
 * Everything drawn on a chart besides candles and built-in indicators: script plots, trades,
 * orders and positions, alerts, drawings and news. Each feature adds its layer here.
 */
export function useChartExtras(input: ExtrasInput): ChartExtras {
  void input;
  return useMemo(() => ({
    studies: [],
    markers: [],
    priceLines: [],
    primitives: [],
    overlay: null,
    ownsStudy: () => false,
    onStudyClick: () => undefined,
    onPriceLineDrag: () => undefined,
  }), []);
}
