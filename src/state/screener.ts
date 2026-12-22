import type { Instrument } from '../domain/types';
import type { ProviderSettings } from '../data/providers/types';
import { ProviderContext } from '../data/providers/types';
import { requireProvider } from '../data/providers';
import { binance } from '../data/providers/binance';
import { loadHistory } from '../data/history';
import { isAbort } from '../data/http';
import { quoteKey } from '../data/priceHub';
import { readFlow, type FlowRead } from '../domain/flow';
import { createStore, persistentStore } from './store';

export interface ScreenRow {
  instrument: Instrument;
  status: 'waiting' | 'loading' | 'ready' | 'error';
  read?: FlowRead;
  error?: string;
}

export type Universe = 'watchlist' | 'top';

interface ScreenerPrefs {
  universe: Universe;
  topCount: number;
  sort: 'pace' | 'pace15' | 'move1h' | 'move24h' | 'traded24h' | 'bought1h';
}

export const screenerPrefs = persistentStore<ScreenerPrefs>('dollarbars:screener:v1', { universe: 'watchlist', topCount: 20, sort: 'pace' }, (state) => ({
  universe: state.universe === 'top' ? 'top' : 'watchlist',
  topCount: [10, 20, 30].includes(state.topCount) ? state.topCount : 20,
  sort: ['pace', 'pace15', 'move1h', 'move24h', 'traded24h', 'bought1h'].includes(state.sort) ? state.sort : 'pace',
}));

export const screen = createStore<{ rows: Record<string, ScreenRow>; order: string[]; running: boolean; at?: number; error?: string }>({ rows: {}, order: [], running: false });

let controller: AbortController | undefined;
const HOURS = 48;

/** The busiest Binance USDT markets by 24-hour turnover, stablecoin pairs left out. */
export async function topMarkets(settings: ProviderSettings, count: number, signal?: AbortSignal): Promise<Instrument[]> {
  const ctx = new ProviderContext(settings, binance);
  const list = await binance.listInstruments!(ctx, signal);
  const stable = /^(USDC|FDUSD|TUSD|USDP|DAI|BUSD|EUR|USD1|USDE|PYUSD|XUSD|AEUR)$/;
  return list
    .filter((item) => item.quote === 'USDT' && !stable.test(item.base))
    .sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0))
    .slice(0, count);
}

function patchRow(key: string, patch: Partial<ScreenRow>) {
  screen.set((state) => ({ ...state, rows: { ...state.rows, [key]: { ...state.rows[key], ...patch } } }));
}

/**
 * Two days of 1-minute turnover per market, three markets at a time. Markets already on a
 * chart come from memory; the rest download once and then only their newest minutes.
 */
export async function runScreen(instruments: Instrument[], settings: ProviderSettings): Promise<void> {
  controller?.abort();
  const own = new AbortController();
  controller = own;
  const order = instruments.map(quoteKey);
  screen.set((state) => ({
    rows: Object.fromEntries(instruments.map((instrument) => {
      const key = quoteKey(instrument);
      const previous = state.rows[key];
      return [key, previous?.read ? { ...previous, instrument, status: 'loading' as const } : { instrument, status: 'waiting' as const }];
    })),
    order,
    running: true,
    at: state.at,
  }));
  let next = 0;
  const worker = async () => {
    while (next < instruments.length) {
      const instrument = instruments[next];
      next += 1;
      const key = quoteKey(instrument);
      if (own.signal.aborted) return;
      patchRow(key, { status: 'loading' });
      try {
        const provider = requireProvider(instrument.provider);
        const now = Date.now();
        // Kept in memory only: a scan of many markets must not push the charts' long histories off this device.
        const candles = await loadHistory(provider, new ProviderContext(settings, provider), instrument, now - HOURS * 3_600_000, now, { signal: own.signal, persistent: false });
        const read = readFlow(candles, now, HOURS);
        patchRow(key, read ? { status: 'ready', read, error: undefined } : { status: 'error', error: 'Too few trades to read.' });
      } catch (error) {
        if (isAbort(error)) return;
        patchRow(key, { status: 'error', error: error instanceof Error ? error.message : String(error) });
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (controller === own) screen.patch({ running: false, at: Date.now() });
}

export function stopScreen(): void {
  controller?.abort();
  screen.patch({ running: false });
}
