import { describe, expect, it } from 'vitest';
import { formatDuration, formatNotional, formatPercent, formatPrice, pairLabel, priceDecimals } from './format';

describe('format', () => {
  it('picks enough decimals for tiny prices so O/H/L/C stay distinct', () => {
    expect(priceDecimals(93_000)).toBe(2);
    expect(priceDecimals(3.1)).toBe(4);
    expect(priceDecimals(0.0000123)).toBe(9);
    expect(formatPrice(0.0000123456, priceDecimals(0.0000123))).toBe('0.000012346');
  });

  it('formats money with the right sign and magnitude', () => {
    expect(formatNotional(62_400_000, 'USDT')).toBe('$62.4M');
    expect(formatNotional(1_250_000_000, 'TRY')).toBe('₺1.25B');
    expect(formatNotional(950, 'EUR')).toBe('€950');
  });

  it('formats percents with a real minus sign', () => {
    expect(formatPercent(1.234)).toBe('+1.23%');
    expect(formatPercent(-0.5)).toBe('−0.50%');
    expect(formatPercent(undefined)).toBe('—');
  });

  it('formats durations for people', () => {
    expect(formatDuration(5 * 60_000)).toBe('5 min');
    expect(formatDuration(65 * 60_000)).toBe('1h 5m');
    expect(formatDuration((51 * 60) * 60_000)).toBe('2d 3h');
  });

  it('labels pairs, and symbols without a quote', () => {
    expect(pairLabel({ base: 'BTC', quote: 'USDT', symbol: 'BTCUSDT' })).toBe('BTC / USDT');
    expect(pairLabel({ base: '^GSPC', quote: '', symbol: '^GSPC' })).toBe('^GSPC');
  });

  it('moves to the next unit when rounding reaches a thousand', () => {
    expect(formatNotional(999_999)).toBe('$1M');
    expect(formatNotional(999_499_999)).toBe('$999M');
    expect(formatNotional(999.999)).toBe('$1K');
    expect(formatNotional(12_345)).toBe('$12.3K');
  });
});
