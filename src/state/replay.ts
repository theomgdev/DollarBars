import { createStore } from './store';

export type ReplaySpeed = 1 | 2 | 5 | 10;
export const REPLAY_SPEEDS: ReplaySpeed[] = [1, 2, 5, 10];

export interface PracticeTrade {
  side: 1 | -1;
  entry: number;
  exit: number;
  entryTime: number;
  exitTime: number;
  /** Percent gained on the money put in, before fees. */
  pnl: number;
}

export interface PracticePosition {
  side: 1 | -1;
  entry: number;
  entryTime: number;
}

export interface Replay {
  /** How many closed candles are on screen; the next one is hidden until you step. */
  count: number;
  /** Furthest candle shown so far. Practice calls are only taken there, not after a peek ahead. */
  reached: number;
  playing: boolean;
  speed: ReplaySpeed;
  position?: PracticePosition;
  trades: PracticeTrade[];
}

/** Replays per pane. Not saved: a reload brings the chart back to the present. */
export const replays = createStore<Record<string, Replay>>({});

export function startReplay(paneId: string, count: number): void {
  replays.set((state) => ({ ...state, [paneId]: { count: Math.max(1, Math.round(count)), reached: Math.max(1, Math.round(count)), playing: false, speed: 2, trades: [] } }));
}

export function stopReplay(paneId: string): void {
  replays.set((state) => {
    if (!state[paneId]) return state;
    const next = { ...state };
    delete next[paneId];
    return next;
  });
}

export function patchReplay(paneId: string, patch: Partial<Replay>): void {
  replays.set((state) => (state[paneId] ? { ...state, [paneId]: { ...state[paneId], ...patch } } : state));
}

/** Moves the replay by `delta` candles, within [1, total]; stops playing at the present. */
export function stepReplay(paneId: string, delta: number, total: number): void {
  replays.set((state) => {
    const current = state[paneId];
    if (!current) return state;
    const count = Math.min(total, Math.max(1, current.count + delta));
    return { ...state, [paneId]: { ...current, count, reached: Math.max(current.reached ?? count, count), playing: current.playing && count < total } };
  });
}

/** Opens a practice position, or closes the opposite one first. */
/** True when the screen shows the newest candle reached, so a call can't use a peek at what came next. */
export function canPractice(replay: Replay): boolean {
  return replay.count >= (replay.reached ?? replay.count);
}

export function practiceEnter(paneId: string, side: 1 | -1, price: number, time: number): void {
  const current = replays.get()[paneId];
  if (!current || !canPractice(current)) return;
  if (current.position?.side === side) return;
  if (current.position) practiceExit(paneId, price, time);
  patchReplay(paneId, { position: { side, entry: price, entryTime: time } });
}

export function practiceExit(paneId: string, price: number, time: number): void {
  const current = replays.get()[paneId];
  if (!current?.position || !canPractice(current) || time < current.position.entryTime) return;
  const { side, entry, entryTime } = current.position;
  const trade: PracticeTrade = { side, entry, exit: price, entryTime, exitTime: time, pnl: side * (price / entry - 1) * 100 };
  patchReplay(paneId, { position: undefined, trades: [...current.trades, trade] });
}

/** Compounded result of the closed practice trades, in percent. */
export function practiceResult(trades: PracticeTrade[]): { total: number; wins: number } {
  let growth = 1;
  let wins = 0;
  for (const trade of trades) {
    growth *= 1 + trade.pnl / 100;
    if (trade.pnl > 0) wins += 1;
  }
  return { total: (growth - 1) * 100, wins };
}
