import { Activity, ChevronDown, CircleHelp, Clock3, Database, Github, Layers3, Maximize2, Radio, Search, Settings2, Sparkles, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { VolumeChart } from './components/VolumeChart';
import { listBinanceSymbols, loadMinuteHistory } from './data/binance';
import type { DollarBar, Instrument, MinuteCandle } from './domain/types';
import { FEATURED_INSTRUMENTS } from './domain/types';
import { formatNotional, peakMinuteNotional, volumeBars } from './domain/volumeBars';
import './styles/app.css';

const DAY = 24 * 60 * 60 * 1000;
const WINDOWS = [
  { label: '24H', days: 1 },
  { label: '7D', days: 7 },
  { label: '30D', days: 30 },
  { label: '90D', days: 90 },
];
const MULTIPLIERS = [1, 2, 5, 10];

function percentageChange(bars: readonly DollarBar[]): number | undefined {
  if (bars.length < 2 || bars[0].open === 0) return undefined;
  return ((bars.at(-1)!.close - bars[0].open) / bars[0].open) * 100;
}

function isoDate(time?: number): string {
  return time ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(time) : '—';
}

function historyDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  return days ? `${days}d${hours ? ` ${hours}h` : ''}` : `${hours}h`;
}

function priceText(price: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: price < 1 ? 4 : 2,
    maximumFractionDigits: price < 1 ? 6 : 2,
  }).format(price);
}

export default function App() {
  const [instrument, setInstrument] = useState<Instrument>(FEATURED_INSTRUMENTS[0]);
  const [windowDays, setWindowDays] = useState(7);
  const [multiplier, setMultiplier] = useState(1);
  const [universe, setUniverse] = useState<Instrument[]>(FEATURED_INSTRUMENTS);
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [candles, setCandles] = useState<MinuteCandle[]>([]);
  const [unit, setUnit] = useState(0);
  const [progress, setProgress] = useState({ loadedCandles: 0, receivedPages: 0, requestedPages: 0 });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const abortRef = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    listBinanceSymbols(controller.signal)
      .then((symbols) => setUniverse(symbols.length ? symbols : FEATURED_INSTRUMENTS))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    setIsLoading(true);
    setError(undefined);
    setProgress({ loadedCandles: 0, receivedPages: 0, requestedPages: 0 });

    const endAt = Date.now();
    loadMinuteHistory(instrument, {
      startAt: endAt - (windowDays * DAY),
      endAt,
      signal: controller.signal,
      onProgress: setProgress,
    }).then((nextCandles) => {
      if (controller.signal.aborted) return;
      setCandles(nextCandles);
      setUnit(peakMinuteNotional(nextCandles));
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : 'Unknown market-data failure.');
      setCandles([]);
      setUnit(0);
    }).finally(() => {
      if (!controller.signal.aborted) setIsLoading(false);
    });

    return () => controller.abort();
  }, [instrument, windowDays]);

  // Volume scale is a pure re-aggregation of data already in memory: changing it
  // must never re-download history.
  const bars = useMemo(
    () => (unit > 0 ? volumeBars(candles, { threshold: unit * multiplier }) : []),
    [candles, unit, multiplier],
  );

  const change = useMemo(() => percentageChange(bars), [bars]);
  const target = unit * multiplier;
  const forming = bars.at(-1)?.isComplete === false ? bars.at(-1) : undefined;
  const filteredUniverse = useMemo(() => {
    const normalized = query.trim().toUpperCase();
    return (normalized ? universe.filter((candidate) => (
      candidate.symbol.includes(normalized) || candidate.displaySymbol.includes(normalized) || candidate.name.toUpperCase().includes(normalized)
    )) : universe).slice(0, 50);
  }, [query, universe]);

  const pickInstrument = (candidate: Instrument) => {
    setInstrument(candidate);
    setQuery('');
    setMenuOpen(false);
  };

  return (
    <main className="app-frame">
      <header className="topbar">
        <a className="brand" href="/" aria-label="DollarBars home">
          <span className="brand-mark"><Layers3 size={18} /></span>
          <span>DOLLAR<span>BARS</span></span>
          <i>β</i>
        </a>
        <div className="provider-chip"><span className="live-dot" />LIVE DATA <span className="provider-separator">·</span> BINANCE SPOT</div>
        <nav className="header-actions" aria-label="Application links">
          <a href="https://github.com/theomgdev/DollarBars" target="_blank" rel="noreferrer"><Github size={16} /> GitHub</a>
          <button type="button" className="icon-button" aria-label="Settings"><Settings2 size={18} /></button>
        </nav>
      </header>

      <section className="market-header">
        <div className="symbol-zone">
          <div className="symbol-picker">
            <button type="button" className="symbol-button" onClick={() => setMenuOpen((open) => !open)} aria-expanded={menuOpen}>
              <span className="asset-orb">₿</span>
              <span><b>{instrument.displaySymbol}</b><small>{instrument.name} · Spot</small></span>
              <ChevronDown size={16} />
            </button>
            {menuOpen && (
              <div className="symbol-menu">
                <div className="symbol-search"><Search size={15} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search Binance pairs" /></div>
                <div className="symbol-results">
                  {filteredUniverse.map((candidate) => (
                    <button type="button" key={candidate.id} onClick={() => pickInstrument(candidate)} className={candidate.symbol === instrument.symbol ? 'active' : ''}>
                      <span className="mini-coin">{candidate.symbol.slice(0, 1)}</span><span><b>{candidate.displaySymbol}</b><small>{candidate.name}</small></span><em>{candidate.category}</em>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="price-stack">
            <strong>{bars.at(-1) ? priceText(bars.at(-1)!.close) : '—'}</strong>
            <span>{instrument.quoteAsset}</span>
            {change !== undefined && <em className={change >= 0 ? 'positive' : 'negative'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</em>}
          </div>
          <div className="market-details"><span>LAST COMPLETE</span><b>{isoDate(bars.filter((bar) => bar.isComplete).at(-1)?.endTime)}</b></div>
        </div>
        <div className="metric-strip">
          <div><span>VOLUME UNIT</span><b>{unit ? formatNotional(unit, instrument.quoteAsset) : '—'}</b><small>peak 1m notional</small></div>
          <div><span>ACTIVE SCALE</span><b>{multiplier}× UNIT</b><small>{target ? formatNotional(target, instrument.quoteAsset) : '—'} / bar</small></div>
          <div><span>HISTORY LOADED</span><b>{historyDurationLabel(candles.length)}</b><small>{candles.length.toLocaleString('en-US')} source min · {progress.receivedPages || 0}/{progress.requestedPages || 0} REST pages</small></div>
          <div><span>VOLUME BARS</span><b>{bars.length.toLocaleString()}</b><small>ordinal x-axis</small></div>
        </div>
      </section>

      <section className="control-deck" aria-label="Chart controls">
        <div className="control-group timeframe-group">
          {WINDOWS.map((window) => <button key={window.days} type="button" onClick={() => setWindowDays(window.days)} className={windowDays === window.days ? 'selected' : ''}>{window.label}</button>)}
        </div>
        <div className="control-divider" />
        <div className="scale-control"><Layers3 size={16} /><span>VOLUME SCALE</span>{MULTIPLIERS.map((value) => <button key={value} type="button" className={value === multiplier ? 'selected' : ''} onClick={() => setMultiplier(value)}>{value}×</button>)}</div>
        <div className="control-divider wide" />
        <div className="x-axis-notice"><Sparkles size={15} /><span><b>X</b> IS VOLUME, NOT TIME</span><CircleHelp size={15} /></div>
        <button type="button" className="maximize"><Maximize2 size={16} /><span>EXPAND</span></button>
      </section>

      <section className="dashboard-grid">
        <div className="main-chart-column">
          <VolumeChart bars={bars} quoteAsset={instrument.quoteAsset} isLoading={isLoading} error={error} />
          <div className="method-note"><Database size={16} /><p>Each source minute remains indivisible. The volume unit is the largest executed 1-minute {instrument.quoteAsset} notional in this loaded history; no intraminute path is fabricated to split a candle.</p></div>
        </div>
        <aside className="right-rail">
          <section className="rail-card forming-card">
            <div className="rail-title"><span><Radio size={15} /> LIVE BAR</span><b>{forming ? 'FORMING' : 'WAITING'}</b></div>
            <div className="progress-value">{forming ? formatNotional(forming.quoteVolume, instrument.quoteAsset) : '—'}<span> / {target ? formatNotional(target, instrument.quoteAsset) : '—'}</span></div>
            <div className="progress-track"><i style={{ width: `${Math.min(100, target ? ((forming?.quoteVolume ?? 0) / target) * 100 : 0)}%` }} /></div>
            <div className="rail-pairs"><span><Clock3 size={14} /> {forming ? `${forming.minuteCount} source minutes` : 'Waiting for source minute'}</span><span>{forming ? `${Math.min(999, Math.round((forming.quoteVolume / target) * 100))}%` : '0%'}</span></div>
          </section>
          <section className="rail-card">
            <div className="rail-title"><span><Activity size={15} /> LENS BEHAVIOR</span></div>
            <div className="lens-copy"><b>High flow expands.</b><p>Liquid minutes form many candles, revealing microstructure.</p><b>Quiet time compresses.</b><p>Low-flow hours become few bars rather than empty horizontal space.</p></div>
          </section>
          <section className="rail-card source-card">
            <div className="rail-title"><span><Zap size={15} /> DATA INTEGRITY</span><b className="verified">VERIFIED</b></div>
            <div className="integrity-row"><span>Source resolution</span><b>1 minute OHLCV</b></div>
            <div className="integrity-row"><span>Quote notional</span><b>Native turnover</b></div>
            <div className="integrity-row"><span>History strategy</span><b>Paginated REST</b></div>
          </section>
        </aside>
      </section>
      <footer className="footer"><span>DollarBars is a market-structure visualization tool, not investment advice.</span><span>Data: Binance Spot · Quote volume: native executed turnover · <a href="https://github.com/theomgdev/DollarBars" target="_blank" rel="noreferrer">Source</a></span></footer>
    </main>
  );
}
