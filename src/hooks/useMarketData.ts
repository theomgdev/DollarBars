import { useCallback, useEffect, useRef, useState } from 'react';
import type { HistoryProgress, Instrument, MinuteCandle } from '../domain/types';
import { loadHistory, mergeCandles, rememberClosedMinute } from '../data/history';
import { isAbort, MarketError } from '../data/http';
import { floorMinute, MINUTE, ProviderContext, type Provider, type ProviderSettings } from '../data/providers/types';

export type LoadPhase = 'loading' | 'ready' | 'error';
export type LiveStatus = 'idle' | 'connecting' | 'streaming' | 'polling' | 'reconnecting' | 'paused' | 'offline' | 'failing';

export interface MarketData {
  phase: LoadPhase;
  candles: MinuteCandle[];
  liveMinute?: MinuteCandle;
  progress: HistoryProgress;
  rateWait?: number;
  error?: MarketError;
  liveStatus: LiveStatus;
  liveError?: string;
  /** Wall-clock time of the last successful live update. */
  lastUpdate?: number;
  retry: () => void;
  cancel: () => void;
}

const DAY = 24 * 60 * MINUTE;
const EMPTY_PROGRESS: HistoryProgress = { donePages: 0, totalPages: 0, loadedCandles: 0, expectedCandles: 0, startedAt: 0 };

function toMarketError(error: unknown): MarketError {
  if (error instanceof MarketError) return error;
  return new MarketError('server', error instanceof Error ? error.message : 'Unknown market-data failure.');
}

export function useMarketData(provider: Provider, instrument: Instrument, windowDays: number, settings: ProviderSettings): MarketData {
  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [candles, setCandles] = useState<MinuteCandle[]>([]);
  const [liveMinute, setLiveMinute] = useState<MinuteCandle>();
  const [progress, setProgress] = useState<HistoryProgress>(EMPTY_PROGRESS);
  const [rateWait, setRateWait] = useState<number>();
  const [error, setError] = useState<MarketError>();
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('idle');
  const [liveError, setLiveError] = useState<string>();
  const [lastUpdate, setLastUpdate] = useState<number>();
  const [reloadToken, setReloadToken] = useState(0);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const lastClosedRef = useRef<number>(0);

  const { proxyTemplate, twelveDataKey } = settings;

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    const { signal } = controller;
    const ctx = new ProviderContext({ proxyTemplate, twelveDataKey }, provider);

    setPhase('loading');
    setCandles([]);
    setLiveMinute(undefined);
    setError(undefined);
    setRateWait(undefined);
    setLiveStatus('idle');
    setLiveError(undefined);
    setLastUpdate(undefined);
    setProgress({ ...EMPTY_PROGRESS, startedAt: Date.now() });
    lastClosedRef.current = 0;

    let stopLive: (() => void) | undefined;

    const appendClosed = (incoming: MinuteCandle[]) => {
      const fresh = incoming.filter((candle) => candle.time > lastClosedRef.current);
      if (!fresh.length) return;
      lastClosedRef.current = fresh.at(-1)!.time;
      for (const candle of fresh) rememberClosedMinute(instrument, candle);
      setCandles((previous) => mergeCandles(previous, fresh));
    };

    /** REST catch-up after a reconnect, a hidden tab or a poll tick. */
    const catchUp = async () => {
      const now = Date.now();
      const current = floorMinute(now);
      const from = lastClosedRef.current + MINUTE;
      // Anything older than the last five minutes comes through the history loader, so a gap of
      // any length (a sleeping laptop, a dropped socket) is filled, not skipped.
      if (from < current - (5 * MINUTE)) {
        appendClosed(await loadHistory(provider, ctx, instrument, from, now, { signal }));
      }
      const recentFrom = Math.max(lastClosedRef.current + MINUTE, current - (5 * MINUTE));
      const recent = await provider.fetchRange(ctx, instrument, recentFrom, current, signal);
      appendClosed(recent.filter((candle) => candle.time < current));
      setLiveMinute(recent.find((candle) => candle.time === current));
      setLastUpdate(Date.now());
    };

    const startStream = () => {
      stopLive = provider.subscribe!(ctx, instrument, {
        onStatus: (status) => {
          if (signal.aborted) return;
          if (status === 'open') {
            setLiveStatus('streaming');
            // Fill whatever closed while the socket was down.
            catchUp().catch((reason) => { if (!isAbort(reason)) setLiveError(toMarketError(reason).message); });
          } else if (status === 'connecting') setLiveStatus('connecting');
          else if (status === 'reconnecting') setLiveStatus(navigator.onLine ? 'reconnecting' : 'offline');
        },
        onMinute: (candle, closed) => {
          if (signal.aborted) return;
          setLastUpdate(Date.now());
          if (closed) {
            appendClosed([candle]);
            setLiveMinute((live) => (live && live.time <= candle.time ? undefined : live));
          } else if (candle.time > lastClosedRef.current) {
            setLiveMinute(candle);
          }
        },
      });
    };

    const startPolling = () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let failures = 0;
      let running = false;
      const tick = async () => {
        if (signal.aborted || running) return;
        if (document.hidden) {
          setLiveStatus('paused');
          return;
        }
        if (!navigator.onLine) {
          setLiveStatus('offline');
        } else {
          running = true;
          try {
            await catchUp();
            failures = 0;
            setLiveError(undefined);
            setLiveStatus('polling');
          } catch (reason) {
            if (isAbort(reason)) return;
            failures += 1;
            setLiveError(toMarketError(reason).message);
            setLiveStatus('failing');
          } finally {
            running = false;
          }
        }
        timer = setTimeout(tick, provider.pollMs * Math.min(4, 2 ** failures));
      };
      const onVisible = () => {
        if (!document.hidden && !signal.aborted) {
          if (timer) clearTimeout(timer);
          tick();
        }
      };
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('online', onVisible);
      setLiveStatus('connecting');
      timer = setTimeout(tick, 1_000);
      stopLive = () => {
        if (timer) clearTimeout(timer);
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('online', onVisible);
      };
    };

    const now = Date.now();
    loadHistory(provider, ctx, instrument, now - (windowDays * DAY), now, {
      signal,
      onProgress: (next) => {
        if (signal.aborted) return;
        setRateWait(undefined);
        setProgress(next);
      },
      onRateWait: (seconds) => !signal.aborted && setRateWait(seconds),
    }).then((history) => {
      if (signal.aborted) return;
      if (history.length > 0 && history.every((candle) => candle.quoteVolume === 0)) {
        throw new MarketError('novolume', `${instrument.symbol} reports no traded volume, so volume bars can't be built.`);
      }
      lastClosedRef.current = history.at(-1)?.time ?? floorMinute(now) - MINUTE;
      setCandles(history);
      setPhase('ready');
      if (provider.live === 'stream' && provider.subscribe) startStream();
      else startPolling();
    }).catch((reason: unknown) => {
      if (signal.aborted || isAbort(reason)) return;
      setError(toMarketError(reason));
      setPhase('error');
    });

    return () => {
      controller.abort();
      stopLive?.();
    };
  }, [provider, instrument, windowDays, proxyTemplate, twelveDataKey, reloadToken]);

  const retry = useCallback(() => setReloadToken((token) => token + 1), []);
  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setPhase('error');
    setError(new MarketError('empty', 'Loading was cancelled.', 'cancelled'));
  }, []);

  return { phase, candles, liveMinute, progress, rateWait, error, liveStatus, liveError, lastUpdate, retry, cancel };
}
