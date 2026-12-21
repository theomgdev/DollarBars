import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type PriceFormat,
  type SeriesType,
  type Time,
} from 'lightweight-charts';
import type { DollarBar } from '../domain/types';
import { outputShown, type ComputedIndicator, type OutputDef } from '../domain/indicators';
import { dayKey, formatClock, formatDateTime, formatDay, formatIndicatorValue, formatPercent, formatPrice, type TimeZoneMode } from '../domain/format';
import { axisTimeToBucket, bucketToAxisTime } from './volumeAxis';
import type { ChartPalette } from './theme';
import { HeatLayer } from './heatLayer';
import { barIndexAt, type ChartMarker, type ChartPriceLine, type ChartPrimitive } from './chartTypes';
import { crosshair } from '../state/workspace';

export interface ChartHandle {
  /** Every bar in view, price scale back on auto. */
  fitAll: () => void;
  /** Newest bars in view, price scale back on auto. */
  goLatest: () => void;
  /** Centres the candle that was trading at `time` (ms). */
  showTime: (time: number) => void;
  chart: () => IChartApi | undefined;
  series: () => ISeriesApi<'Candlestick'> | undefined;
  host: () => HTMLDivElement | null;
}

interface VolumeChartProps {
  paneId: string;
  bars: DollarBar[];
  /** Changes when the dataset is a different one (instrument, window, bar size): the view refits. */
  datasetKey: string;
  decimals: number;
  timeZone: TimeZoneMode;
  palette: ChartPalette;
  showDuration: boolean;
  /** Visible indicators, already computed on these bars. */
  indicators: ComputedIndicator[];
  onHover: (bar: DollarBar | undefined) => void;
  onIndicatorClick: (uid: string) => void;
  markers?: ChartMarker[];
  priceLines?: ChartPriceLine[];
  onPriceLineDrag?: (id: string, price: number) => void;
  primitives?: ChartPrimitive[];
  syncCrosshair?: boolean;
  /** While hovering, label each line's value at the hovered candle on the price axis. */
  hoverValues?: boolean;
  /** A click on a chart marker (news, trade …), with the marker's id. */
  onMarkerClick?: (id: string) => void;
  ref?: Ref<ChartHandle>;
}

type AnySeries = ISeriesApi<'Line'> | ISeriesApi<'Histogram'>;
interface BuiltIndicator {
  uid: string;
  pane: number;
  outputs: Array<{ output: OutputDef; series: AnySeries }>;
}
interface PaneLegend {
  top: number;
  kind: 'price' | 'indicator' | 'duration';
}

const INITIAL_VISIBLE = 180;
const NO_MARKERS: ChartMarker[] = [];
const NO_LINES: ChartPriceLine[] = [];
const NO_PRIMITIVES: ChartPrimitive[] = [];
const compactFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

function candlePoint(bar: DollarBar) {
  return { time: bucketToAxisTime(bar.bucket) as Time, open: bar.open, high: bar.high, low: bar.low, close: bar.close };
}

function durationPoint(bar: DollarBar, palette: ChartPalette, busyBelow: number) {
  // log scale: one quiet 10-hour bar must not flatten a thousand 3-minute ones.
  return {
    time: bucketToAxisTime(bar.bucket) as Time,
    value: Math.log2(bar.minuteCount) + 1,
    color: !bar.isComplete ? palette.border : bar.minuteCount <= busyBelow ? palette.durationBusy : palette.duration,
  };
}

function withAlpha(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (!hex) return color;
  const n = parseInt(hex[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function indicatorPoint(bar: DollarBar, value: number | undefined, output: OutputDef, palette: ChartPalette) {
  const time = bucketToAxisTime(bar.bucket) as Time;
  if (value === undefined || !Number.isFinite(value)) return { time };
  if (output.style === 'histogram') return { time, value, color: withAlpha(value >= 0 ? palette.up : palette.down, 0.5) };
  return { time, value };
}

function median(values: number[]): number {
  if (!values.length) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function priceFormatFor(format: ComputedIndicator['def']['format'], decimals: number): PriceFormat {
  if (format === 'compact') return { type: 'custom', minMove: 1, formatter: (value: number) => compactFormat.format(value) };
  if (format === 'percent') return { type: 'custom', minMove: 0.01, formatter: (value: number) => formatPercent(value) };
  if (format === 'share') return { type: 'custom', minMove: 1, formatter: (value: number) => `${Math.round(value)}%` };
  // Custom formatters keep thousands separators (92,000.00) on every pane's own axis.
  const places = format === 'fixed' ? 2 : decimals;
  return { type: 'custom', minMove: 10 ** -places, formatter: (value: number) => formatPrice(value, places) };
}

function rgbOf(color: string): [number, number, number] | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const parts = /rgba?\(([^)]+)\)/i.exec(color)?.[1].split(',').map((part) => Number(part.trim()));
  return parts && parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) ? [parts[0], parts[1], parts[2]] : undefined;
}

/** An opaque colour `share` of the way from the background to `color`. */
function blend(color: string, background: string, share: number): string {
  const a = rgbOf(color);
  const b = rgbOf(background);
  if (!a || !b) return color;
  const mix = (i: number) => Math.round(b[i] + (a[i] - b[i]) * share);
  return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
}

const LINE_STYLES = { solid: LineStyle.Solid, dashed: LineStyle.Dashed, dotted: LineStyle.Dotted } as const;

export function VolumeChart({
  paneId, bars, datasetKey, decimals, timeZone, palette, showDuration, indicators, onHover, onIndicatorClick,
  markers = NO_MARKERS, priceLines = NO_LINES, onPriceLineDrag, primitives = NO_PRIMITIVES, syncCrosshair = true, hoverValues = true, onMarkerClick, ref,
}: VolumeChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | undefined>(undefined);
  const candlesRef = useRef<ISeriesApi<'Candlestick'> | undefined>(undefined);
  const durationRef = useRef<ISeriesApi<'Histogram'> | undefined>(undefined);
  const builtRef = useRef<BuiltIndicator[]>([]);
  const heatRef = useRef(new Map<string, HeatLayer>());
  const hoverLinesRef = useRef(new Map<ISeriesApi<SeriesType>, IPriceLine>());
  const barsRef = useRef<DollarBar[]>(bars);
  const indicatorsRef = useRef(indicators);
  const shownRef = useRef<{ key: string; bars: DollarBar[]; structure: string; params: string }>({ key: '', bars: [], structure: '', params: '' });
  const zoneRef = useRef(timeZone);
  const decimalsRef = useRef(decimals);
  const hoverRef = useRef(onHover);
  const paletteRef = useRef(palette);
  const showDurationRef = useRef(showDuration);
  const paneIdRef = useRef(paneId);
  const syncRef = useRef(syncCrosshair);
  const markersApiRef = useRef<ISeriesMarkersPluginApi<Time> | undefined>(undefined);
  const linesRef = useRef(new Map<string, { line: IPriceLine; spec: ChartPriceLine }>());
  const dragRef = useRef(onPriceLineDrag);
  const markerClickRef = useRef(onMarkerClick);
  markerClickRef.current = onMarkerClick;
  const [hoverIndex, setHoverIndex] = useState<number>();
  const [panes, setPanes] = useState<PaneLegend[]>([]);

  useEffect(() => {
    zoneRef.current = timeZone;
    decimalsRef.current = decimals;
    hoverRef.current = onHover;
    paletteRef.current = palette;
    showDurationRef.current = showDuration;
    indicatorsRef.current = indicators;
    paneIdRef.current = paneId;
    syncRef.current = syncCrosshair;
    dragRef.current = onPriceLineDrag;
  });

  // What forces the panes and series to be rebuilt, what forces fresh data, and what only recolours.
  const structureKey = [
    showDuration ? 'duration' : '', decimals, palette.background, palette.up, palette.down, palette.crosshair,
    ...indicators.map((item) => `${item.instance.uid}:${item.def.id}:${Object.keys(item.instance.shown ?? {}).sort().join(',')}`),
  ].join('|');
  const paramsKey = indicators.map((item) => `${item.instance.uid}:${item.label}`).join('|');
  const colorsKey = indicators.map((item) => JSON.stringify(item.instance.colors)).join('|');

  const resetView = (all: boolean) => {
    const chart = chartRef.current;
    const count = barsRef.current.length;
    if (!chart || count === 0) return;
    chart.priceScale('right').applyOptions({ autoScale: true });
    // About 6px per candle, so a phone shows fewer, readable candles.
    const visible = Math.max(40, Math.min(INITIAL_VISIBLE, Math.floor((hostRef.current?.clientWidth ?? 1200) / 6)));
    const from = all ? -0.5 : Math.max(-0.5, count - visible);
    chart.timeScale().setVisibleLogicalRange({ from, to: count + 2 });
  };

  const showTime = (time: number) => {
    const chart = chartRef.current;
    const index = barIndexAt(barsRef.current, time);
    if (!chart || index < 0) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    const half = range ? (range.to - range.from) / 2 : 90;
    chart.timeScale().setVisibleLogicalRange({ from: index - half, to: index + half });
  };

  useImperativeHandle(ref, () => ({
    fitAll: () => resetView(true),
    goLatest: () => resetView(false),
    showTime,
    chart: () => chartRef.current,
    series: () => candlesRef.current,
    host: () => hostRef.current,
  }), []);

  /** Where each pane starts, so every legend sits at the top of its own pane. */
  const measureRef = useRef(() => {});
  useEffect(() => {
    measureRef.current = () => {
      const chart = chartRef.current;
      const host = hostRef.current;
      if (!chart || !host) return;
      const origin = host.getBoundingClientRect().top;
      const indicatorPanes = builtRef.current.reduce((max, item) => Math.max(max, item.pane), 0);
      const next: PaneLegend[] = chart.panes().map((pane, index) => ({
        top: Math.round((pane.getHTMLElement()?.getBoundingClientRect().top ?? origin) - origin),
        kind: index === 0 ? 'price' : index <= indicatorPanes ? 'indicator' : 'duration',
      }));
      setPanes((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
  });

  // Chart lifetime is independent from the data; it is created once.
  useEffect(() => {
    const host = hostRef.current;
    const heatLayers = heatRef.current;
    const hoverLines = hoverLinesRef.current;
    if (!host) return undefined;
    const start = paletteRef.current;
    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: start.background },
        textColor: start.text,
        fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
        fontSize: 11,
        panes: { separatorColor: start.border, separatorHoverColor: start.grid, enableResize: true },
        attributionLogo: false,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: start.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.06 } },
      timeScale: {
        borderVisible: false,
        barSpacing: 7,
        minBarSpacing: 0.5,
        rightOffset: 3,
        tickMarkFormatter: (axisTime: Time) => {
          const bucket = axisTimeToBucket(Number(axisTime));
          const bar = barsRef.current[bucket - 1];
          if (!bar) return '';
          // Ticks are ~90px apart; show the date when a day boundary falls since the previous tick.
          const range = chartRef.current?.timeScale().getVisibleLogicalRange();
          const width = hostRef.current?.clientWidth ?? 900;
          const span = range ? Math.max(1, Math.ceil(((range.to - range.from) * 90) / Math.max(200, width))) : 1;
          const previous = barsRef.current[Math.max(0, bucket - 1 - span)];
          return bucket - 1 - span < 0 || !previous || dayKey(previous.startTime, zoneRef.current) !== dayKey(bar.startTime, zoneRef.current)
            ? formatDay(bar.startTime, zoneRef.current)
            : formatClock(bar.startTime, zoneRef.current);
        },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: start.crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: start.border },
        horzLine: { color: start.crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: start.border },
      },
      localization: {
        timeFormatter: (axisTime: Time) => {
          const bar = barsRef.current[axisTimeToBucket(Number(axisTime)) - 1];
          return bar ? formatDateTime(bar.startTime, zoneRef.current) : '';
        },
      },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      priceLineVisible: true,
      lastValueVisible: true,
      priceLineStyle: LineStyle.Dotted,
      upColor: start.upBody,
      downColor: start.downBody,
      borderUpColor: start.up,
      borderDownColor: start.down,
      wickUpColor: start.up,
      wickDownColor: start.down,
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.point || param.time === undefined) {
        setHoverIndex(undefined);
        hoverRef.current(undefined);
        if (param.sourceEvent && crosshair.get().source === paneIdRef.current) crosshair.set({});
        return;
      }
      const index = axisTimeToBucket(Number(param.time)) - 1;
      setHoverIndex(index);
      hoverRef.current(barsRef.current[index]);
      const bar = barsRef.current[index];
      if (bar && param.sourceEvent) crosshair.set({ time: bar.startTime, source: paneIdRef.current });
    });

    chart.subscribeClick((param) => {
      const id = param.hoveredObjectId;
      if (typeof id === 'string') markerClickRef.current?.(id);
    });

    // Pane edges move when the window resizes or someone drags a separator.
    let frame = 0;
    const remeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => measureRef.current());
    };
    const observer = new ResizeObserver(remeasure);
    observer.observe(host);
    host.addEventListener('pointerup', remeasure);

    chartRef.current = chart;
    candlesRef.current = candles;
    markersApiRef.current = createSeriesMarkers(candles, [], { autoScale: true });

    // Dragging a draggable price line (an order, a stop, an alert) moves it; the chart doesn't pan meanwhile.
    let dragging: { id: string; spec: ChartPriceLine; line: IPriceLine } | undefined;
    const lineNear = (y: number) => {
      let best: { id: string; spec: ChartPriceLine; line: IPriceLine; distance: number } | undefined;
      for (const [id, entry] of linesRef.current) {
        if (!entry.spec.draggable) continue;
        const at = candles.priceToCoordinate(entry.spec.price);
        if (at === null) continue;
        const distance = Math.abs(at - y);
        if (distance <= 6 && (!best || distance < best.distance)) best = { id, ...entry, distance };
      }
      return best;
    };
    const localY = (event: PointerEvent) => event.clientY - host.getBoundingClientRect().top;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const near = lineNear(localY(event));
      if (!near) return;
      dragging = near;
      chart.applyOptions({ handleScroll: false, handleScale: false });
      host.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
    };
    const onMove = (event: PointerEvent) => {
      if (dragging) {
        const price = candles.coordinateToPrice(localY(event));
        if (price !== null && Number.isFinite(price) && price > 0) {
          dragging.spec = { ...dragging.spec, price };
          dragging.line.applyOptions({ price });
        }
        return;
      }
      host.style.cursor = lineNear(localY(event)) ? 'ns-resize' : '';
    };
    const onUp = (event: PointerEvent) => {
      if (!dragging) return;
      const done = dragging;
      dragging = undefined;
      chart.applyOptions({ handleScroll: true, handleScale: true });
      if (host.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
      dragRef.current?.(done.id, done.spec.price);
    };
    host.addEventListener('pointerdown', onDown, true);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerup', onUp);
    host.addEventListener('pointercancel', onUp);
    shownRef.current = { key: '', bars: [], structure: '', params: '' };
    const lines = linesRef.current;
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      host.removeEventListener('pointerup', remeasure);
      host.removeEventListener('pointerdown', onDown, true);
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerup', onUp);
      host.removeEventListener('pointercancel', onUp);
      markersApiRef.current?.detach();
      markersApiRef.current = undefined;
      lines.clear();
      heatLayers.clear();
      hoverLines.clear();
      chart.remove();
      chartRef.current = undefined;
      candlesRef.current = undefined;
      durationRef.current = undefined;
      builtRef.current = [];
    };
  }, []);

  // Colours follow the theme.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: palette.background },
        textColor: palette.text,
        panes: { separatorColor: palette.border, separatorHoverColor: palette.grid },
      },
      grid: { horzLines: { color: palette.grid } },
      crosshair: {
        vertLine: { color: palette.crosshair, labelBackgroundColor: palette.border },
        horzLine: { color: palette.crosshair, labelBackgroundColor: palette.border },
      },
    });
    candlesRef.current?.applyOptions({
      upColor: palette.upBody, downColor: palette.downBody, borderUpColor: palette.up, borderDownColor: palette.down,
      wickUpColor: palette.up, wickDownColor: palette.down,
    });
  }, [palette]);

  // Price precision follows the instrument (BTC 2 decimals, SHIB 9).
  useEffect(() => {
    candlesRef.current?.applyOptions({ priceFormat: priceFormatFor('price', decimals) });
  }, [decimals]);

  // Indicator series and their panes. Price overlays share the candles' scale; each oscillator gets
  // its own pane under the price, and the time-per-candle strip stays last.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const item of builtRef.current) for (const { series } of item.outputs) chart.removeSeries(series);
    builtRef.current = [];
    if (durationRef.current) {
      chart.removeSeries(durationRef.current);
      durationRef.current = undefined;
    }

    const colors = paletteRef.current;
    const places = decimalsRef.current;
    let pane = 0;
    for (const item of indicatorsRef.current) {
      const { def, instance } = item;
      const index = def.placement === 'price' ? 0 : (pane += 1);
      const format = priceFormatFor(def.format, places);
      const range = def.range;
      const autoscaleInfoProvider = range ? () => ({ priceRange: { minValue: range[0], maxValue: range[1] } }) : undefined;
      const outputs = def.outputs.filter((output) => outputShown(def, instance, output.key)).map((output) => {
        const color = instance.colors[output.key] ?? output.color;
        const series: AnySeries = output.style === 'histogram'
          ? chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, base: 0, priceFormat: format, autoscaleInfoProvider }, index)
          : chart.addSeries(LineSeries, {
            color,
            lineWidth: output.width ?? 2,
            lineVisible: output.style !== 'dots',
            pointMarkersVisible: output.style === 'dots',
            pointMarkersRadius: 1.6,
            priceLineVisible: false,
            lastValueVisible: def.placement === 'pane',
            crosshairMarkerRadius: 3,
            crosshairMarkerBorderWidth: 1,
            priceFormat: format,
            autoscaleInfoProvider,
          }, index);
        return { output, series };
      });
      const anchor = outputs.find(({ output }) => output.style !== 'histogram')?.series ?? outputs[0]?.series;
      // Room above and below so a pane's top and bottom axis labels don't touch the separators.
      if (index > 0) anchor?.priceScale().applyOptions({ scaleMargins: { top: 0.14, bottom: 0.1 } });
      for (const level of def.levels ?? []) {
        anchor?.createPriceLine({ price: level, color: colors.crosshair, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false });
      }
      builtRef.current.push({ uid: instance.uid, pane: index, outputs });
    }

    if (showDurationRef.current) {
      // An overlay scale keeps the strip label-free while the pane keeps the same axis width as the price pane.
      const series = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, base: 0, priceScaleId: '' }, pane + 1);
      series.priceScale().applyOptions({ scaleMargins: { top: 0.3, bottom: 0 } });
      durationRef.current = series;
    }

    const height = hostRef.current?.clientHeight ?? 600;
    chart.panes().forEach((item, index) => {
      if (index === 0) item.setStretchFactor(1);
      else if (index <= pane) item.setStretchFactor(height < 480 ? 0.38 : 0.26);
      else item.setStretchFactor(0.16);
    });
    // New series are empty: the data effect below refills everything.
    shownRef.current = { ...shownRef.current, structure: '' };
    const frame = requestAnimationFrame(() => measureRef.current());
    return () => cancelAnimationFrame(frame);
  }, [structureKey]);

  // Colour changes from the indicator panel, without a rebuild.
  useEffect(() => {
    for (const item of builtRef.current) {
      const computed = indicatorsRef.current.find((entry) => entry.instance.uid === item.uid);
      if (!computed) continue;
      for (const { output, series } of item.outputs) {
        if (output.style !== 'histogram') series.applyOptions({ color: computed.instance.colors[output.key] ?? output.color });
      }
    }
  }, [colorsKey]);

  // Data: refit on a new dataset, update in place for live ticks, keep the person's zoom otherwise.
  useEffect(() => {
    barsRef.current = bars;
    const candles = candlesRef.current;
    const chart = chartRef.current;
    if (!candles || !chart) return;
    const shown = shownRef.current;
    const busy = median(bars.map((bar) => bar.minuteCount)) / 2;
    const tint = paletteRef.current;

    const sameDataset = shown.key === datasetKey;
    const previous = shown.bars;
    const growth = bars.length - previous.length;
    const anchor = previous.length >= 2 ? previous[previous.length - 2] : undefined;
    const anchorNow = anchor ? bars[previous.length - 2] : undefined;
    const incremental = sameDataset && previous.length > 0 && (growth === 0 || growth === 1)
      && (!anchor || (anchorNow !== undefined && anchorNow.startTime === anchor.startTime && anchorNow.quoteVolume === anchor.quoteVolume));
    const extrasIncremental = incremental && shown.structure === structureKey && shown.params === paramsKey;
    const computed = new Map(indicators.map((item) => [item.instance.uid, item.series]));

    if (incremental) {
      for (let index = Math.max(0, previous.length - 1); index < bars.length; index += 1) candles.update(candlePoint(bars[index]));
    } else {
      candles.setData(bars.map(candlePoint));
    }

    if (extrasIncremental) {
      for (let index = Math.max(0, previous.length - 1); index < bars.length; index += 1) {
        durationRef.current?.update(durationPoint(bars[index], tint, busy));
        for (const item of builtRef.current) {
          const series = computed.get(item.uid);
          if (!series) continue;
          for (const { output, series: line } of item.outputs) line.update(indicatorPoint(bars[index], series[output.key]?.[index], output, tint));
        }
      }
    } else {
      durationRef.current?.setData(bars.map((bar) => durationPoint(bar, tint, busy)));
      for (const item of builtRef.current) {
        const series = computed.get(item.uid);
        if (!series) continue;
        for (const { output, series: line } of item.outputs) {
          const values = series[output.key] ?? [];
          line.setData(bars.map((bar, index) => indicatorPoint(bar, values[index], output, tint)));
        }
      }
    }

    if (!incremental && !sameDataset && bars.length > 0) {
      hoverRef.current(undefined);
      setHoverIndex(undefined);
      resetView(false);
    }
    // An empty dataset never "counts" as shown, so the first real data refits.
    shownRef.current = { key: bars.length ? datasetKey : '', bars, structure: structureKey, params: paramsKey };
    // The first data can change the price axis width, which moves nothing vertically but may add panes' content.
    if (!incremental) requestAnimationFrame(() => measureRef.current());
  }, [bars, datasetKey, indicators, structureKey, paramsKey]);

  // Hover readout: each line's value at the hovered candle, as a label on its price axis (no line,
  // so the crosshair stays free and the chart stays quiet). The candle's close gets one too.
  useEffect(() => {
    const lines = hoverLinesRef.current;
    const wanted = new Map<ISeriesApi<SeriesType>, { value: number; color: string }>();
    const index = hoverValues ? hoverIndex : undefined;
    const bar = index !== undefined ? bars[index] : undefined;
    if (bar && index !== undefined && index < bars.length - 1) {
      const candles = candlesRef.current;
      if (candles) wanted.set(candles as ISeriesApi<SeriesType>, { value: bar.close, color: bar.close >= bar.open ? palette.up : palette.down });
      for (const item of builtRef.current) {
        const computed = indicators.find((entry) => entry.instance.uid === item.uid);
        if (!computed) continue;
        for (const { output, series } of item.outputs) {
          if (output.style === 'histogram') continue;
          const value = computed.series[output.key]?.[index];
          if (value !== undefined && Number.isFinite(value)) wanted.set(series as ISeriesApi<SeriesType>, { value, color: computed.instance.colors[output.key] ?? output.color });
        }
      }
    }
    for (const [series, line] of lines) {
      if (wanted.has(series)) continue;
      try { series.removePriceLine(line); } catch { /* the series is gone already */ }
      lines.delete(series);
    }
    // Quieter than the live labels: a pale tint of the line's colour with muted text, so the latest
    // values stay the strong ones and the hovered ones read as secondary. (The axis ignores alpha,
    // so the tint is mixed with the background here.)
    for (const [series, { value, color }] of wanted) {
      const style = { price: value, color, axisLabelColor: blend(color, palette.background, 0.3), axisLabelTextColor: palette.text };
      const line = lines.get(series);
      if (line) line.applyOptions(style);
      else lines.set(series, series.createPriceLine({ ...style, lineVisible: false, axisLabelVisible: true, title: '' }));
    }
  }, [hoverIndex, hoverValues, bars, indicators, palette, structureKey]);

  // Liquidity shading behind the candles, one layer per map indicator.
  useEffect(() => {
    const candles = candlesRef.current;
    if (!candles) return;
    const layers = heatRef.current;
    const wanted = new Map(indicators.filter((item) => item.heat).map((item) => [item.instance.uid, item]));
    for (const [uid, layer] of layers) {
      if (!wanted.has(uid)) {
        candles.detachPrimitive(layer);
        layers.delete(uid);
      }
    }
    for (const [uid, item] of wanted) {
      let layer = layers.get(uid);
      if (!layer) {
        layer = new HeatLayer();
        candles.attachPrimitive(layer);
        layers.set(uid, layer);
      }
      layer.set(item.heat!, palette.heat);
    }
  }, [indicators, palette]);

  // Markers (trades, news, alerts) sit on the candle that was trading at their time.
  useEffect(() => {
    const api = markersApiRef.current;
    if (!api) return;
    const placed = new Map<number, number>();
    const list = markers
      .map((marker) => ({ marker, index: barIndexAt(bars, marker.time) }))
      .filter(({ index }) => index >= 0)
      .sort((a, b) => a.index - b.index)
      .map(({ marker, index }) => {
        placed.set(index, (placed.get(index) ?? 0) + 1);
        return {
          time: bucketToAxisTime(index + 1) as Time,
          position: marker.position,
          shape: marker.shape,
          color: marker.color,
          text: marker.text,
          size: marker.size ?? 1,
          id: marker.id,
        };
      });
    api.setMarkers(list);
  }, [markers, bars]);

  // Price lines are diffed by id so a dragged or live-updated line doesn't flicker.
  useEffect(() => {
    const series = candlesRef.current;
    if (!series) return;
    const current = linesRef.current;
    const wanted = new Set(priceLines.map((line) => line.id));
    for (const [id, entry] of current) {
      if (!wanted.has(id)) {
        series.removePriceLine(entry.line);
        current.delete(id);
      }
    }
    for (const spec of priceLines) {
      const options = {
        price: spec.price,
        color: spec.color,
        title: spec.title,
        lineWidth: spec.width ?? 1,
        lineStyle: LINE_STYLES[spec.style ?? 'dashed'],
        axisLabelVisible: spec.axisLabel ?? true,
        axisLabelColor: spec.color,
        axisLabelTextColor: palette.background,
      };
      const entry = current.get(spec.id);
      if (entry) {
        entry.line.applyOptions(options);
        entry.spec = spec;
      } else {
        current.set(spec.id, { line: series.createPriceLine(options), spec });
      }
    }
  }, [priceLines, palette.background]);

  // Drawing layers and other plug-ins attach to the candle series.
  useEffect(() => {
    const series = candlesRef.current;
    if (!series) return undefined;
    for (const primitive of primitives) series.attachPrimitive(primitive);
    return () => {
      for (const primitive of primitives) series.detachPrimitive(primitive);
    };
  }, [primitives]);

  // Another pane's crosshair shows here at the same moment.
  useEffect(() => crosshair.subscribe(() => {
    const chart = chartRef.current;
    const series = candlesRef.current;
    const { time, source } = crosshair.get();
    if (!chart || !series || source === paneIdRef.current) return;
    if (time === undefined || !syncRef.current) {
      chart.clearCrosshairPosition();
      return;
    }
    const index = barIndexAt(barsRef.current, time);
    const bar = barsRef.current[index];
    if (!bar) {
      chart.clearCrosshairPosition();
      return;
    }
    chart.setCrosshairPosition(bar.close, bucketToAxisTime(bar.bucket) as Time, series);
  }), []);

  const focus = hoverIndex !== undefined && hoverIndex < bars.length ? hoverIndex : bars.length - 1;
  const overlays = indicators.filter((item) => item.def.placement === 'price');
  const oscillators = indicators.filter((item) => item.def.placement === 'pane');

  const legendItem = (item: ComputedIndicator) => (
    <button
      key={item.instance.uid}
      type="button"
      className="legend-item"
      onClick={() => onIndicatorClick(item.instance.uid)}
      title={`${item.def.name}: change or hide it`}
    >
      <span className="legend-name">{item.label}</span>
      {/* Lines first, the histogram's uncoloured reading last. */}
      {item.def.outputs.filter((output) => outputShown(item.def, item.instance, output.key)).sort((a, b) => Number(a.style === 'histogram') - Number(b.style === 'histogram')).map((output) => (
        <span
          key={output.key}
          className="legend-value"
          title={output.hint ? `${output.label}: ${output.hint}` : output.label}
          style={{ color: output.style === 'histogram' ? undefined : item.instance.colors[output.key] ?? output.color }}
        >
          {formatIndicatorValue(item.series[output.key]?.[focus], item.def.format, decimals)}
        </span>
      ))}
    </button>
  );

  let oscillator = 0;
  return (
    <div className="chart-frame">
      <div ref={hostRef} className="chart-host" />
      {bars.length > 0 && (
        <div className="chart-legends">
          {panes.map((pane) => {
            if (pane.kind === 'price') {
              return overlays.length ? <div key="price" className="legend" style={{ top: pane.top + 6 }}>{overlays.map(legendItem)}</div> : null;
            }
            if (pane.kind === 'duration') {
              return <div key="duration" className="legend legend-quiet" style={{ top: pane.top + 4 }}><span>Time per candle</span></div>;
            }
            const item = oscillators[oscillator];
            oscillator += 1;
            return item ? <div key={item.instance.uid} className="legend" style={{ top: pane.top + 4 }}>{legendItem(item)}</div> : null;
          })}
        </div>
      )}
    </div>
  );
}
