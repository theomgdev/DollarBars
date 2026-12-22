/**
 * DollarScript: indicators and strategies written in plain JavaScript, run candle by candle.
 *
 *   indicator({ name, overlay, inputs, onBar(ctx) { return value or { key: value } } })
 *   strategy({ name, inputs, universe, onBar(ctx) { return targetWeight } })
 *   strategy({ universe: [...], onTicker(ctx) { return score }, onPortfolio(ctx) { return { SYMBOL: weight } } })
 *
 * Any script can call another one, or a built-in indicator, with ctx.use(name, inputs).
 */
import { INDICATORS } from '../domain/indicators';
import type { DollarBar } from '../domain/types';
import { createTa, type Ta } from './ta';
import type { InputSpec, InputValue, PlotSpec, ScriptAlert, ScriptBar, ScriptError, ScriptMarker, ScriptMeta, SeriesOutput } from './types';

export class ScriptFailure extends Error {
  constructor(readonly detail: ScriptError) {
    super(detail.message);
  }
}

interface RawSpec {
  name?: string;
  description?: string;
  overlay?: boolean;
  placement?: 'price' | 'pane';
  inputs?: Record<string, unknown>;
  plots?: unknown;
  levels?: number[];
  range?: [number, number];
  universe?: string[];
  execution?: 'next' | 'close';
  fee?: number;
  feeBps?: number;
  slippage?: number;
  slippageBps?: number;
  capital?: number;
  initialCapital?: number;
  leverage?: number;
  maxLeverage?: number;
  setup?: (ctx: SetupContext) => void;
  onBar?: (ctx: BarContext) => unknown;
  onTicker?: (ctx: BarContext) => unknown;
  onPortfolio?: (ctx: PortfolioContext) => unknown;
}

export interface Definition {
  meta: ScriptMeta;
  spec: RawSpec;
}

export interface SetupContext {
  inputs: Record<string, InputValue>;
  state: Record<string, unknown>;
  symbol: string;
}

export interface BarContext {
  bar: ScriptBar;
  /** Candle index, 0 = oldest. */
  i: number;
  /** The candle `n` back (1 = previous). */
  past: (n: number) => ScriptBar | undefined;
  ta: Ta;
  inputs: Record<string, InputValue>;
  state: Record<string, unknown>;
  symbol: string;
  /** Strategies: current weight held in this market (1 = 100 % of equity long). */
  position: number;
  equity: number;
  plot: (key: string, value: number | boolean | undefined, options?: Partial<PlotSpec>) => void;
  mark: (text?: string, options?: { color?: string; position?: ScriptMarker['position']; shape?: ScriptMarker['shape'] }) => void;
  alert: (message: string) => void;
  use: (name: string, inputs?: Record<string, InputValue>) => Record<string, number>;
  log: (...values: unknown[]) => void;
}

export interface PortfolioContext {
  /** What onTicker returned for each market (latest). */
  raw: Record<string, number>;
  /** Weights held right now. */
  weights: Record<string, number>;
  equity: number;
  time: number;
  /** Markets whose candle just closed. */
  updated: string[];
  /** Latest closed candle per market. */
  bars: Record<string, ScriptBar>;
  inputs: Record<string, InputValue>;
  state: Record<string, unknown>;
  log: (...values: unknown[]) => void;
}

const BLOCKED = ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'indexedDB', 'localStorage', 'sessionStorage', 'navigator', 'location', 'document', 'window', 'self', 'globalThis', 'postMessage', 'caches', 'EventSource', 'Worker'];

/** Line inside the user's source from an error stack (new Function adds two lines). */
function locate(error: unknown): { line?: number; column?: number } {
  const stack = error instanceof Error ? error.stack ?? '' : '';
  const match = /<anonymous>:(\d+):(\d+)/.exec(stack) ?? /anonymous[^\n]*?:(\d+):(\d+)/.exec(stack);
  if (!match) return {};
  return { line: Number(match[1]) - 2, column: Number(match[2]) };
}

export function describeError(error: unknown, index?: number): ScriptError {
  if (error instanceof ScriptFailure) return { ...error.detail, index: error.detail.index ?? index };
  const message = error instanceof Error ? `${error.name === 'Error' ? '' : `${error.name}: `}${error.message}` : String(error);
  return { message, index, ...locate(error) };
}

const text = (value: unknown, max = 200): string | undefined => {
  if (value === undefined || value === null) return undefined;
  const out = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined;
  return out === undefined ? undefined : out.slice(0, max);
};
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const STYLES = new Set(['line', 'histogram', 'dots']);
const MARKER_POSITIONS = new Set(['aboveBar', 'belowBar', 'inBar']);
const MARKER_SHAPES = new Set(['arrowUp', 'arrowDown', 'circle', 'square']);
/** Most plots a script may draw; each one is a full-length series. */
export const MAX_PLOTS = 64;

function cleanDefault(value: unknown): InputValue | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, 200);
  return undefined;
}

/** Script metadata reaches the page's own UI, so every field is checked and turned into plain values here. */
function normalizeInputs(raw: unknown): Record<string, InputSpec> {
  const out: Record<string, InputSpec> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>).slice(0, 40)) {
    if (value && typeof value === 'object' && 'default' in (value as object)) {
      const spec = value as Record<string, unknown>;
      const fallback = cleanDefault(spec.default);
      if (fallback === undefined) continue;
      const options = Array.isArray(spec.options) ? spec.options.map((item) => text(item) ?? '').filter(Boolean).slice(0, 50) : undefined;
      out[key] = {
        default: fallback,
        label: text(spec.label, 80),
        min: num(spec.min),
        max: num(spec.max),
        step: num(spec.step),
        options: options?.length ? options : undefined,
      };
    } else {
      const fallback = cleanDefault(value);
      if (fallback !== undefined) out[key] = { default: fallback };
    }
  }
  return out;
}

function cleanPlot(key: unknown, value: Record<string, unknown>): PlotSpec | undefined {
  const name = text(key, 60);
  if (!name) return undefined;
  const style = typeof value.style === 'string' && STYLES.has(value.style) ? value.style as PlotSpec['style'] : undefined;
  const width = value.width === 1 || value.width === 2 || value.width === 3 ? value.width : undefined;
  return { key: name, label: text(value.label, 60) ?? name, color: text(value.color, 40), style, width };
}

function normalizePlots(raw: unknown): PlotSpec[] {
  if (!raw) return [];
  const out: Array<PlotSpec | undefined> = [];
  if (Array.isArray(raw)) {
    for (const item of raw) out.push(typeof item === 'string' ? cleanPlot(item, {}) : item && typeof item === 'object' ? cleanPlot((item as Record<string, unknown>).key, item as Record<string, unknown>) : undefined);
  } else if (typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      out.push(typeof value === 'string' ? cleanPlot(key, { color: value }) : value && typeof value === 'object' ? cleanPlot(key, value as Record<string, unknown>) : cleanPlot(key, {}));
    }
  }
  return out.filter((item): item is PlotSpec => Boolean(item)).slice(0, MAX_PLOTS);
}

const positive = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Runs a script's top level and returns what it declared. */
export function compile(source: string): Definition {
  const declared: Definition[] = [];
  const declare = (kind: 'indicator' | 'strategy') => (spec: RawSpec) => {
    if (!spec || typeof spec !== 'object') throw new ScriptFailure({ message: `${kind}() needs an object, like ${kind}({ name: 'My script', onBar(ctx) { … } }).` });
    const meta: ScriptMeta = {
      kind,
      name: text(spec.name, 80) || (kind === 'indicator' ? 'My indicator' : 'My strategy'),
      description: text(spec.description, 600),
      placement: spec.placement === 'price' || spec.placement === 'pane' ? spec.placement : spec.overlay || kind === 'strategy' ? 'price' : 'pane',
      inputs: normalizeInputs(spec.inputs),
      plots: normalizePlots(spec.plots),
      levels: Array.isArray(spec.levels) ? spec.levels.filter((level: unknown) => typeof level === 'number' && Number.isFinite(level)).slice(0, 20) : undefined,
      range: Array.isArray(spec.range) && spec.range.length === 2 && spec.range.every((v: unknown) => typeof v === 'number' && Number.isFinite(v)) ? [spec.range[0], spec.range[1]] : undefined,
      universe: Array.isArray(spec.universe) ? spec.universe.map((item: unknown) => (text(item, 30) ?? '').toUpperCase()).filter(Boolean).slice(0, 30) : [],
      execution: spec.execution === 'close' ? 'close' : 'next',
      feeBps: positive(spec.feeBps ?? spec.fee, 10),
      slippageBps: positive(spec.slippageBps ?? spec.slippage, 2),
      initialCapital: positive(spec.initialCapital ?? spec.capital, 10_000) || 10_000,
      maxLeverage: positive(spec.maxLeverage ?? spec.leverage, 1) || 1,
    };
    const fn = kind === 'indicator' ? spec.onBar : spec.onBar ?? spec.onTicker;
    if (typeof fn !== 'function') {
      throw new ScriptFailure({ message: `${kind}() needs an onBar(ctx) function${kind === 'strategy' ? ' (or onTicker for several markets)' : ''}.` });
    }
    declared.push({ meta, spec });
    return spec;
  };
  let run: (...args: unknown[]) => unknown;
  try {
    run = new Function('indicator', 'strategy', ...BLOCKED, `"use strict";${source}`) as typeof run;
  } catch (error) {
    throw new ScriptFailure({ message: `Can't read the script: ${error instanceof Error ? error.message : String(error)}` });
  }
  try {
    run(declare('indicator'), declare('strategy'), ...BLOCKED.map(() => undefined));
  } catch (error) {
    throw new ScriptFailure(describeError(error));
  }
  if (!declared.length) throw new ScriptFailure({ message: 'The script declares nothing. Call indicator({ … }) or strategy({ … }).' });
  return declared[declared.length - 1];
}

export interface Env {
  resolve: (name: string) => Definition | BuiltinRef | undefined;
  log: (line: string) => void;
  deadline: number;
  stack: string[];
}

export interface BuiltinRef {
  builtin: (typeof INDICATORS)[number];
}

function toDollarBars(bars: ScriptBar[]): DollarBar[] {
  return bars.map((bar, index) => ({
    id: index, bucket: index, startTime: bar.startTime, endTime: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close,
    baseVolume: bar.baseVolume, quoteVolume: bar.volume, minuteCount: bar.minutes, durationMs: bar.duration, isComplete: !bar.live,
    ...(Number.isFinite(bar.buy) ? { buyQuoteVolume: bar.buy } : {}),
  }));
}

export function findBuiltin(name: string) {
  const key = name.trim().toLowerCase();
  return INDICATORS.find((def) => def.id === key || def.short.toLowerCase() === key || def.name.toLowerCase() === key);
}

function inputValues(meta: ScriptMeta, given: Record<string, InputValue> | undefined): Record<string, InputValue> {
  const out: Record<string, InputValue> = {};
  for (const [key, spec] of Object.entries(meta.inputs)) out[key] = given?.[key] ?? spec.default;
  for (const [key, value] of Object.entries(given ?? {})) if (!(key in out)) out[key] = value;
  return out;
}

function fmt(value: unknown): string {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toPrecision(6);
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** One running copy of a script on one market's candles. */
export class Instance {
  readonly inputs: Record<string, InputValue>;
  readonly state: Record<string, unknown> = {};
  readonly plots: PlotSpec[] = [];
  readonly series: Record<string, number[]> = {};
  readonly markers: ScriptMarker[] = [];
  readonly alerts: ScriptAlert[] = [];
  readonly weights: number[] = [];
  /** Values from the latest candle, what use() hands back. */
  current: Record<string, number> = {};
  position = 0;
  equity = 0;
  private slots: Array<{ tag: string; value: unknown }> = [];
  private cursor = 0;
  private at = -1;
  private ta: Ta;

  constructor(readonly def: Definition, readonly bars: ScriptBar[], readonly symbol: string, given: Record<string, InputValue> | undefined, readonly env: Env) {
    this.inputs = inputValues(def.meta, given);
    for (const plot of def.meta.plots) this.addPlot(plot);
    this.ta = createTa({
      slot: <T>(tag: string, make: () => T): T => this.take(`ta.${tag}`, make),
      bar: () => this.bars[this.at],
      index: () => this.at,
    });
    if (def.spec.setup) {
      try {
        def.spec.setup({ inputs: this.inputs, state: this.state, symbol });
      } catch (error) {
        throw new ScriptFailure(describeError(error));
      }
    }
  }

  /** State for the next ta/use call on this candle; calls must come in the same order on every candle. */
  private take<T>(tag: string, make: () => T): T {
    const index = this.cursor;
    this.cursor += 1;
    if (index >= this.slots.length) {
      this.slots.push({ tag, value: make() });
    } else if (this.slots[index].tag !== tag) {
      throw new ScriptFailure({
        message: `On this candle ${tag}() ran where ${this.slots[index].tag}() ran before. ta and use() calls must run in the same order on every candle, so call them before any if, and use the results inside it.`,
        index: this.at,
      });
    }
    return this.slots[index].value as T;
  }

  get kind() {
    return this.def.meta.kind;
  }

  get index() {
    return this.at;
  }

  private addPlot(spec: PlotSpec) {
    if (this.plots.some((plot) => plot.key === spec.key)) return;
    this.plots.push(spec);
    this.series[spec.key] = new Array<number>(this.bars.length).fill(NaN);
  }

  private record(key: string, value: unknown, options?: Partial<PlotSpec>) {
    let number = NaN;
    if (typeof value === 'number') number = value;
    else if (typeof value === 'boolean') number = value ? 1 : 0;
    if (!this.series[key]) {
      if (this.plots.length >= MAX_PLOTS) {
        throw new ScriptFailure({ message: `The script draws more than ${MAX_PLOTS} lines (the latest is "${key.slice(0, 40)}"). Return fewer keys.`, index: this.at });
      }
      const spec = cleanPlot(key, options && typeof options === 'object' ? options as Record<string, unknown> : {});
      if (!spec) return;
      this.addPlot(spec);
    }
    this.series[key][this.at] = Number.isFinite(number) ? number : NaN;
    this.current[key] = this.series[key][this.at];
  }

  /** Evaluates every candle up to and including `index`. */
  runTo(index: number): Record<string, number> {
    while (this.at < index) this.step();
    return this.current;
  }

  private step() {
    this.at += 1;
    this.cursor = 0;
    this.current = {};
    const i = this.at;
    const bar = this.bars[i];
    if ((i & 255) === 0 && Date.now() > this.env.deadline) {
      throw new ScriptFailure({ message: 'The script ran too long and was stopped. Look for a loop that never ends, or work on fewer candles.', index: i });
    }
    const ctx: BarContext = {
      bar,
      i,
      past: (n: number) => this.bars[i - Math.max(0, Math.floor(n))],
      ta: this.ta,
      inputs: this.inputs,
      state: this.state,
      symbol: this.symbol,
      position: this.position,
      equity: this.equity,
      plot: (key, value, options) => this.record(String(key), value, options),
      mark: (text, options) => {
        this.markers.push({
          index: i, time: bar.time, text: String(text ?? '').slice(0, 40), color: typeof options?.color === 'string' ? options.color.slice(0, 40) : undefined,
          position: MARKER_POSITIONS.has(options?.position as string) ? options!.position! : 'aboveBar',
          shape: MARKER_SHAPES.has(options?.shape as string) ? options!.shape! : (options?.position === 'belowBar' ? 'arrowUp' : 'arrowDown'),
        });
      },
      alert: (message) => this.alerts.push({ index: i, time: bar.time, startTime: bar.startTime, message: String(message).slice(0, 300) }),
      use: (name, inputs) => this.use(name, inputs),
      log: (...values) => this.env.log(`[${this.symbol} #${i}] ${values.map(fmt).join(' ')}`),
    };
    const fn = this.kind === 'indicator' ? this.def.spec.onBar! : (this.def.spec.onBar ?? this.def.spec.onTicker)!;
    let result: unknown;
    try {
      result = fn(ctx);
    } catch (error) {
      if (error instanceof ScriptFailure) throw error;
      throw new ScriptFailure(describeError(error, i));
    }
    if (this.kind === 'indicator') {
      if (typeof result === 'number' || typeof result === 'boolean') this.record('value', result, { label: this.def.meta.name });
      else if (result && typeof result === 'object') {
        for (const [key, value] of Object.entries(result as Record<string, unknown>)) {
          if (value && typeof value === 'object') for (const [sub, inner] of Object.entries(value as Record<string, unknown>)) this.record(`${key}.${sub}`, inner);
          else this.record(key, value);
        }
      }
    } else {
      let weight = NaN;
      if (typeof result === 'number') weight = result;
      else if (typeof result === 'boolean') weight = result ? 1 : 0;
      this.weights[i] = Number.isFinite(weight) ? weight : NaN;
      this.current.weight = this.weights[i];
    }
  }

  private use(name: string, inputs?: Record<string, InputValue>): Record<string, number> {
    return this.slotFor(String(name), inputs)(this.at);
  }

  private slotFor(name: string, inputs?: Record<string, InputValue>) {
    return this.take(`use('${name}')`, () => {
      if (this.env.stack.includes(name) || this.env.stack.length > 8) {
        throw new ScriptFailure({ message: `use('${name}') calls itself in a loop: ${[...this.env.stack, name].join(' → ')}.`, index: this.at });
      }
      const found = this.env.resolve(name);
      if (!found) throw new ScriptFailure({ message: `use('${name}'): no saved script or built-in indicator has that name.`, index: this.at });
      if ('builtin' in found) {
        const def = found.builtin;
        const params: Record<string, number> = {};
        for (const param of def.params) params[param.key] = Number(inputs?.[param.key] ?? param.default);
        let computed: Record<string, number[]> | undefined;
        const bars = this.bars;
        return (at: number) => {
          computed ??= def.compute(toDollarBars(bars), params);
          const out: Record<string, number> = {};
          for (const [key, values] of Object.entries(computed)) out[key] = values[at];
          return out;
        };
      }
      const child = new Instance(found, this.bars, this.symbol, inputs, { ...this.env, stack: [...this.env.stack, name] });
      if (child.kind === 'indicator') return (at: number) => child.runTo(at);
      // A strategy used as a building block keeps its own position: the weight it last asked for.
      // Returning nothing means "keep what I have", so .weight is that held weight, not NaN.
      let held = 0;
      let heldAt = -1;
      return (at: number) => {
        while (heldAt < at) {
          child.position = held;
          child.equity = this.equity;
          child.runTo(heldAt + 1);
          heldAt += 1;
          const asked = child.weights[heldAt];
          if (Number.isFinite(asked)) held = asked;
        }
        return { ...child.current, weight: held, signal: child.weights[at] };
      };
    });
  }

  output(): SeriesOutput {
    return {
      symbol: this.symbol,
      plots: this.plots,
      series: this.series,
      markers: this.markers,
      alerts: this.alerts,
      weights: this.kind === 'strategy' ? this.weights : undefined,
    };
  }
}

export function makeEnv(library: Record<string, string>, log: (line: string) => void, budgetMs: number): Env {
  const compiled = new Map<string, Definition>();
  const byName = new Map<string, string>();
  for (const [name, source] of Object.entries(library)) byName.set(name.trim().toLowerCase(), source);
  return {
    deadline: Date.now() + budgetMs,
    stack: [],
    log,
    resolve(name) {
      const key = name.trim().toLowerCase();
      const source = byName.get(key);
      if (source !== undefined) {
        if (!compiled.has(key)) compiled.set(key, compile(source));
        return compiled.get(key);
      }
      const builtin = findBuiltin(name);
      return builtin ? { builtin } : undefined;
    },
  };
}

/** Runs a script over one market's candles. */
export function runSeries(def: Definition, bars: ScriptBar[], symbol: string, inputs: Record<string, InputValue>, env: Env, equity = 0): SeriesOutput {
  const instance = new Instance(def, bars, symbol, inputs, { ...env, stack: [def.meta.name.toLowerCase()] });
  if (instance.kind !== 'strategy') {
    instance.runTo(bars.length - 1);
    return instance.output();
  }
  // Outside a backtest a strategy still sees a position: the weight it last asked for,
  // so "enter only when flat" logic works on charts and in paper bots.
  let held = 0;
  instance.equity = equity;
  for (let i = 0; i < bars.length; i += 1) {
    instance.position = held;
    instance.runTo(i);
    const asked = instance.weights[i];
    if (Number.isFinite(asked)) held = asked;
  }
  return instance.output();
}
