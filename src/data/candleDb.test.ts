import { describe, expect, it } from 'vitest';
import { pack, unpack } from './candleDb';

describe('saved minute history', () => {
  it('keeps the buyers/sellers split and reads rows saved before it', () => {
    const candles = [
      { time: 0, open: 1, high: 2, low: 0.5, close: 1.5, baseVolume: 10, quoteVolume: 15, trades: 3, buyQuoteVolume: 9 },
      { time: 60_000, open: 1.5, high: 2, low: 1, close: 1, baseVolume: 4, quoteVolume: 6 },
    ];
    const back = unpack(pack(candles), false);
    expect(back[0]).toMatchObject({ trades: 3, buyQuoteVolume: 9 });
    expect(back[1].buyQuoteVolume).toBeUndefined();
    // An 8-number row from an earlier version.
    const old = Float64Array.from([0, 1, 2, 0.5, 1.5, 10, 15, 3, 60_000, 1.5, 2, 1, 1, 4, 6, -1]);
    const read = unpack(old, false, 8);
    expect(read).toHaveLength(2);
    expect(read[0]).toMatchObject({ close: 1.5, quoteVolume: 15, trades: 3 });
    expect(read[0].buyQuoteVolume).toBeUndefined();
    expect(read[1].trades).toBeUndefined();
  });
});
