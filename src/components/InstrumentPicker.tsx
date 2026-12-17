import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Instrument, ProviderId } from '../domain/types';
import { formatNotional, formatPercent, pairLabel } from '../domain/format';
import { PROVIDERS, providerById, type Provider } from '../data/providers';
import { ProviderContext, type ProviderSettings } from '../data/providers/types';
import { isAbort, MarketError } from '../data/http';

interface PickerProps {
  current: Instrument;
  settings: ProviderSettings;
  recents: Instrument[];
  onPick: (instrument: Instrument) => void;
  onClose: () => void;
  onOpenSettings: () => void;
  /** Dialog name, when the pick is for something other than the chart. */
  title?: string;
  /** Extra content above the key hints, such as what is already picked. */
  footer?: ReactNode;
}

type ListState = { status: 'idle' | 'loading' | 'ready' | 'error'; items: Instrument[]; error?: string };

/** One listing request per source per visit; the lists are large and change slowly. */
const listings = new Map<ProviderId, Promise<Instrument[]>>();

function needsSetup(provider: Provider, settings: ProviderSettings): string | undefined {
  if (provider.requires === 'proxy' && !settings.proxyTemplate.trim()) return 'Needs a CORS proxy';
  if (provider.requires === 'apiKey' && !settings.twelveDataKey.trim()) return 'Needs a free API key';
  return undefined;
}

function score(item: Instrument, query: string): number {
  const q = query.toUpperCase();
  const symbol = item.symbol.toUpperCase();
  const base = item.base.toUpperCase();
  if (base === q || symbol === q) return 0;
  if (symbol.startsWith(q) || base.startsWith(q)) return 1;
  if (symbol.includes(q)) return 2;
  if (item.name.toUpperCase().includes(q)) return 3;
  return 9;
}


const CLASS_LABEL: Record<string, string> = { crypto: 'Crypto', stock: 'Stock', etf: 'ETF', index: 'Index', fx: 'FX', future: 'Future', fund: 'Fund', other: '' };

export function InstrumentPicker({ current, settings, recents, onPick, onClose, onOpenSettings, title, footer }: PickerProps) {
  const [providerId, setProviderId] = useState<ProviderId>(current.provider);
  const [query, setQuery] = useState('');
  const [list, setList] = useState<ListState>({ status: 'idle', items: [] });
  const [active, setActive] = useState(0);
  const [reload, setReload] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const provider = providerById(providerId)!;
  const setup = needsSetup(provider, settings);
  const remoteSearch = Boolean(provider.searchInstruments);
  const { proxyTemplate, twelveDataKey } = settings;

  useEffect(() => {
    inputRef.current?.focus();
  }, [providerId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Listing (Binance, Bybit …) or server-side search (Yahoo, Twelve Data).
  useEffect(() => {
    const controller = new AbortController();
    const ctx = new ProviderContext({ proxyTemplate, twelveDataKey }, provider);
    const trimmed = query.trim();

    if (remoteSearch) {
      if (!trimmed || (provider.requires === 'proxy' && !proxyTemplate.trim())) {
        setList({ status: 'idle', items: [] });
        return () => controller.abort();
      }
      setList((previous) => ({ status: 'loading', items: previous.items }));
      const timer = setTimeout(() => {
        provider.searchInstruments!(ctx, trimmed, controller.signal)
          .then((items) => setList({ status: 'ready', items }))
          .catch((error) => {
            if (isAbort(error)) return;
            setList({ status: 'error', items: [], error: error instanceof MarketError ? error.message : 'Search failed.' });
          });
      }, 300);
      return () => {
        clearTimeout(timer);
        controller.abort();
      };
    }

    if (!provider.listInstruments) return () => controller.abort();
    let promise = listings.get(provider.id);
    if (!promise) {
      promise = provider.listInstruments(ctx);
      listings.set(provider.id, promise);
      promise.catch(() => listings.delete(provider.id));
    }
    setList((previous) => (previous.status === 'ready' && previous.items[0]?.provider === provider.id ? previous : { status: 'loading', items: [] }));
    promise
      .then((items) => !controller.signal.aborted && setList({ status: 'ready', items }))
      .catch((error) => !controller.signal.aborted && setList({ status: 'error', items: [], error: error instanceof MarketError ? error.message : 'Could not load the market list.' }));
    return () => controller.abort();
    // query only matters for remote search
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, remoteSearch ? query : '', proxyTemplate, twelveDataKey, reload]);

  const results = useMemo(() => {
    const trimmed = query.trim();
    if (remoteSearch) return trimmed ? list.items : provider.featured;
    const source = list.items.length ? list.items : provider.featured;
    if (!trimmed) {
      const featured = provider.featured.map((item) => source.find((row) => row.symbol === item.symbol) ?? item);
      const rest = [...source].filter((row) => !featured.some((item) => item.symbol === row.symbol))
        .sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));
      return [...featured, ...rest].slice(0, 80);
    }
    return source
      .map((item) => ({ item, rank: score(item, trimmed) }))
      .filter((entry) => entry.rank < 9)
      // Volumes are in each pair's own quote currency, so the current market's quote wins a tie.
      .sort((a, b) => a.rank - b.rank
        || Number(b.item.quote === current.quote) - Number(a.item.quote === current.quote)
        || (b.item.volume24h ?? 0) - (a.item.volume24h ?? 0))
      .slice(0, 80)
      .map((entry) => entry.item);
  }, [list.items, provider, query, remoteSearch, current.quote]);

  const typed = query.trim().toUpperCase();
  const offerTyped = typed.length >= 1 && !results.some((item) => item.symbol.toUpperCase() === typed);
  const rows: Instrument[] = useMemo(
    () => (offerTyped ? [...results, provider.fromSymbol(typed)] : results),
    [offerTyped, results, provider, typed],
  );

  useEffect(() => setActive(0), [query, providerId]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(rows.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter' && rows[active]) {
      event.preventDefault();
      onPick(rows[active]);
    }
  };

  const recentRows = query.trim() ? [] : recents.filter((item) => providerById(item.provider));

  return (
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="picker" role="dialog" aria-modal="true" aria-label={title ?? 'Choose a market'}>
        <nav className="picker-sources" aria-label="Data source">
          <p className="picker-caption">Source</p>
          {PROVIDERS.map((item) => {
            const missing = needsSetup(item, settings);
            return (
              <button key={item.id} type="button" className={item.id === providerId ? 'source on' : 'source'} onClick={() => { setProviderId(item.id); setQuery(''); }}>
                <span className="source-name">{item.label}</span>
                <span className="source-kind">{item.assetClasses.includes('stock') ? 'Stocks · indices' : 'Crypto'}</span>
                {missing && <span className="source-flag">{missing}</span>}
              </button>
            );
          })}
        </nav>

        <section className="picker-main">
          <div className="picker-search">
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={title ? `${title}: search ${provider.label}…` : remoteSearch ? `Search ${provider.label} — company, ticker, index…` : `Filter ${provider.label} markets — ${provider.featured.slice(0, 2).map((item) => item.base).join(', ')}…`}
              aria-label="Search markets"
              aria-controls="picker-results"
              spellCheck={false}
              autoComplete="off"
            />
            <kbd>Esc</kbd>
          </div>
          <p className="picker-blurb">{provider.blurb}</p>

          {setup && (
            <div className="picker-setup">
              <p>
                {provider.requires === 'proxy'
                  ? `${provider.label} blocks requests that come straight from a web page. A tiny proxy you control fixes that; the repo has a ready one.`
                  : `${provider.label} needs a free API key (twelvedata.com). It stays in this browser only.`}
              </p>
              <button type="button" className="button" onClick={onOpenSettings}>Set up {provider.label}</button>
            </div>
          )}

          <div className="picker-results" id="picker-results" role="listbox" ref={listRef}>
            {recentRows.length > 0 && (
              <>
                <p className="picker-caption">Recent</p>
                <div className="recent-row">
                  {recentRows.map((item) => (
                    <button key={`${item.provider}:${item.symbol}`} type="button" className="recent" onClick={() => onPick(item)}>
                      {pairLabel(item)} <span>{providerById(item.provider)?.label}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            <p className="picker-caption">
              {query.trim() ? 'Matches' : remoteSearch ? 'Popular' : 'Markets by 24h turnover'}
              {list.status === 'loading' && <span className="inline-spinner" aria-label="Loading" />}
            </p>

            {list.status === 'error' && (
              <div className="picker-note">
                <p>{list.error} {remoteSearch ? '' : 'Showing the popular pairs only.'}</p>
                <button type="button" className="text-button" onClick={() => { listings.delete(provider.id); setReload((value) => value + 1); }}>Try again</button>
              </div>
            )}

            {rows.map((item, index) => {
              const isTyped = offerTyped && index === rows.length - 1;
              const selected = item.provider === current.provider && item.symbol === current.symbol;
              return (
                <button
                  key={`${item.symbol}:${index}`}
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  data-index={index}
                  className={`result${index === active ? ' active' : ''}${selected ? ' current' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => onPick(item)}
                >
                  {isTyped ? (
                    <span className="result-main"><b>Open “{item.symbol}”</b><small>Use this symbol on {provider.label} as typed</small></span>
                  ) : (
                    <>
                      <span className="result-main">
                        <b>{pairLabel(item)}</b>
                        <small>{[item.name !== item.base ? item.name : '', CLASS_LABEL[item.assetClass], item.exchange !== provider.label ? item.exchange : ''].filter(Boolean).join(' · ')}</small>
                      </span>
                      <span className="result-num">{item.volume24h ? formatNotional(item.volume24h, item.quote) : ''}</span>
                      <span className={`result-num ${item.change24h === undefined ? '' : item.change24h >= 0 ? 'up' : 'down'}`}>{item.change24h === undefined ? '' : formatPercent(item.change24h)}</span>
                    </>
                  )}
                </button>
              );
            })}

            {list.status === 'ready' && query.trim() && results.length === 0 && (
              <p className="picker-empty">Nothing on {provider.label} matches “{query.trim()}”. Another source may list it.</p>
            )}
            {remoteSearch && !query.trim() && !setup && <p className="picker-empty">Type a name or ticker to search everything {provider.label} covers.</p>}
          </div>
          {footer && <div className="picker-extra">{footer}</div>}
          <footer className="picker-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>/</kbd> opens this anywhere</span></footer>
        </section>
      </div>
    </div>
  );
}
