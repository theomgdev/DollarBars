import { beforeAll, describe, expect, it } from 'vitest';
import type { ScriptsState } from './scripts';

type ScriptsModule = typeof import('./scripts');
let mod: ScriptsModule;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.window ??= { addEventListener() {} };
  g.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  mod = await import('./scripts');
});

const base = (mine: { id: string; source: string }[]): ScriptsState => ({
  mine: mine.map((item) => ({ ...item, updated: 0 })), openId: mine[0]?.id ?? '', studies: [], strategyInputs: {}, testSettings: {}, showTrades: true,
});

describe('script library links', () => {
  it('finds the scripts that use() a name', () => {
    const state = base([
      { id: 'a', source: "indicator({ name: 'Pulse' })" },
      { id: 'b', source: "indicator({ name: 'Wrapper' }); const p = use( \"Pulse\", {}).value;" },
      { id: 'c', source: "indicator({ name: 'Other' }); use('Pulse 2')" },
    ]);
    expect(mod.usersOf('Pulse', state, 'a')).toEqual(['Wrapper']);
    // The built-in Ensemble example uses Trend rider.
    expect(mod.usersOf('Trend rider', state)).toContain('Ensemble');
    expect(mod.namesakes('Pulse', state, 'b').map((item) => item.id)).toEqual(['a']);
  });

  it('forgets a deleted strategy’s settings', () => {
    mod.scripts.set({ ...base([{ id: 's1', source: "strategy({ name: 'S' })" }]), strategyInputs: { s1: { n: 3 }, keep: { n: 1 } }, testSettings: { s1: { feeBps: 9 } } });
    mod.deleteScript('s1');
    const state = mod.scripts.get();
    expect(state.mine).toHaveLength(0);
    expect(state.strategyInputs).toEqual({ keep: { n: 1 } });
    expect(state.testSettings).toEqual({});
  });
});
