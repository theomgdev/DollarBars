import { useMemo, type ReactNode } from 'react';
import type { DollarBar, Instrument } from '../domain/types';
import type { ComputedIndicator } from '../domain/indicators';
import type { ChartMarker, ChartPriceLine, ChartPrimitive } from '../components/chartTypes';
import type { ChartPalette } from '../components/theme';
import { useScriptStudies } from './useScriptStudies';
import { useStrategyMarks } from './useStrategyMarks';
import { onPaperLineDrag, usePaperLayer } from './usePaperLayer';
import { scripts } from '../state/scripts';
import { workspace } from '../state/workspace';

export interface ExtrasInput {
  paneId: string;
  instrument: Instrument;
  bars: DollarBar[];
  closedBars: DollarBar[];
  decimals: number;
  lastPrice?: number;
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
  const studies = useScriptStudies(input.paneId, input.instrument, input.bars);
  const strategyMarks = useStrategyMarks(input.instrument, input.palette);
  const paperLayer = usePaperLayer(input.instrument, input.palette, input.lastPrice);

  return useMemo(() => ({
    studies: studies.computed,
    markers: [...studies.markers, ...strategyMarks, ...paperLayer.markers],
    priceLines: paperLayer.lines,
    primitives: [],
    overlay: null,
    ownsStudy: studies.owns,
    onStudyClick: (studyUid: string) => {
      const ref = scripts.get().studies.find((item) => item.uid === studyUid);
      if (!ref) return;
      scripts.patch({ openId: ref.scriptId });
      workspace.patch({ drawerOpen: true, drawerTab: 'editor' });
    },
    onPriceLineDrag: (id: string, price: number) => {
      onPaperLineDrag(id, price);
    },
  }), [studies, strategyMarks, paperLayer]);
}
