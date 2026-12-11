import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type PriceFormat,
  type Time,
} from 'lightweight-charts';
import type { DollarBar } from '../domain/types';
import type { ComputedIndicator, OutputDef } from '../domain/indicators';
import { dayKey, formatClock, formatDateTime, formatDay, formatIndicatorValue, formatPrice, type TimeZoneMode } from '../domain/format';
import { axisTimeToBucket, bucketToAxisTime } from './volumeAxis';
import type { ChartPalette } from './theme';

export interface ChartHandle {
  /** Every bar in view, price scale back on auto. */
  fitAll: () => void;
  /** Newest bars in view, price scale back on auto. */
  goLatest: () => void;
}

interface VolumeChartProps {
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
  // Custom formatters keep thousands separators (92,000.00) on every pane's own axis.
  const places = format === 'fixed' ? 2 : decimals;
  return { type: 'custom', minMove: 10 ** -places, formatter: (value: number) => formatPrice(value, places) };
}

export function VolumeChart({ bars, datasetKey, decimals, timeZone, palette, showDuration, indicators, onHover, onIndicatorClick, ref }: VolumeChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | undefined>(undefined);
  const candlesRef = useRef<ISeriesApi<'Candlestick'> | undefined>(undefined);
  const durationRef = useRef<ISeriesApi<'Histogram'> | undefined>(undefined);
  const builtRef = useRef<BuiltIndicator[]>([]);
  const barsRef = useRef<DollarBar[]>(bars);
  const indicatorsRef = useRef(indicators);
  const shownRef = useRef<{ key: string; bars: DollarBar[]; structure: string; params: string }>({ key: '', bars: [], structure: '', params: '' });
  const zoneRef = useRef(timeZone);
  const decimalsRef = useRef(decimals);
  const hoverRef = useRef(onHover);
  const paletteRef = useRef(palette);
  const showDurationRef = useRef(showDuration);
  const [hoverIndex, setHoverIndex] = useState<number>();
  const [panes, setPanes] = useState<PaneLegend[]>([]);

  useEffect(() => {
    zoneRef.current = timeZone;
    decimalsRef.current = decimals;
    hoverRef.current = onHover;
    paletteRef.current = palette;
    showDurationRef.current = showDuration;
    indicatorsRef.current = indicators;
  });

  // What forces the panes and series to be rebuilt, what forces fresh data, and what only recolours.
  const structureKey = [
    showDuration ? 'duration' : '', decimals, palette.background, palette.up, palette.down, palette.crosshair,
    ...indicators.map((item) => `${item.instance.uid}:${item.def.id}`),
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

  useImperativeHandle(ref, () => ({ fitAll: () => resetView(true), goLatest: () => resetView(false) }), []);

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
        return;
      }
      const index = axisTimeToBucket(Number(param.time)) - 1;
      setHoverIndex(index);
      hoverRef.current(barsRef.current[index]);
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
    shownRef.current = { key: '', bars: [], structure: '', params: '' };
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      host.removeEventListener('pointerup', remeasure);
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
      const outputs = def.outputs.map((output) => {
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
      {[...item.def.outputs].sort((a, b) => Number(a.style === 'histogram') - Number(b.style === 'histogram')).map((output) => (
        <span
          key={output.key}
          className="legend-value"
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
