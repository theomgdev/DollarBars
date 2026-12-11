import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DollarBar, Instrument } from './domain/types';
import { formatNotional, formatPercent, formatPrice, pairLabel, priceDecimals } from './domain/format';
import { peakMinuteNotional, volumeBars, withLiveMinute } from './domain/volumeBars';
import { providerById, requireProvider } from './data/providers';
import { binance } from './data/providers/binance';
import { metaFor } from './data/providers/stocks';
import { useMarketData } from './hooks/useMarketData';
import { pushRecent, readRecents, readViewFromUrl, useSettings, writeViewToUrl } from './hooks/usePersistentState';
import { VolumeChart, type ChartHandle } from './components/VolumeChart';
import { InstrumentPicker } from './components/InstrumentPicker';
import { SettingsPanel } from './components/SettingsPanel';
import { IndicatorsPanel } from './components/IndicatorsPanel';
import { computeIndicators, type IndicatorInstance } from './domain/indicators';
import { HelpDialog } from './components/HelpDialog';
import { EmptyOverlay, ErrorOverlay, LivePill, LoadingOverlay } from './components/StatusViews';
import { SidePanel } from './components/SidePanel';
import { Wordmark } from './components/Logo';
import { chartPalette, type ResolvedTheme } from './components/theme';
import './styles/app.css';

const WINDOWS = [
  { key: '1', label: '1D', days: 1, long: '24 hours' },
  { key: '2', label: '3D', days: 3, long: '3 days' },
  { key: '3', label: '7D', days: 7, long: '7 days' },
  { key: '4', label: '30D', days: 30, long: '30 days' },
  { key: '5', label: '90D', days: 90, long: '90 days' },
];
const MULTIPLIERS = [1, 2, 5, 10, 25];

function initialView() {
  const url = readViewFromUrl();
  const provider = providerById(url.provider) ?? binance;
  const instrument = url.symbol ? provider.fromSymbol(url.symbol) : provider.featured[0];
  const windowDays = WINDOWS.some((item) => item.days === url.windowDays) ? Math.min(url.windowDays!, provider.maxHistoryDays) : 7;
  const multiplier = MULTIPLIERS.includes(url.multiplier ?? 0) ? url.multiplier! : 1;
  return { instrument, windowDays, multiplier };
}

function useResolvedTheme(choice: 'system' | 'ink' | 'paper'): ResolvedTheme {
  const query = '(prefers-color-scheme: light)';
  const [systemLight, setSystemLight] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const onChange = () => setSystemLight(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  const theme: ResolvedTheme = choice === 'system' ? (systemLight ? 'paper' : 'ink') : choice;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'ink' ? '#11100e' : '#efe9dc');
  }, [theme]);
  return theme;
}

export default function App() {
  const [initial] = useState(initialView);
  const [instrument, setInstrument] = useState<Instrument>(initial.instrument);
  const [windowDays, setWindowDays] = useState(initial.windowDays);
  const [multiplier, setMultiplier] = useState(initial.multiplier);
  const [settings, updateSettings, resetSettings] = useSettings();
  const [recents, setRecents] = useState(readRecents);
  const [panel, setPanel] = useState<'picker' | 'settings' | 'help' | 'indicators' | undefined>();
  const [indicatorFocus, setIndicatorFocus] = useState<string>();
  const [hovered, setHovered] = useState<DollarBar>();
  const [fullscreen, setFullscreen] = useState(false);
  const chartRef = useRef<ChartHandle>(null);
  const stageRef = useRef<HTMLElement>(null);

  const provider = requireProvider(instrument.provider);
  const theme = useResolvedTheme(settings.theme);
  const palette = useMemo(() => chartPalette(theme, settings.candleStyle), [theme, settings.candleStyle]);
  const providerSettings = useMemo(
    () => ({ proxyTemplate: settings.proxyTemplate, twelveDataKey: settings.twelveDataKey }),
    [settings.proxyTemplate, settings.twelveDataKey],
  );
  const data = useMarketData(provider, instrument, windowDays, providerSettings);

  // Providers like Yahoo only reveal the currency once candles arrive.
  const shown: Instrument = useMemo(() => ({ ...instrument, ...metaFor(instrument) }), [instrument, data.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const unit = useMemo(() => peakMinuteNotional(data.candles), [data.candles]);
  const threshold = unit * multiplier;
  const closedBars = useMemo(() => (threshold > 0 ? volumeBars(data.candles, { threshold }) : []), [data.candles, threshold]);
  const bars = useMemo(() => withLiveMinute(closedBars, data.liveMinute), [closedBars, data.liveMinute]);
  const indicators = useMemo(() => computeIndicators(bars, settings.indicators), [bars, settings.indicators]);
  const visibleIndicators = settings.indicators.filter((item) => item.visible).length;

  const lastPrice = data.liveMinute?.close ?? data.candles.at(-1)?.close;
  const firstPrice = data.candles[0]?.open;
  const windowChange = lastPrice !== undefined && firstPrice ? ((lastPrice - firstPrice) / firstPrice) * 100 : undefined;
  const decimals = useMemo(() => priceDecimals(data.candles.at(-1)?.close ?? instrument.lastPrice ?? 1), [data.candles, instrument.lastPrice]);
  const windowInfo = WINDOWS.find((item) => item.days === windowDays) ?? WINDOWS[2];
  const datasetKey = `${instrument.provider}:${instrument.symbol}:${windowDays}:${multiplier}`;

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
    setHovered(undefined);
  }, [datasetKey]);

  useEffect(() => {
    writeViewToUrl({ provider: instrument.provider, symbol: instrument.symbol, windowDays, multiplier });
  }, [instrument, windowDays, multiplier]);

  useEffect(() => {
    const price = lastPrice !== undefined ? `${formatPrice(lastPrice, decimals)} ` : '';
    document.title = `${price}${pairLabel(shown)} · DollarBars`;
  }, [lastPrice, decimals, shown]);

  const pick = useCallback((next: Instrument) => {
    const nextProvider = requireProvider(next.provider);
    setInstrument(next);
    setRecents(pushRecent(next));
    setWindowDays((days) => Math.min(days, nextProvider.maxHistoryDays));
    setPanel(undefined);
  }, []);

  const closePanel = useCallback(() => setPanel(undefined), []);
  const openIndicators = useCallback((uid?: string) => {
    setIndicatorFocus(uid);
    setPanel('indicators');
  }, []);
  const setIndicators = useCallback((next: IndicatorInstance[]) => updateSettings({ indicators: next }), [updateSettings]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else stageRef.current?.requestFullscreen?.().catch(() => setFullscreen((value) => !value));
  }, []);
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (panel || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.key === '/') {
        event.preventDefault();
        setPanel('picker');
      } else if (event.key === '?') setPanel('help');
      else if (event.key === 'f' || event.key === 'F') chartRef.current?.fitAll();
      else if (event.key === 'i' || event.key === 'I') openIndicators();
      else if (event.key === 'l' || event.key === 'L') chartRef.current?.goLatest();
      else {
        const choice = WINDOWS.find((item) => item.key === event.key);
        if (choice && choice.days <= provider.maxHistoryDays) setWindowDays(choice.days);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, provider.maxHistoryDays, openIndicators]);

  const ready = data.phase === 'ready';
  const noData = ready && data.candles.length === 0;

  return (
    <div className={`app${fullscreen ? ' is-full' : ''}`}>
      <header className="masthead">
        <a className="home" href={import.meta.env.BASE_URL} aria-label="DollarBars, start over">
          <Wordmark />
        </a>

        <button type="button" className="market-button" onClick={() => setPanel('picker')} aria-haspopup="dialog">
          <span className="market-pair">{pairLabel(shown)}</span>
          <span className="market-meta">{shown.name !== shown.base ? `${shown.name} · ` : ''}{provider.label}</span>
          <span className="market-change" aria-hidden="true">Change <kbd>/</kbd></span>
        </button>

        <div className="quote" aria-live="off">
          <span key={tick?.n ?? 0} className={`quote-price${tick ? ` flash-${tick.dir}` : ''}`}>{lastPrice !== undefined ? formatPrice(lastPrice, decimals) : '—'}</span>
          <span className="quote-currency">{shown.quote}</span>
          {windowChange !== undefined && (
            <span className={`quote-change ${windowChange >= 0 ? 'up' : 'down'}`} title={`Change over the loaded ${windowInfo.long}`}>
              {formatPercent(windowChange)} <span>{windowInfo.label}</span>
            </span>
          )}
        </div>

        <LivePill phase={data.phase} status={data.liveStatus} provider={provider} lastUpdate={data.lastUpdate} liveError={data.liveError} />

        <nav className="tools" aria-label="App">
          <button type="button" className="tool" onClick={() => setPanel('help')}>How to read it</button>
          <button type="button" className="tool" onClick={() => setPanel('settings')}>Settings</button>
          <a className="tool" href="https://github.com/theomgdev/DollarBars" target="_blank" rel="noreferrer">Source</a>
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
                  className={item.days === windowDays ? 'on' : ''}
                  aria-pressed={item.days === windowDays}
                  disabled={disabled}
                  title={disabled ? `${provider.label} offers ${provider.maxHistoryDays} days of 1-minute history` : `Load the last ${item.long} (key ${item.key})`}
                  onClick={() => setWindowDays(item.days)}
                >{item.label}</button>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="control">
          <legend>Candle size</legend>
          <div className="segmented">
            {MULTIPLIERS.map((value) => (
              <button key={value} type="button" className={value === multiplier ? 'on' : ''} aria-pressed={value === multiplier} onClick={() => setMultiplier(value)}>{value}×</button>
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
            ? <>Each candle = <b>{formatNotional(threshold, shown.quote)}</b> traded · <b>{bars.length.toLocaleString('en-US')}</b> candles</>
            : data.phase === 'loading' ? 'Building candles…' : ' '}
        </p>

        <div className="control-actions">
          <button type="button" className="tool" onClick={() => chartRef.current?.goLatest()} disabled={!bars.length} title="Key L">Latest</button>
          <button type="button" className="tool" onClick={() => chartRef.current?.fitAll()} disabled={!bars.length} title="Key F">Fit all</button>
          <button type="button" className="tool" onClick={toggleFullscreen}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
        </div>
      </div>

      <main className="workspace">
        <section className="stage" ref={stageRef} aria-label={`Volume candles for ${pairLabel(shown)}`}>
          <div className="stage-label" aria-hidden="true">
            <span>Price</span>
            <span className="stage-axis-note">Each candle = equal money traded. Bottom axis: when it started.</span>
          </div>
          <VolumeChart
            ref={chartRef}
            bars={bars}
            datasetKey={datasetKey}
            decimals={decimals}
            timeZone={settings.timeZone}
            palette={palette}
            showDuration={settings.showDuration}
            indicators={indicators}
            onHover={setHovered}
            onIndicatorClick={openIndicators}
          />
          {data.phase === 'loading' && <LoadingOverlay instrument={shown} provider={provider} progress={data.progress} rateWait={data.rateWait} onCancel={data.cancel} />}
          {data.phase === 'error' && data.error && (
            <ErrorOverlay error={data.error} provider={provider} instrument={shown} onRetry={data.retry} onPick={() => setPanel('picker')} onSettings={() => setPanel('settings')} />
          )}
          {noData && (
            <EmptyOverlay
              windowLabel={windowInfo.long}
              canExtend={windowDays < provider.maxHistoryDays}
              onExtend={() => setWindowDays(WINDOWS.find((item) => item.days > windowDays && item.days <= provider.maxHistoryDays)?.days ?? windowDays)}
            />
          )}
        </section>

        <SidePanel
          ready={ready && !noData}
          bars={bars}
          hovered={hovered}
          candles={data.candles}
          threshold={threshold}
          unit={unit}
          multiplier={multiplier}
          instrument={shown}
          provider={provider}
          decimals={decimals}
          timeZone={settings.timeZone}
        />
      </main>

      <footer className="colophon">
        <span>Built from {provider.quoteVolume === 'native' ? 'exchange-reported turnover' : 'volume × price estimates'} of 1-minute candles. Not investment advice.</span>
        <span>{provider.label} public data · Charts by <a href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noreferrer">TradingView Lightweight Charts</a></span>
      </footer>

      {panel === 'picker' && (
        <InstrumentPicker current={instrument} settings={providerSettings} recents={recents} onPick={pick} onClose={closePanel} onOpenSettings={() => setPanel('settings')} />
      )}
      {panel === 'settings' && <SettingsPanel settings={settings} onChange={updateSettings} onReset={resetSettings} onClose={closePanel} />}
      {panel === 'help' && <HelpDialog onClose={closePanel} />}
      {panel === 'indicators' && <IndicatorsPanel indicators={settings.indicators} focusUid={indicatorFocus} onChange={setIndicators} onClose={closePanel} />}
    </div>
  );
}
