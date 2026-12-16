import { useEffect, useRef, useState } from 'react';
import { AreaSeries, ColorType, createChart, LineSeries, type IChartApi, type UTCTimestamp } from 'lightweight-charts';
import { chartPalette, type ResolvedTheme } from '../theme';
import type { BacktestResult } from '../../script/types';

function useDocumentTheme(): ResolvedTheme {
  const read = () => (document.documentElement.dataset.theme === 'paper' ? 'paper' : 'ink');
  const [theme, setTheme] = useState<ResolvedTheme>(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/** One point per second, as the chart wants. */
function toLine(points: Array<{ time: number; value: number }>) {
  const out: Array<{ time: UTCTimestamp; value: number }> = [];
  for (const point of points) {
    if (!Number.isFinite(point.value)) continue;
    const time = Math.floor(point.time / 1000) as UTCTimestamp;
    if (out.length && out[out.length - 1].time >= time) out[out.length - 1] = { time: out[out.length - 1].time, value: point.value };
    else out.push({ time, value: point.value });
  }
  return out;
}

/** Equity against buy & hold, with drawdown underneath. */
export function EquityChart({ result, capital }: { result: BacktestResult; capital: number }) {
  const host = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | undefined>(undefined);
  const theme = useDocumentTheme();

  useEffect(() => {
    const palette = chartPalette(theme, 'classic');
    const accent = theme === 'ink' ? '#e8b931' : '#b07c0c';
    const chart = createChart(host.current!, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: palette.text,
        fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
        fontSize: 11,
        attributionLogo: false,
        panes: { separatorColor: palette.border, enableResize: false },
      },
      grid: { vertLines: { visible: false }, horzLines: { color: palette.grid } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: palette.crosshair }, horzLine: { color: palette.crosshair } },
      localization: { priceFormatter: (value: number) => `${(value / capital * 100 - 100).toFixed(1)}%` },
    });
    chartRef.current = chart;
    const benchmark = chart.addSeries(LineSeries, { color: palette.text, lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: true, title: 'Buy & hold' });
    benchmark.setData(toLine(result.benchmark));
    const equity = chart.addSeries(LineSeries, { color: accent, lineWidth: 2, priceLineVisible: false, title: 'Strategy' });
    equity.setData(toLine(result.equity));
    const drawdown = chart.addSeries(AreaSeries, {
      lineColor: palette.down, topColor: 'rgba(229, 88, 63, 0.05)', bottomColor: 'rgba(229, 88, 63, 0.35)', lineWidth: 1, priceLineVisible: false,
      invertFilledArea: true,
      priceFormat: { type: 'custom', formatter: (value: number) => `${value.toFixed(1)}%`, minMove: 0.01 },
    }, 1);
    drawdown.setData(toLine(result.drawdown));
    const panes = chart.panes();
    if (panes[1]) panes[1].setHeight(70);
    chart.timeScale().fitContent();
    return () => { chart.remove(); chartRef.current = undefined; };
  }, [result, capital, theme]);

  return <div className="equity-chart" ref={host} />;
}
