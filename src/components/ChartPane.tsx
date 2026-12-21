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
import { dropRuntime, publishRuntime, reveal, setActivePane, updatePane, WINDOWS, workspace, type PaneView } from '../state/workspace';
import { newsFocus } from '../state/news';
import { useChartExtras } from '../hooks/useChartExtras';
import { pushPrice, quoteKey } from '../data/priceHub';
import { touchRange } from '../state/paper';
import { useCompare } from '../hooks/useCompare';
import { useStore } from '../state/store';
import { replays, stopReplay } from '../state/replay';
import { ReplayBar } from './ReplayBar';
import type { ChartMarker, ChartPriceLine } from './chartTypes';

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
  onOpenCompare: (paneId: string) => void;
  registerChart: (paneId: string, handle: ChartHandle | null) => void;
}

function ChartPaneInner({ view, active, compact, settings, palette, onOpenPicker, onOpenSettings, onIndicatorClick, onOpenCompare, registerChart }: ChartPaneProps) {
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
  const liveBars = useMemo(() => withLiveMinute(closedBars, data.liveMinute), [closedBars, data.liveMinute]);

  // Replay shows the past up to a cursor; everything drawn on the chart sees only that much.
  const replay = useStore(replays, (state) => state[view.id]);
  const replayCount = replay ? Math.min(replay.count, closedBars.length) : 0;
  const bars = useMemo(() => (replay ? closedBars.slice(0, replayCount) : liveBars), [replay ? replayCount : -1, closedBars, liveBars]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownClosed = replay ? bars : closedBars;
  const replayEnd = replay && bars.length ? bars[bars.length - 1].endTime + 59_999 : Infinity;

  const compare = useCompare(instrument, view.compare, windowDays, bars, providerSettings);
  const builtIn = useMemo(() => {
    const computed = computeIndicators(bars, settings.indicators);
    return compare.study ? [...computed, compare.study] : computed;
  }, [bars, settings.indicators, compare.study]);
  const lastPrice = data.liveMinute?.close ?? data.candles.at(-1)?.close;
  // While replaying, the header shows the price of the moment on screen, not today's.
  const replayPrice = replay ? bars.at(-1)?.close : undefined;
  const shownPrice = replay ? replayPrice : lastPrice;
  const decimals = useMemo(() => priceDecimals(data.candles.at(-1)?.close ?? instrument.lastPrice ?? 1), [data.candles, instrument.lastPrice]);
  const datasetKey = `${instrument.provider}:${instrument.symbol}:${windowDays}:${multiplier}`;

  const extras = useChartExtras({ paneId: view.id, instrument: shown, bars, closedBars: shownClosed, decimals, lastPrice, palette, active });
  const indicators: ComputedIndicator[] = useMemo(() => [...builtIn, ...extras.studies], [builtIn, extras.studies]);

  const markers = useMemo<ChartMarker[]>(() => {
    if (!replay) return extras.markers;
    const list = extras.markers.filter((marker) => marker.time <= replayEnd);
    for (const [index, trade] of replay.trades.entries()) {
      const color = trade.pnl >= 0 ? palette.up : palette.down;
      list.push({ id: `practice:in:${index}`, time: trade.entryTime - 60_000, position: trade.side > 0 ? 'belowBar' : 'aboveBar', shape: trade.side > 0 ? 'arrowUp' : 'arrowDown', color: palette.text, size: 0.8 });
      list.push({ id: `practice:out:${index}`, time: trade.exitTime - 60_000, position: 'aboveBar', shape: 'circle', color, size: 0.6, text: formatPercent(trade.pnl, 1) });
    }
    if (replay.position) {
      const { side, entryTime } = replay.position;
      list.push({ id: 'practice:open', time: entryTime - 60_000, position: side > 0 ? 'belowBar' : 'aboveBar', shape: side > 0 ? 'arrowUp' : 'arrowDown', color: palette.text, size: 1 });
    }
    return list;
  }, [extras.markers, replay, replayEnd, palette]);
  const priceLines = useMemo<ChartPriceLine[]>(() => {
    if (!replay) return extras.priceLines;
    // Live orders and alerts would sit at today's prices on a chart of the past.
    return replay.position
      ? [{ id: 'practice:entry', price: replay.position.entry, color: palette.text, title: replay.position.side > 0 ? 'Practice long' : 'Practice short', style: 'dashed' }]
      : [];
  }, [extras.priceLines, replay, palette.text]);

  useEffect(() => setHovered(undefined), [datasetKey]);
  // A replay belongs to the candles it started on; another market or window ends it.
  const replayKey = useRef(datasetKey);
  useEffect(() => {
    if (replayKey.current === datasetKey) return;
    replayKey.current = datasetKey;
    stopReplay(view.id);
  }, [datasetKey, view.id]);

  useEffect(() => {
    publishRuntime({
      paneId: view.id,
      instrument: shown,
      provider,
      phase: data.phase,
      candles: data.candles,
      bars: liveBars,
      threshold,
      unit,
      multiplier,
      windowDays,
      decimals,
      lastPrice,
      replayPrice,
      liveMinute: data.liveMinute,
      hovered,
      liveStatus: data.liveStatus,
      liveError: data.liveError,
      lastUpdate: data.lastUpdate,
    });
  }, [view.id, shown, provider, data.phase, data.candles, liveBars, threshold, unit, multiplier, windowDays, decimals, lastPrice, replayPrice, data.liveMinute, hovered, data.liveStatus, data.liveError, data.lastUpdate]);
  useEffect(() => () => dropRuntime(view.id), [view.id]);
  useEffect(() => {
    if (lastPrice !== undefined) pushPrice(instrument, lastPrice);
  }, [instrument, lastPrice]);
  useEffect(() => {
    if (data.liveMinute) touchRange(quoteKey(instrument), data.liveMinute);
  }, [instrument, data.liveMinute]);

  const chartRef = useRef<ChartHandle | null>(null);
  const setChart = useCallback((handle: ChartHandle | null) => {
    chartRef.current = handle;
    registerChart(view.id, handle);
  }, [registerChart, view.id]);

  const wasReplaying = useRef(false);
  useEffect(() => {
    // Entering replay jumps to the cursor; leaving it goes back to the present.
    if (Boolean(replay) !== wasReplaying.current) requestAnimationFrame(() => chartRef.current?.goLatest());
    wasReplaying.current = Boolean(replay);
  }, [replay]);

  useEffect(() => reveal.subscribe(() => {
    const request = reveal.get();
    if (request && request.paneId === view.id) chartRef.current?.showTime(request.time);
  }), [view.id]);

  const ready = data.phase === 'ready';
  const noData = ready && data.candles.length === 0;
  const windowInfo = WINDOWS.find((item) => item.days === windowDays) ?? WINDOWS[2];
  const first = data.candles[0]?.open;
  const change = shownPrice !== undefined && first ? ((shownPrice - first) / first) * 100 : undefined;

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
          <span className="pane-price">{shownPrice !== undefined ? formatPrice(shownPrice, decimals) : '—'}</span>
          {change !== undefined && <span className={`pane-change ${change >= 0 ? 'up' : 'down'}`}>{formatPercent(change)} <i>{windowInfo.label}</i></span>}
          {replay && <span className="pane-replay">Replay</span>}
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
          hoverValues={settings.hoverValues}
          onMarkerClick={(id) => {
            if (!id.startsWith('news:') && !id.startsWith('burst:')) return;
            const marker = markers.find((item) => item.id === id);
            if (!marker) return;
            newsFocus.set({ id, time: marker.time });
            workspace.patch({ dockOpen: true, dockTab: 'news' });
          }}
          indicators={indicators}
          markers={markers}
          priceLines={priceLines}
          onHover={setHovered}
          onIndicatorClick={(uid) => (uid === 'compare' ? onOpenCompare(view.id) : extras.ownsStudy(uid) ? extras.onStudyClick(uid) : onIndicatorClick(uid))}
          onPriceLineDrag={extras.onPriceLineDrag}
          primitives={extras.primitives}
        />
        {extras.overlay}
        {replay && ready && (
          <ReplayBar paneId={view.id} active={active} total={closedBars.length} bar={bars[bars.length - 1]} decimals={decimals} timeZone={settings.timeZone} />
        )}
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
