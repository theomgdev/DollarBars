import { describe, expect, it } from 'vitest';
import { fadeLayers, liquidityGrid, liquidityLevels, rowAt } from './liquidity';
import { computeIndicators, createIndicator, indicatorDef, outputShown } from './indicators';

const DAY = 86_400_000;

function flatBars(n: number, price: number, start = 0, everyMs = DAY / 24) {
  return Array.from({ length: n }, (_, i) => ({ open: price, high: price * 1.001, low: price * 0.999, close: price, time: start + i * everyMs }));
}

describe('liquidity map', () => {
  it('piles money where candles traded and only carries it forward', () => {
    const bars = [...flatBars(48, 100), ...flatBars(48, 120, 2 * DAY)];
    const grid = liquidityGrid(bars, { halfLifeDays: 7, rows: 100 });
    expect(grid.columns).toBe(96);
    const at100 = rowAt(grid, 100);
    const at120 = rowAt(grid, 120);
    // Before the move to 120 nothing sits there yet: the map never looks back.
    expect(grid.cells[47 * grid.rows + at120]).toBe(0);
    expect(grid.cells[47 * grid.rows + at100]).toBeGreaterThan(0);
    // Afterwards both levels hold money; the older one has faded a little.
    const last = (grid.columns - 1) * grid.rows;
    expect(grid.cells[last + at120]).toBeGreaterThan(0);
    expect(grid.cells[last + at100]).toBeGreaterThan(0);
    expect(grid.cells[last + at100]).toBeLessThan(grid.cells[47 * grid.rows + at100]);
  });

  it('fades by real time, with the half-life set', () => {
    const bars = [...flatBars(1, 100), { open: 200, high: 200, low: 200, close: 200, time: 7 * DAY }];
    const grid = liquidityGrid(bars, { halfLifeDays: 7, rows: 50 });
    const row = rowAt(grid, 100);
    expect(grid.cells[grid.rows + row] / grid.cells[row]).toBeCloseTo(0.5, 5);
  });

  it('patience fades like people let go: half by the setting, then a long thin tail', () => {
    const value = (t: number) => fadeLayers('patience', 3 * DAY).reduce((sum, layer) => sum + layer.weight * Math.exp(-t / layer.tau), 0);
    expect(value(0)).toBeCloseTo(1, 6);
    expect(value(3 * DAY)).toBeCloseTo(0.5, 3);
    // Slower than a 3-day half-life later on: after 30 days far more is left.
    expect(value(30 * DAY)).toBeGreaterThan(Math.pow(0.5, 10) * 20);
  });

  it('thins a level when price trades back through it', () => {
    const away = [...flatBars(24, 100), ...flatBars(24, 120, DAY)];
    const back = [...away, ...flatBars(1, 100, 2 * DAY)];
    const kept = liquidityGrid(back, { halfLifeDays: 30, rows: 80 });
    const used = liquidityGrid(back, { halfLifeDays: 30, rows: 80, consume: 0.5 });
    const row = rowAt(kept, 100);
    const last = (back.length - 1) * kept.rows;
    const before = (back.length - 2) * kept.rows;
    // Without consumption the return only adds; with it, half of what waited there leaves first.
    expect(kept.cells[last + row]).toBeGreaterThan(kept.cells[before + row]);
    expect(used.cells[last + row]).toBeLessThan(kept.cells[last + row]);
  });

  it('can lay money on the wicks only, leaving the body empty', () => {
    // Body 100–110, wicks down to 90 and up to 120.
    const bars = [{ open: 100, high: 120, low: 90, close: 110, time: 0 }];
    const grid = liquidityGrid(bars, { halfLifeDays: 7, rows: 60, bodyShare: 0, wickShare: 1 });
    expect(grid.cells[rowAt(grid, 105)]).toBe(0);
    expect(grid.cells[rowAt(grid, 95)]).toBeGreaterThan(0);
    expect(grid.cells[rowAt(grid, 115)]).toBeGreaterThan(0);
    const total = grid.cells.reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 4);
  });

  it('finds the nearest dense band above and below the close', () => {
    const bars = [...flatBars(40, 100), ...flatBars(40, 140, 2 * DAY), ...flatBars(2, 120, 4 * DAY)];
    const grid = liquidityGrid(bars, { halfLifeDays: 30, rows: 80 });
    const levels = liquidityLevels(grid, bars.map((bar) => bar.close));
    const end = bars.length - 1;
    expect(levels.above[end]).toBeGreaterThan(135);
    expect(levels.below[end]).toBeLessThan(105);
    expect(Number.isNaN(levels.densest[end])).toBe(false);
  });

  it('is an indicator with a shading and its lines off by default', () => {
    const def = indicatorDef('liquidity')!;
    const item = createIndicator('liquidity');
    expect(def.outputs.every((output) => !outputShown(def, item, output.key))).toBe(true);
    const bars = Array.from({ length: 200 }, (_, i) => {
      const close = 100 + Math.sin(i / 10) * 5;
      return { id: i, bucket: i, startTime: i * 3_600_000, endTime: (i + 1) * 3_600_000, open: close - 0.5, high: close + 1, low: close - 1, close, baseVolume: 1, quoteVolume: 100, minuteCount: 60, durationMs: 3_600_000, isComplete: true };
    });
    const [computed] = computeIndicators(bars, [item]);
    expect(computed.heat?.grid.columns).toBe(200);
    expect(computed.heat?.strength).toBeCloseTo(0.6);
    expect(computed.heat?.profile).toBe(true);
    expect(computed.series.densest).toHaveLength(200);
  });
});
