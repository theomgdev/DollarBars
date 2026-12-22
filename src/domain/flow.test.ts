import { describe, expect, it } from 'vitest';
import type { MinuteCandle } from './types';
import { readFlow, signalText } from './flow';

const MIN = 60_000;
const END = 1_800_000_000_000 - (1_800_000_000_000 % MIN);

/** Two days of minutes: steady turnover and a gentle wiggle, then the last hour as given. */
function market(lastHour: (minute: number, price: number) => { quote: number; price: number }): MinuteCandle[] {
  const out: MinuteCandle[] = [];
  let price = 100;
  for (let i = 48 * 60; i > 0; i -= 1) {
    const time = END - i * MIN;
    const minuteIndex = 48 * 60 - i;
    let quote = 1000;
    let next = 100 + Math.sin(minuteIndex / 30) * 0.3;
    if (i <= 60) ({ quote, price: next } = lastHour(60 - i, price));
    out.push({ time, open: price, high: Math.max(price, next), low: Math.min(price, next), close: next, baseVolume: quote / next, quoteVolume: quote });
    price = next;
  }
  return out;
}

describe('readFlow', () => {
  it('reads a normal hour as normal', () => {
    const read = readFlow(market((_, p) => ({ quote: 1000, price: p })), END)!;
    expect(read.pace).toBeCloseTo(1, 1);
    expect(read.signal).toBe('normal');
    expect(read.hourly).toHaveLength(48);
  });

  it('calls heavy flow with a big rise running, and heavy flow with a flat price absorbing', () => {
    const running = readFlow(market((m) => ({ quote: 4000, price: 100 + m * 0.05 })), END)!;
    expect(running.pace).toBeGreaterThan(3);
    expect(running.signal).toBe('running');
    const absorbing = readFlow(market((_, p) => ({ quote: 4000, price: p })), END)!;
    expect(absorbing.signal).toBe('absorbing');
  });

  it('notices a market that went quiet or closed', () => {
    expect(readFlow(market((_, p) => ({ quote: 100, price: p })), END)!.signal).toBe('asleep');
    expect(readFlow(market((_, p) => ({ quote: 1000, price: p })), END + 40 * MIN)!.signal).toBe('closed');
  });
});

describe('readFlow with buyers and sellers', () => {
  it('names the side being absorbed and the share bought', () => {
    const candles = market((_, p) => ({ quote: 4000, price: p })).map((c, i, all) => ({ ...c, buyQuoteVolume: c.quoteVolume * (i >= all.length - 60 ? 0.62 : 0.5) }));
    const read = readFlow(candles, END)!;
    expect(read.signal).toBe('absorbing');
    expect(read.bought1h).toBeCloseTo(0.62, 2);
    expect(read.pushing).toBe('buyers');
    expect(signalText(read).label).toBe('Buyers absorbed');
    const plain = readFlow(market((_, p) => ({ quote: 4000, price: p })), END)!;
    expect(plain.bought1h).toBeUndefined();
    expect(signalText(plain).label).toBe('Absorbing');
  });
});
