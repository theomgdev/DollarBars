import { describe, expect, it } from 'vitest';
import { practiceEnter, practiceExit, practiceResult, replays, startReplay, stepReplay, stopReplay } from './replay';

describe('replay', () => {
  it('steps within the loaded candles and stops playing at the present', () => {
    startReplay('p', 10);
    replays.set((state) => ({ ...state, p: { ...state.p, playing: true } }));
    stepReplay('p', -20, 12);
    expect(replays.get().p.count).toBe(1);
    stepReplay('p', 30, 12);
    expect(replays.get().p.count).toBe(12);
    expect(replays.get().p.playing).toBe(false);
    stopReplay('p');
    expect(replays.get().p).toBeUndefined();
  });

  it('keeps a practice record, flipping sides in one move', () => {
    startReplay('q', 5);
    practiceEnter('q', 1, 100, 1);
    practiceEnter('q', -1, 110, 2);
    practiceExit('q', 99, 3);
    const { trades, position } = replays.get().q;
    expect(position).toBeUndefined();
    expect(trades.map((trade) => Math.round(trade.pnl))).toEqual([10, 10]);
    expect(practiceResult(trades).total).toBeCloseTo(21, 0);
    expect(practiceResult(trades).wins).toBe(2);
  });

  it('takes no practice call after a peek ahead until the newest candle is back on screen', () => {
    startReplay('r', 5);
    stepReplay('r', 3, 20);
    stepReplay('r', -2, 20);
    practiceEnter('r', 1, 100, 1);
    expect(replays.get().r.position).toBeUndefined();
    stepReplay('r', 2, 20);
    practiceEnter('r', 1, 100, 10);
    expect(replays.get().r.position?.entry).toBe(100);
    practiceExit('r', 120, 5);
    expect(replays.get().r.trades).toHaveLength(0);
  });
});
