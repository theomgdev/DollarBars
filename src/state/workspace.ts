import type { DollarBar, Instrument, MinuteCandle } from '../domain/types';
import type { Provider } from '../data/providers';
import type { LiveStatus } from '../hooks/useMarketData';
import { providerById } from '../data/providers';
import { binance } from '../data/providers/binance';
import { readViewFromUrl } from '../hooks/usePersistentState';
import { createStore, persistentStore, uid } from './store';

export const WINDOWS = [
  { key: '1', label: '1D', days: 1, long: '24 hours' },
  { key: '2', label: '3D', days: 3, long: '3 days' },
  { key: '3', label: '7D', days: 7, long: '7 days' },
  { key: '4', label: '30D', days: 30, long: '30 days' },
  { key: '5', label: '90D', days: 90, long: '90 days' },
];
export const MULTIPLIERS = [1, 2, 5, 10, 25];

export type LayoutId = '1' | '2h' | '2v' | '3' | '4';
export const LAYOUTS: Array<{ id: LayoutId; label: string; panes: number }> = [
  { id: '1', label: 'One chart', panes: 1 },
  { id: '2h', label: 'Two side by side', panes: 2 },
  { id: '2v', label: 'Two stacked', panes: 2 },
  { id: '3', label: 'One large, two small', panes: 3 },
  { id: '4', label: 'Four charts', panes: 4 },
];

export interface PaneView {
  id: string;
  instrument: Instrument;
  windowDays: number;
  multiplier: number;
  /** Other markets drawn against this one, on this market's candle clock. */
  compare?: Instrument[];
}

export type DockTab = 'watchlist' | 'compass' | 'trade' | 'details' | 'news' | 'alerts' | 'screener' | 'objects';
export type DrawerTab = 'editor' | 'tester' | 'orders' | 'journal';

export interface Workspace {
  layout: LayoutId;
  panes: PaneView[];
  active: string;
  dockOpen: boolean;
  dockTab: DockTab;
  dockWidth: number;
  drawerOpen: boolean;
  drawerTab: DrawerTab;
  drawerHeight: number;
  /** Panes follow the active pane's market. */
  syncSymbol: boolean;
  /** Crosshair time is shared between panes. */
  syncCrosshair: boolean;
}

function slim(instrument: Instrument): Instrument {
  const { provider, symbol, base, quote, name, assetClass, exchange } = instrument;
  return { provider, symbol, base, quote, name, assetClass, exchange };
}

export const MAX_COMPARE = 3;

export function newPane(instrument: Instrument, windowDays = 7, multiplier = 1): PaneView {
  return { id: uid('pane'), instrument: slim(instrument), windowDays, multiplier };
}

const SECOND_MARKETS = ['ETHUSDT', 'SOLUSDT', 'XRPUSDT'];

function fromUrl(): Partial<PaneView> | undefined {
  const url = readViewFromUrl();
  if (!url.provider && !url.symbol) return undefined;
  const provider = providerById(url.provider) ?? binance;
  const instrument = url.symbol ? provider.fromSymbol(url.symbol) : provider.featured[0];
  const windowDays = WINDOWS.some((item) => item.days === url.windowDays) ? Math.min(url.windowDays!, provider.maxHistoryDays) : 7;
  const multiplier = MULTIPLIERS.includes(url.multiplier ?? 0) ? url.multiplier! : 1;
  return { instrument, windowDays, multiplier };
}

function defaults(): Workspace {
  const pane = newPane(binance.featured[0]);
  return {
    layout: '1',
    panes: [pane],
    active: pane.id,
    dockOpen: true,
    dockTab: 'watchlist',
    dockWidth: 320,
    drawerOpen: false,
    drawerTab: 'editor',
    drawerHeight: 300,
    syncSymbol: false,
    syncCrosshair: true,
  };
}

function sanitize(value: Workspace): Workspace {
  const base = defaults();
  const panes = Array.isArray(value.panes)
    ? value.panes.filter((pane) => pane && pane.instrument && providerById(pane.instrument.provider)).map((pane) => ({
      id: typeof pane.id === 'string' ? pane.id : uid('pane'),
      instrument: slim(pane.instrument),
      windowDays: WINDOWS.some((item) => item.days === pane.windowDays) ? pane.windowDays : 7,
      multiplier: MULTIPLIERS.includes(pane.multiplier) ? pane.multiplier : 1,
      compare: Array.isArray(pane.compare)
        ? pane.compare.filter((item) => item && providerById(item.provider)).slice(0, MAX_COMPARE).map(slim)
        : undefined,
    }))
    : [];
  const result: Workspace = {
    ...base,
    ...value,
    panes: panes.length ? panes : base.panes,
    layout: LAYOUTS.some((item) => item.id === value.layout) ? value.layout : '1',
    dockWidth: Math.min(560, Math.max(260, Number(value.dockWidth) || 320)),
    drawerHeight: Math.min(900, Math.max(160, Number(value.drawerHeight) || 300)),
  };
  if (!result.panes.some((pane) => pane.id === result.active)) result.active = result.panes[0].id;
  return result;
}

export const workspace = persistentStore<Workspace>('dollarbars:workspace:v1', defaults(), sanitize);

// A shared link opens on its market, in the active pane.
{
  const linked = fromUrl();
  if (linked) {
    const state = workspace.get();
    workspace.set({
      ...state,
      panes: state.panes.map((pane) => (pane.id === state.active ? { ...pane, ...linked, instrument: slim(linked.instrument!) } : pane)),
    });
  }
}

export function layoutPaneCount(layout: LayoutId): number {
  return LAYOUTS.find((item) => item.id === layout)?.panes ?? 1;
}

export function setLayout(layout: LayoutId): void {
  workspace.set((state) => {
    const count = layoutPaneCount(layout);
    const panes = [...state.panes];
    const used = new Set(panes.map((pane) => pane.instrument.symbol));
    while (panes.length < count) {
      const symbol = SECOND_MARKETS.find((item) => !used.has(item)) ?? 'BTCUSDT';
      used.add(symbol);
      const template = panes.find((pane) => pane.id === state.active) ?? panes[0];
      const instrument = template.instrument.provider === 'binance' ? binance.fromSymbol(symbol) : template.instrument;
      panes.push(newPane(instrument, template.windowDays, template.multiplier));
    }
    return { ...state, layout, panes };
  });
}

export function updatePane(id: string, patch: Partial<Omit<PaneView, 'id'>>): void {
  workspace.set((state) => {
    const target = state.panes.find((pane) => pane.id === id);
    if (!target) return state;
    const next = { ...target, ...patch, ...(patch.instrument ? { instrument: slim(patch.instrument) } : {}) };
    const panes = state.panes.map((pane) => {
      if (pane.id === id) return next;
      // With symbol sync on, every visible pane follows a market change.
      if (patch.instrument && state.syncSymbol) return { ...pane, instrument: next.instrument };
      return pane;
    });
    return { ...state, panes };
  });
}

export function setActivePane(id: string): void {
  if (workspace.get().active !== id) workspace.patch({ active: id });
}

export function visiblePanes(state: Workspace): PaneView[] {
  return state.panes.slice(0, layoutPaneCount(state.layout));
}

export function activePaneView(state: Workspace): PaneView {
  return visiblePanes(state).find((pane) => pane.id === state.active) ?? state.panes[0];
}

/* ── what each mounted pane currently shows, for the panels around it ── */

export interface PaneRuntime {
  paneId: string;
  instrument: Instrument;
  provider: Provider;
  phase: 'loading' | 'ready' | 'error';
  candles: MinuteCandle[];
  bars: DollarBar[];
  threshold: number;
  unit: number;
  multiplier: number;
  windowDays: number;
  decimals: number;
  lastPrice?: number;
  /** Close of the last candle on screen while the pane replays the past. */
  replayPrice?: number;
  liveMinute?: MinuteCandle;
  hovered?: DollarBar;
  liveStatus: LiveStatus;
  liveError?: string;
  lastUpdate?: number;
}

export const runtimes = createStore<Record<string, PaneRuntime>>({});

export function publishRuntime(runtime: PaneRuntime): void {
  runtimes.set((current) => ({ ...current, [runtime.paneId]: runtime }));
}

export function dropRuntime(paneId: string): void {
  runtimes.set((current) => {
    if (!(paneId in current)) return current;
    const next = { ...current };
    delete next[paneId];
    return next;
  });
}

/** Crosshair time shared between panes (ms), with the pane that set it. */
export const crosshair = createStore<{ time?: number; source?: string }>({});

/** A request to bring a moment into view on a chart (from news, bursts, the journal …). */
export const reveal = createStore<{ paneId: string; time: number; seq: number } | null>(null);

export function revealTime(time: number, paneId = workspace.get().active): void {
  reveal.set({ paneId, time, seq: (reveal.get()?.seq ?? 0) + 1 });
}

/** Draws another market against a pane's market; the oldest goes when there are already three. */
export function addCompare(paneId: string, instrument: Instrument): void {
  const pane = workspace.get().panes.find((item) => item.id === paneId);
  if (!pane) return;
  const same = (item: Instrument) => item.provider === instrument.provider && item.symbol === instrument.symbol;
  if (same(pane.instrument) || pane.compare?.some(same)) return;
  updatePane(paneId, { compare: [...(pane.compare ?? []), slim(instrument)].slice(-MAX_COMPARE) });
}

export function removeCompare(paneId: string, symbol?: string): void {
  const pane = workspace.get().panes.find((item) => item.id === paneId);
  if (!pane) return;
  updatePane(paneId, { compare: symbol ? (pane.compare ?? []).filter((item) => `${item.provider}:${item.symbol}` !== symbol) : [] });
}
