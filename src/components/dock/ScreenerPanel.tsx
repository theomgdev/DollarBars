import { useEffect, useMemo, useState } from 'react';
import type { Instrument } from '../../domain/types';
import type { ProviderSettings } from '../../data/providers/types';
import { signalText, type FlowRead } from '../../domain/flow';
import { formatNotional, formatPercent, formatPrice, relativeAge } from '../../domain/format';
import { quoteKey } from '../../data/priceHub';
import { runScreen, screen, screenerPrefs, stopScreen, topMarkets, type ScreenRow } from '../../state/screener';
import { useStore } from '../../state/store';
import { activeList, isWatched, toggleWatch, watchlists } from '../../state/watchlist';
import { activePaneView, workspace } from '../../state/workspace';
import { Icon } from '../Icon';

interface ScreenerPanelProps {
  settings: ProviderSettings;
  onOpenMarket: (instrument: Instrument) => void;
}

const SORTS = [
  { id: 'pace', label: 'Flow', hint: 'Last hour’s dollars against a normal hour' },
  { id: 'pace15', label: 'Speeding', hint: 'Last 15 minutes against a normal hour' },
  { id: 'move1h', label: '1h', hint: 'Price move over the last hour' },
  { id: 'move24h', label: '24h', hint: 'Price move over the last day' },
  { id: 'traded24h', label: '$', hint: 'Dollars traded in the last day' },
  { id: 'bought1h', label: 'Buyers', hint: 'Most one-sided last hour first: share bought by takers furthest from half (Binance)' },
] as const;

function pace(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)}×`;
}

/** Dollars per hour over two days; the newest hour is the bright one, the dashed line a normal hour. */
function FlowSpark({ read }: { read: FlowRead }) {
  const width = 96;
  const height = 22;
  const max = Math.max(...read.hourly, read.usualHour, 1);
  const step = width / read.hourly.length;
  const usualY = height - (read.usualHour / max) * height;
  return (
    <svg className="flow-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {read.hourly.map((value, index) => {
        const h = Math.max(value > 0 ? 1 : 0, (value / max) * height);
        const last = index === read.hourly.length - 1;
        return <rect key={index} x={index * step} y={height - h} width={Math.max(1, step - 0.6)} height={h} className={last ? 'now' : undefined} />;
      })}
      <line x1="0" x2={width} y1={usualY} y2={usualY} />
    </svg>
  );
}

function Row({ row, active, onOpen }: { row: ScreenRow; active: boolean; onOpen: () => void }) {
  const read = row.read;
  const watched = isWatched(row.instrument, watchlists.get());
  const signal = read ? signalText(read) : undefined;
  return (
    <li className={`screen-row${active ? ' on' : ''}${read ? ` signal-${read.signal}` : ''}`}>
      <button type="button" className="screen-main" onClick={onOpen} title={`Open ${row.instrument.base} on the chart`}>
        <span className="screen-name">
          <b>{row.instrument.base}</b>
          <i>{row.instrument.quote}</i>
        </span>
        {read ? (
          <>
            <span className="screen-price">{formatPrice(read.last)}</span>
            <span className={`screen-move ${read.move1h >= 0 ? 'up' : 'down'}`} title="Last hour">{formatPercent(read.move1h)}</span>
            <span className="screen-pace" title="Last hour’s dollars against a normal hour">{pace(read.pace)}</span>
            <FlowSpark read={read} />
            <span className="screen-signal" title={signal?.hint}>{signal?.label}</span>
            <span className="screen-sub">
              {pace(read.pace15)} last 15 min · {formatPercent(read.move24h)} 24h · {formatNotional(read.traded24h)}
              {read.bought1h !== undefined && <> · <span title="Share of the last hour’s money bought by takers">{Math.round(read.bought1h * 100)}% bought 1h</span></>}
            </span>
          </>
        ) : (
          <span className="screen-wait">{row.status === 'error' ? row.error : row.status === 'loading' ? 'Reading two days of trades…' : 'Waiting'}</span>
        )}
      </button>
      <button type="button" className={`icon-button${watched ? ' accent' : ''}`} onClick={() => toggleWatch(row.instrument)} title={watched ? 'Remove from watchlist' : 'Add to watchlist'} aria-label={watched ? `Remove ${row.instrument.base} from watchlist` : `Add ${row.instrument.base} to watchlist`}>
        <Icon name="star" />
      </button>
    </li>
  );
}

/** Which markets money is moving into right now, read from two days of minute turnover. */
export default function ScreenerPanel({ settings, onOpenMarket }: ScreenerPanelProps) {
  const prefs = useStore(screenerPrefs);
  const state = useStore(screen);
  const lists = useStore(watchlists);
  const current = useStore(workspace, (ws) => quoteKey(activePaneView(ws).instrument));
  const [onlyUnusual, setOnlyUnusual] = useState(false);
  const [listError, setListError] = useState<string>();
  const watchItems = activeList(lists).items;
  const watchKey = watchItems.map(quoteKey).join(',');

  const scan = async () => {
    setListError(undefined);
    let markets = watchItems;
    if (prefs.universe === 'top') {
      try {
        markets = await topMarkets(settings, prefs.topCount);
      } catch (error) {
        setListError(error instanceof Error ? error.message : String(error));
        return;
      }
    }
    await runScreen(markets, settings);
  };

  // Scan when opened or when the universe changes, then every three minutes while open.
  useEffect(() => {
    void scan();
    const timer = setInterval(() => void scan(), 3 * 60_000);
    return () => {
      clearInterval(timer);
      stopScreen();
    };
  }, [prefs.universe, prefs.topCount, prefs.universe === 'watchlist' ? watchKey : '', settings.proxyTemplate]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const list = state.order.map((key) => state.rows[key]).filter(Boolean);
    const value = (row: ScreenRow) => {
      const read = row.read;
      if (!read) return -Infinity;
      if (prefs.sort === 'move1h') return Math.abs(read.move1h);
      if (prefs.sort === 'move24h') return Math.abs(read.move24h);
      if (prefs.sort === 'bought1h') return read.bought1h === undefined ? -Infinity : Math.abs(read.bought1h - 0.5);
      return read[prefs.sort];
    };
    const sorted = [...list].sort((a, b) => value(b) - value(a));
    return onlyUnusual ? sorted.filter((row) => row.read && !['normal', 'asleep', 'closed'].includes(row.read.signal)) : sorted;
  }, [state, prefs.sort, onlyUnusual]);

  const done = state.order.filter((key) => state.rows[key]?.status === 'ready' || state.rows[key]?.status === 'error').length;

  return (
    <div className="ticket screener">
      <div className="screen-head">
        <div className="segmented mini" role="group" aria-label="Markets to scan">
          <button type="button" className={prefs.universe === 'watchlist' ? 'on' : ''} onClick={() => screenerPrefs.patch({ universe: 'watchlist' })}>Watchlist</button>
          <button type="button" className={prefs.universe === 'top' ? 'on' : ''} onClick={() => screenerPrefs.patch({ universe: 'top' })} title="The busiest Binance USDT markets by 24-hour turnover">Top {prefs.topCount} crypto</button>
        </div>
        <button type="button" className="button ghost mini" onClick={() => (state.running ? stopScreen() : void scan())}>
          {state.running ? `Stop (${done}/${state.order.length})` : 'Rescan'}
        </button>
      </div>
      <div className="screen-sort">
        <span>Sort</span>
        <div className="segmented mini" role="group" aria-label="Sort by">
          {SORTS.map((item) => (
            <button key={item.id} type="button" className={prefs.sort === item.id ? 'on' : ''} title={item.hint} onClick={() => screenerPrefs.patch({ sort: item.id })}>{item.label}</button>
          ))}
        </div>
        <label className="check" title="Hide markets that look normal, asleep or closed">
          <input type="checkbox" checked={onlyUnusual} onChange={(event) => setOnlyUnusual(event.target.checked)} /> Unusual
        </label>
      </div>
      {listError && <div className="news-warn"><b>Couldn’t get the market list.</b><span>{listError}</span></div>}
      {rows.length ? (
        <ul className="screen-list">
          {rows.map((row) => (
            <Row key={quoteKey(row.instrument)} row={row} active={quoteKey(row.instrument) === current} onOpen={() => onOpenMarket(row.instrument)} />
          ))}
        </ul>
      ) : (
        <p className="alert-empty">{onlyUnusual && state.order.length ? 'Nothing unusual right now. Every market trades within its normal range.' : prefs.universe === 'watchlist' && !watchItems.length ? 'Your watchlist is empty.' : 'Reading…'}</p>
      )}
      <p className="news-note">
        Flow compares the last hour’s dollars with this market’s normal hour over two days: the same thing that makes a dollar candle fill faster.
        Absorbing means heavy trading while the price barely moves; on Binance it names the side that kept pushing.{state.at ? ` Read ${relativeAge(Date.now() - state.at)}.` : ''}
      </p>
    </div>
  );
}
