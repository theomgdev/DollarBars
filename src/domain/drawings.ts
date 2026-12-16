import type { DollarBar } from './types';

/**
 * Drawings are stored as moments and prices, never as candle numbers. The same trend line stays
 * on the same moment when the candle size changes from ×1 to ×25, which is what lets one chart
 * stand in for every resolution.
 */
export type DrawingKind = 'trend' | 'ray' | 'hline' | 'vline' | 'rect' | 'fib' | 'measure' | 'note' | 'avwap';

export interface Anchor {
  time: number;
  price: number;
}

export interface Drawing {
  id: string;
  /** provider:symbol, so every chart of the market shows it. */
  key: string;
  kind: DrawingKind;
  points: Anchor[];
  color: string;
  text?: string;
  locked?: boolean;
  hidden?: boolean;
  created: number;
}

export interface ToolSpec {
  kind: DrawingKind;
  label: string;
  /** Points the tool needs: 1 places on a click, 2 takes a drag or two clicks. */
  points: 1 | 2;
  key: string;
  hint: string;
}

export const TOOLS: ToolSpec[] = [
  { kind: 'trend', label: 'Trend line', points: 2, key: 'T', hint: 'Drag from one point to another, or click twice.' },
  { kind: 'ray', label: 'Ray', points: 2, key: 'R', hint: 'A line that keeps going to the right.' },
  { kind: 'hline', label: 'Horizontal line', points: 1, key: 'H', hint: 'Click a price.' },
  { kind: 'vline', label: 'Vertical line', points: 1, key: 'V', hint: 'Click a moment.' },
  { kind: 'rect', label: 'Box', points: 2, key: 'B', hint: 'Drag across a range.' },
  { kind: 'fib', label: 'Fibonacci retracement', points: 2, key: 'F', hint: 'Drag from a swing low to a swing high, or the other way.' },
  { kind: 'measure', label: 'Measure', points: 2, key: 'M', hint: 'Shows the move, the time it took and the money that changed hands.' },
  { kind: 'avwap', label: 'Anchored VWAP', points: 1, key: 'W', hint: 'Click a candle. The line is the average price paid by every dollar since then.' },
  { kind: 'note', label: 'Note', points: 1, key: 'N', hint: 'Click where the note goes, then type.' },
];

export const DRAWING_COLORS = ['#e8b931', '#6aa9e9', '#5fbf8f', '#e5583f', '#b48ee8', '#9b9384'];

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export function toolFor(kind: DrawingKind): ToolSpec {
  return TOOLS.find((tool) => tool.kind === kind) ?? TOOLS[0];
}

/** Distance from p to the segment a–b (or the ray from a through b, when `ray`). */
export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number, ray = false): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  if (length === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / length;
  t = ray ? Math.max(0, t) : Math.min(1, Math.max(0, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Price of the line through a and b at logical position x, on the chart's own candle axis. */
export function priceOnLine(ax: number, ay: number, bx: number, by: number, x: number): number {
  if (bx === ax) return by;
  return ay + ((by - ay) * (x - ax)) / (bx - ax);
}

export interface MeasureStats {
  change: number;
  percent: number;
  candles: number;
  durationMs: number;
  traded: number;
}

/** What happened between two moments: the move, how long it took and how many dollars traded. */
export function measure(bars: readonly DollarBar[], a: Anchor, b: Anchor): MeasureStats {
  const [from, to] = a.time <= b.time ? [a, b] : [b, a];
  let candles = 0;
  let traded = 0;
  for (const bar of bars) {
    if (bar.endTime < from.time) continue;
    if (bar.startTime > to.time) break;
    candles += 1;
    // A candle the range only partly covers counts for that share of its minutes.
    const overlap = Math.min(bar.startTime + bar.durationMs, to.time) - Math.max(bar.startTime, from.time);
    const share = bar.durationMs > 0 ? Math.min(1, Math.max(0, overlap / bar.durationMs)) : 1;
    traded += bar.quoteVolume * share;
  }
  const change = b.price - a.price;
  return { change, percent: a.price ? (change / a.price) * 100 : 0, candles, durationMs: to.time - from.time, traded };
}

/** Volume-weighted average price from `time` on, one value per candle (NaN before the anchor). */
export function anchoredVwap(bars: readonly DollarBar[], time: number): number[] {
  const out = new Array<number>(bars.length).fill(Number.NaN);
  let quote = 0;
  let base = 0;
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    if (bar.startTime + bar.durationMs <= time) continue;
    quote += bar.quoteVolume;
    base += bar.baseVolume;
    out[index] = base > 0 ? quote / base : (bar.high + bar.low + bar.close) / 3;
  }
  return out;
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
