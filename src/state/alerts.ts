import { useEffect, useMemo } from 'react';
import type { Instrument } from '../domain/types';
import { priceOnLine } from '../domain/drawings';
import { formatPrice, pairLabel } from '../domain/format';
import { quoteKey, quotes, watchQuotes } from '../data/priceHub';
import { logicalAt } from '../components/chartTypes';
import { drawings } from './drawings';
import { isLeader } from './leader';
import { notify } from './paper';
import { persistentStore, uid, useStore } from './store';
import { runtimes } from './workspace';

/**
 * Alerts run in this tab while it is open: there is no server to watch the market overnight.
 * They fire as a notice on screen, a short sound, and a system notification when allowed.
 */
export type AlertCondition = 'crosses' | 'above' | 'below' | 'line' | 'fast';

export interface PriceAlert {
  id: string;
  key: string;
  instrument: Instrument;
  condition: AlertCondition;
  price?: number;
  drawingId?: string;
  /** For `fast`: a candle that fills within this many minutes. */
  minutes?: number;
  repeat: 'once' | 'every';
  note: string;
  status: 'active' | 'paused' | 'done';
  created: number;
  fired: number[];
  /** Which side of the level the price was last seen on (-1 below, 1 above), kept across visits. */
  side?: number;
  /** Paused because its line was deleted. */
  orphaned?: boolean;
}

export interface AlertEvent {
  id: string;
  alertId?: string;
  key: string;
  label: string;
  text: string;
  time: number;
  price?: number;
}

interface AlertsState {
  alerts: PriceAlert[];
  log: AlertEvent[];
  sound: boolean;
  desktop: boolean;
}

const KEY = 'dollarbars:alerts:v1';

function sanitize(state: AlertsState): AlertsState {
  return {
    alerts: Array.isArray(state.alerts) ? state.alerts.filter((item) => item && typeof item.id === 'string' && item.instrument) : [],
    log: Array.isArray(state.log) ? state.log.slice(-200) : [],
    sound: state.sound !== false,
    desktop: state.desktop === true,
  };
}

export const alerts = persistentStore<AlertsState>(KEY, { alerts: [], log: [], sound: true, desktop: false }, sanitize, { sync: true });


export const CONDITIONS: Array<{ id: AlertCondition; label: string; hint: string }> = [
  { id: 'crosses', label: 'Price crosses', hint: 'Fires when the price moves through the level, either way.' },
  { id: 'above', label: 'Price rises to', hint: 'Fires when the price is at or above the level.' },
  { id: 'below', label: 'Price falls to', hint: 'Fires when the price is at or below the level.' },
  { id: 'fast', label: 'Money rushes in', hint: 'Fires when one dollar candle fills within the minutes you set: a burst of trading, whichever way price goes.' },
];

export function describeAlert(alert: PriceAlert): string {
  const market = pairLabel(alert.instrument);
  switch (alert.condition) {
    case 'crosses': return `${market} crosses ${formatPrice(alert.price ?? 0)}`;
    case 'above': return `${market} at or above ${formatPrice(alert.price ?? 0)}`;
    case 'below': return `${market} at or below ${formatPrice(alert.price ?? 0)}`;
    case 'line': {
      const drawing = drawings.get().items.find((item) => item.id === alert.drawingId);
      const name = drawing?.kind === 'hline' ? 'horizontal line' : drawing?.kind === 'ray' ? 'ray' : 'trend line';
      return drawing ? `${market} crosses your ${name}${drawing.text ? ` “${drawing.text}”` : ''}` : `${market} line (the drawing was removed)`;
    }
    case 'fast': return `${market}: a candle fills within ${alert.minutes ?? 5} min`;
    default: return market;
  }
}

export function createAlert(draft: Omit<PriceAlert, 'id' | 'created' | 'fired' | 'status' | 'key'>): PriceAlert {
  const alert: PriceAlert = { ...draft, id: uid('alr'), key: quoteKey(draft.instrument), created: Date.now(), fired: [], status: 'active' };
  alerts.set((state) => ({ ...state, alerts: [...state.alerts, alert] }));
  return alert;
}

export function updateAlert(id: string, patch: Partial<PriceAlert>): void {
  alerts.set((state) => ({ ...state, alerts: state.alerts.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
}

export function removeAlert(id: string): void {
  alerts.set((state) => ({ ...state, alerts: state.alerts.filter((item) => item.id !== id) }));
}

export function clearLog(): void {
  alerts.patch({ log: [] });
}

/* ── firing ── */

let audio: AudioContext | undefined;
function chime(): void {
  try {
    audio ??= new AudioContext();
    const now = audio.currentTime;
    for (const [offset, pitch] of [[0, 880], [0.14, 1320]] as const) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = pitch;
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.12, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.3);
      osc.connect(gain).connect(audio.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.32);
    }
  } catch {
    // No sound available; the notice still shows.
  }
}

export function announce(event: Omit<AlertEvent, 'id'>): void {
  const settings = alerts.get();
  const id = uid('evt');
  alerts.set((state) => ({ ...state, log: [...state.log.slice(-199), { ...event, id }] }));
  notify(event.text, 'plain');
  if (settings.sound) chime();
  if (settings.desktop && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(`DollarBars · ${event.label}`, { body: event.text, tag: event.alertId ?? id, silent: true });
    } catch {
      // Some browsers only allow notifications from a service worker; the notice on screen is enough.
    }
  }
}

function fire(alert: PriceAlert, price: number | undefined, detail?: string): void {
  const text = `${describeAlert(alert)}${detail ? `: ${detail}` : ''}${alert.note ? `. ${alert.note}` : ''}`;
  announce({ alertId: alert.id, key: alert.key, label: pairLabel(alert.instrument), text, time: Date.now(), price });
  updateAlert(alert.id, {
    fired: [...alert.fired.slice(-19), Date.now()],
    status: alert.repeat === 'once' ? 'done' : 'active',
  });
}

/** The price of a trend line or ray at this moment, on the candles a chart of that market shows. */
export function linePriceNow(alert: PriceAlert): number | undefined {
  const drawing = drawings.get().items.find((item) => item.id === alert.drawingId);
  if (!drawing) return undefined;
  if (drawing.kind === 'hline') return drawing.points[0].price;
  const runtime = Object.values(runtimes.get()).find((item) => quoteKey(item.instrument) === alert.key && item.bars.length > 1);
  if (!runtime || drawing.points.length < 2) return undefined;
  const [a, b] = drawing.points;
  const now = logicalAt(runtime.bars, Date.now());
  const la = logicalAt(runtime.bars, a.time);
  const lb = logicalAt(runtime.bars, b.time);
  if (drawing.kind === 'trend' || drawing.kind === 'ray') {
    // A ray only exists on its own side of the first point.
    if (drawing.kind === 'ray' && Math.sign(now - la) !== Math.sign(lb - la)) return undefined;
    return priceOnLine(la, a.price, lb, b.price, now);
  }
  return undefined;
}

/** A level the price is compared with, or undefined when the alert isn't about one. */
function levelOf(alert: PriceAlert): number | undefined {
  if (alert.condition === 'line') return linePriceNow(alert);
  return alert.price;
}

let started = false;
export function startAlertEngine(): void {
  if (started) return;
  started = true;
  const lastPrice: Record<string, number> = {};
  const lastSide: Record<string, number> = {};
  const sideOf = (alert: PriceAlert) => lastSide[alert.id] ?? (alert.side === 1 || alert.side === -1 ? alert.side : undefined);
  // At most one firing per alert in this window, so a price wobbling on the line doesn't ring ten times.
  const quiet: Record<string, number> = {};

  quotes.subscribe(() => {
    // One tab watches; two open tabs shouldn't ring twice.
    if (!isLeader()) return;
    const all = quotes.get();
    for (const alert of alerts.get().alerts) {
      if (alert.status !== 'active' || alert.condition === 'fast') continue;
      const price = all[alert.key]?.price;
      if (!price || lastPrice[alert.id] === price) continue;
      lastPrice[alert.id] = price;
      const level = levelOf(alert);
      if (level === undefined) continue;
      const before = sideOf(alert);
      const side = Math.sign(price - level) || before || 0;
      lastSide[alert.id] = side;
      // Remembered, so a reload doesn't count as a fresh crossing.
      if (side !== 0 && side !== alert.side) updateAlert(alert.id, { side });
      if (Date.now() < (quiet[alert.id] ?? 0)) continue;
      let hit = false;
      if (alert.condition === 'above') hit = price >= level && before !== undefined && before < 0;
      else if (alert.condition === 'below') hit = price <= level && before !== undefined && before > 0;
      else hit = before !== undefined && before !== 0 && side !== before;
      // A level set on the wrong side of the market fires on the first price, as the person would expect.
      if (!hit && before === undefined && ((alert.condition === 'above' && price >= level) || (alert.condition === 'below' && price <= level))) hit = true;
      if (hit) {
        quiet[alert.id] = Date.now() + 60_000;
        fire(alert, price, `now ${formatPrice(price)}`);
      }
    }
  });

  // Fast candles: watched on the candles of any open chart of the market. Only a candle that
  // closes while the chart is live counts, never one from the history that just loaded.
  const seenEnd: Record<string, number> = {};
  const firedFor: Record<string, number> = {};
  runtimes.subscribe(() => {
    if (!isLeader()) return;
    const active = alerts.get().alerts.filter((item) => item.status === 'active' && item.condition === 'fast');
    if (!active.length) return;
    for (const runtime of Object.values(runtimes.get())) {
      if (runtime.phase !== 'ready') continue;
      const key = quoteKey(runtime.instrument);
      const bar = runtime.bars.filter((item) => item.isComplete && !item.isProvisional).at(-1);
      if (!bar) continue;
      const id = `${runtime.paneId}:${key}:${runtime.multiplier}`;
      const previous = seenEnd[id];
      seenEnd[id] = bar.endTime;
      if (previous === undefined || bar.endTime <= previous) continue;
      if (Date.now() - bar.endTime > 5 * 60_000) continue;
      for (const alert of active) {
        if (alert.key !== key || firedFor[alert.id] === bar.endTime) continue;
        const limit = (alert.minutes ?? 5) * 60_000;
        if (bar.durationMs <= limit) {
          // Two charts of one market close the same candle; it rings once.
          firedFor[alert.id] = bar.endTime;
          fire(alert, bar.close, `${Math.max(1, Math.round(bar.durationMs / 60_000))} min for ×${runtime.multiplier} at ${formatPrice(bar.close)}`);
        }
      }
    }
  });

  // An alert on a deleted line pauses instead of staying silent; undoing the delete brings it back.
  drawings.subscribe(() => {
    const ids = new Set(drawings.get().items.map((item) => item.id));
    const list = alerts.get().alerts;
    const lost = list.filter((item) => item.condition === 'line' && item.drawingId && !ids.has(item.drawingId) && item.status === 'active');
    const back = list.filter((item) => item.orphaned && item.drawingId && ids.has(item.drawingId));
    if (!lost.length && !back.length) return;
    alerts.set((state) => ({
      ...state,
      alerts: state.alerts.map((item) => {
        if (lost.includes(item)) return { ...item, status: 'paused' as const, orphaned: true };
        if (back.includes(item)) return { ...item, status: 'active' as const, orphaned: undefined };
        return item;
      }),
    }));
    if (lost.length) notify(lost.length === 1 ? 'The alert on that line is paused, since the line is gone. Undo brings both back.' : `${lost.length} alerts on deleted lines are paused.`);
  });
}

/** Keeps prices flowing for every market with a live alert. */
export function useAlertFeed(): void {
  const list = useStore(alerts, (state) => state.alerts);
  const instruments = useMemo(() => {
    const map = new Map<string, Instrument>();
    for (const alert of list) if (alert.status === 'active') map.set(alert.key, alert.instrument);
    return [...map.values()];
  }, [list]);
  const signature = instruments.map(quoteKey).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => watchQuotes(instruments), [signature]);
}
