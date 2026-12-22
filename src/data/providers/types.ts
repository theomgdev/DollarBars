import type { AssetClass, Instrument, MinuteCandle, ProviderId } from '../../domain/types';
import { fetchJson, MarketError } from '../http';

export interface ProviderSettings {
  /** CORS proxy template, e.g. https://my-proxy.workers.dev/?url={url} */
  proxyTemplate: string;
  twelveDataKey: string;
}

export interface LiveHandlers {
  /** A minute update. `closed` false means the minute is still trading. */
  onMinute: (candle: MinuteCandle, closed: boolean) => void;
  onStatus: (status: 'connecting' | 'open' | 'reconnecting' | 'closed') => void;
}

export interface Provider {
  id: ProviderId;
  label: string;
  /** One line for the source picker. */
  blurb: string;
  assetClasses: AssetClass[];
  /** Longest history window the UI offers for this source. */
  maxHistoryDays: number;
  /** Minutes one REST page covers. */
  pageMinutes: (instrument: Instrument) => number;
  /** Parallel page requests the venue tolerates. */
  concurrency: number;
  /** Native executed turnover, or shares × price. */
  quoteVolume: 'native' | 'estimated';
  /** Reports the money bought by takers apart from the money sold (buyers vs sellers). */
  flowSplit?: boolean;
  /** 'stream' = WebSocket; 'poll' = REST refresh every pollMs. */
  live: 'stream' | 'poll';
  pollMs: number;
  /** What the person has to set up first. */
  requires?: 'proxy' | 'apiKey';
  /** Where the venue's data is delayed. */
  delayNote?: string;
  featured: Instrument[];
  /** Full instrument list, filtered locally. */
  listInstruments?: (ctx: ProviderContext, signal?: AbortSignal) => Promise<Instrument[]>;
  /** Server-side search, for universes too big to list. */
  searchInstruments?: (ctx: ProviderContext, query: string, signal?: AbortSignal) => Promise<Instrument[]>;
  /** Builds an instrument from a bare symbol (from a shared link). */
  fromSymbol: (symbol: string) => Instrument;
  /**
   * Closed and current 1-minute candles with `from <= time <= to`, ascending.
   * May return fewer than asked when the venue has no data; never more.
   */
  fetchRange: (ctx: ProviderContext, instrument: Instrument, from: number, to: number, signal?: AbortSignal) => Promise<MinuteCandle[]>;
  subscribe?: (ctx: ProviderContext, instrument: Instrument, handlers: LiveHandlers) => () => void;
}

export class ProviderContext {
  /** Providers that failed directly but worked through the proxy this session. */
  private static viaProxy = new Set<string>();

  constructor(readonly settings: ProviderSettings, readonly provider: Pick<Provider, 'id' | 'label' | 'requires'>) {}

  get hasProxy(): boolean {
    return this.settings.proxyTemplate.trim().length > 0;
  }

  async get<T>(url: string, options: { signal?: AbortSignal; retries?: number } = {}): Promise<T> {
    const label = this.provider.label;
    const mustProxy = this.provider.requires === 'proxy';
    if (mustProxy && !this.hasProxy) {
      throw new MarketError('config', `${label} can't be reached straight from a browser. Add a CORS proxy in Settings to use it.`);
    }
    const proxied = mustProxy || ProviderContext.viaProxy.has(this.provider.id);
    try {
      return await fetchJson<T>(url, { ...options, label, proxied, proxyTemplate: this.settings.proxyTemplate });
    } catch (error) {
      if (!proxied && this.hasProxy && error instanceof MarketError && (error.kind === 'unreachable' || error.kind === 'region')) {
        const result = await fetchJson<T>(url, { ...options, label, proxied: true, proxyTemplate: this.settings.proxyTemplate });
        ProviderContext.viaProxy.add(this.provider.id);
        return result;
      }
      throw error;
    }
  }
}

export const MINUTE = 60_000;

export function floorMinute(time: number): number {
  return Math.floor(time / MINUTE) * MINUTE;
}

export function finite(...values: number[]): boolean {
  return values.every((value) => Number.isFinite(value));
}

/** Shares × typical price, for venues that only report base volume. */
export function estimateTurnover(volume: number, high: number, low: number, close: number): number {
  return volume * ((high + low + close) / 3);
}

/**
 * Reconnecting WebSocket with exponential backoff. Returns a disposer.
 * `onOpen` runs on every (re)connect so callers can resubscribe.
 */
export function reconnectingSocket(
  urls: string[],
  handlers: {
    onOpen: (socket: WebSocket) => void;
    onMessage: (data: string, socket: WebSocket) => void;
    onStatus: LiveHandlers['onStatus'];
    keepAlive?: { everyMs: number; payload: string };
  },
): () => void {
  let disposed = false;
  let socket: WebSocket | undefined;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;

  const connect = () => {
    if (disposed) return;
    const url = urls[attempt % urls.length];
    handlers.onStatus(attempt === 0 ? 'connecting' : 'reconnecting');
    try {
      socket = new WebSocket(url);
    } catch {
      schedule();
      return;
    }
    socket.onopen = () => {
      attempt = 0;
      handlers.onStatus('open');
      handlers.onOpen(socket!);
      if (handlers.keepAlive) {
        ping = setInterval(() => socket?.readyState === WebSocket.OPEN && socket.send(handlers.keepAlive!.payload), handlers.keepAlive.everyMs);
      }
    };
    socket.onmessage = (event) => handlers.onMessage(String(event.data), socket!);
    socket.onclose = () => {
      if (ping) clearInterval(ping);
      if (!disposed) schedule();
    };
    socket.onerror = () => socket?.close();
  };

  const schedule = () => {
    attempt += 1;
    handlers.onStatus('reconnecting');
    timer = setTimeout(connect, Math.min(30_000, 1_000 * (2 ** Math.min(attempt - 1, 5))));
  };

  connect();
  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    if (ping) clearInterval(ping);
    if (socket) {
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      socket.close();
    }
    handlers.onStatus('closed');
  };
}
