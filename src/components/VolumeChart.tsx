import { useEffect, useMemo, useRef, useState } from 'react';
import { CandlestickSeries, ColorType, createChart, type IChartApi, type ISeriesApi, type Time } from 'lightweight-charts';
import type { DollarBar } from '../domain/types';
import { formatDuration, formatNotional } from '../domain/volumeBars';
import { axisTimeToBucket, bucketToAxisTime } from './volumeAxis';

interface VolumeChartProps {
  bars: DollarBar[];
  quoteAsset: string;
  isLoading: boolean;
  error?: string;
}

interface Point {
  time: Time;
  open: number;
  high: number;
  low: number;
  close: number;
}

function priceText(price: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: price < 1 ? 4 : 2,
    maximumFractionDigits: price < 1 ? 6 : 2,
  }).format(price);
}

function createPoints(bars: DollarBar[]): Point[] {
  return bars.map((bar) => ({
    time: bucketToAxisTime(bar.bucket) as Time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
  }));
}

export function VolumeChart({ bars, quoteAsset, isLoading, error }: VolumeChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | undefined>(undefined);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | undefined>(undefined);
  const barsRef = useRef<DollarBar[]>([]);
  const [selected, setSelected] = useState<DollarBar | undefined>(undefined);

  const points = useMemo(() => createPoints(bars), [bars]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const chart = createChart(host, {
      autoSize: true,
      height: 620,
      layout: {
        background: { type: ColorType.Solid, color: '#0b1020' },
        textColor: '#9ba6bd',
        fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
      },
      grid: {
        vertLines: { color: 'rgba(151, 165, 194, 0.06)' },
        horzLines: { color: 'rgba(151, 165, 194, 0.065)' },
      },
      rightPriceScale: {
        borderColor: 'rgba(151, 165, 194, 0.18)',
        scaleMargins: { top: 0.14, bottom: 0.16 },
      },
      timeScale: {
        borderColor: 'rgba(151, 165, 194, 0.18)',
        timeVisible: true,
        secondsVisible: false,
        barSpacing: 6,
        minBarSpacing: 0.4,
        rightOffset: 2,
        tickMarkFormatter: (axisTime: Time) => `VOL ${axisTimeToBucket(Number(axisTime))}`,
      },
      crosshair: {
        mode: 0,
        vertLine: { color: 'rgba(142, 116, 255, .50)', width: 1, style: 2 },
        horzLine: { color: 'rgba(142, 116, 255, .40)', width: 1, style: 2 },
      },
      localization: { priceFormatter: priceText },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#2de3a1',
      downColor: '#ff647c',
      borderVisible: false,
      wickUpColor: '#2de3a1',
      wickDownColor: '#ff647c',
      priceLineVisible: true,
      lastValueVisible: true,
    });

    chart.subscribeCrosshairMove((param) => {
      if (param.time === undefined) return;
      const bucket = axisTimeToBucket(Number(param.time));
      setSelected(barsRef.current.find((bar) => bar.bucket === bucket));
    });

    chartRef.current = chart;
    seriesRef.current = series;
    return () => chart.remove();
  }, []); // chart lifetime intentionally independent from market data

  useEffect(() => {
    barsRef.current = bars;
    seriesRef.current?.setData(points);
    const chart = chartRef.current;
    if (!chart || points.length === 0) return;

    // fitContent() respects a minimum bar width, so a short series leaves a dead
    // band on the left. Setting the logical range explicitly fills the canvas.
    chart.timeScale().setVisibleLogicalRange({ from: -0.5, to: points.length - 0.5 });
  }, [bars, points]);

  const focused = selected ?? bars.at(-1);
  return (
    <section className="chart-shell" aria-label="Volume-normalized candle chart">
      <div className="chart-topline">
        <div className="chart-legend">
          <span className="legend-dot" />
          <span>VOLUME CANDLES</span>
          <span className="axis-label">X-axis · equal quote-volume buckets, not time</span>
        </div>
        {focused && (
          <div className="ohlc-readout" aria-live="polite">
            <span>O <b>{priceText(focused.open)}</b></span>
            <span>H <b>{priceText(focused.high)}</b></span>
            <span>L <b>{priceText(focused.low)}</b></span>
            <span>C <b>{priceText(focused.close)}</b></span>
          </div>
        )}
      </div>
      <div className="chart-stage">
        <div ref={hostRef} className="chart-canvas" />
        {isLoading && <div className="chart-curtain"><div className="pulse-orb" /><span>Building volume microscope…</span></div>}
        {error && <div className="chart-curtain error-curtain"><b>Data source unavailable</b><span>{error}</span></div>}
        {!isLoading && !error && bars.length === 0 && <div className="chart-curtain"><span>No volume bars in this range.</span></div>}
      </div>
      {focused && (
        <div className="bar-inspector">
          <div><span className="eyebrow">VOLUME BUCKET</span><strong>#{focused.bucket.toLocaleString()}</strong></div>
          <div><span className="eyebrow">REALIZED VOLUME</span><strong>{formatNotional(focused.quoteVolume, quoteAsset)}</strong></div>
          <div><span className="eyebrow">WALL-CLOCK SPAN</span><strong>{formatDuration(focused.durationMs)}</strong></div>
          <div><span className="eyebrow">SOURCE MINUTES</span><strong>{focused.minuteCount.toLocaleString()}</strong></div>
          <div className={focused.isComplete ? 'completion complete' : 'completion forming'}>{focused.isComplete ? 'CLOSED' : 'FORMING'}</div>
        </div>
      )}
    </section>
  );
}
