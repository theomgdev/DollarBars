import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DollarBar, Instrument } from '../domain/types';
import { formatPercent, formatPrice, pairLabel, priceDecimals } from '../domain/format';
import { peakMinuteNotional, volumeBars, withLiveMinute } from '../domain/volumeBars';
import { computeIndicators, type ComputedIndicator } from '../domain/indicators';
import { requireProvider } from '../data/providers';
import { metaFor } from '../data/providers/stocks';
import { useMarketData } from '../hooks/useMarketData';
import type { Settings } from '../hooks/usePersistentState';
import { VolumeChart, type ChartHandle } from './VolumeChart';
import { EmptyOverlay, ErrorOverlay, LoadingOverlay } from './StatusViews';
import type { ChartPalette } from './theme';
import { dropRuntime, publishRuntime, reveal, setActivePane, updatePane, WINDOWS, type PaneView } from '../state/workspace';
import { useChartExtras } from '../hooks/useChartExtras';
import { pushPrice } from '../data/priceHub';

interface ChartPaneProps {
  view: PaneView;
  active: boolean;
  /** More than one pane on screen: show the pane's own title strip. */
  compact: boolean;
  settings: Settings;
  palette: ChartPalette;
  onOpenPicker: (paneId: string) => void;
  onOpenSettings: () => void;
  onIndicatorClick: (uid: string) => void;
  registerChart: (paneId: string, handle: ChartHandle | null) => void;
}

function ChartPaneInner({ view, active, compact, settings, palette, onOpenPicker, onOpenSettings, onIndicatorClick, registerChart }: ChartPaneProps) {
  const { instrument, windowDays, multiplier } = view;
  const provider = requireProvider(instrument.provider);
  const providerSettings = useMemo(
    () => ({ proxyTemplate: settings.proxyTemplate, twelveDataKey: settings.twelveDataKey }),
    [settings.proxyTemplate, settings.twelveDataKey],
  );
  const data = useMarketData(provider, instrument, windowDays, providerSettings);
  const [hovered, setHovered] = useState<DollarBar>();

  // Providers like Yahoo only reveal the currency once candles arrive.
  const shown: Instrument = useMemo(() => ({ ...instrument, ...metaFor(instrument) }), [instrument, data.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const unit = useMemo(() => peakMinuteNotional(data.candles), [data.candles]);
  const threshold = unit * multiplier;
  const closedBars = useMemo(() => (threshold > 0 ? volumeBars(data.candles, { threshold }) : []), [data.candles, threshold]);
  const bars = useMemo(() => withLiveMinute(closedBars, data.liveMinute), [closedBars, data.liveMinute]);
  const builtIn = useMemo(() => computeIndicators(bars, settings.indicators), [bars, settings.indicators]);
  const lastPrice = data.liveMinute?.close ?? data.candles.at(-1)?.close;
  const decimals = useMemo(() => priceDecimals(data.candles.at(-1)?.close ?? instrument.lastPrice ?? 1), [data.candles, instrument.lastPrice]);
  const datasetKey = `${instrument.provider}:${instrument.symbol}:${windowDays}:${multiplier}`;

  const extras = useChartExtras({ paneId: view.id, instrument: shown, bars, closedBars, decimals, lastPrice, palette, active });
  const indicators: ComputedIndicator[] = useMemo(() => [...builtIn, ...extras.studies], [builtIn, extras.studies]);

  useEffect(() => setHovered(undefined), [datasetKey]);

  useEffect(() => {
    publishRuntime({
      paneId: view.id,
      instrument: shown,
      provider,
      phase: data.phase,
      candles: data.candles,
      bars,
      threshold,
      unit,
      multiplier,
      windowDays,
      decimals,
      lastPrice,
      liveMinute: data.liveMinute,
      hovered,
      liveStatus: data.liveStatus,
      liveError: data.liveError,
      lastUpdate: data.lastUpdate,
    });
  }, [view.id, shown, provider, data.phase, data.candles, bars, threshold, unit, multiplier, windowDays, decimals, lastPrice, data.liveMinute, hovered, data.liveStatus, data.liveError, data.lastUpdate]);
  useEffect(() => () => dropRuntime(view.id), [view.id]);
  useEffect(() => {
    if (lastPrice !== undefined) pushPrice(instrument, lastPrice);
  }, [instrument, lastPrice]);

  const chartRef = useRef<ChartHandle | null>(null);
  const setChart = useCallback((handle: ChartHandle | null) => {
    chartRef.current = handle;
    registerChart(view.id, handle);
  }, [registerChart, view.id]);

  useEffect(() => reveal.subscribe(() => {
    const request = reveal.get();
    if (request && request.paneId === view.id) chartRef.current?.showTime(request.time);
  }), [view.id]);

  const ready = data.phase === 'ready';
  const noData = ready && data.candles.length === 0;
  const windowInfo = WINDOWS.find((item) => item.days === windowDays) ?? WINDOWS[2];
  const first = data.candles[0]?.open;
  const change = lastPrice !== undefined && first ? ((lastPrice - first) / first) * 100 : undefined;

  return (
    <section
      className={`pane${active ? ' is-active' : ''}${compact ? ' is-compact' : ''}`}
      aria-label={`Volume candles for ${pairLabel(shown)}`}
      onPointerDownCapture={() => setActivePane(view.id)}
      onFocusCapture={() => setActivePane(view.id)}
    >
      {compact && (
        <header className="pane-head">
          <button type="button" className="pane-symbol" onClick={() => onOpenPicker(view.id)} title="Change market">
            <b>{pairLabel(shown)}</b>
            <span>{provider.label}</span>
          </button>
          <span className="pane-price">{lastPrice !== undefined ? formatPrice(lastPrice, decimals) : '—'}</span>
          {change !== undefined && <span className={`pane-change ${change >= 0 ? 'up' : 'down'}`}>{formatPercent(change)} <i>{windowInfo.label}</i></span>}
          <span className="pane-size">×{multiplier}</span>
        </header>
      )}
      <div className="pane-body">
        <VolumeChart
          ref={setChart}
          paneId={view.id}
          bars={bars}
          datasetKey={datasetKey}
          decimals={decimals}
          timeZone={settings.timeZone}
          palette={palette}
          showDuration={settings.showDuration && !compact}
          indicators={indicators}
          markers={extras.markers}
          priceLines={extras.priceLines}
          onHover={setHovered}
          onIndicatorClick={(uid) => (extras.ownsStudy(uid) ? extras.onStudyClick(uid) : onIndicatorClick(uid))}
          onPriceLineDrag={extras.onPriceLineDrag}
          primitives={extras.primitives}
        />
        {extras.overlay}
        {data.phase === 'loading' && <LoadingOverlay instrument={shown} provider={provider} progress={data.progress} rateWait={data.rateWait} onCancel={data.cancel} />}
        {data.phase === 'error' && data.error && (
          <ErrorOverlay error={data.error} provider={provider} instrument={shown} onRetry={data.retry} onPick={() => onOpenPicker(view.id)} onSettings={onOpenSettings} />
        )}
        {noData && (
          <EmptyOverlay
            windowLabel={windowInfo.long}
            canExtend={windowDays < provider.maxHistoryDays}
            onExtend={() => updatePane(view.id, { windowDays: WINDOWS.find((item) => item.days > windowDays && item.days <= provider.maxHistoryDays)?.days ?? windowDays })}
          />
        )}
      </div>
    </section>
  );
}

export const ChartPane = memo(ChartPaneInner);
