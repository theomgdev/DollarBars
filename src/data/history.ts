import type { HistoryProgress, Instrument, MinuteCandle } from '../domain/types';
import { abortError, isAbort, MarketError } from './http';
import { floorMinute, MINUTE, type Provider, type ProviderContext } from './providers/types';
import { clearHistoryDb, readHistory, writeHistorySoon } from './candleDb';

/**
 * Session cache of closed 1-minute candles per instrument. A window change only
 * downloads the part that isn't covered yet; returning to a symbol is instant.
 */
interface CacheEntry {
  coveredFrom: number;
  coveredTo: number;
  candles: MinuteCandle[];
  touched: number;
}

/** Memory budget: many small entries (the screener's two days per market) or a few long ones. */
const MAX_ENTRIES = 48;
const MAX_CANDLES = 1_200_000;
const cache = new Map<string, CacheEntry>();

export function cacheKey(inst: Pick<Instrument, 'provider' | 'symbol'>): string {
  return `${inst.provider}:${inst.symbol}`;
}

/** Venues whose minutes carry the money bought by takers (see Provider.flowSplit). */
const SPLIT_VENUES = ['binance:'];
function splitVenue(key: string): boolean {
  return SPLIT_VENUES.some((prefix) => key.startsWith(prefix));
}

export function clearHistoryCache(): void {
  cache.clear();
  void clearHistoryDb();
}

/** Longest history kept per market; older minutes are dropped from memory and disk. */
const KEEP = 92 * 24 * 60 * MINUTE;

function persist(key: string, entry: CacheEntry): void {
  writeHistorySoon(key, entry.coveredFrom, entry.coveredTo, () => entry.candles);
}

/** Memory first, then the copy saved on this device by an earlier visit. */
async function cachedEntry(key: string, persistent: boolean): Promise<CacheEntry | undefined> {
  const memory = cache.get(key);
  if (memory || !persistent) return memory;
  const stored = await readHistory(key).catch(() => undefined);
  if (!stored || !stored.candles.length) return undefined;
  // Saved before buyers and sellers were kept apart: download once more so every candle has the split.
  if (splitVenue(key) && stored.candles.some((candle) => candle.buyQuoteVolume === undefined)) return undefined;
  const entry: CacheEntry = { ...stored, touched: Date.now() };
  // Another load may have filled memory while the disk read ran.
  const raced = cache.get(key);
  if (raced) return raced;
  cache.set(key, entry);
  evict();
  return entry;
}

function evict(): void {
  let total = 0;
  for (const entry of cache.values()) total += entry.candles.length;
  if (cache.size <= MAX_ENTRIES && total <= MAX_CANDLES) return;
  // Least recently used first; a chart that streams touches its entry every minute.
  const order = [...cache.entries()].sort((a, b) => a[1].touched - b[1].touched);
  for (const [key, entry] of order) {
    if (cache.size <= 1 || (cache.size <= MAX_ENTRIES && total <= MAX_CANDLES)) break;
    cache.delete(key);
    total -= entry.candles.length;
  }
}

export function mergeCandles(...lists: readonly MinuteCandle[][]): MinuteCandle[] {
  const byTime = new Map<number, MinuteCandle>();
  for (const list of lists) for (const candle of list) byTime.set(candle.time, candle);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export interface Segment { from: number; to: number }

/**
 * The parts of [from, to] the cache does not cover yet. The cache keeps one unbroken stretch,
 * so a request that lies apart from it also fetches the minutes in between: otherwise the
 * merged stretch would claim minutes it never loaded.
 */
export function missingSegments(entry: Pick<CacheEntry, 'coveredFrom' | 'coveredTo'> | undefined, from: number, to: number): Segment[] {
  if (to < from) return [];
  if (!entry) return [{ from, to }];
  const segments: Segment[] = [];
  if (from < entry.coveredFrom) segments.push({ from, to: entry.coveredFrom - MINUTE });
  if (to > entry.coveredTo) segments.push({ from: entry.coveredTo + MINUTE, to });
  return segments.filter((segment) => segment.to >= segment.from);
}

export function pages(segments: Segment[], pageMinutes: number): Segment[] {
  const result: Segment[] = [];
  for (const segment of segments) {
    for (let start = segment.from; start <= segment.to; start += pageMinutes * MINUTE) {
      result.push({ from: start, to: Math.min(segment.to, start + ((pageMinutes - 1) * MINUTE)) });
    }
  }
  return result;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(abortError());
    }, { once: true });
  });
}

export interface LoadOptions {
  signal?: AbortSignal;
  onProgress?: (progress: HistoryProgress) => void;
  /** Called with seconds to wait when the venue rate-limits a page. */
  onRateWait?: (seconds: number) => void;
  now?: number;
  /** Read and write the on-device copy (off in tests). */
  persistent?: boolean;
}

/** Closed 1-minute candles for [from, to], newest closed minute last. */
export async function loadHistory(
  provider: Provider,
  ctx: ProviderContext,
  inst: Instrument,
  from: number,
  to: number,
  options: LoadOptions = {},
): Promise<MinuteCandle[]> {
  const { signal } = options;
  const now = options.now ?? Date.now();
  const start = floorMinute(from);
  // The current minute is still trading; history stops at the last closed one.
  const end = Math.min(floorMinute(to), floorMinute(now) - MINUTE);
  if (end < start) return [];

  const key = cacheKey(inst);
  const persistent = options.persistent ?? typeof indexedDB !== 'undefined';
  let entry = await cachedEntry(key, persistent);
  // A copy far away from the window asked for is cheaper to start over than to bridge.
  const span = end - start;
  if (entry && (start > entry.coveredTo + span || end < entry.coveredFrom - span)) entry = undefined;
  if (signal?.aborted) throw abortError();
  const todo = pages(missingSegments(entry, start, end), provider.pageMinutes(inst));
  const startedAt = Date.now();
  const expectedCandles = Math.round((end - start) / MINUTE) + 1;
  const cachedInWindow = entry ? entry.candles.filter((candle) => candle.time >= start && candle.time <= end).length : 0;

  let loaded = cachedInWindow;
  let done = 0;
  const report = () => options.onProgress?.({ donePages: done, totalPages: todo.length, loadedCandles: loaded, expectedCandles, startedAt });
  report();

  const results: MinuteCandle[][] = new Array(todo.length);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const index = next;
      next += 1;
      const page = todo[index];
      for (let attempt = 0; ; attempt += 1) {
        if (signal?.aborted) throw abortError();
        try {
          results[index] = await provider.fetchRange(ctx, inst, page.from, page.to, signal);
          break;
        } catch (error) {
          if (isAbort(error)) throw error;
          if (error instanceof MarketError && error.kind === 'rate' && attempt < 3) {
            const seconds = 8 * (2 ** attempt);
            options.onRateWait?.(seconds);
            await wait(seconds * 1000, signal);
            continue;
          }
          throw error;
        }
      }
      done += 1;
      loaded += results[index].length;
      report();
    }
  };

  await Promise.all(Array.from({ length: Math.min(provider.concurrency, Math.max(1, todo.length)) }, worker));

  const fresh = results.flat().filter((candle) => candle.time <= end);
  let merged = mergeCandles(entry?.candles ?? [], fresh);
  let coveredFrom = Math.min(entry?.coveredFrom ?? start, start);
  // The newest minutes can still be missing at the venue for a moment. They only count as covered
  // once a candle came back for them or a few minutes have passed, so they're asked for again.
  const settled = floorMinute(now) - (3 * MINUTE);
  const newest = fresh.reduce((latest, candle) => Math.max(latest, candle.time), -Infinity);
  const coveredTo = Math.max(entry?.coveredTo ?? -Infinity, Math.min(end, Math.max(settled, newest)));
  if (coveredTo - coveredFrom > KEEP) {
    coveredFrom = coveredTo - KEEP;
    merged = merged.filter((candle) => candle.time >= coveredFrom);
  }
  if (coveredTo >= coveredFrom) {
    const saved: CacheEntry = { coveredFrom, coveredTo, candles: merged, touched: Date.now() };
    cache.set(key, saved);
    evict();
    if (persistent && todo.length) persist(key, saved);
  }
  return merged.filter((candle) => candle.time >= start && candle.time <= end);
}

/** Records a minute that closed while streaming, so the cache stays continuous. */
export function rememberClosedMinute(inst: Pick<Instrument, 'provider' | 'symbol'>, candle: MinuteCandle): void {
  const entry = cache.get(cacheKey(inst));
  if (!entry || candle.time <= entry.coveredTo - MINUTE) return;
  if (candle.time > entry.coveredTo + MINUTE) return; // a gap: leave it for the next REST catch-up
  const last = entry.candles.at(-1);
  if (last && last.time === candle.time) entry.candles[entry.candles.length - 1] = candle;
  else if (!last || candle.time > last.time) entry.candles.push(candle);
  entry.coveredTo = Math.max(entry.coveredTo, candle.time);
  entry.touched = Date.now();
  if (typeof indexedDB !== 'undefined') writeHistorySoon(cacheKey(inst), entry.coveredFrom, entry.coveredTo, () => entry.candles, 20_000);
}

/** Closed minutes already downloaded for a market this visit (no network), newest last. */
export function peekHistory(inst: Pick<Instrument, 'provider' | 'symbol'>): MinuteCandle[] {
  return cache.get(cacheKey(inst))?.candles ?? [];
}
