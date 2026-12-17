import type { Instrument } from '../domain/types';
import { binance } from '../data/providers/binance';
import { persistentStore, uid } from './store';

export interface WatchList {
  id: string;
  name: string;
  items: Instrument[];
}

export interface WatchState {
  lists: WatchList[];
  active: string;
}

function slim(instrument: Instrument): Instrument {
  const { provider, symbol, base, quote, name, assetClass, exchange } = instrument;
  return { provider, symbol, base, quote, name, assetClass, exchange };
}

function starter(): WatchState {
  const pick = (symbol: string) => binance.featured.find((item) => item.symbol === symbol) ?? binance.fromSymbol(symbol);
  const items = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT'].map(pick).map(slim);
  const id = uid('list');
  return { lists: [{ id, name: 'Crypto majors', items }], active: id };
}

function sanitize(value: unknown): WatchState {
  const fallback = starter();
  if (!value || typeof value !== 'object') return fallback;
  const raw = value as Partial<WatchState>;
  const lists = Array.isArray(raw.lists)
    ? raw.lists
      .filter((list): list is WatchList => Boolean(list && typeof list.id === 'string' && Array.isArray(list.items)))
      .map((list) => ({ id: list.id, name: String(list.name || 'List'), items: list.items.filter((item) => item && typeof item.symbol === 'string' && typeof item.provider === 'string').map(slim) }))
    : [];
  if (!lists.length) return fallback;
  const active = lists.some((list) => list.id === raw.active) ? raw.active! : lists[0].id;
  return { lists, active };
}

export const watchlists = persistentStore<WatchState>('dollarbars:watchlists:v1', starter(), sanitize, { sync: true });

const same = (a: Instrument, b: Instrument) => a.provider === b.provider && a.symbol === b.symbol;

export function activeList(state = watchlists.get()): WatchList {
  return state.lists.find((list) => list.id === state.active) ?? state.lists[0];
}

export function isWatched(instrument: Instrument, state = watchlists.get()): boolean {
  return activeList(state).items.some((item) => same(item, instrument));
}

function editActive(edit: (items: Instrument[]) => Instrument[]) {
  watchlists.set((state) => ({
    ...state,
    lists: state.lists.map((list) => (list.id === state.active ? { ...list, items: edit(list.items) } : list)),
  }));
}

export function addToWatchlist(instrument: Instrument): void {
  editActive((items) => (items.some((item) => same(item, instrument)) ? items : [...items, slim(instrument)]));
}

export function removeFromWatchlist(instrument: Instrument): void {
  editActive((items) => items.filter((item) => !same(item, instrument)));
}

export function toggleWatch(instrument: Instrument): void {
  if (isWatched(instrument)) removeFromWatchlist(instrument); else addToWatchlist(instrument);
}

export function moveInWatchlist(from: number, to: number): void {
  editActive((items) => {
    if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
  });
}

export function createList(name: string): void {
  const id = uid('list');
  watchlists.set((state) => ({ lists: [...state.lists, { id, name: name.trim() || 'New list', items: [] }], active: id }));
}

export function renameList(id: string, name: string): void {
  watchlists.set((state) => ({ ...state, lists: state.lists.map((list) => (list.id === id ? { ...list, name: name.trim() || list.name } : list)) }));
}

export function deleteList(id: string): void {
  watchlists.set((state) => {
    if (state.lists.length <= 1) return state;
    const lists = state.lists.filter((list) => list.id !== id);
    return { lists, active: state.active === id ? lists[0].id : state.active };
  });
}

export function selectList(id: string): void {
  watchlists.patch({ active: id });
}
