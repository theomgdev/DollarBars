import { EXAMPLES, scriptKind, scriptName, STARTER_INDICATOR, STARTER_STRATEGY } from '../script/examples';
import type { BacktestResult, InputValue, ScriptError, ScriptMeta, SeriesOutput } from '../script/types';
import { createStore, persistentStore, uid } from './store';

export interface UserScript {
  id: string;
  source: string;
  updated: number;
}

/** A script drawn on every chart, like a built-in indicator. */
export interface StudyRef {
  uid: string;
  scriptId: string;
  inputs: Record<string, InputValue>;
  visible: boolean;
}

export interface TestSettings {
  execution: 'next' | 'close';
  feeBps: number;
  slippageBps: number;
  initialCapital: number;
  maxLeverage: number;
}

export interface ScriptsState {
  mine: UserScript[];
  /** Script open in the editor. */
  openId: string;
  studies: StudyRef[];
  /** Strategy in the strategy report. */
  strategyId?: string;
  strategyInputs: Record<string, Record<string, InputValue>>;
  /** Cost settings the person changed, per strategy. */
  testSettings: Record<string, Partial<TestSettings>>;
  /** Show the strategy's trades on the chart. */
  showTrades: boolean;
}

const fallback: ScriptsState = { mine: [], openId: EXAMPLES[0].id, studies: [], strategyInputs: {}, testSettings: {}, showTrades: true };

function sanitize(value: ScriptsState): ScriptsState {
  const v = { ...fallback, ...(value ?? {}) };
  return {
    mine: Array.isArray(v.mine) ? v.mine.filter((item) => item && typeof item.id === 'string' && typeof item.source === 'string') : [],
    openId: typeof v.openId === 'string' ? v.openId : fallback.openId,
    studies: Array.isArray(v.studies) ? v.studies.filter((item) => item && typeof item.uid === 'string' && typeof item.scriptId === 'string').map((item) => ({ ...item, inputs: item.inputs ?? {}, visible: item.visible !== false })) : [],
    strategyId: typeof v.strategyId === 'string' ? v.strategyId : undefined,
    strategyInputs: v.strategyInputs && typeof v.strategyInputs === 'object' ? v.strategyInputs : {},
    testSettings: v.testSettings && typeof v.testSettings === 'object' ? v.testSettings : {},
    showTrades: v.showTrades !== false,
  };
}

export const scripts = persistentStore<ScriptsState>('dollarbars:scripts:v1', fallback, sanitize, { sync: true });

export interface ScriptEntry {
  id: string;
  name: string;
  kind: 'indicator' | 'strategy';
  source: string;
  example: boolean;
  blurb?: string;
}

export function listScripts(state = scripts.get()): ScriptEntry[] {
  return [
    ...state.mine.map((item) => ({ id: item.id, name: scriptName(item.source), kind: scriptKind(item.source), source: item.source, example: false })),
    ...EXAMPLES.map((item) => ({ id: item.id, name: item.name, kind: item.kind, source: item.source, example: true, blurb: item.blurb })),
  ];
}

export function findScript(id: string | undefined, state = scripts.get()): ScriptEntry | undefined {
  if (!id) return undefined;
  return listScripts(state).find((item) => item.id === id);
}

/** Every script by name, for use(). Your own scripts win over examples of the same name. */
export function libraryOf(state = scripts.get()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of [...EXAMPLES].reverse()) out[item.name] = item.source;
  for (const item of state.mine) out[scriptName(item.source)] = item.source;
  return out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Names of other scripts that call use(name). */
export function usersOf(name: string, state = scripts.get(), exceptId?: string): string[] {
  const call = new RegExp(`\\buse\\s*\\(\\s*(['"\`])${escapeRegExp(name)}\\1`);
  return listScripts(state).filter((item) => item.id !== exceptId && call.test(item.source)).map((item) => item.name);
}

/** Other scripts with exactly this name; use() can reach only one of them. */
export function namesakes(name: string, state = scripts.get(), exceptId?: string): ScriptEntry[] {
  return listScripts(state).filter((item) => item.id !== exceptId && item.name === name);
}

function uniqueName(name: string, state: ScriptsState): string {
  const taken = new Set(listScripts(state).map((item) => item.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n += 1) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}

function rename(source: string, name: string): string {
  return source.replace(/(name\s*:\s*)(['"`])((?:(?!\2).){1,80})\2/, (_, head, quote) => `${head}${quote}${name.replace(new RegExp(quote, 'g'), '')}${quote}`);
}

export function createScript(kind: 'indicator' | 'strategy', source?: string): string {
  const id = uid('script');
  scripts.set((state) => {
    const base = source ?? (kind === 'indicator' ? STARTER_INDICATOR : STARTER_STRATEGY);
    const named = rename(base, uniqueName(scriptName(base), state));
    return { ...state, mine: [{ id, source: named, updated: Date.now() }, ...state.mine], openId: id };
  });
  return id;
}

/** Saves an edit. Editing an example saves a copy and opens it. */
export function saveSource(id: string, source: string): string {
  const state = scripts.get();
  if (state.mine.some((item) => item.id === id)) {
    scripts.set({ ...state, mine: state.mine.map((item) => (item.id === id ? { ...item, source, updated: Date.now() } : item)) });
    return id;
  }
  const example = EXAMPLES.find((item) => item.id === id);
  const copyName = uniqueName(`${example?.name ?? scriptName(source)} (copy)`, state);
  const copy = rename(source, copyName);
  const newId = uid('script');
  scripts.set({ ...state, mine: [{ id: newId, source: copy, updated: Date.now() }, ...state.mine], openId: newId });
  return newId;
}

export function deleteScript(id: string): void {
  scripts.set((state) => ({
    ...state,
    mine: state.mine.filter((item) => item.id !== id),
    studies: state.studies.filter((item) => item.scriptId !== id),
    openId: state.openId === id ? EXAMPLES[0].id : state.openId,
    strategyId: state.strategyId === id ? undefined : state.strategyId,
    strategyInputs: Object.fromEntries(Object.entries(state.strategyInputs).filter(([key]) => key !== id)),
    testSettings: Object.fromEntries(Object.entries(state.testSettings).filter(([key]) => key !== id)),
  }));
}

export function addStudy(scriptId: string, inputs: Record<string, InputValue> = {}): void {
  scripts.set((state) => ({ ...state, studies: [...state.studies, { uid: uid('study'), scriptId, inputs, visible: true }] }));
}

export function updateStudy(studyUid: string, patch: Partial<StudyRef>): void {
  scripts.set((state) => ({ ...state, studies: state.studies.map((item) => (item.uid === studyUid ? { ...item, ...patch } : item)) }));
}

export function removeStudy(studyUid: string): void {
  scripts.set((state) => ({ ...state, studies: state.studies.filter((item) => item.uid !== studyUid) }));
}

/* ── results that live only for the session ── */

export interface StudyResult {
  /** paneId:studyUid */
  key: string;
  meta?: ScriptMeta;
  output?: SeriesOutput;
  error?: ScriptError;
}
export const studyResults = createStore<Record<string, StudyResult>>({});

export interface TestRun {
  status: 'idle' | 'loading' | 'running' | 'done' | 'error';
  scriptId?: string;
  /** Markets tested and where their candles came from. */
  label?: string;
  message?: string;
  meta?: ScriptMeta;
  result?: BacktestResult;
  outputs?: SeriesOutput[];
  error?: ScriptError;
  logs: string[];
  elapsed?: number;
  /** provider of the markets tested. */
  provider?: string;
  /** Candle size and window, to say what was tested. */
  threshold?: number;
  windowDays?: number;
  finishedAt?: number;
}
export const testRun = createStore<TestRun>({ status: 'idle', logs: [] });

/** Editor diagnostics for the open script. */
export const editorStatus = createStore<{ meta?: ScriptMeta; error?: ScriptError; checking: boolean; logs?: string[] }>({ checking: false });
