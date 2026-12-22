import type { MinuteCandle } from '../domain/types';

/**
 * Downloaded 1-minute history kept in IndexedDB, so a market opened yesterday opens again in a
 * blink and only the minutes since then are fetched. Candles are packed into one Float64Array
 * per market (9 numbers a minute) to keep 90 days of BTC near 9 MB.
 */
const DB_NAME = 'dollarbars';
const STORE = 'history';
const FIELDS = 9;
/** Rows saved before the buyers/sellers split was kept hold 8 numbers a minute. */
const OLD_FIELDS = 8;
/** Markets kept on disk; the least recently used one goes first. */
const MAX_MARKETS = 14;

export interface StoredHistory {
  key: string;
  coveredFrom: number;
  coveredTo: number;
  packed: Float64Array;
  estimated: boolean;
  touched: number;
  /** Numbers per minute in `packed`; missing on rows from before the buyers/sellers split (8). */
  fields?: number;
}

let dbPromise: Promise<IDBDatabase | undefined> | undefined;

function open(): Promise<IDBDatabase | undefined> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(undefined);
  dbPromise ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
      request.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then((db) => new Promise<T | undefined>((resolve) => {
    if (!db) return resolve(undefined);
    try {
      const tx = db.transaction(STORE, mode);
      const request = body(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  }));
}

export function pack(candles: readonly MinuteCandle[]): Float64Array {
  const out = new Float64Array(candles.length * FIELDS);
  candles.forEach((candle, index) => {
    const at = index * FIELDS;
    out[at] = candle.time;
    out[at + 1] = candle.open;
    out[at + 2] = candle.high;
    out[at + 3] = candle.low;
    out[at + 4] = candle.close;
    out[at + 5] = candle.baseVolume;
    out[at + 6] = candle.quoteVolume;
    out[at + 7] = candle.trades ?? -1;
    out[at + 8] = candle.buyQuoteVolume ?? -1;
  });
  return out;
}

export function unpack(packed: Float64Array, estimated: boolean, fields = FIELDS): MinuteCandle[] {
  const count = Math.floor(packed.length / fields);
  const out: MinuteCandle[] = new Array(count);
  for (let index = 0; index < count; index += 1) {
    const at = index * fields;
    const candle: MinuteCandle = {
      time: packed[at], open: packed[at + 1], high: packed[at + 2], low: packed[at + 3], close: packed[at + 4],
      baseVolume: packed[at + 5], quoteVolume: packed[at + 6],
    };
    if (packed[at + 7] >= 0) candle.trades = packed[at + 7];
    if (fields > OLD_FIELDS && packed[at + 8] >= 0) candle.buyQuoteVolume = packed[at + 8];
    if (estimated) candle.estimated = true;
    out[index] = candle;
  }
  return out;
}

export async function readHistory(key: string): Promise<{ coveredFrom: number; coveredTo: number; candles: MinuteCandle[] } | undefined> {
  const row = await run<StoredHistory>('readonly', (store) => store.get(key));
  if (!row || !(row.packed instanceof Float64Array)) return undefined;
  return { coveredFrom: row.coveredFrom, coveredTo: row.coveredTo, candles: unpack(row.packed, row.estimated, row.fields ?? OLD_FIELDS) };
}

const pending = new Map<string, ReturnType<typeof setTimeout>>();

/** Saves a market's history a moment later; repeated calls for one market collapse into one write. */
export function writeHistorySoon(key: string, coveredFrom: number, coveredTo: number, candles: () => MinuteCandle[], delay = 1_500): void {
  const previous = pending.get(key);
  if (previous) clearTimeout(previous);
  pending.set(key, setTimeout(() => {
    pending.delete(key);
    const list = candles();
    if (!list.length) return;
    const row: StoredHistory = {
      key, coveredFrom, coveredTo, packed: pack(list), estimated: Boolean(list[0]?.estimated), touched: Date.now(), fields: FIELDS,
    };
    void run('readwrite', (store) => store.put(row)).then(() => prune(key));
  }, delay));
}

const INDEX_KEY = 'dollarbars:history-index:v1';

function readIndex(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(INDEX_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

/** A small key -> last-used index beside the store, so pruning never loads the candles themselves. */
async function prune(touchedKey: string): Promise<void> {
  const index = readIndex();
  index[touchedKey] = Date.now();
  const old = Object.entries(index).sort((a, b) => b[1] - a[1]).slice(MAX_MARKETS).map(([key]) => key);
  for (const key of old) delete index[key];
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch {
    // ignore
  }
  if (old.length) {
    await run('readwrite', (store) => {
      for (const key of old) store.delete(key);
    });
  }
}

export async function clearHistoryDb(): Promise<void> {
  try {
    localStorage.removeItem(INDEX_KEY);
  } catch {
    // ignore
  }
  await run('readwrite', (store) => store.clear());
}

export function storedMarkets(): number {
  return Object.keys(readIndex()).length;
}
