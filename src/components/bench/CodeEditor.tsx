import { useEffect, useRef } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { EditorState, Compartment } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, type Completion, type CompletionContext } from '@codemirror/autocomplete';
import { linter, lintGutter, type Diagnostic } from '@codemirror/lint';
import { tags } from '@lezer/highlight';
import { TA_FUNCTIONS } from '../../script/ta';
import type { ScriptError } from '../../script/types';

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', backgroundColor: 'var(--sunk)', color: 'var(--ink)' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--accent)', padding: '10px 0' },
  '.cm-gutters': { backgroundColor: 'var(--sunk)', color: 'var(--ink-3)', border: 'none', borderRight: '1px solid var(--rule)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--raised) 70%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ink)' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--accent)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-soft) !important' },
  '.cm-matchingBracket': { backgroundColor: 'var(--accent-soft)', outline: '1px solid var(--accent)' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', border: '1px solid var(--rule-strong)', color: 'var(--ink)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--ink)' },
  '.cm-completionDetail': { color: 'var(--ink-3)', fontStyle: 'normal', marginLeft: '8px' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--down)' },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy var(--down)' },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--ink)' },
  '.cm-searchMatch': { backgroundColor: 'var(--accent-soft)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--raised)', border: 'none', color: 'var(--ink-3)' },
});

const highlight = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--ink-3)', fontStyle: 'italic' },
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: 'var(--down)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--up)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--accent)' },
  { tag: [tags.propertyName], color: 'var(--ink)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#4a90d9' },
  { tag: [tags.definition(tags.variableName)], color: 'var(--ink)', fontWeight: '600' },
  { tag: tags.variableName, color: 'var(--ink-2)' },
  { tag: tags.punctuation, color: 'var(--ink-3)' },
]);

const TA_DOCS: Record<string, string> = {
  sma: '(value, length)', ema: '(value, length)', rma: '(value, length)', wma: '(value, length)', hma: '(value, length)',
  stdev: '(value, length)', highest: '(value, length)', lowest: '(value, length)', prev: '(value, n = 1) → value n candles ago',
  change: '(value, n = 1)', roc: '(value, n) → % change', tr: '() → true range', atr: '(length = 14)', rsi: '(value, length = 14)',
  macd: '(value, fast, slow, signal) → { macd, signal, hist }', bb: '(value, length, mult) → { upper, basis, lower }',
  stoch: '(length, k, d) → { k, d }', crossover: '(a, b) → a crossed above b', crossunder: '(a, b)', cross: '(a, b)',
  rising: '(value, n)', falling: '(value, n)', cum: '(value) → running total', barssince: '(condition)', valuewhen: '(condition, value)',
  zscore: '(value, length)', percentrank: '(value, length)', correlation: '(a, b, length)', linreg: '(value, length) → { value, slope }',
  vwap: '(length) → rolling VWAP', tempo: '(lookback) → money speed vs normal (1 = usual)', hours: '() → hours in this candle',
  pivothigh: '(left, right)', pivotlow: '(left, right)', nz: '(value, fallback = 0)',
};

const CTX: Completion[] = [
  { label: 'bar', type: 'variable', detail: 'open high low close volume duration time …' },
  { label: 'ta', type: 'namespace', detail: 'streaming indicators' },
  { label: 'inputs', type: 'variable', detail: 'your settings' },
  { label: 'state', type: 'variable', detail: 'memory kept between candles' },
  { label: 'plot', type: 'function', detail: '(key, value, { color, style })' },
  { label: 'mark', type: 'function', detail: '(text, { color, position, shape })' },
  { label: 'alert', type: 'function', detail: '(message)' },
  { label: 'use', type: 'function', detail: "(name, inputs) → another script's values" },
  { label: 'past', type: 'function', detail: '(n) → candle n back' },
  { label: 'position', type: 'variable', detail: 'weight held now' },
  { label: 'equity', type: 'variable' },
  { label: 'symbol', type: 'variable' },
  { label: 'log', type: 'function', detail: '(…values) → test log' },
  { label: 'indicator', type: 'function', detail: '({ name, inputs, onBar })' },
  { label: 'strategy', type: 'function', detail: '({ name, inputs, universe, onBar })' },
  { label: 'onBar', type: 'property' },
  { label: 'onTicker', type: 'property' },
  { label: 'onPortfolio', type: 'property' },
  { label: 'universe', type: 'property' },
  { label: 'overlay', type: 'property' },
];
const BAR: Completion[] = ['open', 'high', 'low', 'close', 'volume', 'baseVolume', 'buy', 'sell', 'duration', 'minutes', 'time', 'startTime', 'index', 'live'].map((label) => ({ label, type: 'property' }));

function complete(context: CompletionContext) {
  const member = context.matchBefore(/(ta|bar)\.\w*/);
  if (member) {
    const [object] = member.text.split('.');
    const from = member.from + object.length + 1;
    if (object === 'ta') return { from, options: TA_FUNCTIONS.map((name) => ({ label: name, type: 'function', detail: TA_DOCS[name] ?? '' })) };
    return { from, options: BAR };
  }
  const word = context.matchBefore(/\w+/);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  return { from: word.from, options: CTX };
}

interface CodeEditorProps {
  value: string;
  readOnly: boolean;
  error?: ScriptError;
  onChange: (value: string) => void;
  onRun: () => void;
  docKey: string;
}

export default function CodeEditor({ value, readOnly, error, onChange, onRun, docKey }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | undefined>(undefined);
  const readOnlyCompartment = useRef(new Compartment());
  const handlers = useRef({ onChange, onRun });
  handlers.current = { onChange, onRun };
  const errorRef = useRef(error);
  errorRef.current = error;

  useEffect(() => {
    const state = EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        javascript(),
        theme,
        syntaxHighlighting(highlight),
        autocompletion({ override: [complete] }),
        lintGutter(),
        linter((editor) => {
          const problem = errorRef.current;
          if (!problem?.line) return [];
          const line = Math.min(editor.state.doc.lines, Math.max(1, problem.line));
          const info = editor.state.doc.line(line);
          const from = Math.min(info.to, info.from + Math.max(0, (problem.column ?? 1) - 1));
          const diagnostic: Diagnostic = { from, to: Math.max(from + 1, info.to), severity: 'error', message: problem.message };
          return [diagnostic];
        }, { delay: 50 }),
        keymap.of([
          { key: 'Mod-Enter', run: () => { handlers.current.onRun(); return true; } },
          { key: 'Mod-s', run: () => { handlers.current.onRun(); return true; } },
        ]),
        readOnlyCompartment.current.of(EditorState.readOnly.of(readOnly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) handlers.current.onChange(update.state.doc.toString());
        }),
      ],
    });
    view.current = new EditorView({ state, parent: host.current! });
    return () => view.current?.destroy();
    // A new document (another script) rebuilds the editor; edits don't.
  }, [docKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    view.current?.dispatch({ effects: readOnlyCompartment.current.reconfigure(EditorState.readOnly.of(readOnly)) });
  }, [readOnly]);

  // Ask the linter to look again when the error changes.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch({});
  }, [error]);

  return <div className="code-host" ref={host} />;
}
