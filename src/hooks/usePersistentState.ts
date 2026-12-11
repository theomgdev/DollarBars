import { useEffect, useState } from 'react';
import type { Instrument, ProviderId } from '../domain/types';
import type { TimeZoneMode } from '../domain/format';

export interface Settings {
  theme: 'system' | 'ink' | 'paper';
  timeZone: TimeZoneMode;
  candleStyle: 'classic' | 'mono';
  showDuration: boolean;
  proxyTemplate: string;
  twelveDataKey: string;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  timeZone: 'local',
  candleStyle: 'classic',
  showDuration: true,
  proxyTemplate: '',
  twelveDataKey: '',
};

const SETTINGS_KEY = 'dollarbars:settings:v1';
const RECENTS_KEY = 'dollarbars:recents:v1';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } as T : fallback;
  } catch {
    return fallback;
  }
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void, () => void] {
  const [settings, setSettings] = useState<Settings>(() => read(SETTINGS_KEY, DEFAULT_SETTINGS));
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Private mode or full storage: settings still work for this visit.
    }
  }, [settings]);
  return [
    settings,
    (patch) => setSettings((current) => ({ ...current, ...patch })),
    () => setSettings(DEFAULT_SETTINGS),
  ];
}

export function readRecents(): Instrument[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.symbol === 'string' && typeof item.provider === 'string') : [];
  } catch {
    return [];
  }
}

export function pushRecent(instrument: Instrument): Instrument[] {
  const { provider, symbol, base, quote, name, assetClass, exchange } = instrument;
  const slim: Instrument = { provider, symbol, base, quote, name, assetClass, exchange };
  const next = [slim, ...readRecents().filter((item) => !(item.provider === provider && item.symbol === symbol))].slice(0, 8);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export interface ViewState {
  provider: ProviderId;
  symbol: string;
  windowDays: number;
  multiplier: number;
}

export function readViewFromUrl(): Partial<ViewState> {
  const params = new URLSearchParams(window.location.search);
  const windowDays = Number(params.get('w'));
  const multiplier = Number(params.get('x'));
  return {
    provider: (params.get('src') ?? undefined) as ProviderId | undefined,
    symbol: params.get('s') ?? undefined,
    windowDays: Number.isFinite(windowDays) && windowDays > 0 ? windowDays : undefined,
    multiplier: Number.isFinite(multiplier) && multiplier > 0 ? multiplier : undefined,
  };
}

export function writeViewToUrl(view: ViewState): void {
  const params = new URLSearchParams({ src: view.provider, s: view.symbol, w: String(view.windowDays), x: String(view.multiplier) });
  const next = `${window.location.pathname}?${params}${window.location.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(null, '', next);
  }
}
