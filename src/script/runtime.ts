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

function normalizeInputs(raw: Record<string, unknown> | undefined): Record<string, InputSpec> {
  const out: Record<string, InputSpec> = {};
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (value && typeof value === 'object' && 'default' in (value as object)) {
      const spec = value as InputSpec;
      out[key] = { ...spec, default: spec.default };
    } else if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
      out[key] = { default: value };
    }
  }
  return out;
}

function normalizePlots(raw: unknown): PlotSpec[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => (typeof item === 'string' ? { key: item, label: item } : { label: String(item.key), ...item }));
  }
  if (typeof raw === 'object') {
    return Object.entries(raw as Record<string, Partial<PlotSpec> | string>).map(([key, value]) => (
      typeof value === 'string' ? { key, label: key, color: value } : { key, label: value.label ?? key, ...value }
    ));
  }
  return [];
}

/** Runs a script's top level and returns what it declared. */
export function compile(source: string): Definition {
  const declared: Definition[] = [];
  const declare = (kind: 'indicator' | 'strategy') => (spec: RawSpec) => {
    if (!spec || typeof spec !== 'object') throw new ScriptFailure({ message: `${kind}() needs an object, like ${kind}({ name: 'My script', onBar(ctx) { … } }).` });
    const meta: ScriptMeta = {
      kind,
      name: String(spec.name ?? (kind === 'indicator' ? 'My indicator' : 'My strategy')),
      description: spec.description,
      placement: spec.placement ?? (spec.overlay ? 'price' : kind === 'strategy' ? 'price' : 'pane'),
      inputs: normalizeInputs(spec.inputs),
      plots: normalizePlots(spec.plots),
      levels: Array.isArray(spec.levels) ? spec.levels.filter(Number.isFinite) : undefined,
      range: Array.isArray(spec.range) && spec.range.length === 2 ? spec.range : undefined,
      universe: Array.isArray(spec.universe) ? spec.universe.map((item) => String(item).toUpperCase()) : [],
      execution: spec.execution === 'close' ? 'close' : 'next',
      feeBps: Number(spec.feeBps ?? spec.fee ?? 10),
      slippageBps: Number(spec.slippageBps ?? spec.slippage ?? 2),
      initialCapital: Number(spec.initialCapital ?? spec.capital ?? 10_000),
      maxLeverage: Number(spec.maxLeverage ?? spec.leverage ?? 1),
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
  private slots: unknown[] = [];
  private cursor = 0;
  private at = -1;
  private ta: Ta;

  constructor(readonly def: Definition, readonly bars: ScriptBar[], readonly symbol: string, given: Record<string, InputValue> | undefined, readonly env: Env) {
    this.inputs = inputValues(def.meta, given);
    for (const plot of def.meta.plots) this.addPlot(plot);
    this.ta = createTa({
      slot: <T>(make: () => T): T => {
        const index = this.cursor;
        this.cursor += 1;
        if (index >= this.slots.length) this.slots.push(make());
        return this.slots[index] as T;
      },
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
    if (!this.series[key]) this.addPlot({ key, label: options?.label ?? key, ...options });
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
          index: i, time: bar.time, text, color: options?.color,
          position: options?.position ?? 'aboveBar', shape: options?.shape ?? (options?.position === 'belowBar' ? 'arrowUp' : 'arrowDown'),
        });
      },
      alert: (message) => this.alerts.push({ index: i, time: bar.time, message: String(message) }),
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
    // Call sites share the ta slot counter, so use() inside an if block shifts like ta does.
    const index = this.cursor;
    this.cursor += 1;
    if (index >= this.slots.length) {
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
        this.slots.push((at: number) => {
          computed ??= def.compute(toDollarBars(bars), params);
          const out: Record<string, number> = {};
          for (const [key, values] of Object.entries(computed)) out[key] = values[at];
          return out;
        });
      } else {
        const child = new Instance(found, this.bars, this.symbol, inputs, { ...this.env, stack: [...this.env.stack, name] });
        this.slots.push((at: number) => {
          child.position = this.position;
          child.equity = this.equity;
          return child.runTo(at);
        });
      }
    }
    return this.slots[index] as (at: number) => Record<string, number>;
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
export function runSeries(def: Definition, bars: ScriptBar[], symbol: string, inputs: Record<string, InputValue>, env: Env): SeriesOutput {
  const instance = new Instance(def, bars, symbol, inputs, { ...env, stack: [def.meta.name.toLowerCase()] });
  instance.runTo(bars.length - 1);
  return instance.output();
}
