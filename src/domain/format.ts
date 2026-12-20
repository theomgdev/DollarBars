const CURRENCY_SIGNS: Record<string, string> = {
  USD: '$', USDT: '$', USDC: '$', FDUSD: '$', TUSD: '$', BUSD: '$', DAI: '$', USDE: '$',
  EUR: '€', GBP: '£', JPY: '¥', TRY: '₺', BRL: 'R$', INR: '₹', KRW: '₩',
};

export function currencySign(code: string): string | undefined {
  return CURRENCY_SIGNS[code.toUpperCase()];
}

/** Compact money: $62.4M, ₺1.2B, 0.83 BTC. */
export function formatNotional(value: number, currency = 'USD'): string {
  if (!Number.isFinite(value)) return '—';
  const steps: Array<[string, number]> = [['T', 1e12], ['B', 1e9], ['M', 1e6], ['K', 1e3], ['', 1]];
  let index = steps.findIndex(([, size]) => Math.abs(value) >= size);
  if (index < 0) index = steps.length - 1;
  const digitsFor = (scaled: number) => (Math.abs(scaled) >= 100 ? 0 : Math.abs(scaled) >= 10 ? 1 : 2);
  const round = (scaled: number) => Number(scaled.toFixed(digitsFor(scaled)));
  // 999,999 rounds to 1000K; it reads as $1M.
  if (index > 0 && Math.abs(round(value / steps[index][1])) >= 1000) index -= 1;
  const [suffix, divisor] = steps[index];
  const scaled = value / divisor;
  const number = `${scaled.toLocaleString('en-US', { maximumFractionDigits: digitsFor(scaled) })}${suffix}`;
  const sign = currencySign(currency);
  if (sign) return `${sign}${number}`;
  return currency ? `${number} ${currency}` : number;
}

/** Decimals a price needs to stay readable: BTC 2, XRP 4, SHIB 9. */
export function priceDecimals(reference: number): number {
  if (!Number.isFinite(reference) || reference <= 0) return 2;
  return Math.min(10, Math.max(2, 4 - Math.floor(Math.log10(reference))));
}

export function formatPrice(price: number, decimals = priceDecimals(price)): string {
  if (!Number.isFinite(price)) return '—';
  return price.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function formatPercent(value: number | undefined, digits = 2): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(digits)}%`;
}

export function formatDuration(durationMs: number): string {
  const totalMinutes = Math.max(0, Math.round(durationMs / 60_000));
  if (totalMinutes < 60) return `${totalMinutes || 1} min`;
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  if (days) return hours ? `${days}d ${hours}h` : `${days}d`;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

export function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

export type TimeZoneMode = 'local' | 'utc';

function formatter(mode: TimeZoneMode, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: mode === 'utc' ? 'UTC' : undefined, hour12: false });
}

const cache = new Map<string, Intl.DateTimeFormat>();
function cached(mode: TimeZoneMode, kind: string, options: Intl.DateTimeFormatOptions) {
  const key = `${mode}:${kind}`;
  let value = cache.get(key);
  if (!value) {
    value = formatter(mode, options);
    cache.set(key, value);
  }
  return value;
}

export function formatClock(time: number, mode: TimeZoneMode): string {
  return cached(mode, 'clock', { hour: '2-digit', minute: '2-digit' }).format(time);
}

export function formatDay(time: number, mode: TimeZoneMode): string {
  return cached(mode, 'day', { day: 'numeric', month: 'short' }).format(time);
}

export function formatDateTime(time: number, mode: TimeZoneMode): string {
  return cached(mode, 'datetime', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(time);
}

export function dayKey(time: number, mode: TimeZoneMode): string {
  return cached(mode, 'daykey', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(time);
}

export function relativeAge(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)}h ago`;
}

export function pairLabel(item: { base: string; quote: string; symbol: string }): string {
  return item.quote ? `${item.base} / ${item.quote}` : item.symbol;
}

const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

/** An indicator reading: price-like values use the instrument's decimals, oscillators two, totals compact. */
export function formatIndicatorValue(value: number | undefined, format: 'price' | 'fixed' | 'compact' | 'percent' | 'share', decimals: number): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (format === 'percent') return formatPercent(value);
  if (format === 'share') return `${Math.round(value)}%`;
  if (format === 'compact') return compactNumber.format(value);
  return formatPrice(value, format === 'fixed' ? 2 : decimals);
}

/** Account money: exact to the cent below a million ($10,234.56), compact above. */
export function formatMoney(value: number, signed = false): string {
  if (!Number.isFinite(value)) return '—';
  const sign = value < 0 ? '−' : signed ? '+' : '';
  const absolute = Math.abs(value);
  if (absolute >= 1e6) return `${sign}${formatNotional(absolute)}`;
  return `${sign}$${absolute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
