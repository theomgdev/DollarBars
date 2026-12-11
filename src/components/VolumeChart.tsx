import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts';
import type { DollarBar } from '../domain/types';
import { dayKey, formatClock, formatDateTime, formatDay, formatPrice, type TimeZoneMode } from '../domain/format';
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
  onHover: (bar: DollarBar | undefined) => void;
  ref?: Ref<ChartHandle>;
}

const INITIAL_VISIBLE = 180;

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

function median(values: number[]): number {
  if (!values.length) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function VolumeChart({ bars, datasetKey, decimals, timeZone, palette, showDuration, onHover, ref }: VolumeChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | undefined>(undefined);
  const candlesRef = useRef<ISeriesApi<'Candlestick'> | undefined>(undefined);
  const durationRef = useRef<ISeriesApi<'Histogram'> | undefined>(undefined);
  const barsRef = useRef<DollarBar[]>(bars);
  const shownRef = useRef<{ key: string; bars: DollarBar[] }>({ key: '', bars: [] });
  const zoneRef = useRef(timeZone);
  const decimalsRef = useRef(decimals);
  const hoverRef = useRef(onHover);
  const paletteRef = useRef(palette);

  useEffect(() => {
    zoneRef.current = timeZone;
    decimalsRef.current = decimals;
    hoverRef.current = onHover;
    paletteRef.current = palette;
  });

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
        panes: { separatorColor: start.border, enableResize: false },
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
        priceFormatter: (price: number) => formatPrice(price, decimalsRef.current),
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
        hoverRef.current(undefined);
        return;
      }
      hoverRef.current(barsRef.current[axisTimeToBucket(Number(param.time)) - 1]);
    });

    chartRef.current = chart;
    candlesRef.current = candles;
    shownRef.current = { key: '', bars: [] };
    return () => {
      chart.remove();
      chartRef.current = undefined;
      candlesRef.current = undefined;
      durationRef.current = undefined;
    };
  }, []);

  // Colours follow the theme.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.applyOptions({
      layout: { background: { type: ColorType.Solid, color: palette.background }, textColor: palette.text, panes: { separatorColor: palette.border } },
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
    if (durationRef.current) {
      const busy = median(barsRef.current.map((bar) => bar.minuteCount)) / 2;
      durationRef.current.setData(barsRef.current.map((bar) => durationPoint(bar, palette, busy)));
    }
  }, [palette]);

  // Price precision follows the instrument (BTC 2 decimals, SHIB 9).
  useEffect(() => {
    candlesRef.current?.applyOptions({ priceFormat: { type: 'price', precision: decimals, minMove: 10 ** -decimals } });
  }, [decimals]);

  // The duration pane is optional.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (showDuration && !durationRef.current) {
      // An overlay scale keeps the strip label-free while the pane keeps the same axis width as the price pane.
      const series = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, base: 0, priceScaleId: '' }, 1);
      series.priceScale().applyOptions({ scaleMargins: { top: 0.3, bottom: 0 } });
      durationRef.current = series;
      chart.panes()[1]?.setHeight(84);
      const busy = median(barsRef.current.map((bar) => bar.minuteCount)) / 2;
      series.setData(barsRef.current.map((bar) => durationPoint(bar, paletteRef.current, busy)));
    } else if (!showDuration && durationRef.current) {
      chart.removeSeries(durationRef.current);
      durationRef.current = undefined;
      if (chart.panes().length > 1) chart.removePane(1);
    }
  }, [showDuration]);

  // Data: refit on a new dataset, update in place for live ticks, keep the person's zoom otherwise.
  useEffect(() => {
    barsRef.current = bars;
    const candles = candlesRef.current;
    const chart = chartRef.current;
    if (!candles || !chart) return;
    const shown = shownRef.current;
    const busy = median(bars.map((bar) => bar.minuteCount)) / 2;

    const sameDataset = shown.key === datasetKey;
    const previous = shown.bars;
    const growth = bars.length - previous.length;
    const anchor = previous.length >= 2 ? previous[previous.length - 2] : undefined;
    const anchorNow = anchor ? bars[previous.length - 2] : undefined;
    const incremental = sameDataset && previous.length > 0 && (growth === 0 || growth === 1)
      && (!anchor || (anchorNow !== undefined && anchorNow.startTime === anchor.startTime && anchorNow.quoteVolume === anchor.quoteVolume));

    if (incremental) {
      for (let index = Math.max(0, previous.length - 1); index < bars.length; index += 1) {
        candles.update(candlePoint(bars[index]));
        durationRef.current?.update(durationPoint(bars[index], paletteRef.current, busy));
      }
    } else {
      candles.setData(bars.map(candlePoint));
      durationRef.current?.setData(bars.map((bar) => durationPoint(bar, paletteRef.current, busy)));
      if (!sameDataset && bars.length > 0) {
        hoverRef.current(undefined);
        resetView(false);
      }
    }
    // An empty dataset never "counts" as shown, so the first real data refits.
    shownRef.current = { key: bars.length ? datasetKey : '', bars };
  }, [bars, datasetKey]);

  return <div ref={hostRef} className="chart-host" />;
}
