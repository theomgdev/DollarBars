import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { studyWorker, toScriptBars } from '../../script/client';
import { runStrategyTest } from '../../script/tester';
import type { InputValue } from '../../script/types';
import {
  addStudy, createScript, deleteScript, editorStatus, libraryOf, listScripts, namesakes, removeStudy, saveSource, scripts, testRun, updateStudy, usersOf,
} from '../../state/scripts';
import { useStore } from '../../state/store';
import { activePaneView, runtimes, workspace } from '../../state/workspace';
import { Icon } from '../Icon';
import { scriptName } from '../../script/examples';
import { MAX_SHARED_SOURCE, scriptLink } from '../../data/share';
import { InputsForm } from './InputsForm';
import { Reference } from './Reference';

const CodeEditor = lazy(() => import('./CodeEditor'));

const EMPTY = new Float64Array(0);

type SideTab = 'settings' | 'reference' | 'log';

/** Checks the script as it is typed: it is read, then tried on the active chart's last candles. */
function useLiveCheck(source: string, docKey: string) {
  useEffect(() => {
    editorStatus.set({ ...editorStatus.get(), checking: true });
    let cancelled = false;
    const timer = setTimeout(async () => {
      const library = libraryOf();
      const inspect = await studyWorker.run({ source, library, inputs: {}, assets: [], mode: 'inspect' }, 4_000);
      if (cancelled) return;
      if (inspect.error || !inspect.meta) {
        editorStatus.set({ checking: false, error: inspect.error ?? { message: 'The script declares nothing. Call indicator({ … }) or strategy({ … }).' }, logs: inspect.logs });
        return;
      }
      const meta = inspect.meta;
      const runtime = runtimes.get()[activePaneView(workspace.get()).id];
      if (meta.universe.length || !runtime?.bars.length) {
        editorStatus.set({ checking: false, meta, logs: inspect.logs });
        return;
      }
      const bars = toScriptBars(runtime.bars.slice(-600));
      const trial = await studyWorker.run({ source, library, inputs: {}, assets: [{ symbol: runtime.instrument.symbol, bars, minuteTimes: EMPTY, minuteOpens: EMPTY, minuteCloses: EMPTY }], mode: 'indicator' }, 4_000);
      if (cancelled) return;
      editorStatus.set({ checking: false, meta, error: trial.error, logs: trial.logs });
    }, 450);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [source, docKey]);
}

export default function ScriptEditor() {
  const state = useStore(scripts);
  const status = useStore(editorStatus);
  const run = useStore(testRun);
  const entries = useMemo(() => listScripts(state), [state]);
  const open = entries.find((item) => item.id === state.openId) ?? entries[0];
  // The text being edited, tied to the script it belongs to, so switching scripts can never
  // show (or save) one script's text under another.
  const [edit, setEdit] = useState({ id: open.id, text: open.source });
  const draft = edit.id === open.id ? edit.text : open.source;
  const [side, setSide] = useState<SideTab>('settings');
  const [pendingInputs, setPendingInputs] = useState<Record<string, InputValue>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shared, setShared] = useState<'idle' | 'copied' | 'failed'>('idle');
  const tooLong = draft.length > MAX_SHARED_SOURCE;
  const share = async () => {
    try {
      await navigator.clipboard.writeText(await scriptLink(draft));
      setShared('copied');
    } catch {
      setShared('failed');
    }
    setTimeout(() => setShared('idle'), 2500);
  };
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // The name the script had when it was opened, to warn when a rename cuts off scripts that use() it.
  const [openedName, setOpenedName] = useState({ id: open.id, name: open.name });
  // A different script opened: start its settings and delete prompt fresh.
  useEffect(() => {
    setPendingInputs({});
    setConfirmDelete(false);
    setOpenedName({ id: open.id, name: open.name });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open.id]);
  const currentName = scriptName(draft);
  const callers = useMemo(() => usersOf(open.name, state, open.id), [open.name, open.id, state]);
  const formerName = openedName.id === open.id ? openedName.name : open.name;
  const cutOff = useMemo(
    () => (!open.example && formerName !== currentName && namesakes(formerName, state, open.id).length === 0 ? usersOf(formerName, state, open.id) : []),
    [open.example, open.id, formerName, currentName, state],
  );
  const twins = useMemo(() => (open.example ? [] : namesakes(currentName, state, open.id)), [open.example, currentName, open.id, state]);
  const listNames = (names: string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');

  useLiveCheck(draft, open.id);

  const flush = () => {
    clearTimeout(saveTimer.current);
    if (!open.example && draftRef.current !== open.source) saveSource(open.id, draftRef.current);
  };
  useEffect(() => () => clearTimeout(saveTimer.current), []);

  const onChange = (value: string) => {
    setEdit({ id: open.id, text: value });
    if (open.example) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveSource(open.id, value), 500);
  };

  const meta = status.meta;
  const kind = meta?.kind ?? open.kind;
  const studies = state.studies.filter((item) => item.scriptId === open.id);
  const onChart = studies.length > 0;

  const primary = () => {
    flush();
    if (status.error) return;
    if (kind === 'strategy') {
      void runStrategyTest(open.id);
      workspace.patch({ drawerTab: 'tester' });
    } else if (!onChart) {
      addStudy(open.id, pendingInputs);
    }
  };

  const inputValues = kind === 'strategy' ? state.strategyInputs[open.id] ?? {} : studies[0]?.inputs ?? pendingInputs;
  const setInputs = (next: Record<string, InputValue>) => {
    if (kind === 'strategy') scripts.patch({ strategyInputs: { ...state.strategyInputs, [open.id]: next } });
    else if (studies[0]) updateStudy(studies[0].uid, { inputs: next });
    else setPendingInputs(next);
  };

  const mine = entries.filter((item) => !item.example);
  const examples = entries.filter((item) => item.example);
  const testing = run.scriptId === open.id && (run.status === 'running' || run.status === 'loading');

  let statusText: string;
  if (status.checking) statusText = 'Checking…';
  else if (status.error) statusText = status.error.line ? `Line ${status.error.line}: ${status.error.message}` : status.error.message;
  else statusText = open.example ? 'Example, read-only' : 'Saved on this device';

  return (
    <div className="editor-shell">
      <nav className="script-list" aria-label="Scripts">
        <div className="script-new">
          <button type="button" className="button ghost small" onClick={() => createScript('indicator')}><Icon name="plus" /> Indicator</button>
          <button type="button" className="button ghost small" onClick={() => createScript('strategy')}><Icon name="plus" /> Strategy</button>
        </div>
        <h4>Your scripts</h4>
        {mine.length === 0 && <p className="bench-note">Nothing yet. Start one above, or edit a copy of an example.</p>}
        <ul>
          {mine.map((item) => (
            <li key={item.id}>
              <button type="button" className={item.id === open.id ? 'on' : ''} onClick={() => { flush(); scripts.patch({ openId: item.id }); }}>
                <span className={`kind-dot ${item.kind}`} aria-hidden /> <span className="script-name">{item.name}</span>
                {state.studies.some((study) => study.scriptId === item.id) && <span className="on-chart" title="On the chart">●</span>}
              </button>
            </li>
          ))}
        </ul>
        <h4>Examples</h4>
        <ul>
          {examples.map((item) => (
            <li key={item.id}>
              <button type="button" className={item.id === open.id ? 'on' : ''} title={item.blurb} onClick={() => { flush(); scripts.patch({ openId: item.id }); }}>
                <span className={`kind-dot ${item.kind}`} aria-hidden /> <span className="script-name">{item.name}</span>
                {state.studies.some((study) => study.scriptId === item.id) && <span className="on-chart" title="On the chart">●</span>}
              </button>
            </li>
          ))}
        </ul>
        <p className="legend"><span className="kind-dot indicator" /> indicator <span className="kind-dot strategy" /> strategy</p>
      </nav>

      <div className="editor-main">
        <div className="editor-bar">
          <strong className="editor-title">{scriptName(draft)}</strong>
          <span className={`kind-tag ${kind}`}>{kind}</span>
          <span className={`editor-state ${status.error ? 'bad' : ''}`} role="status" title={statusText}>{statusText}</span>
          <div className="editor-actions">
            {open.example && <button type="button" className="button ghost small" onClick={() => saveSource(open.id, draft)}>Edit a copy</button>}
            {kind === 'indicator' && (onChart
              ? <button type="button" className="button ghost small" onClick={() => studies.forEach((study) => removeStudy(study.uid))}>Remove from chart</button>
              : <button type="button" className="button small" disabled={Boolean(status.error) || status.checking} onClick={primary}><Icon name="plus" /> Add to chart</button>)}
            {kind === 'strategy' && (
              <button type="button" className="button small" disabled={Boolean(status.error) || testing} onClick={primary}>
                <Icon name="play" /> {testing ? 'Testing…' : 'Run test'}
              </button>
            )}
            <button type="button" className="button ghost small" disabled={tooLong} onClick={() => void share()}
              title={tooLong ? 'This script is too long to fit in a link.' : 'Copy a link that opens this script in anyone’s DollarBars. The code travels inside the link; no server keeps it.'}>
              {shared === 'copied' ? 'Link copied' : shared === 'failed' ? 'Copy failed' : 'Copy link'}
            </button>
            {!open.example && (confirmDelete
              ? <>
                {callers.length > 0 && <span className="delete-warn">{listNames(callers)} {callers.length === 1 ? 'uses' : 'use'} it and will stop working.</span>}
                <button type="button" className="button danger small" onClick={() => deleteScript(open.id)}>Delete {open.name}</button>
                <button type="button" className="button ghost small" onClick={() => setConfirmDelete(false)}>Keep</button>
              </>
              : <button type="button" className="icon-button" aria-label={`Delete ${open.name}`} title="Delete" onClick={() => setConfirmDelete(true)}><Icon name="trash" /></button>)}
          </div>
        </div>
        {cutOff.length > 0 && <p className="editor-banner warn" role="status">{listNames(cutOff)} {cutOff.length === 1 ? 'calls' : 'call'} <code>use('{formerName}')</code>. Change it there too, or keep the old name.</p>}
        {twins.length > 0 && <p className="editor-banner warn" role="status">Another script is also called “{currentName}”, so <code>use('{currentName}')</code> reaches only one of them. Give this one its own name.</p>}
        {open.example && <p className="editor-banner">{open.blurb} Press <strong>Edit a copy</strong> to change it; the copy is saved under your scripts.</p>}
        <div className="editor-code">
          <Suspense fallback={<pre className="code-fallback">{draft}</pre>}>
            <CodeEditor docKey={open.id} value={draft} readOnly={open.example} error={status.error} onChange={onChange} onRun={primary} />
          </Suspense>
        </div>
        <div className="editor-foot">
          <span><kbd>Ctrl</kbd>+<kbd>Enter</kbd> {kind === 'strategy' ? 'runs the test' : onChart ? 'saves' : 'adds it to the chart'}</span>
          <span>Runs in your browser, with no access to the network or your other data.</span>
        </div>
      </div>

      <aside className="editor-side">
        <div className="segmented mini" role="tablist" aria-label="Script panel">
          {(['settings', 'reference', 'log'] as SideTab[]).map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={side === tab} className={side === tab ? 'on' : ''} onClick={() => setSide(tab)}>
              {tab === 'settings' ? 'Settings' : tab === 'reference' ? 'Reference' : `Log${status.logs?.length ? ` ${status.logs.length}` : ''}`}
            </button>
          ))}
        </div>
        <div className="editor-side-body">
          {side === 'settings' && (meta
            ? <>
              {meta.description && <p className="bench-note">{meta.description}</p>}
              <InputsForm idPrefix={`in-${open.id}`} specs={meta.inputs} values={inputValues} onChange={setInputs} />
              {kind === 'indicator' && !onChart && Object.keys(meta.inputs).length > 0 && <p className="bench-note">These apply when you add it to the chart.</p>}
              {meta.universe.length > 0 && <p className="bench-note">Trades together: {meta.universe.join(', ')}</p>}
            </>
            : <p className="bench-note">{status.error ? 'Fix the problem in the script to see its settings.' : 'Reading the script…'}</p>)}
          {side === 'reference' && <Reference />}
          {side === 'log' && (status.logs?.length
            ? <pre className="log">{status.logs.join('\n')}</pre>
            : <p className="bench-note">Call <code>log(…)</code> in your script; the output from checking it on the last 600 candles shows here.</p>)}
        </div>
      </aside>
    </div>
  );
}
