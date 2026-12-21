import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Instrument } from '../../domain/types';
import type { ProviderSettings } from '../../data/providers/types';
import { flowBursts, type Burst, type Impact } from '../../domain/impact';
import { dayKey, formatClock, formatDateTime, formatDuration, formatNotional, formatPercent, pairLabel, type TimeZoneMode } from '../../domain/format';
import { sourceFits } from '../../data/news';
import { useNews, type ScoredEvent, type ScoredHeadline } from '../../hooks/useNews';
import { addEvent, addSource, allSources, newsFocus, newsPrefs, refreshNews, removeEvent, removeSource, toggleSource, type FeedState } from '../../state/news';
import { useStore } from '../../state/store';
import { activePaneView, revealTime, runtimes, workspace } from '../../state/workspace';
import { Icon } from '../Icon';

interface NewsPanelProps {
  settings: ProviderSettings;
  timeZone: TimeZoneMode;
  onOpenSettings?: () => void;
}

const HORIZONS = [
  { minutes: 15, label: '15m' },
  { minutes: 60, label: '1h' },
  { minutes: 240, label: '4h' },
  { minutes: 1440, label: '1d' },
];

const VERDICT_LABEL: Record<Impact['verdict'], string> = { moved: 'Moved', stirred: 'Stirred', quiet: 'Quiet', pending: 'Too soon' };

function when(time: number, mode: TimeZoneMode): string {
  return dayKey(time, mode) === dayKey(Date.now(), mode) ? formatClock(time, mode) : formatDateTime(time, mode);
}

function until(ms: number): string {
  return ms < 60_000 ? 'in under a minute' : `in ${formatDuration(ms)}`;
}

function flowText(flow: number): string {
  if (!Number.isFinite(flow)) return 'flow from nothing';
  return `${flow >= 10 ? Math.round(flow) : flow.toFixed(1)}× flow`;
}

function ImpactLine({ impact, waiting, outside }: { impact?: Impact; waiting?: boolean; outside?: string }) {
  if (!impact) return <span className="impact-none">{waiting ? 'Waiting for the next candles' : outside ?? 'Outside this chart’s window'}</span>;
  return (
    <span className={`impact verdict-${impact.verdict}`}>
      <b className={impact.move >= 0 ? 'up' : 'down'}>{formatPercent(impact.move)}</b>
      <span title="Dollars traded after the moment, against the same span before it">{flowText(impact.flow)}</span>
      <span className="impact-tag" title={impact.rank !== undefined ? `Bigger than ${Math.round(impact.rank * 100)}% of this market's ordinary moves over the same span` : undefined}>
        {VERDICT_LABEL[impact.verdict]}
      </span>
    </span>
  );
}

/** The picked row is marked and scrolled into view, also when it was picked on the chart. */
function useSelectedRow(selected: boolean) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);
  return ref;
}

function SelectableRow({ selected, className, children }: { selected: boolean; className: string; children: ReactNode }) {
  const ref = useSelectedRow(selected);
  return <li ref={ref} className={`${className}${selected ? ' is-selected' : ''}`}>{children}</li>;
}

function HeadlineRow({ item, timeZone, selected, onShow }: { item: ScoredHeadline; timeZone: TimeZoneMode; selected: boolean; onShow: () => void }) {
  const ref = useSelectedRow(selected);
  return (
    <li ref={ref} className={`news-row${item.names ? ' names' : ''}${selected ? ' is-selected' : ''}`}>
      <button type="button" className="news-main" onClick={onShow} title="Show this moment on the chart" disabled={!item.impact} aria-current={selected || undefined}>
        <span className="news-meta">{when(item.time, timeZone)} · {item.source}</span>
        <span className="news-title">{item.title}</span>
      </button>
      <div className="news-foot">
        <ImpactLine impact={item.impact} waiting={item.waiting} />
        {item.link && <a className="news-link" href={item.link} target="_blank" rel="noopener noreferrer" title="Read the article">Read</a>}
      </div>
    </li>
  );
}

/** Headlines, the person's own events and bursts of trading, each with how the market answered. */
export default function NewsPanel({ settings, timeZone, onOpenSettings }: NewsPanelProps) {
  const ws = useStore(workspace);
  const view = activePaneView(ws);
  const runtime = useStore(runtimes, (all) => all[view.id]);
  const instrument = runtime?.instrument ?? view.instrument;
  const allBars = useMemo(() => runtime?.bars ?? [], [runtime?.bars]);
  const { key, feed, prefs, headlines, events, bars: closed } = useNews(instrument, allBars);
  const [tab, setTab] = useState<'headlines' | 'events' | 'bursts'>('headlines');
  const [showSources, setShowSources] = useState(false);

  // Read the feeds when a market is first shown here, and again every five minutes while open.
  useEffect(() => {
    const stale = !feed?.at || Date.now() - feed.at > 5 * 60_000;
    if (stale && !feed?.loading) void refreshNews(instrument, settings);
    const timer = setInterval(() => void refreshNews(instrument, settings), 5 * 60_000);
    return () => clearInterval(timer);
  }, [key, settings.proxyTemplate]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = prefs.onlyMentions ? headlines.filter((item) => item.names) : headlines;
  const bursts = useMemo(() => flowBursts(closed), [closed]);
  const minutesPerCandle = useMemo(() => {
    const sorted = closed.map((bar) => bar.minuteCount).sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  }, [closed]);

  const focus = useStore(newsFocus);
  const show = (id: string, time: number) => {
    newsFocus.set({ id, time });
    revealTime(time, view.id);
  };
  // A pick on the chart opens the list it belongs to.
  useEffect(() => {
    if (!focus) return;
    if (focus.id.startsWith('news:evt:')) setTab('events');
    else if (focus.id.startsWith('burst:')) setTab('bursts');
    else if (focus.id.startsWith('news:')) setTab('headlines');
  }, [focus]);
  const horizonLabel = HORIZONS.find((item) => item.minutes === prefs.horizon)?.label ?? '1h';

  return (
    <div className="ticket news">
      <div className="news-head">
        <div>
          <b>{pairLabel(instrument)}</b>
          <span>How the market answered</span>
        </div>
        <div className="segmented mini" role="group" aria-label="Reaction window">
          {HORIZONS.map((item) => (
            <button key={item.minutes} type="button" className={prefs.horizon === item.minutes ? 'on' : ''} onClick={() => newsPrefs.patch({ horizon: item.minutes })} title={`Measure the ${item.label} after each moment`}>
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="news-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'headlines'} className={tab === 'headlines' ? 'on' : ''} onClick={() => setTab('headlines')}>Headlines <i>{shown.length}</i></button>
        <button type="button" role="tab" aria-selected={tab === 'events'} className={tab === 'events' ? 'on' : ''} onClick={() => setTab('events')}>Your events <i>{events.length}</i></button>
        <button type="button" role="tab" aria-selected={tab === 'bursts'} className={tab === 'bursts' ? 'on' : ''} onClick={() => setTab('bursts')}>Bursts <i>{bursts.length}</i></button>
      </div>

      {tab === 'headlines' && (
        <HeadlinesView
          instrument={instrument}
          settings={settings}
          timeZone={timeZone}
          items={shown}
          feed={feed}
          showSources={showSources}
          onToggleSources={() => setShowSources((value) => !value)}
          selected={focus?.id}
          onShow={show}
          onOpenSettings={onOpenSettings}
        />
      )}
      {tab === 'events' && <EventsView instrument={instrument} marketKey={key} timeZone={timeZone} events={events} selected={focus?.id} onShow={show} />}
      {tab === 'bursts' && <BurstsView bursts={bursts} headlines={headlines} events={events} minutesPerCandle={minutesPerCandle} timeZone={timeZone} selected={focus?.id} onShow={show} />}

      <p className="news-note">
        Measured on this chart’s candles: the price move in the {horizonLabel} after each moment, and dollars traded in that time against
        the same time before. “Moved” means a bigger {horizonLabel} move than 19 in 20 ordinary ones on this chart, or a large move
        with money rushing in. “Stirred” is about the top one in five.
      </p>
    </div>
  );
}

interface HeadlinesViewProps {
  instrument: Instrument;
  settings: ProviderSettings;
  timeZone: TimeZoneMode;
  items: ScoredHeadline[];
  feed?: FeedState;
  showSources: boolean;
  onToggleSources: () => void;
  selected?: string;
  onShow: (id: string, time: number) => void;
  onOpenSettings?: () => void;
}

function HeadlinesView({ instrument, settings, timeZone, items, feed, showSources, onToggleSources, selected, onShow, onOpenSettings }: HeadlinesViewProps) {
  const prefs = useStore(newsPrefs);
  const loading = feed?.loading ?? false;
  const errors = feed?.errors ?? [];
  const needProxy = errors.filter((error) => error.needsProxy);
  const refused = errors.filter((error) => !error.needsProxy && error.message.startsWith('Your proxy refused'));
  const otherErrors = errors.filter((error) => !error.needsProxy && !refused.includes(error));
  return (
    <>
      <div className="news-bar">
        <button type="button" className="button ghost mini" onClick={() => void refreshNews(instrument, settings)} disabled={loading}>
          {loading ? 'Reading…' : 'Refresh'}
        </button>
        <label className="check">
          <input type="checkbox" checked={prefs.onlyMentions} onChange={(event) => newsPrefs.patch({ onlyMentions: event.target.checked })} />
          Naming {instrument.base}
        </label>
        <label className="check">
          <input type="checkbox" checked={prefs.onChart} onChange={(event) => newsPrefs.patch({ onChart: event.target.checked })} />
          On chart
        </label>
        <button type="button" className="link" onClick={onToggleSources}>{showSources ? 'Hide sources' : 'Sources'}</button>
      </div>
      {showSources && <SourcesView instrument={instrument} />}
      {needProxy.length > 0 && (
        <div className="news-warn">
          <b>{needProxy.map((error) => error.source).join(', ')} {needProxy.length === 1 ? "doesn't" : "don't"} let browsers read {needProxy.length === 1 ? 'it' : 'them'} directly.</b>
          <span>A free CORS proxy fixes that: the repo has a two-minute Cloudflare worker for it. Your events and bursts work without one.</span>
          {onOpenSettings && <button type="button" className="button ghost mini" onClick={onOpenSettings}>Open settings</button>}
        </div>
      )}
      {refused.length > 0 && (
        <div className="news-warn soft">
          <b>Your proxy refused {refused.map((error) => error.source).join(', ')}.</b>
          <span>If it is the DollarBars worker, redeploy it from proxy/cloudflare-worker.js. For feeds you added, list their hosts in the worker’s FEED_HOSTS setting.</span>
        </div>
      )}
      {otherErrors.map((error) => (
        <div key={error.source} className="news-warn soft"><b>{error.source}</b><span>{error.message}</span></div>
      ))}
      {items.length === 0 ? (
        <p className="alert-empty">{loading ? 'Reading the feeds…' : feed?.at ? 'No headlines to show for this market.' : ''}</p>
      ) : (
        <ul className="news-list">
          {items.map((item) => <HeadlineRow key={item.id} item={item} timeZone={timeZone} selected={selected === `news:${item.id}`} onShow={() => onShow(`news:${item.id}`, item.time)} />)}
        </ul>
      )}
    </>
  );
}

function SourcesView({ instrument }: { instrument: Instrument }) {
  const prefs = useStore(newsPrefs);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string>();
  const add = () => {
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('protocol');
    } catch {
      setError('Enter the full address of an RSS or Atom feed.');
      return;
    }
    addSource(name, url, instrument.assetClass === 'crypto' ? 'crypto' : 'stocks');
    setName('');
    setUrl('');
    setError(undefined);
  };
  return (
    <div className="news-sources">
      {allSources(prefs).map((source) => (
        <div key={source.id} className="news-source">
          <label className="check">
            <input type="checkbox" checked={!prefs.off.includes(source.id)} onChange={(event) => toggleSource(source.id, event.target.checked)} />
            {source.name}
          </label>
          <span className="muted">{sourceFits(source, instrument) ? (source.scope === 'any' ? 'Any market' : source.scope === 'crypto' ? 'Crypto' : 'Stocks') : 'Not for this market'}</span>
          {!source.builtin && (
            <button type="button" className="icon-button" onClick={() => removeSource(source.id)} title={`Remove ${source.name}`} aria-label={`Remove ${source.name}`}><Icon name="trash" /></button>
          )}
        </div>
      ))}
      <div className="news-add">
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name" aria-label="Feed name" />
        <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…/feed.xml" aria-label="Feed address" />
        <button type="button" className="button ghost mini" onClick={add}>Add feed</button>
      </div>
      {error && <p className="ticket-error" role="alert">{error}</p>}
    </div>
  );
}

function toLocalInput(time: number): string {
  const date = new Date(time - new Date(time).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

function EventsView({ instrument, marketKey, timeZone, events, selected, onShow }: { instrument: Instrument; marketKey: string; timeZone: TimeZoneMode; events: ScoredEvent[]; selected?: string; onShow: (id: string, time: number) => void }) {
  const [title, setTitle] = useState('');
  const [time, setTime] = useState(() => toLocalInput(Math.ceil(Date.now() / 3_600_000) * 3_600_000));
  const [everywhere, setEverywhere] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const add = () => {
    const at = new Date(time).getTime();
    if (!title.trim()) return setError('Give the event a name.');
    if (!Number.isFinite(at)) return setError('Pick a date and time.');
    addEvent({ key: everywhere ? '' : marketKey, title: title.trim(), time: at, note: note.trim() });
    setTitle('');
    setNote('');
    setError(undefined);
    setNow(Date.now());
  };

  const upcoming = events.filter((event) => event.time > now);
  const past = events.filter((event) => event.time <= now).reverse();

  return (
    <>
      <div className="event-form">
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Fed decision, earnings, token unlock…" aria-label="Event name" onKeyDown={(event) => event.key === 'Enter' && add()} />
        <div className="event-form-row">
          <input type="datetime-local" value={time} onChange={(event) => setTime(event.target.value)} aria-label="When" />
          <label className="check">
            <input type="checkbox" checked={everywhere} onChange={(event) => setEverywhere(event.target.checked)} />
            All markets
          </label>
        </div>
        <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="What you expect (optional)" aria-label="What you expect" />
        {error && <p className="ticket-error" role="alert">{error}</p>}
        <button type="button" className="button ticket-go" onClick={add}>Add event{everywhere ? '' : ` for ${instrument.base}`}</button>
      </div>
      {upcoming.length > 0 && <h4 className="news-h">Coming up</h4>}
      <ul className="news-list">
        {upcoming.map((event) => (
          <li key={event.id} className="news-row event">
            <div className="news-main static">
              <span className="news-meta">{when(event.time, timeZone)} · {until(event.time - now)}{event.key === '' ? ' · all markets' : ''}</span>
              <span className="news-title">{event.title}</span>
              {event.note && <span className="news-sub">{event.note}</span>}
            </div>
            <div className="news-foot">
              <span className="impact-none">You’ll get a notice when it starts.</span>
              <button type="button" className="icon-button" onClick={() => removeEvent(event.id)} title="Remove event" aria-label={`Remove ${event.title}`}><Icon name="trash" /></button>
            </div>
          </li>
        ))}
      </ul>
      {past.length > 0 && <h4 className="news-h">How they went</h4>}
      <ul className="news-list">
        {past.map((event) => (
          <SelectableRow key={event.id} className="news-row event" selected={selected === `news:evt:${event.id}`}>
            <button type="button" className="news-main" onClick={() => onShow(`news:evt:${event.id}`, event.time)} disabled={!event.impact} title="Show this moment on the chart" aria-current={selected === `news:evt:${event.id}` || undefined}>
              <span className="news-meta">{when(event.time, timeZone)}{event.key === '' ? ' · all markets' : ''}</span>
              <span className="news-title">{event.title}</span>
              {event.note && <span className="news-sub">You expected: {event.note}</span>}
            </button>
            <div className="news-foot">
              <ImpactLine impact={event.impact} waiting={event.waiting} outside="Before this chart’s window" />
              <button type="button" className="icon-button" onClick={() => removeEvent(event.id)} title="Remove event" aria-label={`Remove ${event.title}`}><Icon name="trash" /></button>
            </div>
          </SelectableRow>
        ))}
      </ul>
      {events.length === 0 && <p className="alert-empty">Note what you expect to move the market. When the time comes you get a notice, and afterwards its measured effect.</p>}
    </>
  );
}

function BurstsView({ bursts, headlines, events, minutesPerCandle, timeZone, selected, onShow }: {
  bursts: Burst[];
  headlines: ScoredHeadline[];
  events: ScoredEvent[];
  minutesPerCandle: number;
  timeZone: TimeZoneMode;
  selected?: string;
  onShow: (id: string, time: number) => void;
}) {
  const usual = minutesPerCandle ? formatDuration(minutesPerCandle * 60_000) : '';
  const near = (burst: Burst) => {
    const from = burst.startTime - 45 * 60_000;
    const to = burst.endTime + 10 * 60_000;
    return events.find((event) => event.time >= from && event.time <= to)?.title
      ?? headlines.find((item) => item.time >= from && item.time <= to && item.names)?.title
      ?? headlines.find((item) => item.time >= from && item.time <= to)?.title;
  };
  if (!bursts.length) {
    return <p className="alert-empty">No bursts in this window: no candle filled three times faster than the usual {usual}.</p>;
  }
  return (
    <>
      <p className="news-lead">Moments when candles filled at least three times faster than the usual {usual}: money rushing in. A burst with no headline nearby is worth a look.</p>
      <ul className="news-list">
        {bursts.map((burst) => {
          const cause = near(burst);
          return (
            <SelectableRow key={burst.startTime} className={`news-row burst${cause ? '' : ' unexplained'}`} selected={selected === `burst:${burst.startTime}`}>
              <button type="button" className="news-main" onClick={() => onShow(`burst:${burst.startTime}`, burst.startTime)} title="Show this moment on the chart" aria-current={selected === `burst:${burst.startTime}` || undefined}>
                <span className="news-meta">{when(burst.startTime, timeZone)} · {burst.candles} {burst.candles === 1 ? 'candle' : 'candles'} in {formatDuration(burst.minutes * 60_000)}</span>
                <span className="news-title">{cause ?? 'No headline nearby'}</span>
              </button>
              <div className="news-foot">
                <span className="impact">
                  <b className={burst.move >= 0 ? 'up' : 'down'}>{formatPercent(burst.move)}</b>
                  <span>{burst.speed >= 10 ? Math.round(burst.speed) : burst.speed.toFixed(1)}× faster</span>
                  <span>{formatNotional(burst.traded)}</span>
                </span>
              </div>
            </SelectableRow>
          );
        })}
      </ul>
    </>
  );
}
