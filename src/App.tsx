import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Instrument } from './domain/types';
import { formatNotional, formatPercent, formatPrice, pairLabel } from './domain/format';
import { requireProvider } from './data/providers';
import { pushRecent, readRecents, useSettings, writeViewToUrl } from './hooks/usePersistentState';
import { useResolvedTheme } from './hooks/useTheme';
import { type ChartHandle } from './components/VolumeChart';
import { ChartPane } from './components/ChartPane';
import { InstrumentPicker } from './components/InstrumentPicker';
import { SettingsPanel } from './components/SettingsPanel';
import { IndicatorsPanel } from './components/IndicatorsPanel';
import { SharedScriptDialog } from './components/SharedScriptDialog';
import { HelpDialog } from './components/HelpDialog';
import { LivePill } from './components/StatusViews';
import { Dock } from './components/Dock';
import { Wordmark } from './components/Logo';
import { CommandPalette, type Command } from './components/CommandPalette';
import { LayoutMenu } from './components/LayoutMenu';
import { chartPalette } from './components/theme';
import type { IndicatorInstance } from './domain/indicators';
import { useStore } from './state/store';
import {
  activePaneView, addCompare, LAYOUTS, MULTIPLIERS, removeCompare, runtimes, setActivePane, setLayout, updatePane, visiblePanes, WINDOWS, workspace, type DockTab,
} from './state/workspace';
import { replays, startReplay, stopReplay } from './state/replay';
import { COMPARE_COLORS } from './hooks/useCompare';
import { Icon } from './components/Icon';
import { addToWatchlist } from './state/watchlist';
import { setPriceSettings } from './data/priceHub';
import { startPaperEngine, usePaperFeed } from './state/paper';
import { startBotEngine } from './state/bots';
import { startAlertEngine, useAlertFeed } from './state/alerts';
import { startNewsEngine } from './state/news';
import { Toasts } from './components/Toasts';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/app.css';
import './styles/shell.css';

const Drawer = lazy(() => import('./components/Drawer'));

type Panel = 'picker' | 'settings' | 'help' | 'indicators' | 'palette' | 'watch-add' | 'compare-add';

export default function App() {
  const ws = useStore(workspace);
  const panes = visiblePanes(ws);
  const view = activePaneView(ws);
  const runtime = useStore(runtimes, (all) => all[view.id]);
  const replaying = useStore(replays, (all) => Boolean(all[view.id]));
  const [settings, updateSettings, resetSettings] = useSettings();
  const [recents, setRecents] = useState(readRecents);
  const [panel, setPanel] = useState<Panel>();
  const [pickerPane, setPickerPane] = useState<string>();
  const [indicatorFocus, setIndicatorFocus] = useState<string>();
  const [fullscreen, setFullscreen] = useState(false);
  const charts = useRef(new Map<string, ChartHandle>());
  const stageRef = useRef<HTMLDivElement>(null);

  const instrument = runtime?.instrument ?? view.instrument;
  const provider = requireProvider(instrument.provider);
  const theme = useResolvedTheme(settings.theme);
  const palette = useMemo(() => chartPalette(theme, settings.candleStyle), [theme, settings.candleStyle]);
  const providerSettings = useMemo(
    () => ({ proxyTemplate: settings.proxyTemplate, twelveDataKey: settings.twelveDataKey }),
    [settings.proxyTemplate, settings.twelveDataKey],
  );
  useEffect(() => setPriceSettings(providerSettings), [providerSettings]);
  useEffect(() => { startPaperEngine(); startBotEngine(); startAlertEngine(); startNewsEngine(); }, []);
  usePaperFeed();
  useAlertFeed();
  const compact = panes.length > 1;
  const visibleIndicators = settings.indicators.filter((item) => item.visible).length;

  const lastPrice = runtime?.replayPrice ?? runtime?.lastPrice;
  const firstPrice = runtime?.candles[0]?.open;
  const windowChange = lastPrice !== undefined && firstPrice ? ((lastPrice - firstPrice) / firstPrice) * 100 : undefined;
  const decimals = runtime?.decimals ?? 2;
  const windowInfo = WINDOWS.find((item) => item.days === view.windowDays) ?? WINDOWS[2];

  // Price tick direction, for a short flash.
  const previousPrice = useRef<number | undefined>(undefined);
  const [tick, setTick] = useState<{ dir: 'up' | 'down'; n: number }>();
  useEffect(() => {
    if (lastPrice !== undefined && previousPrice.current !== undefined && lastPrice !== previousPrice.current) {
      setTick((current) => ({ dir: lastPrice > previousPrice.current! ? 'up' : 'down', n: (current?.n ?? 0) + 1 }));
    }
    previousPrice.current = lastPrice;
  }, [lastPrice]);
  useEffect(() => {
    previousPrice.current = undefined;
    setTick(undefined);
  }, [view.id, instrument.symbol]);

  useEffect(() => {
    writeViewToUrl({ provider: view.instrument.provider, symbol: view.instrument.symbol, windowDays: view.windowDays, multiplier: view.multiplier });
  }, [view.instrument.provider, view.instrument.symbol, view.windowDays, view.multiplier]);

  useEffect(() => {
    const price = lastPrice !== undefined ? `${formatPrice(lastPrice, decimals)} ` : '';
    document.title = `${price}${pairLabel(instrument)} · DollarBars`;
  }, [lastPrice, decimals, instrument]);

  const registerChart = useCallback((paneId: string, handle: ChartHandle | null) => {
    if (handle) charts.current.set(paneId, handle); else charts.current.delete(paneId);
  }, []);
  const activeChart = useCallback(() => charts.current.get(workspace.get().active), []);

  const openPicker = useCallback((paneId?: string) => {
    setPickerPane(paneId ?? workspace.get().active);
    setPanel('picker');
  }, []);
  const pick = useCallback((next: Instrument) => {
    const target = pickerPane ?? workspace.get().active;
    const nextProvider = requireProvider(next.provider);
    const pane = workspace.get().panes.find((item) => item.id === target);
    updatePane(target, { instrument: next, windowDays: Math.min(pane?.windowDays ?? 7, nextProvider.maxHistoryDays) });
    setRecents(pushRecent(next));
    setPanel(undefined);
  }, [pickerPane]);
  const openMarket = useCallback((next: Instrument) => {
    const target = workspace.get().active;
    const nextProvider = requireProvider(next.provider);
    const pane = workspace.get().panes.find((item) => item.id === target);
    updatePane(target, { instrument: next, windowDays: Math.min(pane?.windowDays ?? 7, nextProvider.maxHistoryDays) });
    setRecents(pushRecent(next));
  }, []);

  const closePanel = useCallback(() => setPanel(undefined), []);
  const openIndicators = useCallback((uid?: string) => {
    setIndicatorFocus(uid);
    setPanel('indicators');
  }, []);
  const setIndicators = useCallback((next: IndicatorInstance[]) => updateSettings({ indicators: next }), [updateSettings]);
  const openDock = useCallback((tab: DockTab) => workspace.patch({ dockOpen: true, dockTab: tab }), []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else stageRef.current?.requestFullscreen?.().catch(() => setFullscreen((value) => !value));
  }, []);
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const setWindow = useCallback((days: number) => updatePane(workspace.get().active, { windowDays: days }), []);
  const setMultiplier = useCallback((value: number) => updatePane(workspace.get().active, { multiplier: value }), []);

  const openCompare = useCallback((paneId?: string) => {
    if (paneId) setActivePane(paneId);
    setPanel('compare-add');
  }, []);
  /** Starts a replay from the middle of what's on screen, or ends the running one. */
  const toggleReplay = useCallback(() => {
    const paneId = workspace.get().active;
    if (replays.get()[paneId]) {
      stopReplay(paneId);
      return;
    }
    const closed = (runtimes.get()[paneId]?.bars ?? []).filter((bar) => bar.isComplete).length;
    if (closed < 2) return;
    const range = activeChart()?.chart()?.timeScale().getVisibleLogicalRange();
    const middle = range ? Math.round((range.from + Math.min(range.to, closed)) / 2) : closed - 100;
    startReplay(paneId, Math.min(closed - 1, Math.max(Math.min(30, closed - 1), middle)));
  }, [activeChart]);

  const commands: Command[] = useMemo(() => [
    { id: 'market', group: 'Chart', label: 'Change market', hint: '/', run: () => openPicker() },
    { id: 'indicators', group: 'Chart', label: 'Indicators', hint: 'I', run: () => openIndicators() },
    { id: 'fit', group: 'Chart', label: 'Fit all candles', hint: 'F', run: () => activeChart()?.fitAll() },
    { id: 'latest', group: 'Chart', label: 'Go to latest candle', hint: 'L', run: () => activeChart()?.goLatest() },
    { id: 'full', group: 'Chart', label: 'Full screen', run: toggleFullscreen },
    { id: 'replay', group: 'Chart', label: replaying ? 'Leave replay' : 'Replay the past candle by candle', hint: 'R', run: toggleReplay },
    { id: 'compare', group: 'Chart', label: 'Compare with another market', hint: 'C', run: () => openCompare() },
    ...(view.compare?.length ? [{ id: 'compare-clear', group: 'Chart', label: 'Stop comparing', run: () => removeCompare(view.id) }] : []),
    ...WINDOWS.map((item) => ({ id: `w${item.days}`, group: 'History', label: `Load ${item.long}`, hint: item.key, run: () => setWindow(item.days) })),
    ...MULTIPLIERS.map((value) => ({ id: `x${value}`, group: 'Candle size', label: `Candle size ${value}× the busiest minute`, run: () => setMultiplier(value) })),
    ...LAYOUTS.map((item) => ({ id: `layout-${item.id}`, group: 'Layout', label: `Layout: ${item.label}`, run: () => setLayout(item.id) })),
    { id: 'watch-add', group: 'Watchlist', label: `Add ${pairLabel(instrument)} to the watchlist`, run: () => addToWatchlist(instrument) },
    { id: 'dock-watch', group: 'Panels', label: 'Watchlist', hint: 'W', run: () => openDock('watchlist') },
    { id: 'dock-trade', group: 'Panels', label: 'Paper trade', hint: 'T', run: () => openDock('trade') },
    { id: 'dock-details', group: 'Panels', label: 'Candle details', run: () => openDock('details') },
    { id: 'dock-news', group: 'Panels', label: 'News & flow', hint: 'N', run: () => openDock('news') },
    { id: 'dock-alerts', group: 'Panels', label: 'Alerts', hint: 'A', run: () => openDock('alerts') },
    { id: 'dock-screener', group: 'Panels', label: 'Flow screener', hint: 'S', run: () => openDock('screener') },
    { id: 'dock-compass', group: 'Panels', label: 'Growth Compass: how much to hold', hint: 'G', run: () => openDock('compass') },
    { id: 'dock-objects', group: 'Panels', label: 'Drawings & studies', run: () => openDock('objects') },
    { id: 'drawer-editor', group: 'Panels', label: 'Script editor', hint: 'E', run: () => workspace.patch({ drawerOpen: true, drawerTab: 'editor' }) },
    { id: 'drawer-tester', group: 'Panels', label: 'Strategy report', run: () => workspace.patch({ drawerOpen: true, drawerTab: 'tester' }) },
    { id: 'drawer-orders', group: 'Panels', label: 'Orders & positions', run: () => workspace.patch({ drawerOpen: true, drawerTab: 'orders' }) },
    { id: 'drawer-journal', group: 'Panels', label: 'Trade journal', run: () => workspace.patch({ drawerOpen: true, drawerTab: 'journal' }) },
    { id: 'theme', group: 'Settings', label: `Switch to the ${theme === 'ink' ? 'paper' : 'ink'} theme`, run: () => updateSettings({ theme: theme === 'ink' ? 'paper' : 'ink' }) },
    { id: 'settings', group: 'Settings', label: 'Settings', run: () => setPanel('settings') },
    { id: 'help', group: 'Help', label: 'How to read dollar candles', hint: '?', run: () => setPanel('help') },
  ], [openPicker, openIndicators, activeChart, toggleFullscreen, setWindow, setMultiplier, instrument, openDock, theme, updateSettings, replaying, toggleReplay, openCompare, view.compare, view.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable || target.closest('.cm-editor'));
      if ((event.metaKey || event.ctrlKey) && (event.key === 'k' || event.key === 'K')) {
        event.preventDefault();
        setPanel((current) => (current === 'palette' ? undefined : 'palette'));
        return;
      }
      if (panel || event.metaKey || event.ctrlKey || event.altKey || typing) return;
      const key = event.key;
      if (key === '/') {
        event.preventDefault();
        openPicker();
      } else if (key === '?') setPanel('help');
      else if (key === 'f' || key === 'F') activeChart()?.fitAll();
      else if (key === 'i' || key === 'I') openIndicators();
      else if (key === 'l' || key === 'L') activeChart()?.goLatest();
      else if (key === 'e' || key === 'E') workspace.patch({ drawerOpen: !workspace.get().drawerOpen || workspace.get().drawerTab !== 'editor', drawerTab: 'editor' });
      else if (key === 'w' || key === 'W') workspace.patch({ dockOpen: true, dockTab: 'watchlist' });
      else if (key === 'r' || key === 'R') toggleReplay();
      else if (key === 'c' || key === 'C') openCompare();
      else {
        const choice = WINDOWS.find((item) => item.key === key);
        if (choice && choice.days <= provider.maxHistoryDays) setWindow(choice.days);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, provider.maxHistoryDays, openIndicators, openPicker, activeChart, setWindow, toggleReplay, openCompare]);

  const ready = runtime?.phase === 'ready';
  const threshold = runtime?.threshold ?? 0;
  const pickerCurrent = ws.panes.find((pane) => pane.id === pickerPane)?.instrument ?? view.instrument;

  return (
    <div className={`app${fullscreen ? ' is-full' : ''}${ws.drawerOpen ? ' has-drawer' : ''}`}>
      <header className="masthead">
        <a className="home" href={import.meta.env.BASE_URL} aria-label="DollarBars, start over">
          <Wordmark />
        </a>

        <button type="button" className="market-button" onClick={() => openPicker()} aria-haspopup="dialog">
          <span className="market-pair">{pairLabel(instrument)}</span>
          <span className="market-meta">{instrument.name !== instrument.base ? `${instrument.name} · ` : ''}{provider.label}</span>
          <span className="market-change" aria-hidden="true">Change <kbd>/</kbd></span>
        </button>

        <div className="quote" aria-live="off">
          <span key={tick?.n ?? 0} className={`quote-price${tick ? ` flash-${tick.dir}` : ''}`}>{lastPrice !== undefined ? formatPrice(lastPrice, decimals) : '—'}</span>
          <span className="quote-currency">{instrument.quote}</span>
          {windowChange !== undefined && (
            <span className={`quote-change ${windowChange >= 0 ? 'up' : 'down'}`} title={`Change over the loaded ${windowInfo.long}`}>
              {formatPercent(windowChange)} <span>{windowInfo.label}</span>
            </span>
          )}
        </div>

        {runtime && <LivePill phase={runtime.phase} status={runtime.liveStatus} provider={provider} lastUpdate={runtime.lastUpdate} liveError={runtime.liveError} />}

        <nav className="tools" aria-label="App">
          <button type="button" className="search-button" onClick={() => setPanel('palette')} title="Search commands and markets">
            <span className="search-long">Search or jump to…</span><span className="search-short">Search</span><kbd>Ctrl K</kbd>
          </button>
          <button type="button" className="tool" onClick={() => setPanel('help')}>Guide</button>
          <button type="button" className="tool" onClick={() => setPanel('settings')}>Settings</button>
        </nav>
      </header>

      <div className="controls" role="toolbar" aria-label="Chart controls">
        <fieldset className="control">
          <legend>History</legend>
          <div className="segmented">
            {WINDOWS.map((item) => {
              const disabled = item.days > provider.maxHistoryDays;
              return (
                <button
                  key={item.days}
                  type="button"
                  className={item.days === view.windowDays ? 'on' : ''}
                  aria-pressed={item.days === view.windowDays}
                  disabled={disabled}
                  title={disabled ? `${provider.label} offers ${provider.maxHistoryDays} days of 1-minute history` : `Load the last ${item.long} (key ${item.key})`}
                  onClick={() => setWindow(item.days)}
                >{item.label}</button>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="control">
          <legend>Candle size</legend>
          <div className="segmented">
            {MULTIPLIERS.map((value) => (
              <button key={value} type="button" className={value === view.multiplier ? 'on' : ''} aria-pressed={value === view.multiplier} onClick={() => setMultiplier(value)}>{value}×</button>
            ))}
          </div>
        </fieldset>

        <div className="control">
          <span className="control-legend" aria-hidden="true">Studies</span>
          <button type="button" className="indicators-button" onClick={() => openIndicators()} title="Key I" aria-haspopup="dialog">
            Indicators <span className="count">{visibleIndicators}</span>
          </button>
        </div>

        <p className="control-readout">
          {ready && threshold > 0
            ? <>Each candle = <b>{formatNotional(threshold, instrument.quote)}</b> traded · <b>{(runtime?.bars.length ?? 0).toLocaleString('en-US')}</b> candles</>
            : runtime?.phase === 'loading' ? 'Building candles…' : ' '}
        </p>

        <div className="control">
          <span className="control-legend" aria-hidden="true">Study the past</span>
          <div className="control-pair">
            <button type="button" className={`tool${view.compare?.length ? ' is-on' : ''}`} onClick={() => openCompare()} disabled={!ready} title="Draw other markets against this one (key C)" aria-haspopup="dialog">
              <Icon name="compare" /> Compare{view.compare?.length ? <span className="count">{view.compare.length}</span> : null}
            </button>
            <button type="button" className={`tool${replaying ? ' is-on' : ''}`} onClick={toggleReplay} disabled={!ready} title="Hide the future and step through the past (key R)" aria-pressed={replaying}>
              <Icon name="replay" /> {replaying ? 'Leave replay' : 'Replay'}
            </button>
          </div>
        </div>

        <div className="control-actions">
          <LayoutMenu layout={ws.layout} syncSymbol={ws.syncSymbol} syncCrosshair={ws.syncCrosshair} />
          <button type="button" className="tool" onClick={() => activeChart()?.goLatest()} disabled={!ready} title="Key L">Latest</button>
          <button type="button" className="tool" onClick={() => activeChart()?.fitAll()} disabled={!ready} title="Key F">Fit all</button>
          <button type="button" className="tool" onClick={toggleFullscreen}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
        </div>
      </div>

      <main className={`workspace${ws.dockOpen ? ' dock-open' : ''}`} style={{ ['--dock-width' as string]: `${ws.dockWidth}px` }}>
        <div className="center">
          <div ref={stageRef} className={`stage grid-${ws.layout}`}>
            {panes.map((pane) => (
              <ErrorBoundary key={pane.id} area="This chart" resetKey={`${pane.instrument.provider}:${pane.instrument.symbol}:${pane.windowDays}:${pane.multiplier}`}>
              <ChartPane
                key={pane.id}
                view={pane}
                active={pane.id === view.id}
                compact={compact}
                settings={settings}
                palette={palette}
                onOpenPicker={openPicker}
                onOpenSettings={() => setPanel('settings')}
                onIndicatorClick={openIndicators}
                onOpenCompare={openCompare}
                registerChart={registerChart}
              />
              </ErrorBoundary>
            ))}
          </div>
          {ws.drawerOpen && (
            <ErrorBoundary area="This panel" onClose={() => workspace.patch({ drawerOpen: false })} resetKey={ws.drawerTab}>
              <Suspense fallback={<div className="drawer-loading">Loading…</div>}>
                <Drawer />
              </Suspense>
            </ErrorBoundary>
          )}
        </div>
        <Dock
          open={ws.dockOpen}
          tab={ws.dockTab}
          timeZone={settings.timeZone}
          settings={providerSettings}
          onOpenMarket={openMarket}
          onAddMarket={() => setPanel('watch-add')}
          onOpenSettings={() => setPanel('settings')}
        />
      </main>
      <Toasts />

      <footer className="colophon">
        <span>Built from {provider.quoteVolume === 'native' ? 'exchange-reported turnover' : 'volume × price estimates'} of 1-minute candles. Runs entirely in your browser. Not investment advice.</span>
        <span>{provider.label} public data · Charts by <a href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noreferrer">TradingView Lightweight Charts</a></span>
      </footer>

      {panel === 'picker' && (
        <InstrumentPicker current={pickerCurrent} settings={providerSettings} recents={recents} onPick={pick} onClose={closePanel} onOpenSettings={() => setPanel('settings')} />
      )}
      {panel === 'watch-add' && (
        <InstrumentPicker
          current={view.instrument}
          settings={providerSettings}
          recents={recents}
          title="Add to watchlist"
          onPick={(next) => {
            addToWatchlist(next);
            setPanel(undefined);
          }}
          onClose={closePanel}
          onOpenSettings={() => setPanel('settings')}
        />
      )}
      {panel === 'compare-add' && (
        <InstrumentPicker
          current={view.instrument}
          settings={providerSettings}
          recents={recents}
          title={`Compare ${pairLabel(instrument)} with`}
          onPick={(next) => {
            addCompare(view.id, next);
            setRecents(pushRecent(next));
            setPanel(undefined);
          }}
          onClose={closePanel}
          onOpenSettings={() => setPanel('settings')}
          footer={view.compare?.length ? (
            <div className="compare-chips">
              <span>On the chart:</span>
              {view.compare.map((item, index) => (
                <button key={`${item.provider}:${item.symbol}`} type="button" className="compare-chip" style={{ ['--chip' as string]: COMPARE_COLORS[index % COMPARE_COLORS.length] }} onClick={() => removeCompare(view.id, `${item.provider}:${item.symbol}`)} title="Take it off the chart">
                  {pairLabel(item)} <Icon name="close" size={12} />
                </button>
              ))}
              <button type="button" className="button ghost mini" onClick={() => removeCompare(view.id)}>Clear all</button>
            </div>
          ) : (
            <p className="compare-note">Each market is read at the close of this market's dollar candles, so both lines share one money clock. “In step” says how closely each one moves with {instrument.base} candle to candle: 1 together, 0 unrelated, −1 opposite.</p>
          )}
        />
      )}
      <SharedScriptDialog />
      {panel === 'settings' && <SettingsPanel settings={settings} onChange={updateSettings} onReset={resetSettings} onClose={closePanel} />}
      {panel === 'help' && <HelpDialog onClose={closePanel} />}
      {panel === 'indicators' && <IndicatorsPanel indicators={settings.indicators} focusUid={indicatorFocus} onChange={setIndicators} onClose={closePanel} />}
      {panel === 'palette' && <CommandPalette commands={commands} settings={providerSettings} onOpenMarket={(next) => { openMarket(next); setPanel(undefined); }} onClose={closePanel} />}
    </div>
  );
}
