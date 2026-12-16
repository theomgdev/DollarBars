import { useEffect, useMemo } from 'react';
import type { Instrument } from '../domain/types';
import { createStore, useStore } from '../state/store';
import { providerById } from './providers';
import { floorMinute, MINUTE, ProviderContext, reconnectingSocket, type ProviderSettings } from './providers/types';

/**
 * Live last prices for every market something on screen cares about: the watchlist, open paper
 * positions and orders, price alerts. One shared feed per source keeps it cheap:
 * Binance's all-market ticker stream, one listing poll for Bybit and OKX, and a short candle
 * request per market elsewhere.
 */
export interface Quote {
  price: number;
  /** Percent change over 24 hours, when the source says. */
  change24h?: number;
  /** 24-hour turnover in the quote currency. */
  volume24h?: number;
  updated: number;
}

export const quotes = createStore<Record<string, Quote>>({});

export function quoteKey(instrument: Pick<Instrument, 'provider' | 'symbol'>): string {
  return `${instrument.provider}:${instrument.symbol}`;
}

const interest = new Map<string, { instrument: Instrument; count: number }>();
let settings: ProviderSettings = { proxyTemplate: '', twelveDataKey: '' };
const listeners = new Set<() => void>();

function emitInterest() {
  for (const listener of listeners) listener();
}

export function setPriceSettings(next: ProviderSettings): void {
  settings = next;
}

/** Called by charts: the freshest price there is, straight from the chart's own feed. */
export function pushPrice(instrument: Pick<Instrument, 'provider' | 'symbol'>, price: number): void {
  if (!Number.isFinite(price)) return;
  const key = quoteKey(instrument);
  quotes.set((all) => {
    const previous = all[key];
    if (previous && previous.price === price) return all;
    return { ...all, [key]: { ...previous, price, updated: Date.now() } };
  });
}

function merge(updates: Record<string, Partial<Quote> & { price: number }>): void {
  if (!Object.keys(updates).length) return;
  quotes.set((all) => {
    const next = { ...all };
    for (const [key, quote] of Object.entries(updates)) next[key] = { ...all[key], ...quote, updated: Date.now() };
    return next;
  });
}

function wanted(provider: string): Instrument[] {
  return [...interest.values()].filter((entry) => entry.instrument.provider === provider).map((entry) => entry.instrument);
}

/* ── Binance: one socket for every market ── */
let stopBinance: (() => void) | undefined;
function syncBinance() {
  const need = wanted('binance').length > 0;
  if (need && !stopBinance) {
    const hosts = ['wss://stream.binance.com:9443', 'wss://data-stream.binance.vision'];
    stopBinance = reconnectingSocket(hosts.map((host) => `${host}/ws/!miniTicker@arr`), {
      onOpen: () => undefined,
      onStatus: () => undefined,
      onMessage: (data) => {
        try {
          const rows = JSON.parse(data) as Array<{ s: string; c: string; o: string; q: string }>;
          if (!Array.isArray(rows)) return;
          const updates: Record<string, Quote> = {};
          for (const row of rows) {
            const key = `binance:${row.s}`;
            if (!interest.has(key)) continue;
            const price = Number(row.c);
            const open = Number(row.o);
            if (!Number.isFinite(price)) continue;
            updates[key] = { price, change24h: open > 0 ? ((price - open) / open) * 100 : undefined, volume24h: Number(row.q), updated: Date.now() };
          }
          merge(updates);
        } catch {
          // skip a bad frame
        }
      },
    });
    // The stream only sends markets that traded in the last second; a REST snapshot fills the rest at once.
    void snapshot('binance');
  } else if (!need && stopBinance) {
    stopBinance();
    stopBinance = undefined;
  }
}

async function snapshot(providerId: string): Promise<void> {
  const provider = providerById(providerId);
  if (!provider?.listInstruments) return;
  try {
    const ctx = new ProviderContext(settings, provider);
    const list = await provider.listInstruments(ctx);
    const updates: Record<string, Quote> = {};
    for (const item of list) {
      const key = quoteKey(item);
      if (!interest.has(key) || item.lastPrice === undefined) continue;
      updates[key] = { price: item.lastPrice, change24h: item.change24h, volume24h: item.volume24h, updated: Date.now() };
    }
    merge(updates);
  } catch {
    // The next poll tries again; a watchlist row just keeps its last price.
  }
}


/* ── polling for the other sources ── */
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let polling = false;

async function pollOnce(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    for (const providerId of ['bybit', 'okx']) if (wanted(providerId).length) await snapshot(providerId);
    const singles = [...interest.values()].map((entry) => entry.instrument).filter((item) => !['binance', 'bybit', 'okx'].includes(item.provider));
    for (const instrument of singles) {
      const provider = providerById(instrument.provider);
      if (!provider) continue;
      if (provider.requires === 'proxy' && !settings.proxyTemplate.trim()) continue;
      if (provider.requires === 'apiKey' && !settings.twelveDataKey.trim()) continue;
      try {
        const now = floorMinute(Date.now());
        const ctx = new ProviderContext(settings, provider);
        const recent = await provider.fetchRange(ctx, instrument, now - (15 * MINUTE), now);
        const last = recent.at(-1);
        if (last) merge({ [quoteKey(instrument)]: { price: last.close } });
      } catch {
        // keep the last known price
      }
    }
  } finally {
    polling = false;
  }
}

function syncPolling() {
  const others = [...interest.values()].some((entry) => entry.instrument.provider !== 'binance');
  if (others && !pollTimer) {
    const loop = async () => {
      if (!document.hidden) await pollOnce();
      pollTimer = setTimeout(loop, 20_000);
    };
    pollTimer = setTimeout(loop, 300);
  } else if (!others && pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  }
}

function sync() {
  syncBinance();
  syncPolling();
  emitInterest();
}

let syncQueued = false;
function queueSync() {
  if (syncQueued) return;
  syncQueued = true;
  queueMicrotask(() => {
    syncQueued = false;
    sync();
  });
}

export function watchQuotes(instruments: Instrument[]): () => void {
  for (const instrument of instruments) {
    const key = quoteKey(instrument);
    const entry = interest.get(key);
    if (entry) entry.count += 1; else interest.set(key, { instrument, count: 1 });
  }
  const isNew = instruments.some((item) => interest.get(quoteKey(item))?.count === 1);
  queueSync();
  if (isNew && instruments.some((item) => item.provider === 'binance') && stopBinance) void snapshot('binance');
  return () => {
    for (const instrument of instruments) {
      const key = quoteKey(instrument);
      const entry = interest.get(key);
      if (!entry) continue;
      entry.count -= 1;
      if (entry.count <= 0) interest.delete(key);
    }
    queueSync();
  };
}

/** Live quotes for these markets while the component is mounted. */
export function useQuotes(instruments: Instrument[]): Record<string, Quote> {
  const signature = instruments.map(quoteKey).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const list = useMemo(() => instruments, [signature]);
  useEffect(() => watchQuotes(list), [list]);
  return useStore(quotes);
}

/** Source settings (proxy, API key) as the app last set them. */
export function currentProviderSettings(): ProviderSettings {
  return settings;
}
