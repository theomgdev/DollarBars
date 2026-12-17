import { useMemo, useRef } from 'react';
import type { DollarBar, Instrument } from '../domain/types';
import { impactAt, marketWords, mentions, moveScale, type Impact } from '../domain/impact';
import type { Headline } from '../data/news';
import { quoteKey } from '../data/priceHub';
import { feeds, newsPrefs, type MarketEvent } from '../state/news';
import { useStore } from '../state/store';

export interface ScoredHeadline extends Headline {
  impact?: Impact;
  names: boolean;
  /** Newer than the last closed candle: the market's answer isn't in yet. */
  waiting: boolean;
}

export interface ScoredEvent extends MarketEvent {
  impact?: Impact;
  waiting: boolean;
}

/**
 * Closed candles only, and the same array until a new candle closes: live ticks must not
 * re-measure hundreds of headlines every second.
 */
export function useClosedBars(bars: readonly DollarBar[]): DollarBar[] {
  const ref = useRef<DollarBar[]>([]);
  return useMemo(() => {
    let end = bars.length;
    while (end > 0 && !bars[end - 1].isComplete) end -= 1;
    const previous = ref.current;
    const last = bars[end - 1];
    if (previous.length === end && (end === 0 || (previous[end - 1].id === last.id && previous[0].startTime === bars[0].startTime && previous[end - 1].close === last.close))) return previous;
    ref.current = bars.slice(0, end);
    return ref.current;
  }, [bars]);
}

/** Headlines and the person's own events for one market, each with how the market answered. */
export function useNews(instrument: Instrument, allBars: readonly DollarBar[]) {
  const bars = useClosedBars(allBars);
  const key = quoteKey(instrument);
  const feed = useStore(feeds, (all) => all[key]);
  const prefs = useStore(newsPrefs);
  const span = prefs.horizon * 60_000;
  const scale = useMemo(() => moveScale(bars, span), [bars, span]);
  const usual = scale.usual;
  const words = useMemo(() => marketWords(instrument.base, instrument.name), [instrument.base, instrument.name]);

  const lastEnd = bars.length ? bars[bars.length - 1].startTime + bars[bars.length - 1].durationMs : 0;
  const headlines = useMemo<ScoredHeadline[]>(() => (feed?.items ?? []).map((item) => {
    const impact = impactAt(bars, item.time, span, scale);
    return { ...item, names: mentions(`${item.title} ${item.summary ?? ''}`, words), impact, waiting: !impact && item.time >= lastEnd };
  }), [feed, bars, span, scale, words, lastEnd]);

  const events = useMemo<ScoredEvent[]>(() => prefs.events
    .filter((event) => event.key === '' || event.key === key)
    .map((event) => {
      const impact = event.time <= Date.now() ? impactAt(bars, event.time, span, scale) : undefined;
      return { ...event, impact, waiting: !impact && event.time >= lastEnd };
    }),
  [prefs.events, key, bars, span, scale, lastEnd]);

  return { key, feed, prefs, headlines, events, usual, bars };
}
