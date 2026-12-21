import type { Instrument } from '../domain/types';
import type { ProviderSettings } from '../data/providers/types';
import { BUILTIN_SOURCES, loadSource, sourceFits, type Headline, type NewsSource } from '../data/news';
import { quoteKey } from '../data/priceHub';
import { MarketError } from '../data/http';
import { createStore, persistentStore, uid } from './store';
import { announce } from './alerts';

/** Something the person expects to move a market: a rate decision, earnings, an unlock. */
export interface MarketEvent {
  id: string;
  /** quoteKey of one market, or '' for every market. */
  key: string;
  title: string;
  time: number;
  note: string;
  created: number;
  /** Already announced when its time came. */
  told?: boolean;
}

interface NewsPrefs {
  custom: NewsSource[];
  off: string[];
  events: MarketEvent[];
  /** Minutes after a headline that count as its reaction. */
  horizon: number;
  onChart: boolean;
  /** Show only headlines that name the market on screen. */
  onlyMentions: boolean;
}

const KEY = 'dollarbars:news:v1';

function sanitize(state: NewsPrefs): NewsPrefs {
  return {
    custom: Array.isArray(state.custom) ? state.custom.filter((item) => item && typeof item.url === 'string' && /^https?:\/\//.test(item.url)) : [],
    off: Array.isArray(state.off) ? state.off.filter((item) => typeof item === 'string') : [],
    events: Array.isArray(state.events) ? state.events.filter((item) => item && Number.isFinite(item.time) && typeof item.title === 'string') : [],
    horizon: [15, 60, 240, 1440].includes(state.horizon) ? state.horizon : 60,
    onChart: state.onChart !== false,
    onlyMentions: state.onlyMentions === true,
  };
}

export const newsPrefs = persistentStore<NewsPrefs>(KEY, { custom: [], off: [], events: [], horizon: 60, onChart: true, onlyMentions: false }, sanitize, { sync: true });


export function allSources(prefs: NewsPrefs = newsPrefs.get()): NewsSource[] {
  return [...BUILTIN_SOURCES, ...prefs.custom];
}

export function toggleSource(id: string, on: boolean): void {
  newsPrefs.patch((state) => ({ off: on ? state.off.filter((item) => item !== id) : [...new Set([...state.off, id])] }));
}

export function addSource(name: string, url: string, scope: NewsSource['scope']): NewsSource {
  const source: NewsSource = { id: uid('feed'), name: name.trim() || new URL(url).hostname, kind: 'rss', url: url.trim(), scope };
  newsPrefs.patch((state) => ({ custom: [...state.custom, source] }));
  return source;
}

export function removeSource(id: string): void {
  newsPrefs.patch((state) => ({ custom: state.custom.filter((item) => item.id !== id), off: state.off.filter((item) => item !== id) }));
}

export function addEvent(event: Omit<MarketEvent, 'id' | 'created'>): void {
  newsPrefs.patch((state) => ({ events: [...state.events, { ...event, id: uid('evt'), created: Date.now() }].sort((a, b) => a.time - b.time) }));
}

export function removeEvent(id: string): void {
  newsPrefs.patch((state) => ({ events: state.events.filter((item) => item.id !== id) }));
}

export interface FeedState {
  loading: boolean;
  items: Headline[];
  errors: Array<{ source: string; message: string; needsProxy: boolean }>;
  at?: number;
}

/** Headlines per market, for this visit. Nothing is stored: feeds are re-read when asked. */
export const feeds = createStore<Record<string, FeedState>>({});

/**
 * The news moment the person picked, in the list or on the chart: its chart marker's id
 * (`news:<headline>`, `news:evt:<event>` or `burst:<start>`) and its time.
 */
export const newsFocus = createStore<{ id: string; time: number } | null>(null);

const running = new Map<string, AbortController>();

export async function refreshNews(instrument: Instrument, settings: ProviderSettings): Promise<void> {
  const key = quoteKey(instrument);
  running.get(key)?.abort();
  const controller = new AbortController();
  running.set(key, controller);
  const prefs = newsPrefs.get();
  const sources = allSources(prefs).filter((source) => !prefs.off.includes(source.id) && sourceFits(source, instrument));
  feeds.set((current) => ({ ...current, [key]: { ...(current[key] ?? { items: [], errors: [] }), loading: true } }));
  const results = await Promise.allSettled(sources.map((source) => loadSource(source, instrument, settings, controller.signal)));
  if (controller.signal.aborted) return;
  running.delete(key);
  const seen = new Set<string>();
  const items: Headline[] = [];
  const errors: FeedState['errors'] = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      for (const item of result.value) {
        const title = item.title.toLowerCase();
        if (seen.has(item.id) || seen.has(title)) continue;
        seen.add(item.id);
        seen.add(title);
        items.push(item);
      }
    } else {
      const error = result.reason;
      errors.push({
        source: sources[index].name,
        message: error instanceof Error ? error.message : String(error),
        needsProxy: error instanceof MarketError && error.kind === 'config' && !settings.proxyTemplate.trim(),
      });
    }
  });
  items.sort((a, b) => b.time - a.time);
  feeds.set((current) => ({ ...current, [key]: { loading: false, items: items.slice(0, 300), errors, at: Date.now() } }));
}

let engine: ReturnType<typeof setInterval> | undefined;

/** Says so when one of the person's events comes due, while a tab is open. */
export function startNewsEngine(): void {
  if (engine) return;
  const check = () => {
    const now = Date.now();
    const due = newsPrefs.get().events.filter((event) => !event.told && event.time <= now);
    if (!due.length) return;
    newsPrefs.patch((state) => ({ events: state.events.map((event) => (due.some((item) => item.id === event.id) ? { ...event, told: true } : event)) }));
    for (const event of due) {
      // An event long past (the tab was closed) is marked, not announced.
      if (now - event.time > 10 * 60_000) continue;
      announce({ key: event.key, label: event.title, text: `${event.title} is now. Watch how fast the candles fill.`, time: event.time });
    }
  };
  check();
  engine = setInterval(check, 15_000);
}
