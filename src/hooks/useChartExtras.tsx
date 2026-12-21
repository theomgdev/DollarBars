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
import { useDrawings } from './useDrawings';
import { alerts, updateAlert } from '../state/alerts';
import { useStore } from '../state/store';
import { quoteKey } from '../data/priceHub';
import { useNews } from './useNews';
import { newsFocus } from '../state/news';

const ALERT_COLOR = '#b48ee8';

/** Live price alerts as draggable lines, and past firings as small marks on their candle. */
function useAlertLayer(instrument: Instrument) {
  const state = useStore(alerts);
  const key = quoteKey(instrument);
  return useMemo(() => {
    const lines: ChartPriceLine[] = state.alerts
      .filter((alert) => alert.key === key && alert.status === 'active' && alert.price !== undefined && alert.condition !== 'line' && alert.condition !== 'fast')
      .map((alert) => ({
        id: `alert:${alert.id}`,
        price: alert.price!,
        color: ALERT_COLOR,
        title: alert.condition === 'above' ? 'Alert ↑' : alert.condition === 'below' ? 'Alert ↓' : 'Alert',
        style: 'dotted' as const,
        draggable: true,
      }));
    const markers: ChartMarker[] = state.log
      .filter((event) => event.key === key)
      .slice(-60)
      .map((event) => ({ id: `alert:evt:${event.id}`, time: event.time, position: 'aboveBar' as const, shape: 'square' as const, color: ALERT_COLOR, size: 0.5 }));
    return { lines, markers };
  }, [state.alerts, state.log, key]);
}

const NEWS_COLOR = '#e8b931';
const EVENT_COLOR = '#6aa9e9';
/** The picked moment: brighter than the usual dots in both themes. */
const SELECTED_COLOR = '#ff8a3d';

const short = (text: string, length = 22) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

/**
 * The person's events as labelled arrows, and headlines that named this market and moved it as dots.
 * The moment picked in the news list (or on the chart) is drawn larger, with its title, so it is
 * plain which dot is which.
 */
function useNewsLayer(instrument: Instrument, bars: DollarBar[]): ChartMarker[] {
  const { prefs, headlines, events } = useNews(instrument, bars);
  const focus = useStore(newsFocus);
  return useMemo(() => {
    if (!bars.length) return [];
    const first = bars[0].startTime;
    const markers: ChartMarker[] = [];
    let picked = false;
    if (prefs.onChart) {
      for (const event of events) {
        if (event.time < first) continue;
        const id = `news:evt:${event.id}`;
        const selected = focus?.id === id;
        picked ||= selected;
        markers.push({ id, time: event.time, position: 'aboveBar', shape: 'arrowDown', color: selected ? SELECTED_COLOR : EVENT_COLOR, size: selected ? 1.6 : 1, text: short(event.title, selected ? 28 : 18) });
      }
      for (const item of headlines) {
        const id = `news:${item.id}`;
        const selected = focus?.id === id;
        const moved = item.impact && (item.impact.verdict === 'moved' || item.impact.verdict === 'stirred');
        if (!selected && (!item.names || !moved)) continue;
        if (item.time < first) continue;
        picked ||= selected;
        markers.push(selected
          ? { id, time: item.time, position: 'aboveBar', shape: 'circle', color: SELECTED_COLOR, size: 1.6, text: short(item.title, 28) }
          : { id, time: item.time, position: 'aboveBar', shape: 'circle', color: NEWS_COLOR, size: item.impact!.verdict === 'moved' ? 0.8 : 0.5 });
      }
    }
    // A burst, or a pick while news is hidden on the chart, still gets its own mark.
    if (focus && !picked && focus.time >= first) {
      const title = focus.id.startsWith('burst:') ? 'Burst'
        : headlines.find((item) => `news:${item.id}` === focus.id)?.title ?? events.find((event) => `news:evt:${event.id}` === focus.id)?.title;
      if (title) markers.push({ id: focus.id, time: focus.time, position: 'aboveBar', shape: 'arrowDown', color: SELECTED_COLOR, size: 1.6, text: short(title, 28) });
    }
    return markers;
  }, [prefs.onChart, bars, events, headlines, focus]);
}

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
  const drawLayer = useDrawings(input.instrument, input.bars, input.palette, input.decimals, input.active);
  const alertLayer = useAlertLayer(input.instrument);
  const newsMarks = useNewsLayer(input.instrument, input.closedBars);

  return useMemo(() => ({
    studies: studies.computed,
    markers: [...studies.markers, ...strategyMarks, ...paperLayer.markers, ...alertLayer.markers, ...newsMarks],
    priceLines: [...paperLayer.lines, ...alertLayer.lines],
    primitives: drawLayer.primitives,
    overlay: drawLayer.overlay,
    ownsStudy: studies.owns,
    onStudyClick: (studyUid: string) => {
      const ref = scripts.get().studies.find((item) => item.uid === studyUid);
      if (!ref) return;
      scripts.patch({ openId: ref.scriptId });
      workspace.patch({ drawerOpen: true, drawerTab: 'editor' });
    },
    onPriceLineDrag: (id: string, price: number) => {
      if (id.startsWith('alert:')) updateAlert(id.slice('alert:'.length), { price });
      else onPaperLineDrag(id, price);
    },
  }), [studies, strategyMarks, paperLayer, drawLayer, alertLayer, newsMarks]);
}
