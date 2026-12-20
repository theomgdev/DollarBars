/** Loads the study's bars: gzipped CSVs built by the research data job (see README.md here). */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { PriceBar } from '../../src/domain/allocation';

export interface Series {
  symbol: string;
  kind: 'dollar' | 'time';
  bars: PriceBar[];
}

const DAY = 86_400_000;

export function loadSeries(dir: string, symbol: string, kind: 'dollar' | 'time'): Series[] {
  const file = `${dir}/${symbol}.${kind === 'dollar' ? 'dollar48' : 'time30'}.csv.gz`;
  const text = gunzipSync(readFileSync(file)).toString();
  const lines = text.split('\n');
  const bars: PriceBar[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const p = lines[i].split(',');
    if (p.length < 6) continue;
    const t = Number(p[0]);
    // Dollar rows carry the open time of their last minute; time rows the slot start.
    const time = kind === 'dollar' ? t + 60_000 : t + 1_800_000;
    bars.push({ time, open: +p[1], high: +p[2], low: +p[3], close: +p[4] });
  }
  // Split at long halts (delisting, relaunch under the same ticker): never bridge a gap with one return.
  const out: Series[] = [];
  let start = 0;
  for (let i = 1; i <= bars.length; i += 1) {
    if (i === bars.length || bars[i].time - bars[i - 1].time > 3 * DAY) {
      const part = bars.slice(start, i);
      if (part.length > 500) out.push({ symbol: out.length ? `${symbol}#${out.length + 1}` : symbol, kind, bars: part });
      start = i;
    }
  }
  return out;
}

export function symbols(dir: string): string[] {
  return readdirSync(dir).filter((f) => f.endsWith('.dollar48.csv.gz')).map((f) => f.replace('.dollar48.csv.gz', '')).sort();
}

/** Merges consecutive bars k at a time (coarser candles from finer ones). */
export function coarsen(bars: PriceBar[], k: number): PriceBar[] {
  if (k <= 1) return bars;
  const out: PriceBar[] = [];
  for (let i = 0; i + k <= bars.length; i += k) {
    let high = -Infinity;
    let low = Infinity;
    for (let j = i; j < i + k; j += 1) {
      high = Math.max(high, bars[j].high);
      low = Math.min(low, bars[j].low);
    }
    out.push({ time: bars[i + k - 1].time, open: bars[i].open, high, low, close: bars[i + k - 1].close });
  }
  return out;
}
